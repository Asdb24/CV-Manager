GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
CREATE FUNCTION cv.position_reference_date_v1(v jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog,cv AS $$
DECLARE value text; parsed date;
BEGIN
 IF v='null'::jsonb THEN RETURN true; END IF;
 IF jsonb_typeof(v) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
 value:=v#>>'{}';
 IF value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN false; END IF;
 BEGIN parsed:=value::date;
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
 END;
 RETURN isfinite(parsed) AND parsed BETWEEN date '0001-01-01' AND date '9999-12-31'
  AND to_char(parsed,'YYYY-MM-DD')=value;
END $$;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.jd_version WHERE reference_date IS NOT NULL AND
  (NOT isfinite(reference_date) OR reference_date NOT BETWEEN date '0001-01-01' AND date '9999-12-31')) THEN
  RAISE EXCEPTION 'JD_EXISTING_REFERENCE_DATE_INVALID';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION cv.position_write_v1(op text,parent uuid,target uuid,expected integer,purpose uuid,
 key uuid,body jsonb,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; result uuid; existing uuid; old cv.position; changed cv.position;
 j cv.jd_version; fingerprint cv.digest; label text; value text; cap integer; c cv.company;
BEGIN
 a:=cv.company_authorize(purpose); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 IF op IS NULL OR op NOT IN ('create','edit','archive','jd') OR key IS NULL OR parent IS NULL
 OR (op='create' AND (target IS NOT NULL OR expected IS NOT NULL))
 OR (op<>'create' AND (target IS NULL OR expected IS NULL OR expected<=0))
 OR jsonb_typeof(body) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'POSITION_INPUT_INVALID' USING ERRCODE='P0901'; END IF;
 IF jsonb_typeof(bounds) IS DISTINCT FROM 'object' OR NOT bounds ?& ARRAY[
 'position_title_characters','jd_content_characters','jd_source_characters'] THEN
  RAISE EXCEPTION 'POSITION_CONFIGURATION_INVALID' USING ERRCODE='P0907'; END IF;
 FOR label,value,cap IN SELECT * FROM (VALUES
  ('title',body->>'title',(bounds->>'position_title_characters')::integer),
  ('content',body->>'content',(bounds->>'jd_content_characters')::integer),
  ('source',body->>'source',(bounds->>'jd_source_characters')::integer)) AS fields(k,v,n)
 LOOP
  IF cap IS NULL OR cap<=0 THEN
   RAISE EXCEPTION 'POSITION_CONFIGURATION_INVALID' USING ERRCODE='P0907'; END IF;
  IF value IS NOT NULL AND (char_length(value)>cap OR btrim(value,E' \n\t')='' OR
   (CASE WHEN label='content' THEN translate(value,E'\n\t','') ELSE value END) ~ '[[:cntrl:]]') THEN
   RAISE EXCEPTION 'POSITION_INPUT_INVALID' USING ERRCODE='P0901'; END IF;
 END LOOP;
 IF op IN ('create','edit') THEN
  IF body-ARRAY['title']<>'{}'::jsonb OR jsonb_typeof(body->'title') IS DISTINCT FROM 'string'
  OR btrim(body->>'title')='' THEN
   RAISE EXCEPTION 'POSITION_INPUT_INVALID' USING ERRCODE='P0901'; END IF;
 ELSIF op='archive' THEN
  IF body<>'{}'::jsonb THEN RAISE EXCEPTION 'POSITION_INPUT_INVALID' USING ERRCODE='P0901'; END IF;
 ELSE
  IF body-ARRAY['content','source','status','reference_date','previous_jd_id']<>'{}'::jsonb
  OR NOT body ?& ARRAY['content','source','status','reference_date','previous_jd_id']
  OR jsonb_typeof(body->'content') IS DISTINCT FROM 'string'
  OR jsonb_typeof(body->'source') IS DISTINCT FROM 'string'
  OR jsonb_typeof(body->'status') IS DISTINCT FROM 'string'
  OR body->>'status' NOT IN ('draft','approved')
  OR jsonb_typeof(body->'reference_date') NOT IN ('string','null')
  OR jsonb_typeof(body->'previous_jd_id') NOT IN ('string','null') THEN
   RAISE EXCEPTION 'POSITION_INPUT_INVALID' USING ERRCODE='P0901'; END IF;
 END IF;
 IF op='jd' AND cv.position_reference_date_v1(body->'reference_date') IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'POSITION_INPUT_INVALID' USING ERRCODE='P0901'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('version','position-api-v1',
 'company_id',parent,'position_id',target,'expected_revision',expected,'body',body));
 BEGIN
  existing:=cv.command_begin(t,purpose,'position.'||op,key,fingerprint);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN
   RAISE EXCEPTION 'POSITION_IDEMPOTENCY_CONFLICT' USING ERRCODE='P0905'; END IF;
  RAISE;
 END;
 IF existing IS NOT NULL THEN
  IF op='jd' THEN
   SELECT * INTO j FROM cv.jd_version WHERE (tenant_id,id)=(t,existing);
   SELECT * INTO changed FROM cv.position WHERE (tenant_id,id,company_id)=(t,j.position_id,parent);
  ELSE
   SELECT * INTO changed FROM cv.position WHERE (tenant_id,id,company_id)=(t,existing,parent);
  END IF;
  IF changed.id IS NULL THEN RAISE EXCEPTION 'POSITION_NOT_FOUND' USING ERRCODE='P0908'; END IF;
  RETURN jsonb_build_object('position',cv.position_record_json(changed),'jd',
   CASE WHEN op='jd' THEN cv.jd_record_json(j) ELSE NULL END,'replayed',true);
 END IF;
 -- Same parent-before-child lock order as company archive. Locks last through final authorization.
 SELECT * INTO c FROM cv.company WHERE (tenant_id,id)=(t,parent) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'POSITION_PARENT_NOT_FOUND' USING ERRCODE='P0910'; END IF;
 IF c.removed_at IS NOT NULL THEN RAISE EXCEPTION 'POSITION_PARENT_ARCHIVED' USING ERRCODE='P0911'; END IF;
 IF op<>'create' THEN
  SELECT * INTO old FROM cv.position WHERE (tenant_id,id,company_id)=(t,target,parent) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'POSITION_NOT_FOUND' USING ERRCODE='P0908'; END IF;
  IF old.revision<>expected THEN RAISE EXCEPTION 'POSITION_REVISION_CONFLICT' USING ERRCODE='P0903'; END IF;
  IF old.removed_at IS NOT NULL THEN RAISE EXCEPTION 'POSITION_ARCHIVED' USING ERRCODE='P0909'; END IF;
 END IF;
 IF op='create' THEN
  result:=gen_random_uuid();
  INSERT INTO cv.position(tenant_id,id,company_id,title,revision)
   VALUES(t,result,parent,body->>'title',1) RETURNING * INTO changed;
 ELSIF op='edit' THEN
  UPDATE cv.position SET title=body->>'title',revision=revision+1
   WHERE (tenant_id,id)=(t,target) RETURNING * INTO changed;
  result:=target;
 ELSIF op='archive' THEN
  UPDATE cv.position SET removed_at=clock_timestamp(),revision=revision+1
   WHERE (tenant_id,id)=(t,target) RETURNING * INTO changed;
  result:=target;
 ELSE
  IF (body->>'previous_jd_id')::uuid IS DISTINCT FROM old.current_jd_id THEN
   RAISE EXCEPTION 'JD_LINEAGE_CONFLICT' USING ERRCODE='P0912'; END IF;
  result:=gen_random_uuid();
  INSERT INTO cv.jd_version(tenant_id,id,position_id,version,content,content_digest,author_id,
    source,status,approved_by,reference_date,previous_jd_id,definition_digest)
  SELECT t,result,target,coalesce(max(version),0)+1,body->>'content',
   cv.canonical_digest_v1(to_jsonb(body->>'content')),u,body->>'source',body->>'status',
   CASE WHEN body->>'status'='approved' THEN u ELSE NULL END,(body->>'reference_date')::date,
   (body->>'previous_jd_id')::uuid,cv.canonical_digest_v1(jsonb_build_object(
    'format','jd-authored-v1','content',body->>'content','source',body->>'source',
    'reference_date',body->'reference_date','status',body->>'status'))
  FROM cv.jd_version WHERE (tenant_id,position_id)=(t,target) RETURNING * INTO j;
  UPDATE cv.position SET current_jd_id=result,revision=revision+1
   WHERE (tenant_id,id)=(t,target) RETURNING * INTO changed;
 END IF;
 INSERT INTO cv.position_change(tenant_id,position_id,actor_id,purpose_id,operation_key,action,
  jd_id,before_record,after_record) VALUES(t,changed.id,u,purpose,key,op,
  CASE WHEN op='jd' THEN result ELSE NULL END,
  CASE WHEN op='create' THEN NULL ELSE cv.position_record_json(old) END,cv.position_record_json(changed));
 PERFORM cv.command_finish(t,purpose,'position.'||op,key,fingerprint,NULL,result);
 RETURN jsonb_build_object('position',cv.position_record_json(changed),'jd',
  CASE WHEN op='jd' THEN cv.jd_record_json(j) ELSE NULL END,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION cv.position_reference_date_v1(jsonb) FROM PUBLIC;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
