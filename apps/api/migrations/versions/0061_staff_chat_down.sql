-- 0059's privacy fence as it was. The fence rows of an administrator's delete go first:
-- the messages and announcements they fenced are dropped below, and 0059 knows no such kind.
GRANT CREATE ON SCHEMA cv TO cv_guard;
GRANT DELETE ON cv.privacy_fence TO cv_guard;
SET ROLE cv_guard;
DELETE FROM cv.privacy_fence WHERE kind IN ('message_deletion','announcement_deletion');
CREATE OR REPLACE FUNCTION cv.privacy_fence_replay_v1(k text,t uuid,subject uuid,instant timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor uuid; request uuid; keys jsonb:='[]'::jsonb; s cv.privacy_scope;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND rolsuper) THEN
  RAISE EXCEPTION 'ERASURE_REPLAY_DENIED' USING ERRCODE='42501'; END IF;
 IF k IS NULL OR k NOT IN ('erasure','withdrawal','policy_revocation')
  OR t IS NULL OR subject IS NULL OR instant IS NULL OR NOT isfinite(instant) THEN
  RAISE EXCEPTION 'ERASURE_REPLAY_INVALID' USING ERRCODE='22023'; END IF;
 -- The fence row first, even when the subject is absent here: this database must keep the
 -- record after the journal file is lost.
 INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at) VALUES(k,t,subject,instant)
  ON CONFLICT DO NOTHING;
 IF k='policy_revocation' THEN
  IF EXISTS(SELECT 1 FROM cv.policy_version WHERE (tenant_id,id)=(t,subject))
  AND NOT EXISTS(SELECT 1 FROM cv.policy_revocation WHERE (tenant_id,policy_id)=(t,subject)) THEN
   SELECT user_id INTO actor FROM cv.membership WHERE tenant_id=t AND role='admin'
    ORDER BY active DESC,user_id LIMIT 1;
   IF actor IS NULL THEN RAISE EXCEPTION 'ERASURE_REPLAY_NO_ADMIN' USING ERRCODE='P1963'; END IF;
   INSERT INTO cv.policy_revocation VALUES(t,subject,instant,actor,'restore-replay');
  END IF;
  RETURN keys;
 END IF;
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(t,subject) FOR UPDATE;
 IF NOT FOUND THEN RETURN keys; END IF;
 IF k='withdrawal' THEN
  -- Setting revoked_at alone is accepted whatever the pinned policies (0040's
  -- scope_policy_check), and a set revoked_at never changes again.
  IF s.revoked_at IS NULL THEN
   UPDATE cv.privacy_scope SET revoked_at=instant WHERE (tenant_id,id)=(t,subject);
  END IF;
  RETURN keys;
 END IF;
 SELECT user_id INTO actor FROM cv.membership WHERE tenant_id=t AND role='admin'
  ORDER BY active DESC,user_id LIMIT 1;
 IF actor IS NULL THEN RAISE EXCEPTION 'ERASURE_REPLAY_NO_ADMIN' USING ERRCODE='P1963'; END IF;
 -- As candidate_erase_v1 (0058) for one scope, with the original time.
 request:=gen_random_uuid();
 INSERT INTO cv.erasure_request(tenant_id,id,scope_id,actor_id,status,requested_at,replayed_at)
 VALUES(t,request,subject,actor,'requested',instant,clock_timestamp());
 INSERT INTO cv.erasure_file SELECT t,request,object_key,NULL FROM cv.file_intent
  WHERE (tenant_id,scope_id)=(t,subject);
 SELECT coalesce(jsonb_agg(replace(f.object_key::text,'-','') ORDER BY f.object_key),'[]'::jsonb)
  INTO keys FROM cv.erasure_file f WHERE (f.tenant_id,f.request_id)=(t,request);
 INSERT INTO cv.erasure_context VALUES(pg_backend_pid(),pg_current_xact_id(),t,subject)
 ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id,
  tenant_id=excluded.tenant_id,scope_id=excluded.scope_id;
 DELETE FROM cv.privacy_scope WHERE (tenant_id,id)=(t,subject);
 UPDATE cv.erasure_request SET status=CASE WHEN jsonb_array_length(keys)>0
  THEN 'files_pending' ELSE 'database_purged' END WHERE (tenant_id,id)=(t,request);
 DELETE FROM cv.erasure_context WHERE backend_pid=pg_backend_pid();
 RETURN keys;
END $$;
DROP FUNCTION cv.announcement_receipts_v1(uuid);
DROP FUNCTION cv.announcement_read_v1(uuid);
DROP FUNCTION cv.announcement_delete_v1(uuid,uuid);
DROP FUNCTION cv.announcement_archive_v1(uuid,uuid);
DROP FUNCTION cv.announcement_create_v1(text,text,uuid);
DROP FUNCTION cv.announcements_v1(boolean,integer,timestamptz,uuid);
DROP FUNCTION cv.announcement_record_v1(cv.center_announcement,uuid,boolean);
DROP FUNCTION cv.announcement_audience_v1(cv.center_announcement);
DROP FUNCTION cv.support_message_delete_v1(uuid,uuid);
DROP FUNCTION cv.support_unread_totals_v1();
DROP FUNCTION cv.support_thread_read_v1(uuid,bigint);
DROP FUNCTION cv.support_message_send_v1(uuid,text,uuid,uuid);
DROP FUNCTION cv.support_messages_v1(uuid,bigint,integer);
DROP FUNCTION cv.support_threads_v1();
DROP FUNCTION cv.support_message_record_v1(cv.support_message,uuid);
DROP FUNCTION cv.support_thread_record_v1(cv.support_thread,uuid);
DROP FUNCTION cv.support_unread_v1(cv.support_thread,uuid);
DROP FUNCTION cv.support_thread_v1(uuid,uuid,boolean,uuid,boolean);
DROP FUNCTION cv.support_actor_v1(text);
-- 0039's role permissions and 0040's command receipts, as they were.
CREATE OR REPLACE FUNCTION cv.staff_access() RETURNS jsonb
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
CREATE OR REPLACE FUNCTION cv.command_begin_v2(op text,key uuid,payload cv.digest) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;u uuid;r cv.command_result_v2;permission text;BEGIN
 permission:=CASE split_part(op,'.',1) WHEN 'company' THEN 'company.write'
  WHEN 'position' THEN 'position.write' WHEN 'rubric' THEN 'position.write' WHEN 'candidate' THEN 'candidate.write'
  WHEN 'intake' THEN 'candidate.write' WHEN 'application' THEN 'candidate.write' WHEN 'extraction' THEN 'candidate.write' WHEN 'evaluation' THEN 'candidate.write' END;
 a:=cv.staff_require_v2(permission);t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF key IS NULL OR payload IS NULL THEN RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||u::text||op||key::text,0));
 SELECT * INTO r FROM cv.command_result_v2 WHERE (tenant_id,actor_id,operation,operation_key)=(t,u,op,key);
 IF FOUND THEN
  IF r.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514';END IF;
  RETURN r.result_id;
 END IF;
 IF EXISTS(SELECT 1 FROM cv.command_result WHERE (tenant_id,actor_id,operation,operation_key)=(t,u,op,key))
 OR (split_part(op,'.',1)='candidate' AND EXISTS(SELECT 1 FROM cv.candidate_command WHERE
  (tenant_id,actor_id,operation_key)=(t,u,key))) THEN
  RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';END IF;
 RETURN NULL;
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
REVOKE DELETE ON cv.privacy_fence FROM cv_guard;
ALTER TABLE cv.privacy_fence DROP CONSTRAINT privacy_fence_kind_check,
 ADD CONSTRAINT privacy_fence_kind_check CHECK (kind IN ('erasure','withdrawal','policy_revocation'));
DROP TABLE cv.support_deleted_key;
DROP TABLE cv.center_announcement_read;
DROP TABLE cv.center_announcement;
DROP TABLE cv.support_thread_read;
DROP TABLE cv.support_message;
DROP TABLE cv.support_thread;
DROP FUNCTION cv.center_announcement_guard_v1();
DROP FUNCTION cv.support_thread_guard_v1();
