-- Only an empty disposable workspace may remove the configuration authority.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.candidate_limit_revision)
 OR EXISTS(SELECT 1 FROM cv.candidate_context) OR EXISTS(SELECT 1 FROM cv.candidate_command) THEN
  RAISE EXCEPTION 'FORWARD_ONLY_CANDIDATE_CONFIGURATION' USING ERRCODE='23514'; END IF;
END $$;
DROP FUNCTION cv.candidate_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb);
ALTER FUNCTION cv.candidate_write_0036(text,uuid,integer,uuid,uuid,jsonb,jsonb)
 RENAME TO candidate_write_v1;
GRANT EXECUTE ON FUNCTION cv.candidate_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb) TO cv_runtime;
DROP FUNCTION cv.candidate_installed_limits(),cv.candidate_configure_limits(uuid,integer,jsonb);
RESET ROLE;
DROP TABLE cv.candidate_limit_revision;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
