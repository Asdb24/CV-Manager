-- Alembic's unchanged owner guard already refuses any populated downgrade.
DROP FUNCTION cv.rubric_approval_valid_v1(jsonb,jsonb);
ALTER FUNCTION cv.rubric_approval_base_v1(jsonb,jsonb) RENAME TO rubric_approval_valid_v1;
