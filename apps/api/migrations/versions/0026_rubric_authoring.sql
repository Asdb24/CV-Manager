-- Legacy rubric_version/evaluation enforce their original 0-4 engine contract.
-- Authoring is a separate aggregate until a qualified new engine can consume it.
CREATE TABLE cv.job_source_version (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), position_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0), previous_id uuid,
 title text NOT NULL CHECK(btrim(title)<>''), content text NOT NULL CHECK(btrim(content)<>''),
 provenance text NOT NULL CHECK(btrim(provenance)<>''), license text NOT NULL CHECK(btrim(license)<>''),
 status text NOT NULL CHECK(status IN ('draft','approved')), author_id uuid NOT NULL,
 approved_by uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 definition_digest cv.digest NOT NULL,
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,position_id,id), UNIQUE(tenant_id,position_id,version),
 FOREIGN KEY(tenant_id,position_id) REFERENCES cv.position(tenant_id,id),
 FOREIGN KEY(tenant_id,position_id,previous_id) REFERENCES cv.job_source_version(tenant_id,position_id,id),
 FOREIGN KEY(tenant_id,author_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,approved_by) REFERENCES cv.membership(tenant_id,user_id),
 CHECK((status='draft' AND approved_by IS NULL) OR (status='approved' AND approved_by=author_id))
);
CREATE TABLE cv.recommendation_policy_version (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), position_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0), definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
 definition_digest cv.digest NOT NULL, status text NOT NULL CHECK(status IN ('draft','approved')),
 author_id uuid NOT NULL, approved_by uuid,
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,position_id,id), UNIQUE(tenant_id,position_id,version),
 FOREIGN KEY(tenant_id,position_id) REFERENCES cv.position(tenant_id,id),
 FOREIGN KEY(tenant_id,author_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,approved_by) REFERENCES cv.membership(tenant_id,user_id),
 CHECK((status='draft' AND approved_by IS NULL) OR (status='approved' AND approved_by=author_id))
);
CREATE TABLE cv.rubric_definition (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), position_id uuid NOT NULL,
 version integer NOT NULL CHECK(version>0), previous_id uuid, jd_id uuid NOT NULL, policy_id uuid,
 definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'), definition_digest cv.digest NOT NULL,
 reviewed_warnings jsonb NOT NULL CHECK(jsonb_typeof(reviewed_warnings)='array'),
 status text NOT NULL CHECK(status IN ('draft','approved')), author_id uuid NOT NULL, approved_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,position_id,id), UNIQUE(tenant_id,position_id,version),
 FOREIGN KEY(tenant_id,position_id) REFERENCES cv.position(tenant_id,id),
 FOREIGN KEY(tenant_id,position_id,jd_id) REFERENCES cv.jd_version(tenant_id,position_id,id),
 FOREIGN KEY(tenant_id,position_id,policy_id) REFERENCES cv.recommendation_policy_version(tenant_id,position_id,id),
 FOREIGN KEY(tenant_id,position_id,previous_id) REFERENCES cv.rubric_definition(tenant_id,position_id,id),
 FOREIGN KEY(tenant_id,author_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,approved_by) REFERENCES cv.membership(tenant_id,user_id),
 CHECK((status='draft' AND approved_by IS NULL) OR (status='approved' AND approved_by=author_id)),
 CHECK(definition->>'calculation'='ordinal-1-5-unknown-v1'),
 CHECK(definition->>'rounding'='half_up_once_two_decimal_places'),
 CHECK((definition->>'jd_id')::uuid=jd_id)
);
CREATE TABLE cv.rubric_source_reference (
 tenant_id uuid NOT NULL, position_id uuid NOT NULL, rubric_id uuid NOT NULL, source_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,rubric_id,source_id),
 FOREIGN KEY(tenant_id,position_id,rubric_id) REFERENCES cv.rubric_definition(tenant_id,position_id,id),
 FOREIGN KEY(tenant_id,position_id,source_id) REFERENCES cv.job_source_version(tenant_id,position_id,id)
);
ALTER TABLE cv.position ADD COLUMN current_rubric_definition_id uuid,
 ADD CONSTRAINT position_rubric_definition_fk FOREIGN KEY(tenant_id,id,current_rubric_definition_id)
 REFERENCES cv.rubric_definition(tenant_id,position_id,id);
-- Empty here. Only a future reviewed qualification owner may admit records using
-- migration/operator authority; cv_runtime and cv_guard have no INSERT privilege.
CREATE TABLE cv.qualified_rubric_engine (
 tenant_id uuid NOT NULL REFERENCES cv.agency(id), id uuid NOT NULL,
 profile_reference text NOT NULL CHECK(btrim(profile_reference)<>''),
 rating_contract text NOT NULL CHECK(rating_contract='ordinal-1-5-unknown-v1'),
 definition_digest cv.digest NOT NULL, qualification_manifest cv.digest NOT NULL,
 qualification_owner text NOT NULL CHECK(btrim(qualification_owner)<>''),
 PRIMARY KEY(tenant_id,id)
);
CREATE TABLE cv.rubric_engine_activation (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), position_id uuid NOT NULL,
 rubric_id uuid NOT NULL, qualified_engine_id uuid NOT NULL, actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,position_id,rubric_id) REFERENCES cv.rubric_definition(tenant_id,position_id,id),
 FOREIGN KEY(tenant_id,qualified_engine_id) REFERENCES cv.qualified_rubric_engine(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE TABLE cv.rubric_change (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), position_id uuid NOT NULL,
 actor_id uuid NOT NULL, purpose_id uuid NOT NULL, operation_key uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('source','definition','activation')), result_id uuid NOT NULL,
 position_revision integer NOT NULL, observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,actor_id,purpose_id,action,operation_key),
 FOREIGN KEY(tenant_id,position_id) REFERENCES cv.position(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,purpose_id) REFERENCES cv.policy_version(tenant_id,id)
);
DO $$ DECLARE n text; BEGIN
 FOR n IN SELECT unnest(ARRAY['job_source_version','recommendation_policy_version','rubric_definition',
 'rubric_source_reference','qualified_rubric_engine','rubric_engine_activation','rubric_change']) LOOP
  EXECUTE format('ALTER TABLE cv.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('ALTER TABLE cv.%I FORCE ROW LEVEL SECURITY',n);
  EXECUTE format('CREATE POLICY guard ON cv.%I TO cv_guard USING(true) WITH CHECK(true)',n);
  EXECUTE format('CREATE POLICY staff ON cv.%I TO cv_runtime USING(cv.tenant_allowed(tenant_id))',n);
  EXECUTE format('GRANT SELECT ON cv.%I TO cv_runtime,cv_guard',n);
  IF n<>'qualified_rubric_engine' THEN EXECUTE format('GRANT INSERT ON cv.%I TO cv_guard',n); END IF;
  EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.%I FOR EACH ROW EXECUTE FUNCTION cv.immutable_row()',n);
  EXECUTE format('CREATE CONSTRAINT TRIGGER final_auth AFTER INSERT ON cv.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cv.final_authority_check()',n);
 END LOOP;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
CREATE FUNCTION cv.rubric_decimal_v1(value jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jsonb_typeof(value) IS DISTINCT FROM 'string' OR (value#>>'{}') !~ '^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$' THEN
  RAISE EXCEPTION 'RUBRIC_INPUT_INVALID' USING ERRCODE='P1001'; END IF;
 RETURN (value#>>'{}')::numeric;
END $$;

CREATE OR REPLACE FUNCTION cv.position_record_json(p cv.position) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',p.id,'company_id',p.company_id,'title',p.title,
 'revision',p.revision,'archived_at',p.removed_at,'current_jd_id',p.current_jd_id,
 'readiness',jsonb_build_object('authored_requirements',CASE WHEN p.current_jd_id IS NULL THEN 'absent'
 ELSE coalesce((SELECT status FROM cv.jd_version WHERE (tenant_id,id)=(p.tenant_id,p.current_jd_id)),
 'legacy_unclassified') END,'rubric_id',r.id,'recommendation_policy_id',r.policy_id,
 'rating_contract','ordinal-1-5-unknown-v1','rubric_binding',CASE WHEN r.id IS NULL THEN 'unbound'
 ELSE 'defined_unqualified' END,'ai_execution','unavailable','total_out_of_5',NULL))
 FROM (SELECT 1) anchor LEFT JOIN cv.rubric_definition r ON
 (r.tenant_id,r.position_id,r.id,r.jd_id,r.status)=
 (p.tenant_id,p.id,p.current_rubric_definition_id,p.current_jd_id,'approved')
$$;

CREATE FUNCTION cv.rubric_approval_valid_v1(d jsonb,warnings jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
DECLARE c jsonb; a jsonb; i jsonb; prior jsonb; total numeric:=0; labels text[]:='{}';
 keys text[]:='{}'; descriptions text[]; levels integer[]; acknowledged text[]:='{}'; expected text[]:='{}';
BEGIN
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
   (c->'mandatory'->>'kind'='evidence_present' AND c->'mandatory'-'kind'='{}'::jsonb) OR
   (c->'mandatory'->>'kind'='minimum_level' AND jsonb_typeof(c->'mandatory'->'level')='number'
    AND c->'mandatory'->>'level' ~ '^[1-5]$' AND c->'mandatory'-ARRAY['kind','level']='{}'::jsonb)) THEN RETURN false; END IF;
 END LOOP;
 IF total<>100 OR jsonb_typeof(d->'policy') IS DISTINCT FROM 'object'
 OR NOT d->'policy' ?& ARRAY['intervals','mandatory_fail','mandatory_unknown','weighted_unknown','missing_policy']
 OR d->'policy'->>'mandatory_fail' NOT IN ('loai','xem_xet')
 OR d->'policy'->>'mandatory_unknown' IS DISTINCT FROM 'pending'
 OR d->'policy'->>'weighted_unknown' IS DISTINCT FROM 'pending'
 OR d->'policy'->>'missing_policy' IS DISTINCT FROM 'pending'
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

CREATE FUNCTION cv.rubric_write_v1(op text,parent uuid,target uuid,expected integer,purpose uuid,
 key uuid,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; c cv.company; p cv.position; existing uuid; result uuid;
 d jsonb; item jsonb; source_id uuid; previous uuid; last_id uuid; n integer; policy uuid;
 fingerprint cv.digest; requested_status text;
BEGIN
 a:=cv.company_authorize(purpose); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 IF op IS NULL OR op NOT IN ('source','definition') OR expected IS NULL OR expected<=0
 OR parent IS NULL OR target IS NULL OR key IS NULL OR jsonb_typeof(body) IS DISTINCT FROM 'object'
 OR body->>'status' NOT IN ('draft','approved') THEN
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
  INSERT INTO cv.rubric_source_reference SELECT DISTINCT t,target,result,value::uuid
   FROM jsonb_array_elements(d->'criteria') c CROSS JOIN LATERAL jsonb_array_elements_text(c->'source_ids');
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

CREATE FUNCTION cv.rubric_activation_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,cv AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM cv.rubric_definition r JOIN cv.qualified_rubric_engine q ON q.tenant_id=r.tenant_id
  WHERE (r.tenant_id,r.position_id,r.id)=(NEW.tenant_id,NEW.position_id,NEW.rubric_id)
  AND q.id=NEW.qualified_engine_id AND r.status='approved'
  AND r.definition->'declared_engine'->>'profile_reference'=q.profile_reference
  AND r.definition->>'calculation'=q.rating_contract) THEN
  RAISE EXCEPTION 'RUBRIC_ENGINE_UNQUALIFIED' USING ERRCODE='P1006'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION cv.rubric_decimal_v1(jsonb),cv.rubric_approval_valid_v1(jsonb,jsonb),
 cv.rubric_write_v1(text,uuid,uuid,integer,uuid,uuid,jsonb),cv.rubric_activation_guard_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv.rubric_write_v1(text,uuid,uuid,integer,uuid,uuid,jsonb) TO cv_runtime;
RESET ROLE;
CREATE TRIGGER qualified_activation BEFORE INSERT ON cv.rubric_engine_activation
 FOR EACH ROW EXECUTE FUNCTION cv.rubric_activation_guard_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
