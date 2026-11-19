-- auth_login_finish_v2 is auth_login_finish with one addition: at the session
-- limit, a caller who already proved the password may ask to close the
-- account's oldest live session instead of being refused. The closed session
-- is revoked like auth_revoke does and the replacement is audited. Without the
-- request the limit still refuses (NULL), exactly as before.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.auth_login_finish_v2(i uuid,u uuid,observed_hash text,token_hash cv.digest,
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

REVOKE ALL ON FUNCTION cv.auth_login_finish_v2(uuid,uuid,text,cv.digest,boolean)
 FROM PUBLIC,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.auth_login_finish_v2(uuid,uuid,text,cv.digest,boolean) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
