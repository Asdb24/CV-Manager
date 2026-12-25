-- Empty developer lifecycle only; env.py forbids downgrading a populated database.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE OR REPLACE FUNCTION cv.screening_board_v4(run uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE board jsonb; t uuid; pace bigint;
BEGIN
 board:=cv.screening_board_v3(run,definition);
 t:=(cv.staff_require_v2('candidate.read')->>'tenant_id')::uuid;
 WITH recent AS (
  SELECT tstzrange(j.started_at,j.finished_at) AS worked FROM cv.ai_assessment_job j
  WHERE j.tenant_id=t AND j.state='completed' ORDER BY j.finished_at DESC LIMIT 20
 ), covered AS (SELECT unnest(range_agg(worked)) AS span FROM recent)
 SELECT (sum(extract(epoch FROM upper(span)-lower(span)))*1000
  /(SELECT count(*) FROM recent))::bigint INTO pace FROM covered;
 RETURN (board-'ai_median_ms')||jsonb_build_object('ai_ms_per_cv',pace);
END $$;

CREATE OR REPLACE FUNCTION cv.integrity_source_v1(target uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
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
 f:=cv.integrity_file_v1(t,a,definition);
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

CREATE OR REPLACE FUNCTION cv.integrity_file_v1(t uuid,a cv.application,definition cv.digest)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE f cv.file_intent;
BEGIN
 f:=cv.ai_source_upload_v1(t,a.scope_id,NULL);
 IF f.id IS NULL OR NOT EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
  WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest,r.document_revision)=
   (t,a.scope_id,f.storage_instance_id,f.storage_document_id,definition,f.revision)
  AND r.state='ready') THEN RETURN NULL; END IF;
 RETURN f;
END $$;

CREATE OR REPLACE FUNCTION cv.ai_job_complete_v1(job uuid,secret bytea,proposal jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job; rd cv.rubric_definition; p cv.ai_assessment_proposal; kept jsonb;
BEGIN
 j:=cv.ai_job_lock_v1(job,secret,ARRAY['running']);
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

CREATE OR REPLACE FUNCTION cv.ai_job_claim_v1(job uuid,secret bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job;
BEGIN
 j:=cv.ai_job_lock_v1(job,secret,ARRAY['queued']);
 UPDATE cv.ai_assessment_job SET state='running',started_at=clock_timestamp()
 WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.id) RETURNING * INTO j;
 RETURN cv.ai_job_record_v1(j);
END $$;

CREATE OR REPLACE FUNCTION cv.ai_job_running_v1(jobs uuid[],secrets bytea[]) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jobs IS NULL OR secrets IS NULL OR cardinality(jobs)<>cardinality(secrets) THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 RETURN coalesce((SELECT array_agg(h.job ORDER BY h.n)
  FROM unnest(jobs,secrets) WITH ORDINALITY h(job,secret,n)
  JOIN cv.ai_assessment_job j ON j.id=h.job
  WHERE j.state='running' AND j.runner_digest::text=encode(sha256(h.secret),'hex')),'{}'::uuid[]);
END $$;

CREATE OR REPLACE FUNCTION cv.ai_job_held_v1(jobs uuid[],secrets bytea[]) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jobs IS NULL OR secrets IS NULL OR cardinality(jobs)<>cardinality(secrets) THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 RETURN coalesce((SELECT array_agg(h.job ORDER BY h.n)
  FROM unnest(jobs,secrets) WITH ORDINALITY h(job,secret,n)
  JOIN cv.ai_assessment_job j ON j.id=h.job
  WHERE j.state='queued' AND j.runner_digest::text=encode(sha256(h.secret),'hex')),'{}'::uuid[]);
END $$;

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
 IF a.removed_at IS NOT NULL THEN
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

CREATE OR REPLACE FUNCTION cv.fairness_source_live_v1(scope uuid,target uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a cv.application; profile cv.candidate_profile_v2; s cv.privacy_scope;
BEGIN
 IF scope IS NULL OR target IS NULL THEN RETURN false; END IF;
 SELECT * INTO a FROM cv.application WHERE (scope_id,id)=(scope,target);
 IF NOT FOUND OR a.removed_at IS NOT NULL THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM cv.candidate c
  WHERE (c.tenant_id,c.id)=(a.tenant_id,a.candidate_id) AND c.removed_at IS NULL) THEN
  RETURN false;
 END IF;
 SELECT * INTO profile FROM cv.candidate_profile_v2
 WHERE (tenant_id,candidate_id)=(a.tenant_id,a.candidate_id);
 IF FOUND AND profile.archived_at IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO s FROM cv.privacy_scope
 WHERE (tenant_id,id)=(a.tenant_id,coalesce(profile.current_scope_id,a.scope_id));
 RETURN FOUND AND s.revoked_at IS NULL
  AND (s.consent_expires_at IS NULL OR s.consent_expires_at>clock_timestamp());
END $$;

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

CREATE OR REPLACE FUNCTION cv.fact_review_usable_v1(r cv.fact_review) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT r.decision<>'rejected' AND NOT EXISTS (SELECT 1 FROM cv.fact_review n
  WHERE (n.tenant_id,n.scope_id,n.document_id,n.content_digest,n.definition_digest,n.item)=
  (r.tenant_id,r.scope_id,r.document_id,r.content_digest,r.definition_digest,r.item)
  AND n.revision>r.revision)
  AND cv.upload_openable_v1(r.tenant_id,r.scope_id,r.document_id)
$$;

CREATE OR REPLACE FUNCTION cv.support_thread_record_v1(thr cv.support_thread,viewer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('staff_user_id',thr.staff_user_id,'login_name',su.login_name,
  'active',mb.active AND su.active,'created_at',thr.created_at,'last_seq',thr.last_seq,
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
    AND (requested_status<>'approved' OR cv.jd_version.status='approved')) THEN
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

CREATE OR REPLACE FUNCTION cv.storage_require_candidate_erasure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM cv.privacy_scope s
  WHERE (s.tenant_id,s.id)=(NEW.tenant_id,NEW.scope_id) AND s.candidate_id IS NOT NULL)
 AND NOT EXISTS (SELECT 1 FROM cv.policy_version p
  WHERE (p.tenant_id,p.id)=(NEW.tenant_id,NEW.erasure_policy_id)
  AND p.kind='erasure' AND p.definition->'candidate_erasure_allowed'='true'::jsonb) THEN
  RAISE EXCEPTION 'ERASURE_POLICY_REQUIRED' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cv.screening_position_v1(t uuid,target uuid) RETURNS cv.position
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE p cv.position;
BEGIN
 SELECT * INTO p FROM cv.position WHERE (tenant_id,id)=(t,target) AND removed_at IS NULL FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM cv.company c
  WHERE (c.tenant_id,c.id)=(t,p.company_id) AND c.removed_at IS NULL) THEN
  RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902';
 END IF;
 RETURN p;
END $$;

GRANT EXECUTE ON FUNCTION cv.screening_consent_v1(uuid) TO cv_runtime;
DROP FUNCTION cv.integrity_source_v2(uuid,cv.digest,uuid);
DROP FUNCTION cv.integrity_file_v2(uuid,cv.application,cv.digest,uuid);
DROP FUNCTION cv.ai_job_live_v1(cv.ai_assessment_job);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;

DROP INDEX cv.rubric_source_reference_source;
DROP INDEX cv.rubric_change_position;
DROP INDEX cv.position_change_position;
DROP INDEX cv.fairness_check_rubric;
DROP INDEX cv.ai_assessment_proposal_position_rubric;
DROP INDEX cv.ai_assessment_job_position_rubric;
DROP INDEX cv.assessment_rubric;
DROP INDEX cv.application_position;
