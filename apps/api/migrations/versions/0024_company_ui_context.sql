-- Narrow permission metadata for real company forms; no broader table grants.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.company_purposes_v1(after_id uuid,requested_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; cap integer; p record; items jsonb:='[]'; last_id uuid;
 has_more boolean:=false; n integer:=0;
BEGIN
 a:=cv.auth_current(); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 PERFORM cv.require_authority(t,false);
 SELECT LEAST(requested_limit,(policy->>'page_size')::integer) INTO cap
 FROM cv.auth_installation WHERE singleton;
 IF requested_limit IS NULL OR requested_limit<=0 OR cap IS NULL OR cap<=0 THEN
  RAISE EXCEPTION 'COMPANY_CONFIGURATION_INVALID' USING ERRCODE='P0707'; END IF;
 FOR p IN SELECT v.id,v.version,v.expires_at FROM cv.purpose_grant g
 JOIN cv.policy_version v ON (v.tenant_id,v.id)=(g.tenant_id,g.purpose_id)
 WHERE (g.tenant_id,g.user_id)=(t,u) AND g.active AND cv.policy_live(t,v.id,'purpose')
 AND (after_id IS NULL OR v.id>after_id) ORDER BY v.id LIMIT cap+1
 LOOP
  n:=n+1;
  IF n>cap THEN has_more:=true; EXIT; END IF;
  PERFORM cv.register_obligation('purpose',t,u,p.id);
  items:=items||jsonb_build_array(jsonb_build_object('id',p.id,'version',p.version,
   'expires_at',p.expires_at)); last_id:=p.id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'next_after',
  CASE WHEN has_more THEN last_id ELSE NULL END);
END $$;

CREATE FUNCTION cv.company_owners_v1(purpose uuid,after_id uuid,requested_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; cap integer; p record; items jsonb:='[]'; last_id uuid;
 has_more boolean:=false; n integer:=0;
BEGIN
 a:=cv.company_authorize(purpose); t:=(a->>'tenant_id')::uuid;
 SELECT LEAST(requested_limit,(policy->>'page_size')::integer) INTO cap
 FROM cv.auth_installation WHERE singleton;
 IF requested_limit IS NULL OR requested_limit<=0 OR cap IS NULL OR cap<=0 THEN
  RAISE EXCEPTION 'COMPANY_CONFIGURATION_INVALID' USING ERRCODE='P0707'; END IF;
 FOR p IN SELECT s.id,s.login_name,m.role FROM cv.staff_user s JOIN cv.membership m
 ON (m.tenant_id,m.user_id)=(s.tenant_id,s.id)
 WHERE s.tenant_id=t AND s.active AND m.active AND m.role IN ('admin','recruiter')
 AND (after_id IS NULL OR s.id>after_id) ORDER BY s.id LIMIT cap+1
 LOOP
  n:=n+1;
  IF n>cap THEN has_more:=true; EXIT; END IF;
  items:=items||jsonb_build_array(jsonb_build_object('id',p.id,'login_name',p.login_name,
   'role',p.role)); last_id:=p.id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'next_after',
  CASE WHEN has_more THEN last_id ELSE NULL END);
END $$;

REVOKE ALL ON FUNCTION cv.company_purposes_v1(uuid,integer),
 cv.company_owners_v1(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv.company_purposes_v1(uuid,integer),
 cv.company_owners_v1(uuid,uuid,integer) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
