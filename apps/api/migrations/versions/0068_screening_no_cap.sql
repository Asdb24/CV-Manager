-- Remove the per-run CV count cap from batch screening (item addition and run rescore).
-- Command names and idempotency fingerprints match 0054/0056 so retried requests after
-- upgrading from 0067 still match their existing receipts.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Adds one application of the run's position. Adding an application already in the
-- run returns its item (added: false).
CREATE FUNCTION cv.screening_item_add_v2(run uuid,target uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; r cv.screening_run; a cv.application; i cv.screening_item;
 fingerprint cv.digest; prior uuid;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF run IS NULL OR target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(run,a.scope_id,target));
 prior:=cv.phase12_command_begin_v1('evaluation.screening_item',key,fingerprint);
 -- The company first, as its deletion does: an application held while waiting for the company deadlocks.
 PERFORM 1 FROM cv.company c WHERE (c.tenant_id,c.id)=(t,
  (SELECT p.company_id FROM cv.position p WHERE (p.tenant_id,p.id)=(t,a.position_id))) FOR SHARE;
 PERFORM cv.lock_scope_v2(a.scope_id);
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target) FOR SHARE;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
 IF prior IS NOT NULL THEN
  SELECT * INTO i FROM cv.screening_item WHERE (tenant_id,scope_id,run_id,application_id)=(t,a.scope_id,run,target);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('item',jsonb_build_object('run_id',i.run_id,'application_id',i.application_id,
   'added_by',i.added_by,'added_at',i.added_at),'added',false,'replayed',true);
 END IF;
 -- One writer per run at a time, so two concurrent requests adding the same application
 -- serialize and return one item instead of colliding on the primary key.
 PERFORM pg_advisory_xact_lock(hashtextextended('screening-run:'||t::text||run::text,0));
 SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,run);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 PERFORM cv.screening_position_v1(t,r.position_id);
 IF NOT cv.application_visible_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 IF a.position_id<>r.position_id THEN
  RAISE EXCEPTION 'SCREENING_POSITION_MISMATCH' USING ERRCODE='P1904';
 END IF;
 SELECT * INTO i FROM cv.screening_item WHERE (tenant_id,run_id,application_id)=(t,run,target);
 IF FOUND THEN
  PERFORM cv.command_finish_v2('evaluation.screening_item',key,fingerprint,a.scope_id,target);
  RETURN jsonb_build_object('item',jsonb_build_object('run_id',i.run_id,'application_id',i.application_id,
   'added_by',i.added_by,'added_at',i.added_at),'added',false,'replayed',false);
 END IF;
 INSERT INTO cv.screening_item(tenant_id,scope_id,run_id,position_id,application_id,added_by)
 VALUES(t,a.scope_id,run,r.position_id,target,u) RETURNING * INTO i;
 PERFORM cv.command_finish_v2('evaluation.screening_item',key,fingerprint,a.scope_id,target);
 RETURN jsonb_build_object('item',jsonb_build_object('run_id',i.run_id,'application_id',i.application_id,
  'added_by',i.added_by,'added_at',i.added_at),'added',true,'replayed',false);
END $$;

-- Opens a run on the position's current approved rubric, copied from a run on an older
-- one: every application of the source run that staff may still see, in the order they
-- were added. A run is rescored once per rubric: asking again returns that run
-- (created: false). Nothing is scored here and no application changes.
CREATE FUNCTION cv.screening_run_rescore_v2(source uuid,title text,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; s cv.screening_run; p cv.position; r cv.screening_run;
 a cv.application; fingerprint cv.digest; prior uuid; item record;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF source IS NULL OR key IS NULL OR title IS NULL OR char_length(title) NOT BETWEEN 1 AND 120
 OR title<>btrim(title) OR title ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(source,title));
 prior:=cv.phase12_command_begin_v1('evaluation.screening_rescore',key,fingerprint);
 IF prior IS NOT NULL THEN
  SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN cv.screening_rescore_result_v1(r,false,true);
 END IF;
 SELECT * INTO s FROM cv.screening_run WHERE (tenant_id,id)=(t,source);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 p:=cv.screening_position_v1(t,s.position_id);
 IF NOT EXISTS(SELECT 1 FROM cv.rubric_definition d JOIN cv.jd_version j
  ON (j.tenant_id,j.position_id,j.id)=(d.tenant_id,d.position_id,d.jd_id)
  WHERE (d.tenant_id,d.position_id,d.id,d.jd_id)=(t,p.id,p.current_rubric_definition_id,p.current_jd_id)
  AND d.status='approved' AND j.status='approved') THEN
  RAISE EXCEPTION 'SCREENING_RUBRIC_REQUIRED' USING ERRCODE='P1903';
 END IF;
 IF cv.screening_newer_rubric_v1(s) IS NULL THEN
  RAISE EXCEPTION 'SCREENING_RUBRIC_UNCHANGED' USING ERRCODE='P1906';
 END IF;
 -- One rescore of a run per rubric, even when two requests with different keys race.
 PERFORM pg_advisory_xact_lock(hashtextextended('screening-rescore:'||t::text||source::text,0));
 SELECT * INTO r FROM cv.screening_run
 WHERE (tenant_id,source_run_id,rubric_definition_id)=(t,source,p.current_rubric_definition_id);
 IF FOUND THEN
  PERFORM cv.command_finish_v2('evaluation.screening_rescore',key,fingerprint,NULL,r.id);
  RETURN cv.screening_rescore_result_v1(r,false,false);
 END IF;
 INSERT INTO cv.screening_run(tenant_id,id,position_id,rubric_definition_id,title,created_by,source_run_id)
 VALUES(t,gen_random_uuid(),p.id,p.current_rubric_definition_id,title,u,source) RETURNING * INTO r;
 -- Scopes are locked in one order, so two copies of overlapping runs never deadlock; a
 -- scope staff may no longer use is left out rather than failing the whole copy.
 FOR item IN SELECT DISTINCT i.scope_id FROM cv.screening_item i
  WHERE (i.tenant_id,i.run_id)=(t,source) ORDER BY i.scope_id
 LOOP
  IF cv.scope_allowed(t,item.scope_id) THEN PERFORM cv.lock_scope_v2(item.scope_id); END IF;
 END LOOP;
 FOR item IN SELECT i.scope_id,i.application_id FROM cv.screening_item i
  WHERE (i.tenant_id,i.run_id)=(t,source) ORDER BY i.added_at,i.application_id
 LOOP
  IF NOT cv.scope_allowed(t,item.scope_id) THEN CONTINUE; END IF;
  SELECT * INTO a FROM cv.application
  WHERE (tenant_id,scope_id,id)=(t,item.scope_id,item.application_id) FOR SHARE;
  IF NOT FOUND OR NOT cv.application_visible_v1(a) THEN CONTINUE; END IF;
  INSERT INTO cv.screening_item(tenant_id,scope_id,run_id,position_id,application_id,added_by)
  VALUES(t,a.scope_id,r.id,r.position_id,a.id,u);
 END LOOP;
 PERFORM cv.command_finish_v2('evaluation.screening_rescore',key,fingerprint,NULL,r.id);
 RETURN cv.screening_rescore_result_v1(r,true,false);
END $$;

REVOKE ALL ON FUNCTION
 cv.screening_item_add_v1(uuid,uuid,uuid,integer),
 cv.screening_run_rescore_v1(uuid,text,uuid,integer),
 cv.screening_item_add_v2(uuid,uuid,uuid),
 cv.screening_run_rescore_v2(uuid,text,uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION
 cv.screening_item_add_v2(uuid,uuid,uuid),
 cv.screening_run_rescore_v2(uuid,text,uuid)
 TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
