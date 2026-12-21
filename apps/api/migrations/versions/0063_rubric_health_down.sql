-- Back to 0062: drop the read-only rubric health function.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
DROP FUNCTION cv.rubric_health_v1(uuid);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
