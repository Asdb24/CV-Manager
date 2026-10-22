-- Global migration entrypoint refuses downgrade of populated databases.
DROP FUNCTION cv.position_write_v1(text,uuid,uuid,integer,uuid,uuid,jsonb,jsonb);
DROP FUNCTION cv.position_record_json(cv.position);
DROP FUNCTION cv.jd_record_json(cv.jd_version);
DROP TABLE cv.position_change;
DROP INDEX cv.position_active_company_page;
ALTER TABLE cv.position DROP CONSTRAINT position_current_jd_fk,
 DROP COLUMN current_jd_id, DROP COLUMN title_comparison;
ALTER TABLE cv.jd_version DROP CONSTRAINT jd_authored_shape,
 DROP CONSTRAINT jd_previous_fk, DROP CONSTRAINT jd_approver_fk,
 DROP COLUMN source, DROP COLUMN status, DROP COLUMN approved_by,
 DROP COLUMN reference_date, DROP COLUMN previous_jd_id, DROP COLUMN definition_digest;
