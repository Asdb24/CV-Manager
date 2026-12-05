GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DROP FUNCTION cv.integrity_source_v1(uuid,cv.digest);
DROP FUNCTION cv.integrity_board_v1(uuid,cv.digest);
DROP FUNCTION cv.integrity_file_v1(uuid,cv.application,cv.digest);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
