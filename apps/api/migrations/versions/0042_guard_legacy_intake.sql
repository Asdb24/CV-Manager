-- Publication-time rubric binding and connected review belong to their later owners.
-- Retain the legacy function and recorded reviews, but close the current write path.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;
SET ROLE cv_guard;
REVOKE EXECUTE ON FUNCTION cv.review_intake(uuid,uuid,integer,text,uuid,text,uuid)
 FROM PUBLIC,cv_runtime;
DO $$ BEGIN
 IF pg_catalog.has_function_privilege('cv_runtime',
  'cv.review_intake(uuid,uuid,integer,text,uuid,text,uuid)','EXECUTE') THEN
  RAISE EXCEPTION 'LEGACY_INTAKE_EXECUTE_STILL_GRANTED' USING ERRCODE='42501';
 END IF;
END $$;
RESET ROLE;
