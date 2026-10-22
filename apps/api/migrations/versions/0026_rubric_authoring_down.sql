DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.job_source_version) OR EXISTS(SELECT 1 FROM cv.rubric_definition)
 OR EXISTS(SELECT 1 FROM cv.qualified_rubric_engine) THEN
  RAISE EXCEPTION 'POPULATED_RUBRIC_DOWNGRADE_REFUSED'; END IF;
END $$;
ALTER TABLE cv.position DROP CONSTRAINT position_rubric_definition_fk,
 DROP COLUMN current_rubric_definition_id;
DROP TRIGGER qualified_activation ON cv.rubric_engine_activation;
DROP FUNCTION cv.rubric_activation_guard_v1();
DROP FUNCTION cv.rubric_write_v1(text,uuid,uuid,integer,uuid,uuid,jsonb);
DROP FUNCTION cv.rubric_approval_valid_v1(jsonb,jsonb);
DROP FUNCTION cv.rubric_decimal_v1(jsonb);
DROP TABLE cv.rubric_change,cv.rubric_engine_activation,cv.qualified_rubric_engine,
 cv.rubric_source_reference,cv.rubric_definition,cv.recommendation_policy_version,cv.job_source_version;
