GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DROP FUNCTION cv.erasure_status_v1(uuid[]);
DROP FUNCTION cv.candidate_erase_v1(uuid);
DROP FUNCTION cv.erasure_due_v1(integer);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
