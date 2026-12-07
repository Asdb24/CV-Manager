-- Fairness check (fc-v1, M3 phase 9). Staff ask whether the AI would read an application's
-- CV differently if the candidate were someone else: the API builds a twin of the CV in
-- memory (another name, gender, age and hometown, fixed synthetic values), reads both the way
-- the AI input is built and compares them. When staff ask, it runs the AI on both and
-- compares the criterion levels.
--
-- A check stores no CV text, no name and no twin: only which CV and rubric were checked, how
-- many values were swapped, how many lines the AI would read differently and, after an AI
-- run, the level of each criterion for the CV and for its twin. It lives in the
-- application's privacy scope, so erasing the scope removes it. A check never scores,
-- blocks or reorders anything and never reaches a report or the CSV.
CREATE TABLE cv.fairness_check (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, id uuid NOT NULL,
 application_id uuid NOT NULL, position_id uuid NOT NULL,
 -- The application's pinned rubric when the check ran.
 rubric_definition_id uuid NOT NULL,
 -- The CV upload (storage document) both versions were read from.
 document_id uuid NOT NULL,
 version text NOT NULL CHECK (version='fc-v1'),
 swaps integer NOT NULL CHECK (swaps BETWEEN 0 AND 999999),
 differences integer NOT NULL CHECK (differences BETWEEN 0 AND 999999),
 ai_state text NOT NULL CHECK (ai_state IN ('not_run','completed','failed')),
 ai_code text CHECK (ai_code IS NULL OR ai_code ~ '^[A-Z][A-Z0-9_]{0,63}$'),
 -- After an AI run: [{"criterion_key", "original", "twin"}], a level 1-5 or null ("Chưa rõ"),
 -- one per criterion of the rubric (at most 64, as rubric_criteria_limit).
 levels jsonb CHECK (levels IS NULL OR jsonb_typeof(levels)='array'),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,scope_id,id),
 UNIQUE (tenant_id,id),
 CHECK ((ai_state='completed')=(levels IS NOT NULL)),
 CHECK ((ai_state='failed')=(ai_code IS NOT NULL)),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,scope_id,application_id,position_id)
  REFERENCES cv.application(tenant_id,scope_id,id,position_id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,position_id,rubric_definition_id)
  REFERENCES cv.rubric_definition(tenant_id,position_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE INDEX fairness_check_application
 ON cv.fairness_check(tenant_id,application_id,created_at DESC,id);
-- Checks are recorded, never changed; only the privacy-scope erasure removes them.
CREATE TRIGGER immutable BEFORE UPDATE ON cv.fairness_check
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();

ALTER TABLE cv.fairness_check ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.fairness_check FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.fairness_check TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.fairness_check FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.fairness_check TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Matches cv_foundation.fairness_contracts.FairnessRecord.
CREATE FUNCTION cv.fairness_check_record_v1(c cv.fairness_check) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',c.id,'application_id',c.application_id,
  'rubric_definition_id',c.rubric_definition_id,'rubric_version',d.version,
  'document_id',c.document_id,'version',c.version,'swaps',c.swaps,
  'differences',c.differences,'ai_state',c.ai_state,'ai_code',c.ai_code,'levels',c.levels,
  'created_by',c.created_by,'created_at',c.created_at)
 FROM cv.rubric_definition d
 WHERE (d.tenant_id,d.position_id,d.id)=(c.tenant_id,c.position_id,c.rubric_definition_id)
$$;

-- What a check reads: the application's pinned rubric with its JD, and the stored extraction
-- of its current CV (the integrity source's CV and consent rule). Without a ready extraction
-- the CV fields are null. A pin that is not an approved rubric is refused as for AI.
CREATE FUNCTION cv.fairness_source_v1(target uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; f cv.file_intent; name_scope uuid;
 e cv.staff_pdf_extraction; n integer; rd cv.rubric_definition;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF target IS NULL OR definition IS NULL THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 a:=cv.application_read_row_v1(t,target);
 SELECT coalesce(pr.current_scope_id,a.scope_id) INTO name_scope FROM (SELECT 1) one
 LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(t,a.candidate_id);
 PERFORM cv.candidate_obligation(t,name_scope,true,false);
 IF a.rubric_definition_id IS NOT NULL THEN
  SELECT * INTO rd FROM cv.rubric_definition
  WHERE (tenant_id,position_id,id)=(t,a.position_id,a.rubric_definition_id);
 END IF;
 IF rd.id IS NULL OR rd.status<>'approved' THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 f:=cv.integrity_file_v1(t,a,definition);
 IF f.id IS NOT NULL THEN
  SELECT * INTO e FROM cv.staff_pdf_extraction x
  WHERE (x.tenant_id,x.scope_id,x.instance_id,x.content_digest,x.definition_digest)=
   (t,a.scope_id,f.storage_instance_id,f.content_digest,definition);
  SELECT p.version_number INTO n FROM cv.staff_pdf_upload p
  WHERE (p.tenant_id,p.scope_id,p.intent_id)=(t,a.scope_id,f.id);
 END IF;
 RETURN jsonb_build_object('application_id',a.id,'scope_id',a.scope_id,'rubric_definition_id',rd.id,
  'rubric_version',rd.version,
  'position_title',(SELECT p.title FROM cv.position p WHERE (p.tenant_id,p.id)=(t,a.position_id)),
  'jd_text',(SELECT d.content FROM cv.jd_version d
   WHERE (d.tenant_id,d.position_id,d.id)=(t,a.position_id,rd.jd_id)),
  'definition',rd.definition,
  'document_id',CASE WHEN e.result IS NULL THEN NULL ELSE f.storage_document_id END,
  'version_number',CASE WHEN e.result IS NULL THEN NULL ELSE n END,
  'result_digest',e.result_digest,'extraction',e.result);
END $$;

-- Runner: whether the application a fairness task reads may still be read: the application
-- and its candidate are there and not archived, and the consent of the candidate's current
-- privacy scope is neither revoked nor expired (the scope rules of scope_allowed, which needs a
-- staff session the runner does not have). An erased scope removes the application, so the
-- answer is then false. It is asked right before each model turn of the task, as
-- ai_job_running_v1 is for a job. It returns no data: the caller must know both ids, which only
-- the API that queued the task holds in memory.
CREATE FUNCTION cv.fairness_source_live_v1(scope uuid,target uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a cv.application; profile cv.candidate_profile_v2; s cv.privacy_scope;
BEGIN
 IF scope IS NULL OR target IS NULL THEN RETURN false; END IF;
 SELECT * INTO a FROM cv.application WHERE (scope_id,id)=(scope,target);
 IF NOT FOUND OR a.removed_at IS NOT NULL THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM cv.candidate c
  WHERE (c.tenant_id,c.id)=(a.tenant_id,a.candidate_id) AND c.removed_at IS NULL) THEN
  RETURN false;
 END IF;
 SELECT * INTO profile FROM cv.candidate_profile_v2
 WHERE (tenant_id,candidate_id)=(a.tenant_id,a.candidate_id);
 IF FOUND AND profile.archived_at IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO s FROM cv.privacy_scope
 WHERE (tenant_id,id)=(a.tenant_id,coalesce(profile.current_scope_id,a.scope_id));
 RETURN FOUND AND s.revoked_at IS NULL
  AND (s.consent_expires_at IS NULL OR s.consent_expires_at>clock_timestamp());
END $$;

-- Records one check. The rubric must still be the application's pin and the document one of
-- its scope's uploads. A resent request returns its check (replayed: true).
CREATE FUNCTION cv.fairness_check_add_v1(target uuid,key uuid,body jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; a cv.application; c cv.fairness_check;
 fingerprint cv.digest; prior uuid; item jsonb; keys text[] := '{}'; state text; levels jsonb;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 state:=body->>'ai_state';
 levels:=CASE WHEN jsonb_typeof(body->'levels')='array' THEN body->'levels' END;
 IF target IS NULL OR key IS NULL OR coalesce(jsonb_typeof(body),'')<>'object'
 OR coalesce(body->>'version','')<>'fc-v1'
 OR coalesce(jsonb_typeof(body->'swaps'),'')<>'number' OR body->>'swaps' !~ '^[0-9]{1,6}$'
 OR coalesce(jsonb_typeof(body->'differences'),'')<>'number'
 OR body->>'differences' !~ '^[0-9]{1,6}$'
 OR coalesce(jsonb_typeof(body->'rubric_definition_id'),'')<>'string'
 OR coalesce(jsonb_typeof(body->'document_id'),'')<>'string'
 OR coalesce(state,'') NOT IN ('not_run','completed','failed')
 OR (state='completed')<>(levels IS NOT NULL)
 OR (state='failed')<>(coalesce(jsonb_typeof(body->'ai_code'),'')='string')
 OR (state<>'completed' AND coalesce(jsonb_typeof(body->'levels'),'null')<>'null')
 OR (state<>'failed' AND coalesce(jsonb_typeof(body->'ai_code'),'null')<>'null')
 OR (levels IS NOT NULL AND jsonb_array_length(levels) NOT BETWEEN 1 AND 64) THEN
  RAISE EXCEPTION 'FAIRNESS_INPUT_INVALID' USING ERRCODE='P1951';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(coalesce(levels,'[]'::jsonb)) LOOP
  IF jsonb_typeof(item)<>'object' OR coalesce(jsonb_typeof(item->'criterion_key'),'')<>'string'
  OR (SELECT count(*) FROM jsonb_object_keys(item))<>3
  OR item->>'criterion_key' !~ '^[a-z][a-z0-9_]{0,63}$'
  OR item->>'criterion_key'=ANY(keys)
  OR coalesce(jsonb_typeof(item->'original'),'')NOT IN ('number','null')
  OR coalesce(jsonb_typeof(item->'twin'),'') NOT IN ('number','null')
  OR (jsonb_typeof(item->'original')='number' AND (item->>'original') NOT IN ('1','2','3','4','5'))
  OR (jsonb_typeof(item->'twin')='number' AND (item->>'twin') NOT IN ('1','2','3','4','5')) THEN
   RAISE EXCEPTION 'FAIRNESS_INPUT_INVALID' USING ERRCODE='P1951';
  END IF;
  keys:=keys||(item->>'criterion_key');
 END LOOP;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(a.scope_id,target,body));
 prior:=cv.phase12_command_begin_v1('evaluation.fairness_check',key,fingerprint);
 PERFORM cv.lock_scope_v2(a.scope_id);
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target) FOR SHARE;
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 IF prior IS NOT NULL THEN
  SELECT * INTO c FROM cv.fairness_check WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('check',cv.fairness_check_record_v1(c),'replayed',true);
 END IF;
 IF NOT cv.application_visible_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 IF a.rubric_definition_id IS DISTINCT FROM (body->>'rubric_definition_id')::uuid
 OR NOT EXISTS(SELECT 1 FROM cv.file_intent f
  WHERE (f.tenant_id,f.scope_id,f.storage_document_id)=(t,a.scope_id,(body->>'document_id')::uuid)) THEN
  RAISE EXCEPTION 'FAIRNESS_SOURCE_CHANGED' USING ERRCODE='P1952';
 END IF;
 INSERT INTO cv.fairness_check(tenant_id,scope_id,id,application_id,position_id,
  rubric_definition_id,document_id,version,swaps,differences,ai_state,ai_code,levels,created_by)
 VALUES(t,a.scope_id,gen_random_uuid(),a.id,a.position_id,a.rubric_definition_id,
  (body->>'document_id')::uuid,'fc-v1',(body->>'swaps')::integer,(body->>'differences')::integer,
  state,body->>'ai_code',levels,u) RETURNING * INTO c;
 PERFORM cv.command_finish_v2('evaluation.fairness_check',key,fingerprint,a.scope_id,c.id);
 RETURN jsonb_build_object('check',cv.fairness_check_record_v1(c),'replayed',false);
END $$;

-- The application's checks, newest first, at most `cap`.
CREATE FUNCTION cv.fairness_check_list_v1(target uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF target IS NULL OR cap IS NULL OR cap NOT BETWEEN 1 AND 100 THEN
  RAISE EXCEPTION 'FAIRNESS_INPUT_INVALID' USING ERRCODE='P1951';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(cv.fairness_check_record_v1(x) ORDER BY x.created_at DESC,x.id)
  FROM (SELECT * FROM cv.fairness_check y WHERE (y.tenant_id,y.scope_id,y.application_id)=
   (t,a.scope_id,target) ORDER BY y.created_at DESC,y.id LIMIT cap) x),'[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION cv.fairness_check_record_v1(cv.fairness_check),
 cv.fairness_source_v1(uuid,cv.digest),cv.fairness_check_add_v1(uuid,uuid,jsonb),
 cv.fairness_check_list_v1(uuid,integer),cv.fairness_source_live_v1(uuid,uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.fairness_source_v1(uuid,cv.digest),
 cv.fairness_check_add_v1(uuid,uuid,jsonb),cv.fairness_check_list_v1(uuid,integer),
 cv.fairness_source_live_v1(uuid,uuid) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
