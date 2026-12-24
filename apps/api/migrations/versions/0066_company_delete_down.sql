-- Empty developer lifecycle only; env.py forbids downgrading a populated database.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

DO $$
DECLARE fk_name text;
BEGIN
 SELECT conname INTO STRICT fk_name FROM pg_constraint
 WHERE conrelid='cv.company_change'::regclass
  AND confrelid='cv.company'::regclass
  AND contype='f';
 EXECUTE format('ALTER TABLE cv.company_change DROP CONSTRAINT %I',fk_name);
 EXECUTE format(
  'ALTER TABLE cv.company_change ADD CONSTRAINT %I '
  'FOREIGN KEY(tenant_id,company_id) REFERENCES cv.company(tenant_id,id)',
  fk_name
 );
END $$;

DROP TRIGGER immutable ON cv.company_change;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.company_change
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();

SET ROLE cv_guard;
DROP FUNCTION cv.company_delete_v1(uuid,integer,uuid),cv.company_change_immutable_v1();
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
