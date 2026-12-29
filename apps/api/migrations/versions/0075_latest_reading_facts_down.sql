-- Empty developer lifecycle only; env.py forbids downgrading a populated database.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

DROP TRIGGER staff_pdf_parse_times ON cv.staff_pdf_parse_attempt;
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE OR REPLACE FUNCTION cv.fact_review_usable_v1(r cv.fact_review) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT r.decision<>'rejected' AND NOT EXISTS (SELECT 1 FROM cv.fact_review n
  WHERE (n.tenant_id,n.scope_id,n.document_id,n.content_digest,n.definition_digest,n.item)=
  (r.tenant_id,r.scope_id,r.document_id,r.content_digest,r.definition_digest,r.item)
  AND n.revision>r.revision)
  AND cv.upload_openable_v1(r.tenant_id,r.scope_id,r.document_id)
  AND EXISTS (SELECT 1 FROM cv.file_intent i JOIN cv.staff_pdf_parse_attempt p
   ON (p.tenant_id,p.scope_id,p.instance_id,p.document_id,p.document_revision)=
   (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_document_id,i.revision)
   WHERE (i.tenant_id,i.scope_id,i.storage_document_id)=(r.tenant_id,r.scope_id,r.document_id)
   AND (p.definition_digest,p.state)=(r.definition_digest,'ready'))
$$;

CREATE OR REPLACE FUNCTION cv.assessment_reviewable_v1(t uuid,scope uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT count(*)::integer FROM cv.staff_pdf_extraction e
 CROSS JOIN LATERAL jsonb_array_elements(e.result->'assertions') a
 WHERE (e.tenant_id,e.scope_id)=(t,scope) AND a->>'kind' NOT IN ('contact','private')
 AND EXISTS (SELECT 1 FROM cv.file_intent i
  WHERE (i.tenant_id,i.scope_id,i.storage_instance_id,i.content_digest)=
  (e.tenant_id,e.scope_id,e.instance_id,e.content_digest)
  AND cv.upload_openable_v1(i.tenant_id,i.scope_id,i.storage_document_id)
  AND e.definition_digest=(SELECT r.definition_digest FROM cv.staff_pdf_parse_attempt r
   WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.document_revision,r.state)=
   (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_document_id,i.revision,'ready')
   ORDER BY r.closed_at DESC LIMIT 1))
$$;

DROP FUNCTION cv.upload_latest_reading_v1(cv.file_intent),cv.staff_pdf_parse_times_v1();
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
