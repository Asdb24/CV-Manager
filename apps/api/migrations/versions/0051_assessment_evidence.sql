-- A rating cites the reviewed CV facts it rests on. When the candidate's CV has
-- any reviewable extracted fact, or any confirmed or corrected review, a 1-5 level
-- must cite at least one usable review; unreviewed facts must be reviewed first.
-- Only a CV with nothing reviewable (for example a scanned image) falls back to
-- the staff attestation alone. Cited reviews must be the current decision of their
-- fact and not a rejection. assessment_write_v2 wraps v1 (all scoring checks
-- stay there) and runtime loses direct EXECUTE on v1, so no path skips this.
CREATE TABLE cv.assessment_evidence (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, assessment_id uuid NOT NULL,
 criterion_key text NOT NULL, fact_review_id uuid NOT NULL,
 PRIMARY KEY (tenant_id,scope_id,assessment_id,criterion_key,fact_review_id),
 FOREIGN KEY (tenant_id,scope_id,assessment_id,criterion_key)
  REFERENCES cv.assessment_rating(tenant_id,scope_id,assessment_id,criterion_key) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,scope_id,fact_review_id)
  REFERENCES cv.fact_review(tenant_id,scope_id,id) ON DELETE CASCADE
);
ALTER TABLE cv.assessment_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.assessment_evidence FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.assessment_evidence TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.assessment_evidence FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.assessment_evidence TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- True when r is the newest review of its fact and does not reject it.
CREATE FUNCTION cv.fact_review_usable_v1(r cv.fact_review) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT r.decision<>'rejected' AND NOT EXISTS (SELECT 1 FROM cv.fact_review n
  WHERE (n.tenant_id,n.scope_id,n.document_id,n.content_digest,n.definition_digest,n.item)=
  (r.tenant_id,r.scope_id,r.document_id,r.content_digest,r.definition_digest,r.item)
  AND n.revision>r.revision)
$$;

-- Reviewable facts in the scope's stored extractions; contact and private never count.
CREATE FUNCTION cv.assessment_reviewable_v1(t uuid,scope uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT count(*)::integer FROM cv.staff_pdf_extraction e
 CROSS JOIN LATERAL jsonb_array_elements(e.result->'assertions') a
 WHERE (e.tenant_id,e.scope_id)=(t,scope) AND a->>'kind' NOT IN ('contact','private')
$$;

-- What evidence this application's ratings must cite.
CREATE FUNCTION cv.assessment_evidence_state_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 RETURN jsonb_build_object('reviewable',cv.assessment_reviewable_v1(t,a.scope_id));
END $$;

-- One cited fact as staff see it: the reviewed value, the original quote and its page.
CREATE FUNCTION cv.assessment_fact_v1(r cv.fact_review) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('review_id',r.id,'document_id',r.document_id,'item',r.item,
  'decision',r.decision,'value',r.value,'kind',a->>'kind','alias',a->>'alias','quote',a->>'quote',
  'page',(a->'locator'->>'page')::integer)
 -- Always one row: the review stays citable even if its extraction row is gone.
 FROM (SELECT (SELECT e.result->'assertions'->(r.item-1) FROM cv.staff_pdf_extraction e
  WHERE (e.tenant_id,e.scope_id,e.content_digest,e.definition_digest)=
  (r.tenant_id,r.scope_id,r.content_digest,r.definition_digest) LIMIT 1) AS a) found
$$;

CREATE FUNCTION cv.assessment_record_v2(x cv.assessment) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.assessment_record_v1(x) || jsonb_build_object('ratings',
  coalesce((SELECT jsonb_agg(jsonb_build_object('criterion_key',g.criterion_key,'level',g.level,
    'source',g.source,'evidence_confirmed',g.evidence_confirmed,
    'evidence',coalesce((SELECT jsonb_agg(cv.assessment_fact_v1(r) ORDER BY r.document_id,r.item)
      FROM cv.assessment_evidence e JOIN cv.fact_review r
      ON (r.tenant_id,r.scope_id,r.id)=(e.tenant_id,e.scope_id,e.fact_review_id)
      WHERE (e.tenant_id,e.scope_id,e.assessment_id,e.criterion_key)=
      (g.tenant_id,g.scope_id,g.assessment_id,g.criterion_key)),'[]'::jsonb))
   ORDER BY g.criterion_key)
   FROM cv.assessment_rating g
   WHERE (g.tenant_id,g.scope_id,g.assessment_id)=(x.tenant_id,x.scope_id,x.id)),'[]'::jsonb))
$$;

-- The reviewed facts an assessment of this application may cite.
CREATE FUNCTION cv.assessment_facts_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(cv.assessment_fact_v1(r) ORDER BY r.document_id,r.item)
  FROM cv.fact_review r WHERE (r.tenant_id,r.scope_id)=(t,a.scope_id)
  AND cv.fact_review_usable_v1(r)),'[]'::jsonb);
END $$;

CREATE FUNCTION cv.assessment_list_v2(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(cv.assessment_record_v2(x) ORDER BY x.revision DESC)
  FROM cv.assessment x WHERE (x.tenant_id,x.application_id)=(t,target)),'[]'::jsonb);
END $$;

CREATE FUNCTION cv.assessment_write_v2(target uuid,expected integer,key uuid,body jsonb,reason_cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; result jsonb; x cv.assessment; rating jsonb; cited jsonb;
 review_id uuid; r cv.fact_review; has_facts boolean;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;
 IF coalesce(jsonb_typeof(body),'')<>'object' OR coalesce(jsonb_typeof(body->'ratings'),'')<>'array' THEN
  RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
 END IF;
 FOR rating IN SELECT value FROM jsonb_array_elements(body->'ratings') LOOP
  cited:=coalesce(rating->'evidence','[]'::jsonb);
  IF jsonb_typeof(cited)<>'array' OR jsonb_array_length(cited)>20
  OR (jsonb_array_length(cited)>0 AND (rating->>'evidence_confirmed') IS DISTINCT FROM 'true')
  OR EXISTS (SELECT 1 FROM jsonb_array_elements(cited) c
   WHERE jsonb_typeof(c)<>'string' OR c#>>'{}' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  OR (SELECT count(DISTINCT c#>>'{}') FROM jsonb_array_elements(cited) c)<>jsonb_array_length(cited) THEN
   RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
  END IF;
 END LOOP;
 -- All scoring, revision, idempotency and locking checks live in v1.
 result:=cv.assessment_write_v1(target,expected,key,body,reason_cap);
 SELECT * INTO STRICT x FROM cv.assessment WHERE (tenant_id,id)=(t,(result->'assessment'->>'id')::uuid);
 IF NOT (result->>'replayed')::boolean THEN
  has_facts:=cv.assessment_reviewable_v1(t,x.scope_id)>0
   OR EXISTS (SELECT 1 FROM cv.fact_review f WHERE (f.tenant_id,f.scope_id)=(t,x.scope_id)
   AND cv.fact_review_usable_v1(f));
  FOR rating IN SELECT value FROM jsonb_array_elements(body->'ratings') LOOP
   cited:=coalesce(rating->'evidence','[]'::jsonb);
   IF has_facts AND jsonb_typeof(rating->'level')='number' AND jsonb_array_length(cited)=0 THEN
    RAISE EXCEPTION 'ASSESSMENT_EVIDENCE_REQUIRED' USING ERRCODE='P1506';
   END IF;
   FOR review_id IN SELECT (c#>>'{}')::uuid FROM jsonb_array_elements(cited) c LOOP
    SELECT * INTO r FROM cv.fact_review f WHERE (f.tenant_id,f.scope_id,f.id)=(t,x.scope_id,review_id);
    IF NOT FOUND OR NOT cv.fact_review_usable_v1(r) THEN
     RAISE EXCEPTION 'ASSESSMENT_EVIDENCE_INVALID' USING ERRCODE='P1507';
    END IF;
    INSERT INTO cv.assessment_evidence VALUES(t,x.scope_id,x.id,rating->>'criterion_key',review_id);
   END LOOP;
  END LOOP;
 END IF;
 RETURN jsonb_build_object('assessment',cv.assessment_record_v2(x),'replayed',result->'replayed');
END $$;

REVOKE ALL ON FUNCTION cv.fact_review_usable_v1(cv.fact_review),cv.assessment_fact_v1(cv.fact_review),
 cv.assessment_reviewable_v1(uuid,uuid),cv.assessment_evidence_state_v1(uuid),
 cv.assessment_record_v2(cv.assessment),cv.assessment_facts_v1(uuid),cv.assessment_list_v2(uuid),
 cv.assessment_write_v2(uuid,integer,uuid,jsonb,integer)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.assessment_facts_v1(uuid),cv.assessment_list_v2(uuid),
 cv.assessment_evidence_state_v1(uuid),
 cv.assessment_write_v2(uuid,integer,uuid,jsonb,integer) TO cv_runtime;
REVOKE EXECUTE ON FUNCTION cv.assessment_write_v1(uuid,integer,uuid,jsonb,integer) FROM cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
