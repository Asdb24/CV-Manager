-- Repairs of defects proven on a running application (22/12/2026). Each function below is
-- replaced whole; only the lines its comment names differ from the version it replaces.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Staff can open this upload now: finalized, neither removed nor invalidated, and cleared by the
-- security check (the rule AI 1's own source upload follows). A NULL document is no upload.
CREATE FUNCTION cv.upload_openable_v1(t uuid,scope uuid,document uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT document IS NOT NULL AND (cv.ai_source_upload_v1(t,scope,document)).id IS NOT NULL
$$;

-- 0051's rule, and the reviewed upload must still be open to staff: facts of a removed CV (often
-- another person's) are not evidence. Stored assessments keep the citations they were saved with.
CREATE OR REPLACE FUNCTION cv.fact_review_usable_v1(r cv.fact_review) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT r.decision<>'rejected' AND NOT EXISTS (SELECT 1 FROM cv.fact_review n
  WHERE (n.tenant_id,n.scope_id,n.document_id,n.content_digest,n.definition_digest,n.item)=
  (r.tenant_id,r.scope_id,r.document_id,r.content_digest,r.definition_digest,r.item)
  AND n.revision>r.revision)
  AND cv.upload_openable_v1(r.tenant_id,r.scope_id,r.document_id)
$$;

-- 0051's count, over what staff can still review: the last reading of each upload they can open.
-- Nobody can review the facts of a removed CV or of an earlier parser's reading that a new one
-- replaced, so they must not ask for a citation either.
CREATE OR REPLACE FUNCTION cv.assessment_reviewable_v1(t uuid,scope uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT count(*)::integer FROM cv.staff_pdf_extraction e
 CROSS JOIN LATERAL jsonb_array_elements(e.result->'assertions') a
 WHERE (e.tenant_id,e.scope_id)=(t,scope) AND a->>'kind' NOT IN ('contact','private')
 AND EXISTS (SELECT 1 FROM cv.file_intent i
  WHERE (i.tenant_id,i.scope_id,i.storage_instance_id,i.content_digest)=
  (e.tenant_id,e.scope_id,e.instance_id,e.content_digest)
  AND cv.upload_openable_v1(i.tenant_id,i.scope_id,i.storage_document_id)
  AND e.definition_digest=(SELECT r.definition_digest FROM cv.staff_pdf_parse_attempt r
   WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.state)=
   (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_document_id,'ready')
   ORDER BY r.closed_at DESC LIMIT 1))
$$;

-- 0021's throttle, with a window that starts in the future (the PC clock was ahead and has been
-- corrected) treated as expired. It would otherwise stay open, and full, until that date.
CREATE OR REPLACE FUNCTION cv.auth_login_begin(i uuid,login text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; a cv.auth_attempt; h cv.digest; u cv.staff_user;
 instant timestamptz; oldest timestamptz; BEGIN
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 IF NOT FOUND OR w.instance_id IS DISTINCT FROM i OR w.state<>'initialized' THEN
  RETURN jsonb_build_object('admitted',false); END IF;
 instant:=clock_timestamp();
 oldest:=instant-make_interval(secs=>(w.policy->>'attempt_window_seconds')::integer);
 IF w.window_started<=oldest OR w.window_started>instant THEN
  UPDATE cv.auth_installation SET window_started=instant,attempts=0 WHERE singleton;
  w.attempts:=0;
  DELETE FROM cv.auth_attempt WHERE window_started<=oldest OR window_started>instant;
 END IF;
 IF w.attempts>=(w.policy->>'global_attempt_limit')::integer THEN
  RETURN jsonb_build_object('admitted',false); END IF;
 UPDATE cv.auth_installation SET attempts=attempts+1 WHERE singleton;
 h:=encode(sha256(convert_to(login,'UTF8')),'hex');
 SELECT * INTO a FROM cv.auth_attempt WHERE login_digest=h;
 IF FOUND AND a.window_started>oldest AND a.window_started<=instant THEN
  IF a.attempts>=(w.policy->>'account_attempt_limit')::integer THEN
   RETURN jsonb_build_object('admitted',false); END IF;
  UPDATE cv.auth_attempt SET attempts=attempts+1 WHERE login_digest=h;
 ELSE
  INSERT INTO cv.auth_attempt VALUES(h,instant,1) ON CONFLICT(login_digest)
  DO UPDATE SET window_started=excluded.window_started,attempts=1;
 END IF;
 SELECT s.* INTO u FROM cv.staff_user s JOIN cv.membership m ON (m.tenant_id,m.user_id)=(s.tenant_id,s.id)
 WHERE s.tenant_id=w.tenant_id AND s.login_name=login AND s.active AND m.active FOR SHARE OF s,m;
 IF NOT FOUND THEN RETURN jsonb_build_object('admitted',true,'credential',NULL); END IF;
 RETURN jsonb_build_object('admitted',true,'credential',
  jsonb_build_object('user_id',u.id,'credential_hash',u.credential_hash));
END $$;

-- 0064's login finish, clearing the account's own sign-in throttle on a successful sign-in so
-- a forced password change after wrong tries is not throttled; the installation limit stays.
CREATE OR REPLACE FUNCTION cv.auth_login_finish_v2(i uuid,u uuid,observed_hash text,token_hash cv.digest,
 replace_oldest boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; actor cv.staff_user; member cv.membership;
 sid uuid; expiry timestamptz; oldest uuid; BEGIN
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 IF w.instance_id IS DISTINCT FROM i OR w.state<>'initialized' OR token_hash IS NULL
 OR replace_oldest IS NULL THEN
  RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO actor FROM cv.staff_user WHERE (tenant_id,id)=(w.tenant_id,u) FOR SHARE;
 SELECT * INTO member FROM cv.membership WHERE (tenant_id,user_id)=(w.tenant_id,u) FOR SHARE;
 IF actor.id IS NULL OR member.user_id IS NULL OR NOT actor.active OR NOT member.active
 OR actor.credential_hash IS DISTINCT FROM observed_hash THEN
  RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM cv.staff_session WHERE (tenant_id,user_id)=(w.tenant_id,u)
 AND revoked_at IS NULL AND expires_at>clock_timestamp())>=(w.policy->>'session_limit')::integer
 THEN
  IF NOT replace_oldest THEN RETURN NULL; END IF;
  -- Close exactly one session, the oldest live one, so the count drops below the limit.
  SELECT id INTO oldest FROM cv.staff_session WHERE (tenant_id,user_id)=(w.tenant_id,u)
  AND revoked_at IS NULL AND expires_at>clock_timestamp()
  ORDER BY created_at, id LIMIT 1 FOR UPDATE;
  UPDATE cv.staff_session SET revoked_at=clock_timestamp(),end_reason='replaced'
  WHERE (tenant_id,id)=(w.tenant_id,oldest);
  INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
  VALUES(i,u,'session-replace',oldest);
  IF (SELECT count(*) FROM cv.staff_session WHERE (tenant_id,user_id)=(w.tenant_id,u)
  AND revoked_at IS NULL AND expires_at>clock_timestamp())>=(w.policy->>'session_limit')::integer
  THEN RETURN NULL; END IF;
 END IF;
 sid:=gen_random_uuid(); expiry:=clock_timestamp()+make_interval(secs=>(w.policy->>'session_ttl_seconds')::integer);
 INSERT INTO cv.staff_session(tenant_id,id,user_id,token_digest,expires_at)
 VALUES(w.tenant_id,sid,u,token_hash,expiry);
 INSERT INTO cv.auth_session VALUES(w.tenant_id,sid,i);
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id) VALUES(i,u,'login',sid);
 DELETE FROM cv.auth_attempt WHERE login_digest=encode(sha256(convert_to(actor.login_name,'UTF8')),'hex');
 RETURN jsonb_build_object('instance_id',i,'tenant_id',w.tenant_id,'user_id',u,'session_id',sid,
 'login_name',actor.login_name,'role',member.role,'expires_at',expiry,
 'display_name',actor.display_name,'password_change_required',actor.password_change_required);
END $$;

-- 0040's list, with activated_at: a policy activated while the PC clock was ahead is not live yet.
CREATE OR REPLACE FUNCTION cv.auth_policy_list_v2(after_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;cap integer;result jsonb;BEGIN
 a:=cv.staff_require_v2('staff.manage');SELECT (policy->>'page_size')::integer INTO cap FROM cv.auth_installation WHERE singleton;
 SELECT coalesce(jsonb_agg(value ORDER BY id),'[]') INTO result FROM (
  SELECT p.id,jsonb_build_object('policy_id',p.id,'kind',p.kind,'version',p.version,'owner_user_id',p.owner_user_id,
  'owner_role',p.owner_role,'activated_at',p.activated_at,'expires_at',p.expires_at,'revoked',EXISTS(SELECT 1 FROM cv.policy_revocation r
   WHERE (r.tenant_id,r.policy_id)=(p.tenant_id,p.id)),'definition',p.definition) value
  FROM cv.policy_version p WHERE p.tenant_id=(a->>'tenant_id')::uuid AND p.kind<>'purpose'
  AND (after_id IS NULL OR p.id>after_id) ORDER BY p.id LIMIT cap
 ) page;RETURN result;
END $$;

-- The person's profile as it is now, its scope held against an edit, a withdrawal or an erasure
-- until this transaction ends; NULL once erased. The scope is locked first and the profile read
-- again after the wait, because an edit moves the profile to a new scope. Only the scope is
-- locked: an edit locks the profile before the scope, an erasure the scope before the profile.
CREATE FUNCTION cv.candidate_profile_current_v1(t uuid,target uuid) RETURNS cv.candidate_profile_v2
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE c cv.candidate_profile_v2; held uuid;
BEGIN
 LOOP
  SELECT * INTO c FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target);
  EXIT WHEN NOT FOUND OR c.current_scope_id=held;
  held:=c.current_scope_id;
  PERFORM 1 FROM cv.privacy_scope WHERE (tenant_id,id)=(t,held) FOR SHARE;
 END LOOP;
 RETURN c;
END $$;

-- 0040's guard of one person's reads, on the profile as it is now.
CREATE OR REPLACE FUNCTION cv.candidate_profile_guard_v2(t uuid,target uuid,active_required boolean)
RETURNS cv.candidate_profile_v2 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;c cv.candidate_profile_v2;s cv.privacy_scope;BEGIN
 a:=cv.staff_require_v2('candidate.read');
 IF t IS DISTINCT FROM (a->>'tenant_id')::uuid THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108';END IF;
 c:=cv.candidate_profile_current_v1(t,target);
 IF c.candidate_id IS NULL THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108';END IF;
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(t,c.current_scope_id);
 IF NOT FOUND OR s.candidate_id IS DISTINCT FROM target OR NOT cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 OR (active_required AND (s.revoked_at IS NOT NULL OR s.consent_expires_at<=clock_timestamp())) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102';END IF;
 PERFORM cv.candidate_obligation(t,s.id,active_required,NOT active_required);RETURN c;
END $$;

-- 0040's page: each person listed is read as they are now, so one that is erased or edited while
-- the page is built no longer fails the whole page.
CREATE OR REPLACE FUNCTION cv.candidate_page_v2(after_id uuid,term text,archived boolean,cap integer,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;listed uuid;c cv.candidate_profile_v2;items jsonb:='[]';next_id uuid;count_rows integer:=0;
 literal text;phone_term text;phone_literal text;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';END IF;
 PERFORM cv.candidate_read_cap_v2(t,cap,'candidate_max_page_size');
 IF term IS NOT NULL AND term<>'' THEN PERFORM cv.candidate_read_cap_v2(t,char_length(term),'candidate_search_characters');END IF;
 IF archived IS NULL OR (term IS NOT NULL AND term ~ '[[:cntrl:]]') THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';END IF;
 literal:=replace(replace(replace(cv.company_comparison_v1(term),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 phone_term:=regexp_replace(normalize(term,NFKC),'[[:space:]().-]','','g');
 phone_literal:=replace(replace(replace(phone_term,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 FOR listed IN SELECT x.candidate_id FROM cv.candidate_profile_v2 x JOIN cv.privacy_scope s
 ON (s.tenant_id,s.id)=(x.tenant_id,x.current_scope_id)
 LEFT JOIN cv.candidate_normalization n ON (n.tenant_id,n.scope_id)=(x.tenant_id,x.current_scope_id)
 WHERE x.tenant_id=t AND (after_id IS NULL OR x.candidate_id>after_id) AND (archived OR x.archived_at IS NULL)
 AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 AND (term IS NULL OR term='' OR (s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp()
 AND (n.name_key LIKE '%'||literal||'%' OR n.email_key LIKE '%'||literal||'%'
 OR (phone_term<>'' AND n.phone_key LIKE '%'||phone_literal||'%'))))
 ORDER BY x.candidate_id LIMIT cap+1 LOOP
  count_rows:=count_rows+1;IF count_rows>cap THEN EXIT;END IF;next_id:=listed;
  c:=cv.candidate_profile_current_v1(t,listed);
  -- Erased, or archived, since the page was selected: the cursor still moves past it.
  CONTINUE WHEN c.candidate_id IS NULL OR (c.archived_at IS NOT NULL AND NOT archived);
  items:=items||jsonb_build_array(cv.candidate_read_record_v2(c));
 END LOOP;
 RETURN jsonb_build_object('items',items,'next_after',CASE WHEN count_rows>cap THEN next_id ELSE NULL END,'limit',cap,'constraints',bounds);
END $$;

-- 0040's duplicates, with the same reading of each match.
CREATE OR REPLACE FUNCTION cv.candidate_duplicates_v2(target uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;base cv.candidate_profile_v2;n cv.candidate_normalization;c record;latest cv.candidate_profile_v2;
 items jsonb:='[]';fields jsonb;label text;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 base:=cv.candidate_profile_guard_v2(t,target,true);PERFORM cv.candidate_read_cap_v2(t,cap,'candidate_duplicate_limit');
 SELECT * INTO n FROM cv.candidate_normalization WHERE (tenant_id,scope_id)=(t,base.current_scope_id);
 FOR c IN SELECT x.*,other.email_key,other.phone_key FROM cv.candidate_profile_v2 x
 JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(x.tenant_id,x.current_scope_id)
 JOIN cv.candidate_normalization other ON (other.tenant_id,other.scope_id)=(x.tenant_id,x.current_scope_id)
 WHERE x.tenant_id=t AND x.candidate_id<>target AND x.archived_at IS NULL AND s.revoked_at IS NULL
 AND s.consent_expires_at>clock_timestamp() AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 AND ((n.email_key IS NOT NULL AND other.email_key=n.email_key) OR (n.phone_key IS NOT NULL AND other.phone_key=n.phone_key))
 ORDER BY x.candidate_id LIMIT cap LOOP
  latest:=cv.candidate_profile_current_v1(t,c.candidate_id);
  -- Erased or changed since the match: what it matched on is no longer theirs.
  CONTINUE WHEN latest.revision IS DISTINCT FROM c.revision;
  PERFORM cv.candidate_obligation(t,c.current_scope_id,true,false);fields:='[]';
  IF n.email_key IS NOT NULL AND n.email_key=c.email_key THEN fields:=fields||'"email"'::jsonb;END IF;
  IF n.phone_key IS NOT NULL AND n.phone_key=c.phone_key THEN fields:=fields||'"phone"'::jsonb;END IF;
  SELECT r.display_name INTO label FROM cv.candidate_assertion z JOIN cv.contact_revision r
   ON (r.tenant_id,r.scope_id,r.id)=(z.tenant_id,z.scope_id,z.contact_id) WHERE (z.tenant_id,z.scope_id)=(t,c.current_scope_id);
  items:=items||jsonb_build_array(jsonb_build_object('id',c.candidate_id,'display_name',label,'matched_fields',fields));
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'automatic_merge',false);
END $$;

-- 0056's rows. A cursor carries an exact total, which has at most 130 characters: the average of
-- weights that sum to 100 has two decimals more than a weight, itself at most 128 characters
-- (report_contracts.CursorTotal).
CREATE OR REPLACE FUNCTION cv.report_rows_v2(filter_company uuid,filter_position uuid,sort text,after_total text,
 after_id uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; item record; items jsonb:='[]'; direction numeric; after_key numeric;
 last_total numeric; last_id uuid; has_more boolean:=false; label text; instant timestamptz;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 -- The API supplies the page size; 5000 is the export ceiling.
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 5000 OR sort IS NULL OR sort NOT IN ('total_desc','total_asc')
 OR (after_total IS NOT NULL AND (after_id IS NULL OR after_total !~ '^[0-9]+(\.[0-9]+)?$'
     OR char_length(after_total)>130)) THEN
  RAISE EXCEPTION 'REPORT_INPUT_INVALID' USING ERRCODE='P1801';
 END IF;
 PERFORM cv.report_filter_v1(t,filter_company,filter_position);
 instant:=clock_timestamp();
 direction:=CASE sort WHEN 'total_desc' THEN -1 ELSE 1 END;
 after_key:=direction*after_total::numeric;
 FOR item IN SELECT b.*,direction*b.sort_total AS sort_key
  FROM cv.report_base_v2(t,filter_company,filter_position) b
  WHERE after_id IS NULL
  OR (b.sort_total IS NULL AND (after_key IS NOT NULL OR b.application_id>after_id))
  OR (b.sort_total IS NOT NULL AND after_key IS NOT NULL
      AND (direction*b.sort_total,b.application_id)>(after_key,after_id))
  ORDER BY (b.sort_total IS NULL),direction*b.sort_total,b.application_id LIMIT cap+1
 LOOP
  IF jsonb_array_length(items)=cap THEN has_more:=true;EXIT;END IF;
  -- The name is private contact data: its consent must still be live at commit.
  PERFORM cv.candidate_obligation(t,item.name_scope,true,false);
  SELECT r.display_name INTO label FROM cv.candidate_assertion z JOIN cv.contact_revision r
   ON (r.tenant_id,r.scope_id,r.id)=(z.tenant_id,z.scope_id,z.contact_id)
  WHERE (z.tenant_id,z.scope_id)=(t,item.name_scope);
  items:=items||jsonb_build_array(jsonb_build_object(
   'application_id',item.application_id,'application_revision',item.application_revision,
   'candidate_id',item.candidate_id,'candidate_name',label,
   'company_id',item.company_id,'company_name',item.company_name,
   'position_id',item.position_id,'position_title',item.position_title,
   'stage',item.stage,
   'stage_label',CASE item.stage WHEN 'received' THEN 'Đã nhận' WHEN 'evaluating' THEN 'Đang đánh giá'
    WHEN 'interview' THEN 'Phỏng vấn' WHEN 'hired' THEN 'Đã tuyển'
    WHEN 'not_continuing' THEN 'Không tiếp tục' END,
   'rubric_version',item.rubric_version,
   'score_group',CASE WHEN item.total IS NULL THEN 'insufficient' ELSE 'scored' END,
   'assessment',CASE WHEN item.assessment_revision IS NULL THEN NULL ELSE jsonb_build_object(
    'revision',item.assessment_revision,
    'total',CASE WHEN item.total IS NULL THEN NULL ELSE to_char(item.total,'FM0.00') END,
    'exact_total',item.exact_total,'recommendation',item.recommendation,
    'mandatory',cv.report_mandatory_v1(item.mandatory),
    'rubric_version',item.assessment_rubric_version,'assessed_at',item.assessed_at,
    'ai_assisted',item.ai_assisted) END,
   'ai_job_state',item.ai_job_state));
  last_total:=item.sort_total;last_id:=item.application_id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'sort',sort,'as_of',instant,
  'next_after',CASE WHEN has_more THEN jsonb_build_object(
   'total',CASE WHEN last_total IS NULL THEN NULL ELSE last_total::text END,'id',last_id) END);
END $$;

-- 0058's rule without the clock. A scope pins only a policy that was in force when the scope was
-- written, so the start date can lie ahead of the clock only after the clock was set back, and
-- then the people recorded before could not be erased until that date came.
CREATE OR REPLACE FUNCTION cv.erasure_authority_v1(t uuid,p uuid,instant timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT EXISTS(SELECT 1 FROM cv.policy_version v WHERE (v.tenant_id,v.id,v.kind)=(t,p,'erasure'))
$$;

-- The PC clock can be corrected backwards at any moment, also while the AI works. The times of an
-- application's AI jobs and proposals never run backwards: 0052's checks refuse such a job (its
-- proposal was lost and the application stayed busy), and the newest one is found by its time.
CREATE FUNCTION cv.ai_job_times_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.created_at:=greatest(NEW.created_at,(SELECT max(j.created_at)+interval '1 microsecond'
   FROM cv.ai_assessment_job j
   WHERE (j.tenant_id,j.application_id)=(NEW.tenant_id,NEW.application_id)));
 END IF;
 IF NEW.started_at IS NOT NULL THEN
  NEW.started_at:=greatest(NEW.started_at,NEW.created_at);
 END IF;
 IF NEW.finished_at IS NOT NULL THEN
  NEW.finished_at:=greatest(NEW.finished_at,NEW.started_at,NEW.created_at);
 END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION cv.ai_proposal_times_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 NEW.created_at:=greatest(NEW.created_at,(SELECT max(p.created_at)+interval '1 microsecond'
  FROM cv.ai_assessment_proposal p
  WHERE (p.tenant_id,p.application_id)=(NEW.tenant_id,NEW.application_id)));
 RETURN NEW;
END $$;

-- 0060's document of a row, with the rule of staff_pdf_parse_read_v1 (0045): a reading that
-- succeeded stays the answer, whatever another attempt of the same file and parser ended with.
CREATE OR REPLACE FUNCTION cv.screening_document_v2(t uuid,scope uuid,definition cv.digest,f cv.file_intent)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE version_number integer; attempt cv.staff_pdf_parse_attempt; saved text;
BEGIN
 IF f.id IS NULL THEN
  RETURN jsonb_build_object('upload',CASE WHEN EXISTS(SELECT 1 FROM cv.staff_pdf_upload p
   JOIN cv.file_intent i ON (i.tenant_id,i.scope_id,i.id)=(p.tenant_id,p.scope_id,p.intent_id)
   JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id)
   WHERE (p.tenant_id,p.scope_id)=(t,scope) AND i.storage_epoch=s.privacy_epoch
   AND i.state='finalized' AND p.version_number IS NOT NULL
   AND i.storage_removed_at IS NULL) THEN 'held'
   WHEN EXISTS(SELECT 1 FROM cv.staff_pdf_upload p
   JOIN cv.file_intent i ON (i.tenant_id,i.scope_id,i.id)=(p.tenant_id,p.scope_id,p.intent_id)
   JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id)
   WHERE (p.tenant_id,p.scope_id)=(t,scope) AND i.storage_epoch=s.privacy_epoch
   AND i.state IN ('reserved','written','committed') AND i.expires_at>clock_timestamp()
   AND i.storage_removed_at IS NULL AND i.storage_invalidated_at IS NULL)
   THEN 'receiving' ELSE 'none' END,
   'document_id',NULL,'version_number',NULL,'extraction',NULL,'extraction_error',NULL);
 END IF;
 SELECT p.version_number INTO version_number FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(t,scope,f.id);
 SELECT * INTO attempt FROM cv.staff_pdf_parse_attempt a
 WHERE (a.tenant_id,a.scope_id,a.document_id,a.definition_digest,a.document_revision)=
  (t,scope,f.storage_document_id,definition,f.revision)
 ORDER BY (a.state='running') DESC,(a.state='ready') DESC,a.closed_at DESC,a.id LIMIT 1;
 IF attempt.state='ready' THEN
  SELECT e.result->>'state' INTO saved FROM cv.staff_pdf_extraction e
  WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
   (t,scope,attempt.instance_id,f.content_digest,definition);
 END IF;
 RETURN jsonb_build_object('upload','ready','document_id',f.storage_document_id,
  'version_number',version_number,
  'extraction',CASE WHEN attempt.id IS NULL THEN 'pending'
   WHEN attempt.state='running' AND attempt.deadline<=clock_timestamp() THEN 'failed'
   WHEN attempt.state='ready' THEN coalesce(saved,'failed')
   ELSE attempt.state END,
  'extraction_error',CASE WHEN attempt.state='running' AND attempt.deadline<=clock_timestamp()
   THEN 'EXTRACTION_INTERRUPTED' WHEN attempt.state='ready' AND saved IS NULL
   THEN 'EXTRACTION_SOURCE_UNAVAILABLE' ELSE attempt.error_code END);
END $$;

-- 0061's thread lookup, requiring an active recruiter whenever `creating` is true, even if
-- the thread already exists; reading an existing thread (`creating` false) still succeeds.
CREATE OR REPLACE FUNCTION cv.support_thread_v1(t uuid,u uuid,manager boolean,staff_user uuid,creating boolean)
RETURNS cv.support_thread LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE thr cv.support_thread;
BEGIN
 IF staff_user IS NULL OR manager IS NULL OR creating IS NULL THEN
  RAISE EXCEPTION 'SUPPORT_INPUT_INVALID' USING ERRCODE='P1971';
 END IF;
 IF NOT manager AND staff_user<>u THEN
  RAISE EXCEPTION 'SUPPORT_THREAD_NOT_FOUND' USING ERRCODE='P1972';
 END IF;
 IF creating THEN
  SELECT * INTO thr FROM cv.support_thread y WHERE (y.tenant_id,y.staff_user_id)=(t,staff_user)
  FOR UPDATE;
 ELSE
  SELECT * INTO thr FROM cv.support_thread y WHERE (y.tenant_id,y.staff_user_id)=(t,staff_user);
 END IF;
 IF FOUND AND NOT creating THEN RETURN thr; END IF;
 IF NOT EXISTS(SELECT 1 FROM cv.membership mb
  JOIN cv.staff_user su ON (su.tenant_id,su.id)=(mb.tenant_id,mb.user_id)
  WHERE (mb.tenant_id,mb.user_id)=(t,staff_user) AND mb.role='recruiter' AND mb.active AND su.active)
 THEN
  RAISE EXCEPTION 'SUPPORT_THREAD_NOT_FOUND' USING ERRCODE='P1972';
 END IF;
 IF thr.id IS NOT NULL OR NOT creating THEN RETURN thr; END IF;
 INSERT INTO cv.support_thread(tenant_id,id,staff_user_id) VALUES(t,gen_random_uuid(),staff_user)
 ON CONFLICT (tenant_id,staff_user_id) DO NOTHING;
 SELECT * INTO STRICT thr FROM cv.support_thread y
 WHERE (y.tenant_id,y.staff_user_id)=(t,staff_user) FOR UPDATE;
 RETURN thr;
END $$;

-- 0061's archiving, also of an announcement posted while the PC clock was ahead.
CREATE OR REPLACE FUNCTION cv.announcement_archive_v1(target uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; ann cv.center_announcement; fingerprint cv.digest; prior uuid;
BEGIN
 a:=cv.staff_require_v2('announcement.manage');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_INPUT_INVALID' USING ERRCODE='P1975';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(target));
 prior:=cv.phase12_command_begin_v1('announcement.archive',key,fingerprint);
 SELECT * INTO ann FROM cv.center_announcement x WHERE (x.tenant_id,x.id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_NOT_FOUND' USING ERRCODE='P1976';
 END IF;
 IF prior IS NOT NULL THEN
  RETURN jsonb_build_object('announcement',cv.announcement_record_v1(ann,u,true),'replayed',true);
 END IF;
 IF ann.archived_at IS NULL THEN
  UPDATE cv.center_announcement x SET archived_at=greatest(clock_timestamp(),x.created_at)
  WHERE (x.tenant_id,x.id)=(t,target) RETURNING * INTO ann;
 END IF;
 PERFORM cv.command_finish_v2('announcement.archive',key,fingerprint,NULL,target);
 RETURN jsonb_build_object('announcement',cv.announcement_record_v1(ann,u,true),'replayed',false);
END $$;

-- 0058's list, with a reason of its own for a record whose policies have not started (the PC clock
-- is behind, nothing has ended, and the record opens again once the clock is right), and `openable`
-- telling whether staff can still open the record (candidate_profile_guard_v2's exact condition).
CREATE OR REPLACE FUNCTION cv.erasure_due_v1(cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; instant timestamptz:=clock_timestamp();
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 -- Due: consent withdrawn or expired, or a pinned policy no longer live. `openable` tells
 -- whether staff can still open the record (candidate_profile_guard_v2: authority_policies_live).
 RETURN jsonb_build_object(
  'items',coalesce((SELECT jsonb_agg(d.item ORDER BY d.n) FROM (
   SELECT row_number() OVER (ORDER BY d0.ended NULLS LAST,d0.candidate_id) n,
    jsonb_build_object('candidate_id',d0.candidate_id,'consent_status',d0.state,
     'consent_ended_at',d0.ended,
     'applications',(SELECT count(*) FROM cv.application x
      WHERE (x.tenant_id,x.candidate_id)=(t,d0.candidate_id)),
     'positions',coalesce((SELECT jsonb_agg(q.title ORDER BY q.title) FROM (
       SELECT DISTINCT y.title FROM cv.application x JOIN cv.position y
       ON (y.tenant_id,y.id)=(x.tenant_id,x.position_id)
       WHERE (x.tenant_id,x.candidate_id)=(t,d0.candidate_id)) q),'[]'::jsonb),
     'erasure_allowed',coalesce((SELECT v.definition->'candidate_erasure_allowed'='true'::jsonb
      FROM cv.policy_version v WHERE (v.tenant_id,v.id)=(t,d0.erasure_policy_id)),false),
     'openable',d0.openable) item
   FROM (SELECT p.candidate_id,s.erasure_policy_id,
     CASE WHEN s.revoked_at IS NOT NULL THEN 'withdrawn'
      WHEN s.consent_expires_at<=instant THEN 'expired'
      -- A policy that ended counts first: setting the clock right brings none back.
      WHEN EXISTS(SELECT 1 FROM cv.policy_version v WHERE v.tenant_id=t
       AND v.id IN (s.source_policy_id,s.consent_policy_id,s.retention_policy_id,
        s.erasure_policy_id,s.resource_policy_id)
       AND (v.expires_at<=instant OR EXISTS(SELECT 1 FROM cv.policy_revocation r
        WHERE (r.tenant_id,r.policy_id)=(t,v.id)))) THEN 'policy_ended'
      ELSE 'policy_not_started' END state,
     CASE WHEN s.revoked_at IS NOT NULL THEN s.revoked_at
      WHEN s.consent_expires_at<=instant THEN s.consent_expires_at END ended,
     cv.authority_policies_live(t,to_jsonb(s),instant) openable
    FROM cv.candidate_profile_v2 p JOIN cv.privacy_scope s
     ON (s.tenant_id,s.id)=(p.tenant_id,p.current_scope_id)
    WHERE p.tenant_id=t AND (s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
     OR NOT cv.authority_policies_live(t,to_jsonb(s),instant))
    ORDER BY 4 NULLS LAST,1 LIMIT cap) d0) d),'[]'::jsonb),
  'files_pending',(SELECT count(*) FROM cv.erasure_request r
   WHERE r.tenant_id=t AND r.status='files_pending'));
END $$;

REVOKE ALL ON FUNCTION cv.upload_openable_v1(uuid,uuid,uuid),
 cv.candidate_profile_current_v1(uuid,uuid),cv.ai_job_times_v1(),cv.ai_proposal_times_v1()
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
RESET ROLE;
CREATE TRIGGER ai_job_times BEFORE INSERT OR UPDATE ON cv.ai_assessment_job
 FOR EACH ROW EXECUTE FUNCTION cv.ai_job_times_v1();
CREATE TRIGGER ai_proposal_times BEFORE INSERT ON cv.ai_assessment_proposal
 FOR EACH ROW EXECUTE FUNCTION cv.ai_proposal_times_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
