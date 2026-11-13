-- Metadata only. Existing authentication, business records and purpose history
-- remain unchanged. The API's Authentication.staff transaction owner runs the
-- existing final auth validator after this result is built and before emission.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.staff_access() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE identity jsonb; business_permissions jsonb; permissions jsonb; choices jsonb;
BEGIN
 identity:=cv.auth_current();
 PERFORM cv.require_authority((identity->>'tenant_id')::uuid,false);
 IF identity->>'role' IS NULL OR identity->>'role' NOT IN ('admin','recruiter') THEN
  RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 -- These role/capability definitions are versioned source invariants, not
 -- account identifiers, configuration defaults or client-selected authority.
 business_permissions:=jsonb_build_array('company.read','company.write',
  'position.read','position.write','candidate.read','candidate.write');
 permissions:=business_permissions;
 choices:='[]'::jsonb;
 IF identity->>'role'='admin' THEN
  permissions:=jsonb_build_array('staff.manage')||business_permissions;
  choices:=jsonb_build_array(
   jsonb_build_object('value','admin','label','Quản trị'),
   jsonb_build_object('value','recruiter','label','Nhân viên tuyển dụng'));
 END IF;
 -- auth_bind/bind_session already hold the installation/session/member/user
 -- locks. auth_validate_transaction remains the fresh-clock final boundary;
 -- no purpose obligation or artificial grant is created by this metadata read.
 RETURN jsonb_build_object('identity',identity,'permissions',permissions,
  'assignable_roles',choices);
END $$;

REVOKE ALL ON FUNCTION cv.staff_access() FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.staff_access() TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
