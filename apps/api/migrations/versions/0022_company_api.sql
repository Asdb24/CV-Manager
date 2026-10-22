-- Forward only: preceding migration bytes and existing business values are preserved.

CREATE FUNCTION cv.company_comparison_v1(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path=pg_catalog,cv AS $$
 SELECT btrim(regexp_replace(normalize(casefold(normalize(value,NFKC)
 COLLATE pg_catalog.pg_unicode_fast),NFKC),'[[:space:]]+',' ','g'))
$$;
REVOKE ALL ON FUNCTION cv.company_comparison_v1(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv.company_comparison_v1(text) TO cv_guard,cv_runtime;

ALTER TABLE cv.company ADD COLUMN office_location text,
 ADD COLUMN contact_email text, ADD COLUMN contact_phone text,
 ADD COLUMN recruiter_owner_id uuid,
 ADD COLUMN name_comparison text COLLATE "C" GENERATED ALWAYS AS (cv.company_comparison_v1(name)) STORED,
 ADD COLUMN location_comparison text COLLATE "C" GENERATED ALWAYS AS (cv.company_comparison_v1(office_location)) STORED,
 ADD CONSTRAINT company_recruiter_owner_fk FOREIGN KEY(tenant_id,recruiter_owner_id)
 REFERENCES cv.membership(tenant_id,user_id);

CREATE INDEX company_active_comparison_name ON cv.company(tenant_id,name_comparison,id)
 WHERE removed_at IS NULL;

CREATE TABLE cv.company_change (
 tenant_id uuid NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), company_id uuid NOT NULL,
 actor_id uuid NOT NULL, purpose_id uuid NOT NULL, operation_key uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('create','update','archive')),
 before_record jsonb, after_record jsonb NOT NULL CHECK(jsonb_typeof(after_record)='object'),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id) REFERENCES cv.company(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,purpose_id) REFERENCES cv.policy_version(tenant_id,id),
 UNIQUE(tenant_id,actor_id,purpose_id,action,operation_key)
);
ALTER TABLE cv.company_change ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.company_change FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.company_change TO cv_guard USING(true) WITH CHECK(true);
CREATE POLICY staff ON cv.company_change TO cv_runtime USING(cv.tenant_allowed(tenant_id));
GRANT SELECT ON cv.company_change TO cv_runtime;
GRANT SELECT,INSERT ON cv.company_change TO cv_guard;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.company_change
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.company_authorize(purpose uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; BEGIN
 a:=cv.auth_current(); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 PERFORM cv.require_authority(t,false);
 PERFORM 1 FROM cv.purpose_grant WHERE (tenant_id,user_id,purpose_id)=(t,u,purpose) AND active;
 IF NOT FOUND OR NOT cv.policy_live(t,purpose,'purpose') THEN
  RAISE EXCEPTION 'COMPANY_ACCESS_DENIED' USING ERRCODE='P0702'; END IF;
 PERFORM cv.register_obligation('purpose',t,u,purpose);
 RETURN jsonb_build_object('tenant_id',t,'user_id',u);
END $$;

CREATE FUNCTION cv.company_record_json(c cv.company) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',c.id,'name',c.name,'office_location',c.office_location,
 'contact_email',c.contact_email,'contact_phone',c.contact_phone,
 'recruiter_owner_id',c.recruiter_owner_id,'revision',c.revision,'archived_at',c.removed_at)
$$;

CREATE FUNCTION cv.company_write_v1(op text,target uuid,expected integer,purpose uuid,
 key uuid,body jsonb,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; result uuid; old cv.company; changed cv.company;
 fingerprint cv.digest; owner uuid; label text; value text; cap integer; replay boolean:=false;
BEGIN
 a:=cv.company_authorize(purpose); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 IF op IS NULL OR op NOT IN ('create','update','archive') OR key IS NULL
 OR (op='create' AND (target IS NOT NULL OR expected IS NOT NULL))
 OR (op<>'create' AND (target IS NULL OR expected IS NULL OR expected<=0)) THEN
  RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701'; END IF;
 IF jsonb_typeof(body) IS DISTINCT FROM 'object' OR jsonb_typeof(bounds) IS DISTINCT FROM 'object'
 OR NOT bounds ?& ARRAY['company_name_characters','company_location_characters',
 'company_email_characters','company_phone_characters'] THEN
  RAISE EXCEPTION 'COMPANY_CONFIGURATION_INVALID' USING ERRCODE='P0707'; END IF;
 IF op='archive' THEN
  IF body<>'{}'::jsonb THEN RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701'; END IF;
 ELSE
  IF (body - ARRAY['name','office_location','contact_email','contact_phone','recruiter_owner_id'])<>'{}'::jsonb
  OR jsonb_typeof(body->'name') IS DISTINCT FROM 'string' OR btrim(body->>'name')='' THEN
   RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701'; END IF;
  FOR label IN SELECT unnest(ARRAY['office_location','contact_email','contact_phone','recruiter_owner_id']) LOOP
   IF body ? label AND jsonb_typeof(body->label) NOT IN ('string','null') THEN
    RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701'; END IF;
  END LOOP;
  FOR label,value,cap IN SELECT * FROM (VALUES
   ('name',body->>'name',(bounds->>'company_name_characters')::integer),
   ('office_location',body->>'office_location',(bounds->>'company_location_characters')::integer),
   ('contact_email',body->>'contact_email',(bounds->>'company_email_characters')::integer),
   ('contact_phone',body->>'contact_phone',(bounds->>'company_phone_characters')::integer)) AS fields(k,v,n)
  LOOP
   IF cap IS NULL OR cap<=0 THEN RAISE EXCEPTION 'COMPANY_CONFIGURATION_INVALID' USING ERRCODE='P0707'; END IF;
   IF value IS NOT NULL AND (char_length(value)>cap OR btrim(value)='' OR value ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701'; END IF;
  END LOOP;
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('version','company-api-v1',
  'company_id',target,'expected_revision',expected,'body',body));
 BEGIN
  result:=cv.command_begin(t,purpose,'company.'||op,key,fingerprint);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN
   RAISE EXCEPTION 'COMPANY_IDEMPOTENCY_CONFLICT' USING ERRCODE='P0705'; END IF;
  RAISE;
 END;
 IF result IS NOT NULL THEN
  SELECT * INTO changed FROM cv.company WHERE (tenant_id,id)=(t,result);
  IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_NOT_FOUND' USING ERRCODE='P0708'; END IF;
  RETURN jsonb_build_object('company',cv.company_record_json(changed),'replayed',true);
 END IF;
 IF op='create' THEN
  owner:=COALESCE((body->>'recruiter_owner_id')::uuid,u);
 ELSE
  SELECT * INTO old FROM cv.company WHERE (tenant_id,id)=(t,target) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_NOT_FOUND' USING ERRCODE='P0708'; END IF;
  IF old.revision<>expected THEN RAISE EXCEPTION 'COMPANY_REVISION_CONFLICT' USING ERRCODE='P0703'; END IF;
  IF old.removed_at IS NOT NULL THEN RAISE EXCEPTION 'COMPANY_ARCHIVED' USING ERRCODE='P0709'; END IF;
  owner:=COALESCE((body->>'recruiter_owner_id')::uuid,old.recruiter_owner_id,u);
 END IF;
 IF op IN ('create','update') THEN
  PERFORM 1 FROM cv.membership m JOIN cv.staff_user s ON (s.tenant_id,s.id)=(m.tenant_id,m.user_id)
  WHERE (m.tenant_id,m.user_id)=(t,owner) AND m.active AND s.active
  AND m.role IN ('admin','recruiter') FOR SHARE OF m,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_OWNER_INVALID' USING ERRCODE='P0704'; END IF;
 END IF;
 IF op='create' THEN
  result:=gen_random_uuid();
  INSERT INTO cv.company(tenant_id,id,name,office_location,contact_email,contact_phone,recruiter_owner_id,revision)
  VALUES(t,result,body->>'name',body->>'office_location',body->>'contact_email',body->>'contact_phone',owner,1)
  RETURNING * INTO changed;
 ELSIF op='update' THEN
  UPDATE cv.company SET name=body->>'name',office_location=body->>'office_location',
   contact_email=body->>'contact_email',contact_phone=body->>'contact_phone',recruiter_owner_id=owner,
   revision=revision+1 WHERE (tenant_id,id)=(t,target) RETURNING * INTO changed;
  result:=target;
 ELSE
  PERFORM 1 FROM cv.position WHERE (tenant_id,company_id)=(t,target) AND removed_at IS NULL FOR SHARE;
  IF FOUND THEN RAISE EXCEPTION 'COMPANY_ACTIVE_POSITIONS' USING ERRCODE='P0710'; END IF;
  UPDATE cv.company SET removed_at=clock_timestamp(),revision=revision+1
   WHERE (tenant_id,id)=(t,target) RETURNING * INTO changed;
  result:=target;
 END IF;
 INSERT INTO cv.company_change(tenant_id,company_id,actor_id,purpose_id,operation_key,action,before_record,after_record)
 VALUES(t,result,u,purpose,key,op,CASE WHEN op='create' THEN NULL ELSE cv.company_record_json(old) END,
  cv.company_record_json(changed));
 PERFORM cv.command_finish(t,purpose,'company.'||op,key,fingerprint,NULL,result);
 RETURN jsonb_build_object('company',cv.company_record_json(changed),'replayed',replay);
END $$;

CREATE FUNCTION cv.position_company_active() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF NEW.removed_at IS NULL THEN
  PERFORM 1 FROM cv.company WHERE (tenant_id,id)=(NEW.tenant_id,NEW.company_id)
   AND removed_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_ARCHIVED_OR_UNKNOWN' USING ERRCODE='P0710'; END IF;
 END IF;
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION cv.company_authorize(uuid),cv.company_record_json(cv.company),
 cv.company_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb),cv.position_company_active() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv.company_authorize(uuid),cv.company_record_json(cv.company),
 cv.company_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb) TO cv_runtime;
RESET ROLE;
CREATE TRIGGER company_active_parent BEFORE INSERT OR UPDATE ON cv.position
 FOR EACH ROW EXECUTE FUNCTION cv.position_company_active();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;

