-- The migration runner permits downgrade only on an empty workspace.
DROP TRIGGER storage_intent_final ON cv.file_intent;
DROP TRIGGER storage_erasure_final ON cv.erasure_file;
DROP TRIGGER storage_maintenance_final ON cv.storage_cleanup;
DROP TRIGGER storage_root_final ON cv.storage_root_binding;
DROP TRIGGER storage_tag_erasure ON cv.erasure_file;
DROP TRIGGER storage_require_candidate_erasure ON cv.erasure_request;

SET ROLE cv_guard;
CREATE OR REPLACE FUNCTION cv.validate_transaction() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM cv.candidate_validate_final();
 PERFORM cv.validate_pre_candidate_transaction();
 IF session_user='cv_runtime' THEN
  PERFORM cv.policy_reads_validate_v2();
  PERFORM cv.staff_validate_final_v2();
 END IF;
 PERFORM cv.candidate_validate_final();
 IF session_user='cv_runtime' THEN
  PERFORM cv.policy_reads_validate_v2();
  PERFORM cv.staff_validate_final_v2();
 END IF;
END $$;

DROP FUNCTION
 cv.storage_maintenance_finish_v1(text,uuid),
 cv.storage_maintenance_v1(text,integer),
 cv.storage_cleanup_eligible_v1(cv.file_intent,cv.privacy_scope,timestamptz),
 cv.storage_claims_v1(),
 cv.storage_tag_erasure_v1(),
 cv.storage_require_candidate_erasure_v1(),
 cv.storage_remove_v1(text,uuid,integer,uuid,integer),
 cv.storage_restore_v1(text,uuid,integer,uuid,integer,bigint,cv.digest),
 cv.storage_invalidate_v1(text,uuid,integer,uuid,integer),
 cv.storage_lifecycle_v1(text,uuid,integer,uuid,integer,text,bigint,cv.digest),
 cv.storage_document_v1(text,uuid,integer,uuid,text),
 cv.storage_written_v1(text,uuid,integer,uuid,bigint,cv.digest),
 cv.storage_finalize_v1(text,uuid,integer,uuid,bigint,cv.digest,boolean),
 cv.storage_transition_v1(text,uuid,integer,uuid,bigint,cv.digest,text,boolean),
 cv.storage_intent_v1(text,uuid,integer,uuid),
 cv.storage_reserve_v1(text,uuid,integer,uuid,bigint,cv.digest,integer,boolean),
 cv.storage_copy_reserve_v1(text,uuid,integer,uuid,uuid,timestamptz),
 cv.storage_reserve_row_v1(cv.auth_installation,cv.privacy_scope,integer,uuid,bigint,cv.digest,timestamptz,boolean,uuid,integer,timestamptz),
 cv.storage_intent_lock_v1(cv.auth_installation,cv.privacy_scope,integer,uuid),
 cv.storage_intent_row_lock_v1(cv.file_intent),
 cv.storage_intent_lookup_v1(cv.auth_installation,uuid),
 cv.storage_intent_check_v1(cv.privacy_scope,cv.file_intent,integer),
 cv.storage_intent_binding_v1(cv.privacy_scope,cv.file_intent,integer),
 cv.storage_document_lock_v1(cv.auth_installation,cv.privacy_scope,uuid,text),
 cv.storage_audit_v1(cv.file_intent,text),
 cv.storage_record_v1(cv.file_intent,integer,boolean),
 cv.storage_scope_v1(cv.auth_installation,uuid,integer),
 cv.storage_validate_final_v1(),
 cv.storage_obligation_v1(cv.privacy_scope,integer,timestamptz,uuid,integer),
 cv.storage_copy_source_live_v1(uuid,uuid,uuid,integer),
 cv.storage_bind_root_v1(text,cv.digest),
 cv.storage_use_root_v1(text,cv.digest),
 cv.storage_root_context_v1(cv.auth_installation,cv.digest,boolean),
 cv.storage_root_require_v1(cv.auth_installation,boolean,cv.digest),
 cv.storage_installation_v1(text,text);
RESET ROLE;

DROP TABLE cv.storage_root_binding;
DROP TABLE cv.storage_cleanup;
ALTER TABLE cv.erasure_file
 DROP COLUMN storage_instance_id,
 DROP COLUMN storage_deleted_by;
ALTER TABLE cv.document_version
 DROP COLUMN integrity_verified_at,
 DROP COLUMN security_state,
 DROP COLUMN parser_state;
ALTER TABLE cv.file_intent
 DROP COLUMN storage_instance_id,
 DROP COLUMN storage_candidate_id,
 DROP COLUMN storage_epoch,
 DROP COLUMN storage_candidate_revision,
 DROP COLUMN storage_actor_id,
 DROP COLUMN storage_operation_key,
 DROP COLUMN storage_document_id,
 DROP COLUMN storage_copy_source_id,
 DROP COLUMN storage_copy_source_revision,
 DROP COLUMN storage_copy_requested_expires_at,
 DROP COLUMN storage_scan_required,
 DROP COLUMN storage_integrity_verified_at,
 DROP COLUMN storage_removed_at,
 DROP COLUMN storage_invalidated_at;
GRANT SELECT ON cv.file_intent,cv.document_version,cv.erasure_file TO cv_runtime;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
