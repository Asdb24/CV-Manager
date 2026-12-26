-- What staff can no longer open is not worked on, and what they open is what they see. The hard
-- test before 0.1.2 found readers that each kept an older or shorter form of a rule another one
-- applied; every function below is brought to the rule its neighbours follow.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

-- company_delete_v2 deletes the rubrics, sources, JDs and positions of a company row by row, and
-- PostgreSQL then looks for rows still pointing at each one. Without these the look is a scan of
-- the whole table, of every company.
CREATE INDEX application_position ON cv.application(tenant_id,position_id);
CREATE INDEX assessment_rubric ON cv.assessment(tenant_id,position_id,rubric_definition_id);
CREATE INDEX ai_assessment_job_position_rubric
 ON cv.ai_assessment_job(tenant_id,position_id,rubric_definition_id);
CREATE INDEX ai_assessment_proposal_position_rubric
 ON cv.ai_assessment_proposal(tenant_id,position_id,rubric_definition_id);
CREATE INDEX fairness_check_rubric ON cv.fairness_check(tenant_id,position_id,rubric_definition_id);
CREATE INDEX position_change_position ON cv.position_change(tenant_id,position_id,jd_id);
CREATE INDEX rubric_change_position ON cv.rubric_change(tenant_id,position_id);
CREATE INDEX rubric_source_reference_source
 ON cv.rubric_source_reference(tenant_id,position_id,source_id);

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- The position, locked for share, when it and its company are active; else not found. The company
-- is locked first, as application_visible_v1 and company_delete_v2 do: in the other order a board
-- and a company deletion waited for each other.
CREATE OR REPLACE FUNCTION cv.screening_position_v1(t uuid,target uuid) RETURNS cv.position
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE p cv.position;
BEGIN
 PERFORM 1 FROM cv.company c WHERE (c.tenant_id,c.id)=(t,
  (SELECT x.company_id FROM cv.position x WHERE (x.tenant_id,x.id)=(t,target)))
  AND c.removed_at IS NULL FOR SHARE;
 IF FOUND THEN
  SELECT * INTO p FROM cv.position WHERE (tenant_id,id)=(t,target) AND removed_at IS NULL FOR SHARE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 RETURN p;
END $$;

-- 0043's rule for an erasure asked for now. One replayed after a restore (privacy_fence_replay_v1,
-- superuser only) was allowed when it was asked for, under the policy of that time.
CREATE OR REPLACE FUNCTION cv.storage_require_candidate_erasure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF NEW.replayed_at IS NULL AND EXISTS (SELECT 1 FROM cv.privacy_scope s
  WHERE (s.tenant_id,s.id)=(NEW.tenant_id,NEW.scope_id) AND s.candidate_id IS NOT NULL)
 AND NOT EXISTS (SELECT 1 FROM cv.policy_version p
  WHERE (p.tenant_id,p.id)=(NEW.tenant_id,NEW.erasure_policy_id)
  AND p.kind='erasure' AND p.definition->'candidate_erasure_allowed'='true'::jsonb) THEN
  RAISE EXCEPTION 'ERASURE_POLICY_REQUIRED' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;

-- 0040's rubric commands; a rubric is approved only on the position's current JD. Approved on an
-- older one it became current while every reader wants its JD to be the current one, and the
-- position silently stopped taking CVs.
CREATE OR REPLACE FUNCTION cv.rubric_write_v2(op text,parent uuid,target uuid,expected integer,
 key uuid,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; c cv.company; p cv.position; existing uuid; result uuid;
 d jsonb; item jsonb; source_id uuid; previous uuid; last_id uuid; n integer; policy uuid;
 fingerprint cv.digest; requested_status text;
BEGIN
 a:=cv.staff_require_v2('position.write'); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 IF op IS NULL OR op NOT IN ('source','definition') OR expected IS NULL OR expected<=0
 OR parent IS NULL OR target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 IF op='definition' THEN
  IF cv.rubric_object_v1(body,ARRAY['previous_id','status','definition','reviewed_warnings']) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
  IF cv.rubric_structure_v1(body->'definition',body->'reviewed_warnings') IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 ELSE
  IF cv.rubric_object_v1(body,ARRAY['previous_id','title','content','provenance','license','status']) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['title','content','provenance','license']) f
   WHERE cv.rubric_text_v1(body->f) IS DISTINCT FROM true) THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 END IF;
 IF jsonb_typeof(body->'status') IS DISTINCT FROM 'string' THEN
  RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 IF (body->>'status' IN ('draft','approved')) IS DISTINCT FROM true
 OR (body->'previous_id' IS DISTINCT FROM 'null'::jsonb AND cv.rubric_uuid_v1(body->'previous_id') IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 requested_status:=body->>'status';
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('protocol','rubric-role-v2','company',parent,
 'position',target,'expected_revision',expected,'body',body));
 BEGIN existing:=cv.command_begin_v2('rubric.'||op,key,fingerprint);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN RAISE EXCEPTION 'RUBRIC_IDEMPOTENCY_CONFLICT' USING ERRCODE='P1005'; END IF;
  RAISE;
 END;
 IF existing IS NOT NULL THEN
  SELECT position_revision INTO n FROM cv.rubric_change WHERE tenant_id=t AND actor_id=u
   AND purpose_id IS NULL AND action=op AND operation_key=key;
  RETURN jsonb_build_object('result_id',existing,'position_revision',n,'replayed',true);
 END IF;
 SELECT * INTO c FROM cv.company WHERE (tenant_id,id)=(t,parent) FOR SHARE;
 IF c.id IS NULL THEN RAISE EXCEPTION 'POSITION_PARENT_NOT_FOUND' USING ERRCODE='P0910'; END IF;
 IF c.removed_at IS NOT NULL THEN RAISE EXCEPTION 'POSITION_PARENT_ARCHIVED' USING ERRCODE='P0911'; END IF;
 SELECT * INTO p FROM cv.position WHERE (tenant_id,id,company_id)=(t,target,parent) FOR UPDATE;
 IF p.id IS NULL THEN RAISE EXCEPTION 'POSITION_NOT_FOUND' USING ERRCODE='P0908'; END IF;
 IF p.removed_at IS NOT NULL THEN RAISE EXCEPTION 'POSITION_ARCHIVED' USING ERRCODE='P0909'; END IF;
 IF p.revision<>expected THEN RAISE EXCEPTION 'POSITION_REVISION_CONFLICT' USING ERRCODE='P0903'; END IF;
 previous:=(body->>'previous_id')::uuid; result:=gen_random_uuid();
 IF op='source' THEN
  IF body-ARRAY['previous_id','title','content','provenance','license','status']<>'{}'::jsonb
  OR NOT body ?& ARRAY['previous_id','title','content','provenance','license','status']
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['title','content','provenance','license']) f
     WHERE jsonb_typeof(body->f) IS DISTINCT FROM 'string' OR btrim(body->>f)='') THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
  IF previous IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cv.job_source_version WHERE (tenant_id,position_id,id)=(t,target,previous)) THEN
   RAISE EXCEPTION 'RUBRIC_REFERENCE_INVALID' USING ERRCODE='P1004'; END IF;
  SELECT coalesce(max(version),0)+1 INTO n FROM cv.job_source_version WHERE (tenant_id,position_id)=(t,target);
  INSERT INTO cv.job_source_version(tenant_id,id,position_id,version,previous_id,title,content,provenance,license,status,author_id,approved_by,definition_digest)
  VALUES(t,result,target,n,previous,body->>'title',body->>'content',body->>'provenance',body->>'license',requested_status,u,
    CASE WHEN requested_status='approved' THEN u ELSE NULL END,cv.canonical_digest_v1(body));
 ELSE
  IF body-ARRAY['previous_id','status','definition','reviewed_warnings']<>'{}'::jsonb OR NOT body ?& ARRAY['previous_id','status','definition','reviewed_warnings'] THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
  SELECT id INTO last_id FROM cv.rubric_definition WHERE (tenant_id,position_id)=(t,target) ORDER BY version DESC LIMIT 1;
  IF previous IS DISTINCT FROM last_id THEN RAISE EXCEPTION 'RUBRIC_LINEAGE_CONFLICT' USING ERRCODE='P1003'; END IF;
  d:=body->'definition';
  IF NOT EXISTS(SELECT 1 FROM cv.jd_version WHERE (tenant_id,position_id,id)=(t,target,(d->>'jd_id')::uuid)
    AND (requested_status<>'approved'
     OR (cv.jd_version.status='approved' AND cv.jd_version.id=p.current_jd_id))) THEN
   RAISE EXCEPTION 'RUBRIC_REFERENCE_INVALID' USING ERRCODE='P1004'; END IF;
  IF requested_status='approved' AND cv.rubric_approval_valid_v1(d,body->'reviewed_warnings') IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'RUBRIC_APPROVAL_INCOMPLETE' USING ERRCODE='P1002'; END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(d->'criteria') LOOP
   FOR source_id IN SELECT value::uuid FROM jsonb_array_elements_text(item->'source_ids') LOOP
    IF NOT EXISTS(SELECT 1 FROM cv.job_source_version s WHERE (s.tenant_id,s.position_id,s.id)=(t,target,source_id)
     AND (requested_status<>'approved' OR s.status='approved')) THEN
     RAISE EXCEPTION 'RUBRIC_REFERENCE_INVALID' USING ERRCODE='P1004'; END IF;
   END LOOP;
  END LOOP;
  SELECT coalesce(max(version),0)+1 INTO n FROM cv.rubric_definition WHERE (tenant_id,position_id)=(t,target);
  IF d->'policy'<>'null'::jsonb THEN
   policy:=gen_random_uuid();
   INSERT INTO cv.recommendation_policy_version(tenant_id,id,position_id,version,definition,definition_digest,status,author_id,approved_by)
   VALUES(t,policy,target,n,d->'policy',cv.canonical_digest_v1(d->'policy'),requested_status,u,CASE WHEN requested_status='approved' THEN u ELSE NULL END);
  END IF;
  INSERT INTO cv.rubric_definition(tenant_id,id,position_id,version,previous_id,jd_id,policy_id,definition,definition_digest,
   reviewed_warnings,status,author_id,approved_by)
  VALUES(t,result,target,n,previous,(d->>'jd_id')::uuid,policy,d,cv.canonical_digest_v1(d),body->'reviewed_warnings',requested_status,u,
   CASE WHEN requested_status='approved' THEN u ELSE NULL END);
  INSERT INTO cv.rubric_source_reference SELECT DISTINCT t,target,result,source_row.source_id_text::uuid
   FROM jsonb_array_elements(d->'criteria') criterion_row CROSS JOIN LATERAL jsonb_array_elements_text(criterion_row->'source_ids') AS source_row(source_id_text);
 END IF;
 UPDATE cv.position SET revision=revision+1,
  current_rubric_definition_id=CASE WHEN op='definition' AND requested_status='approved' THEN result
    ELSE current_rubric_definition_id END
  WHERE (tenant_id,id)=(t,target) RETURNING * INTO p;
 INSERT INTO cv.rubric_change(tenant_id,position_id,actor_id,purpose_id,operation_key,action,result_id,position_revision)
 VALUES(t,target,u,NULL,key,op,result,p.revision);
 PERFORM cv.command_finish_v2('rubric.'||op,key,fingerprint,NULL,result);
 RETURN jsonb_build_object('result_id',result,'position_revision',p.revision,'replayed',false);
END $$;

-- Matches cv_foundation.support_contracts.SupportThreadSummary. A thread is active while its person
-- can still be written to: as support_thread_v1 has it, an active recruiter.
CREATE OR REPLACE FUNCTION cv.support_thread_record_v1(thr cv.support_thread,viewer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('staff_user_id',thr.staff_user_id,'login_name',su.login_name,
  'active',mb.role='recruiter' AND mb.active AND su.active,'created_at',thr.created_at,'last_seq',thr.last_seq,
  'last_message_at',newest.created_at,
  'last_message_side',CASE WHEN newest.id IS NULL THEN NULL
   WHEN newest.author_id=thr.staff_user_id THEN 'staff' ELSE 'admin' END,
  'last_message_preview',left(newest.body,120),
  'read_seq',coalesce(r.read_seq,0),'unread',cv.support_unread_v1(thr,viewer))
 FROM cv.staff_user su JOIN cv.membership mb ON (mb.tenant_id,mb.user_id)=(su.tenant_id,su.id)
 LEFT JOIN LATERAL (SELECT x.id,x.author_id,x.body,x.created_at FROM cv.support_message x
  WHERE (x.tenant_id,x.thread_id)=(thr.tenant_id,thr.id) ORDER BY x.seq DESC LIMIT 1) newest ON true
 LEFT JOIN cv.support_thread_read r ON (r.tenant_id,r.thread_id,r.user_id)=(thr.tenant_id,thr.id,viewer)
 WHERE (su.tenant_id,su.id)=(thr.tenant_id,thr.staff_user_id)
$$;

-- 0065's rule, and the review belongs to the reading of the upload as it is now: a CV removed and
-- restored must be read again (0045) before its facts are evidence again.
CREATE OR REPLACE FUNCTION cv.fact_review_usable_v1(r cv.fact_review) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT r.decision<>'rejected' AND NOT EXISTS (SELECT 1 FROM cv.fact_review n
  WHERE (n.tenant_id,n.scope_id,n.document_id,n.content_digest,n.definition_digest,n.item)=
  (r.tenant_id,r.scope_id,r.document_id,r.content_digest,r.definition_digest,r.item)
  AND n.revision>r.revision)
  AND cv.upload_openable_v1(r.tenant_id,r.scope_id,r.document_id)
  AND EXISTS (SELECT 1 FROM cv.file_intent i JOIN cv.staff_pdf_parse_attempt p
   ON (p.tenant_id,p.scope_id,p.instance_id,p.document_id,p.document_revision)=
   (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_document_id,i.revision)
   WHERE (i.tenant_id,i.scope_id,i.storage_document_id)=(r.tenant_id,r.scope_id,r.document_id)
   AND (p.definition_digest,p.state)=(r.definition_digest,'ready'))
$$;

-- 0065's count, over the same readings.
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
   WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.document_revision,r.state)=
   (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_document_id,i.revision,'ready')
   ORDER BY r.closed_at DESC LIMIT 1))
$$;

-- Whether an application may still be read by work that has no staff session: a fairness task and
-- an AI job, asked before each model turn. The rule of application_visible_v1, its twin for a
-- session: the application, its candidate, position and company are there and not archived, and
-- the consent and policies of the application's scope and of the candidate's current one are live.
-- It takes no lock. It returns no data: the caller must know both ids, which only the API that
-- queued the work holds.
CREATE OR REPLACE FUNCTION cv.fairness_source_live_v1(scope uuid,target uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a cv.application; profile cv.candidate_profile_v2; instant timestamptz:=clock_timestamp();
BEGIN
 IF scope IS NULL OR target IS NULL THEN RETURN false; END IF;
 SELECT * INTO a FROM cv.application WHERE (scope_id,id)=(scope,target);
 IF NOT FOUND OR a.removed_at IS NOT NULL THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM cv.position p
  JOIN cv.company c ON (c.tenant_id,c.id)=(p.tenant_id,p.company_id)
  WHERE (p.tenant_id,p.id)=(a.tenant_id,a.position_id)
  AND p.removed_at IS NULL AND c.removed_at IS NULL) THEN
  RETURN false;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM cv.candidate c
  WHERE (c.tenant_id,c.id)=(a.tenant_id,a.candidate_id) AND c.removed_at IS NULL) THEN
  RETURN false;
 END IF;
 SELECT * INTO profile FROM cv.candidate_profile_v2
 WHERE (tenant_id,candidate_id)=(a.tenant_id,a.candidate_id);
 IF FOUND THEN
  IF profile.archived_at IS NOT NULL THEN RETURN false; END IF;
 ELSIF a.rubric_definition_id IS NOT NULL THEN
  RETURN false;
 END IF;
 RETURN NOT EXISTS(SELECT 1
  FROM unnest(ARRAY[a.scope_id,coalesce(profile.current_scope_id,a.scope_id)]) needed(id)
  LEFT JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(a.tenant_id,needed.id)
  WHERE s.id IS NULL OR s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
  OR NOT cv.authority_policies_live(a.tenant_id,to_jsonb(s),instant));
END $$;

-- The same for work on one upload of that application: the upload must still be open to staff. A
-- newer upload does not stop it. Work without an upload has nothing to lose here.
CREATE FUNCTION cv.fairness_source_live_v2(scope uuid,target uuid,document uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.fairness_source_live_v1(scope,target) AND (document IS NULL
  OR cv.upload_openable_v1((SELECT a.tenant_id FROM cv.application a
   WHERE (a.scope_id,a.id)=(scope,target)),scope,document))
$$;

-- Whether a job may still read its CV. One without an upload is refused by ai_job_complete_v1.
CREATE FUNCTION cv.ai_job_live_v1(j cv.ai_assessment_job) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.fairness_source_live_v2(j.scope_id,j.application_id,j.source_document_id)
$$;

-- Holds the company, the position and the person of an application against archiving, deletion,
-- edits and erasure. A write calls it before it locks the scope and the application, the order of
-- company_delete_v2 and candidate_erase_v2; whether any of them is gone is for
-- application_candidate_v1 and application_visible_v1 to say.
CREATE FUNCTION cv.application_parents_lock_v1(a cv.application) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM 1 FROM cv.company c WHERE (c.tenant_id,c.id)=(a.tenant_id,
  (SELECT p.company_id FROM cv.position p WHERE (p.tenant_id,p.id)=(a.tenant_id,a.position_id)))
  FOR SHARE;
 PERFORM 1 FROM cv.position p WHERE (p.tenant_id,p.id)=(a.tenant_id,a.position_id) FOR SHARE;
 PERFORM 1 FROM cv.candidate c WHERE (c.tenant_id,c.id)=(a.tenant_id,a.candidate_id) FOR SHARE;
 PERFORM 1 FROM cv.candidate_profile_v2 p
  WHERE (p.tenant_id,p.candidate_id)=(a.tenant_id,a.candidate_id) FOR SHARE;
END $$;

-- 0057's record of a check, refused for an upload staff can no longer open.
CREATE OR REPLACE FUNCTION cv.fairness_check_add_v1(target uuid,key uuid,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; a cv.application; c cv.fairness_check;
 fingerprint cv.digest; prior uuid; item jsonb; keys text[] := '{}'; state text; levels jsonb;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 state:=body->>'ai_state';
 levels:=CASE WHEN jsonb_typeof(body->'levels')='array' THEN body->'levels' END;
 IF target IS NULL OR key IS NULL OR coalesce(jsonb_typeof(body),'')<>'object'
 OR coalesce(body->>'version','')<>'fc-v1'
 OR coalesce(jsonb_typeof(body->'swaps'),'')<>'number' OR body->>'swaps' !~ '^[0-9]{1,6}$'
 OR coalesce(jsonb_typeof(body->'differences'),'')<>'number'
 OR body->>'differences' !~ '^[0-9]{1,6}$'
 OR coalesce(jsonb_typeof(body->'rubric_definition_id'),'')<>'string'
 OR coalesce(jsonb_typeof(body->'document_id'),'')<>'string'
 OR coalesce(state,'') NOT IN ('not_run','completed','failed')
 OR (state='completed')<>(levels IS NOT NULL)
 OR (state='failed')<>(coalesce(jsonb_typeof(body->'ai_code'),'')='string')
 OR (state<>'completed' AND coalesce(jsonb_typeof(body->'levels'),'null')<>'null')
 OR (state<>'failed' AND coalesce(jsonb_typeof(body->'ai_code'),'null')<>'null')
 OR (levels IS NOT NULL AND jsonb_array_length(levels) NOT BETWEEN 1 AND 64) THEN
  RAISE EXCEPTION 'FAIRNESS_INPUT_INVALID' USING ERRCODE='P1951';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(levels,'[]'::jsonb)) LOOP
  IF jsonb_typeof(item)<>'object' OR coalesce(jsonb_typeof(item->'criterion_key'),'')<>'string'
  OR (SELECT count(*) FROM jsonb_object_keys(item))<>3
  OR item->>'criterion_key' !~ '^[a-z][a-z0-9_]{0,63}$'
  OR item->>'criterion_key'=ANY(keys)
  OR coalesce(jsonb_typeof(item->'original'),'')NOT IN ('number','null')
  OR coalesce(jsonb_typeof(item->'twin'),'') NOT IN ('number','null')
  OR (jsonb_typeof(item->'original')='number' AND (item->>'original') NOT IN ('1','2','3','4','5'))
  OR (jsonb_typeof(item->'twin')='number' AND (item->>'twin') NOT IN ('1','2','3','4','5')) THEN
   RAISE EXCEPTION 'FAIRNESS_INPUT_INVALID' USING ERRCODE='P1951';
  END IF;
  keys:=keys||(item->>'criterion_key');
 END LOOP;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(a.scope_id,target,body));
 prior:=cv.phase12_command_begin_v1('evaluation.fairness_check',key,fingerprint);
 PERFORM cv.application_parents_lock_v1(a);
 PERFORM cv.lock_scope_v2(a.scope_id);
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target) FOR SHARE;
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 IF prior IS NOT NULL THEN
  SELECT * INTO c FROM cv.fairness_check WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('check',cv.fairness_check_record_v1(c),'replayed',true);
 END IF;
 IF NOT cv.application_visible_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 IF a.rubric_definition_id IS DISTINCT FROM (body->>'rubric_definition_id')::uuid
 OR NOT cv.upload_openable_v1(t,a.scope_id,(body->>'document_id')::uuid) THEN
  RAISE EXCEPTION 'FAIRNESS_SOURCE_CHANGED' USING ERRCODE='P1952';
 END IF;
 INSERT INTO cv.fairness_check(tenant_id,scope_id,id,application_id,position_id,
  rubric_definition_id,document_id,version,swaps,differences,ai_state,ai_code,levels,created_by)
 VALUES(t,a.scope_id,gen_random_uuid(),a.id,a.position_id,a.rubric_definition_id,
  (body->>'document_id')::uuid,'fc-v1',(body->>'swaps')::integer,(body->>'differences')::integer,
  state,body->>'ai_code',levels,u) RETURNING * INTO c;
 PERFORM cv.command_finish_v2('evaluation.fairness_check',key,fingerprint,a.scope_id,c.id);
 RETURN jsonb_build_object('check',cv.fairness_check_record_v1(c),'replayed',false);
END $$;

-- What the assessment screen shows; an application of an archived position or company takes no
-- assessment, so it is archived here too.
CREATE OR REPLACE FUNCTION cv.assessment_context_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; rd cv.rubric_definition;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 -- No row lock: writes lock FOR UPDATE themselves, and a SHARE lock taken first in
 -- the same transaction would make two concurrent saves deadlock on the upgrade.
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 IF a.rubric_definition_id IS NOT NULL THEN
  SELECT * INTO rd FROM cv.rubric_definition
  WHERE (tenant_id,position_id,id)=(t,a.position_id,a.rubric_definition_id);
 END IF;
 RETURN jsonb_build_object('application_id',a.id,'revision',a.revision,
  'archived',a.removed_at IS NOT NULL OR EXISTS(SELECT 1 FROM cv.position p
   JOIN cv.company c ON (c.tenant_id,c.id)=(p.tenant_id,p.company_id)
   WHERE (p.tenant_id,p.id)=(t,a.position_id)
   AND (p.removed_at IS NOT NULL OR c.removed_at IS NOT NULL)),
  'rubric',CASE WHEN rd.id IS NULL THEN NULL ELSE jsonb_build_object('id',rd.id,
   'version',rd.version,'status',rd.status,'definition',rd.definition) END,
  'current_revision',coalesce((SELECT max(revision) FROM cv.assessment
   WHERE (tenant_id,application_id)=(t,target)),0));
END $$;

-- 0052's assessment, refused as a stage move is when the position or company is archived.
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
 PERFORM cv.application_parents_lock_v1(a);
 PERFORM cv.lock_scope_v2(a.scope_id);
 -- Serialize assessment writes per application; assessment rows stay insert-only.
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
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

-- What AI 1 reads for a job: the position title, the JD the job's rubric was written from, the
-- rubric, and the text of the upload the job fixed when it was queued, when that upload is open to
-- staff and has been read as it is now (integrity_file_v2). Otherwise the text is NULL: another
-- version's, or that of a removed and restored CV nobody has read again, is never used. Reviews
-- are the usable fact reviews of that text; they only suggest citations. The API redacts contact
-- and private spans before any model reads the pages.
CREATE OR REPLACE FUNCTION cv.ai_assessment_source_v1(job uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; j cv.ai_assessment_job; a cv.application; rd cv.rubric_definition;
 f cv.file_intent; e cv.staff_pdf_extraction;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF job IS NULL OR definition IS NULL THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO j FROM cv.ai_assessment_job WHERE (tenant_id,id)=(t,job);
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_JOB_NOT_FOUND' USING ERRCODE='P1703'; END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,scope_id,id)=(t,j.scope_id,j.application_id);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 SELECT * INTO rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(t,j.position_id,j.rubric_definition_id);
 IF rd.id IS NULL OR rd.status<>'approved' THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 IF j.source_document_id IS NOT NULL THEN
  f:=cv.integrity_file_v2(t,a,definition,j.source_document_id);
 END IF;
 SELECT x.* INTO e FROM cv.staff_pdf_extraction x
 WHERE (x.tenant_id,x.scope_id,x.instance_id,x.content_digest,x.definition_digest)=
  (t,j.scope_id,f.storage_instance_id,f.content_digest,definition);
 RETURN jsonb_build_object('rubric_definition_id',rd.id,
  'position_title',(SELECT p.title FROM cv.position p WHERE (p.tenant_id,p.id)=(t,j.position_id)),
  'jd_text',(SELECT d.content FROM cv.jd_version d
   WHERE (d.tenant_id,d.position_id,d.id)=(t,j.position_id,rd.jd_id)),
  'definition',rd.definition,
  'extraction',e.result,
  'reviews',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'item',r.item)
    ORDER BY r.item,r.id)
   FROM cv.fact_review r
   WHERE (r.tenant_id,r.scope_id,r.content_digest,r.definition_digest)=
    (t,j.scope_id,e.content_digest,e.definition_digest)
   AND cv.fact_review_usable_v1(r)),'[]'::jsonb));
END $$;

-- 0065's duplicates; a phone recorded without a digit (0.1.1 took "chưa có") is nobody's number.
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
 AND ((n.email_key IS NOT NULL AND other.email_key=n.email_key) OR (n.phone_key ~ '[0-9]' AND other.phone_key=n.phone_key))
 ORDER BY x.candidate_id LIMIT cap LOOP
  latest:=cv.candidate_profile_current_v1(t,c.candidate_id);
  -- Erased or changed since the match: what it matched on is no longer theirs.
  CONTINUE WHEN latest.revision IS DISTINCT FROM c.revision;
  PERFORM cv.candidate_obligation(t,c.current_scope_id,true,false);fields:='[]';
  IF n.email_key IS NOT NULL AND n.email_key=c.email_key THEN fields:=fields||'"email"'::jsonb;END IF;
  IF n.phone_key ~ '[0-9]' AND n.phone_key=c.phone_key THEN fields:=fields||'"phone"'::jsonb;END IF;
  SELECT r.display_name INTO label FROM cv.candidate_assertion z JOIN cv.contact_revision r
   ON (r.tenant_id,r.scope_id,r.id)=(z.tenant_id,z.scope_id,z.contact_id) WHERE (z.tenant_id,z.scope_id)=(t,c.current_scope_id);
  items:=items||jsonb_build_array(jsonb_build_object('id',c.candidate_id,'display_name',label,'matched_fields',fields));
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'automatic_merge',false);
END $$;

-- 0052's request, refused for an application no work may read any more: the job would only be
-- failed by the runner.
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
 -- Lock the company first, as company_delete_v2 does; the API calls application_get_v1 next.
 PERFORM cv.application_parents_lock_v1(a);
 PERFORM cv.lock_scope_v2(a.scope_id);
 -- Serialize job creation per application, like assessment writes.
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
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

-- Runner: of the given jobs and their secrets, the ones it may still start, in the given order:
-- queued, or already running when the answer to its claim was lost. The runner drops the input of
-- any other job (erased, withdrawn, or failed meanwhile).
CREATE OR REPLACE FUNCTION cv.ai_job_held_v1(jobs uuid[],secrets bytea[]) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jobs IS NULL OR secrets IS NULL OR cardinality(jobs)<>cardinality(secrets) THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 RETURN coalesce((SELECT array_agg(h.job ORDER BY h.n)
  FROM unnest(jobs,secrets) WITH ORDINALITY h(job,secret,n)
  JOIN cv.ai_assessment_job j ON j.id=h.job
  WHERE j.state IN ('queued','running') AND j.runner_digest::text=encode(sha256(h.secret),'hex')
  AND cv.ai_job_live_v1(j)),'{}'::uuid[]);
END $$;

-- Runner: which of the jobs it claimed are still running, i.e. neither erased with their privacy
-- scope, settled nor withdrawn meanwhile; asked before each model turn of a batch.
CREATE OR REPLACE FUNCTION cv.ai_job_running_v1(jobs uuid[],secrets bytea[]) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jobs IS NULL OR secrets IS NULL OR cardinality(jobs)<>cardinality(secrets) THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 RETURN coalesce((SELECT array_agg(h.job ORDER BY h.n)
  FROM unnest(jobs,secrets) WITH ORDINALITY h(job,secret,n)
  JOIN cv.ai_assessment_job j ON j.id=h.job
  WHERE j.state='running' AND j.runner_digest::text=encode(sha256(h.secret),'hex')
  AND cv.ai_job_live_v1(j)),'{}'::uuid[]);
END $$;

-- Runner: start a job it holds. Asked again after a lost answer, it returns the running job. A
-- withdrawn job is failed instead, and returned as it then is.
CREATE OR REPLACE FUNCTION cv.ai_job_claim_v1(job uuid,secret bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job;
BEGIN
 j:=cv.ai_job_lock_v1(job,secret,ARRAY['queued','running']);
 IF NOT cv.ai_job_live_v1(j) THEN
  RETURN cv.ai_job_fail_v1(job,secret,'AI_JOB_WITHDRAWN');
 END IF;
 IF j.state='queued' THEN
  UPDATE cv.ai_assessment_job SET state='running',started_at=clock_timestamp()
  WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.id) RETURNING * INTO j;
 END IF;
 RETURN cv.ai_job_record_v1(j);
END $$;

-- Runner: store the proposal of a running job and complete it. A withdrawn job is failed and
-- stores nothing. A suggested review must be a fact review of the candidate's scope; one that is
-- no longer usable as evidence (rejected or revised since the job read it) is dropped, since
-- assessment_write_v2 would refuse it.
CREATE OR REPLACE FUNCTION cv.ai_job_complete_v1(job uuid,secret bytea,proposal jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job; rd cv.rubric_definition; p cv.ai_assessment_proposal; kept jsonb;
BEGIN
 j:=cv.ai_job_lock_v1(job,secret,ARRAY['running']);
 IF NOT cv.ai_job_live_v1(j) THEN
  RETURN cv.ai_job_fail_v1(job,secret,'AI_JOB_WITHDRAWN');
 END IF;
 -- Quotes are offsets into the job's upload; a job that had none never read a CV.
 IF j.source_document_id IS NULL THEN RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705'; END IF;
 SELECT * INTO STRICT rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(j.tenant_id,j.position_id,j.rubric_definition_id);
 IF proposal IS NULL OR NOT cv.ai_proposal_valid_v1(proposal,rd,j.scope_id) THEN
  RAISE EXCEPTION 'AI_PROPOSAL_INVALID' USING ERRCODE='P1704';
 END IF;
 SELECT jsonb_agg(c.value||jsonb_build_object('suggested_review_ids',
   coalesce((SELECT jsonb_agg(s.value ORDER BY s.n)
    FROM jsonb_array_elements(c.value->'suggested_review_ids') WITH ORDINALITY s(value,n)
    JOIN cv.fact_review f ON (f.tenant_id,f.scope_id,f.id)=(j.tenant_id,j.scope_id,(s.value#>>'{}')::uuid)
    WHERE cv.fact_review_usable_v1(f)),'[]'::jsonb)) ORDER BY c.n)
 INTO kept FROM jsonb_array_elements(proposal->'criteria') WITH ORDINALITY c(value,n);
 INSERT INTO cv.ai_assessment_proposal(tenant_id,scope_id,id,job_id,application_id,position_id,
  rubric_definition_id,runtime_tag,manifest_digest,criteria,summary_vi,verify_items_vi,
  interview_questions_vi,rejected_quotes)
 VALUES(j.tenant_id,j.scope_id,gen_random_uuid(),j.id,j.application_id,j.position_id,
  j.rubric_definition_id,proposal->>'runtime_tag',proposal->>'manifest_digest',kept,
  proposal->>'summary_vi',proposal->'verify_items_vi',proposal->'interview_questions_vi',
  (proposal->>'rejected_quotes')::integer)
 RETURNING * INTO p;
 UPDATE cv.ai_assessment_job SET state='completed',finished_at=clock_timestamp()
 WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.id);
 RETURN cv.ai_proposal_record_v1(p);
END $$;

-- One upload of the application (the newest staff can open when document is null) when it has a
-- ready extraction under the definition; NULL otherwise, also for another person's upload.
CREATE FUNCTION cv.integrity_file_v2(t uuid,a cv.application,definition cv.digest,document uuid)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE f cv.file_intent;
BEGIN
 f:=cv.ai_source_upload_v1(t,a.scope_id,document);
 IF f.id IS NULL OR NOT EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
  WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest,r.document_revision)=
   (t,a.scope_id,f.storage_instance_id,f.storage_document_id,definition,f.revision)
  AND r.state='ready') THEN RETURN NULL; END IF;
 RETURN f;
END $$;

-- The application's current CV.
CREATE OR REPLACE FUNCTION cv.integrity_file_v1(t uuid,a cv.application,definition cv.digest)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 RETURN cv.integrity_file_v2(t,a,definition,NULL);
END $$;

-- The stored extraction of that upload, for the API to derive its signals and its blind pages. The
-- consent rule is the board's (screening_board_v1): the candidate's consent must still be live at
-- commit. Without a ready extraction every field but application_id is null.
CREATE FUNCTION cv.integrity_source_v2(target uuid,definition cv.digest,document uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; f cv.file_intent; name_scope uuid;
 e cv.staff_pdf_extraction; n integer;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF target IS NULL OR definition IS NULL THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 a:=cv.application_read_row_v1(t,target);
 SELECT coalesce(pr.current_scope_id,a.scope_id) INTO name_scope FROM (SELECT 1) one
 LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(t,a.candidate_id);
 PERFORM cv.candidate_obligation(t,name_scope,true,false);
 f:=cv.integrity_file_v2(t,a,definition,document);
 IF f.id IS NOT NULL THEN
  SELECT * INTO e FROM cv.staff_pdf_extraction x
  WHERE (x.tenant_id,x.scope_id,x.instance_id,x.content_digest,x.definition_digest)=
   (t,a.scope_id,f.storage_instance_id,f.content_digest,definition);
  SELECT p.version_number INTO n FROM cv.staff_pdf_upload p
  WHERE (p.tenant_id,p.scope_id,p.intent_id)=(t,a.scope_id,f.id);
 END IF;
 RETURN jsonb_build_object('application_id',a.id,
  'document_id',CASE WHEN e.result IS NULL THEN NULL ELSE f.storage_document_id END,
  'version_number',CASE WHEN e.result IS NULL THEN NULL ELSE n END,
  'result_digest',e.result_digest,'extraction',e.result);
END $$;

-- The same of the application's current CV.
CREATE OR REPLACE FUNCTION cv.integrity_source_v1(target uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 RETURN cv.integrity_source_v2(target,definition,NULL);
END $$;

-- 0070's board, and when the consent of each row ends: read from the scope its name came from,
-- which screening_board_rows_v1 has already checked and registered for commit.
CREATE OR REPLACE FUNCTION cv.screening_board_v4(run uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE board jsonb; t uuid; pace bigint; items jsonb;
BEGIN
 board:=cv.screening_board_v3(run,definition);
 t:=(cv.staff_require_v2('candidate.read')->>'tenant_id')::uuid;
 WITH recent AS (
  SELECT tstzrange(j.started_at,j.finished_at) AS worked FROM cv.ai_assessment_job j
  WHERE j.tenant_id=t AND j.state='completed' ORDER BY j.finished_at DESC LIMIT 20
 ), covered AS (SELECT unnest(range_agg(worked)) AS span FROM recent)
 SELECT (sum(extract(epoch FROM upper(span)-lower(span)))*1000
  /(SELECT count(*) FROM recent))::bigint INTO pace FROM covered;
 SELECT coalesce(jsonb_agg(x.item||jsonb_build_object('consent_expires_at',s.consent_expires_at)
  ORDER BY x.ord),'[]'::jsonb) INTO items
 FROM jsonb_array_elements(board->'items') WITH ORDINALITY x(item,ord)
 LEFT JOIN cv.application a ON (a.tenant_id,a.id)=(t,(x.item->>'application_id')::uuid)
 LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(t,a.candidate_id)
 LEFT JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(t,coalesce(pr.current_scope_id,a.scope_id));
 RETURN (board-'ai_median_ms')||jsonb_build_object('items',items,'ai_ms_per_cv',pace);
END $$;

-- 0056's job of a run, with the company locked first, as its deletion does.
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
 PERFORM cv.application_parents_lock_v1(a);
 PERFORM cv.lock_scope_v2(a.scope_id);
 -- Serialize job creation per application, like assessment writes.
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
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

REVOKE ALL ON FUNCTION cv.ai_job_live_v1(cv.ai_assessment_job),
 cv.application_parents_lock_v1(cv.application),
 cv.fairness_source_live_v2(uuid,uuid,uuid),
 cv.integrity_file_v2(uuid,cv.application,cv.digest,uuid),
 cv.integrity_source_v2(uuid,cv.digest,uuid) FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.fairness_source_live_v2(uuid,uuid,uuid),
 cv.integrity_source_v2(uuid,cv.digest,uuid) TO cv_runtime;
-- The runner names the upload its work reads.
REVOKE EXECUTE ON FUNCTION cv.fairness_source_live_v1(uuid,uuid) FROM cv_runtime;
-- The board gives the consent dates from now on, for the rows it shows only.
REVOKE EXECUTE ON FUNCTION cv.screening_consent_v1(uuid) FROM cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
