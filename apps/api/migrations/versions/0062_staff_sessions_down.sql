-- Back to 0061: the three functions of 0062 go, the six it replaced get their earlier text
-- back (0018_staff_authentication.sql, 0049_session_replace.sql), and the two columns are
-- dropped. Display names and session end reasons are lost. Receipts and audit entries of the
-- new operations stay, as both tables are immutable; the 0018 code ignores operations it does
-- not know, since receipts are keyed by operation.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DROP FUNCTION cv.staff_password_reset_v1(uuid,uuid,cv.digest,integer,text),
 cv.staff_sessions_revoke_v1(uuid,uuid,cv.digest),cv.staff_sessions_v1(uuid);

CREATE OR REPLACE FUNCTION cv.auth_current() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE result jsonb; BEGIN
 SELECT jsonb_build_object('instance_id',w.instance_id,'tenant_id',a.tenant_id,'user_id',a.user_id,
 'session_id',c.session_id,'login_name',u.login_name,'role',a.role,'expires_at',s.expires_at)
 INTO result FROM cv.current_authority() a JOIN cv.auth_installation w ON w.tenant_id=a.tenant_id
 JOIN cv.transaction_context c ON c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
 JOIN cv.staff_user u ON (u.tenant_id,u.id)=(a.tenant_id,a.user_id)
 JOIN cv.staff_session s ON (s.tenant_id,s.id)=(c.tenant_id,c.session_id)
 JOIN cv.auth_session b ON (b.tenant_id,b.session_id,b.instance_id)=(s.tenant_id,s.id,w.instance_id);
 IF result IS NULL THEN RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.auth_staff_record(u uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; result jsonb; BEGIN
 a:=cv.auth_current(); PERFORM cv.require_authority((a->>'tenant_id')::uuid,true);
 SELECT jsonb_build_object('user_id',s.id,'login_name',s.login_name,'role',m.role,
 'active',s.active AND m.active,'revision',m.revision) INTO result
 FROM cv.staff_user s JOIN cv.membership m ON (m.tenant_id,m.user_id)=(s.tenant_id,s.id)
 WHERE s.tenant_id=(a->>'tenant_id')::uuid AND s.id=u;
 IF result IS NULL THEN RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.auth_staff_write(op text,key uuid,payload cv.digest,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; w cv.auth_installation; prior cv.auth_command; result jsonb; u uuid;
 member cv.membership; credential text; BEGIN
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
 IF op='staff-create' THEN
  IF (SELECT count(*) FROM cv.staff_user WHERE tenant_id=w.tenant_id)>=(w.policy->>'staff_limit')::integer
  THEN RAISE EXCEPTION 'STAFF_LIMIT' USING ERRCODE='23514'; END IF;
  credential:=body->>'credential_hash';
  IF credential IS NULL OR credential NOT LIKE '$argon2id$v=19$%' OR body->>'login_name' IS NULL
  OR body->>'login_name' !~ '^[a-z0-9][a-z0-9._-]{0,63}$' THEN
   RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514'; END IF;
  u:=gen_random_uuid();
  INSERT INTO cv.staff_user(tenant_id,id,login_name,credential_hash,active)
  VALUES(w.tenant_id,u,body->>'login_name',credential,true);
  INSERT INTO cv.membership VALUES(w.tenant_id,u,body->>'role',true,1);
 ELSE
  u:=(body->>'user_id')::uuid;
  SELECT * INTO member FROM cv.membership WHERE (tenant_id,user_id)=(w.tenant_id,u) FOR UPDATE;
  IF NOT FOUND OR u=(a->>'user_id')::uuid THEN
   RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
  IF member.revision IS DISTINCT FROM (body->>'expected_revision')::integer THEN
   RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF body->>'active' IS NULL THEN RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514'; END IF;
  UPDATE cv.membership SET role=body->>'role',active=(body->>'active')::boolean,revision=revision+1
  WHERE (tenant_id,user_id)=(w.tenant_id,u);
  UPDATE cv.staff_user SET active=(body->>'active')::boolean WHERE (tenant_id,id)=(w.tenant_id,u);
  UPDATE cv.staff_session SET revoked_at=clock_timestamp()
  WHERE (tenant_id,user_id)=(w.tenant_id,u) AND revoked_at IS NULL;
 END IF;
 result:=cv.auth_staff_record(u);
 INSERT INTO cv.auth_command VALUES(w.instance_id,(a->>'user_id')::uuid,op,key,payload,result);
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
 VALUES(w.instance_id,(a->>'user_id')::uuid,op,u);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.auth_revoke(sid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; target cv.staff_session; BEGIN
 a:=cv.auth_current();
 SELECT * INTO target FROM cv.staff_session WHERE (tenant_id,id)=((a->>'tenant_id')::uuid,sid) FOR UPDATE;
 IF NOT FOUND OR (target.user_id<>(a->>'user_id')::uuid AND a->>'role'<>'admin') THEN
  RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 IF sid=(a->>'session_id')::uuid THEN
  RAISE EXCEPTION 'USE_LOGOUT' USING ERRCODE='23514'; END IF;
 IF target.revoked_at IS NULL THEN
  UPDATE cv.staff_session SET revoked_at=clock_timestamp() WHERE (tenant_id,id)=(target.tenant_id,sid);
  INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
  VALUES((a->>'instance_id')::uuid,(a->>'user_id')::uuid,'session-revoke',sid);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION cv.auth_logout() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; BEGIN
 a:=cv.auth_current();
 -- This is the final command: validate all outstanding authority before consuming this session.
 PERFORM cv.validate_transaction();
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id)
 VALUES((a->>'instance_id')::uuid,(a->>'user_id')::uuid,'logout',(a->>'session_id')::uuid);
 UPDATE cv.staff_session SET revoked_at=clock_timestamp()
 WHERE (tenant_id,id)=((a->>'tenant_id')::uuid,(a->>'session_id')::uuid);
 DELETE FROM cv.transaction_context WHERE backend_pid=pg_backend_pid() AND transaction_id=pg_current_xact_id();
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
  UPDATE cv.staff_session SET revoked_at=clock_timestamp() WHERE (tenant_id,id)=(w.tenant_id,oldest);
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
 'login_name',actor.login_name,'role',member.role,'expires_at',expiry);
END $$;

RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
ALTER TABLE cv.staff_session DROP COLUMN end_reason;
ALTER TABLE cv.staff_user DROP COLUMN display_name;
