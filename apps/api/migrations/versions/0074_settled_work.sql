-- Failed PDF extractions close their own lease without needing a live staff session;
-- rescoring skips candidates whose access ended concurrently instead of failing the run;
-- application writes report APPLICATION_NOT_FOUND when a concurrent company purge deleted
-- the application while keeping the candidate's privacy scope;
-- effective candidate read limits live in one database function shared by caps and reads.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

ALTER TABLE cv.staff_pdf_parse_attempt ADD COLUMN release_digest cv.digest;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Closes a running parse attempt using the per-lease secret issued by staff_pdf_parse_claim_v1,
-- without requiring the staff session or candidate revision to still be live.
CREATE FUNCTION cv.staff_pdf_parse_release_v1(lease uuid,secret bytea,failure text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE updated integer;
BEGIN
 IF lease IS NULL OR secret IS NULL OR octet_length(secret)<>32 OR failure IS NULL
 OR failure NOT IN ('EXTRACTION_INTERRUPTED','EXTRACTION_TIMEOUT','EXTRACTION_PDF_INVALID',
  'EXTRACTION_SOURCE_UNAVAILABLE','EXTRACTION_WORKER_FAILURE') THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 UPDATE cv.staff_pdf_parse_attempt r
 SET state='failed',error_code=failure,closed_at=clock_timestamp()
 WHERE r.id=lease AND r.state='running'
 AND r.release_digest IS NOT NULL
 AND r.release_digest::text=encode(sha256(secret),'hex');
 GET DIAGNOSTICS updated=ROW_COUNT;
 RETURN updated>0;
END $$;

-- 0045's claim, sweeping any running attempt on the installation that can no longer finish
-- (timed out, session ended, document changed/removed/invalidated, or scope no longer live),
-- and binding a per-lease secret so a failed API run can close its own attempt immediately.
CREATE OR REPLACE FUNCTION cv.staff_pdf_parse_claim_v1(realm text,candidate uuid,expected integer,target uuid,
 definition cv.digest,timeout_ms integer,cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; f cv.file_intent; a jsonb;
 lease_id uuid; lease_secret bytea; until_at timestamptz; reusable cv.digest; instant timestamptz;
BEGIN
 IF definition IS NULL OR timeout_ms IS NULL OR timeout_ms NOT BETWEEN 1 AND 120000
 OR cap IS NULL OR cap NOT BETWEEN 1 AND 64 THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 w:=cv.storage_installation_v1(realm,'candidate.write');
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.staff_pdf_parse_source_v1(w,s,target);
 a:=cv.staff_require_v2('candidate.write');
 PERFORM pg_advisory_xact_lock(hashtextextended('staff-pdf-parse:'||w.instance_id::text,0));
 SELECT e.result_digest INTO reusable FROM cv.staff_pdf_extraction e
 WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
 (w.tenant_id,s.id,w.instance_id,f.content_digest,definition);
 IF reusable IS NOT NULL AND EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest,r.document_revision)=
 (w.tenant_id,s.id,w.instance_id,target,definition,f.revision) AND r.state='ready') THEN
  RETURN jsonb_build_object('state','cached');
 END IF;
 instant:=clock_timestamp();
 UPDATE cv.staff_pdf_parse_attempt r SET state='failed',error_code='EXTRACTION_INTERRUPTED',
 closed_at=instant
 WHERE (r.tenant_id,r.instance_id)=(w.tenant_id,w.instance_id) AND r.state='running'
 AND (
  r.deadline<=instant
  OR NOT EXISTS (
   SELECT 1 FROM cv.staff_session ss
   JOIN cv.membership m ON (m.tenant_id,m.user_id)=(ss.tenant_id,ss.user_id)
   JOIN cv.staff_user u ON (u.tenant_id,u.id)=(m.tenant_id,m.user_id)
   WHERE (ss.tenant_id,ss.id,ss.user_id)=(r.tenant_id,r.session_id,r.actor_id)
   AND ss.revoked_at IS NULL AND ss.expires_at>instant AND m.active AND u.active
   AND NOT u.password_change_required
  )
  OR NOT EXISTS (
   SELECT 1 FROM cv.file_intent i
   WHERE (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_document_id,i.revision)=
    (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.document_revision)
   AND i.state='finalized' AND i.storage_removed_at IS NULL AND i.storage_invalidated_at IS NULL
  )
  OR NOT EXISTS (
   SELECT 1 FROM cv.privacy_scope ps
   JOIN cv.candidate_profile_v2 cp
    ON (cp.tenant_id,cp.current_scope_id,cp.candidate_id)=(ps.tenant_id,ps.id,ps.candidate_id)
   JOIN cv.candidate cd ON (cd.tenant_id,cd.id)=(cp.tenant_id,cp.candidate_id)
   WHERE (ps.tenant_id,ps.id)=(r.tenant_id,r.scope_id)
   AND ps.revoked_at IS NULL AND ps.consent_expires_at>instant
   AND cp.archived_at IS NULL AND cd.removed_at IS NULL
   AND cv.authority_policies_live(ps.tenant_id,to_jsonb(ps),instant)
  )
 );
 IF EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest)=
 (w.tenant_id,s.id,w.instance_id,target,definition) AND r.state='running') THEN
  RETURN jsonb_build_object('state','busy');
 END IF;
 IF (SELECT count(*) FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.instance_id)=(w.tenant_id,w.instance_id) AND r.state='running'
 AND r.deadline>instant)>=cap THEN
  RETURN jsonb_build_object('state','busy');
 END IF;
 lease_id:=gen_random_uuid();
 lease_secret:=sha256(convert_to(gen_random_uuid()::text||':'||gen_random_uuid()::text,'UTF8'));
 until_at:=least(s.consent_expires_at,clock_timestamp()+timeout_ms*interval '1 millisecond');
 INSERT INTO cv.staff_pdf_parse_attempt
 (tenant_id,scope_id,instance_id,id,document_id,document_revision,actor_id,session_id,
 definition_digest,deadline,state,release_digest)
 VALUES (w.tenant_id,s.id,w.instance_id,lease_id,target,f.revision,(a->>'user_id')::uuid,
 (a->>'session_id')::uuid,definition,until_at,'running',encode(sha256(lease_secret),'hex'));
 RETURN jsonb_build_object('state','claimed','lease',lease_id,
  'lease_secret',encode(lease_secret,'hex'),'timeout_ms',timeout_ms,
  'content_digest',f.content_digest,'reusable_digest',reusable);
END $$;

-- Locks an application's parents, privacy scope and row in the shared order of company_delete_v2
-- and candidate_erase_v2. Reports APPLICATION_NOT_FOUND when the row was deleted meanwhile (for
-- example by a company purge that kept the privacy scope) and APPLICATION_ACCESS_DENIED when the
-- candidate may no longer be accessed.
CREATE FUNCTION cv.application_write_lock_v1(observed cv.application,exclusive boolean)
RETURNS cv.application LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a cv.application;
BEGIN
 PERFORM cv.application_parents_lock_v1(observed);
 PERFORM cv.lock_scope_v2(observed.scope_id);
 IF exclusive THEN
  SELECT * INTO a FROM cv.application
  WHERE (tenant_id,id)=(observed.tenant_id,observed.id) FOR UPDATE;
 ELSE
  SELECT * INTO a FROM cv.application
  WHERE (tenant_id,id)=(observed.tenant_id,observed.id) FOR SHARE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
 RETURN a;
END $$;

-- 0068's item add, locking parents, scope and application through application_write_lock_v1.
CREATE OR REPLACE FUNCTION cv.screening_item_add_v2(run uuid,target uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; r cv.screening_run; a cv.application; i cv.screening_item;
 fingerprint cv.digest; prior uuid;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF run IS NULL OR target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(run,a.scope_id,target));
 prior:=cv.phase12_command_begin_v1('evaluation.screening_item',key,fingerprint);
 a:=cv.application_write_lock_v1(a,false);
 IF prior IS NOT NULL THEN
  SELECT * INTO i FROM cv.screening_item WHERE (tenant_id,scope_id,run_id,application_id)=(t,a.scope_id,run,target);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('item',jsonb_build_object('run_id',i.run_id,'application_id',i.application_id,
   'added_by',i.added_by,'added_at',i.added_at),'added',false,'replayed',true);
 END IF;
 -- One writer per run at a time, so two concurrent requests adding the same application
 -- serialize and return one item instead of colliding on the primary key.
 PERFORM pg_advisory_xact_lock(hashtextextended('screening-run:'||t::text||run::text,0));
 SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,run);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 PERFORM cv.screening_position_v1(t,r.position_id);
 IF NOT cv.application_visible_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 IF a.position_id<>r.position_id THEN
  RAISE EXCEPTION 'SCREENING_POSITION_MISMATCH' USING ERRCODE='P1904';
 END IF;
 SELECT * INTO i FROM cv.screening_item WHERE (tenant_id,run_id,application_id)=(t,run,target);
 IF FOUND THEN
  PERFORM cv.command_finish_v2('evaluation.screening_item',key,fingerprint,a.scope_id,target);
  RETURN jsonb_build_object('item',jsonb_build_object('run_id',i.run_id,'application_id',i.application_id,
   'added_by',i.added_by,'added_at',i.added_at),'added',false,'replayed',false);
 END IF;
 INSERT INTO cv.screening_item(tenant_id,scope_id,run_id,position_id,application_id,added_by)
 VALUES(t,a.scope_id,run,r.position_id,target,u) RETURNING * INTO i;
 PERFORM cv.command_finish_v2('evaluation.screening_item',key,fingerprint,a.scope_id,target);
 RETURN jsonb_build_object('item',jsonb_build_object('run_id',i.run_id,'application_id',i.application_id,
  'added_by',i.added_by,'added_at',i.added_at),'added',true,'replayed',false);
END $$;

-- 0068's rescore, locking candidates, profiles and privacy scopes directly in deterministic order
-- without calling scope_allowed or lock_scope_v2 upfront, so concurrently withdrawn, edited,
-- erased or archived candidates are skipped without failing the run or registering obligations
-- for uncopied applications.
CREATE OR REPLACE FUNCTION cv.screening_run_rescore_v2(source uuid,title text,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; s cv.screening_run; p cv.position; r cv.screening_run;
 a cv.application; sc cv.privacy_scope; fingerprint cv.digest; prior uuid; scopes uuid[]; apps uuid[];
 item record;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF source IS NULL OR key IS NULL OR title IS NULL OR char_length(title) NOT BETWEEN 1 AND 120
 OR title<>btrim(title) OR title ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(source,title));
 prior:=cv.phase12_command_begin_v1('evaluation.screening_rescore',key,fingerprint);
 IF prior IS NOT NULL THEN
  SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN cv.screening_rescore_result_v1(r,false,true);
 END IF;
 SELECT * INTO s FROM cv.screening_run WHERE (tenant_id,id)=(t,source);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 p:=cv.screening_position_v1(t,s.position_id);
 IF NOT EXISTS(SELECT 1 FROM cv.rubric_definition d JOIN cv.jd_version j
  ON (j.tenant_id,j.position_id,j.id)=(d.tenant_id,d.position_id,d.jd_id)
  WHERE (d.tenant_id,d.position_id,d.id,d.jd_id)=(t,p.id,p.current_rubric_definition_id,p.current_jd_id)
  AND d.status='approved' AND j.status='approved') THEN
  RAISE EXCEPTION 'SCREENING_RUBRIC_REQUIRED' USING ERRCODE='P1903';
 END IF;
 IF cv.screening_newer_rubric_v1(s) IS NULL THEN
  RAISE EXCEPTION 'SCREENING_RUBRIC_UNCHANGED' USING ERRCODE='P1906';
 END IF;
 -- One rescore of a run per rubric, even when two requests with different keys race.
 PERFORM pg_advisory_xact_lock(hashtextextended('screening-rescore:'||t::text||source::text,0));
 SELECT * INTO r FROM cv.screening_run
 WHERE (tenant_id,source_run_id,rubric_definition_id)=(t,source,p.current_rubric_definition_id);
 IF FOUND THEN
  PERFORM cv.command_finish_v2('evaluation.screening_rescore',key,fingerprint,NULL,r.id);
  RETURN cv.screening_rescore_result_v1(r,false,false);
 END IF;
 INSERT INTO cv.screening_run(tenant_id,id,position_id,rubric_definition_id,title,created_by,source_run_id)
 VALUES(t,gen_random_uuid(),p.id,p.current_rubric_definition_id,title,u,source) RETURNING * INTO r;
 -- Candidates, profiles and scopes are locked in one order after company/position, so concurrent
 -- copies and candidate writes never deadlock; a scope staff may no longer use is left out
 -- without throwing or registering an obligation. The applications are listed once: one added to
 -- the source meanwhile is not copied, as its candidate was not locked.
 SELECT array_agg(i.scope_id ORDER BY i.added_at,i.application_id),
  array_agg(i.application_id ORDER BY i.added_at,i.application_id) INTO scopes,apps
 FROM cv.screening_item i WHERE (i.tenant_id,i.run_id)=(t,source);
 PERFORM 1 FROM cv.candidate c WHERE c.tenant_id=t AND c.id IN (
  SELECT a0.candidate_id FROM unnest(scopes,apps) x(scope_id,application_id)
  JOIN cv.application a0 ON (a0.tenant_id,a0.scope_id,a0.id)=(t,x.scope_id,x.application_id)
 ) ORDER BY c.id FOR SHARE;
 PERFORM 1 FROM cv.candidate_profile_v2 pr WHERE pr.tenant_id=t AND pr.candidate_id IN (
  SELECT a0.candidate_id FROM unnest(scopes,apps) x(scope_id,application_id)
  JOIN cv.application a0 ON (a0.tenant_id,a0.scope_id,a0.id)=(t,x.scope_id,x.application_id)
 ) ORDER BY pr.candidate_id FOR SHARE;
 FOR sc IN SELECT * FROM cv.privacy_scope ps WHERE ps.tenant_id=t AND ps.id IN (
  SELECT unnest(scopes)
  UNION
  SELECT pr.current_scope_id FROM unnest(scopes,apps) x(scope_id,application_id)
  JOIN cv.application a0 ON (a0.tenant_id,a0.scope_id,a0.id)=(t,x.scope_id,x.application_id)
  JOIN cv.candidate_profile_v2 pr
   ON (pr.tenant_id,pr.candidate_id)=(a0.tenant_id,a0.candidate_id)
 ) ORDER BY ps.id FOR SHARE
 LOOP
  PERFORM cv.lock_authority_policies(t,to_jsonb(sc));
 END LOOP;
 FOR item IN SELECT x.scope_id,x.application_id
  FROM unnest(scopes,apps) WITH ORDINALITY x(scope_id,application_id,place) ORDER BY x.place
 LOOP
  SELECT * INTO a FROM cv.application
  WHERE (tenant_id,scope_id,id)=(t,item.scope_id,item.application_id) FOR SHARE;
  IF NOT FOUND OR a.removed_at IS NOT NULL THEN CONTINUE; END IF;
  SELECT * INTO sc FROM cv.privacy_scope WHERE (tenant_id,id)=(t,a.scope_id);
  IF NOT FOUND OR sc.revoked_at IS NOT NULL OR sc.consent_expires_at<=clock_timestamp()
  OR NOT cv.authority_policies_live(t,to_jsonb(sc),clock_timestamp()) THEN
   CONTINUE;
  END IF;
  IF NOT cv.application_visible_v1(a) THEN CONTINUE; END IF;
  INSERT INTO cv.screening_item(tenant_id,scope_id,run_id,position_id,application_id,added_by)
  VALUES(t,a.scope_id,r.id,r.position_id,a.id,u);
 END LOOP;
 PERFORM cv.command_finish_v2('evaluation.screening_rescore',key,fingerprint,NULL,r.id);
 RETURN cv.screening_rescore_result_v1(r,true,false);
END $$;

-- 0071's assessment, checking for a deleted application via application_write_lock_v1.
CREATE OR REPLACE FUNCTION cv.assessment_write_v1(target uuid,expected integer,key uuid,body jsonb,reason_cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; a cv.application; rd cv.rubric_definition; x cv.assessment;
 current_revision integer; current_id uuid; fingerprint cv.digest; prior uuid; item jsonb; c jsonb;
 numerator numeric := 0; denominator numeric := 0; weighted_unknown boolean := false;
 rating_level integer; weight numeric; keys text[]; rated text[]; total numeric; exact text;
 note text; rule jsonb; state text; states jsonb := '{}'::jsonb; policy jsonb; outcome text;
 matched integer; interval_item jsonb; lower_bound numeric; upper_bound numeric; chosen text;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 note:=body->>'reason';
 IF target IS NULL OR expected IS NULL OR expected<0 OR key IS NULL OR reason_cap IS NULL
 OR reason_cap NOT BETWEEN 1 AND 10000 OR coalesce(jsonb_typeof(body),'')<>'object'
 OR coalesce(jsonb_typeof(body->'ratings'),'')<>'array'
 OR coalesce(body->>'recommendation','') NOT IN ('tot','xem_xet','loai','pending')
 OR coalesce(jsonb_typeof(body->'mandatory'),'')<>'object'
 OR coalesce(jsonb_typeof(body->'reasons'),'')<>'array'
 OR (note IS NOT NULL AND (char_length(note)>reason_cap OR note ~ '[\x01-\x08\x0b-\x1f\x7f]'
     OR btrim(note)='')) THEN
  RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(a.scope_id,target,expected,body)::text,'UTF8')),'hex');
 prior:=cv.phase12_command_begin_v1('evaluation.assessment',key,fingerprint);
 -- Serialize assessment writes per application; assessment rows stay insert-only.
 a:=cv.application_write_lock_v1(a,true);
 -- A retry of a committed write replays it even if the application was archived since.
 IF prior IS NOT NULL THEN
  SELECT * INTO x FROM cv.assessment WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('assessment',cv.assessment_record_v1(x),'replayed',true);
 END IF;
 IF NOT cv.application_visible_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 IF a.rubric_definition_id IS NULL THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 SELECT * INTO rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(t,a.position_id,a.rubric_definition_id);
 IF NOT FOUND OR rd.status<>'approved' THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 SELECT revision,id INTO current_revision,current_id FROM cv.assessment
 WHERE (tenant_id,application_id)=(t,target) ORDER BY revision DESC LIMIT 1;
 IF coalesce(current_revision,0)<>expected THEN
  RAISE EXCEPTION 'ASSESSMENT_REVISION_CONFLICT' USING ERRCODE='P1503';
 END IF;
 IF expected>0 AND note IS NULL THEN
  RAISE EXCEPTION 'ASSESSMENT_REASON_REQUIRED' USING ERRCODE='P1505';
 END IF;
 -- Ratings must name every rubric criterion exactly once.
 SELECT array_agg(value->>'key' ORDER BY value->>'key') INTO keys
 FROM jsonb_array_elements(rd.definition->'criteria');
 SELECT array_agg(value->>'criterion_key' ORDER BY value->>'criterion_key') INTO rated
 FROM jsonb_array_elements(body->'ratings');
 IF keys IS NULL OR rated IS DISTINCT FROM keys
 OR (SELECT count(DISTINCT value->>'criterion_key') FROM jsonb_array_elements(body->'ratings'))
  <> cardinality(keys) THEN
  RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
 END IF;
 FOR c IN SELECT value FROM jsonb_array_elements(rd.definition->'criteria') LOOP
  SELECT value INTO item FROM jsonb_array_elements(body->'ratings')
  WHERE value->>'criterion_key'=c->>'key';
  IF coalesce(jsonb_typeof(item->'level'),'missing') NOT IN ('null','number')
  OR coalesce(item->>'source','') NOT IN ('staff','ai_confirmed','ai_overridden')
  OR coalesce(jsonb_typeof(item->'evidence_confirmed'),'')<>'boolean' THEN
   RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
  END IF;
  weight:=(c->>'weight')::numeric;
  rating_level:=NULL;
  IF jsonb_typeof(item->'level')='number' THEN
   IF (item->>'level') !~ '^[1-5]$' THEN
    RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
   END IF;
   rating_level:=(item->>'level')::integer;
   IF NOT (item->>'evidence_confirmed')::boolean THEN
    RAISE EXCEPTION 'ASSESSMENT_EVIDENCE_REQUIRED' USING ERRCODE='P1506';
   END IF;
   IF weight>0 THEN
    numerator:=numerator+weight*rating_level; denominator:=denominator+weight;
   END IF;
  ELSIF weight>0 THEN
   weighted_unknown:=true;
  END IF;
  rule:=c->'mandatory';
  state:=CASE
   WHEN coalesce(jsonb_typeof(rule),'')<>'object' THEN 'not_required'
   WHEN rating_level IS NULL THEN 'unknown'
   WHEN rule->>'kind'='minimum_level' THEN
    CASE WHEN rating_level>=(rule->>'level')::integer THEN 'pass' ELSE 'fail' END
   WHEN rule->>'kind'='evidence_present' THEN
    CASE WHEN (item->>'evidence_confirmed')::boolean THEN 'pass' ELSE 'fail' END
   END;
  IF state IS NULL THEN RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502'; END IF;
  states:=states||jsonb_build_object(c->>'key',state);
 END LOOP;
 exact:=body->>'exact_total';
 total:=(body->>'total')::numeric;
 IF weighted_unknown THEN
  IF exact IS NOT NULL OR total IS NOT NULL THEN
   RAISE EXCEPTION 'ASSESSMENT_TOTAL_MISMATCH' USING ERRCODE='P1504';
  END IF;
 ELSIF denominator=0 OR exact IS NULL OR total IS NULL
 -- Half-up to two places: total-0.005 <= exact < total+0.005, compared exactly.
 OR NOT ((total-0.005)*denominator<=numerator AND numerator<(total+0.005)*denominator)
 OR (exact ~ '^[0-9]+(\.[0-9]+)?$' AND exact::numeric*denominator<>numerator)
 OR (exact ~ '^[0-9]+/[0-9]+$' AND split_part(exact,'/',1)::numeric*denominator
     <>split_part(exact,'/',2)::numeric*numerator) THEN
  RAISE EXCEPTION 'ASSESSMENT_TOTAL_MISMATCH' USING ERRCODE='P1504';
 END IF;
 -- Recommendation precedence: missing policy, Unknown, mandatory fail, exact interval.
 policy:=rd.definition->'policy';
 IF coalesce(jsonb_typeof(policy),'')<>'object' OR policy->>'precedence' IS DISTINCT FROM
  'missing_policy_then_unknown_then_mandatory_fail_then_exact_interval' THEN
  outcome:='pending';
 ELSIF weighted_unknown OR EXISTS(SELECT 1 FROM jsonb_each_text(states) WHERE value='unknown') THEN
  outcome:='pending';
 ELSIF EXISTS(SELECT 1 FROM jsonb_each_text(states) WHERE value='fail') THEN
  outcome:=policy->>'mandatory_fail';
 ELSE
  matched:=0;
  FOR interval_item IN SELECT value FROM jsonb_array_elements(policy->'intervals') LOOP
   lower_bound:=(interval_item->>'lower')::numeric; upper_bound:=(interval_item->>'upper')::numeric;
   -- Compare numerator/denominator with each bound exactly (denominator > 0).
   IF (CASE WHEN (interval_item->>'lower_closed')::boolean THEN numerator>=lower_bound*denominator
        ELSE numerator>lower_bound*denominator END)
   AND (CASE WHEN (interval_item->>'upper_closed')::boolean THEN numerator<=upper_bound*denominator
        ELSE numerator<upper_bound*denominator END) THEN
    matched:=matched+1; chosen:=interval_item->>'recommendation';
   END IF;
  END LOOP;
  outcome:=CASE WHEN matched=1 THEN chosen ELSE 'pending' END;
 END IF;
 IF body->'mandatory' IS DISTINCT FROM states OR body->>'recommendation' IS DISTINCT FROM outcome THEN
  RAISE EXCEPTION 'ASSESSMENT_TOTAL_MISMATCH' USING ERRCODE='P1504';
 END IF;
 INSERT INTO cv.assessment(tenant_id,scope_id,id,application_id,revision,previous_id,position_id,
  rubric_definition_id,exact_total,total,recommendation,mandatory,reasons,actor_id,reason,ai_proposal_id)
 VALUES(t,a.scope_id,gen_random_uuid(),target,expected+1,current_id,a.position_id,
  a.rubric_definition_id,exact,total,body->>'recommendation',body->'mandatory',body->'reasons',u,note,
  (body->>'ai_proposal_id')::uuid)
 RETURNING * INTO x;
 INSERT INTO cv.assessment_rating(tenant_id,scope_id,assessment_id,criterion_key,level,source,
  evidence_confirmed,override_reason)
 SELECT t,a.scope_id,x.id,value->>'criterion_key',
  CASE WHEN jsonb_typeof(value->'level')='number' THEN (value->>'level')::smallint END,
  value->>'source',(value->>'evidence_confirmed')::boolean,value->>'override_reason'
 FROM jsonb_array_elements(body->'ratings');
 PERFORM cv.command_finish_v2('evaluation.assessment',key,fingerprint,a.scope_id,x.id);
 RETURN jsonb_build_object('assessment',cv.assessment_record_v1(x),'replayed',false);
END $$;

-- 0071's AI job request, checking for a deleted application via application_write_lock_v1.
CREATE OR REPLACE FUNCTION cv.ai_job_create_v1(target uuid,key uuid,runner uuid,secret_digest cv.digest)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; a cv.application; rd cv.rubric_definition; j cv.ai_assessment_job;
 fingerprint cv.digest; prior uuid; f cv.file_intent; upload_version integer;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF target IS NULL OR key IS NULL OR runner IS NULL OR secret_digest IS NULL THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(a.scope_id,target));
 prior:=cv.phase12_command_begin_v1('evaluation.ai_job',key,fingerprint);
 -- Lock the company first, as company_delete_v2 does, and serialize job creation per application.
 a:=cv.application_write_lock_v1(a,true);
 IF prior IS NOT NULL THEN
  SELECT * INTO j FROM cv.ai_assessment_job WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('job',cv.ai_job_record_v1(j),'replayed',true);
 END IF;
 IF NOT cv.fairness_source_live_v1(a.scope_id,a.id) THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 IF a.rubric_definition_id IS NOT NULL THEN
  SELECT * INTO rd FROM cv.rubric_definition
  WHERE (tenant_id,position_id,id)=(t,a.position_id,a.rubric_definition_id);
 END IF;
 IF rd.id IS NULL OR rd.status<>'approved' THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 IF EXISTS (SELECT 1 FROM cv.ai_assessment_job WHERE (tenant_id,application_id)=(t,target)
  AND state IN ('queued','running')) THEN
  RAISE EXCEPTION 'AI_BUSY' USING ERRCODE='P1701';
 END IF;
 -- Chosen under the scope lock and read back by ai_assessment_source_v1 through the job.
 f:=cv.ai_source_upload_v1(t,a.scope_id,NULL);
 SELECT p.version_number INTO upload_version FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(t,a.scope_id,f.id);
 INSERT INTO cv.ai_assessment_job(tenant_id,scope_id,id,application_id,position_id,
  rubric_definition_id,source_document_id,source_version,state,runner_id,runner_digest,created_by)
 VALUES(t,a.scope_id,gen_random_uuid(),target,a.position_id,a.rubric_definition_id,
  f.storage_document_id,upload_version,'queued',runner,secret_digest,u)
 RETURNING * INTO j;
 PERFORM cv.command_finish_v2('evaluation.ai_job',key,fingerprint,a.scope_id,j.id);
 RETURN jsonb_build_object('job',cv.ai_job_record_v1(j),'replayed',false);
END $$;

-- 0071's AI job of a run, checking for a deleted application via application_write_lock_v1.
CREATE OR REPLACE FUNCTION cv.ai_job_create_v2(target uuid,run uuid,key uuid,runner uuid,secret_digest cv.digest)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; a cv.application; r cv.screening_run; rd cv.rubric_definition;
 j cv.ai_assessment_job; fingerprint cv.digest; prior uuid; f cv.file_intent; upload_version integer;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF target IS NULL OR run IS NULL OR key IS NULL OR runner IS NULL OR secret_digest IS NULL THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(a.scope_id,target,run));
 prior:=cv.phase12_command_begin_v1('evaluation.ai_job_run',key,fingerprint);
 -- Serialize job creation per application, like assessment writes.
 a:=cv.application_write_lock_v1(a,true);
 IF prior IS NOT NULL THEN
  SELECT * INTO j FROM cv.ai_assessment_job WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('job',cv.ai_job_record_v1(j),'replayed',true);
 END IF;
 IF NOT cv.application_visible_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,run);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 PERFORM cv.screening_position_v1(t,r.position_id);
 IF NOT EXISTS(SELECT 1 FROM cv.screening_item i
  WHERE (i.tenant_id,i.scope_id,i.run_id,i.application_id)=(t,a.scope_id,run,target)) THEN
  RAISE EXCEPTION 'SCREENING_ITEM_NOT_FOUND' USING ERRCODE='P1907';
 END IF;
 SELECT * INTO rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(t,r.position_id,r.rubric_definition_id);
 IF rd.id IS NULL OR rd.status<>'approved' THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 IF EXISTS (SELECT 1 FROM cv.ai_assessment_job WHERE (tenant_id,application_id)=(t,target)
  AND state IN ('queued','running')) THEN
  RAISE EXCEPTION 'AI_BUSY' USING ERRCODE='P1701';
 END IF;
 -- Chosen under the scope lock and read back by ai_assessment_source_v1 through the job.
 f:=cv.ai_source_upload_v1(t,a.scope_id,NULL);
 SELECT p.version_number INTO upload_version FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(t,a.scope_id,f.id);
 INSERT INTO cv.ai_assessment_job(tenant_id,scope_id,id,application_id,position_id,
  rubric_definition_id,source_document_id,source_version,state,runner_id,runner_digest,created_by,
  screening_run_id)
 VALUES(t,a.scope_id,gen_random_uuid(),target,r.position_id,r.rubric_definition_id,
  f.storage_document_id,upload_version,'queued',runner,secret_digest,u,run)
 RETURNING * INTO j;
 PERFORM cv.command_finish_v2('evaluation.ai_job_run',key,fingerprint,a.scope_id,j.id);
 RETURN jsonb_build_object('job',cv.ai_job_record_v1(j),'replayed',false);
END $$;

-- Sole source of effective candidate read limits: for each dimension, the smaller of the
-- installed limit and every live valid resource policy, or null when either is missing.
CREATE FUNCTION cv.candidate_effective_limits_v1(t uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE installed jsonb;
 central_page integer; central_duplicate integer; central_search integer;
 policy_page integer; policy_duplicate integer; policy_search integer;
BEGIN
 installed:=cv.candidate_installed_limits()->'definition';
 central_page:=(installed->>'max_page_size')::integer;
 central_duplicate:=(installed->>'duplicate_limit')::integer;
 central_search:=(installed->>'search_characters')::integer;
 SELECT
  min((v.definition->>'candidate_max_page_size')::integer),
  min((v.definition->>'candidate_duplicate_limit')::integer),
  min((v.definition->>'candidate_search_characters')::integer)
 INTO policy_page,policy_duplicate,policy_search
 FROM cv.policy_version v
 WHERE v.tenant_id=t AND v.kind='resource' AND cv.policy_live(t,v.id,'resource')
 AND cv.candidate_policy_definition_v2(v.kind,v.definition);
 RETURN jsonb_build_object(
  'max_page_size',CASE WHEN central_page IS NOT NULL AND policy_page IS NOT NULL
   THEN least(central_page,policy_page) END,
  'duplicate_limit',CASE WHEN central_duplicate IS NOT NULL AND policy_duplicate IS NOT NULL
   THEN least(central_duplicate,policy_duplicate) END,
  'search_characters',CASE WHEN central_search IS NOT NULL AND policy_search IS NOT NULL
   THEN least(central_search,policy_search) END
 );
END $$;

-- 0040's read cap, reading its effective limit from candidate_effective_limits_v1.
CREATE OR REPLACE FUNCTION cv.candidate_read_cap_v2(t uuid,cap integer,dimension text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE maximum integer;
BEGIN
 IF dimension IS NULL
 OR dimension NOT IN ('candidate_max_page_size','candidate_duplicate_limit','candidate_search_characters')
 OR cap IS NULL OR cap<1 THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';
 END IF;
 maximum:=(cv.candidate_effective_limits_v1(t)->>CASE dimension
  WHEN 'candidate_max_page_size' THEN 'max_page_size'
  WHEN 'candidate_duplicate_limit' THEN 'duplicate_limit'
  ELSE 'search_characters' END)::integer;
 IF maximum IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';
 END IF;
 IF cap>maximum THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';
 END IF;
END $$;

-- Staff wrapper exposing the current tenant's effective candidate read limits.
CREATE FUNCTION cv.staff_candidate_limits_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;
BEGIN
 a:=cv.staff_require_v2('candidate.read');
 RETURN cv.candidate_effective_limits_v1((a->>'tenant_id')::uuid);
END $$;

REVOKE ALL ON FUNCTION
 cv.application_write_lock_v1(cv.application,boolean),
 cv.candidate_effective_limits_v1(uuid),
 cv.staff_candidate_limits_v1(),
 cv.staff_pdf_parse_release_v1(uuid,bytea,text)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION
 cv.staff_candidate_limits_v1(),
 cv.staff_pdf_parse_release_v1(uuid,bytea,text)
 TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
