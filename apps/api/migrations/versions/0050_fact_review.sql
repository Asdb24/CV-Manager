-- Phase 16: staff confirm, correct or reject each fact the PDF extraction found,
-- before anything (a person or AI) scores the CV. A review belongs to one exact
-- extraction (document, content digest, parser definition) and one assertion of
-- it, so a new upload or parser never inherits old decisions. Reviews are
-- append-only revisions; contact and private assertions are never listed or
-- reviewable because they must not reach scoring.
CREATE TABLE cv.fact_review (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, id uuid NOT NULL,
 document_id uuid NOT NULL, content_digest cv.digest NOT NULL, definition_digest cv.digest NOT NULL,
 item integer NOT NULL CHECK (item > 0),
 revision integer NOT NULL CHECK (revision > 0), previous_id uuid,
 decision text NOT NULL CHECK (decision IN ('confirmed','corrected','rejected')),
 value text CHECK (value IS NULL OR (char_length(value) BETWEEN 1 AND 2000
  AND value !~ '[\x01-\x08\x0b-\x1f\x7f]')),
 note text CHECK (note IS NULL OR (btrim(note)<>'' AND note !~ '[\x01-\x08\x0b-\x1f\x7f]')),
 actor_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,scope_id,id),
 UNIQUE (tenant_id,scope_id,document_id,content_digest,definition_digest,item,revision),
 CHECK ((decision='corrected') = (value IS NOT NULL)),
 CHECK ((revision = 1) = (previous_id IS NULL)),
 CHECK (revision = 1 OR note IS NOT NULL),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE INDEX fact_review_current
 ON cv.fact_review(tenant_id,scope_id,document_id,content_digest,definition_digest,item,revision DESC);

ALTER TABLE cv.fact_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.fact_review FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.fact_review TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.fact_review FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.fact_review TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.fact_review_record_v1(x cv.fact_review) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',x.id,'item',x.item,'revision',x.revision,
  'previous_id',x.previous_id,'decision',x.decision,'value',x.value,'note',x.note,
  'actor_id',x.actor_id,
  'actor_login_name',(SELECT s.login_name FROM cv.staff_user s
   WHERE (s.tenant_id,s.id)=(x.tenant_id,x.actor_id)),
  'created_at',x.created_at)
$$;

-- The current ready extraction of one document version, or NULL.
CREATE FUNCTION cv.fact_review_extraction_v1(w cv.auth_installation,s cv.privacy_scope,
 f cv.file_intent,target uuid,definition cv.digest)
RETURNS cv.staff_pdf_extraction LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,cv AS $$
 SELECT e.* FROM cv.staff_pdf_extraction e
 WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
 (w.tenant_id,s.id,w.instance_id,f.content_digest,definition)
 AND EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest,r.document_revision)=
 (w.tenant_id,s.id,w.instance_id,target,definition,f.revision) AND r.state='ready')
$$;

-- Every reviewable fact of the current ready extraction, with its review history.
CREATE FUNCTION cv.fact_review_list_v1(realm text,candidate uuid,expected integer,
 target uuid,definition cv.digest)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; f cv.file_intent;
 saved cv.staff_pdf_extraction; version_number integer;
BEGIN
 IF definition IS NULL THEN RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514'; END IF;
 w:=cv.storage_installation_v1(realm,'candidate.read');
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.staff_pdf_parse_source_v1(w,s,target);
 SELECT p.version_number INTO STRICT version_number FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(f.tenant_id,f.scope_id,f.id);
 saved:=cv.fact_review_extraction_v1(w,s,f,target,definition);
 IF saved.result IS NULL THEN RAISE EXCEPTION 'FACT_EXTRACTION_REQUIRED' USING ERRCODE='P1601'; END IF;
 RETURN jsonb_build_object('document_id',target,'version_number',version_number,
  'content_digest',f.content_digest,'definition_digest',definition,
  'facts',coalesce((SELECT jsonb_agg(jsonb_build_object('item',a.ordinality,'assertion',a.value,
    'history',coalesce((SELECT jsonb_agg(cv.fact_review_record_v1(x) ORDER BY x.revision DESC)
     FROM cv.fact_review x WHERE (x.tenant_id,x.scope_id,x.document_id,x.content_digest,
      x.definition_digest,x.item)=(w.tenant_id,s.id,target,f.content_digest,definition,a.ordinality)),
     '[]'::jsonb)) ORDER BY a.ordinality)
   FROM jsonb_array_elements(saved.result->'assertions') WITH ORDINALITY a
   WHERE a.value->>'kind' NOT IN ('contact','private')),'[]'::jsonb));
END $$;

CREATE FUNCTION cv.fact_review_write_v1(realm text,candidate uuid,expected integer,target uuid,
 definition cv.digest,item integer,expected_revision integer,key uuid,body jsonb,note_cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; f cv.file_intent; actor jsonb;
 saved cv.staff_pdf_extraction; fact jsonb; prior uuid; fingerprint cv.digest; x cv.fact_review;
 current_revision integer; current_id uuid; decision text; corrected text; note text;
BEGIN
 decision:=body->>'decision'; corrected:=body->>'value'; note:=body->>'note';
 IF definition IS NULL OR item IS NULL OR item<1 OR expected_revision IS NULL
 OR expected_revision<0 OR key IS NULL OR note_cap IS NULL OR note_cap NOT BETWEEN 1 AND 10000
 OR coalesce(jsonb_typeof(body),'')<>'object'
 OR coalesce(decision,'') NOT IN ('confirmed','corrected','rejected')
 OR (decision='corrected') <> (corrected IS NOT NULL)
 OR (corrected IS NOT NULL AND (char_length(corrected) NOT BETWEEN 1 AND 2000
     OR corrected ~ '[\x01-\x08\x0b-\x1f\x7f]' OR btrim(corrected)=''))
 OR (note IS NOT NULL AND (char_length(note)>note_cap OR note ~ '[\x01-\x08\x0b-\x1f\x7f]'
     OR btrim(note)='')) THEN
  RAISE EXCEPTION 'FACT_INPUT_INVALID' USING ERRCODE='P1602';
 END IF;
 w:=cv.storage_installation_v1(realm,'candidate.write');
 actor:=cv.auth_current();
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.staff_pdf_parse_source_v1(w,s,target);
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(s.id,target,f.content_digest,definition,
  item,expected_revision,body)::text,'UTF8')),'hex');
 prior:=cv.phase12_command_begin_v1('evaluation.fact',key,fingerprint);
 PERFORM cv.lock_scope_v2(s.id);
 IF prior IS NOT NULL THEN
  SELECT * INTO x FROM cv.fact_review r WHERE (r.tenant_id,r.scope_id,r.id)=(w.tenant_id,s.id,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('review',cv.fact_review_record_v1(x),'replayed',true);
 END IF;
 saved:=cv.fact_review_extraction_v1(w,s,f,target,definition);
 IF saved.result IS NULL THEN RAISE EXCEPTION 'FACT_EXTRACTION_REQUIRED' USING ERRCODE='P1601'; END IF;
 fact:=saved.result->'assertions'->(item-1);
 IF fact IS NULL OR fact->>'kind' IN ('contact','private') THEN
  RAISE EXCEPTION 'FACT_NOT_FOUND' USING ERRCODE='P1603';
 END IF;
 SELECT r.revision,r.id INTO current_revision,current_id FROM cv.fact_review r
 WHERE (r.tenant_id,r.scope_id,r.document_id,r.content_digest,r.definition_digest,r.item)=
 (w.tenant_id,s.id,target,f.content_digest,definition,fact_review_write_v1.item)
 ORDER BY r.revision DESC LIMIT 1;
 IF coalesce(current_revision,0)<>expected_revision THEN
  RAISE EXCEPTION 'FACT_REVISION_CONFLICT' USING ERRCODE='P1604';
 END IF;
 IF expected_revision>0 AND note IS NULL THEN
  RAISE EXCEPTION 'FACT_NOTE_REQUIRED' USING ERRCODE='P1605';
 END IF;
 INSERT INTO cv.fact_review(tenant_id,scope_id,id,document_id,content_digest,definition_digest,item,
  revision,previous_id,decision,value,note,actor_id)
 VALUES(w.tenant_id,s.id,gen_random_uuid(),target,f.content_digest,definition,item,
  expected_revision+1,current_id,decision,corrected,note,(actor->>'user_id')::uuid)
 RETURNING * INTO x;
 PERFORM cv.command_finish_v2('evaluation.fact',key,fingerprint,s.id,x.id);
 RETURN jsonb_build_object('review',cv.fact_review_record_v1(x),'replayed',false);
END $$;

REVOKE ALL ON FUNCTION cv.fact_review_record_v1(cv.fact_review),
 cv.fact_review_extraction_v1(cv.auth_installation,cv.privacy_scope,cv.file_intent,uuid,cv.digest),
 cv.fact_review_list_v1(text,uuid,integer,uuid,cv.digest),
 cv.fact_review_write_v1(text,uuid,integer,uuid,cv.digest,integer,integer,uuid,jsonb,integer)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.fact_review_list_v1(text,uuid,integer,uuid,cv.digest),
 cv.fact_review_write_v1(text,uuid,integer,uuid,cv.digest,integer,integer,uuid,jsonb,integer)
 TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
