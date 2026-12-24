-- Permanent deletion of a company that has never had any position (active or archived).
-- Company change history cascades with the company; direct DELETE and any UPDATE stay refused.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.company_change_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF TG_OP='DELETE' AND NOT EXISTS(SELECT 1 FROM cv.company
  WHERE (tenant_id,id)=(OLD.tenant_id,OLD.company_id)) THEN
  RETURN OLD;
 END IF;
 RAISE EXCEPTION 'IMMUTABLE_HISTORY' USING ERRCODE='23514';
END $$;

CREATE FUNCTION cv.company_delete_v1(target uuid,expected integer,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; old cv.company; fingerprint cv.digest; prior uuid;
BEGIN
 a:=cv.staff_require_v2('staff.manage'); t:=(a->>'tenant_id')::uuid;
 IF target IS NULL OR expected IS NULL OR expected<1 OR key IS NULL THEN
  RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(target,expected));
 prior:=cv.phase12_command_begin_v1('company.delete',key,fingerprint);
 IF prior IS NOT NULL THEN RETURN jsonb_build_object('id',prior,'replayed',true); END IF;
 SELECT * INTO old FROM cv.company WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_NOT_FOUND' USING ERRCODE='P0708'; END IF;
 IF old.revision<>expected THEN RAISE EXCEPTION 'COMPANY_REVISION_CONFLICT' USING ERRCODE='P0703'; END IF;
 IF EXISTS(SELECT 1 FROM cv.position WHERE (tenant_id,company_id)=(t,target)) THEN
  RAISE EXCEPTION 'COMPANY_HAS_POSITIONS' USING ERRCODE='P0711';
 END IF;
 DELETE FROM cv.company WHERE (tenant_id,id)=(t,target);
 PERFORM cv.command_finish_v2('company.delete',key,fingerprint,NULL,target);
 RETURN jsonb_build_object('id',target,'replayed',false);
END $$;

REVOKE ALL ON FUNCTION cv.company_change_immutable_v1(),
 cv.company_delete_v1(uuid,integer,uuid) FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.company_delete_v1(uuid,integer,uuid) TO cv_runtime;
RESET ROLE;

DROP TRIGGER immutable ON cv.company_change;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.company_change
 FOR EACH ROW EXECUTE FUNCTION cv.company_change_immutable_v1();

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
  'FOREIGN KEY(tenant_id,company_id) REFERENCES cv.company(tenant_id,id) ON DELETE CASCADE',
  fk_name
 );
END $$;

REVOKE CREATE ON SCHEMA cv FROM cv_guard;
