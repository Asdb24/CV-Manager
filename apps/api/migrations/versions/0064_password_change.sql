-- Mandatory password change after an administrator reset, and self-service password change.
--
-- An administrator reset now sets password_change_required = true on the target account. While
-- that flag is set, cv.auth_bind rejects regular staff routes with PASSWORD_CHANGE_REQUIRED
-- (SQLSTATE P1984) and cv.current_authority() returns no rows so direct SQL and RLS stay closed.
-- Only cv.auth_bind_restricted_v1 (used by login, current session, logout, and password change)
-- admits a restricted session. Changing one's own password verifies the current password via
-- cv.staff_password_change_begin_v1 + Argon2id outside any DB lock, then updates the hash, clears
-- password_change_required, increments revision, clears the login throttle, revokes every other
-- live session with end_reason 'password_change', keeps the current session alive, and records
-- an idempotent receipt and audit entry without any password or hash.

ALTER TABLE cv.staff_user ADD COLUMN password_change_required boolean NOT NULL DEFAULT false;

ALTER TABLE cv.staff_session DROP CONSTRAINT staff_session_end_reason_check,
 ADD CONSTRAINT staff_session_end_reason_check CHECK (end_reason IS NULL OR (revoked_at IS NOT NULL
  AND end_reason IN ('logout','revoked','password_reset','password_change','account_changed','replaced','restore')));

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- 0001's authority query, excluding accounts that must still change their password.
CREATE OR REPLACE FUNCTION cv.current_authority() RETURNS TABLE(tenant_id uuid,user_id uuid,role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT c.tenant_id,c.user_id,m.role FROM cv.transaction_context c
 JOIN cv.staff_session s ON (s.tenant_id,s.id)=(c.tenant_id,c.session_id)
 JOIN cv.membership m ON (m.tenant_id,m.user_id)=(c.tenant_id,c.user_id)
 JOIN cv.staff_user u ON (u.tenant_id,u.id)=(c.tenant_id,c.user_id)
 WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
 AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp() AND m.active AND u.active
 AND NOT u.password_change_required
$$;

-- 0047's session bind, admitting restricted sessions (password_change_required = true) for login,
-- session inspection, logout, and self-service password change.
CREATE FUNCTION cv.auth_bind_restricted_v1(i uuid,proof text) RETURNS void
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

-- Regular staff session bind: dead/revoked/expired sessions still fail with 401 first, then
-- accounts that must change their password fail with PASSWORD_CHANGE_REQUIRED (403).
CREATE OR REPLACE FUNCTION cv.auth_bind(i uuid,proof text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM cv.auth_bind_restricted_v1(i,proof);
 IF EXISTS(SELECT 1 FROM cv.transaction_context c JOIN cv.staff_user u
 ON (u.tenant_id,u.id)=(c.tenant_id,c.user_id)
 WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
 AND u.password_change_required) THEN
  RAISE EXCEPTION 'PASSWORD_CHANGE_REQUIRED' USING ERRCODE='P1984'; END IF;
END $$;

-- 0062's identity without filtering password_change_required, carrying the flag.
CREATE OR REPLACE FUNCTION cv.auth_current() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE result jsonb; BEGIN
 SELECT jsonb_build_object('instance_id',w.instance_id,'tenant_id',c.tenant_id,'user_id',c.user_id,
 'session_id',c.session_id,'login_name',u.login_name,'role',m.role,'expires_at',s.expires_at,
 'display_name',u.display_name,'password_change_required',u.password_change_required)
 INTO result FROM cv.transaction_context c
 JOIN cv.staff_session s ON (s.tenant_id,s.id)=(c.tenant_id,c.session_id)
 JOIN cv.membership m ON (m.tenant_id,m.user_id)=(c.tenant_id,c.user_id)
 JOIN cv.staff_user u ON (u.tenant_id,u.id)=(c.tenant_id,c.user_id)
 JOIN cv.auth_installation w ON w.tenant_id=c.tenant_id
 JOIN cv.auth_session b ON (b.tenant_id,b.session_id,b.instance_id)=(s.tenant_id,s.id,w.instance_id)
 WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
 AND s.revoked_at IS NULL AND s.expires_at>statement_timestamp() AND m.active AND u.active;
 IF result IS NULL THEN RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;

-- 0062's login finish, including password_change_required in the returned identity.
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
 'display_name',actor.display_name,'password_change_required',actor.password_change_required);
END $$;

-- 0062's single-session revoke, refusing restricted sessions even if bound directly.
CREATE OR REPLACE FUNCTION cv.auth_revoke(sid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; target cv.staff_session; BEGIN
 a:=cv.auth_current();
 IF coalesce((a->>'password_change_required')::boolean,false) THEN
  RAISE EXCEPTION 'PASSWORD_CHANGE_REQUIRED' USING ERRCODE='P1984'; END IF;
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

-- 0037's candidate limits lookup, refusing restricted sessions even if bound directly.
CREATE OR REPLACE FUNCTION cv.candidate_installed_limits() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE installation uuid; authority jsonb; result jsonb; BEGIN
 -- Acquire installation before auth_current can inspect staff authority. This
 -- shared lock also prevents an operator changing the profile before commit.
 SELECT w.instance_id INTO installation FROM cv.auth_installation w WHERE w.singleton FOR SHARE;
 authority:=cv.auth_current();
 PERFORM cv.require_authority((authority->>'tenant_id')::uuid,false);
 IF installation IS DISTINCT FROM (authority->>'instance_id')::uuid THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 SELECT jsonb_build_object('revision',r.revision,'definition',r.definition) INTO result
 FROM cv.candidate_limit_revision r WHERE r.instance_id=(authority->>'instance_id')::uuid
 ORDER BY r.revision DESC LIMIT 1;
 IF result IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 RETURN result;
END $$;

-- 0062's administrator password reset, marking the target account as requiring a password change.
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
 UPDATE cv.staff_user SET credential_hash=credential,password_change_required=true
 WHERE (tenant_id,id)=(w.tenant_id,target)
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

-- Step 1 of self-service password change: check idempotency and admit a current-password check
-- under the shared authentication throttle so counters commit even if verification fails.
CREATE FUNCTION cv.staff_password_change_begin_v1(key uuid,payload cv.digest) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; w cv.auth_installation; prior cv.auth_command; res jsonb; BEGIN
 a:=cv.auth_current();
 IF key IS NULL OR payload IS NULL THEN
  RAISE EXCEPTION 'STAFF_INPUT_INVALID' USING ERRCODE='P1981'; END IF;
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 SELECT * INTO prior FROM cv.auth_command WHERE (instance_id,actor_id,operation,operation_key)=
 (w.instance_id,(a->>'user_id')::uuid,'staff-password-change',key);
 IF FOUND THEN
  IF prior.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('replayed',true,'result',prior.result);
 END IF;
 res:=cv.auth_login_begin((a->>'instance_id')::uuid,a->>'login_name');
 RETURN jsonb_build_object('replayed',false,'admitted',res->'admitted','credential',res->'credential');
END $$;

-- Step 2 of self-service password change: persist the new Argon2id hash for the current session
-- user only if observed_hash still matches, clear password_change_required, increment revision,
-- clear login throttle, revoke all other live sessions with end_reason 'password_change', and
-- store receipt and audit entry.
CREATE FUNCTION cv.staff_password_change_v1(key uuid,payload cv.digest,observed_hash text,
 credential_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; w cv.auth_installation; prior cv.auth_command; member cv.membership;
 login text; current_hash text; result jsonb; BEGIN
 a:=cv.auth_current();
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 IF key IS NULL OR payload IS NULL OR staff_password_change_v1.observed_hash IS NULL
 OR staff_password_change_v1.credential_hash IS NULL
 OR staff_password_change_v1.credential_hash NOT LIKE '$argon2id$v=19$%' THEN
  RAISE EXCEPTION 'STAFF_INPUT_INVALID' USING ERRCODE='P1981'; END IF;
 SELECT * INTO prior FROM cv.auth_command WHERE (instance_id,actor_id,operation,operation_key)=
 (w.instance_id,(a->>'user_id')::uuid,'staff-password-change',key);
 IF FOUND THEN
  IF prior.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514'; END IF;
  RETURN prior.result;
 END IF;
 SELECT * INTO member FROM cv.membership WHERE (tenant_id,user_id)=(w.tenant_id,(a->>'user_id')::uuid) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 SELECT u.login_name, u.credential_hash INTO login, current_hash
 FROM cv.staff_user AS u
 WHERE (u.tenant_id,u.id)=(w.tenant_id,(a->>'user_id')::uuid) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 IF current_hash IS DISTINCT FROM staff_password_change_v1.observed_hash THEN
  RETURN NULL;
 END IF;
 UPDATE cv.staff_user AS u
 SET credential_hash=staff_password_change_v1.credential_hash,password_change_required=false
 WHERE (u.tenant_id,u.id)=(w.tenant_id,(a->>'user_id')::uuid);
 UPDATE cv.membership SET revision=revision+1 WHERE (tenant_id,user_id)=(w.tenant_id,(a->>'user_id')::uuid);
 DELETE FROM cv.auth_attempt WHERE login_digest=encode(sha256(convert_to(login,'UTF8')),'hex');
 UPDATE cv.staff_session SET revoked_at=clock_timestamp(),end_reason='password_change'
 WHERE (tenant_id,user_id)=(w.tenant_id,(a->>'user_id')::uuid)
 AND id<>(a->>'session_id')::uuid AND revoked_at IS NULL AND expires_at>clock_timestamp();
 result:=cv.auth_current();
 INSERT INTO cv.auth_command VALUES(w.instance_id,(a->>'user_id')::uuid,'staff-password-change',key,payload,result);
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
 VALUES(w.instance_id,(a->>'user_id')::uuid,'staff-password-change',(a->>'user_id')::uuid);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION cv.auth_bind_restricted_v1(uuid,text),
 cv.staff_password_change_begin_v1(uuid,cv.digest),
 cv.staff_password_change_v1(uuid,cv.digest,text,text) FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.auth_bind_restricted_v1(uuid,text),
 cv.staff_password_change_begin_v1(uuid,cv.digest),
 cv.staff_password_change_v1(uuid,cv.digest,text,text) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
