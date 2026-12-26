-- Empty developer lifecycle only; env.py forbids downgrading a populated database.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

DROP FUNCTION cv.screening_item_add_v2(uuid,uuid,uuid),
 cv.screening_run_rescore_v2(uuid,text,uuid);
GRANT EXECUTE ON FUNCTION
 cv.screening_item_add_v1(uuid,uuid,uuid,integer),
 cv.screening_run_rescore_v1(uuid,text,uuid,integer)
 TO cv_runtime;

RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
