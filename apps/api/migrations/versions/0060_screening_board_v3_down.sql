GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
GRANT EXECUTE ON FUNCTION cv.screening_board_v2(uuid,cv.digest),
 cv.integrity_board_v1(uuid,cv.digest) TO cv_runtime;
DROP FUNCTION cv.screening_item_state_v1(uuid,uuid);
DROP FUNCTION cv.screening_board_v3(uuid,cv.digest);
DROP FUNCTION cv.screening_board_rows_v1(uuid,cv.screening_run,cv.digest);
DROP FUNCTION cv.screening_document_v2(uuid,uuid,cv.digest,cv.file_intent);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
DROP INDEX cv.ai_assessment_job_finished;
DROP INDEX cv.ai_assessment_proposal_rubric;
