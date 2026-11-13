GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- These private helpers inspect shape before any extraction/cast/expansion.
CREATE FUNCTION cv.rubric_object_v1(v jsonb, required text[], optional text[] DEFAULT '{}') RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 RETURN v ?& required AND v-(required||optional)='{}'::jsonb;
END $$;

CREATE FUNCTION cv.rubric_uuid_v1(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 RETURN pg_input_is_valid(v#>>'{}','uuid');
END $$;

CREATE FUNCTION cv.rubric_decimal_shape_v1(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 RETURN length(v#>>'{}')<=128 AND (v#>>'{}') ~ '^(0|[1-9][0-9]*)(\.[0-9]+)?$';
END $$;

CREATE FUNCTION cv.rubric_structure_v1(d jsonb,warnings jsonb) RETURNS boolean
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
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION cv.rubric_object_v1(jsonb,text[],text[]),cv.rubric_uuid_v1(jsonb),
 cv.rubric_decimal_shape_v1(jsonb),cv.rubric_structure_v1(jsonb,jsonb) FROM PUBLIC;

-- Refuse rather than repair immutable malformed history. Transactional DDL
-- rolls back the new helpers as well; no definition, digest or approval changes.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.rubric_definition WHERE cv.rubric_structure_v1(definition,reviewed_warnings) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'RUBRIC_EXISTING_STRUCTURE_INVALID' USING ERRCODE='P1001';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION cv.rubric_approval_base_v1(d jsonb,warnings jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
DECLARE c jsonb; a jsonb; i jsonb; prior jsonb; total numeric:=0; labels text[]:='{}';
 keys text[]:='{}'; descriptions text[]; levels integer[]; acknowledged text[]:='{}'; expected text[]:='{}';
BEGIN
 IF cv.rubric_structure_v1(d,warnings) IS DISTINCT FROM true THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(d->'criteria') criterion
  WHERE (SELECT count(*) FROM jsonb_array_elements_text(criterion->'source_ids')) <>
        (SELECT count(DISTINCT value::uuid) FROM jsonb_array_elements_text(criterion->'source_ids'))) THEN RETURN false; END IF;
 IF jsonb_typeof(d) IS DISTINCT FROM 'object'
 OR NOT d ?& ARRAY['title','jd_id','calculation','unknown','rounding','criteria','policy','declared_engine']
 OR d-ARRAY['title','jd_id','calculation','unknown','rounding','criteria','policy','declared_engine']<>'{}'::jsonb
 OR d->>'calculation' IS DISTINCT FROM 'ordinal-1-5-unknown-v1'
 OR d->>'rounding' IS DISTINCT FROM 'half_up_once_two_decimal_places'
 OR d->>'unknown' IS DISTINCT FROM 'positive_weight_blocks_total_zero_weight_ignored_mandatory_separate'
 OR coalesce(btrim(d->>'title'),'')='' OR jsonb_typeof(d->'criteria') IS DISTINCT FROM 'array'
 OR jsonb_array_length(d->'criteria')=0 OR jsonb_typeof(d->'declared_engine') IS DISTINCT FROM 'object'
 OR d->'declared_engine'->>'execution_state' IS DISTINCT FROM 'unqualified'
 OR d->'declared_engine'->>'rating_contract' IS DISTINCT FROM 'ordinal-1-5-unknown-v1'
 OR coalesce(btrim(d->'declared_engine'->>'profile_reference'),'')='' THEN RETURN false; END IF;
 FOR c IN SELECT * FROM jsonb_array_elements(d->'criteria') LOOP
  IF NOT c ?& ARRAY['key','title','description','feature_kind','weight','levels','evidence_requirement','source_ids','mandatory']
  OR c-ARRAY['key','title','description','feature_kind','weight','levels','evidence_requirement','source_ids','mandatory']<>'{}'::jsonb
  OR c->>'key' !~ '^[a-z][a-z0-9_]{0,63}$' OR c->>'key'=ANY(keys)
  OR coalesce(btrim(c->>'title'),'')='' OR coalesce(btrim(c->>'description'),'')=''
  OR c->>'feature_kind' IS DISTINCT FROM 'job_requirement'
  OR lower((c->>'title')||' '||(c->>'description')) ~ '(giới tính|tôn giáo|chủng tộc|tình trạng hôn nhân|pregnancy|ethnicity|religion|marital status)'
  OR coalesce(btrim(c->>'evidence_requirement'),'')=''
  OR jsonb_typeof(c->'levels') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'levels')<>5
  OR jsonb_typeof(c->'source_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'source_ids')=0
  OR cv.rubric_decimal_v1(c->'weight')>100 THEN RETURN false; END IF;
  keys:=array_append(keys,c->>'key'); total:=total+cv.rubric_decimal_v1(c->'weight');
  expected:=array_append(expected,'SEMANTIC_REVIEW:'||(c->>'key'));
  descriptions:='{}'; levels:='{}'; prior:=NULL;
  FOR a IN SELECT * FROM jsonb_array_elements(c->'levels') ORDER BY (value->>'level')::integer LOOP
   IF NOT a ?& ARRAY['level','description','duration'] OR a-ARRAY['level','description','duration']<>'{}'::jsonb
   OR jsonb_typeof(a->'level') IS DISTINCT FROM 'number' OR (a->>'level') !~ '^[1-5]$'
   OR (a->>'level')::integer=ANY(levels) OR coalesce(btrim(a->>'description'),'')=''
   OR lower(regexp_replace(btrim(a->>'description'),'\s+',' ','g'))=ANY(descriptions) THEN RETURN false; END IF;
   levels:=array_append(levels,(a->>'level')::integer);
   descriptions:=array_append(descriptions,lower(regexp_replace(btrim(a->>'description'),'\s+',' ','g')));
   IF a->'duration'<>'null'::jsonb THEN
    i:=a->'duration';
    IF i->>'unit' IS DISTINCT FROM 'months' OR jsonb_typeof(i->'lower_closed') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(i->'upper_closed') IS DISTINCT FROM 'boolean'
    OR (i->'upper'='null'::jsonb AND (i->>'upper_closed')::boolean)
    OR (i->'upper'<>'null'::jsonb AND cv.rubric_decimal_v1(i->'lower')>=cv.rubric_decimal_v1(i->'upper')) THEN RETURN false; END IF;
    IF prior IS NOT NULL THEN
     IF prior->'upper'='null'::jsonb OR cv.rubric_decimal_v1(prior->'upper')>cv.rubric_decimal_v1(i->'lower')
     OR (cv.rubric_decimal_v1(prior->'upper')=cv.rubric_decimal_v1(i->'lower') AND (prior->>'upper_closed')::boolean AND (i->>'lower_closed')::boolean) THEN RETURN false; END IF;
     IF cv.rubric_decimal_v1(prior->'upper')<>cv.rubric_decimal_v1(i->'lower') OR NOT ((prior->>'upper_closed')::boolean OR (i->>'lower_closed')::boolean) THEN
      expected:=array_append(expected,'DURATION_GAP:'||(c->>'key')); END IF;
    END IF;
    prior:=i;
   ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(c->'levels') x WHERE x->'duration'<>'null'::jsonb) THEN RETURN false;
   END IF;
  END LOOP;
  IF c->'mandatory'<>'null'::jsonb AND NOT (
   (c->'mandatory'->>'kind'='evidence_present' AND (c->'mandatory')-'kind'='{}'::jsonb) OR
   (c->'mandatory'->>'kind'='minimum_level' AND jsonb_typeof(c->'mandatory'->'level')='number'
    AND c->'mandatory'->>'level' ~ '^[1-5]$' AND (c->'mandatory')-ARRAY['kind','level']='{}'::jsonb)) THEN RETURN false; END IF;
 END LOOP;
 IF total<>100 OR jsonb_typeof(d->'policy') IS DISTINCT FROM 'object'
 OR NOT d->'policy' ?& ARRAY['intervals','mandatory_fail','mandatory_unknown','weighted_unknown','missing_policy']
 OR d->'policy'->>'mandatory_fail' NOT IN ('loai','xem_xet')
 OR d->'policy'->>'mandatory_unknown' IS DISTINCT FROM 'pending'
 OR d->'policy'->>'weighted_unknown' IS DISTINCT FROM 'pending'
 OR d->'policy'->>'missing_policy' IS DISTINCT FROM 'pending'
 OR d->'policy'->>'precedence' IS DISTINCT FROM 'missing_policy_then_unknown_then_mandatory_fail_then_exact_interval'
 OR jsonb_typeof(d->'policy'->'intervals') IS DISTINCT FROM 'array'
 OR jsonb_array_length(d->'policy'->'intervals')=0 THEN RETURN false; END IF;
 prior:=NULL;
 FOR i IN SELECT * FROM jsonb_array_elements(d->'policy'->'intervals') LOOP
  IF cv.rubric_decimal_v1(i->'lower')<1 OR cv.rubric_decimal_v1(i->'upper')>5
  OR cv.rubric_decimal_v1(i->'lower')>=cv.rubric_decimal_v1(i->'upper')
  OR jsonb_typeof(i->'lower_closed') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(i->'upper_closed') IS DISTINCT FROM 'boolean'
  OR i->>'recommendation' NOT IN ('loai','xem_xet','tot') THEN RETURN false; END IF;
  IF prior IS NULL THEN
   IF cv.rubric_decimal_v1(i->'lower')<>1 OR NOT (i->>'lower_closed')::boolean THEN RETURN false; END IF;
  ELSIF cv.rubric_decimal_v1(prior->'upper')<>cv.rubric_decimal_v1(i->'lower') OR (prior->>'upper_closed')::boolean=(i->>'lower_closed')::boolean THEN RETURN false;
  END IF;
  labels:=array_append(labels,i->>'recommendation'); prior:=i;
 END LOOP;
 IF cv.rubric_decimal_v1(prior->'upper')<>5 OR NOT (prior->>'upper_closed')::boolean
 OR NOT labels @> ARRAY['loai','xem_xet','tot'] OR jsonb_typeof(warnings) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 SELECT coalesce(array_agg(value ORDER BY value),'{}') INTO acknowledged FROM jsonb_array_elements_text(warnings);
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),'{}') INTO expected FROM unnest(expected) x;
 RETURN acknowledged=expected;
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
   WHERE jsonb_typeof(body->f) IS DISTINCT FROM 'string') THEN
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

RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
