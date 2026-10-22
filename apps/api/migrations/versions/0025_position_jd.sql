-- Additive metadata. NULL marks legacy attribution; no historical approval is invented.
ALTER TABLE cv.jd_version ADD COLUMN source text,
 ADD COLUMN status text CHECK(status IN ('draft','approved')),
 ADD COLUMN approved_by uuid, ADD COLUMN reference_date date,
 ADD COLUMN previous_jd_id uuid, ADD COLUMN definition_digest cv.digest,
 ADD CONSTRAINT jd_approver_fk FOREIGN KEY(tenant_id,approved_by)
 REFERENCES cv.membership(tenant_id,user_id),
 ADD CONSTRAINT jd_previous_fk FOREIGN KEY(tenant_id,position_id,previous_jd_id)
 REFERENCES cv.jd_version(tenant_id,position_id,id),
 ADD CONSTRAINT jd_authored_shape CHECK(status IS NULL OR
 (source IS NOT NULL AND btrim(source)<>'' AND btrim(content)<>'' AND definition_digest IS NOT NULL
 AND ((status='draft' AND approved_by IS NULL) OR
      (status='approved' AND approved_by IS NOT NULL AND approved_by=author_id))));
ALTER TABLE cv.position ADD COLUMN current_jd_id uuid,
 ADD COLUMN title_comparison text COLLATE "C" GENERATED ALWAYS AS
 (cv.company_comparison_v1(title)) STORED,
 ADD CONSTRAINT position_current_jd_fk FOREIGN KEY(tenant_id,id,current_jd_id)
 REFERENCES cv.jd_version(tenant_id,position_id,id);
CREATE INDEX position_active_company_page ON cv.position(tenant_id,company_id,id)
 WHERE removed_at IS NULL;

CREATE TABLE cv.position_change (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), position_id uuid NOT NULL,
 actor_id uuid NOT NULL, purpose_id uuid NOT NULL, operation_key uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('create','edit','archive','jd')),
 jd_id uuid, before_record jsonb, after_record jsonb NOT NULL CHECK(jsonb_typeof(after_record)='object'),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,position_id) REFERENCES cv.position(tenant_id,id),
 FOREIGN KEY(tenant_id,position_id,jd_id) REFERENCES cv.jd_version(tenant_id,position_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,purpose_id) REFERENCES cv.policy_version(tenant_id,id),
 UNIQUE(tenant_id,actor_id,purpose_id,action,operation_key)
);
ALTER TABLE cv.position_change ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.position_change FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.position_change TO cv_guard USING(true) WITH CHECK(true);
CREATE POLICY staff ON cv.position_change TO cv_runtime USING(cv.tenant_allowed(tenant_id));
GRANT SELECT ON cv.position_change TO cv_runtime;
GRANT SELECT,INSERT ON cv.position_change TO cv_guard;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.position_change
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.position_record_json(p cv.position) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',p.id,'company_id',p.company_id,'title',p.title,
 'revision',p.revision,'archived_at',p.removed_at,'current_jd_id',p.current_jd_id,
 'readiness',jsonb_build_object('authored_requirements',CASE WHEN p.current_jd_id IS NULL THEN 'absent'
 ELSE coalesce((SELECT status FROM cv.jd_version WHERE (tenant_id,id)=(p.tenant_id,p.current_jd_id)),
 'legacy_unclassified') END,'rubric_id',NULL,'recommendation_policy_id',NULL,
 'rating_contract','ordinal-1-5-unknown-v1','rubric_binding','unbound',
 'ai_execution','unavailable','total_out_of_5',NULL))
$$;

CREATE FUNCTION cv.jd_record_json(j cv.jd_version) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',j.id,'position_id',j.position_id,'version',j.version,
 'content',j.content,'content_digest',j.content_digest,'definition_digest',j.definition_digest,
 'author_id',j.author_id,'created_at',j.created_at,'source',j.source,'status',j.status,
 'approved_by',j.approved_by,'reference_date',j.reference_date,'previous_jd_id',j.previous_jd_id)
$$;

CREATE FUNCTION cv.position_write_v1(op text,parent uuid,target uuid,expected integer,purpose uuid,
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

REVOKE ALL ON FUNCTION cv.position_record_json(cv.position),cv.jd_record_json(cv.jd_version),
 cv.position_write_v1(text,uuid,uuid,integer,uuid,uuid,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv.position_record_json(cv.position),cv.jd_record_json(cv.jd_version),
 cv.position_write_v1(text,uuid,uuid,integer,uuid,uuid,jsonb,jsonb) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
