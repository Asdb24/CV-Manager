-- Upload metadata follows the scoped storage intent through privacy erasure.
CREATE TABLE cv.staff_pdf_upload (
 tenant_id uuid NOT NULL,
 scope_id uuid NOT NULL,
 intent_id uuid NOT NULL,
 file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
 duplicate_allowed boolean NOT NULL,
 page_count integer CHECK (page_count>0),
 version_number integer CHECK (version_number>0),
 CHECK ((page_count IS NULL) = (version_number IS NULL)),
 PRIMARY KEY (tenant_id,scope_id,intent_id),
 FOREIGN KEY (tenant_id,scope_id,intent_id) REFERENCES cv.file_intent (tenant_id,scope_id,id) ON DELETE CASCADE
);
ALTER TABLE cv.staff_pdf_upload ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.staff_pdf_upload FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.staff_pdf_upload TO cv_guard USING (true) WITH CHECK (true);
GRANT SELECT,INSERT,UPDATE ON cv.staff_pdf_upload TO cv_guard;
CREATE UNIQUE INDEX staff_pdf_scope_version
 ON cv.staff_pdf_upload (tenant_id,scope_id,version_number) WHERE version_number IS NOT NULL;
CREATE INDEX file_intent_staff_pdf_lookup ON cv.file_intent
 (tenant_id,scope_id,storage_instance_id,storage_epoch,content_digest,storage_integrity_verified_at)
 WHERE state='finalized' AND storage_document_id IS NOT NULL;
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.staff_pdf_require_admission_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(NEW.tenant_id,NEW.scope_id,NEW.id)
 AND p.page_count IS NULL) THEN
  RAISE EXCEPTION 'PDF_ADMISSION_REQUIRED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION cv.staff_pdf_reserve_v1(realm text,candidate uuid,expected integer,operation uuid,
 bytes bigint,checksum cv.digest,ttl integer,scan boolean,name text,allow_duplicate boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; result jsonb; saved cv.staff_pdf_upload;
BEGIN
 w:=cv.storage_installation_v1(realm,'candidate.write');
 PERFORM cv.storage_root_require_v1(w);
 s:=cv.storage_scope_v1(w,candidate,expected);
 IF name IS NULL OR char_length(name) NOT BETWEEN 1 AND 255 OR btrim(name)<>name
 OR name ~ '[[:cntrl:]/\\]' OR allow_duplicate IS NULL THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 result:=cv.storage_reserve_v1(realm,candidate,expected,operation,bytes,checksum,ttl,scan);
 IF result->>'state'<>'finalized' THEN
  INSERT INTO cv.staff_pdf_upload(tenant_id,scope_id,intent_id,file_name,duplicate_allowed)
  VALUES(w.tenant_id,s.id,(result->>'intent_id')::uuid,name,allow_duplicate)
  ON CONFLICT DO NOTHING;
 END IF;
 SELECT * INTO saved FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(w.tenant_id,s.id,(result->>'intent_id')::uuid);
 IF NOT FOUND OR (saved.file_name,saved.duplicate_allowed) IS DISTINCT FROM (name,allow_duplicate) THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION cv.staff_pdf_registered_v1(realm text,candidate uuid,expected integer,operation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; f cv.file_intent;
BEGIN
 w:=cv.storage_installation_v1(realm,'candidate.write');
 PERFORM cv.storage_root_require_v1(w);
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.storage_intent_lock_v1(w,s,expected,operation);
 IF NOT EXISTS (SELECT 1 FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(w.tenant_id,s.id,f.id)) THEN
  RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308';
 END IF;
 RETURN true;
END $$;

CREATE FUNCTION cv.staff_pdf_admit_v1(realm text,candidate uuid,expected integer,operation uuid,
 pages integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; f cv.file_intent; saved cv.staff_pdf_upload;
        next_version integer;
BEGIN
 w:=cv.storage_installation_v1(realm,'candidate.write');
 PERFORM cv.storage_root_require_v1(w);
 s:=cv.storage_scope_v1(w,candidate,expected);
 -- The phase 13 application binder serializes installation authority. Also
 -- serialize assignments per scope for the runtime-granted legacy binder.
 PERFORM pg_advisory_xact_lock(hashtextextended('staff-pdf:'||s.id::text,0));
 f:=cv.storage_intent_lock_v1(w,s,expected,operation);
 SELECT * INTO saved FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(w.tenant_id,s.id,f.id) FOR UPDATE;
 IF NOT FOUND OR f.storage_document_id IS NULL OR f.state NOT IN ('written','finalized')
 OR pages IS NULL OR pages<1 THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
 IF f.state='finalized' THEN
  IF saved.page_count IS DISTINCT FROM pages THEN
   RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
  END IF;
  RETURN;
 END IF;
 IF NOT saved.duplicate_allowed AND EXISTS (
  SELECT 1 FROM cv.file_intent i JOIN cv.staff_pdf_upload p
  ON (p.tenant_id,p.scope_id,p.intent_id)=(i.tenant_id,i.scope_id,i.id)
  WHERE (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_epoch,i.content_digest)=
   (w.tenant_id,s.id,w.instance_id,s.privacy_epoch,f.content_digest)
  AND i.state='finalized' AND i.storage_document_id IS NOT NULL
  AND i.storage_invalidated_at IS NULL
  AND p.page_count IS NOT NULL
 ) THEN RAISE EXCEPTION 'PDF_DUPLICATE_REVIEW' USING ERRCODE='P1401'; END IF;
 SELECT coalesce(max(p.version_number),0)+1 INTO next_version
 FROM cv.staff_pdf_upload p WHERE (p.tenant_id,p.scope_id)=(w.tenant_id,s.id);
 UPDATE cv.staff_pdf_upload p SET page_count=pages,version_number=next_version
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(w.tenant_id,s.id,f.id);
END $$;

CREATE FUNCTION cv.staff_pdf_list_v1(realm text,candidate uuid,expected integer,after_version integer,
 target uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; cap integer; result jsonb;
BEGIN
 w:=cv.storage_installation_v1(realm,'candidate.read');
 PERFORM cv.storage_root_require_v1(w);
 s:=cv.storage_scope_v1(w,candidate,expected);
 IF after_version IS NOT NULL AND after_version<1 THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 cap:=(w.policy->>'page_size')::integer;
 WITH page AS (
  SELECT p.version_number,cv.storage_record_v1(i,expected,true)
   - ARRAY['object_key','scope_id','privacy_epoch','intent_id','candidate_id','candidate_revision',
    'expires_at','copy_source_id','cleanup_at']
   || jsonb_build_object('file_name',p.file_name,'page_count',p.page_count,'version_number',p.version_number) AS item
  FROM cv.staff_pdf_upload p JOIN cv.file_intent i
  ON (p.tenant_id,p.scope_id,p.intent_id)=(i.tenant_id,i.scope_id,i.id)
  WHERE (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_epoch)=(w.tenant_id,s.id,w.instance_id,s.privacy_epoch)
  AND i.state='finalized' AND p.page_count IS NOT NULL
  AND (target IS NULL OR i.storage_document_id=target)
  AND (after_version IS NULL OR p.version_number<after_version)
  ORDER BY p.version_number DESC LIMIT cap+1
 ), visible AS (SELECT * FROM page ORDER BY version_number DESC LIMIT cap)
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(item ORDER BY version_number DESC),'[]'::jsonb),
  'next_after',CASE WHEN (SELECT count(*) FROM page)>cap THEN min(version_number) END)
 INTO result FROM visible;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION cv.staff_pdf_require_admission_v1(),cv.staff_pdf_reserve_v1(text,uuid,integer,uuid,bigint,cv.digest,integer,boolean,text,boolean),
 cv.staff_pdf_registered_v1(text,uuid,integer,uuid),
 cv.staff_pdf_admit_v1(text,uuid,integer,uuid,integer),cv.staff_pdf_list_v1(text,uuid,integer,integer,uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.staff_pdf_reserve_v1(text,uuid,integer,uuid,bigint,cv.digest,integer,boolean,text,boolean),
 cv.staff_pdf_registered_v1(text,uuid,integer,uuid),
 cv.staff_pdf_admit_v1(text,uuid,integer,uuid,integer),cv.staff_pdf_list_v1(text,uuid,integer,integer,uuid)
 TO cv_runtime;
RESET ROLE;
CREATE TRIGGER staff_pdf_require_admission BEFORE UPDATE OF state ON cv.file_intent
 FOR EACH ROW WHEN (NEW.state='finalized' AND OLD.state IS DISTINCT FROM NEW.state)
 EXECUTE FUNCTION cv.staff_pdf_require_admission_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
