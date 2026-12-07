GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DROP FUNCTION cv.erasure_status_v1(uuid[]);
DROP FUNCTION cv.candidate_erase_v1(uuid);
DROP FUNCTION cv.erasure_due_v1(integer);
-- The 0010 check and the 0040 validator, as they were.
CREATE OR REPLACE FUNCTION cv.final_erasure_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF session_user='cv_runtime' THEN
  IF NOT EXISTS(SELECT 1 FROM cv.current_authority() a
  WHERE (a.tenant_id,a.user_id,a.role)=(NEW.tenant_id,NEW.actor_id,'admin'))
  OR NOT cv.policy_live(NEW.tenant_id,NEW.erasure_policy_id,'erasure') THEN
   RAISE EXCEPTION 'ERASURE_AUTH_REVOKED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION cv.validate_pre_candidate_transaction() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE o record; context cv.transaction_context; s cv.privacy_scope; p cv.publication;
 i cv.intake; g cv.public_upload_grant; instant timestamptz; staff_role text; cap integer;
BEGIN
 IF session_user NOT IN ('cv_runtime','cv_public') THEN
  RAISE EXCEPTION 'TRANSACTION_ROLE_INVALID' USING ERRCODE='42501'; END IF;
 PERFORM cv.ensure_obligations();
 IF session_user='cv_runtime' THEN
  SELECT * INTO context FROM cv.transaction_context WHERE backend_pid=pg_backend_pid()
  AND transaction_id=pg_current_xact_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM cv.staff_session ss JOIN cv.membership m
  ON (m.tenant_id,m.user_id)=(ss.tenant_id,ss.user_id)
  JOIN cv.staff_user u ON (u.tenant_id,u.id)=(m.tenant_id,m.user_id)
  WHERE (ss.tenant_id,ss.id,ss.user_id)=(context.tenant_id,context.session_id,context.user_id)
  FOR SHARE OF ss,m,u;
 END IF;
 -- Acquire every potentially blocking lock before taking the validation clock.
 FOR o IN SELECT * FROM pg_temp.cv_authority_obligations ORDER BY kind,tenant_id,subject_id LOOP
  IF o.backend_pid<>pg_backend_pid() OR o.transaction_id<>pg_current_xact_id() THEN
   RAISE EXCEPTION 'TRANSACTION_STATE_INVALID' USING ERRCODE='42501'; END IF;
  IF o.kind='scope' THEN
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.subject_id) FOR SHARE;
   PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(s));
  ELSIF o.kind='erasure' THEN
   PERFORM 1 FROM cv.policy_version WHERE (tenant_id,id)=(o.tenant_id,o.subject_id) FOR SHARE;
  ELSE
   SELECT * INTO i FROM cv.intake WHERE (tenant_id,receipt)=(o.tenant_id,o.subject_id) FOR SHARE;
   SELECT * INTO p FROM cv.publication WHERE (tenant_id,id)=(i.tenant_id,i.publication_id) FOR SHARE;
   PERFORM 1 FROM cv.position j JOIN cv.company c ON (c.tenant_id,c.id)=(j.tenant_id,j.company_id)
    WHERE (j.tenant_id,j.id)=(p.tenant_id,p.position_id) FOR SHARE OF j,c;
   PERFORM 1 FROM cv.privacy_scope WHERE (tenant_id,id)=(i.tenant_id,i.scope_id) FOR SHARE;
   PERFORM 1 FROM cv.public_upload_grant WHERE (tenant_id,id)=(i.tenant_id,i.upload_grant_id) FOR SHARE;
   PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(p));
  END IF;
 END LOOP;
 instant:=clock_timestamp();
 IF session_user='cv_runtime' THEN
  SELECT m.role INTO staff_role FROM cv.staff_session ss JOIN cv.membership m
  ON (m.tenant_id,m.user_id)=(ss.tenant_id,ss.user_id)
  JOIN cv.staff_user u ON (u.tenant_id,u.id)=(m.tenant_id,m.user_id)
  WHERE (ss.tenant_id,ss.id,ss.user_id)=(context.tenant_id,context.session_id,context.user_id)
  AND ss.revoked_at IS NULL AND ss.expires_at>instant AND m.active AND u.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REVOKED' USING ERRCODE='42501'; END IF;
 END IF;
 FOR o IN SELECT * FROM pg_temp.cv_authority_obligations ORDER BY kind,tenant_id,subject_id LOOP
  IF o.kind<>'public' AND (session_user<>'cv_runtime' OR
    (o.tenant_id,o.actor_id) IS DISTINCT FROM (context.tenant_id,context.user_id)) THEN
   RAISE EXCEPTION 'AUTH_REVOKED' USING ERRCODE='42501'; END IF;
  IF o.kind='scope' THEN
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.subject_id);
   IF NOT FOUND OR s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
   OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(s),instant) THEN
    RAISE EXCEPTION 'SCOPE_DENIED' USING ERRCODE='42501'; END IF;
  ELSIF o.kind='purpose' THEN
   RAISE EXCEPTION 'RETIRED_AUTHORITY_CONTEXT' USING ERRCODE='42501';
  ELSIF o.kind='erasure' THEN
   IF staff_role<>'admin' OR NOT cv.policy_live_at(o.tenant_id,o.subject_id,'erasure',instant) THEN
    RAISE EXCEPTION 'ERASURE_AUTH_REVOKED' USING ERRCODE='42501'; END IF;
  ELSE
   IF session_user<>'cv_public' THEN RAISE EXCEPTION 'TRANSACTION_ROLE_INVALID' USING ERRCODE='42501'; END IF;
   SELECT * INTO i FROM cv.intake WHERE (tenant_id,receipt)=(o.tenant_id,o.subject_id);
   SELECT * INTO p FROM cv.publication WHERE (tenant_id,id)=(i.tenant_id,i.publication_id);
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(i.tenant_id,i.scope_id);
   SELECT * INTO g FROM cv.public_upload_grant WHERE (tenant_id,id)=(i.tenant_id,i.upload_grant_id);
   SELECT (definition->>'public_submission_quota')::integer INTO cap
    FROM cv.policy_version WHERE (tenant_id,id)=(p.tenant_id,p.resource_policy_id);
   IF p.id IS NULL OR s.id IS NULL OR g.id IS NULL OR p.state<>'published'
   OR p.snapshot_id IS DISTINCT FROM i.snapshot_id OR p.expires_at<=instant OR g.expires_at<=instant
   OR s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
   OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(p),instant)
   OR cap IS NULL OR cap<=0 OR (SELECT count(*) FROM cv.intake
    WHERE (tenant_id,publication_id)=(p.tenant_id,p.id))>cap
   OR NOT EXISTS(SELECT 1 FROM cv.position j JOIN cv.company c
    ON (c.tenant_id,c.id)=(j.tenant_id,j.company_id)
    WHERE (j.tenant_id,j.id)=(p.tenant_id,p.position_id) AND j.removed_at IS NULL AND c.removed_at IS NULL) THEN
    RAISE EXCEPTION 'INTAKE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
  END IF;
 END LOOP;
END $$;
DROP FUNCTION cv.erasure_authority_v1(uuid,uuid,timestamptz);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
