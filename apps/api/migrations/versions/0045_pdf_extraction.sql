CREATE TABLE cv.staff_pdf_extraction (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, instance_id uuid NOT NULL,
 content_digest cv.digest NOT NULL, definition_digest cv.digest NOT NULL,
 result_digest cv.digest NOT NULL, result jsonb NOT NULL CHECK (jsonb_typeof(result)='object'),
 PRIMARY KEY (tenant_id,scope_id,instance_id,content_digest,definition_digest),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE
);

CREATE TABLE cv.staff_pdf_parse_attempt (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, instance_id uuid NOT NULL,
 id uuid NOT NULL, document_id uuid NOT NULL, document_revision integer NOT NULL,
 actor_id uuid NOT NULL, session_id uuid NOT NULL, definition_digest cv.digest NOT NULL,
 deadline timestamptz NOT NULL, state text NOT NULL CHECK (state IN ('running','ready','failed')),
 error_code text, closed_at timestamptz,
 PRIMARY KEY (tenant_id,scope_id,id),
 CHECK (
  (state='running' AND error_code IS NULL AND closed_at IS NULL) OR
  (state='ready' AND error_code IS NULL AND closed_at IS NOT NULL) OR
  (state='failed' AND error_code IS NOT NULL AND closed_at IS NOT NULL)
 ),
 FOREIGN KEY(tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,scope_id,document_id)
  REFERENCES cv.document_version(tenant_id,scope_id,id) ON DELETE CASCADE
);
CREATE INDEX staff_pdf_parse_history
 ON cv.staff_pdf_parse_attempt(tenant_id,scope_id,instance_id,document_id,definition_digest,closed_at DESC);
CREATE INDEX staff_pdf_parse_running
 ON cv.staff_pdf_parse_attempt(tenant_id,instance_id,deadline) WHERE state='running';
CREATE UNIQUE INDEX staff_pdf_parse_single
 ON cv.staff_pdf_parse_attempt(tenant_id,scope_id,instance_id,document_id,definition_digest)
 WHERE state='running';

CREATE TABLE cv.staff_pdf_extraction_signer (
 instance_id uuid PRIMARY KEY REFERENCES cv.auth_installation(instance_id),
 root_identity cv.digest NOT NULL,
 secret bytea NOT NULL CHECK (octet_length(secret)=32)
);
ALTER TABLE cv.staff_pdf_extraction_signer ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.staff_pdf_extraction_signer FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.staff_pdf_extraction_signer TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.staff_pdf_extraction_signer FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.staff_pdf_extraction_signer TO cv_guard;

ALTER TABLE cv.staff_pdf_extraction ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.staff_pdf_extraction FORCE ROW LEVEL SECURITY;
ALTER TABLE cv.staff_pdf_parse_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.staff_pdf_parse_attempt FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.staff_pdf_extraction TO cv_guard USING (true) WITH CHECK (true);
CREATE POLICY guard ON cv.staff_pdf_parse_attempt TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.staff_pdf_extraction,cv.staff_pdf_parse_attempt FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.staff_pdf_extraction TO cv_guard;
GRANT SELECT,INSERT,UPDATE ON cv.staff_pdf_parse_attempt TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.staff_pdf_enroll_signer_v1(realm text,root_material bytea)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; root_identity cv.digest; signer cv.staff_pdf_extraction_signer;
BEGIN
 w:=cv.storage_installation_v1(realm,'candidate.write');
 IF root_material IS NULL OR octet_length(root_material) NOT BETWEEN 87 AND 262144 THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 root_identity:=encode(sha256(root_material),'hex');
 PERFORM cv.storage_root_require_v1(w,false,root_identity);
 INSERT INTO cv.staff_pdf_extraction_signer VALUES(w.instance_id,root_identity,
  sha256(convert_to('cv-pdf-extraction-key-v1','UTF8')||root_material))
 ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT signer FROM cv.staff_pdf_extraction_signer s WHERE s.instance_id=w.instance_id;
 IF signer.root_identity IS DISTINCT FROM root_identity THEN
  RAISE EXCEPTION 'STORAGE_ROOT_MISMATCH' USING ERRCODE='P1311';
 END IF;
END $$;

CREATE FUNCTION cv.staff_pdf_result_mac_v1(secret bytea,message bytea)
RETURNS bytea LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog,cv AS $$
DECLARE inner_pad bytea:=decode(repeat('36',64),'hex');
 outer_pad bytea:=decode(repeat('5c',64),'hex');
BEGIN
 FOR idx IN 0..31 LOOP
  inner_pad:=set_byte(inner_pad,idx,get_byte(secret,idx)#54);
  outer_pad:=set_byte(outer_pad,idx,get_byte(secret,idx)#92);
 END LOOP;
 RETURN sha256(outer_pad||sha256(inner_pad||message));
END $$;

-- Compare the complete persisted wire shape. An unexpected or missing field
-- must not turn a successful occurrence into an unreadable staff response.
CREATE FUNCTION cv.staff_pdf_fields_v1(value jsonb,shape jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,cv AS $$
 SELECT CASE WHEN jsonb_typeof(value)='object' THEN
  NOT EXISTS (SELECT FROM jsonb_object_keys(value) field WHERE NOT (shape ? field))
  AND NOT EXISTS (
   SELECT FROM jsonb_each_text(shape) AS field(name, types)
   WHERE jsonb_typeof(value->field.name) IS NULL
   OR jsonb_typeof(value->field.name)<>ALL(string_to_array(field.types,'|'))
  )
 ELSE false END
$$;

CREATE FUNCTION cv.staff_pdf_date_shape_v1(value jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,cv AS $$
 SELECT cv.staff_pdf_fields_v1(value,
  '{"source":"string","precision":"string","year":"number|null","month":"number|null","day":"number|null"}')
 AND coalesce(value->>'precision','') IN ('year','month','day','ambiguous','open')
 AND NOT EXISTS (
  SELECT FROM unnest(ARRAY['year','month','day']) field
  WHERE jsonb_typeof(value->field)='number' AND (value->>field) !~ '^[0-9]{1,4}$'
 )
$$;

CREATE FUNCTION cv.staff_pdf_assertion_shape_v1(value jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,cv AS $$
 SELECT cv.staff_pdf_fields_v1(value,
  '{"section":"string","kind":"string","polarity":"string","locator":"object","quote":"string",
    "alias":"string|null","quantity":"object|null","period":"object|null",
    "normalized_value":"string|null","provenance":"string","semantic_support":"string"}')
 AND cv.staff_pdf_fields_v1(value->'locator',
  '{"namespace":"string","content_digest":"string","page":"number","start":"number",
    "end":"number","quote_digest":"string"}')
 AND (jsonb_typeof(value->'alias')='string')=(value->>'kind'='skill')
 AND (jsonb_typeof(value->'normalized_value')='string')=(value->>'kind'='contact')
 AND (jsonb_typeof(value->'quantity')='object')=(value->>'kind'='quantity')
 AND (value->>'kind'<>'work_period' OR jsonb_typeof(value->'period')='object')
 AND (jsonb_typeof(value->'quantity')='null' OR (
  cv.staff_pdf_fields_v1(value->'quantity',
   '{"source_value":"string","decimal_value":"string","decimal_places":"number","source_unit":"string",
     "months_numerator":"string|null","months_denominator":"string|null"}')
  AND coalesce(value#>>'{quantity,decimal_places}','') ~ '^(?:[0-9]|1[0-2])$'
 ))
 AND (jsonb_typeof(value->'period')='null' OR (
  value->>'kind' IN ('work_period','education','job_text')
  AND cv.staff_pdf_fields_v1(value->'period',
   '{"start":"object","end":"object","elapsed_days":"number|null","chronology":"string"}')
  AND cv.staff_pdf_date_shape_v1(value#>'{period,start}')
  AND cv.staff_pdf_date_shape_v1(value#>'{period,end}')
  AND coalesce(value#>>'{period,chronology}','') IN ('ordered','reversed','unknown')
  AND (value#>>'{period,elapsed_days}' IS NULL
       OR (value#>>'{period,elapsed_days}') ~ '^[0-9]{1,7}$')
 ))
$$;

CREATE FUNCTION cv.staff_pdf_parse_source_v1(w cv.auth_installation,s cv.privacy_scope,target uuid)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE f cv.file_intent;
BEGIN
 PERFORM cv.storage_root_require_v1(w);
 f:=cv.storage_document_lock_v1(w,s,target,'read');
 IF NOT EXISTS (SELECT 1 FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(f.tenant_id,f.scope_id,f.id)
 AND p.page_count IS NOT NULL) THEN
  RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308';
 END IF;
 RETURN f;
END $$;

CREATE FUNCTION cv.staff_pdf_parse_read_v1(realm text,candidate uuid,expected integer,
 target uuid,definition cv.digest,part text,item integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; f cv.file_intent;
 saved cv.staff_pdf_extraction; attempt cv.staff_pdf_parse_attempt; value jsonb;
 version_number integer;
BEGIN
 IF definition IS NULL OR part IS NULL OR part NOT IN ('status','page','assertion')
 OR (part='status' AND item IS NOT NULL) OR (part<>'status' AND (item IS NULL OR item<1)) THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 w:=cv.storage_installation_v1(realm,'candidate.read');
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.staff_pdf_parse_source_v1(w,s,target);
 SELECT p.version_number INTO STRICT version_number FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(f.tenant_id,f.scope_id,f.id);
 SELECT * INTO saved FROM cv.staff_pdf_extraction e
 WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
 (w.tenant_id,s.id,w.instance_id,f.content_digest,definition)
 AND EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest,r.document_revision)=
 (w.tenant_id,s.id,w.instance_id,target,definition,f.revision) AND r.state='ready');
 IF saved.result IS NOT NULL THEN
  IF part='page' THEN value:=saved.result->'pages'->(item-1);
  ELSIF part='assertion' THEN value:=saved.result->'assertions'->(item-1);
  ELSE RETURN (saved.result-'pages'-'assertions') || jsonb_build_object(
   'document_id',target,'version_number',version_number,'content_digest',f.content_digest,'definition_digest',definition,
   'result_digest',saved.result_digest,'error_code',NULL,
   'page_count',jsonb_array_length(saved.result->'pages'),
   'assertion_count',jsonb_array_length(saved.result->'assertions'));
  END IF;
  IF value IS NOT NULL THEN
   RETURN jsonb_build_object('document_id',target,'version_number',version_number,part,value);
  END IF;
 ELSIF part='status' THEN
  SELECT * INTO attempt FROM cv.staff_pdf_parse_attempt a
  WHERE (a.tenant_id,a.scope_id,a.instance_id,a.document_id,a.definition_digest,a.document_revision)=
  (w.tenant_id,s.id,w.instance_id,target,definition,f.revision)
  ORDER BY (a.state='running') DESC,a.closed_at DESC,a.id LIMIT 1;
  RETURN jsonb_build_object('document_id',target,'version_number',version_number,'content_digest',f.content_digest,
   'definition_digest',definition,'state',CASE
   WHEN attempt.id IS NULL THEN 'pending'
   WHEN attempt.state='running' AND attempt.deadline<=clock_timestamp() THEN 'failed'
   ELSE attempt.state END,'error_code',CASE
   WHEN attempt.state='running' AND attempt.deadline<=clock_timestamp() THEN 'EXTRACTION_INTERRUPTED'
   ELSE attempt.error_code END,'result_digest',NULL,'page_count',0,'assertion_count',0,
   'coverage',NULL);
 END IF;
 RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308';
END $$;

CREATE FUNCTION cv.staff_pdf_parse_claim_v1(realm text,candidate uuid,expected integer,target uuid,
 definition cv.digest,timeout_ms integer,cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; f cv.file_intent; a jsonb;
 lease_id uuid; until_at timestamptz; reusable cv.digest;
BEGIN
 IF definition IS NULL OR timeout_ms IS NULL OR timeout_ms NOT BETWEEN 1 AND 120000
 OR cap IS NULL OR cap NOT BETWEEN 1 AND 64 THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 w:=cv.storage_installation_v1(realm,'candidate.write');
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.staff_pdf_parse_source_v1(w,s,target);
 a:=cv.staff_require_v2('candidate.write');
 PERFORM pg_advisory_xact_lock(hashtextextended('staff-pdf-parse:'||w.instance_id::text,0));
 SELECT e.result_digest INTO reusable FROM cv.staff_pdf_extraction e
 WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
 (w.tenant_id,s.id,w.instance_id,f.content_digest,definition);
 IF reusable IS NOT NULL AND EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest,r.document_revision)=
 (w.tenant_id,s.id,w.instance_id,target,definition,f.revision) AND r.state='ready') THEN
  RETURN jsonb_build_object('state','cached');
 END IF;
 UPDATE cv.staff_pdf_parse_attempt r SET state='failed',error_code='EXTRACTION_INTERRUPTED',
 closed_at=clock_timestamp()
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest)=
 (w.tenant_id,s.id,w.instance_id,target,definition) AND r.state='running'
 AND (r.deadline<=clock_timestamp() OR r.document_revision<>f.revision);
 IF EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest)=
 (w.tenant_id,s.id,w.instance_id,target,definition) AND r.state='running') THEN
  RETURN jsonb_build_object('state','busy');
 END IF;
 IF (SELECT count(*) FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.instance_id)=(w.tenant_id,w.instance_id) AND r.state='running'
 AND r.deadline>clock_timestamp())>=cap THEN
  RETURN jsonb_build_object('state','busy');
 END IF;
 lease_id:=gen_random_uuid();
 until_at:=least(s.consent_expires_at,clock_timestamp()+timeout_ms*interval '1 millisecond');
 INSERT INTO cv.staff_pdf_parse_attempt
 (tenant_id,scope_id,instance_id,id,document_id,document_revision,actor_id,session_id,
 definition_digest,deadline,state)
 VALUES (w.tenant_id,s.id,w.instance_id,lease_id,target,f.revision,(a->>'user_id')::uuid,
 (a->>'session_id')::uuid,definition,until_at,'running');
 RETURN jsonb_build_object('state','claimed','lease',lease_id,'timeout_ms',timeout_ms,
  'content_digest',f.content_digest,'reusable_digest',reusable);
END $$;

CREATE FUNCTION cv.staff_pdf_parse_finish_v1(realm text,candidate uuid,expected integer,target uuid,
 lease uuid,definition cv.digest,result_digest cv.digest,canonical_result text,failure text,
 verification cv.digest)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE w cv.auth_installation; s cv.privacy_scope; f cv.file_intent; a jsonb;
 attempt cv.staff_pdf_parse_attempt; saved cv.staff_pdf_extraction; admitted_pages integer;
 payload jsonb; signer cv.staff_pdf_extraction_signer; expected_mac bytea; provided_mac bytea;
 difference integer:=0;
BEGIN
 IF lease IS NULL OR definition IS NULL OR
 ((failure IS NULL) IS DISTINCT FROM (result_digest IS NOT NULL AND verification IS NOT NULL)) OR
 (failure IS NOT NULL AND verification IS NOT NULL) OR
 (failure IS NOT NULL AND (canonical_result IS NOT NULL OR result_digest IS NOT NULL OR failure NOT IN
  ('EXTRACTION_INTERRUPTED','EXTRACTION_TIMEOUT','EXTRACTION_PDF_INVALID','EXTRACTION_SOURCE_UNAVAILABLE',
   'EXTRACTION_WORKER_FAILURE'))) THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 w:=cv.storage_installation_v1(realm,'candidate.write');
 s:=cv.storage_scope_v1(w,candidate,expected);
 IF failure='EXTRACTION_SOURCE_UNAVAILABLE' THEN
  PERFORM cv.storage_root_require_v1(w);
  -- The protected read may already have committed invalidation. Close its
  -- lease without reauthorizing reads or allowing a result for that revision.
  SELECT i.* INTO STRICT f FROM cv.file_intent i
  JOIN cv.staff_pdf_upload p ON (p.tenant_id,p.scope_id,p.intent_id)=(i.tenant_id,i.scope_id,i.id)
  WHERE (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_candidate_id,i.storage_epoch,
         i.storage_document_id)=(w.tenant_id,s.id,w.instance_id,s.candidate_id,s.privacy_epoch,target)
  AND i.state='finalized' AND p.version_number IS NOT NULL FOR UPDATE OF i;
 ELSE
  f:=cv.staff_pdf_parse_source_v1(w,s,target);
 END IF;
 a:=cv.staff_require_v2('candidate.write');
 SELECT * INTO attempt FROM cv.staff_pdf_parse_attempt r
 WHERE (r.tenant_id,r.scope_id,r.instance_id,r.id,r.document_id,r.definition_digest,
  r.actor_id,r.session_id)=(w.tenant_id,s.id,w.instance_id,lease,target,definition,
  (a->>'user_id')::uuid,(a->>'session_id')::uuid)
 AND (r.document_revision=f.revision OR (failure='EXTRACTION_SOURCE_UNAVAILABLE'
   AND f.storage_invalidated_at IS NOT NULL AND r.document_revision::bigint=f.revision::bigint-1))
 FOR UPDATE;
 IF NOT FOUND OR attempt.state<>'running' OR (failure IS NULL AND attempt.deadline<=clock_timestamp()) THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
 IF failure IS NULL THEN
  SELECT * INTO signer FROM cv.staff_pdf_extraction_signer stored WHERE stored.instance_id=w.instance_id;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501';
  END IF;
  PERFORM cv.storage_root_require_v1(w,false,signer.root_identity);
  expected_mac:=cv.staff_pdf_result_mac_v1(signer.secret,
   convert_to('cv-pdf-extraction-result-v1:'||lease::text||':'||definition::text||':'||result_digest::text,'UTF8'));
  provided_mac:=decode(verification::text,'hex');
  FOR idx IN 0..31 LOOP
   difference:=difference|(get_byte(expected_mac,idx)#get_byte(provided_mac,idx));
  END LOOP;
  IF difference<>0 THEN RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501'; END IF;
  IF canonical_result IS NOT NULL THEN
   IF octet_length(canonical_result)>67108864 OR result_digest::text IS DISTINCT FROM
      encode(sha256(convert_to(canonical_result,'UTF8')),'hex') THEN
    RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
   END IF;
   BEGIN
    payload:=canonical_result::jsonb;
   EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
   END;
  END IF;
  IF payload IS NOT NULL AND (NOT cv.staff_pdf_fields_v1(payload,
   '{"state":"string","pages":"array","assertions":"array","coverage":"object"}')
  OR NOT cv.staff_pdf_fields_v1(payload->'coverage',
   '{"version":"string","processed_pages":"number","textless_pages":"number","omitted_pages":"number",
     "sections":"object","assertion_limit_reached":"boolean","omitted_assertion_lines":"number",
     "authenticity":"string","semantic_support":"string","reference_date":"null"}')
  OR payload->>'state' IS NULL
  OR payload->>'state' NOT IN ('complete','partial','unreadable')
  OR jsonb_typeof(payload->'pages') IS DISTINCT FROM 'array'
  OR jsonb_typeof(payload->'assertions') IS DISTINCT FROM 'array'
  OR jsonb_typeof(payload->'coverage') IS DISTINCT FROM 'object'
  OR payload#>>'{coverage,version}' IS DISTINCT FROM 'coverage-v1'
  OR payload#>>'{coverage,authenticity}' IS DISTINCT FROM 'verified_pdf_bytes_and_text_spans'
  OR payload#>>'{coverage,semantic_support}' IS DISTINCT FROM 'unassessed'
  OR payload#>'{coverage,reference_date}' IS DISTINCT FROM 'null'::jsonb
  OR jsonb_typeof(payload#>'{coverage,sections}') IS DISTINCT FROM 'object'
  OR NOT ((payload#>'{coverage,sections}') ?& ARRAY['contact','skills','work',
   'education','projects','certifications'])
  OR EXISTS (SELECT 1 FROM jsonb_each_text(CASE
      WHEN jsonb_typeof(payload#>'{coverage,sections}')='object'
      THEN payload#>'{coverage,sections}' ELSE '{}'::jsonb END) item
      WHERE item.value IS NULL OR item.value NOT IN ('observed','repeated','absent','unknown'))
  OR jsonb_typeof(payload#>'{coverage,assertion_limit_reached}') IS DISTINCT FROM 'boolean'
  OR coalesce(payload#>>'{coverage,omitted_assertion_lines}','') !~ '^[0-9]{1,8}$'
  ) THEN
   RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
  END IF;
  IF payload IS NOT NULL THEN
   SELECT p.page_count INTO STRICT admitted_pages FROM cv.staff_pdf_upload p
   WHERE (p.tenant_id,p.scope_id,p.intent_id)=(f.tenant_id,f.scope_id,f.id);
   IF pg_column_size(payload)>67108864 OR jsonb_array_length(payload->'pages')<>admitted_pages
   OR jsonb_array_length(payload->'assertions')>4096 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(payload->'pages') WITH ORDINALITY AS p(page,ordinal)
    WHERE NOT cv.staff_pdf_fields_v1(p.page,
     '{"page":"number","state":"string","text":"string","reason":"string|null"}')
    OR p.page->'page' IS DISTINCT FROM to_jsonb(p.ordinal)
    OR coalesce(p.page->>'state','') NOT IN ('extracted','textless','omitted')
    OR ((p.page->>'state'='extracted') IS DISTINCT FROM (length(p.page->>'text')>0))
   ) THEN
    RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
   END IF;
   IF EXISTS (
    SELECT 1 FROM (
     SELECT count(*) FILTER (WHERE page->>'state'='extracted') AS processed,
            count(*) FILTER (WHERE page->>'state'='textless') AS textless,
            count(*) FILTER (WHERE page->>'state'='omitted') AS omitted
     FROM jsonb_array_elements(payload->'pages') AS p(page)
    ) totals
    WHERE payload#>'{coverage,processed_pages}' IS DISTINCT FROM to_jsonb(totals.processed)
    OR payload#>'{coverage,textless_pages}' IS DISTINCT FROM to_jsonb(totals.textless)
    OR payload#>'{coverage,omitted_pages}' IS DISTINCT FROM to_jsonb(totals.omitted)
    OR (payload->>'state'='unreadable') IS DISTINCT FROM (totals.processed=0)
    OR (payload->>'state'='complete') IS DISTINCT FROM
      (totals.processed>0 AND totals.textless=0 AND totals.omitted=0
       AND payload#>'{coverage,omitted_assertion_lines}'='0'::jsonb
       AND payload#>'{coverage,assertion_limit_reached}'='false'::jsonb)
   ) THEN
    RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
   END IF;
   IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(payload->'assertions') AS x(assertion)
    LEFT JOIN LATERAL (
     SELECT x.assertion->'locator' AS locator,x.assertion->>'quote' AS quote
    ) q ON true
    LEFT JOIN LATERAL (
     SELECT n.page::integer AS page,n.start_pos::integer AS start_pos,n.end_pos::integer AS end_pos
     FROM (SELECT q.locator->>'page' AS page,q.locator->>'start' AS start_pos,
      q.locator->>'end' AS end_pos) n
     WHERE n.page ~ '^[1-9][0-9]{0,4}$' AND n.start_pos ~ '^[0-9]{1,8}$'
     AND n.end_pos ~ '^[0-9]{1,8}$'
    ) span ON true
    WHERE NOT cv.staff_pdf_assertion_shape_v1(x.assertion)
    OR (q.locator->>'namespace') IS DISTINCT FROM 'candidate_pdf'
    OR (q.locator->>'content_digest') IS DISTINCT FROM f.content_digest::text
    OR coalesce(x.assertion->>'kind','') NOT IN
     ('skill','quantity','work_period','education','job_text','contact','private')
    OR coalesce(x.assertion->>'polarity','') NOT IN ('asserted','negated','unknown')
    OR coalesce(x.assertion->>'section','') NOT IN
     ('','contact','skills','work','education','projects','certifications')
    OR (x.assertion->>'provenance') IS DISTINCT FROM 'unconfirmed_source'
    OR (x.assertion->>'semantic_support') IS DISTINCT FROM 'unassessed'
    OR q.quote IS NULL OR length(q.quote) NOT BETWEEN 1 AND 2048
    OR (q.locator->>'quote_digest') IS DISTINCT FROM encode(sha256(convert_to(q.quote,'UTF8')),'hex')
    OR (CASE WHEN span.page BETWEEN 1 AND admitted_pages AND span.end_pos>span.start_pos
      AND span.end_pos-span.start_pos=length(q.quote) THEN
      substr(payload->'pages'->(span.page-1)->>'text',span.start_pos+1,span.end_pos-span.start_pos)
      END) IS DISTINCT FROM q.quote
   ) THEN
    RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
   END IF;
  END IF;
  PERFORM cv.storage_obligation_v1(s,expected,attempt.deadline,target,f.revision);
  IF payload IS NOT NULL THEN
   INSERT INTO cv.staff_pdf_extraction VALUES
   (w.tenant_id,s.id,w.instance_id,f.content_digest,definition,result_digest,payload)
   ON CONFLICT DO NOTHING;
  END IF;
  SELECT e.* INTO saved FROM cv.staff_pdf_extraction e
  WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
  (w.tenant_id,s.id,w.instance_id,f.content_digest,definition);
  IF saved.result_digest IS DISTINCT FROM result_digest OR
   (payload IS NOT NULL AND saved.result IS DISTINCT FROM payload) THEN
   RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
  END IF;
 END IF;
 UPDATE cv.staff_pdf_parse_attempt r SET state=CASE WHEN failure IS NULL THEN 'ready' ELSE 'failed' END,
 error_code=failure,closed_at=clock_timestamp() WHERE (r.tenant_id,r.scope_id,r.id)=(w.tenant_id,s.id,lease);
 PERFORM cv.storage_audit_v1(f,CASE WHEN failure IS NULL THEN 'pdf.extraction.completed' ELSE 'pdf.extraction.failed' END);
END $$;

REVOKE ALL ON FUNCTION cv.staff_pdf_enroll_signer_v1(text,bytea),
 cv.staff_pdf_result_mac_v1(bytea,bytea),
 cv.staff_pdf_fields_v1(jsonb,jsonb),cv.staff_pdf_date_shape_v1(jsonb),
 cv.staff_pdf_assertion_shape_v1(jsonb),
 cv.staff_pdf_parse_source_v1(cv.auth_installation,cv.privacy_scope,uuid),
 cv.staff_pdf_parse_read_v1(text,uuid,integer,uuid,cv.digest,text,integer),
 cv.staff_pdf_parse_claim_v1(text,uuid,integer,uuid,cv.digest,integer,integer),
 cv.staff_pdf_parse_finish_v1(text,uuid,integer,uuid,uuid,cv.digest,cv.digest,text,text,cv.digest)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.staff_pdf_enroll_signer_v1(text,bytea),
 cv.staff_pdf_parse_read_v1(text,uuid,integer,uuid,cv.digest,text,integer),
 cv.staff_pdf_parse_claim_v1(text,uuid,integer,uuid,cv.digest,integer,integer),
 cv.staff_pdf_parse_finish_v1(text,uuid,integer,uuid,uuid,cv.digest,cv.digest,text,text,cv.digest)
 TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
