GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
-- Exact DefinitionText categories from Python3.13 / Unicode15.1.0.
-- Explicit characters, not locale-dependent POSIX categories/ranges. TAB/LF
-- remain allowed; NUL/surrogates cannot inhabit PostgreSQL UTF8 JSONB/text.
CREATE FUNCTION cv.rubric_text_v1(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 RETURN (v#>>'{}') !~ U&'[\0001\0002\0003\0004\0005\0006\0007\0008\000B\000C\000D\000E\000F\0010\0011\0012\0013\0014\0015\0016\0017\0018\0019\001A\001B\001C\001D\001E\001F\007F\0080\0081\0082\0083\0084\0085\0086\0087\0088\0089\008A\008B\008C\008D\008E\008F\0090\0091\0092\0093\0094\0095\0096\0097\0098\0099\009A\009B\009C\009D\009E\009F\00AD\0600\0601\0602\0603\0604\0605\061C\06DD\070F\0890\0891\08E2\180E\200B\200C\200D\200E\200F\202A\202B\202C\202D\202E\2060\2061\2062\2063\2064\2066\2067\2068\2069\206A\206B\206C\206D\206E\206F\FEFF\FFF9\FFFA\FFFB\+0110BD\+0110CD\+013430\+013431\+013432\+013433\+013434\+013435\+013436\+013437\+013438\+013439\+01343A\+01343B\+01343C\+01343D\+01343E\+01343F\+01BCA0\+01BCA1\+01BCA2\+01BCA3\+01D173\+01D174\+01D175\+01D176\+01D177\+01D178\+01D179\+01D17A\+0E0001\+0E0020\+0E0021\+0E0022\+0E0023\+0E0024\+0E0025\+0E0026\+0E0027\+0E0028\+0E0029\+0E002A\+0E002B\+0E002C\+0E002D\+0E002E\+0E002F\+0E0030\+0E0031\+0E0032\+0E0033\+0E0034\+0E0035\+0E0036\+0E0037\+0E0038\+0E0039\+0E003A\+0E003B\+0E003C\+0E003D\+0E003E\+0E003F\+0E0040\+0E0041\+0E0042\+0E0043\+0E0044\+0E0045\+0E0046\+0E0047\+0E0048\+0E0049\+0E004A\+0E004B\+0E004C\+0E004D\+0E004E\+0E004F\+0E0050\+0E0051\+0E0052\+0E0053\+0E0054\+0E0055\+0E0056\+0E0057\+0E0058\+0E0059\+0E005A\+0E005B\+0E005C\+0E005D\+0E005E\+0E005F\+0E0060\+0E0061\+0E0062\+0E0063\+0E0064\+0E0065\+0E0066\+0E0067\+0E0068\+0E0069\+0E006A\+0E006B\+0E006C\+0E006D\+0E006E\+0E006F\+0E0070\+0E0071\+0E0072\+0E0073\+0E0074\+0E0075\+0E0076\+0E0077\+0E0078\+0E0079\+0E007A\+0E007B\+0E007C\+0E007D\+0E007E\+0E007F]';
END $$;
REVOKE ALL ON FUNCTION cv.rubric_text_v1(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION cv.rubric_structure_v1(d jsonb,warnings jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
DECLARE c jsonb; a jsonb; i jsonb; m jsonb; e jsonb; p jsonb; v jsonb; prior jsonb;
 f text; key_text text; warning_text text; seen text[]:='{}'; allowed text[]:='{}'; gap boolean;
BEGIN
 IF cv.rubric_object_v1(d,ARRAY['title','jd_id','calculation','unknown','rounding','criteria','policy','declared_engine']) IS DISTINCT FROM true THEN RETURN false; END IF;
 FOREACH f IN ARRAY ARRAY['title','calculation','unknown','rounding'] LOOP
  IF jsonb_typeof(d->f) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 END LOOP;
 IF jsonb_typeof(d->'title') IS DISTINCT FROM 'string'
 OR cv.rubric_uuid_v1(d->'jd_id') IS DISTINCT FROM true
 OR d->>'calculation' IS DISTINCT FROM 'ordinal-1-5-unknown-v1'
 OR d->>'unknown' IS DISTINCT FROM 'positive_weight_blocks_total_zero_weight_ignored_mandatory_separate'
 OR d->>'rounding' IS DISTINCT FROM 'half_up_once_two_decimal_places'
 OR jsonb_typeof(d->'criteria') IS DISTINCT FROM 'array'
 OR jsonb_typeof(warnings) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 e:=d->'declared_engine';
 IF e IS DISTINCT FROM 'null'::jsonb THEN
  IF cv.rubric_object_v1(e,ARRAY['profile_reference','rating_contract','execution_state']) IS DISTINCT FROM true THEN RETURN false; END IF;
  FOREACH f IN ARRAY ARRAY['profile_reference','rating_contract','execution_state'] LOOP
   IF jsonb_typeof(e->f) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  END LOOP;
  IF jsonb_typeof(e->'profile_reference') IS DISTINCT FROM 'string'
  OR e->>'rating_contract' IS DISTINCT FROM 'ordinal-1-5-unknown-v1'
  OR e->>'execution_state' IS DISTINCT FROM 'unqualified' THEN RETURN false; END IF;
 END IF;
 FOR c IN SELECT value FROM jsonb_array_elements(d->'criteria') LOOP
  IF cv.rubric_object_v1(c,ARRAY['key','title','description','feature_kind','weight','levels','evidence_requirement','source_ids','mandatory']) IS DISTINCT FROM true THEN RETURN false; END IF;
  IF jsonb_typeof(c->'key') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  key_text:=c->>'key';
  IF key_text !~ '^[a-z][a-z0-9_]{0,63}$' THEN RETURN false; END IF;
  -- Duplicate keys/anchors/source references are approval completeness errors,
  -- not corrupt types. Preserve their supported incomplete draft representation.
  FOREACH f IN ARRAY ARRAY['title','description','evidence_requirement','feature_kind'] LOOP
   IF jsonb_typeof(c->f) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  END LOOP;
  IF c->>'feature_kind' IS DISTINCT FROM 'job_requirement'
  OR cv.rubric_decimal_shape_v1(c->'weight') IS DISTINCT FROM true
  OR jsonb_typeof(c->'levels') IS DISTINCT FROM 'array'
  OR jsonb_typeof(c->'source_ids') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  FOR v IN SELECT value FROM jsonb_array_elements(c->'source_ids') LOOP
   IF cv.rubric_uuid_v1(v) IS DISTINCT FROM true THEN RETURN false; END IF;
  END LOOP;
  FOR a IN SELECT value FROM jsonb_array_elements(c->'levels') LOOP
   IF cv.rubric_object_v1(a,ARRAY['level','description','duration']) IS DISTINCT FROM true THEN RETURN false; END IF;
   IF jsonb_typeof(a->'level') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
   -- Match integer readback. JSONB may already discard exponent lexemes,
   -- but a retained fractional scale such as 1.0 is not an integer transport.
   IF (a->>'level') !~ '^[1-5]$'
   OR jsonb_typeof(a->'description') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
   i:=a->'duration';
   IF i IS DISTINCT FROM 'null'::jsonb THEN
    IF cv.rubric_object_v1(i,ARRAY['unit','lower','upper','lower_closed','upper_closed']) IS DISTINCT FROM true THEN RETURN false; END IF;
    IF jsonb_typeof(i->'unit') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    IF i->>'unit' IS DISTINCT FROM 'months'
    OR cv.rubric_decimal_shape_v1(i->'lower') IS DISTINCT FROM true
    OR (i->'upper' IS DISTINCT FROM 'null'::jsonb AND cv.rubric_decimal_shape_v1(i->'upper') IS DISTINCT FROM true)
    OR jsonb_typeof(i->'lower_closed') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(i->'upper_closed') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
   END IF;
  END LOOP;
  m:=c->'mandatory';
  IF m IS DISTINCT FROM 'null'::jsonb THEN
   IF jsonb_typeof(m) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
   IF jsonb_typeof(m->'kind') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
   CASE m->>'kind'
    WHEN 'evidence_present' THEN
     IF cv.rubric_object_v1(m,ARRAY['kind']) IS DISTINCT FROM true THEN RETURN false; END IF;
    WHEN 'minimum_level' THEN
     IF cv.rubric_object_v1(m,ARRAY['kind','level']) IS DISTINCT FROM true THEN RETURN false; END IF;
     IF jsonb_typeof(m->'level') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
     IF (m->>'level') !~ '^[1-5]$' THEN RETURN false; END IF;
    ELSE RETURN false;
   END CASE;
  END IF;
  allowed:=array_append(allowed,'SEMANTIC_REVIEW:'||key_text);
  prior:=NULL; gap:=false;
  -- The Python quality contract emits DURATION_GAP only when every supplied
  -- anchor has a duration and a neighboring pair has an actual uncovered bound.
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(c->'levels') x WHERE x->'duration'='null'::jsonb) THEN
   FOR a IN SELECT value FROM jsonb_array_elements(c->'levels') ORDER BY (value->>'level')::numeric LOOP
    i:=a->'duration';
    IF prior IS NOT NULL AND prior->'upper'<>'null'::jsonb THEN
     IF cv.rubric_decimal_v1(prior->'upper')<cv.rubric_decimal_v1(i->'lower')
     OR (cv.rubric_decimal_v1(prior->'upper')=cv.rubric_decimal_v1(i->'lower')
         AND NOT ((prior->>'upper_closed')::boolean OR (i->>'lower_closed')::boolean)) THEN gap:=true; END IF;
    END IF;
    prior:=i;
   END LOOP;
  END IF;
  IF gap THEN allowed:=array_append(allowed,'DURATION_GAP:'||key_text); END IF;
 END LOOP;
 p:=d->'policy';
 IF p IS DISTINCT FROM 'null'::jsonb THEN
  IF cv.rubric_object_v1(p,ARRAY['intervals','mandatory_fail','mandatory_unknown','weighted_unknown','missing_policy'],ARRAY['precedence']) IS DISTINCT FROM true THEN RETURN false; END IF;
  FOREACH f IN ARRAY ARRAY['mandatory_fail','mandatory_unknown','weighted_unknown','missing_policy'] LOOP
   IF jsonb_typeof(p->f) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  END LOOP;
  IF p ? 'precedence' AND p->'precedence' IS DISTINCT FROM 'null'::jsonb THEN
   IF jsonb_typeof(p->'precedence') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  END IF;
  IF (p->>'mandatory_fail' IN ('loai','xem_xet')) IS DISTINCT FROM true
  OR p->>'mandatory_unknown' IS DISTINCT FROM 'pending'
  OR p->>'weighted_unknown' IS DISTINCT FROM 'pending'
  OR p->>'missing_policy' IS DISTINCT FROM 'pending'
  OR (p ? 'precedence' AND p->'precedence' IS DISTINCT FROM 'null'::jsonb
      AND p->>'precedence' IS DISTINCT FROM 'missing_policy_then_unknown_then_mandatory_fail_then_exact_interval')
  OR jsonb_typeof(p->'intervals') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  FOR i IN SELECT value FROM jsonb_array_elements(p->'intervals') LOOP
   IF cv.rubric_object_v1(i,ARRAY['lower','upper','lower_closed','upper_closed','recommendation']) IS DISTINCT FROM true THEN RETURN false; END IF;
   IF jsonb_typeof(i->'recommendation') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
   IF cv.rubric_decimal_shape_v1(i->'lower') IS DISTINCT FROM true
   OR cv.rubric_decimal_shape_v1(i->'upper') IS DISTINCT FROM true
   OR jsonb_typeof(i->'lower_closed') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(i->'upper_closed') IS DISTINCT FROM 'boolean'
   OR (i->>'recommendation' IN ('loai','xem_xet','tot')) IS DISTINCT FROM true THEN RETURN false; END IF;
  END LOOP;
 END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(warnings) LOOP
  IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  warning_text:=v#>>'{}';
  IF warning_text !~ '^[A-Z_]+(?::[a-z][a-z0-9_]{0,63})?$'
  OR warning_text=ANY(seen) OR NOT warning_text=ANY(allowed) THEN RETURN false; END IF;
  seen:=array_append(seen,warning_text);
 END LOOP;
 IF cv.rubric_text_v1(d->'title') IS DISTINCT FROM true THEN RETURN false; END IF;
 IF d->'declared_engine' IS DISTINCT FROM 'null'::jsonb THEN
  IF cv.rubric_text_v1(d->'declared_engine'->'profile_reference') IS DISTINCT FROM true THEN RETURN false; END IF;
 END IF;
 FOR c IN SELECT value FROM jsonb_array_elements(d->'criteria') LOOP
  FOREACH f IN ARRAY ARRAY['title','description','evidence_requirement'] LOOP
   IF cv.rubric_text_v1(c->f) IS DISTINCT FROM true THEN RETURN false; END IF;
  END LOOP;
  FOR a IN SELECT value FROM jsonb_array_elements(c->'levels') LOOP
   IF cv.rubric_text_v1(a->'description') IS DISTINCT FROM true THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION cv.rubric_write_v1(op text,parent uuid,target uuid,expected integer,purpose uuid,
 key uuid,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; c cv.company; p cv.position; existing uuid; result uuid;
 d jsonb; item jsonb; source_id uuid; previous uuid; last_id uuid; n integer; policy uuid;
 fingerprint cv.digest; requested_status text;
BEGIN
 a:=cv.company_authorize(purpose); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 IF op IS NULL OR op NOT IN ('source','definition') OR expected IS NULL OR expected<=0
 OR parent IS NULL OR target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 IF op='definition' THEN
  IF cv.rubric_object_v1(body,ARRAY['previous_id','status','definition','reviewed_warnings']) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
  IF cv.rubric_structure_v1(body->'definition',body->'reviewed_warnings') IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 ELSE
  IF cv.rubric_object_v1(body,ARRAY['previous_id','title','content','provenance','license','status']) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
  IF EXISTS(SELECT 1 FROM unnest(ARRAY['title','content','provenance','license']) f
   WHERE cv.rubric_text_v1(body->f) IS DISTINCT FROM true) THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 END IF;
 IF jsonb_typeof(body->'status') IS DISTINCT FROM 'string' THEN
  RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 IF (body->>'status' IN ('draft','approved')) IS DISTINCT FROM true
 OR (body->'previous_id' IS DISTINCT FROM 'null'::jsonb AND cv.rubric_uuid_v1(body->'previous_id') IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 requested_status:=body->>'status';
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('protocol','rubric-authoring-v1','company',parent,
 'position',target,'expected_revision',expected,'body',body));
 BEGIN existing:=cv.command_begin(t,purpose,'rubric.'||op,key,fingerprint);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN RAISE EXCEPTION 'RUBRIC_IDEMPOTENCY_CONFLICT' USING ERRCODE='P1005'; END IF;
  RAISE;
 END;
 IF existing IS NOT NULL THEN
  SELECT position_revision INTO n FROM cv.rubric_change WHERE tenant_id=t AND actor_id=u
   AND purpose_id=purpose AND action=op AND operation_key=key;
  RETURN jsonb_build_object('result_id',existing,'position_revision',n,'replayed',true);
 END IF;
 SELECT * INTO c FROM cv.company WHERE (tenant_id,id)=(t,parent) FOR SHARE;
 IF c.id IS NULL THEN RAISE EXCEPTION 'POSITION_PARENT_NOT_FOUND' USING ERRCODE='P0910'; END IF;
 IF c.removed_at IS NOT NULL THEN RAISE EXCEPTION 'POSITION_PARENT_ARCHIVED' USING ERRCODE='P0911'; END IF;
 SELECT * INTO p FROM cv.position WHERE (tenant_id,id,company_id)=(t,target,parent) FOR UPDATE;
 IF p.id IS NULL THEN RAISE EXCEPTION 'POSITION_NOT_FOUND' USING ERRCODE='P0908'; END IF;
 IF p.removed_at IS NOT NULL THEN RAISE EXCEPTION 'POSITION_ARCHIVED' USING ERRCODE='P0909'; END IF;
 IF p.revision<>expected THEN RAISE EXCEPTION 'POSITION_REVISION_CONFLICT' USING ERRCODE='P0903'; END IF;
 previous:=(body->>'previous_id')::uuid; result:=gen_random_uuid();
 IF op='source' THEN
  IF body-ARRAY['previous_id','title','content','provenance','license','status']<>'{}'::jsonb
  OR NOT body ?& ARRAY['previous_id','title','content','provenance','license','status']
  OR EXISTS(SELECT 1 FROM unnest(ARRAY['title','content','provenance','license']) f
     WHERE jsonb_typeof(body->f) IS DISTINCT FROM 'string' OR btrim(body->>f)='') THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
  IF previous IS NOT NULL AND NOT EXISTS(SELECT 1 FROM cv.job_source_version WHERE (tenant_id,position_id,id)=(t,target,previous)) THEN
   RAISE EXCEPTION 'RUBRIC_REFERENCE_INVALID' USING ERRCODE='P1004'; END IF;
  SELECT coalesce(max(version),0)+1 INTO n FROM cv.job_source_version WHERE (tenant_id,position_id)=(t,target);
  INSERT INTO cv.job_source_version(tenant_id,id,position_id,version,previous_id,title,content,provenance,license,status,author_id,approved_by,definition_digest)
  VALUES(t,result,target,n,previous,body->>'title',body->>'content',body->>'provenance',body->>'license',requested_status,u,
    CASE WHEN requested_status='approved' THEN u ELSE NULL END,cv.canonical_digest_v1(body));
 ELSE
  IF body-ARRAY['previous_id','status','definition','reviewed_warnings']<>'{}'::jsonb OR NOT body ?& ARRAY['previous_id','status','definition','reviewed_warnings'] THEN
   RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
  SELECT id INTO last_id FROM cv.rubric_definition WHERE (tenant_id,position_id)=(t,target) ORDER BY version DESC LIMIT 1;
  IF previous IS DISTINCT FROM last_id THEN RAISE EXCEPTION 'RUBRIC_LINEAGE_CONFLICT' USING ERRCODE='P1003'; END IF;
  d:=body->'definition';
  IF NOT EXISTS(SELECT 1 FROM cv.jd_version WHERE (tenant_id,position_id,id)=(t,target,(d->>'jd_id')::uuid)
    AND (requested_status<>'approved' OR cv.jd_version.status='approved')) THEN
   RAISE EXCEPTION 'RUBRIC_REFERENCE_INVALID' USING ERRCODE='P1004'; END IF;
  IF requested_status='approved' AND cv.rubric_approval_valid_v1(d,body->'reviewed_warnings') IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'RUBRIC_APPROVAL_INCOMPLETE' USING ERRCODE='P1002'; END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(d->'criteria') LOOP
   FOR source_id IN SELECT value::uuid FROM jsonb_array_elements_text(item->'source_ids') LOOP
    IF NOT EXISTS(SELECT 1 FROM cv.job_source_version s WHERE (s.tenant_id,s.position_id,s.id)=(t,target,source_id)
     AND (requested_status<>'approved' OR s.status='approved')) THEN
     RAISE EXCEPTION 'RUBRIC_REFERENCE_INVALID' USING ERRCODE='P1004'; END IF;
   END LOOP;
  END LOOP;
  SELECT coalesce(max(version),0)+1 INTO n FROM cv.rubric_definition WHERE (tenant_id,position_id)=(t,target);
  IF d->'policy'<>'null'::jsonb THEN
   policy:=gen_random_uuid();
   INSERT INTO cv.recommendation_policy_version(tenant_id,id,position_id,version,definition,definition_digest,status,author_id,approved_by)
   VALUES(t,policy,target,n,d->'policy',cv.canonical_digest_v1(d->'policy'),requested_status,u,CASE WHEN requested_status='approved' THEN u ELSE NULL END);
  END IF;
  INSERT INTO cv.rubric_definition(tenant_id,id,position_id,version,previous_id,jd_id,policy_id,definition,definition_digest,
   reviewed_warnings,status,author_id,approved_by)
  VALUES(t,result,target,n,previous,(d->>'jd_id')::uuid,policy,d,cv.canonical_digest_v1(d),body->'reviewed_warnings',requested_status,u,
   CASE WHEN requested_status='approved' THEN u ELSE NULL END);
  INSERT INTO cv.rubric_source_reference SELECT DISTINCT t,target,result,source_row.source_id_text::uuid
   FROM jsonb_array_elements(d->'criteria') criterion_row CROSS JOIN LATERAL jsonb_array_elements_text(criterion_row->'source_ids') AS source_row(source_id_text);
 END IF;
 UPDATE cv.position SET revision=revision+1,
  current_rubric_definition_id=CASE WHEN op='definition' AND requested_status='approved' THEN result
    ELSE current_rubric_definition_id END
  WHERE (tenant_id,id)=(t,target) RETURNING * INTO p;
 INSERT INTO cv.rubric_change(tenant_id,position_id,actor_id,purpose_id,operation_key,action,result_id,position_revision)
 VALUES(t,target,u,purpose,key,op,result,p.revision);
 PERFORM cv.command_finish(t,purpose,'rubric.'||op,key,fingerprint,NULL,result);
 RETURN jsonb_build_object('result_id',result,'position_revision',p.revision,'replayed',false);
END $$;

DO $$ BEGIN
 IF current_setting('server_encoding')<>'UTF8' THEN
  RAISE EXCEPTION 'RUBRIC_UTF8_REQUIRED' USING ERRCODE='P1001'; END IF;
 IF EXISTS(SELECT 1 FROM cv.rubric_definition WHERE cv.rubric_structure_v1(definition,reviewed_warnings) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'RUBRIC_EXISTING_STRUCTURE_INVALID' USING ERRCODE='P1001'; END IF;
 IF EXISTS(SELECT 1 FROM cv.job_source_version WHERE
  cv.rubric_text_v1(to_jsonb(title)) IS DISTINCT FROM true OR
  cv.rubric_text_v1(to_jsonb(content)) IS DISTINCT FROM true OR
  cv.rubric_text_v1(to_jsonb(provenance)) IS DISTINCT FROM true OR
  cv.rubric_text_v1(to_jsonb(license)) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'RUBRIC_EXISTING_TEXT_INVALID' USING ERRCODE='P1001'; END IF;
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
