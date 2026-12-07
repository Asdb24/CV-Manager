GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DROP FUNCTION cv.fairness_check_list_v1(uuid,integer);
DROP FUNCTION cv.fairness_check_add_v1(uuid,uuid,jsonb);
DROP FUNCTION cv.fairness_source_v1(uuid,cv.digest);
DROP FUNCTION cv.fairness_check_record_v1(cv.fairness_check);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
DROP TABLE cv.fairness_check;
