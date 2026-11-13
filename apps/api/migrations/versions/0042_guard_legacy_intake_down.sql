-- Restore the 0041 grant only for the disposable empty migration lifecycle.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;
SET ROLE cv_guard;
LOCK TABLE cv.agency IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.agency) THEN
  RAISE EXCEPTION 'POPULATED_DOWNGRADE_FORBIDDEN' USING ERRCODE='23514';
 END IF;
END $$;
GRANT EXECUTE ON FUNCTION cv.review_intake(uuid,uuid,integer,text,uuid,text,uuid) TO cv_runtime;
RESET ROLE;
