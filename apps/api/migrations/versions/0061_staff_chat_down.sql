GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DROP FUNCTION cv.announcement_receipts_v1(uuid);
DROP FUNCTION cv.announcement_read_v1(uuid);
DROP FUNCTION cv.announcement_delete_v1(uuid,uuid);
DROP FUNCTION cv.announcement_archive_v1(uuid,uuid);
DROP FUNCTION cv.announcement_create_v1(text,text,uuid);
DROP FUNCTION cv.announcements_v1(boolean,integer);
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
DROP TABLE cv.support_deleted_key;
DROP TABLE cv.center_announcement_read;
DROP TABLE cv.center_announcement;
DROP TABLE cv.support_thread_read;
DROP TABLE cv.support_message;
DROP TABLE cv.support_thread;
DROP FUNCTION cv.center_announcement_guard_v1();
DROP FUNCTION cv.support_thread_guard_v1();
