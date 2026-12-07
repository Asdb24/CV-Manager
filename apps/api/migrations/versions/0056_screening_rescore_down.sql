DROP TRIGGER ai_job_run_binding ON cv.ai_assessment_job;
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
GRANT EXECUTE ON FUNCTION cv.screening_run_list_v1(uuid,integer),cv.screening_board_v1(uuid,cv.digest),
 cv.ai_assessment_latest_v1(uuid),cv.report_summary_v1(uuid,uuid),
 cv.report_rows_v1(uuid,uuid,text,text,uuid,integer) TO cv_runtime;
DROP FUNCTION cv.report_rows_v2(uuid,uuid,text,text,uuid,integer);
DROP FUNCTION cv.report_summary_v2(uuid,uuid);
DROP FUNCTION cv.report_base_v2(uuid,uuid,uuid);
DROP FUNCTION cv.ai_assessment_latest_v2(uuid);
DROP FUNCTION cv.ai_job_replay_v2(uuid,uuid,uuid);
DROP FUNCTION cv.ai_job_create_v2(uuid,uuid,uuid,uuid,cv.digest);
DROP FUNCTION cv.screening_board_v2(uuid,cv.digest);
DROP FUNCTION cv.screening_run_rescore_v1(uuid,text,uuid,integer);
DROP FUNCTION cv.screening_rescore_result_v1(cv.screening_run,boolean,boolean);
DROP FUNCTION cv.screening_run_list_v2(uuid,integer);
DROP FUNCTION cv.screening_newer_rubric_v1(cv.screening_run);
DROP FUNCTION cv.screening_run_record_v2(cv.screening_run);
DROP FUNCTION cv.ai_job_run_binding_v1();
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
DROP INDEX cv.ai_assessment_job_rubric;
ALTER TABLE cv.ai_assessment_job DROP CONSTRAINT ai_assessment_job_screening_item_fkey,
 DROP COLUMN screening_run_id;
DROP INDEX cv.screening_run_rescore;
ALTER TABLE cv.screening_run DROP CONSTRAINT screening_run_source_check,
 DROP CONSTRAINT screening_run_source_fkey, DROP COLUMN source_run_id;
