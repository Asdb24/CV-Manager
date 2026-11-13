-- Query-only repair. Existing contact keys, policies, receipts and history are unchanged.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
CREATE OR REPLACE FUNCTION cv.candidate_page_v1(purpose uuid,after_id uuid,term text,archived boolean,cap integer,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; c cv.candidate_context; items jsonb:='[]'; next_id uuid; count_rows integer:=0;
 literal text; phone_term text; phone_literal text; BEGIN
 a:=cv.candidate_authorize(purpose); t:=(a->>'tenant_id')::uuid;
 PERFORM cv.candidate_read_cap(t,purpose,cap,'candidate_max_page_size');
 IF term IS NOT NULL AND term<>'' THEN
  PERFORM cv.candidate_read_cap(t,purpose,char_length(term),'candidate_search_characters'); END IF;
 IF cap IS NULL OR cap<1 OR cap>coalesce((bounds->>'max_page_size')::integer,0)
 OR archived IS NULL OR (term IS NOT NULL AND (char_length(term)>coalesce((bounds->>'search_characters')::integer,0)
 OR term ~ '[[:cntrl:]]')) THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 literal:=replace(replace(replace(cv.company_comparison_v1(term),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 -- Exact existing candidate-contact-v1 phone_key expression, applied only to the query.
 phone_term:=regexp_replace(normalize(term,NFKC),'[[:space:]().-]','','g');
 phone_literal:=replace(replace(replace(phone_term,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 FOR c IN SELECT x.* FROM cv.candidate_context x
 JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(x.tenant_id,x.scope_id)
 LEFT JOIN cv.candidate_normalization n ON (n.tenant_id,n.scope_id)=(x.tenant_id,x.scope_id)
 WHERE x.tenant_id=t AND x.purpose_id=purpose AND (after_id IS NULL OR x.candidate_id>after_id)
 AND (archived OR x.archived_at IS NULL)
 AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 AND (term IS NULL OR term='' OR (s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp()
 AND (n.name_key LIKE '%'||literal||'%' OR n.email_key LIKE '%'||literal||'%'
 OR (phone_term<>'' AND n.phone_key LIKE '%'||phone_literal||'%'))))
 ORDER BY x.candidate_id LIMIT cap+1 LOOP
  count_rows:=count_rows+1;
  IF count_rows>cap THEN EXIT; END IF;
  PERFORM cv.candidate_obligation(t,c.scope_id,false,true);
  items:=items||jsonb_build_array(cv.candidate_read_record(c)); next_id:=c.candidate_id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'next_after',CASE WHEN count_rows>cap THEN next_id ELSE NULL END,
 'limit',cap,'constraints',bounds);
END $$;
-- CREATE OR REPLACE preserves ownership/ACL; retain the explicit least-privilege boundary.
REVOKE ALL ON FUNCTION cv.candidate_page_v1(uuid,uuid,text,boolean,integer,jsonb) FROM PUBLIC,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.candidate_page_v1(uuid,uuid,text,boolean,integer,jsonb) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
