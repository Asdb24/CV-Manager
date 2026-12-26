-- Final checks: serialize AI job claim/completion with concurrent access revocation, record which
-- candidates belonged to each purged company, report lost staff sessions at commit as 401, and
-- align candidate/profile lock order in candidate_write_v2 and application_move_v1.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

-- UUID-only record of which candidates had applications removed by company_delete_v2, so
-- candidate_only_in_companies_v1 never erases a candidate whose 0 remaining applications came from
-- an unrelated company or who never applied anywhere. Cascades away when the candidate is erased.
CREATE TABLE cv.company_purge_candidate (
 tenant_id uuid NOT NULL,
 scope_id uuid NOT NULL,
 candidate_id uuid NOT NULL,
 company_id uuid NOT NULL,
 PRIMARY KEY (tenant_id,scope_id,company_id),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX company_purge_candidate_candidate
 ON cv.company_purge_candidate(tenant_id,candidate_id,company_id);
ALTER TABLE cv.company_purge_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.company_purge_candidate FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.company_purge_candidate TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.company_purge_candidate FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.company_purge_candidate TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Shared lock-then-check gate for ai_job_claim_v1 and ai_job_complete_v1. Locks company and
-- position first (via application_parents_lock_v1), then candidate/profile, privacy_scope,
-- policy_version, source upload, application, and finally ai_assessment_job (ai_job_lock_v1),
-- matching the write lock order and serializing cleanly with company_delete_v2 and every staff
-- write. A job whose access has ended is failed AI_JOB_WITHDRAWN here.
CREATE FUNCTION cv.ai_job_lock_live_v1(job uuid,secret bytea,states text[])
RETURNS cv.ai_assessment_job
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job; a cv.application; current_scope uuid;
BEGIN
 IF job IS NULL OR secret IS NULL OR octet_length(secret)<>32 THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO j FROM cv.ai_assessment_job WHERE id=job;
 IF NOT FOUND OR j.runner_digest::text<>encode(sha256(secret),'hex') THEN
  RAISE EXCEPTION 'AI_JOB_NOT_FOUND' USING ERRCODE='P1703';
 END IF;
 IF NOT j.state=ANY(states) THEN
  RAISE EXCEPTION 'AI_JOB_CONFLICT' USING ERRCODE='P1702';
 END IF;
 SELECT * INTO a FROM cv.application
 WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.application_id);
 IF FOUND THEN
  PERFORM cv.application_parents_lock_v1(a);
  SELECT p.current_scope_id INTO current_scope FROM cv.candidate_profile_v2 p
  WHERE (p.tenant_id,p.candidate_id)=(a.tenant_id,a.candidate_id);
  PERFORM 1 FROM cv.privacy_scope s
  WHERE s.tenant_id=a.tenant_id AND s.id IN (a.scope_id,coalesce(current_scope,a.scope_id))
  ORDER BY s.id FOR SHARE;
  PERFORM 1 FROM cv.policy_version v
  WHERE v.tenant_id=a.tenant_id AND v.id IN (
   SELECT pin.id
   FROM cv.privacy_scope s
   CROSS JOIN LATERAL unnest(ARRAY[
    s.source_policy_id,s.consent_policy_id,s.retention_policy_id,
    s.erasure_policy_id,s.resource_policy_id
   ]) AS pin(id)
   WHERE s.tenant_id=a.tenant_id AND s.id IN (a.scope_id,coalesce(current_scope,a.scope_id))
  )
  ORDER BY v.id FOR SHARE;
  IF j.source_document_id IS NOT NULL THEN
   PERFORM 1 FROM cv.file_intent i
   WHERE (i.tenant_id,i.scope_id,i.storage_document_id)=
    (j.tenant_id,j.scope_id,j.source_document_id)
   FOR SHARE;
   PERFORM 1 FROM cv.document_version d
   WHERE (d.tenant_id,d.scope_id,d.id)=(j.tenant_id,j.scope_id,j.source_document_id)
   FOR SHARE;
  END IF;
  PERFORM 1 FROM cv.application x
  WHERE (x.tenant_id,x.scope_id,x.id)=(a.tenant_id,a.scope_id,a.id)
  FOR SHARE;
 END IF;
 j:=cv.ai_job_lock_v1(job,secret,states);
 IF NOT cv.ai_job_live_v1(j) THEN
  PERFORM cv.ai_job_fail_v1(job,secret,'AI_JOB_WITHDRAWN');
  SELECT * INTO STRICT j FROM cv.ai_assessment_job
  WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.id);
 END IF;
 RETURN j;
END $$;

-- 0071's claim, using ai_job_lock_live_v1 so concurrent withdrawal/archive/CV removal/policy
-- revocation cannot slip past ai_job_live_v1 under READ COMMITTED.
CREATE OR REPLACE FUNCTION cv.ai_job_claim_v1(job uuid,secret bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job;
BEGIN
 j:=cv.ai_job_lock_live_v1(job,secret,ARRAY['queued','running']);
 IF j.state='queued' THEN
  UPDATE cv.ai_assessment_job SET state='running',started_at=clock_timestamp()
  WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.id) RETURNING * INTO j;
 END IF;
 RETURN cv.ai_job_record_v1(j);
END $$;

-- 0071's completion, using ai_job_lock_live_v1 so no proposal is stored once access has ended.
CREATE OR REPLACE FUNCTION cv.ai_job_complete_v1(job uuid,secret bytea,proposal jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job; rd cv.rubric_definition; p cv.ai_assessment_proposal; kept jsonb;
BEGIN
 j:=cv.ai_job_lock_live_v1(job,secret,ARRAY['running']);
 IF j.state='failed' THEN
  RETURN cv.ai_job_record_v1(j);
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

-- 0069's company purge, recording purged candidates per deleted company before deleting their
-- applications so step 2 candidate erasure checks exact membership in the deleted companies.
CREATE OR REPLACE FUNCTION cv.company_delete_v2(
 target uuid,expected integer,max_positions integer,max_applications integer,key uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; old cv.company; fingerprint cv.digest; prior uuid;
 spots uuid[]; app_count integer;
BEGIN
 a:=cv.staff_require_v2('staff.manage'); t:=(a->>'tenant_id')::uuid;
 IF target IS NULL OR expected IS NULL OR expected<1
  OR max_positions IS NULL OR max_positions<0
  OR max_applications IS NULL OR max_applications<0
  OR key IS NULL THEN
  RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701';
 END IF;
 fingerprint:=cv.canonical_digest_v1(
  jsonb_build_array(target,expected,max_positions,max_applications));
 prior:=cv.phase12_command_begin_v1('company.delete',key,fingerprint);
 IF prior IS NOT NULL THEN RETURN jsonb_build_object('id',prior,'replayed',true); END IF;
 SELECT * INTO old FROM cv.company WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_NOT_FOUND' USING ERRCODE='P0708'; END IF;
 IF old.revision<>expected THEN RAISE EXCEPTION 'COMPANY_REVISION_CONFLICT' USING ERRCODE='P0703'; END IF;
 spots:=ARRAY(SELECT p.id FROM cv.position p
  WHERE (p.tenant_id,p.company_id)=(t,target) ORDER BY p.id);
 -- Fixed lock order: company -> privacy_scope -> ai_assessment_job -> application -> position.
 PERFORM 1 FROM cv.privacy_scope s
  WHERE s.tenant_id=t AND s.id IN (
   SELECT ap.scope_id FROM cv.application ap
   WHERE ap.tenant_id=t AND ap.position_id=ANY(spots)
  ) ORDER BY s.id FOR KEY SHARE;
 PERFORM 1 FROM cv.ai_assessment_job j
  WHERE j.tenant_id=t AND j.application_id IN (
   SELECT ap.id FROM cv.application ap
   WHERE ap.tenant_id=t AND ap.position_id=ANY(spots)
  ) ORDER BY j.id FOR UPDATE;
 PERFORM 1 FROM cv.application ap
  WHERE ap.tenant_id=t AND ap.position_id=ANY(spots) ORDER BY ap.id FOR UPDATE;
 PERFORM 1 FROM cv.position p
  WHERE p.tenant_id=t AND p.id=ANY(spots) ORDER BY p.id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM cv.company_purge_unsupported_positions_v1(t,spots)) THEN
  RAISE EXCEPTION 'COMPANY_PURGE_UNSUPPORTED' USING ERRCODE='P0712';
 END IF;
 SELECT count(*)::integer INTO app_count FROM cv.application ap
  WHERE ap.tenant_id=t AND ap.position_id=ANY(spots);
 IF cardinality(spots)>max_positions OR app_count>max_applications THEN
  RAISE EXCEPTION 'COMPANY_CONTENTS_CHANGED' USING ERRCODE='P0713';
 END IF;
 INSERT INTO cv.company_purge_context(backend_pid,transaction_id,tenant_id,company_id)
 VALUES(pg_backend_pid(),pg_current_xact_id(),t,target)
 ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id,
  tenant_id=excluded.tenant_id,company_id=excluded.company_id;
 UPDATE cv.position
  SET current_jd_id=NULL,current_rubric_definition_id=NULL,
   removed_at=coalesce(removed_at,clock_timestamp())
  WHERE tenant_id=t AND id=ANY(spots);
 DELETE FROM cv.stage_event se
  USING cv.application ap
  WHERE (se.tenant_id,se.scope_id,se.application_id)=(ap.tenant_id,ap.scope_id,ap.id)
   AND ap.tenant_id=t AND ap.position_id=ANY(spots);
 INSERT INTO cv.company_purge_candidate(tenant_id,scope_id,candidate_id,company_id)
 SELECT DISTINCT t,ap.scope_id,ap.candidate_id,target
  FROM cv.application ap
  WHERE ap.tenant_id=t AND ap.position_id=ANY(spots)
 ON CONFLICT DO NOTHING;
 DELETE FROM cv.application WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.screening_run WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.rubric_engine_activation WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.rubric_source_reference WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.rubric_change WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.position_change WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.rubric_definition WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.recommendation_policy_version WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.job_source_version WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.jd_version WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.position WHERE tenant_id=t AND id=ANY(spots);
 DELETE FROM cv.company WHERE (tenant_id,id)=(t,target);
 DELETE FROM cv.company_purge_context WHERE backend_pid=pg_backend_pid();
 PERFORM cv.command_finish_v2('company.delete',key,fingerprint,NULL,target);
 RETURN jsonb_build_object('id',target,'replayed',false);
END $$;

-- 0069's company-membership check: once a candidate has 0 remaining applications, require proof in
-- cv.company_purge_candidate that this candidate actually belonged to one of `companies`.
CREATE OR REPLACE FUNCTION cv.candidate_only_in_companies_v1(target uuid,companies uuid[]) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; all_inside boolean;
BEGIN
 a:=cv.staff_require_v2('staff.manage'); t:=(a->>'tenant_id')::uuid;
 IF companies IS NULL OR array_ndims(companies) IS DISTINCT FROM 1
  OR EXISTS(SELECT 1 FROM unnest(companies) x WHERE x IS NULL) THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 PERFORM 1 FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
 SELECT bool_and(p.company_id=ANY(companies)) INTO all_inside
  FROM cv.application x
  JOIN cv.position p ON (p.tenant_id,p.id)=(x.tenant_id,x.position_id)
  WHERE (x.tenant_id,x.candidate_id)=(t,target);
 IF all_inside IS FALSE THEN
  RAISE EXCEPTION 'CANDIDATE_APPLIED_ELSEWHERE' USING ERRCODE='P1963';
 END IF;
 IF all_inside IS NULL AND NOT EXISTS(
  SELECT 1 FROM cv.company_purge_candidate cpc
  WHERE cpc.tenant_id=t AND cpc.candidate_id=target AND cpc.company_id=ANY(companies)
 ) THEN
  RAISE EXCEPTION 'CANDIDATE_APPLIED_ELSEWHERE' USING ERRCODE='P1963';
 END IF;
 RETURN true;
END $$;

-- 0040's final candidate obligation check: a lost staff session or deactivated account raises
-- AUTH_REVOKED (42501 -> HTTP 401) like the peer finalizers; policy/consent checks stay P1102.
CREATE OR REPLACE FUNCTION cv.candidate_validate_final() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE o record; s cv.privacy_scope; instant timestamptz; BEGIN
 IF to_regclass('pg_temp.cv_candidate_obligations') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_candidate_obligations')
 AND relowner='cv_guard'::regrole AND relpersistence='t' AND relkind='r'
 AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 FOR o IN SELECT * FROM pg_temp.cv_candidate_obligations ORDER BY tenant_id,scope_id LOOP
  PERFORM cv.require_authority(o.tenant_id,false);
  SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.scope_id) FOR SHARE;
  PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(s));
 END LOOP;
 instant:=clock_timestamp();
 FOR o IN SELECT * FROM pg_temp.cv_candidate_obligations ORDER BY tenant_id,scope_id LOOP
  IF NOT EXISTS(SELECT 1 FROM cv.transaction_context context
   JOIN cv.staff_session ss ON (ss.tenant_id,ss.id)=(context.tenant_id,context.session_id)
   JOIN cv.membership m ON (m.tenant_id,m.user_id)=(context.tenant_id,context.user_id)
   JOIN cv.staff_user staff ON (staff.tenant_id,staff.id)=(m.tenant_id,m.user_id)
   WHERE context.backend_pid=pg_backend_pid() AND context.transaction_id=pg_current_xact_id()
   AND (context.tenant_id,context.user_id)=(o.tenant_id,o.actor_id)
   AND ss.revoked_at IS NULL AND ss.expires_at>instant AND m.active AND staff.active) THEN
   RAISE EXCEPTION 'AUTH_REVOKED' USING ERRCODE='42501'; END IF;
  SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.scope_id);
  IF NOT FOUND OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(s),instant)
  OR (o.need_consent AND s.consent_expires_at<=instant)
  OR (NOT o.allow_revoked AND s.revoked_at IS NOT NULL) THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 END LOOP;
END $$;

-- 0041's stage move, locking company, position, candidate and profile in the shared order
-- (via application_parents_lock_v1) before locking privacy scopes and the application.
CREATE OR REPLACE FUNCTION cv.application_move_v1(application_id uuid,expected integer,target cv.stage,reason text,
 key uuid,reason_cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; p cv.position; a cv.application; e cv.stage_event;
 profile cv.candidate_profile_v2; fingerprint cv.digest; prior uuid; current_stage cv.stage;
 needs_reason boolean; reopen boolean;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF application_id IS NULL OR expected IS NULL OR expected<1 OR target IS NULL OR key IS NULL
 OR reason_cap IS NULL OR reason_cap NOT BETWEEN 1 AND 10000 OR (reason IS NOT NULL AND
 (char_length(reason)>reason_cap OR reason ~ '[[:cntrl:]]' OR NOT cv.rubric_text_v1(to_jsonb(reason)))) THEN
  RAISE EXCEPTION 'APPLICATION_INPUT_INVALID' USING ERRCODE='P1201';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,application_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';END IF;
 -- Retain the 0040 stage fingerprint so authorized v2 receipts can resolve the same command.
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(a.scope_id,application_id,expected,target,reason)::text,'UTF8')),'hex');
 prior:=cv.phase12_command_begin_v1('application.stage',key,fingerprint);
 PERFORM cv.application_parents_lock_v1(a);
 p:=cv.application_parent_v1(t,a.position_id);
 SELECT * INTO profile FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,a.candidate_id) FOR SHARE;
 IF profile.archived_at IS NOT NULL THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 PERFORM cv.lock_scope_v2(a.scope_id);
 IF profile.current_scope_id IS NOT NULL AND profile.current_scope_id<>a.scope_id THEN
  PERFORM cv.lock_scope_v2(profile.current_scope_id);
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,application_id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';END IF;
 IF a.removed_at IS NOT NULL THEN RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';END IF;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
 IF prior IS NOT NULL THEN
  SELECT event.* INTO e FROM cv.stage_event event
  WHERE (event.tenant_id,event.scope_id,event.id,event.application_id,event.actor_id)
  =(t,a.scope_id,prior,a.id,u) AND event.revision-1=expected AND event.to_stage=target
  AND event.reason IS NOT DISTINCT FROM application_move_v1.reason;
  IF NOT FOUND OR e.from_stage IS NULL THEN
   RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';
  END IF;
  current_stage:=e.from_stage;
 ELSE
  IF a.revision<>expected THEN RAISE EXCEPTION 'APPLICATION_REVISION_CONFLICT' USING ERRCODE='P1203';END IF;
  current_stage:=a.stage;
 END IF;
 reopen:=current_stage IN ('hired','not_continuing') AND target='received';
 IF reopen THEN
  IF actor->>'role'<>'admin' THEN RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';END IF;
  PERFORM cv.staff_require_v2('staff.manage');
 END IF;
 IF prior IS NOT NULL THEN
  RETURN jsonb_build_object('application',cv.application_record_v1(a,p.company_id),
   'event',cv.application_event_v1(e),'replayed',true);
 END IF;
 needs_reason:=reopen OR (current_stage='evaluating' AND target='received')
  OR (current_stage='interview' AND target='evaluating');
 IF NOT (needs_reason OR (current_stage='received' AND target='evaluating')
  OR (current_stage='evaluating' AND target='interview') OR (current_stage='interview' AND target='hired')
  OR (current_stage IN ('received','evaluating','interview') AND target='not_continuing')) THEN
  RAISE EXCEPTION 'STAGE_TRANSITION_DENIED' USING ERRCODE='P1207';
 END IF;
 IF needs_reason AND coalesce(cv.company_comparison_v1(reason),'')='' THEN
  RAISE EXCEPTION 'STAGE_REASON_REQUIRED' USING ERRCODE='P1210';
 END IF;
 IF reason IS NOT NULL AND cv.company_comparison_v1(reason)='' THEN
  RAISE EXCEPTION 'APPLICATION_INPUT_INVALID' USING ERRCODE='P1201';
 END IF;
 UPDATE cv.application SET stage=target,revision=revision+1
 WHERE (tenant_id,scope_id,id)=(t,a.scope_id,application_id) RETURNING * INTO a;
 INSERT INTO cv.stage_event(tenant_id,scope_id,id,application_id,from_stage,to_stage,revision,actor_id,reason)
 VALUES(t,a.scope_id,gen_random_uuid(),a.id,current_stage,target,a.revision,u,reason) RETURNING * INTO e;
 PERFORM cv.command_finish_v2('application.stage',key,fingerprint,a.scope_id,e.id);
 RETURN jsonb_build_object('application',cv.application_record_v1(a,p.company_id),
  'event',cv.application_event_v1(e),'replayed',false);
END $$;

-- 0041's candidate write wrapper, locking cv.candidate FOR SHARE before cv.candidate_profile_v2
-- FOR UPDATE on the restore branch so it shares the lock order of candidate_erase_v2.
CREATE OR REPLACE FUNCTION cv.candidate_write_v2(op text,target uuid,expected integer,key uuid,body jsonb,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; profile cv.candidate_profile_v2; result jsonb;
 fingerprint cv.digest; prior uuid; restored_revision integer; receipt_scope uuid;
BEGIN
 IF op IS DISTINCT FROM 'restore' THEN
  RETURN cv.candidate_write_base_v2(op,target,expected,key,body,bounds);
 END IF;
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';
 END IF;
 IF target IS NULL OR expected IS NULL OR expected<1 OR key IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('definition','candidate-role-v2',
  'op',op,'target',target,'expected',expected,'body',body));
 prior:=cv.phase12_command_begin_v1('candidate.restore',key,fingerprint);
 PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(t,target) FOR SHARE;
 SELECT * INTO profile FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM cv.candidate c
  WHERE (c.tenant_id,c.id)=(t,target) AND c.removed_at IS NULL) THEN
  RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108';
 END IF;
 IF prior IS NULL THEN
  result:=cv.candidate_write_base_v2(op,target,expected,key,body,bounds);
  restored_revision:=(result->'candidate'->>'revision')::integer;
 ELSE
  SELECT scope_id INTO STRICT receipt_scope FROM cv.command_result_v2
  WHERE (tenant_id,actor_id,operation,operation_key,result_id)=(t,u,'candidate.restore',key,target);
  IF receipt_scope IS DISTINCT FROM profile.current_scope_id
  OR NOT cv.scope_allowed(t,receipt_scope) THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102';
  END IF;
  SELECT revision INTO STRICT restored_revision FROM cv.candidate_change_v2
  WHERE (tenant_id,candidate_id,scope_id,actor_id,action)=(t,target,receipt_scope,u,'restore')
  AND revision-1=expected;
  result:=jsonb_build_object('candidate',cv.candidate_read_record_v2(profile),'replayed',true);
 END IF;
 RETURN result||jsonb_build_object('restore',cv.restore_summary_v1('candidate',t,target,
  restored_revision,(bounds->>'page_size')::integer));
END $$;

REVOKE ALL ON FUNCTION cv.ai_job_lock_live_v1(uuid,bytea,text[])
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
