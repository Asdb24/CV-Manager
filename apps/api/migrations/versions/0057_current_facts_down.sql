GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
GRANT EXECUTE ON FUNCTION cv.assessment_evidence_state_v1(uuid) TO cv_runtime;
DROP FUNCTION cv.assessment_evidence_state_v2(uuid,cv.digest);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
