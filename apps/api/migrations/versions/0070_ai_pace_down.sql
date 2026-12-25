-- Empty developer lifecycle only; env.py forbids downgrading a populated database.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

SET ROLE cv_guard;
DROP FUNCTION cv.screening_board_v4(uuid,cv.digest);
GRANT EXECUTE ON FUNCTION cv.screening_board_v3(uuid,cv.digest) TO cv_runtime;
RESET ROLE;
