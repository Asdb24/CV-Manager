-- Staff requests read the installation row; they no longer take it exclusively.
-- FOR UPDATE here serialized every authenticated request in the installation.
-- Writers (login, bootstrap, staff and policy administration) still use FOR UPDATE,
-- so they wait for in-flight readers and readers wait for them.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
CREATE OR REPLACE FUNCTION cv.auth_bind(i uuid,proof text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; BEGIN
 -- Shared installation lock: same lock order as login and administration, before identity locks.
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR SHARE;
 IF NOT FOUND OR w.instance_id IS DISTINCT FROM i OR w.state<>'initialized'
 OR NOT EXISTS(SELECT 1 FROM cv.auth_session a JOIN cv.staff_session s
 ON (s.tenant_id,s.id)=(a.tenant_id,a.session_id) WHERE a.instance_id=i AND a.tenant_id=w.tenant_id
 AND s.token_digest=encode(sha256(convert_to(proof,'UTF8')),'hex')) THEN
  RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM cv.bind_session(proof);
END $$;
-- Administration (staff and policy writes) locks the row for writing before it binds
-- the session, so it never upgrades a shared lock and two writers cannot deadlock.
CREATE FUNCTION cv.auth_lock_installation() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM 1 FROM cv.auth_installation WHERE singleton FOR UPDATE;
END $$;
REVOKE ALL ON FUNCTION cv.auth_lock_installation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv.auth_lock_installation() TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
