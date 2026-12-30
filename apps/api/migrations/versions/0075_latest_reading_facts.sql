-- Only facts confirmed against an upload's latest ready reading remain usable for new
-- assessments, sharing the latest-reading rule with cv.assessment_reviewable_v1. Stored
-- assessments keep the citations they were saved with.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Parser definition of the latest ready reading for this upload revision, or NULL when unread.
CREATE FUNCTION cv.upload_latest_reading_v1(i cv.file_intent) RETURNS cv.digest
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT r.definition_digest FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.document_revision,r.state)=
 (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_document_id,i.revision,'ready')
 ORDER BY r.closed_at DESC,r.id DESC LIMIT 1
$$;

-- 0071's rule, requiring the review to belong to the upload's latest ready reading so re-reading
-- a CV after a parser upgrade retires confirmed facts from the earlier reading without touching
-- citations on already-saved assessments.
CREATE OR REPLACE FUNCTION cv.fact_review_usable_v1(r cv.fact_review) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT r.decision<>'rejected' AND NOT EXISTS (SELECT 1 FROM cv.fact_review n
  WHERE (n.tenant_id,n.scope_id,n.document_id,n.content_digest,n.definition_digest,n.item)=
  (r.tenant_id,r.scope_id,r.document_id,r.content_digest,r.definition_digest,r.item)
  AND n.revision>r.revision)
  AND cv.upload_openable_v1(r.tenant_id,r.scope_id,r.document_id)
  AND EXISTS (SELECT 1 FROM cv.file_intent i
   WHERE (i.tenant_id,i.scope_id,i.storage_document_id)=(r.tenant_id,r.scope_id,r.document_id)
   AND i.content_digest=r.content_digest
   AND cv.upload_latest_reading_v1(i)=r.definition_digest)
$$;

-- 0071's count, sharing upload_latest_reading_v1 with fact_review_usable_v1.
CREATE OR REPLACE FUNCTION cv.assessment_reviewable_v1(t uuid,scope uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT count(*)::integer FROM cv.staff_pdf_extraction e
 CROSS JOIN LATERAL jsonb_array_elements(e.result->'assertions') a
 WHERE (e.tenant_id,e.scope_id)=(t,scope) AND a->>'kind' NOT IN ('contact','private')
 AND EXISTS (SELECT 1 FROM cv.file_intent i
  WHERE (i.tenant_id,i.scope_id,i.storage_instance_id,i.content_digest)=
  (e.tenant_id,e.scope_id,e.instance_id,e.content_digest)
  AND cv.upload_openable_v1(i.tenant_id,i.scope_id,i.storage_document_id)
  AND e.definition_digest=cv.upload_latest_reading_v1(i))
$$;

-- The PC clock can be corrected backwards between two readings (see 0065's cv.ai_job_times_v1).
-- A reading always closes after the document's earlier ones, so the latest one is found by time.
CREATE FUNCTION cv.staff_pdf_parse_times_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 NEW.closed_at:=greatest(NEW.closed_at,(SELECT max(r.closed_at)+interval '1 microsecond'
  FROM cv.staff_pdf_parse_attempt r
  WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id)=
  (NEW.tenant_id,NEW.scope_id,NEW.instance_id,NEW.document_id)));
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION cv.upload_latest_reading_v1(cv.file_intent),cv.staff_pdf_parse_times_v1()
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
RESET ROLE;
CREATE TRIGGER staff_pdf_parse_times BEFORE UPDATE ON cv.staff_pdf_parse_attempt
 FOR EACH ROW WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL)
 EXECUTE FUNCTION cv.staff_pdf_parse_times_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
