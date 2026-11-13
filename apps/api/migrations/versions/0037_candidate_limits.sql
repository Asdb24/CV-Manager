-- Operational authority only: no backfill or change to policies/personal history.
CREATE TABLE cv.candidate_limit_revision (
 instance_id uuid NOT NULL REFERENCES cv.auth_installation(instance_id),
 revision integer NOT NULL CHECK(revision>0),
 definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
 configured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 configured_by text NOT NULL CHECK(configured_by='cv_migrator'),
 PRIMARY KEY(instance_id,revision)
);
ALTER TABLE cv.candidate_limit_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.candidate_limit_revision FORCE ROW LEVEL SECURITY;
CREATE POLICY guard_read ON cv.candidate_limit_revision FOR SELECT TO cv_guard USING(true);
CREATE POLICY guard_insert ON cv.candidate_limit_revision FOR INSERT TO cv_guard WITH CHECK(true);
REVOKE ALL ON cv.candidate_limit_revision FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.candidate_limit_revision TO cv_guard;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.candidate_limit_revision
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON cv.candidate_limit_revision
 FOR EACH STATEMENT EXECUTE FUNCTION cv.immutable_row();

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.candidate_configure_limits(instance uuid,expected_revision integer,definition jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE current_revision integer:=0; current_definition jsonb; dimension text; raw text;
 dimensions constant text[]:=ARRAY['name_characters','email_characters','phone_characters',
 'source_characters','reason_characters','page_size','max_page_size','search_characters','duplicate_limit'];
BEGIN
 IF session_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'OPERATOR_REQUIRED' USING ERRCODE='42501'; END IF;
 -- Same installation-first order as auth_bind and authentication administration.
 PERFORM 1 FROM cv.auth_installation w WHERE w.instance_id=instance FOR UPDATE;
 IF NOT FOUND OR expected_revision IS NULL OR expected_revision<0 THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 IF jsonb_typeof(definition) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 IF NOT definition ?& (ARRAY['version']||dimensions)
 OR definition-(ARRAY['version']||dimensions)<>'{}'::jsonb
 OR jsonb_typeof(definition->'version') IS DISTINCT FROM 'string'
 OR char_length(definition->>'version')<1 THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 FOREACH dimension IN ARRAY dimensions LOOP
  raw:=definition->>dimension;
  IF jsonb_typeof(definition->dimension) IS DISTINCT FROM 'number'
  OR raw !~ '^[1-9][0-9]{0,9}$' THEN
   RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
  -- Representation boundary for the existing integer-signature SQL, not a cap default.
  IF raw::numeric>2147483647 THEN
   RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 END LOOP;
 IF (definition->>'page_size')::integer>(definition->>'max_page_size')::integer
 OR (definition->>'duplicate_limit')::integer>(definition->>'max_page_size')::integer THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 SELECT r.revision,r.definition INTO current_revision,current_definition
 FROM cv.candidate_limit_revision r WHERE r.instance_id=instance ORDER BY r.revision DESC LIMIT 1;
 IF NOT FOUND THEN current_revision:=0; END IF;
 IF current_definition IS NOT DISTINCT FROM definition THEN RETURN current_revision; END IF;
 IF expected_revision<>current_revision THEN
  RAISE EXCEPTION 'CANDIDATE_REVISION_CONFLICT' USING ERRCODE='P1103'; END IF;
 IF current_revision=2147483647 THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 INSERT INTO cv.candidate_limit_revision(instance_id,revision,definition,configured_by)
 VALUES(instance,current_revision+1,definition,session_user);
 RETURN current_revision+1;
END $$;

CREATE FUNCTION cv.candidate_installed_limits() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE installation uuid; authority jsonb; result jsonb; BEGIN
 -- Acquire installation before auth_current can inspect staff authority. This
 -- shared lock also prevents an operator changing the profile before commit.
 SELECT w.instance_id INTO installation FROM cv.auth_installation w WHERE w.singleton FOR SHARE;
 authority:=cv.auth_current();
 IF installation IS DISTINCT FROM (authority->>'instance_id')::uuid THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 SELECT jsonb_build_object('revision',r.revision,'definition',r.definition) INTO result
 FROM cv.candidate_limit_revision r WHERE r.instance_id=(authority->>'instance_id')::uuid
 ORDER BY r.revision DESC LIMIT 1;
 IF result IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 RETURN result;
END $$;

ALTER FUNCTION cv.candidate_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb)
 RENAME TO candidate_write_0036;
REVOKE ALL ON FUNCTION cv.candidate_write_0036(text,uuid,integer,uuid,uuid,jsonb,jsonb)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
CREATE FUNCTION cv.candidate_write_v1(op text,target uuid,expected integer,purpose uuid,key uuid,body jsonb,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE installed jsonb; BEGIN
 installed:=cv.candidate_installed_limits();
 IF bounds IS DISTINCT FROM installed->'definition' THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 RETURN cv.candidate_write_0036(op,target,expected,purpose,key,body,installed->'definition');
END $$;

REVOKE ALL ON FUNCTION cv.candidate_configure_limits(uuid,integer,jsonb),
 cv.candidate_installed_limits(),cv.candidate_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.candidate_configure_limits(uuid,integer,jsonb) TO cv_migrator;
GRANT EXECUTE ON FUNCTION cv.candidate_installed_limits(),
 cv.candidate_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
