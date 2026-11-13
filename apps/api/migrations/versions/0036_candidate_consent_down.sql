-- Empty disposable lifecycle only; populated history is forward-only.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.candidate_context) OR EXISTS(SELECT 1 FROM cv.candidate_change)
 OR EXISTS(SELECT 1 FROM cv.candidate_command) THEN
  RAISE EXCEPTION 'FORWARD_ONLY_CANDIDATE_HISTORY' USING ERRCODE='23514'; END IF;
END $$;
DROP POLICY staff ON cv.candidate;
CREATE POLICY staff ON cv.candidate TO cv_runtime USING(cv.tenant_allowed(tenant_id));
SET ROLE cv_guard;
DROP FUNCTION cv.validate_transaction();
ALTER FUNCTION cv.validate_pre_candidate_transaction() RENAME TO validate_transaction;
GRANT EXECUTE ON FUNCTION cv.validate_transaction() TO cv_runtime,cv_public;
DROP FUNCTION cv.candidate_get_v1(uuid,uuid),cv.candidate_page_v1(uuid,uuid,text,boolean,integer,jsonb),
 cv.candidate_history_v1(uuid,uuid,integer,integer),cv.candidate_duplicates_v1(uuid,uuid,integer),
 cv.candidate_metadata_v1(uuid,uuid,integer),cv.candidate_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb),
 cv.candidate_person_allowed(uuid,uuid),cv.candidate_context_guard(uuid,uuid,uuid,boolean),
 cv.candidate_read_record(cv.candidate_context),cv.candidate_record(cv.candidate_context),
 cv.candidate_policy_pins(cv.privacy_scope),cv.candidate_authorize(uuid),
 cv.candidate_read_cap(uuid,uuid,integer,text),
 cv.candidate_validate_final(),cv.candidate_obligation(uuid,uuid,boolean,boolean);
RESET ROLE;
DROP TABLE cv.candidate_command,cv.candidate_change,cv.candidate_normalization,cv.candidate_assertion,cv.candidate_context;
