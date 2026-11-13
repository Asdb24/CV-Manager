-- Empty disposable developer databases may exercise the migration lifecycle.
-- Any authored definition prevents narrowing its parser or approval contract.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.rubric_definition) THEN
  RAISE EXCEPTION 'POPULATED_DOWNGRADE_FORBIDDEN';
 END IF;
END $$;
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
CREATE OR REPLACE FUNCTION cv.rubric_decimal_v1(value jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jsonb_typeof(value) IS DISTINCT FROM 'string'
 OR (value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$' THEN
  RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001';
 END IF;
 RETURN (value#>>'{}')::numeric;
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
