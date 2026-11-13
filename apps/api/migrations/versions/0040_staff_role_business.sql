-- Forward-only role authority. Historical rows, receipts and policy JSON stay intact.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';END IF;
END $$;
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Fixed source-owned lock order, held until the migration transaction ends.
-- SHARE ROW EXCLUSIVE blocks INSERT/UPDATE/DELETE (including a second context)
-- throughout validation and backfill. The runner's validated lock_timeout applies;
-- timeout aborts this transaction without retry, partial cutover or data repair.
LOCK TABLE cv.candidate,cv.candidate_assertion,cv.candidate_change,
 cv.candidate_command,cv.candidate_context,cv.candidate_normalization,
 cv.contact_revision,cv.policy_version,cv.privacy_scope IN SHARE ROW EXCLUSIVE MODE;

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.candidate_context GROUP BY tenant_id,candidate_id HAVING count(*)>1) THEN
  RAISE EXCEPTION 'ROLE_UPGRADE_AMBIGUOUS_CANDIDATE_CONTEXT' USING ERRCODE='PR001'; END IF;
 IF EXISTS(SELECT 1 FROM cv.candidate_context c
 LEFT JOIN cv.privacy_scope s ON (s.tenant_id,s.id,s.candidate_id)=(c.tenant_id,c.scope_id,c.candidate_id)
 LEFT JOIN cv.candidate_assertion a ON (a.tenant_id,a.scope_id)=(c.tenant_id,c.scope_id)
 LEFT JOIN cv.contact_revision r ON (r.tenant_id,r.scope_id,r.id)=(a.tenant_id,a.scope_id,a.contact_id)
 LEFT JOIN cv.candidate_normalization n ON (n.tenant_id,n.scope_id,n.contact_id)=(a.tenant_id,a.scope_id,a.contact_id)
 WHERE s.id IS NULL OR s.purpose_id IS DISTINCT FROM c.purpose_id OR r.id IS NULL OR n.contact_id IS NULL
 OR c.revision IS DISTINCT FROM (SELECT max(h.revision) FROM cv.candidate_change h
  WHERE (h.tenant_id,h.candidate_id,h.purpose_id)=(c.tenant_id,c.candidate_id,c.purpose_id))
 OR NOT EXISTS(SELECT 1 FROM cv.candidate_change h WHERE
  (h.tenant_id,h.candidate_id,h.purpose_id,h.revision,h.scope_id,h.privacy_epoch)=
  (c.tenant_id,c.candidate_id,c.purpose_id,c.revision,c.scope_id,s.privacy_epoch))) THEN
  RAISE EXCEPTION 'ROLE_UPGRADE_INVALID_LEGACY_PROFILE' USING ERRCODE='PR002'; END IF;
 IF EXISTS(SELECT 1 FROM cv.candidate person WHERE
  NOT EXISTS(SELECT 1 FROM cv.candidate_context c WHERE (c.tenant_id,c.candidate_id)=(person.tenant_id,person.id))
  AND EXISTS(SELECT 1 FROM cv.privacy_scope s JOIN cv.contact_revision r
   ON (r.tenant_id,r.scope_id)=(s.tenant_id,s.id)
   WHERE (s.tenant_id,s.candidate_id)=(person.tenant_id,person.id))) THEN
  RAISE EXCEPTION 'ROLE_UPGRADE_INVALID_LEGACY_PROFILE' USING ERRCODE='PR002'; END IF;
END $$;

-- The guard can lock/read these tables but deliberately has no REFERENCES.
-- FK-bearing DDL belongs to the existing migration owner, without extra grants.
-- Previously acquired guard locks remain held by this transaction after RESET.
RESET ROLE;
DO $$ DECLARE name text;BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';END IF;
 FOREACH name IN ARRAY ARRAY['candidate','privacy_scope','membership','candidate_context',
  'candidate_change','candidate_command','company_change','position_change','rubric_change','publication'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='cv' AND c.relname=name AND c.relkind='r' AND c.relowner='cv_migrator'::regrole) THEN
   RAISE EXCEPTION 'MIGRATION_RELATION_OWNER_REQUIRED' USING ERRCODE='42501';END IF;
 END LOOP;
END $$;
CREATE TABLE cv.candidate_profile_v2 (
 tenant_id uuid NOT NULL,candidate_id uuid NOT NULL,current_scope_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),archived_at timestamptz,
 PRIMARY KEY(tenant_id,candidate_id),UNIQUE(tenant_id,current_scope_id),
 FOREIGN KEY(tenant_id,candidate_id) REFERENCES cv.candidate(tenant_id,id),
 FOREIGN KEY(tenant_id,current_scope_id,candidate_id) REFERENCES cv.privacy_scope(tenant_id,id,candidate_id) ON DELETE CASCADE
);
CREATE TABLE cv.candidate_legacy_lineage_v2 (
 tenant_id uuid NOT NULL,candidate_id uuid NOT NULL,scope_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,candidate_id,scope_id),
 FOREIGN KEY(tenant_id,candidate_id) REFERENCES cv.candidate(tenant_id,id),
 FOREIGN KEY(tenant_id,scope_id,candidate_id) REFERENCES cv.privacy_scope(tenant_id,id,candidate_id) ON DELETE CASCADE
);
CREATE TABLE cv.candidate_change_v2 (
 tenant_id uuid NOT NULL,candidate_id uuid NOT NULL,scope_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('create','edit','archive','restore','withdraw')),
 reason text NOT NULL CHECK(btrim(reason)<>''),privacy_epoch uuid NOT NULL,
 record jsonb NOT NULL CHECK(jsonb_typeof(record)='object'),observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,candidate_id,revision),
 FOREIGN KEY(tenant_id,candidate_id) REFERENCES cv.candidate(tenant_id,id),
 FOREIGN KEY(tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE TABLE cv.command_result_v2 (
 tenant_id uuid NOT NULL,actor_id uuid NOT NULL,operation text NOT NULL,operation_key uuid NOT NULL,
 payload_digest cv.digest NOT NULL,scope_id uuid,result_id uuid NOT NULL,result_revision integer,
 PRIMARY KEY(tenant_id,actor_id,operation,operation_key),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 CHECK(operation !~ '^candidate\.' OR scope_id IS NOT NULL)
);
DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['candidate_profile_v2','candidate_legacy_lineage_v2','candidate_change_v2','command_result_v2'] LOOP
  EXECUTE format('ALTER TABLE cv.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('ALTER TABLE cv.%I FORCE ROW LEVEL SECURITY',n);
  EXECUTE format('CREATE POLICY guard ON cv.%I TO cv_guard USING(true) WITH CHECK(true)',n);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON cv.%I TO cv_guard',n);
  IF n<>'candidate_profile_v2' THEN
   EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.%I FOR EACH ROW EXECUTE FUNCTION cv.immutable_row()',n);
  END IF;
 END LOOP;
END $$;
SET ROLE cv_guard;
INSERT INTO cv.candidate_profile_v2
 SELECT tenant_id,candidate_id,scope_id,revision,archived_at FROM cv.candidate_context;
INSERT INTO cv.candidate_legacy_lineage_v2
 SELECT DISTINCT h.tenant_id,h.candidate_id,h.scope_id FROM cv.candidate_change h
 JOIN cv.candidate_context c ON (c.tenant_id,c.candidate_id,c.purpose_id)=(h.tenant_id,h.candidate_id,h.purpose_id);

RESET ROLE;
ALTER TABLE cv.privacy_scope ALTER COLUMN purpose_id DROP NOT NULL;
ALTER TABLE cv.publication ALTER COLUMN purpose_id DROP NOT NULL;
ALTER TABLE cv.company_change ALTER COLUMN purpose_id DROP NOT NULL;
ALTER TABLE cv.position_change ALTER COLUMN purpose_id DROP NOT NULL;
ALTER TABLE cv.rubric_change ALTER COLUMN purpose_id DROP NOT NULL;
CREATE UNIQUE INDEX company_change_role_key ON cv.company_change(tenant_id,actor_id,action,operation_key) WHERE purpose_id IS NULL;
CREATE UNIQUE INDEX position_change_role_key ON cv.position_change(tenant_id,actor_id,action,operation_key) WHERE purpose_id IS NULL;
CREATE UNIQUE INDEX rubric_change_role_key ON cv.rubric_change(tenant_id,actor_id,action,operation_key) WHERE purpose_id IS NULL;
SET ROLE cv_guard;

CREATE FUNCTION cv.staff_role_obligation_v2(permission text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; BEGIN
 a:=cv.auth_current();
 IF to_regclass('pg_temp.cv_staff_role_obligations_v2') IS NULL THEN
  CREATE TEMPORARY TABLE cv_staff_role_obligations_v2 (
   transaction_id xid8 NOT NULL,tenant_id uuid NOT NULL,actor_id uuid NOT NULL,session_id uuid NOT NULL,
   permission text NOT NULL,PRIMARY KEY(tenant_id,actor_id,session_id,permission)
  ) ON COMMIT DROP;
  ALTER TABLE pg_temp.cv_staff_role_obligations_v2 ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pg_temp.cv_staff_role_obligations_v2 FORCE ROW LEVEL SECURITY;
  CREATE POLICY guard ON pg_temp.cv_staff_role_obligations_v2 TO cv_guard USING(true) WITH CHECK(true);
  REVOKE ALL ON pg_temp.cv_staff_role_obligations_v2 FROM PUBLIC;
 ELSIF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_staff_role_obligations_v2')
  AND relowner='cv_guard'::regrole AND relkind='r' AND relpersistence='t' AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'AUTH_CONTEXT_INVALID' USING ERRCODE='42501'; END IF;
 INSERT INTO pg_temp.cv_staff_role_obligations_v2
 VALUES(pg_current_xact_id(),(a->>'tenant_id')::uuid,(a->>'user_id')::uuid,(a->>'session_id')::uuid,permission)
 ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION cv.staff_require_v2(permission text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE access jsonb; a jsonb; BEGIN
 access:=cv.staff_access(); a:=access->'identity';
 PERFORM cv.require_authority((a->>'tenant_id')::uuid,false);
 IF permission IS NULL OR NOT coalesce((access->'permissions') ? permission,false) THEN
  RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM cv.staff_role_obligation_v2(permission);
 RETURN a;
END $$;

CREATE FUNCTION cv.staff_validate_final_v2() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE o record;a jsonb;access jsonb;instant timestamptz;BEGIN
 IF to_regclass('pg_temp.cv_staff_role_obligations_v2') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_staff_role_obligations_v2')
 AND relowner='cv_guard'::regrole AND relkind='r' AND relpersistence='t' AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'AUTH_CONTEXT_INVALID' USING ERRCODE='42501'; END IF;
 FOR o IN SELECT * FROM pg_temp.cv_staff_role_obligations_v2 ORDER BY tenant_id,actor_id,session_id,permission LOOP
  PERFORM 1 FROM cv.staff_session ss JOIN cv.membership m ON (m.tenant_id,m.user_id)=(ss.tenant_id,ss.user_id)
  JOIN cv.staff_user u ON (u.tenant_id,u.id)=(m.tenant_id,m.user_id)
  WHERE (ss.tenant_id,ss.id,ss.user_id)=(o.tenant_id,o.session_id,o.actor_id) FOR SHARE OF ss,m,u;
 END LOOP;
 access:=cv.staff_access();a:=access->'identity';instant:=clock_timestamp();
 FOR o IN SELECT * FROM pg_temp.cv_staff_role_obligations_v2 LOOP
  IF o.transaction_id<>pg_current_xact_id() OR (o.tenant_id,o.actor_id,o.session_id) IS DISTINCT FROM
   ((a->>'tenant_id')::uuid,(a->>'user_id')::uuid,(a->>'session_id')::uuid)
  OR (a->>'expires_at')::timestamptz<=instant OR NOT coalesce((access->'permissions') ? o.permission,false) THEN
   RAISE EXCEPTION 'AUTH_REVOKED' USING ERRCODE='42501'; END IF;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION cv.tenant_allowed(t uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; BEGIN
 a:=cv.auth_current();IF (a->>'tenant_id')::uuid IS DISTINCT FROM t THEN RETURN false; END IF;
 PERFORM cv.staff_require_v2('company.read');RETURN true;
EXCEPTION WHEN insufficient_privilege THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION cv.authority_policies_live(t uuid,definition jsonb,instant timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT coalesce(bool_and(cv.policy_live_at(t,(definition->>column_name)::uuid,kind,instant)),false)
 FROM (VALUES ('source','source_policy_id'),('consent','consent_policy_id'),('retention','retention_policy_id'),
 ('erasure','erasure_policy_id'),('resource','resource_policy_id')) AS pins(kind,column_name)
$$;
CREATE OR REPLACE FUNCTION cv.lock_authority_policies(t uuid,definition jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM 1 FROM cv.policy_version v WHERE v.tenant_id=t AND v.id IN
 ((lock_authority_policies.definition->>'source_policy_id')::uuid,(lock_authority_policies.definition->>'consent_policy_id')::uuid,
 (lock_authority_policies.definition->>'retention_policy_id')::uuid,(lock_authority_policies.definition->>'erasure_policy_id')::uuid,
 (lock_authority_policies.definition->>'resource_policy_id')::uuid) ORDER BY v.id FOR SHARE;
END $$;
CREATE OR REPLACE FUNCTION cv.scope_allowed(t uuid,s uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;p cv.privacy_scope;BEGIN
 a:=cv.staff_require_v2('candidate.read');
 IF (a->>'tenant_id')::uuid IS DISTINCT FROM t THEN RETURN false;END IF;
 SELECT * INTO p FROM cv.privacy_scope WHERE (tenant_id,id)=(t,s);
 IF NOT FOUND OR p.revoked_at IS NOT NULL OR p.consent_expires_at<=clock_timestamp()
 OR NOT cv.authority_policies_live(t,to_jsonb(p),clock_timestamp()) THEN RETURN false;END IF;
 PERFORM cv.register_obligation('scope',t,(a->>'user_id')::uuid,s);RETURN true;
EXCEPTION WHEN insufficient_privilege THEN RETURN false;
END $$;
CREATE FUNCTION cv.lock_scope_v2(scope_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;p cv.privacy_scope;BEGIN
 a:=cv.staff_require_v2('candidate.write');
 SELECT * INTO p FROM cv.privacy_scope WHERE (tenant_id,id)=((a->>'tenant_id')::uuid,scope_id) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SCOPE_DENIED' USING ERRCODE='42501';END IF;
 PERFORM cv.lock_authority_policies(p.tenant_id,to_jsonb(p));
 IF NOT cv.scope_allowed(p.tenant_id,p.id) THEN RAISE EXCEPTION 'SCOPE_DENIED' USING ERRCODE='42501';END IF;
 RETURN p.id;
END $$;

CREATE FUNCTION cv.company_authorize_v2() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN RETURN cv.staff_require_v2('company.read');END $$;

CREATE FUNCTION cv.command_begin_v2(op text,key uuid,payload cv.digest) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;u uuid;r cv.command_result_v2;permission text;BEGIN
 permission:=CASE split_part(op,'.',1) WHEN 'company' THEN 'company.write'
  WHEN 'position' THEN 'position.write' WHEN 'rubric' THEN 'position.write' WHEN 'candidate' THEN 'candidate.write'
  WHEN 'intake' THEN 'candidate.write' WHEN 'application' THEN 'candidate.write' WHEN 'extraction' THEN 'candidate.write' WHEN 'evaluation' THEN 'candidate.write' END;
 a:=cv.staff_require_v2(permission);t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF key IS NULL OR payload IS NULL THEN RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||u::text||op||key::text,0));
 SELECT * INTO r FROM cv.command_result_v2 WHERE (tenant_id,actor_id,operation,operation_key)=(t,u,op,key);
 IF FOUND THEN
  IF r.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514';END IF;
  RETURN r.result_id;
 END IF;
 IF EXISTS(SELECT 1 FROM cv.command_result WHERE (tenant_id,actor_id,operation,operation_key)=(t,u,op,key))
 OR (split_part(op,'.',1)='candidate' AND EXISTS(SELECT 1 FROM cv.candidate_command WHERE
  (tenant_id,actor_id,operation_key)=(t,u,key))) THEN
  RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION cv.command_finish_v2(op text,key uuid,payload cv.digest,scope_id uuid,result_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;r integer;BEGIN
 a:=cv.auth_current();
 IF split_part(op,'.',1)='rubric' THEN
  SELECT position_revision INTO r FROM cv.rubric_change WHERE
   (tenant_id,actor_id,action,operation_key)=((a->>'tenant_id')::uuid,(a->>'user_id')::uuid,split_part(op,'.',2),key)
   AND purpose_id IS NULL;
 END IF;
 INSERT INTO cv.command_result_v2(tenant_id,actor_id,operation,operation_key,payload_digest,scope_id,result_id,result_revision)
 VALUES((a->>'tenant_id')::uuid,(a->>'user_id')::uuid,op,key,payload,scope_id,result_id,r);
 IF split_part(op,'.',1)<>'candidate' THEN
  INSERT INTO cv.audit_event(tenant_id,id,actor_id,scope_id,action,record_id)
  VALUES((a->>'tenant_id')::uuid,gen_random_uuid(),(a->>'user_id')::uuid,scope_id,op,result_id);
 END IF;
END $$;

-- Validation bodies retained from their latest frozen definitions; authorization and receipts use v2.
CREATE FUNCTION cv.company_write_v2(op text,target uuid,expected integer,
 key uuid,body jsonb,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; result uuid; old cv.company; changed cv.company;
 fingerprint cv.digest; owner uuid; label text; value text; cap integer; replay boolean:=false;
BEGIN
 a:=cv.staff_require_v2('company.write'); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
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
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('version','company-role-v2',
  'company_id',target,'expected_revision',expected,'body',body));
 BEGIN
  result:=cv.command_begin_v2('company.'||op,key,fingerprint);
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
 VALUES(t,result,u,NULL,key,op,CASE WHEN op='create' THEN NULL ELSE cv.company_record_json(old) END,
  cv.company_record_json(changed));
 PERFORM cv.command_finish_v2('company.'||op,key,fingerprint,NULL,result);
 RETURN jsonb_build_object('company',cv.company_record_json(changed),'replayed',replay);
END $$;

CREATE FUNCTION cv.position_write_v2(op text,parent uuid,target uuid,expected integer,
 key uuid,body jsonb,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; result uuid; existing uuid; old cv.position; changed cv.position;
 j cv.jd_version; fingerprint cv.digest; label text; value text; cap integer; c cv.company;
BEGIN
 a:=cv.staff_require_v2('position.write'); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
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
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('version','position-role-v2',
 'company_id',parent,'position_id',target,'expected_revision',expected,'body',body));
 BEGIN
  existing:=cv.command_begin_v2('position.'||op,key,fingerprint);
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
  jd_id,before_record,after_record) VALUES(t,changed.id,u,NULL,key,op,
  CASE WHEN op='jd' THEN result ELSE NULL END,
  CASE WHEN op='create' THEN NULL ELSE cv.position_record_json(old) END,cv.position_record_json(changed));
 PERFORM cv.command_finish_v2('position.'||op,key,fingerprint,NULL,result);
 RETURN jsonb_build_object('position',cv.position_record_json(changed),'jd',
  CASE WHEN op='jd' THEN cv.jd_record_json(j) ELSE NULL END,'replayed',false);
END $$;

CREATE FUNCTION cv.rubric_write_v2(op text,parent uuid,target uuid,expected integer,
 key uuid,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; c cv.company; p cv.position; existing uuid; result uuid;
 d jsonb; item jsonb; source_id uuid; previous uuid; last_id uuid; n integer; policy uuid;
 fingerprint cv.digest; requested_status text;
BEGIN
 a:=cv.staff_require_v2('position.write'); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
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
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('protocol','rubric-role-v2','company',parent,
 'position',target,'expected_revision',expected,'body',body));
 BEGIN existing:=cv.command_begin_v2('rubric.'||op,key,fingerprint);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN RAISE EXCEPTION 'RUBRIC_IDEMPOTENCY_CONFLICT' USING ERRCODE='P1005'; END IF;
  RAISE;
 END;
 IF existing IS NOT NULL THEN
  SELECT position_revision INTO n FROM cv.rubric_change WHERE tenant_id=t AND actor_id=u
   AND purpose_id IS NULL AND action=op AND operation_key=key;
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
 VALUES(t,target,u,NULL,key,op,result,p.revision);
 PERFORM cv.command_finish_v2('rubric.'||op,key,fingerprint,NULL,result);
 RETURN jsonb_build_object('result_id',result,'position_revision',p.revision,'replayed',false);
END $$;

CREATE FUNCTION cv.company_owners_v2(after_id uuid,requested_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; cap integer; p record; items jsonb:='[]'; last_id uuid;
 has_more boolean:=false; n integer:=0;
BEGIN
 a:=cv.staff_require_v2('company.read'); t:=(a->>'tenant_id')::uuid;
 SELECT LEAST(requested_limit,(policy->>'page_size')::integer) INTO cap
 FROM cv.auth_installation WHERE singleton;
 IF requested_limit IS NULL OR requested_limit<=0 OR cap IS NULL OR cap<=0 THEN
  RAISE EXCEPTION 'COMPANY_CONFIGURATION_INVALID' USING ERRCODE='P0707'; END IF;
 FOR p IN SELECT s.id,s.login_name,m.role FROM cv.staff_user s JOIN cv.membership m
 ON (m.tenant_id,m.user_id)=(s.tenant_id,s.id)
 WHERE s.tenant_id=t AND s.active AND m.active AND m.role IN ('admin','recruiter')
 AND (after_id IS NULL OR s.id>after_id) ORDER BY s.id LIMIT cap+1
 LOOP
  n:=n+1;
  IF n>cap THEN has_more:=true; EXIT; END IF;
  items:=items||jsonb_build_array(jsonb_build_object('id',p.id,'login_name',p.login_name,
   'role',p.role)); last_id:=p.id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'next_after',
  CASE WHEN has_more THEN last_id ELSE NULL END);
END $$;

CREATE FUNCTION cv.candidate_record_v2(c cv.candidate_profile_v2) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE s cv.privacy_scope; contact cv.contact_revision; assertion cv.candidate_assertion;
 live boolean; restore_ok boolean; erase_ok boolean; actor_role text; BEGIN
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(c.tenant_id,c.current_scope_id);
 live:=s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp();
 IF live THEN
  SELECT * INTO assertion FROM cv.candidate_assertion WHERE (tenant_id,scope_id)=(c.tenant_id,c.current_scope_id);
  SELECT * INTO contact FROM cv.contact_revision WHERE
   (tenant_id,scope_id,id)=(c.tenant_id,c.current_scope_id,assertion.contact_id);
 END IF;
 SELECT definition->'candidate_restore_allowed'='true'::jsonb INTO restore_ok
 FROM cv.policy_version WHERE (tenant_id,id)=(c.tenant_id,s.retention_policy_id);
 SELECT definition->'candidate_erasure_allowed'='true'::jsonb INTO erase_ok
 FROM cv.policy_version WHERE (tenant_id,id)=(c.tenant_id,s.erasure_policy_id);
 SELECT role INTO actor_role FROM cv.current_authority() WHERE tenant_id=c.tenant_id;
 RETURN jsonb_build_object('id',c.candidate_id,'scope_id',c.current_scope_id,
 'revision',c.revision,'privacy_epoch',s.privacy_epoch,'display_name',contact.display_name,
 'email',contact.email,'phone',contact.phone,'source_kind',assertion.source_kind,
 'source_description',assertion.source_description,'policy_pins',cv.candidate_policy_pins_v2(s),
 'consent_expires_at',s.consent_expires_at,'consent_status',CASE WHEN s.revoked_at IS NOT NULL
 THEN 'withdrawn' WHEN NOT live THEN 'expired' ELSE 'active' END,'archived_at',c.archived_at,
 'eligibility',jsonb_build_object('can_edit',live AND c.archived_at IS NULL,
 'can_archive',live AND c.archived_at IS NULL,'can_restore',live AND c.archived_at IS NOT NULL AND coalesce(restore_ok,false),
 'can_withdraw',live,'can_request_erasure',actor_role='admin' AND coalesce(erase_ok,false),
 'actual_erasure','later_owner_required'),'score',NULL);
END $$;

CREATE FUNCTION cv.candidate_read_record_v2(c cv.candidate_profile_v2) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE result jsonb; BEGIN
 result:=cv.candidate_record_v2(c);
 -- Emitted private content must still have live consent at final read commit.
 PERFORM cv.candidate_obligation(c.tenant_id,c.current_scope_id,result->>'consent_status'='active',
  result->>'consent_status'<>'active');
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.candidate_validate_final() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE o record; s cv.privacy_scope; instant timestamptz; BEGIN
 IF to_regclass('pg_temp.cv_candidate_obligations') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_candidate_obligations')
 AND relowner='cv_guard'::regrole AND relpersistence='t' AND relkind='r'
 AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 FOR o IN SELECT * FROM pg_temp.cv_candidate_obligations ORDER BY tenant_id,scope_id LOOP
  PERFORM cv.require_authority(o.tenant_id,false);
  SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.scope_id) FOR SHARE;
  PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(s));
 END LOOP;
 instant:=clock_timestamp();
 FOR o IN SELECT * FROM pg_temp.cv_candidate_obligations ORDER BY tenant_id,scope_id LOOP
  IF NOT EXISTS(SELECT 1 FROM cv.transaction_context context
   JOIN cv.staff_session ss ON (ss.tenant_id,ss.id)=(context.tenant_id,context.session_id)
   JOIN cv.membership m ON (m.tenant_id,m.user_id)=(context.tenant_id,context.user_id)
   JOIN cv.staff_user staff ON (staff.tenant_id,staff.id)=(m.tenant_id,m.user_id)
   WHERE context.backend_pid=pg_backend_pid() AND context.transaction_id=pg_current_xact_id()
   AND (context.tenant_id,context.user_id)=(o.tenant_id,o.actor_id)
   AND ss.revoked_at IS NULL AND ss.expires_at>instant AND m.active AND staff.active) THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
  SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.scope_id);
  IF NOT FOUND OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(s),instant)
  OR (o.need_consent AND s.consent_expires_at<=instant)
  OR (NOT o.allow_revoked AND s.revoked_at IS NOT NULL) THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 END LOOP;
END $$;

CREATE FUNCTION cv.candidate_write_v2(op text,target uuid,expected integer,key uuid,body jsonb,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; c cv.candidate_profile_v2; old_scope cv.privacy_scope;
 s cv.privacy_scope; prior uuid; digest cv.digest; person uuid; scope uuid;
 contact uuid; v cv.policy_version; name text; value text; maximum integer; retention integer;
 expiry timestamptz; reason text; before_record jsonb; changed_record jsonb; pin uuid; kind text;
BEGIN
 a:=cv.staff_require_v2('candidate.write');
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';END IF; t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 IF op IS NULL OR op NOT IN ('create','edit','archive','restore','withdraw') OR key IS NULL
 OR (op='create' AND (target IS NOT NULL OR expected IS NOT NULL))
 OR (op<>'create' AND (target IS NULL OR expected IS NULL OR expected<1))
 OR jsonb_typeof(body) IS DISTINCT FROM 'object' OR jsonb_typeof(bounds) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 IF op IN ('create','edit') THEN
  IF NOT body ?& ARRAY['display_name','email','phone','source_kind','source_description','source_policy_id',
  'consent_policy_id','retention_policy_id','erasure_policy_id','resource_policy_id','consent_expires_at','consent_confirmed','synthetic']
  OR (body-ARRAY['display_name','email','phone','source_kind','source_description','source_policy_id','consent_policy_id',
   'retention_policy_id','erasure_policy_id','resource_policy_id','consent_expires_at','consent_confirmed','synthetic','correction_reason'])<>'{}'
  OR body->'synthetic' IS DISTINCT FROM 'true'::jsonb OR body->'consent_confirmed' IS DISTINCT FROM 'true'::jsonb
  OR jsonb_typeof(body->'source_kind') IS DISTINCT FROM 'string'
  OR body->>'source_kind' NOT IN ('staff_entry','candidate_provided','referral')
  OR (body->>'email' IS NULL AND body->>'phone' IS NULL)
  OR (op='edit' AND jsonb_typeof(body->'correction_reason') IS DISTINCT FROM 'string')
  OR (op='create' AND body ? 'correction_reason') THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 ELSE
  IF body-ARRAY['reason']<>'{}' OR jsonb_typeof(body->'reason') IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 END IF;
 FOR name,value,maximum IN SELECT * FROM (VALUES
 ('display_name',body->>'display_name',(bounds->>'name_characters')::integer),
 ('email',body->>'email',(bounds->>'email_characters')::integer),
 ('phone',body->>'phone',(bounds->>'phone_characters')::integer),
 ('source_description',body->>'source_description',(bounds->>'source_characters')::integer),
 ('correction_reason',body->>'correction_reason',(bounds->>'reason_characters')::integer),
 ('reason',body->>'reason',(bounds->>'reason_characters')::integer)) AS fields(k,v,cap) LOOP
  IF maximum IS NULL OR maximum<1 THEN RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
  IF body ? name AND jsonb_typeof(body->name) NOT IN ('string','null') THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
  IF value IS NOT NULL AND (cv.company_comparison_v1(value)='' OR char_length(value)>maximum
   OR value ~ '[[:cntrl:]]' OR NOT cv.rubric_text_v1(to_jsonb(value))) THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 END LOOP;
 IF op IN ('create','edit') AND (jsonb_typeof(body->'display_name') IS DISTINCT FROM 'string'
 OR jsonb_typeof(body->'source_description') IS DISTINCT FROM 'string') THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 digest:=cv.canonical_digest_v1(jsonb_build_object('definition','candidate-role-v2','op',op,'target',target,'expected',expected,'body',body));
 BEGIN
  prior:=cv.command_begin_v2('candidate.'||op,key,digest);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN RAISE EXCEPTION 'CANDIDATE_IDEMPOTENCY_CONFLICT' USING ERRCODE='P1105';END IF;
  RAISE;
 END;
 IF prior IS NOT NULL THEN
  c:=cv.candidate_profile_guard_v2(t,prior,false);
  RETURN jsonb_build_object('candidate',cv.candidate_read_record_v2(c),'replayed',true);
 END IF;
 IF op<>'create' THEN
  SELECT * INTO c FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
  SELECT * INTO old_scope FROM cv.privacy_scope WHERE (tenant_id,id)=(t,c.current_scope_id) FOR UPDATE;
  IF c.revision<>expected THEN RAISE EXCEPTION 'CANDIDATE_REVISION_CONFLICT' USING ERRCODE='P1103'; END IF;
  IF NOT cv.authority_policies_live(t,to_jsonb(old_scope),clock_timestamp()) OR old_scope.revoked_at IS NOT NULL
  OR old_scope.consent_expires_at<=clock_timestamp() THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
  IF (op IN ('edit','archive') AND c.archived_at IS NOT NULL)
  OR (op='restore' AND c.archived_at IS NULL) THEN
   RAISE EXCEPTION 'CANDIDATE_LIFECYCLE_CONFLICT' USING ERRCODE='P1109'; END IF;
  before_record:=cv.candidate_record_v2(c); person:=target;
  PERFORM cv.candidate_obligation(t,old_scope.id,true,op IN ('edit','withdraw'));
 ELSE person:=gen_random_uuid(); END IF;
 IF op IN ('create','edit') THEN
  IF jsonb_typeof(body->'consent_expires_at') IS DISTINCT FROM 'string'
  OR body->>'consent_expires_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
  BEGIN expiry:=(body->>'consent_expires_at')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END;
  IF NOT isfinite(expiry) OR expiry<=clock_timestamp() THEN
   RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
  FOR name,kind IN SELECT * FROM (VALUES('source_policy_id','source'),('consent_policy_id','consent'),
   ('retention_policy_id','retention'),('erasure_policy_id','erasure'),('resource_policy_id','resource')) pins(k,v) LOOP
   IF jsonb_typeof(body->name) IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
   BEGIN pin:=(body->>name)::uuid;
   EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END;
   SELECT * INTO v FROM cv.policy_version WHERE (tenant_id,id)=(t,pin) FOR SHARE;
   IF NOT FOUND OR v.kind<>kind OR NOT v.synthetic_only OR NOT cv.policy_live(t,pin,kind)
   OR NOT cv.candidate_policy_definition_v2(kind,v.definition)
   OR expiry>v.expires_at THEN RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   IF kind='source' AND NOT coalesce(v.definition->'candidate_source_kinds' @> jsonb_build_array(body->>'source_kind'),false) THEN
    RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   IF kind='consent' AND v.definition->'candidate_consent_required' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   IF kind='retention' THEN
    IF jsonb_typeof(v.definition->'retention_seconds') IS DISTINCT FROM 'number'
    OR v.definition->>'retention_seconds' !~ '^[1-9][0-9]{0,8}$'
    OR jsonb_typeof(v.definition->'candidate_restore_allowed') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(v.definition->'candidate_data_classes') IS DISTINCT FROM 'array'
    OR NOT v.definition->'candidate_data_classes' @> '["contact","source_assertion","consent","history"]'::jsonb THEN
     RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
    retention:=(v.definition->>'retention_seconds')::integer;
    IF expiry>clock_timestamp()+make_interval(secs=>retention) THEN
     RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   END IF;
   IF kind='erasure' AND jsonb_typeof(v.definition->'candidate_erasure_allowed') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   IF kind='resource' THEN
    IF v.definition->>'contact_max_characters' !~ '^[1-9][0-9]{0,8}$'
    OR jsonb_typeof(v.definition->'contact_max_characters') IS DISTINCT FROM 'number' THEN
     RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
    maximum:=(v.definition->>'contact_max_characters')::integer;
    IF greatest(char_length(body->>'display_name'),char_length(body->>'email'),char_length(body->>'phone'))>maximum THEN
     RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
   END IF;
  END LOOP;
  scope:=gen_random_uuid(); contact:=gen_random_uuid();
  IF op='create' THEN INSERT INTO cv.candidate VALUES(t,person,1,NULL); END IF;
  INSERT INTO cv.privacy_scope(tenant_id,id,candidate_id,purpose_id,privacy_epoch,source_policy_id,consent_policy_id,
  retention_policy_id,erasure_policy_id,resource_policy_id,consent_at,consent_expires_at,revoked_at,synthetic)
  VALUES(t,scope,person,NULL,gen_random_uuid(),(body->>'source_policy_id')::uuid,(body->>'consent_policy_id')::uuid,
  (body->>'retention_policy_id')::uuid,(body->>'erasure_policy_id')::uuid,(body->>'resource_policy_id')::uuid,
  clock_timestamp(),expiry,NULL,true) RETURNING * INTO s;
  INSERT INTO cv.contact_revision VALUES(t,scope,contact,1,normalize(btrim(body->>'display_name'),NFC),
   CASE WHEN body->>'email' IS NULL THEN NULL ELSE normalize(btrim(body->>'email'),NFC) END,
   CASE WHEN body->>'phone' IS NULL THEN NULL ELSE normalize(btrim(body->>'phone'),NFC) END,u);
  INSERT INTO cv.candidate_assertion VALUES(t,scope,contact,body->>'source_kind',normalize(btrim(body->>'source_description'),NFC),u,clock_timestamp());
  INSERT INTO cv.candidate_normalization VALUES(t,scope,contact,cv.company_comparison_v1(body->>'display_name'),
   cv.company_comparison_v1(body->>'email'),
   CASE WHEN body->>'phone' IS NULL THEN NULL ELSE regexp_replace(normalize(body->>'phone',NFKC),'[[:space:]().-]','','g') END,
   'candidate-contact-v1');
  IF op='create' THEN
   INSERT INTO cv.candidate_profile_v2 VALUES(t,person,scope,1,NULL) RETURNING * INTO c;
   reason:='staff_entry';
  ELSE
   UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE (tenant_id,id)=(t,c.current_scope_id);
   UPDATE cv.candidate_profile_v2 SET current_scope_id=scope,revision=revision+1 WHERE
    (tenant_id,candidate_id)=(t,person) RETURNING * INTO c;
   reason:=body->>'correction_reason';
  END IF;
  PERFORM cv.candidate_obligation(t,scope,true,false);
 ELSE
  scope:=c.current_scope_id; reason:=body->>'reason';
  IF op='restore' AND NOT EXISTS(SELECT 1 FROM cv.policy_version WHERE (tenant_id,id)=(t,old_scope.retention_policy_id)
   AND definition->'candidate_restore_allowed'='true'::jsonb) THEN
   RAISE EXCEPTION 'CANDIDATE_LIFECYCLE_CONFLICT' USING ERRCODE='P1109'; END IF;
  IF op='withdraw' THEN
   UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE (tenant_id,id)=(t,scope);
  END IF;
  UPDATE cv.candidate_profile_v2 SET revision=revision+1,archived_at=CASE WHEN op='archive' THEN clock_timestamp()
   WHEN op='restore' THEN NULL ELSE archived_at END WHERE
   (tenant_id,candidate_id)=(t,person) RETURNING * INTO c;
 END IF;
 changed_record:=cv.candidate_record_v2(c);
 -- This immutable, scope-cascading event is the command's attributed audit;
 -- no unscoped personal receipt/hash survives privacy erasure.
 INSERT INTO cv.candidate_change_v2 VALUES(t,person,c.current_scope_id,c.revision,u,op,reason,
  (changed_record->>'privacy_epoch')::uuid,changed_record,clock_timestamp());
 PERFORM cv.command_finish_v2('candidate.'||op,key,digest,c.current_scope_id,person);
 RETURN jsonb_build_object('candidate',changed_record,'replayed',false);
END $$;

CREATE OR REPLACE FUNCTION cv.validate_pre_candidate_transaction() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE o record; context cv.transaction_context; s cv.privacy_scope; p cv.publication;
 i cv.intake; g cv.public_upload_grant; instant timestamptz; staff_role text; cap integer;
BEGIN
 IF session_user NOT IN ('cv_runtime','cv_public') THEN
  RAISE EXCEPTION 'TRANSACTION_ROLE_INVALID' USING ERRCODE='42501'; END IF;
 PERFORM cv.ensure_obligations();
 IF session_user='cv_runtime' THEN
  SELECT * INTO context FROM cv.transaction_context WHERE backend_pid=pg_backend_pid()
  AND transaction_id=pg_current_xact_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM cv.staff_session ss JOIN cv.membership m
  ON (m.tenant_id,m.user_id)=(ss.tenant_id,ss.user_id)
  JOIN cv.staff_user u ON (u.tenant_id,u.id)=(m.tenant_id,m.user_id)
  WHERE (ss.tenant_id,ss.id,ss.user_id)=(context.tenant_id,context.session_id,context.user_id)
  FOR SHARE OF ss,m,u;
 END IF;
 -- Acquire every potentially blocking lock before taking the validation clock.
 FOR o IN SELECT * FROM pg_temp.cv_authority_obligations ORDER BY kind,tenant_id,subject_id LOOP
  IF o.backend_pid<>pg_backend_pid() OR o.transaction_id<>pg_current_xact_id() THEN
   RAISE EXCEPTION 'TRANSACTION_STATE_INVALID' USING ERRCODE='42501'; END IF;
  IF o.kind='scope' THEN
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.subject_id) FOR SHARE;
   PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(s));
  ELSIF o.kind='erasure' THEN
   PERFORM 1 FROM cv.policy_version WHERE (tenant_id,id)=(o.tenant_id,o.subject_id) FOR SHARE;
  ELSE
   SELECT * INTO i FROM cv.intake WHERE (tenant_id,receipt)=(o.tenant_id,o.subject_id) FOR SHARE;
   SELECT * INTO p FROM cv.publication WHERE (tenant_id,id)=(i.tenant_id,i.publication_id) FOR SHARE;
   PERFORM 1 FROM cv.position j JOIN cv.company c ON (c.tenant_id,c.id)=(j.tenant_id,j.company_id)
    WHERE (j.tenant_id,j.id)=(p.tenant_id,p.position_id) FOR SHARE OF j,c;
   PERFORM 1 FROM cv.privacy_scope WHERE (tenant_id,id)=(i.tenant_id,i.scope_id) FOR SHARE;
   PERFORM 1 FROM cv.public_upload_grant WHERE (tenant_id,id)=(i.tenant_id,i.upload_grant_id) FOR SHARE;
   PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(p));
  END IF;
 END LOOP;
 instant:=clock_timestamp();
 IF session_user='cv_runtime' THEN
  SELECT m.role INTO staff_role FROM cv.staff_session ss JOIN cv.membership m
  ON (m.tenant_id,m.user_id)=(ss.tenant_id,ss.user_id)
  JOIN cv.staff_user u ON (u.tenant_id,u.id)=(m.tenant_id,m.user_id)
  WHERE (ss.tenant_id,ss.id,ss.user_id)=(context.tenant_id,context.session_id,context.user_id)
  AND ss.revoked_at IS NULL AND ss.expires_at>instant AND m.active AND u.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REVOKED' USING ERRCODE='42501'; END IF;
 END IF;
 FOR o IN SELECT * FROM pg_temp.cv_authority_obligations ORDER BY kind,tenant_id,subject_id LOOP
  IF o.kind<>'public' AND (session_user<>'cv_runtime' OR
    (o.tenant_id,o.actor_id) IS DISTINCT FROM (context.tenant_id,context.user_id)) THEN
   RAISE EXCEPTION 'AUTH_REVOKED' USING ERRCODE='42501'; END IF;
  IF o.kind='scope' THEN
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.subject_id);
   IF NOT FOUND OR s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
   OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(s),instant) THEN
    RAISE EXCEPTION 'SCOPE_DENIED' USING ERRCODE='42501'; END IF;
  ELSIF o.kind='purpose' THEN
   RAISE EXCEPTION 'RETIRED_AUTHORITY_CONTEXT' USING ERRCODE='42501';
  ELSIF o.kind='erasure' THEN
   IF staff_role<>'admin' OR NOT cv.policy_live_at(o.tenant_id,o.subject_id,'erasure',instant) THEN
    RAISE EXCEPTION 'ERASURE_AUTH_REVOKED' USING ERRCODE='42501'; END IF;
  ELSE
   IF session_user<>'cv_public' THEN RAISE EXCEPTION 'TRANSACTION_ROLE_INVALID' USING ERRCODE='42501'; END IF;
   SELECT * INTO i FROM cv.intake WHERE (tenant_id,receipt)=(o.tenant_id,o.subject_id);
   SELECT * INTO p FROM cv.publication WHERE (tenant_id,id)=(i.tenant_id,i.publication_id);
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(i.tenant_id,i.scope_id);
   SELECT * INTO g FROM cv.public_upload_grant WHERE (tenant_id,id)=(i.tenant_id,i.upload_grant_id);
   SELECT (definition->>'public_submission_quota')::integer INTO cap
    FROM cv.policy_version WHERE (tenant_id,id)=(p.tenant_id,p.resource_policy_id);
   IF p.id IS NULL OR s.id IS NULL OR g.id IS NULL OR p.state<>'published'
   OR p.snapshot_id IS DISTINCT FROM i.snapshot_id OR p.expires_at<=instant OR g.expires_at<=instant
   OR s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
   OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(p),instant)
   OR cap IS NULL OR cap<=0 OR (SELECT count(*) FROM cv.intake
    WHERE (tenant_id,publication_id)=(p.tenant_id,p.id))>cap
   OR NOT EXISTS(SELECT 1 FROM cv.position j JOIN cv.company c
    ON (c.tenant_id,c.id)=(j.tenant_id,j.company_id)
    WHERE (j.tenant_id,j.id)=(p.tenant_id,p.position_id) AND j.removed_at IS NULL AND c.removed_at IS NULL) THEN
    RAISE EXCEPTION 'INTAKE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
  END IF;
 END LOOP;
END $$;

-- Five privacy policy kinds. Legacy applicability arrays are inert provenance.
CREATE FUNCTION cv.candidate_policy_definition_v2(kind text,d jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
DECLARE name text;v jsonb;BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR kind IS NULL
 OR kind NOT IN ('source','consent','retention','erasure','resource') THEN RETURN false;END IF;
 IF d ? 'candidate_policy_format' AND d->>'candidate_policy_format' IS DISTINCT FROM 'candidate-role-v2' THEN RETURN false;END IF;
 IF kind='source' THEN
  v:=d->'candidate_source_kinds';
  IF jsonb_typeof(v) IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  IF jsonb_array_length(v)<1 OR EXISTS(SELECT 1 FROM jsonb_array_elements(v) x
   WHERE jsonb_typeof(x)<>'string' OR x#>>'{}' NOT IN ('staff_entry','candidate_provided','referral')) THEN RETURN false;END IF;
 ELSIF kind='consent' THEN
  IF d->'candidate_consent_required' IS DISTINCT FROM 'true'::jsonb THEN RETURN false;END IF;
 ELSIF kind='retention' THEN
  IF jsonb_typeof(d->'retention_seconds') IS DISTINCT FROM 'number' OR d->>'retention_seconds' !~ '^[1-9][0-9]{0,8}$'
  OR jsonb_typeof(d->'candidate_restore_allowed') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(d->'candidate_data_classes') IS DISTINCT FROM 'array' THEN RETURN false;END IF;
  IF NOT d->'candidate_data_classes' @> '["contact","source_assertion","consent","history"]'::jsonb THEN RETURN false;END IF;
 ELSIF kind='erasure' THEN
  IF jsonb_typeof(d->'candidate_erasure_allowed') IS DISTINCT FROM 'boolean' THEN RETURN false;END IF;
 ELSE
  FOREACH name IN ARRAY ARRAY['contact_max_characters','candidate_max_page_size','candidate_duplicate_limit','candidate_search_characters'] LOOP
   IF jsonb_typeof(d->name) IS DISTINCT FROM 'number' OR d->>name !~ '^[1-9][0-9]{0,8}$' THEN RETURN false;END IF;
  END LOOP;
 END IF;
 RETURN true;
END $$;


-- Genuine legacy fields are preserved, never inferred from retired purpose arrays.
-- Expired/revoked states remain valid stored states; only their live projection is restricted.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.candidate_context c JOIN cv.privacy_scope s
 ON (s.tenant_id,s.id)=(c.tenant_id,c.scope_id)
 CROSS JOIN LATERAL (VALUES(s.source_policy_id,'source'),(s.consent_policy_id,'consent'),
  (s.retention_policy_id,'retention'),(s.erasure_policy_id,'erasure'),(s.resource_policy_id,'resource')) pin(id,kind)
 LEFT JOIN cv.policy_version v ON (v.tenant_id,v.id,v.kind)=(s.tenant_id,pin.id,pin.kind)
 WHERE v.id IS NULL OR cv.candidate_policy_definition_v2(pin.kind,v.definition) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'ROLE_UPGRADE_INVALID_LEGACY_PROFILE' USING ERRCODE='PR002';END IF;
END $$;

-- This invoker-rights trigger was created by the migration owner in0001.
-- Keep that owner and execution mode; cv_guard owns the surrounding helpers.
RESET ROLE;
CREATE OR REPLACE FUNCTION cv.scope_policy_check() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,cv AS $$
DECLARE p uuid;k text;v cv.policy_version;BEGIN
 IF TG_OP='UPDATE' AND OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
 AND (to_jsonb(OLD)-'revoked_at')=(to_jsonb(NEW)-'revoked_at') THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' AND NEW.candidate_id IS DISTINCT FROM OLD.candidate_id
 AND (OLD.revoked_at IS NOT NULL OR OLD.consent_expires_at<=clock_timestamp()) THEN
  RAISE EXCEPTION 'INACTIVE_SCOPE_LINK_DENIED' USING ERRCODE='23514';END IF;
 FOR p,k IN SELECT * FROM (VALUES(NEW.source_policy_id,'source'),(NEW.consent_policy_id,'consent'),
  (NEW.retention_policy_id,'retention'),(NEW.erasure_policy_id,'erasure'),(NEW.resource_policy_id,'resource')) required(id,kind) LOOP
  SELECT * INTO v FROM cv.policy_version WHERE tenant_id=NEW.tenant_id AND id=p FOR SHARE;
  IF NOT FOUND OR v.kind<>k OR NOT cv.policy_live(NEW.tenant_id,p,k)
  OR (v.synthetic_only AND NOT NEW.synthetic) OR NEW.consent_expires_at>v.expires_at THEN
   RAISE EXCEPTION 'POLICY_SCOPE_INVALID' USING ERRCODE='23514';END IF;
 END LOOP;
 IF TG_OP='UPDATE' AND (to_jsonb(OLD)-ARRAY['revoked_at','candidate_id']) IS DISTINCT FROM
  (to_jsonb(NEW)-ARRAY['revoked_at','candidate_id']) THEN
  RAISE EXCEPTION 'PRIVACY_SCOPE_IMMUTABLE' USING ERRCODE='23514';END IF;
 IF TG_OP='UPDATE' AND OLD.candidate_id IS NOT NULL AND NEW.candidate_id IS DISTINCT FROM OLD.candidate_id THEN
  RAISE EXCEPTION 'PERSON_LINK_IMMUTABLE' USING ERRCODE='23514';END IF;
 IF TG_OP='UPDATE' AND OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
  RAISE EXCEPTION 'REVOCATION_IMMUTABLE' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;

SET ROLE cv_guard;
CREATE FUNCTION cv.policy_read_obligation_v2(t uuid,p uuid,k text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF to_regclass('pg_temp.cv_role_policy_reads_v2') IS NULL THEN
  CREATE TEMPORARY TABLE cv_role_policy_reads_v2 (
   transaction_id xid8 NOT NULL,tenant_id uuid NOT NULL,policy_id uuid NOT NULL,kind text NOT NULL,
   PRIMARY KEY(tenant_id,policy_id)
  ) ON COMMIT DROP;
  ALTER TABLE pg_temp.cv_role_policy_reads_v2 ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pg_temp.cv_role_policy_reads_v2 FORCE ROW LEVEL SECURITY;
  CREATE POLICY guard ON pg_temp.cv_role_policy_reads_v2 TO cv_guard USING(true) WITH CHECK(true);
  REVOKE ALL ON pg_temp.cv_role_policy_reads_v2 FROM PUBLIC;
 ELSIF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_role_policy_reads_v2')
  AND relowner='cv_guard'::regrole AND relkind='r' AND relpersistence='t' AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'AUTH_CONTEXT_INVALID' USING ERRCODE='42501';END IF;
 INSERT INTO pg_temp.cv_role_policy_reads_v2 VALUES(pg_current_xact_id(),t,p,k) ON CONFLICT DO NOTHING;
END $$;
CREATE FUNCTION cv.policy_reads_validate_v2() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE o record;a jsonb;instant timestamptz;BEGIN
 IF to_regclass('pg_temp.cv_role_policy_reads_v2') IS NULL THEN RETURN;END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_role_policy_reads_v2')
 AND relowner='cv_guard'::regrole AND relkind='r' AND relpersistence='t' AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'AUTH_CONTEXT_INVALID' USING ERRCODE='42501';END IF;
 FOR o IN SELECT * FROM pg_temp.cv_role_policy_reads_v2 ORDER BY tenant_id,policy_id LOOP
  PERFORM 1 FROM cv.policy_version WHERE (tenant_id,id)=(o.tenant_id,o.policy_id) FOR SHARE;
 END LOOP;
 a:=cv.auth_current();instant:=clock_timestamp();
 FOR o IN SELECT * FROM pg_temp.cv_role_policy_reads_v2 LOOP
  IF o.transaction_id<>pg_current_xact_id() OR o.tenant_id IS DISTINCT FROM (a->>'tenant_id')::uuid
  OR NOT cv.policy_live_at(o.tenant_id,o.policy_id,o.kind,instant) THEN
   RAISE EXCEPTION 'POLICY_AUTH_REVOKED' USING ERRCODE='42501';END IF;
 END LOOP;
END $$;

CREATE FUNCTION cv.candidate_policy_pins_v2(s cv.privacy_scope) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'version',version,'owner_user_id',owner_user_id,
 'owner_role',owner_role,'expires_at',expires_at,'synthetic_only',synthetic_only) ORDER BY kind)
 FROM cv.policy_version WHERE tenant_id=s.tenant_id AND kind<>'purpose'
 AND id IN(s.source_policy_id,s.consent_policy_id,s.retention_policy_id,s.erasure_policy_id,s.resource_policy_id)
$$;
CREATE FUNCTION cv.candidate_read_cap_v2(t uuid,cap integer,dimension text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE maximum integer;installed jsonb;central integer;BEGIN
 IF dimension NOT IN ('candidate_max_page_size','candidate_duplicate_limit','candidate_search_characters')
 OR cap IS NULL OR cap<1 THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';END IF;
 installed:=cv.candidate_installed_limits()->'definition';
 central:=(installed->>CASE dimension WHEN 'candidate_max_page_size' THEN 'max_page_size'
  WHEN 'candidate_duplicate_limit' THEN 'duplicate_limit' ELSE 'search_characters' END)::integer;
 SELECT min((definition->>dimension)::integer) INTO maximum FROM cv.policy_version v
 WHERE v.tenant_id=t AND v.kind='resource' AND cv.policy_live(t,v.id,'resource')
 AND cv.candidate_policy_definition_v2(v.kind,v.definition);
 IF maximum IS NULL OR central IS NULL THEN RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';END IF;
 IF cap>maximum OR cap>central THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';END IF;
END $$;
CREATE FUNCTION cv.candidate_profile_guard_v2(t uuid,target uuid,active_required boolean)
RETURNS cv.candidate_profile_v2 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;c cv.candidate_profile_v2;s cv.privacy_scope;BEGIN
 a:=cv.staff_require_v2('candidate.read');
 IF t IS DISTINCT FROM (a->>'tenant_id')::uuid THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108';END IF;
 SELECT * INTO c FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108';END IF;
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(t,c.current_scope_id);
 IF NOT FOUND OR s.candidate_id IS DISTINCT FROM target OR NOT cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 OR (active_required AND (s.revoked_at IS NOT NULL OR s.consent_expires_at<=clock_timestamp())) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102';END IF;
 PERFORM cv.candidate_obligation(t,s.id,active_required,NOT active_required);RETURN c;
END $$;
CREATE FUNCTION cv.candidate_get_v2(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;c cv.candidate_profile_v2;BEGIN
 a:=cv.staff_require_v2('candidate.read');
 c:=cv.candidate_profile_guard_v2((a->>'tenant_id')::uuid,target,false);
 RETURN cv.candidate_read_record_v2(c);
END $$;
CREATE FUNCTION cv.candidate_page_v2(after_id uuid,term text,archived boolean,cap integer,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;c cv.candidate_profile_v2;items jsonb:='[]';next_id uuid;count_rows integer:=0;
 literal text;phone_term text;phone_literal text;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';END IF;
 PERFORM cv.candidate_read_cap_v2(t,cap,'candidate_max_page_size');
 IF term IS NOT NULL AND term<>'' THEN PERFORM cv.candidate_read_cap_v2(t,char_length(term),'candidate_search_characters');END IF;
 IF archived IS NULL OR (term IS NOT NULL AND term ~ '[[:cntrl:]]') THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';END IF;
 literal:=replace(replace(replace(cv.company_comparison_v1(term),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 phone_term:=regexp_replace(normalize(term,NFKC),'[[:space:]().-]','','g');
 phone_literal:=replace(replace(replace(phone_term,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 FOR c IN SELECT x.* FROM cv.candidate_profile_v2 x JOIN cv.privacy_scope s
 ON (s.tenant_id,s.id)=(x.tenant_id,x.current_scope_id)
 LEFT JOIN cv.candidate_normalization n ON (n.tenant_id,n.scope_id)=(x.tenant_id,x.current_scope_id)
 WHERE x.tenant_id=t AND (after_id IS NULL OR x.candidate_id>after_id) AND (archived OR x.archived_at IS NULL)
 AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 AND (term IS NULL OR term='' OR (s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp()
 AND (n.name_key LIKE '%'||literal||'%' OR n.email_key LIKE '%'||literal||'%'
 OR (phone_term<>'' AND n.phone_key LIKE '%'||phone_literal||'%'))))
 ORDER BY x.candidate_id LIMIT cap+1 LOOP
  count_rows:=count_rows+1;IF count_rows>cap THEN EXIT;END IF;
  items:=items||jsonb_build_array(cv.candidate_read_record_v2(c));next_id:=c.candidate_id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'next_after',CASE WHEN count_rows>cap THEN next_id ELSE NULL END,'limit',cap,'constraints',bounds);
END $$;

CREATE FUNCTION cv.candidate_history_record_v2(value jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,cv AS $$
 SELECT (value-'purpose_id'-'policy_pins')||jsonb_build_object('policy_pins',coalesce(
 (SELECT jsonb_agg(pin ORDER BY pin->>'kind') FROM jsonb_array_elements(value->'policy_pins') pin
 WHERE pin->>'kind'<>'purpose'),'[]'::jsonb))
$$;
CREATE FUNCTION cv.candidate_history_v2(target uuid,after_revision integer,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;c cv.candidate_profile_v2;items jsonb;next_revision integer;more boolean;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 c:=cv.candidate_profile_guard_v2(t,target,true);PERFORM cv.candidate_read_cap_v2(t,cap,'candidate_max_page_size');
 SELECT coalesce(jsonb_agg(value ORDER BY revision),'[]'),max(revision) INTO items,next_revision FROM (
  SELECT h.revision,jsonb_build_object('revision',h.revision,'scope_id',h.scope_id,'privacy_epoch',h.privacy_epoch,
   'actor_id',h.actor_id,'action',h.action,'reason',h.reason,'observed_at',h.observed_at,'assertion_status','staff_assertion',
   'record',cv.candidate_history_record_v2(h.record)) value
  FROM (
   SELECT z.tenant_id,z.candidate_id,z.scope_id,z.revision,z.actor_id,z.action,z.reason,z.privacy_epoch,z.record,z.observed_at
   FROM cv.candidate_change z JOIN cv.candidate_legacy_lineage_v2 l ON
    (l.tenant_id,l.candidate_id,l.scope_id)=(z.tenant_id,z.candidate_id,z.scope_id)
   UNION ALL SELECT tenant_id,candidate_id,scope_id,revision,actor_id,action,reason,privacy_epoch,record,observed_at FROM cv.candidate_change_v2
  ) h WHERE (h.tenant_id,h.candidate_id)=(t,target) AND (after_revision IS NULL OR h.revision>after_revision)
  ORDER BY h.revision LIMIT cap+1
 ) page;
 more:=jsonb_array_length(items)>cap;
 IF more THEN items:=items-(jsonb_array_length(items)-1);END IF;
 next_revision:=CASE WHEN jsonb_array_length(items)>0 THEN (items->-1->>'revision')::integer END;
 RETURN jsonb_build_object('items',items,'next_after_revision',CASE WHEN more THEN next_revision ELSE NULL END,'limit',cap);
END $$;
CREATE FUNCTION cv.candidate_duplicates_v2(target uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;base cv.candidate_profile_v2;n cv.candidate_normalization;c record;
 items jsonb:='[]';fields jsonb;label text;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 base:=cv.candidate_profile_guard_v2(t,target,true);PERFORM cv.candidate_read_cap_v2(t,cap,'candidate_duplicate_limit');
 SELECT * INTO n FROM cv.candidate_normalization WHERE (tenant_id,scope_id)=(t,base.current_scope_id);
 FOR c IN SELECT x.*,other.email_key,other.phone_key FROM cv.candidate_profile_v2 x
 JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(x.tenant_id,x.current_scope_id)
 JOIN cv.candidate_normalization other ON (other.tenant_id,other.scope_id)=(x.tenant_id,x.current_scope_id)
 WHERE x.tenant_id=t AND x.candidate_id<>target AND x.archived_at IS NULL AND s.revoked_at IS NULL
 AND s.consent_expires_at>clock_timestamp() AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 AND ((n.email_key IS NOT NULL AND other.email_key=n.email_key) OR (n.phone_key IS NOT NULL AND other.phone_key=n.phone_key))
 ORDER BY x.candidate_id LIMIT cap LOOP
  PERFORM cv.candidate_obligation(t,c.current_scope_id,true,false);fields:='[]';
  IF n.email_key IS NOT NULL AND n.email_key=c.email_key THEN fields:=fields||'"email"'::jsonb;END IF;
  IF n.phone_key IS NOT NULL AND n.phone_key=c.phone_key THEN fields:=fields||'"phone"'::jsonb;END IF;
  SELECT r.display_name INTO label FROM cv.candidate_assertion z JOIN cv.contact_revision r
   ON (r.tenant_id,r.scope_id,r.id)=(z.tenant_id,z.scope_id,z.contact_id) WHERE (z.tenant_id,z.scope_id)=(t,c.current_scope_id);
  items:=items||jsonb_build_array(jsonb_build_object('id',c.candidate_id,'display_name',label,'matched_fields',fields));
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'automatic_merge',false);
END $$;

CREATE FUNCTION cv.candidate_metadata_v2(after_id uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;p cv.policy_version;items jsonb:='[]';n integer:=0;next_id uuid;installed jsonb;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 installed:=cv.candidate_installed_limits()->'definition';
 IF cap IS NULL OR cap<1 OR cap>(installed->>'max_page_size')::integer THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';END IF;
 FOR p IN SELECT v.* FROM cv.policy_version v WHERE v.tenant_id=t AND v.kind<>'purpose' AND v.synthetic_only
 AND cv.policy_live(t,v.id,v.kind) AND cv.candidate_policy_definition_v2(v.kind,v.definition)
 AND (after_id IS NULL OR v.id>after_id) ORDER BY v.id LIMIT cap+1 LOOP
  n:=n+1;IF n>cap THEN EXIT;END IF;next_id:=p.id;
  PERFORM cv.policy_read_obligation_v2(t,p.id,p.kind);
  items:=items||jsonb_build_array(jsonb_build_object('id',p.id,'kind',p.kind,'version',p.version,'owner_user_id',p.owner_user_id,
   'owner_role',p.owner_role,'expires_at',p.expires_at,'synthetic_only',p.synthetic_only,'description',coalesce(p.definition->>'description',''),
   'source_kinds',CASE WHEN p.kind='source' THEN p.definition->'candidate_source_kinds' ELSE '[]'::jsonb END,
   'data_classes',CASE WHEN p.kind='retention' THEN p.definition->'candidate_data_classes' ELSE '[]'::jsonb END));
 END LOOP;
 RETURN jsonb_build_object('policies',items,'next_after',CASE WHEN n>cap THEN next_id ELSE NULL END,'limit',cap,
 'source_kinds',jsonb_build_array('staff_entry','candidate_provided','referral'),'constraints',installed,'actual_erasure','later_owner_required');
END $$;

CREATE FUNCTION cv.auth_policy_list_v2(after_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;cap integer;result jsonb;BEGIN
 a:=cv.staff_require_v2('staff.manage');SELECT (policy->>'page_size')::integer INTO cap FROM cv.auth_installation WHERE singleton;
 SELECT coalesce(jsonb_agg(value ORDER BY id),'[]') INTO result FROM (
  SELECT p.id,jsonb_build_object('policy_id',p.id,'kind',p.kind,'version',p.version,'owner_user_id',p.owner_user_id,
  'owner_role',p.owner_role,'expires_at',p.expires_at,'revoked',EXISTS(SELECT 1 FROM cv.policy_revocation r
   WHERE (r.tenant_id,r.policy_id)=(p.tenant_id,p.id)),'definition',p.definition) value
  FROM cv.policy_version p WHERE p.tenant_id=(a->>'tenant_id')::uuid AND p.kind<>'purpose'
  AND (after_id IS NULL OR p.id>after_id) ORDER BY p.id LIMIT cap
 ) page;RETURN result;
END $$;
CREATE FUNCTION cv.auth_policy_write_v2(op text,key uuid,payload cv.digest,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;w cv.auth_installation;prior cv.auth_command;result jsonb;p uuid;v cv.policy_version;owner text;BEGIN
 a:=cv.staff_require_v2('staff.manage');SELECT * INTO w FROM cv.auth_installation WHERE singleton FOR UPDATE;
 IF op IS NULL OR op NOT IN ('policy-activate','policy-revoke') OR key IS NULL OR payload IS NULL
 OR jsonb_typeof(body) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514';END IF;
 IF op='policy-activate' AND (body->>'kind' IS NULL OR body->>'kind' NOT IN ('source','consent','retention','erasure','resource')
 OR body->'definition'->>'candidate_policy_format' IS DISTINCT FROM 'candidate-role-v2'
 OR body->'definition' ?| ARRAY['candidate_purpose_ids','candidate_enabled']
 OR cv.candidate_policy_definition_v2(body->>'kind',body->'definition') IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'POLICY_INVALID' USING ERRCODE='23514';END IF;
 SELECT * INTO prior FROM cv.auth_command WHERE (instance_id,actor_id,operation,operation_key)=
  (w.instance_id,(a->>'user_id')::uuid,op,key);
 IF FOUND THEN
  IF prior.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514';END IF;
  IF op='policy-activate' THEN
   p:=(prior.result->>'policy_id')::uuid;
   PERFORM cv.policy_read_obligation_v2(w.tenant_id,p,prior.result->>'kind');
  END IF;RETURN prior.result;
 END IF;
 IF op='policy-activate' THEN
  IF body-ARRAY['kind','version','expires_at','definition']<>'{}' OR coalesce(btrim(body->>'version'),'')=''
  OR body->>'expires_at' IS NULL OR (body->>'expires_at')::timestamptz<=clock_timestamp()
  OR body->'definition'->'synthetic_only' IS DISTINCT FROM 'true'::jsonb
  OR body->'definition'->'production_approval' IS DISTINCT FROM 'false'::jsonb
  OR body->'definition'->>'clock' IS DISTINCT FROM 'database-utc' THEN
   RAISE EXCEPTION 'POLICY_INVALID' USING ERRCODE='23514';END IF;
  p:=gen_random_uuid();owner:=CASE WHEN w.realm='local' THEN 'workspace-admin' ELSE 'agency-admin' END;
  INSERT INTO cv.policy_version VALUES(w.tenant_id,p,body->>'kind',body->>'version',(a->>'user_id')::uuid,owner,
   true,clock_timestamp(),(body->>'expires_at')::timestamptz,body->'definition');
  result:=jsonb_build_object('policy_id',p,'kind',body->>'kind','version',body->>'version','owner_user_id',a->>'user_id',
   'owner_role',owner,'expires_at',body->>'expires_at','revoked',false,'definition',body->'definition');
  PERFORM cv.policy_read_obligation_v2(w.tenant_id,p,body->>'kind');
 ELSE
  IF body-ARRAY['policy_id','reason']<>'{}' THEN RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514';END IF;
  p:=(body->>'policy_id')::uuid;SELECT * INTO v FROM cv.policy_version WHERE (tenant_id,id)=(w.tenant_id,p) FOR UPDATE;
  IF NOT FOUND OR v.kind='purpose' THEN RAISE EXCEPTION 'ACCESS_DENIED' USING ERRCODE='42501';END IF;
  IF coalesce(btrim(body->>'reason'),'')='' THEN RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514';END IF;
  INSERT INTO cv.policy_revocation VALUES(w.tenant_id,p,clock_timestamp(),(a->>'user_id')::uuid,body->>'reason') ON CONFLICT DO NOTHING;
  result:=jsonb_build_object('committed',true);
 END IF;
 INSERT INTO cv.auth_command VALUES(w.instance_id,(a->>'user_id')::uuid,op,key,payload,result);
 INSERT INTO cv.auth_audit(instance_id,actor_id,action,record_id) VALUES(w.instance_id,(a->>'user_id')::uuid,op,p);
 RETURN result;
END $$;


-- Existing public and resource command guards, with purpose authorization removed.
CREATE OR REPLACE FUNCTION cv.publication_open(t uuid,p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT EXISTS(SELECT 1 FROM cv.publication j JOIN cv.position p ON (p.tenant_id,p.id)=(j.tenant_id,j.position_id)
 JOIN cv.company c ON (c.tenant_id,c.id)=(p.tenant_id,p.company_id)
 WHERE (j.tenant_id,j.id)=(t,publication_open.p) AND j.state='published' AND j.expires_at>statement_timestamp()
 AND p.removed_at IS NULL AND c.removed_at IS NULL
 AND cv.policy_live(t,j.source_policy_id,'source')
 AND cv.policy_live(t,j.consent_policy_id,'consent') AND cv.policy_live(t,j.retention_policy_id,'retention')
 AND cv.policy_live(t,j.erasure_policy_id,'erasure') AND cv.policy_live(t,j.resource_policy_id,'resource'))
$$;

CREATE OR REPLACE FUNCTION cv.accept_intake(proof text,displayed_publication uuid,displayed_snapshot uuid,
 displayed_consent uuid,applicant_name text,email text,phone text,explicit_consent boolean,operation_key uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE g cv.public_upload_grant; p cv.publication; resource jsonb; s uuid; intent uuid; doc uuid; result uuid;
 h cv.digest; existing cv.intake; cap integer; retention_seconds integer; expiry timestamptz; BEGIN
 SELECT * INTO g FROM cv.public_upload_grant WHERE proof_digest=encode(sha256(convert_to(proof,'UTF8')),'hex');
 IF NOT FOUND THEN RAISE EXCEPTION 'INTAKE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM cv.publication WHERE (tenant_id,id)=(g.tenant_id,g.publication_id) FOR UPDATE;
 IF NOT FOUND OR NOT cv.publication_open(p.tenant_id,p.id) OR p.id IS DISTINCT FROM displayed_publication
 OR p.snapshot_id IS DISTINCT FROM displayed_snapshot OR g.snapshot_id IS DISTINCT FROM displayed_snapshot OR p.consent_policy_id IS DISTINCT FROM displayed_consent
 OR NOT explicit_consent OR explicit_consent IS NULL OR g.expires_at<=clock_timestamp()
 THEN RAISE EXCEPTION 'INTAKE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM cv.policy_version WHERE tenant_id=p.tenant_id AND id IN
 (p.source_policy_id,p.consent_policy_id,p.retention_policy_id,p.erasure_policy_id,p.resource_policy_id)
 ORDER BY id FOR SHARE;
 SELECT definition INTO resource FROM cv.policy_version WHERE (tenant_id,id)=(p.tenant_id,p.resource_policy_id);
 cap:=(resource->>'public_submission_quota')::integer;
 SELECT (definition->>'retention_seconds')::integer INTO retention_seconds FROM cv.policy_version
 WHERE (tenant_id,id)=(p.tenant_id,p.retention_policy_id);
 IF cap IS NULL OR cap<=0 OR retention_seconds IS NULL OR retention_seconds<=0 OR
 (resource->>'max_pdf_bytes') IS NULL OR g.byte_count>(resource->>'max_pdf_bytes')::bigint OR
 coalesce(btrim(applicant_name),'')='' OR coalesce(btrim(email),'')='' AND coalesce(btrim(phone),'')='' OR
 length(applicant_name)>coalesce((resource->>'contact_max_characters')::integer,0) OR
 length(coalesce(email,''))>coalesce((resource->>'contact_max_characters')::integer,0) OR
 length(coalesce(phone,''))>coalesce((resource->>'contact_max_characters')::integer,0)
 THEN RAISE EXCEPTION 'INTAKE_INVALID' USING ERRCODE='23514'; END IF;
 h:=encode(sha256(convert_to(jsonb_build_array(displayed_publication,displayed_snapshot,displayed_consent,
 applicant_name,email,phone,g.content_digest,explicit_consent)::text,'UTF8')),'hex');
 SELECT * INTO existing FROM cv.intake WHERE tenant_id=p.tenant_id AND publication_id=p.id AND intake.operation_key=accept_intake.operation_key;
 IF FOUND THEN
  IF existing.payload_digest<>h OR existing.upload_grant_id<>g.id OR NOT EXISTS(SELECT 1 FROM cv.privacy_scope
  WHERE (tenant_id,id)=(existing.tenant_id,existing.scope_id) AND revoked_at IS NULL AND consent_expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'INTAKE_CONFLICT' USING ERRCODE='23514'; END IF;
  PERFORM cv.register_obligation('public',p.tenant_id,NULL,existing.receipt);
  RETURN existing.receipt;
 END IF;
 IF g.scope_id IS NOT NULL OR (SELECT count(*) FROM cv.intake WHERE tenant_id=p.tenant_id AND publication_id=p.id)>=cap
 THEN RAISE EXCEPTION 'INTAKE_LIMIT' USING ERRCODE='23514'; END IF;
 SELECT least(clock_timestamp()+make_interval(secs=>retention_seconds),min(expires_at)) INTO expiry
 FROM cv.policy_version WHERE tenant_id=p.tenant_id AND id IN
 (p.source_policy_id,p.consent_policy_id,p.retention_policy_id,p.erasure_policy_id,p.resource_policy_id);
 s:=gen_random_uuid();intent:=gen_random_uuid();doc:=gen_random_uuid();result:=gen_random_uuid();
 INSERT INTO cv.privacy_scope VALUES(p.tenant_id,s,NULL,NULL,gen_random_uuid(),p.source_policy_id,
 p.consent_policy_id,p.retention_policy_id,p.erasure_policy_id,p.resource_policy_id,
 clock_timestamp(),expiry,NULL,g.synthetic,clock_timestamp());
 UPDATE cv.public_upload_grant SET scope_id=s WHERE (tenant_id,id)=(g.tenant_id,g.id);
 INSERT INTO cv.contact_revision VALUES(p.tenant_id,s,gen_random_uuid(),1,applicant_name,email,phone,NULL);
 -- A validated grant supplies a durable database intent, not a physical-file success claim.
 INSERT INTO cv.file_intent VALUES(p.tenant_id,s,intent,g.object_key,'intake','committed',g.byte_count,g.content_digest,expiry,1);
 INSERT INTO cv.document_version VALUES(p.tenant_id,s,doc,intent,1,g.content_digest,'application/pdf',g.byte_count,g.validated_at,clock_timestamp());
 INSERT INTO cv.intake VALUES(p.tenant_id,s,gen_random_uuid(),p.id,p.snapshot_id,g.id,doc,result,operation_key,h,
 clock_timestamp(),g.validated_at,1,'pending');
 IF NOT cv.publication_open(p.tenant_id,p.id) THEN RAISE EXCEPTION 'INTAKE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 PERFORM cv.register_obligation('public',p.tenant_id,NULL,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.move_stage(scope uuid,application uuid,expected_revision integer,target cv.stage,reason text,operation_key uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a record; row cv.application; p uuid; h cv.digest; result uuid; allowed boolean; BEGIN
 SELECT * INTO a FROM cv.current_authority();
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
 p:=cv.lock_scope_v2(scope);
 h:=encode(sha256(convert_to(jsonb_build_array(scope,application,expected_revision,target,reason)::text,'UTF8')),'hex');
 result:=cv.command_begin_v2('application.stage',operation_key,h);
 IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO row FROM cv.application WHERE (tenant_id,scope_id,id)=(a.tenant_id,scope,move_stage.application) FOR UPDATE;
 IF NOT FOUND OR row.revision IS DISTINCT FROM expected_revision OR row.removed_at IS NOT NULL THEN
  RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='40001'; END IF;
 allowed:= (row.stage='received' AND target='evaluating')
 OR (row.stage='evaluating' AND target='interview') OR (row.stage='interview' AND target='hired')
 OR (row.stage IN ('received','evaluating','interview') AND target='not_continuing')
 OR (coalesce(btrim(reason),'')<>'' AND ((row.stage='evaluating' AND target='received')
 OR (row.stage='interview' AND target='evaluating')
 OR (row.stage IN ('hired','not_continuing') AND target='received' AND a.role='admin')));
 IF allowed IS NOT TRUE THEN RAISE EXCEPTION 'STAGE_TRANSITION_DENIED' USING ERRCODE='23514'; END IF;
 UPDATE cv.application SET stage=target,revision=revision+1 WHERE (tenant_id,scope_id,id)=(a.tenant_id,scope,move_stage.application);
 result:=gen_random_uuid();
 INSERT INTO cv.stage_event(tenant_id,scope_id,id,application_id,from_stage,to_stage,revision,actor_id,reason)
 VALUES(a.tenant_id,scope,result,application,row.stage,target,row.revision+1,a.user_id,reason);
 PERFORM cv.command_finish_v2('application.stage',operation_key,h,scope,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.claim_extraction(scope uuid,content cv.digest,parser cv.digest,normalization cv.digest,definition jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a record; result uuid; BEGIN
 SELECT * INTO a FROM cv.current_authority();
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM cv.lock_scope_v2(scope);
 INSERT INTO cv.extraction(tenant_id,scope_id,id,content_digest,parser_digest,normalization_digest,definition,state)
 VALUES(a.tenant_id,scope,gen_random_uuid(),content,parser,normalization,definition,'claimed')
 ON CONFLICT(tenant_id,scope_id,content_digest,parser_digest,normalization_digest) DO NOTHING RETURNING id INTO result;
 IF result IS NULL THEN
  SELECT id INTO result FROM cv.extraction WHERE (tenant_id,scope_id,content_digest,parser_digest,normalization_digest)
  =(a.tenant_id,scope,content,parser,normalization) AND cv.extraction.definition=claim_extraction.definition;
  IF result IS NULL THEN RAISE EXCEPTION 'DEFINITION_CONFLICT' USING ERRCODE='23514'; END IF;
 ELSE
  INSERT INTO cv.audit_event(tenant_id,id,actor_id,scope_id,action,record_id)
  VALUES(a.tenant_id,gen_random_uuid(),a.user_id,scope,'extraction.claim',result);
 END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.claim_evaluation(scope uuid,target_position uuid,rubric uuid,jd uuid,engine uuid,facts cv.digest,calculation cv.digest,definition jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 RAISE EXCEPTION 'PROFILE_SOURCE_REQUIRED' USING ERRCODE='23514';
END $$;

CREATE OR REPLACE FUNCTION cv.claim_evaluation(scope uuid,target_position uuid,rubric uuid,jd uuid,engine uuid,facts cv.digest,calculation cv.digest,definition jsonb,profile uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a record; result uuid; BEGIN
 SELECT * INTO a FROM cv.current_authority();
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM cv.lock_scope_v2(scope);
 INSERT INTO cv.evaluation(tenant_id,scope_id,id,position_id,rubric_id,jd_id,engine_id,
 factual_digest,calculation_digest,calculation_definition,state,source_profile_id)
 VALUES(a.tenant_id,scope,gen_random_uuid(),target_position,rubric,jd,engine,facts,calculation,definition,'claimed',profile)
 ON CONFLICT(tenant_id,scope_id,position_id,factual_digest,calculation_digest) DO NOTHING RETURNING id INTO result;
 IF result IS NULL THEN
  SELECT id INTO result FROM cv.evaluation WHERE
  (tenant_id,scope_id,position_id,factual_digest,calculation_digest,rubric_id,jd_id,engine_id)
  =(a.tenant_id,scope,target_position,facts,calculation,rubric,jd,engine) AND calculation_definition=definition;
  IF result IS NULL THEN RAISE EXCEPTION 'DEFINITION_CONFLICT' USING ERRCODE='23514'; END IF;
 ELSE
  INSERT INTO cv.audit_event(tenant_id,id,actor_id,scope_id,action,record_id)
  VALUES(a.tenant_id,gen_random_uuid(),a.user_id,scope,'evaluation.claim',result);
 END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION cv.erase_scope(scope uuid,request_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a record; p uuid; BEGIN
 SELECT * INTO a FROM cv.current_authority();
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM cv.staff_require_v2('staff.manage');
 SELECT id INTO p FROM cv.privacy_scope WHERE (tenant_id,id)=(a.tenant_id,scope) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SCOPE_DENIED' USING ERRCODE='42501'; END IF;
 -- Erasure must still work after consent expiry/revocation; admin and erasure policy are separate authority.
 IF NOT EXISTS(SELECT 1 FROM cv.privacy_scope s WHERE (s.tenant_id,s.id)=(a.tenant_id,scope)
 AND cv.policy_live(s.tenant_id,s.erasure_policy_id,'erasure')) THEN
  RAISE EXCEPTION 'ERASURE_POLICY_REQUIRED' USING ERRCODE='42501'; END IF;
 INSERT INTO cv.erasure_request(tenant_id,id,scope_id,actor_id,status) VALUES(a.tenant_id,request_id,scope,a.user_id,'requested');
 INSERT INTO cv.erasure_file SELECT a.tenant_id,request_id,object_key,NULL FROM cv.file_intent WHERE (tenant_id,scope_id)=(a.tenant_id,scope);
 INSERT INTO cv.erasure_context VALUES(pg_backend_pid(),pg_current_xact_id(),a.tenant_id,scope)
 ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id,tenant_id=excluded.tenant_id,scope_id=excluded.scope_id;
 DELETE FROM cv.privacy_scope WHERE (tenant_id,id)=(a.tenant_id,scope);
 UPDATE cv.erasure_request SET status=CASE WHEN EXISTS(SELECT 1 FROM cv.erasure_file WHERE (tenant_id,cv.erasure_file.request_id)=(a.tenant_id,erase_scope.request_id))
 THEN 'files_pending' ELSE 'database_purged' END WHERE (tenant_id,id)=(a.tenant_id,erase_scope.request_id);
 DELETE FROM cv.erasure_context WHERE backend_pid=pg_backend_pid();
 RETURN request_id;
END $$;

CREATE OR REPLACE FUNCTION cv.review_intake(scope uuid,intake_id uuid,expected_revision integer,decision text,
 chosen_candidate uuid,reason text,operation_key uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a record; i cv.intake; p uuid; h cv.digest; result uuid; person uuid; app uuid; position uuid; BEGIN
 SELECT * INTO a FROM cv.current_authority();
 IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
 p:=cv.lock_scope_v2(scope);
 h:=encode(sha256(convert_to(jsonb_build_array(scope,intake_id,expected_revision,decision,chosen_candidate,reason)::text,'UTF8')),'hex');
 result:=cv.command_begin_v2('intake.review',operation_key,h);
 IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM cv.intake WHERE (tenant_id,scope_id,id)=(a.tenant_id,scope,review_intake.intake_id) FOR UPDATE;
 IF NOT FOUND OR i.revision IS DISTINCT FROM expected_revision OR i.state<>'pending' OR coalesce(btrim(reason),'')=''
 OR decision IS NULL OR decision NOT IN ('link','create','reject') THEN RAISE EXCEPTION 'REVIEW_CONFLICT' USING ERRCODE='23514'; END IF;
 IF decision IN ('link','create') THEN
  IF NOT EXISTS(SELECT 1 FROM cv.document_version d JOIN cv.file_intent f
  ON (f.tenant_id,f.scope_id,f.id)=(d.tenant_id,d.scope_id,d.intent_id)
  WHERE (d.tenant_id,d.scope_id,d.id)=(a.tenant_id,scope,i.document_id) AND f.state='finalized') THEN
   RAISE EXCEPTION 'FILE_NOT_FINALIZED' USING ERRCODE='23514'; END IF;
  IF decision='create' THEN
   IF chosen_candidate IS NOT NULL THEN RAISE EXCEPTION 'REVIEW_INVALID' USING ERRCODE='23514'; END IF;
   person:=gen_random_uuid(); INSERT INTO cv.candidate VALUES(a.tenant_id,person,1,NULL);
  ELSE
   person:=chosen_candidate;
   IF NOT EXISTS(SELECT 1 FROM cv.candidate c WHERE (c.tenant_id,c.id)=(a.tenant_id,person) AND c.removed_at IS NULL
   AND EXISTS(SELECT 1 FROM cv.privacy_scope s WHERE (s.tenant_id,s.candidate_id)=(c.tenant_id,c.id) AND cv.scope_allowed(s.tenant_id,s.id)))
   THEN RAISE EXCEPTION 'PERSON_DENIED' USING ERRCODE='42501'; END IF;
  END IF;
  UPDATE cv.privacy_scope SET candidate_id=person WHERE (tenant_id,id)=(a.tenant_id,scope);
  SELECT position_id INTO position FROM cv.publication_snapshot WHERE (tenant_id,id)=(a.tenant_id,i.snapshot_id);
  app:=gen_random_uuid(); INSERT INTO cv.application VALUES(a.tenant_id,scope,app,person,position,'received',1,NULL);
 ELSE
  IF chosen_candidate IS NOT NULL THEN RAISE EXCEPTION 'REVIEW_INVALID' USING ERRCODE='23514'; END IF;
 END IF;
 result:=gen_random_uuid();
 INSERT INTO cv.intake_review VALUES(a.tenant_id,scope,result,i.id,decision,person,app,a.user_id,reason,clock_timestamp());
 UPDATE cv.intake SET state=CASE WHEN decision='reject' THEN 'rejected' ELSE 'linked' END,revision=revision+1
 WHERE (tenant_id,scope_id,id)=(a.tenant_id,scope,i.id);
 PERFORM cv.command_finish_v2('intake.review',operation_key,h,scope,result);
 RETURN result;
END $$;

CREATE FUNCTION cv.command_resolve_legacy_v2(domain text,op text,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;u uuid;n bigint;result uuid;operation text;c cv.candidate_profile_v2;BEGIN
 IF domain IS NULL OR domain NOT IN ('company','position','rubric','candidate') OR op IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';END IF;
 a:=cv.staff_require_v2(CASE domain WHEN 'company' THEN 'company.read' WHEN 'candidate' THEN 'candidate.read' ELSE 'position.read' END);
 t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;operation:=domain||'.'||op;
 IF domain='candidate' THEN
  SELECT count(*) INTO n FROM cv.candidate_command z WHERE (z.tenant_id,z.actor_id,z.operation,z.operation_key)=(t,u,op,key);
  IF n<>1 THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';END IF;
  SELECT candidate_id INTO result FROM cv.candidate_command z WHERE (z.tenant_id,z.actor_id,z.operation,z.operation_key)=(t,u,op,key);
  c:=cv.candidate_profile_guard_v2(t,result,false);
  PERFORM cv.candidate_read_record_v2(c);
 ELSE
  SELECT count(*) INTO n FROM cv.command_result z WHERE (z.tenant_id,z.actor_id,z.operation,z.operation_key)=(t,u,operation,key);
  IF n<>1 THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';END IF;
  SELECT result_id INTO result FROM cv.command_result z WHERE (z.tenant_id,z.actor_id,z.operation,z.operation_key)=(t,u,operation,key);
  IF (domain='company' AND NOT EXISTS(SELECT 1 FROM cv.company WHERE (tenant_id,id)=(t,result)))
  OR (domain='position' AND NOT EXISTS(SELECT 1 FROM cv.position WHERE (tenant_id,id)=(t,result))
   AND NOT EXISTS(SELECT 1 FROM cv.jd_version WHERE (tenant_id,id)=(t,result)))
  OR (domain='rubric' AND NOT EXISTS(SELECT 1 FROM cv.rubric_definition WHERE (tenant_id,id)=(t,result))
   AND NOT EXISTS(SELECT 1 FROM cv.job_source_version WHERE (tenant_id,id)=(t,result))) THEN
   RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';END IF;
 END IF;
 RETURN jsonb_build_object('operation',operation,'result_id',result,'reconciled',true);
END $$;

CREATE OR REPLACE FUNCTION cv.validate_transaction() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM cv.candidate_validate_final();
 PERFORM cv.validate_pre_candidate_transaction();
 IF session_user='cv_runtime' THEN
  PERFORM cv.policy_reads_validate_v2();
  PERFORM cv.staff_validate_final_v2();
 END IF;
 PERFORM cv.candidate_validate_final();
 IF session_user='cv_runtime' THEN
  -- All policy/session locks are now held; close both clocks after nested waits.
  PERFORM cv.policy_reads_validate_v2();
  PERFORM cv.staff_validate_final_v2();
 END IF;
END $$;

CREATE FUNCTION cv.role_final_trigger_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF session_user='cv_runtime' THEN PERFORM cv.validate_transaction();END IF;
 RETURN NULL;
END $$;

-- These legacy rows are now history only. No current-purpose projection is exposed.
-- Their SELECT grants were made by the migration owner, not by cv_guard.
RESET ROLE;
REVOKE SELECT ON cv.candidate_context,cv.candidate_change,cv.candidate_command,cv.candidate_legacy_lineage_v2
 FROM cv_runtime;
SET ROLE cv_guard;

DO $$ DECLARE p record;n text;BEGIN
 -- Retire every old purpose-selected entrypoint, including renamed implementation
 -- aliases. Do not grant a wrapper that selects a purpose on the caller's behalf.
 FOR p IN SELECT x.oid::regprocedure identity FROM pg_proc x JOIN pg_namespace n ON n.oid=x.pronamespace
 WHERE n.nspname='cv' AND x.proname IN (
 'company_authorize','company_purposes_v1','company_owners_v1','company_write_v1','position_write_v1','rubric_write_v1',
 'candidate_authorize','candidate_context_guard','candidate_record','candidate_read_record','candidate_get_v1','candidate_page_v1',
 'candidate_history_v1','candidate_duplicates_v1','candidate_metadata_v1','candidate_write_v1','candidate_write_0036',
 'candidate_read_cap','candidate_policy_pins','auth_policy_list','auth_policy_write','auth_policy_write_0019',
 'rename_company','command_begin','command_finish','lock_scope') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,cv_runtime,cv_public,cv_probe',p.identity);
 END LOOP;
 FOR p IN SELECT x.oid::regprocedure identity FROM pg_proc x JOIN pg_namespace n ON n.oid=x.pronamespace
 WHERE n.nspname='cv' AND x.proname IN (
 'auth_policy_list_v2',
 'auth_policy_write_v2',
 'candidate_duplicates_v2',
 'candidate_get_v2',
 'candidate_history_record_v2',
 'candidate_history_v2',
 'candidate_metadata_v2',
 'candidate_page_v2',
 'candidate_policy_definition_v2',
 'candidate_policy_pins_v2',
 'candidate_profile_guard_v2',
 'candidate_read_cap_v2',
 'candidate_read_record_v2',
 'candidate_record_v2',
 'candidate_write_v2',
 'command_begin_v2',
 'command_finish_v2',
 'command_resolve_legacy_v2',
 'company_authorize_v2',
 'company_owners_v2',
 'company_write_v2',
 'lock_scope_v2',
 'policy_read_obligation_v2',
 'policy_reads_validate_v2',
 'position_write_v2',
 'role_final_trigger_v2',
 'rubric_write_v2',
 'staff_require_v2',
 'staff_role_obligation_v2',
 'staff_validate_final_v2') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,cv_runtime,cv_public,cv_probe',p.identity);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION cv.staff_require_v2(text),cv.company_authorize_v2(),cv.company_owners_v2(uuid,integer),
 cv.company_write_v2(text,uuid,integer,uuid,jsonb,jsonb),cv.position_write_v2(text,uuid,uuid,integer,uuid,jsonb,jsonb),
 cv.rubric_write_v2(text,uuid,uuid,integer,uuid,jsonb),cv.candidate_get_v2(uuid),
 cv.candidate_page_v2(uuid,text,boolean,integer,jsonb),cv.candidate_history_v2(uuid,integer,integer),
 cv.candidate_duplicates_v2(uuid,integer),cv.candidate_metadata_v2(uuid,integer),
 cv.candidate_write_v2(text,uuid,integer,uuid,jsonb,jsonb),cv.command_resolve_legacy_v2(text,text,uuid),
 cv.auth_policy_list_v2(uuid),cv.auth_policy_write_v2(text,uuid,cv.digest,jsonb) TO cv_runtime;

-- Final checks on new relation mutations also protect ordinary direct SQL callers
-- that have not used the Python transaction owner. Early checks never clear state.
RESET ROLE;
-- Table ACLs and triggers remain under their actual migration-owner authority.
DO $$ DECLARE name text;BEGIN
 FOREACH name IN ARRAY ARRAY['candidate_profile_v2','candidate_legacy_lineage_v2','candidate_change_v2','command_result_v2'] LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='cv' AND c.relname=name AND c.relowner='cv_migrator'::regrole
    AND c.relrowsecurity AND c.relforcerowsecurity) THEN
   RAISE EXCEPTION 'MIGRATION_RELATION_OWNER_REQUIRED' USING ERRCODE='42501';END IF;
  EXECUTE format('REVOKE ALL ON cv.%I FROM PUBLIC,cv_runtime,cv_public,cv_probe',name);
 END LOOP;
END $$;
CREATE CONSTRAINT TRIGGER final_role AFTER INSERT OR UPDATE ON cv.candidate_profile_v2
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cv.role_final_trigger_v2();
CREATE CONSTRAINT TRIGGER final_role AFTER INSERT ON cv.candidate_change_v2
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cv.role_final_trigger_v2();
CREATE CONSTRAINT TRIGGER final_role AFTER INSERT ON cv.command_result_v2
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cv.role_final_trigger_v2();
DO $$ DECLARE r record;cols text;BEGIN
 FOR r IN SELECT c.oid,c.conname,c.conrelid::regclass relation,c.conkey FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid IN ('cv.candidate_profile_v2'::regclass,'cv.candidate_legacy_lineage_v2'::regclass,
 'cv.candidate_change_v2'::regclass,'cv.command_result_v2'::regclass)
 AND NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.conrelid AND i.indisvalid
 AND (i.indkey::smallint[])[0:cardinality(c.conkey)-1]=c.conkey) LOOP
  SELECT string_agg(quote_ident(a.attname),',' ORDER BY x.ordinality) INTO cols
  FROM unnest(r.conkey) WITH ORDINALITY x(attnum,ordinality)
  JOIN pg_attribute a ON a.attrelid=r.relation AND a.attnum=x.attnum;
  EXECUTE format('CREATE INDEX %I ON %s(%s)','fk_'||substr(md5(r.conname||r.relation::text),1,20),r.relation,cols);
 END LOOP;
END $$;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;

