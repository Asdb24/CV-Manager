-- Search and list indexes. Adds no function, policy or data change.
-- Staff search uses LIKE '%term%' on the stored comparison keys; a B-tree
-- cannot serve a leading wildcard, so every search scanned the whole tenant.
CREATE SCHEMA cv_ext;
REVOKE ALL ON SCHEMA cv_ext FROM PUBLIC;
CREATE EXTENSION pg_trgm SCHEMA cv_ext;

CREATE INDEX company_name_trgm ON cv.company
 USING gin (name_comparison cv_ext.gin_trgm_ops);
CREATE INDEX company_location_trgm ON cv.company
 USING gin (location_comparison cv_ext.gin_trgm_ops);
CREATE INDEX position_title_trgm ON cv.position
 USING gin (title_comparison cv_ext.gin_trgm_ops);
CREATE INDEX candidate_name_trgm ON cv.candidate_normalization
 USING gin (name_key cv_ext.gin_trgm_ops);
CREATE INDEX candidate_email_trgm ON cv.candidate_normalization
 USING gin (email_key cv_ext.gin_trgm_ops) WHERE email_key IS NOT NULL;
CREATE INDEX candidate_phone_trgm ON cv.candidate_normalization
 USING gin (phone_key cv_ext.gin_trgm_ops) WHERE phone_key IS NOT NULL;

-- Applications listed by stage across positions had no leading-stage index.
CREATE INDEX application_stage_page ON cv.application(tenant_id,stage,id)
 WHERE removed_at IS NULL;
