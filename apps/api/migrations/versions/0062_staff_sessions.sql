-- Administrator password reset, staff sessions with an end reason, and staff display names
-- (approved by the owner on 15/12/2026; one machine, offline).
--
-- An administrator (staff.manage) may reset the password of another staff account, never
-- their own. The new password obeys the authentication policy and is hashed by the API
-- exactly as account creation hashes it; the database receives only the Argon2id hash. The
-- reset ends every live session of that account (end_reason 'password_reset'), raises the
-- account's revision, clears the sign-in throttle of that login, keeps a command receipt keyed
-- by an HMAC of the request (so a retry that carries the password is not a dictionary oracle)
-- and an audit entry without the password. There is no change-password flow yet, so the
-- administrator who resets a password keeps knowing it; the guides say so.
--
-- An administrator may list the sessions of a staff account and end them: one session through
-- the existing cv.auth_revoke, or every live session of the account at once. The list holds
-- only what the application already knows: when a session started, when it expires or ended,
-- why it ended, and whether it is the caller's own. There is no IP address, machine name,
-- device identifier or "last seen" time, and none is recorded. Ending a session takes effect
-- at once for every request: each request binds its session FOR SHARE and re-checks it when its
-- transaction ends (cv.bind_session, cv.staff_validate_final_v2).
--
-- A staff account may carry an optional display name, shown instead of the login name. NULL
-- shows the login name; nothing is backfilled. An administrator sets it at creation and edits
-- it, also their own (a self update may change the display name only, never the role or the
-- state). A staff update now ends the account's sessions only when the role or the state
-- changes, so renaming someone does not sign them out; the audit names such an update
-- 'staff-rename' instead of 'staff-update'.
--
-- Backups carry both columns; a restore brings back the hashes and names of the backup date,
-- as it brings back every account change, and ends every open session (end_reason 'restore').
-- The privacy fence is unchanged. Going down drops both columns.

-- Optional human name shown instead of the login name; NULL shows the login name.
-- The API normalises it: NFC, trimmed of Unicode white space, 1 to 80 characters, and no
-- control, format, surrogate, private-use, unassigned or line/paragraph separator character
-- and no run of more than 4 combining marks (auth_contracts.valid_display_name). This check is
-- the database's backstop for a direct write: the length, NFC, no white space at either end,
-- and no control, format (every Cf character of Unicode 15.1), private-use or line/paragraph
-- separator character. Unassigned characters and runs of combining marks depend on the Unicode
-- version and on general categories that a PostgreSQL regular expression cannot name, so only
-- the API refuses them.
ALTER TABLE cv.staff_user ADD COLUMN display_name text
 CONSTRAINT staff_user_display_name_check CHECK (display_name IS NULL OR (
  char_length(display_name) BETWEEN 1 AND 80
  AND display_name !~ '^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'
  AND display_name IS NFC NORMALIZED
  AND display_name !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001-\U000e007f\ue000-\uf8ff\U000f0000-\U0010ffff]'));

-- Why a session ended. NULL while it is live or merely expired, and for sessions that ended
-- before 0062. Expiry is derived from expires_at, never stored.
ALTER TABLE cv.staff_session ADD COLUMN end_reason text
 CONSTRAINT staff_session_end_reason_check CHECK (end_reason IS NULL OR (revoked_at IS NOT NULL
  AND end_reason IN ('logout','revoked','password_reset','account_changed','replaced','restore')));

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- 0018's identity with the display name added.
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

-- 0018's staff record with the display name added.
CREATE OR REPLACE FUNCTION cv.auth_staff_record(u uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; result jsonb; BEGIN
 a:=cv.auth_current(); PERFORM cv.require_authority((a->>'tenant_id')::uuid,true);
 SELECT jsonb_build_object('user_id',s.id,'login_name',s.login_name,'role',m.role,
 'active',s.active AND m.active,'revision',m.revision,'display_name',s.display_name) INTO result
 FROM cv.staff_user s JOIN cv.membership m ON (m.tenant_id,m.user_id)=(s.tenant_id,s.id)
 WHERE s.tenant_id=(a->>'tenant_id')::uuid AND s.id=u;
 IF result IS NULL THEN RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;

-- 0018's staff write with the display name, a self update that changes only the display
-- name, and sessions ended only when the role or the state changes.
CREATE OR REPLACE FUNCTION cv.auth_staff_write(op text,key uuid,payload cv.digest,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; w cv.auth_installation; prior cv.auth_command; result jsonb; u uuid;
 member cv.membership; person cv.staff_user; credential text; dname text; changed boolean;
 audited text; BEGIN
 a:=cv.auth_current(); PERFORM cv.require_authority((a->>'tenant_id')::uuid,true);
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 IF key IS NULL OR payload IS NULL OR op NOT IN ('staff-create','staff-update') THEN
  RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO prior FROM cv.auth_command WHERE (instance_id,actor_id,operation,operation_key)=
 (w.instance_id,(a->>'user_id')::uuid,op,key);
 IF FOUND THEN
  IF prior.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514'; END IF;
  PERFORM cv.auth_staff_record((prior.result->>'user_id')::uuid);
  RETURN prior.result;
 END IF;
 IF body->>'role' NOT IN ('admin','recruiter') OR body->>'role' IS NULL THEN
  RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514'; END IF;
 -- The same rule as the staff_user_display_name_check constraint; the API normalises first.
 dname:=body->>'display_name';
 IF dname IS NOT NULL AND NOT (char_length(dname) BETWEEN 1 AND 80
 AND dname !~ '^[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]|[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]$'
 AND dname IS NFC NORMALIZED
 AND dname !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001-\U000e007f\ue000-\uf8ff\U000f0000-\U0010ffff]') THEN
  RAISE EXCEPTION 'STAFF_INPUT_INVALID' USING ERRCODE='P1981'; END IF;
 IF op='staff-create' THEN
  IF (SELECT count(*) FROM cv.staff_user WHERE tenant_id=w.tenant_id)>=(w.policy->>'staff_limit')::integer
  THEN RAISE EXCEPTION 'STAFF_LIMIT' USING ERRCODE='23514'; END IF;
  credential:=body->>'credential_hash';
  IF credential IS NULL OR credential NOT LIKE '$argon2id$v=19$%' OR body->>'login_name' IS NULL
  OR body->>'login_name' !~ '^[a-z0-9][a-z0-9._-]{0,63}$' THEN
   RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514'; END IF;
  u:=gen_random_uuid();
  INSERT INTO cv.staff_user(tenant_id,id,login_name,display_name,credential_hash,active)
  VALUES(w.tenant_id,u,body->>'login_name',dname,credential,true);
  INSERT INTO cv.membership VALUES(w.tenant_id,u,body->>'role',true,1);
 ELSE
  u:=(body->>'user_id')::uuid;
  SELECT * INTO member FROM cv.membership WHERE (tenant_id,user_id)=(w.tenant_id,u) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
  SELECT * INTO person FROM cv.staff_user WHERE (tenant_id,id)=(w.tenant_id,u) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
  IF body->>'active' IS NULL THEN RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514'; END IF;
  -- Both active flags are written, so both are compared: the record shows their AND.
  changed:=member.role IS DISTINCT FROM body->>'role'
   OR member.active IS DISTINCT FROM (body->>'active')::boolean
   OR person.active IS DISTINCT FROM (body->>'active')::boolean;
  -- An administrator may rename themself; changing their own role or state stays refused.
  IF u=(a->>'user_id')::uuid AND changed THEN
   RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
  IF member.revision IS DISTINCT FROM (body->>'expected_revision')::integer THEN
   RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='40001'; END IF;
  UPDATE cv.membership SET role=body->>'role',active=(body->>'active')::boolean,revision=revision+1
  WHERE (tenant_id,user_id)=(w.tenant_id,u);
  -- An absent display_name keeps the stored one; JSON null clears it.
  UPDATE cv.staff_user SET active=(body->>'active')::boolean,
  display_name=CASE WHEN body ? 'display_name' THEN dname ELSE display_name END
  WHERE (tenant_id,id)=(w.tenant_id,u);
  IF changed THEN
   UPDATE cv.staff_session SET revoked_at=clock_timestamp(),end_reason='account_changed'
   WHERE (tenant_id,user_id)=(w.tenant_id,u) AND revoked_at IS NULL AND expires_at>clock_timestamp();
  END IF;
 END IF;
 result:=cv.auth_staff_record(u);
 INSERT INTO cv.auth_command VALUES(w.instance_id,(a->>'user_id')::uuid,op,key,payload,result);
 -- The audit tells an update that changed the role or the state, and so ended the account's
 -- sessions ('staff-update'), from one that changed at most the display name ('staff-rename').
 audited:=CASE WHEN op='staff-update' AND NOT changed THEN 'staff-rename' ELSE op END;
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
 VALUES(w.instance_id,(a->>'user_id')::uuid,audited,u);
 RETURN result;
END $$;

-- 0018's single-session revoke: another person's session now needs staff.manage (re-checked
-- when the transaction ends) and the ending records its reason. The outcomes are those of
-- 0018, since staff.manage belongs to the admin role only.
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

-- 0018's logout, recording why the session ended.
CREATE OR REPLACE FUNCTION cv.auth_logout() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; BEGIN
 a:=cv.auth_current();
 -- This is the final command: validate all outstanding authority before consuming this session.
 PERFORM cv.validate_transaction();
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
 VALUES((a->>'instance_id')::uuid,(a->>'user_id')::uuid,'logout',(a->>'session_id')::uuid);
 UPDATE cv.staff_session SET revoked_at=clock_timestamp(),end_reason='logout'
 WHERE (tenant_id,id)=((a->>'tenant_id')::uuid,(a->>'session_id')::uuid);
 DELETE FROM cv.transaction_context WHERE backend_pid=pg_backend_pid() AND transaction_id=pg_current_xact_id();
END $$;

-- 0049's login: the closed oldest session records why, and the identity carries the
-- display name.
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

-- The sessions of one staff account, for an administrator: live sessions first, then those
-- that ended or expired in the last 7 days, newest first, at most one page. Only times, the
-- state, the end reason and whether it is the caller's own session; no token digest, address,
-- machine or device.
CREATE FUNCTION cv.staff_sessions_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; cap integer; instant timestamptz; result jsonb; BEGIN
 a:=cv.staff_require_v2('staff.manage'); t:=(a->>'tenant_id')::uuid;
 IF target IS NULL THEN RAISE EXCEPTION 'STAFF_INPUT_INVALID' USING ERRCODE='P1981'; END IF;
 IF NOT EXISTS(SELECT 1 FROM cv.membership WHERE (tenant_id,user_id)=(t,target)) THEN
  RAISE EXCEPTION 'STAFF_NOT_FOUND' USING ERRCODE='P1982'; END IF;
 SELECT (policy->>'page_size')::integer INTO cap FROM cv.auth_installation WHERE singleton;
 instant:=clock_timestamp();
 SELECT coalesce(jsonb_agg(jsonb_build_object('session_id',s.id,'created_at',s.created_at,
  'expires_at',s.expires_at,'state',s.state,
  'ended_at',CASE s.state WHEN 'ended' THEN s.revoked_at WHEN 'expired' THEN s.expires_at END,
  'end_reason',CASE WHEN s.state='ended' THEN s.end_reason END,
  'current',s.id=(a->>'session_id')::uuid) ORDER BY s.live DESC,s.created_at DESC,s.id DESC),'[]'::jsonb)
 INTO result FROM (
  SELECT x.id,x.created_at,x.expires_at,x.revoked_at,x.end_reason,
   (x.revoked_at IS NULL AND x.expires_at>instant) AS live,
   CASE WHEN x.revoked_at IS NOT NULL AND x.revoked_at<x.expires_at THEN 'ended'
        WHEN x.expires_at<=instant OR x.revoked_at IS NOT NULL THEN 'expired' ELSE 'active' END AS state
  FROM cv.staff_session x WHERE (x.tenant_id,x.user_id)=(t,target)
   AND ((x.revoked_at IS NULL AND x.expires_at>instant)
    OR least(coalesce(x.revoked_at,x.expires_at),x.expires_at)>=instant-interval '7 days')
  ORDER BY (x.revoked_at IS NULL AND x.expires_at>instant) DESC,x.created_at DESC,x.id DESC
  LIMIT cap) s;
 RETURN jsonb_build_object('user_id',target,'sessions',result,'as_of',instant);
END $$;

-- End every live session of another staff account. A resent request returns the first
-- result and never ends a session opened after it.
CREATE FUNCTION cv.staff_sessions_revoke_v1(target uuid,key uuid,payload cv.digest) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; w cv.auth_installation; prior cv.auth_command; result jsonb; n integer; BEGIN
 a:=cv.staff_require_v2('staff.manage');
 SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 IF target IS NULL OR key IS NULL OR payload IS NULL THEN
  RAISE EXCEPTION 'STAFF_INPUT_INVALID' USING ERRCODE='P1981'; END IF;
 SELECT * INTO prior FROM cv.auth_command WHERE (instance_id,actor_id,operation,operation_key)=
 (w.instance_id,(a->>'user_id')::uuid,'staff-sessions-revoke',key);
 IF FOUND THEN
  IF prior.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514'; END IF;
  RETURN prior.result;
 END IF;
 IF target=(a->>'user_id')::uuid THEN
  RAISE EXCEPTION 'STAFF_SELF_ACCESS_DENIED' USING ERRCODE='P1983'; END IF;
 PERFORM 1 FROM cv.membership WHERE (tenant_id,user_id)=(w.tenant_id,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STAFF_NOT_FOUND' USING ERRCODE='P1982'; END IF;
 WITH ended AS (UPDATE cv.staff_session SET revoked_at=clock_timestamp(),end_reason='revoked'
  WHERE (tenant_id,user_id)=(w.tenant_id,target) AND revoked_at IS NULL
  AND expires_at>clock_timestamp() RETURNING 1)
 SELECT count(*) INTO n FROM ended;
 result:=jsonb_build_object('user_id',target,'revoked',n);
 INSERT INTO cv.auth_command VALUES(w.instance_id,(a->>'user_id')::uuid,'staff-sessions-revoke',key,payload,result);
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
 VALUES(w.instance_id,(a->>'user_id')::uuid,'staff-sessions-revoke',target);
 RETURN result;
END $$;

-- Reset the password of another staff account to an Argon2id hash the API made under the
-- authentication policy. Every live session of that account ends; the account keeps its
-- state (a disabled account stays disabled) and its sign-in throttle starts again. Neither the
-- receipt nor the audit entry holds the password or the hash. The administrator who resets a
-- password knows it until the person is given a way to change it (none exists yet): sign-ins
-- with it are recorded as that person's, also when the account is another administrator's.
CREATE FUNCTION cv.staff_password_reset_v1(target uuid,key uuid,payload cv.digest,expected integer,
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

REVOKE ALL ON FUNCTION cv.staff_sessions_v1(uuid),cv.staff_sessions_revoke_v1(uuid,uuid,cv.digest),
 cv.staff_password_reset_v1(uuid,uuid,cv.digest,integer,text) FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.staff_sessions_v1(uuid),cv.staff_sessions_revoke_v1(uuid,uuid,cv.digest),
 cv.staff_password_reset_v1(uuid,uuid,cv.digest,integer,text) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
