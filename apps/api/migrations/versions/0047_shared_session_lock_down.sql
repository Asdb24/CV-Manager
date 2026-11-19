GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DROP FUNCTION cv.auth_lock_installation();
CREATE OR REPLACE FUNCTION cv.auth_bind(i uuid,proof text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; BEGIN
 -- Serialize authentication administration in the same order as login, before identity locks.
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 IF NOT FOUND OR w.instance_id IS DISTINCT FROM i OR w.state<>'initialized'
 OR NOT EXISTS(SELECT 1 FROM cv.auth_session a JOIN cv.staff_session s
 ON (s.tenant_id,s.id)=(a.tenant_id,a.session_id) WHERE a.instance_id=i AND a.tenant_id=w.tenant_id
 AND s.token_digest=encode(sha256(convert_to(proof,'UTF8')),'hex')) THEN
  RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM cv.bind_session(proof);
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
