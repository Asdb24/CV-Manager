-- Empty developer lifecycle only; business-populated downgrade remains forbidden.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.company_change) OR EXISTS(SELECT 1 FROM cv.company) THEN
  RAISE EXCEPTION 'POPULATED_DOWNGRADE_FORBIDDEN'; END IF;
END $$;
DROP TRIGGER company_active_parent ON cv.position;
DROP FUNCTION cv.position_company_active();
DROP FUNCTION cv.company_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb);
DROP FUNCTION cv.company_record_json(cv.company);
DROP FUNCTION cv.company_authorize(uuid);
DROP TABLE cv.company_change;
DROP INDEX cv.company_active_comparison_name;
ALTER TABLE cv.company DROP CONSTRAINT company_recruiter_owner_fk,
 DROP COLUMN name_comparison, DROP COLUMN location_comparison,
 DROP COLUMN office_location, DROP COLUMN contact_email, DROP COLUMN contact_phone,
 DROP COLUMN recruiter_owner_id;
DROP FUNCTION cv.company_comparison_v1(text);
