GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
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
 OR coalesce(cv.rubric_text_identity_v1(d->>'title'),'')='' OR jsonb_typeof(d->'criteria') IS DISTINCT FROM 'array'
 OR jsonb_array_length(d->'criteria')=0 OR jsonb_typeof(d->'declared_engine') IS DISTINCT FROM 'object'
 OR d->'declared_engine'->>'execution_state' IS DISTINCT FROM 'unqualified'
 OR d->'declared_engine'->>'rating_contract' IS DISTINCT FROM 'ordinal-1-5-unknown-v1'
 OR coalesce(btrim(d->'declared_engine'->>'profile_reference'),'')='' THEN RETURN false; END IF;
 FOR c IN SELECT * FROM jsonb_array_elements(d->'criteria') LOOP
  IF NOT c ?& ARRAY['key','title','description','feature_kind','weight','levels','evidence_requirement','source_ids','mandatory']
  OR c-ARRAY['key','title','description','feature_kind','weight','levels','evidence_requirement','source_ids','mandatory']<>'{}'::jsonb
  OR c->>'key' !~ '^[a-z][a-z0-9_]{0,63}$' OR c->>'key'=ANY(keys)
  OR coalesce(cv.rubric_text_identity_v1(c->>'title'),'')='' OR coalesce(cv.rubric_text_identity_v1(c->>'description'),'')=''
  OR c->>'feature_kind' IS DISTINCT FROM 'job_requirement'
  OR cv.rubric_text_identity_v1((c->>'title')||' '||(c->>'description')) ~ '(giới tính|tôn giáo|chủng tộc|tình trạng hôn nhân|pregnancy|ethnicity|religion|marital status)'
  OR coalesce(cv.rubric_text_identity_v1(c->>'evidence_requirement'),'')=''
  OR jsonb_typeof(c->'levels') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'levels')<>5
  OR jsonb_typeof(c->'source_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'source_ids')=0
  OR cv.rubric_decimal_v1(c->'weight')>100 THEN RETURN false; END IF;
  keys:=array_append(keys,c->>'key'); total:=total+cv.rubric_decimal_v1(c->'weight');
  expected:=array_append(expected,'SEMANTIC_REVIEW:'||(c->>'key'));
  descriptions:='{}'; levels:='{}'; prior:=NULL;
  FOR a IN SELECT * FROM jsonb_array_elements(c->'levels') ORDER BY (value->>'level')::integer LOOP
   IF NOT a ?& ARRAY['level','description','duration'] OR a-ARRAY['level','description','duration']<>'{}'::jsonb
   OR jsonb_typeof(a->'level') IS DISTINCT FROM 'number' OR (a->>'level') !~ '^[1-5]$'
   OR (a->>'level')::integer=ANY(levels) OR coalesce(cv.rubric_text_identity_v1(a->>'description'),'')=''
   OR cv.rubric_text_identity_v1(a->>'description')=ANY(descriptions) THEN RETURN false; END IF;
   levels:=array_append(levels,(a->>'level')::integer);
   descriptions:=array_append(descriptions,cv.rubric_text_identity_v1(a->>'description'));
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
CREATE OR REPLACE FUNCTION cv.rubric_approval_valid_v1(d jsonb,warnings jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
DECLARE c jsonb; feature_text text; term text;
BEGIN
 IF cv.rubric_approval_base_v1(d,warnings) IS DISTINCT FROM true THEN RETURN false; END IF;
 FOR c IN SELECT * FROM jsonb_array_elements(d->'criteria') LOOP
  feature_text:=cv.rubric_text_identity_v1((c->>'title')||' '||(c->>'description'));
  FOREACH term IN ARRAY ARRAY['giới tính','tôn giáo','chủng tộc','tình trạng hôn nhân',
   'pregnancy','ethnicity','religion','marital status','gender','select by race',
   'candidate race','candidate age','date of birth','tuổi ứng viên','ngày sinh',
   'sexual orientation','disability status'] LOOP
   IF strpos(feature_text,term)>0 THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 -- Literal declaration checks are bounded; mandatory semantic review remains.
 -- This is not a claim to detect every protected-trait proxy or ambiguous prose.
 RETURN true;
END $$;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.rubric_definition WHERE status='approved' AND
  cv.rubric_approval_valid_v1(definition,reviewed_warnings) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'RUBRIC_EXISTING_QUALITY_INVALID';
 END IF;
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
