-- Applied 0022 bytes remain frozen. Preserve the existing composite-FK contract.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
CREATE OR REPLACE FUNCTION cv.position_company_active() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE archived timestamptz; BEGIN
 IF NEW.removed_at IS NULL THEN
  SELECT removed_at INTO archived FROM cv.company
   WHERE (tenant_id,id)=(NEW.tenant_id,NEW.company_id) FOR SHARE;
  IF FOUND AND archived IS NOT NULL THEN
   RAISE EXCEPTION 'COMPANY_ARCHIVED' USING ERRCODE='P0710'; END IF;
  -- An unknown/foreign composite parent is denied by the unchanged foreign key.
 END IF;
 RETURN NEW;
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
