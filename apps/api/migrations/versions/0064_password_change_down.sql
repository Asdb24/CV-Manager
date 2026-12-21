-- Back to 0063: drop the three 0064 functions, restore the seven replaced functions verbatim
-- (0001 current_authority, 0037 candidate_installed_limits, 0047 auth_bind, 0062 auth_current/
-- auth_login_finish_v2/auth_revoke/staff_password_reset_v1), restore 0062's end_reason check,
-- and drop password_change_required.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

DROP FUNCTION cv.staff_password_change_v1(uuid,cv.digest,text,text),
 cv.staff_password_change_begin_v1(uuid,cv.digest),
 cv.auth_bind_restricted_v1(uuid,text);

CREATE OR REPLACE FUNCTION cv.current_authority() RETURNS TABLE(tenant_id uuid,user_id uuid,role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT c.tenant_id,c.user_id,m.role FROM cv.transaction_context c
 JOIN cv.staff_session s ON (s.tenant_id,s.id)=(c.tenant_id,c.session_id)
 JOIN cv.membership m ON (m.tenant_id,m.user_id)=(c.tenant_id,c.user_id)
 JOIN cv.staff_user u ON (u.tenant_id,u.id)=(c.tenant_id,c.user_id)
 WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
 AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp() AND m.active AND u.active
$$;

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

CREATE OR REPLACE FUNCTION cv.auth_current() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE result jsonb; BEGIN
 SELECT jsonb_build_object('instance_id',w.instance_id,'tenant_id',a.tenant_id,'user_id',a.user_id,
 'session_id',c.session_id,'login_name',u.login_name,'role',a.role,'expires_at',s.expires_at,
 'display_name',u.display_name)
 INTO result FROM cv.current_authority() a JOIN cv.auth_installation w ON w.tenant_id=a.tenant_id
 JOIN cv.transaction_context c ON c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
 JOIN cv.staff_user u ON (u.tenant_id,u.id)=(a.tenant_id,a.user_id)
 JOIN cv.staff_session s ON (s.tenant_id,s.id)=(c.tenant_id,c.session_id)
 JOIN cv.auth_session b ON (b.tenant_id,b.session_id,b.instance_id)=(s.tenant_id,s.id,w.instance_id);
 IF result IS NULL THEN RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;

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
 RETURN jsonb_build_object('instance_id',i,'tenant_id',w.tenant_id,'user_id',u,'session_id',sid,
 'login_name',actor.login_name,'role',member.role,'expires_at',expiry,
 'display_name',actor.display_name);
END $$;

CREATE OR REPLACE FUNCTION cv.auth_revoke(sid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; target cv.staff_session; BEGIN
 a:=cv.auth_current();
 SELECT * INTO target FROM cv.staff_session WHERE (tenant_id,id)=((a->>'tenant_id')::uuid,sid) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 IF target.user_id<>(a->>'user_id')::uuid THEN PERFORM cv.staff_require_v2('staff.manage'); END IF;
 IF sid=(a->>'session_id')::uuid THEN
  RAISE EXCEPTION 'USE_LOGOUT' USING ERRCODE='23514'; END IF;
 IF target.revoked_at IS NULL THEN
  UPDATE cv.staff_session SET revoked_at=clock_timestamp(),end_reason='revoked'
  WHERE (tenant_id,id)=(target.tenant_id,sid);
  INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
  VALUES((a->>'instance_id')::uuid,(a->>'user_id')::uuid,'session-revoke',sid);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION cv.candidate_installed_limits() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE installation uuid; authority jsonb; result jsonb; BEGIN
 -- Acquire installation before auth_current can inspect staff authority. This
 -- shared lock also prevents an operator changing the profile before commit.
 SELECT w.instance_id INTO installation FROM cv.auth_installation w WHERE w.singleton FOR SHARE;
 authority:=cv.auth_current();
 IF installation IS DISTINCT FROM (authority->>'instance_id')::uuid THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 SELECT jsonb_build_object('revision',r.revision,'definition',r.definition) INTO result
 FROM cv.candidate_limit_revision r WHERE r.instance_id=(authority->>'instance_id')::uuid
 ORDER BY r.revision DESC LIMIT 1;
 IF result IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.staff_password_reset_v1(target uuid,key uuid,payload cv.digest,expected integer,
 credential text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; w cv.auth_installation; prior cv.auth_command; result jsonb; member cv.membership;
 login text; BEGIN
 a:=cv.staff_require_v2('staff.manage');
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 IF target IS NULL OR key IS NULL OR payload IS NULL OR expected IS NULL OR expected<1
 OR credential IS NULL OR credential NOT LIKE '$argon2id$v=19$%' THEN
  RAISE EXCEPTION 'STAFF_INPUT_INVALID' USING ERRCODE='P1981'; END IF;
 SELECT * INTO prior FROM cv.auth_command WHERE (instance_id,actor_id,operation,operation_key)=
 (w.instance_id,(a->>'user_id')::uuid,'staff-password-reset',key);
 IF FOUND THEN
  IF prior.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514'; END IF;
  PERFORM cv.auth_staff_record(target);
  RETURN prior.result;
 END IF;
 IF target=(a->>'user_id')::uuid THEN
  RAISE EXCEPTION 'STAFF_SELF_ACCESS_DENIED' USING ERRCODE='P1983'; END IF;
 SELECT * INTO member FROM cv.membership WHERE (tenant_id,user_id)=(w.tenant_id,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STAFF_NOT_FOUND' USING ERRCODE='P1982'; END IF;
 IF member.revision IS DISTINCT FROM expected THEN
  RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='40001'; END IF;
 UPDATE cv.staff_user SET credential_hash=credential WHERE (tenant_id,id)=(w.tenant_id,target)
 RETURNING login_name INTO login;
 UPDATE cv.membership SET revision=revision+1 WHERE (tenant_id,user_id)=(w.tenant_id,target);
 -- The sign-in throttle of this login starts again (cv.auth_login_begin keys it by the
 -- SHA-256 of the login name), so attempts made with the old password, by the person or by
 -- someone else, do not make the new one wait. The installation-wide limit is untouched.
 DELETE FROM cv.auth_attempt WHERE login_digest=encode(sha256(convert_to(login,'UTF8')),'hex');
 UPDATE cv.staff_session SET revoked_at=clock_timestamp(),end_reason='password_reset'
 WHERE (tenant_id,user_id)=(w.tenant_id,target) AND revoked_at IS NULL AND expires_at>clock_timestamp();
 result:=cv.auth_staff_record(target);
 INSERT INTO cv.auth_command VALUES(w.instance_id,(a->>'user_id')::uuid,'staff-password-reset',key,payload,result);
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
 VALUES(w.instance_id,(a->>'user_id')::uuid,'staff-password-reset',target);
 RETURN result;
END $$;

-- Map 0064's end_reason before restoring 0062's 6-value check.
UPDATE cv.staff_session SET end_reason='revoked' WHERE end_reason='password_change';

RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;

ALTER TABLE cv.staff_session DROP CONSTRAINT staff_session_end_reason_check,
 ADD CONSTRAINT staff_session_end_reason_check CHECK (end_reason IS NULL OR (revoked_at IS NOT NULL
  AND end_reason IN ('logout','revoked','password_reset','account_changed','replaced','restore')));

ALTER TABLE cv.staff_user DROP COLUMN password_change_required;
