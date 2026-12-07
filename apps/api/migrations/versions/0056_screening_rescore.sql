-- Rescoring a screening run under the position's newer approved rubric (M3, phase 6).
--
-- An application stays pinned to the rubric it was created under (0041) and staff only
-- ever confirm a score on that pin (assessment_write_v3). A rescore therefore opens a new
-- run on the newer rubric with the same applications and lets the AI read each of them
-- against it: for an application pinned to an older rubric the result is an AI estimate
-- on the new rubric only, never a confirmable proposal and never a score.
--
-- A rescore run names the run it was copied from, so the board can show how the AI order
-- moved. An AI job queued for a run reads that run's rubric and names the run; the job
-- must belong to an item of the run (a composite key, not a check in a function).
ALTER TABLE cv.screening_run ADD COLUMN source_run_id uuid,
 ADD CONSTRAINT screening_run_source_fkey FOREIGN KEY (tenant_id,source_run_id,position_id)
  REFERENCES cv.screening_run(tenant_id,id,position_id),
 ADD CONSTRAINT screening_run_source_check CHECK (source_run_id IS DISTINCT FROM id);
-- At most one rescore of a run per rubric.
CREATE UNIQUE INDEX screening_run_rescore ON cv.screening_run(tenant_id,source_run_id,rubric_definition_id)
 WHERE source_run_id IS NOT NULL;

ALTER TABLE cv.ai_assessment_job ADD COLUMN screening_run_id uuid,
 ADD CONSTRAINT ai_assessment_job_screening_item_fkey
  FOREIGN KEY (tenant_id,scope_id,screening_run_id,application_id)
  REFERENCES cv.screening_item(tenant_id,scope_id,run_id,application_id) ON DELETE CASCADE;
CREATE INDEX ai_assessment_job_rubric
 ON cv.ai_assessment_job(tenant_id,application_id,rubric_definition_id,created_at DESC);

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- A job's run never changes (ai_job_transition_v1 freezes the other bindings).
CREATE FUNCTION cv.ai_job_run_binding_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,cv AS $$
BEGIN
 IF NEW.screening_run_id IS DISTINCT FROM OLD.screening_run_id THEN
  RAISE EXCEPTION 'AI_JOB_CONFLICT' USING ERRCODE='P1702';
 END IF;
 RETURN NEW;
END $$;

-- Matches cv_foundation.screening_contracts.ScreeningRun: the v1 record and, for a
-- rescore run, the run it was copied from.
CREATE FUNCTION cv.screening_run_record_v2(r cv.screening_run) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.screening_run_record_v1(r)||jsonb_build_object('source',
  (SELECT jsonb_build_object('id',s.id,'title',s.title,'rubric_version',d.version)
   FROM cv.screening_run s JOIN cv.rubric_definition d
    ON (d.tenant_id,d.position_id,d.id)=(s.tenant_id,s.position_id,s.rubric_definition_id)
   WHERE (s.tenant_id,s.id)=(r.tenant_id,r.source_run_id)))
$$;

-- The position's current approved rubric (with its approved JD) when it is newer than
-- the run's, and the run's rescore on it if there is one; NULL otherwise.
CREATE FUNCTION cv.screening_newer_rubric_v1(r cv.screening_run) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('rubric_definition_id',d.id,'rubric_version',d.version,
  'rescore_run_id',(SELECT x.id FROM cv.screening_run x
   WHERE (x.tenant_id,x.source_run_id,x.rubric_definition_id)=(r.tenant_id,r.id,d.id)))
 FROM cv.position p
 JOIN cv.rubric_definition d
  ON (d.tenant_id,d.position_id,d.id,d.jd_id)=(p.tenant_id,p.id,p.current_rubric_definition_id,p.current_jd_id)
 JOIN cv.jd_version j ON (j.tenant_id,j.position_id,j.id)=(d.tenant_id,d.position_id,d.jd_id)
 JOIN cv.rubric_definition o
  ON (o.tenant_id,o.position_id,o.id)=(r.tenant_id,r.position_id,r.rubric_definition_id)
 WHERE (p.tenant_id,p.id)=(r.tenant_id,r.position_id) AND d.status='approved' AND j.status='approved'
 AND d.version>o.version
$$;

-- The position's runs, newest first, at most `cap` (v1 with the source of a rescore run).
CREATE FUNCTION cv.screening_run_list_v2(target_position uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; p cv.position;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF target_position IS NULL OR cap IS NULL OR cap NOT BETWEEN 1 AND 1000 THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 p:=cv.screening_position_v1(t,target_position);
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(cv.screening_run_record_v2(r)
  ORDER BY r.created_at DESC,r.id) FROM (SELECT * FROM cv.screening_run x
  WHERE (x.tenant_id,x.position_id)=(t,p.id) ORDER BY x.created_at DESC,x.id LIMIT cap) r),'[]'::jsonb));
END $$;

-- Matches cv_foundation.screening_contracts.ScreeningRescoreResult: `items` the rescore
-- run holds now, `skipped` the source run's items it does not hold (archived, consent no
-- longer live or past the cap when it was copied).
CREATE FUNCTION cv.screening_rescore_result_v1(r cv.screening_run,created boolean,replayed boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('run',cv.screening_run_record_v2(r),'created',created,'replayed',replayed,
  'items',(SELECT count(*) FROM cv.screening_item i WHERE (i.tenant_id,i.run_id)=(r.tenant_id,r.id)),
  'skipped',(SELECT count(*) FROM cv.screening_item s WHERE (s.tenant_id,s.run_id)=(r.tenant_id,r.source_run_id)
   AND NOT EXISTS(SELECT 1 FROM cv.screening_item n
    WHERE (n.tenant_id,n.run_id,n.application_id)=(r.tenant_id,r.id,s.application_id))))
$$;

-- Opens a run on the position's current approved rubric, copied from a run on an older
-- one: the source run's applications that staff may still see, in the order they were
-- added, at most `cap`. A run is rescored once per rubric: asking again returns that run
-- (created: false). Nothing is scored here and no application changes.
CREATE FUNCTION cv.screening_run_rescore_v1(source uuid,title text,key uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; s cv.screening_run; p cv.position; r cv.screening_run;
 a cv.application; fingerprint cv.digest; prior uuid; item record; copied integer:=0;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF source IS NULL OR key IS NULL OR title IS NULL OR char_length(title) NOT BETWEEN 1 AND 120
 OR title<>btrim(title) OR title ~ '[[:cntrl:]]' OR cap IS NULL OR cap NOT BETWEEN 1 AND 1000 THEN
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
  EXIT WHEN copied>=cap;
  IF NOT cv.scope_allowed(t,item.scope_id) THEN CONTINUE; END IF;
  SELECT * INTO a FROM cv.application
  WHERE (tenant_id,scope_id,id)=(t,item.scope_id,item.application_id) FOR SHARE;
  IF NOT FOUND OR NOT cv.application_visible_v1(a) THEN CONTINUE; END IF;
  INSERT INTO cv.screening_item(tenant_id,scope_id,run_id,position_id,application_id,added_by)
  VALUES(t,a.scope_id,r.id,r.position_id,a.id,u);
  copied:=copied+1;
 END LOOP;
 PERFORM cv.command_finish_v2('evaluation.screening_rescore',key,fingerprint,NULL,r.id);
 RETURN cv.screening_rescore_result_v1(r,true,false);
END $$;

-- The board of v1 for every run, with the AI read against the run's rubric whatever the
-- application is pinned to: `ai_job` is the application's newest job on the run's
-- rubric and `ai_proposal` the newest proposal on it, so another run's jobs never make a
-- row stale. For an application pinned to another rubric such a proposal is an estimate
-- only (assessment_write_v3 accepts proposals on the pin alone); `pinned_job` is then
-- its newest job on its own rubric, the one the review screen shows. `newer_rubric` is
-- cv.screening_newer_rubric_v1. Matches cv_foundation.screening_contracts.ScreeningBoardSource.
CREATE FUNCTION cv.screening_board_v2(run uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; r cv.screening_run; rd cv.rubric_definition; item record; a cv.application;
 items jsonb:='[]'; label text; name_scope uuid; job cv.ai_assessment_job;
 pinned_job cv.ai_assessment_job;
 proposal cv.ai_assessment_proposal; x cv.assessment; pinned integer; median_ms bigint;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF run IS NULL OR definition IS NULL THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,run);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 PERFORM cv.screening_position_v1(t,r.position_id);
 SELECT * INTO STRICT rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(t,r.position_id,r.rubric_definition_id);
 FOR item IN SELECT y AS app,i.added_at FROM cv.screening_item i
  JOIN cv.application y ON (y.tenant_id,y.scope_id,y.id)=(i.tenant_id,i.scope_id,i.application_id)
  WHERE (i.tenant_id,i.run_id)=(t,run) ORDER BY i.added_at,i.application_id
 LOOP
  a:=item.app;
  IF NOT cv.application_visible_v1(a) THEN CONTINUE; END IF;
  SELECT coalesce(pr.current_scope_id,a.scope_id) INTO name_scope FROM (SELECT 1) one
  LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(t,a.candidate_id);
  -- The name is private contact data: its consent must still be live at commit.
  PERFORM cv.candidate_obligation(t,name_scope,true,false);
  SELECT c.display_name INTO label FROM cv.candidate_assertion z JOIN cv.contact_revision c
   ON (c.tenant_id,c.scope_id,c.id)=(z.tenant_id,z.scope_id,z.contact_id)
  WHERE (z.tenant_id,z.scope_id)=(t,name_scope);
  SELECT d.version INTO pinned FROM cv.rubric_definition d
  WHERE (d.tenant_id,d.position_id,d.id)=(t,a.position_id,a.rubric_definition_id);
  job:=NULL;pinned_job:=NULL;proposal:=NULL;x:=NULL;
  SELECT * INTO job FROM cv.ai_assessment_job k
  WHERE (k.tenant_id,k.scope_id,k.application_id,k.rubric_definition_id)=(t,a.scope_id,a.id,r.rubric_definition_id)
  ORDER BY k.created_at DESC,k.id DESC LIMIT 1;
  IF a.rubric_definition_id IS DISTINCT FROM r.rubric_definition_id THEN
   SELECT * INTO pinned_job FROM cv.ai_assessment_job k
   WHERE (k.tenant_id,k.scope_id,k.application_id,k.rubric_definition_id)=
    (t,a.scope_id,a.id,a.rubric_definition_id)
   ORDER BY k.created_at DESC,k.id DESC LIMIT 1;
  END IF;
  SELECT * INTO proposal FROM cv.ai_assessment_proposal q
  WHERE (q.tenant_id,q.scope_id,q.application_id,q.rubric_definition_id)=
   (t,a.scope_id,a.id,r.rubric_definition_id)
  ORDER BY q.created_at DESC,q.id DESC LIMIT 1;
  SELECT * INTO x FROM cv.assessment y
  WHERE (y.tenant_id,y.scope_id,y.application_id)=(t,a.scope_id,a.id)
  ORDER BY y.revision DESC LIMIT 1;
  items:=items||jsonb_build_array(jsonb_build_object(
   'application_id',a.id,'application_revision',a.revision,'candidate_id',a.candidate_id,
   'candidate_name',label,'stage',a.stage,'added_at',item.added_at,
   'rubric_definition_id',a.rubric_definition_id,'rubric_version',pinned,
   'document',cv.screening_document_v1(t,a.scope_id,definition),
   'ai_job',CASE WHEN job.id IS NULL THEN NULL ELSE jsonb_build_object('id',job.id,
    'state',job.state,'error_code',job.error_code,'created_at',job.created_at,
    'source_document_id',job.source_document_id,
    'started_at',job.started_at,'finished_at',job.finished_at) END,
   'pinned_job',CASE WHEN pinned_job.id IS NULL THEN NULL ELSE jsonb_build_object('id',pinned_job.id,
    'state',pinned_job.state,'error_code',pinned_job.error_code,'created_at',pinned_job.created_at,
    'source_document_id',pinned_job.source_document_id,
    'started_at',pinned_job.started_at,'finished_at',pinned_job.finished_at) END,
   'ai_proposal',CASE WHEN proposal.id IS NULL THEN NULL ELSE jsonb_build_object('id',proposal.id,
    'job_id',proposal.job_id,'created_at',proposal.created_at,
    'source_state',cv.ai_proposal_source_v1(proposal)->>'state',
    'levels',(SELECT coalesce(jsonb_object_agg(c->>'criterion_key',c->'level'),'{}'::jsonb)
     FROM jsonb_array_elements(proposal.criteria) c)) END,
   'assessment',CASE WHEN x.id IS NULL THEN NULL ELSE jsonb_build_object('revision',x.revision,
    'total',CASE WHEN x.total IS NULL THEN NULL ELSE to_char(x.total,'FM0.00') END,
    'exact_total',x.exact_total,'recommendation',x.recommendation,
    'rubric_version',(SELECT d.version FROM cv.rubric_definition d
     WHERE (d.tenant_id,d.position_id,d.id)=(t,x.position_id,x.rubric_definition_id)),
    'assessed_at',x.created_at,
    'ai_assisted',x.ai_proposal_id IS NOT NULL) END));
 END LOOP;
 SELECT (percentile_disc(0.5) WITHIN GROUP (ORDER BY ms))::bigint INTO median_ms FROM
  (SELECT (extract(epoch FROM k.finished_at-k.started_at)*1000)::bigint ms FROM cv.ai_assessment_job k
   WHERE k.tenant_id=t AND k.state='completed' ORDER BY k.finished_at DESC LIMIT 20) recent;
 RETURN jsonb_build_object('run',cv.screening_run_record_v2(r),
  'rubric',jsonb_build_object('id',rd.id,'version',rd.version,'definition',rd.definition),
  'items',items,'ai_median_ms',median_ms,'as_of',clock_timestamp(),
  'newer_rubric',cv.screening_newer_rubric_v1(r));
END $$;

-- Queues one AI evaluation of an application of a run on the run's rubric, which may be
-- newer than the rubric the application is pinned to; otherwise as ai_job_create_v1.
CREATE FUNCTION cv.ai_job_create_v2(target uuid,run uuid,key uuid,runner uuid,secret_digest cv.digest)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; a cv.application; r cv.screening_run; rd cv.rubric_definition;
 j cv.ai_assessment_job; fingerprint cv.digest; prior uuid; f cv.file_intent; upload_version integer;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF target IS NULL OR run IS NULL OR key IS NULL OR runner IS NULL OR secret_digest IS NULL THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(a.scope_id,target,run));
 prior:=cv.phase12_command_begin_v1('evaluation.ai_job_run',key,fingerprint);
 PERFORM cv.lock_scope_v2(a.scope_id);
 -- Serialize job creation per application, like assessment writes.
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
 IF prior IS NOT NULL THEN
  SELECT * INTO j FROM cv.ai_assessment_job WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('job',cv.ai_job_record_v1(j),'replayed',true);
 END IF;
 IF NOT cv.application_visible_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,run);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 PERFORM cv.screening_position_v1(t,r.position_id);
 IF NOT EXISTS(SELECT 1 FROM cv.screening_item i
  WHERE (i.tenant_id,i.scope_id,i.run_id,i.application_id)=(t,a.scope_id,run,target)) THEN
  RAISE EXCEPTION 'SCREENING_ITEM_NOT_FOUND' USING ERRCODE='P1907';
 END IF;
 SELECT * INTO rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(t,r.position_id,r.rubric_definition_id);
 IF rd.id IS NULL OR rd.status<>'approved' THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 IF EXISTS (SELECT 1 FROM cv.ai_assessment_job WHERE (tenant_id,application_id)=(t,target)
  AND state IN ('queued','running')) THEN
  RAISE EXCEPTION 'AI_BUSY' USING ERRCODE='P1701';
 END IF;
 -- Chosen under the scope lock and read back by ai_assessment_source_v1 through the job.
 f:=cv.ai_source_upload_v1(t,a.scope_id,NULL);
 SELECT p.version_number INTO upload_version FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(t,a.scope_id,f.id);
 INSERT INTO cv.ai_assessment_job(tenant_id,scope_id,id,application_id,position_id,
  rubric_definition_id,source_document_id,source_version,state,runner_id,runner_digest,created_by,
  screening_run_id)
 VALUES(t,a.scope_id,gen_random_uuid(),target,r.position_id,r.rubric_definition_id,
  f.storage_document_id,upload_version,'queued',runner,secret_digest,u,run)
 RETURNING * INTO j;
 PERFORM cv.command_finish_v2('evaluation.ai_job_run',key,fingerprint,a.scope_id,j.id);
 RETURN jsonb_build_object('job',cv.ai_job_record_v1(j),'replayed',false);
END $$;

-- {"job": the job an earlier ai_job_create_v2 with this key queued, or null}; called
-- instead of it while AI cannot run. Writes nothing.
CREATE FUNCTION cv.ai_job_replay_v2(target uuid,run uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; j cv.ai_assessment_job; prior uuid;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;
 IF target IS NULL OR run IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 prior:=cv.phase12_command_begin_v1('evaluation.ai_job_run',key,
  cv.canonical_digest_v1(jsonb_build_array(a.scope_id,target,run)));
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
 IF prior IS NULL THEN RETURN jsonb_build_object('job',NULL); END IF;
 SELECT * INTO j FROM cv.ai_assessment_job WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
 IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
 RETURN jsonb_build_object('job',cv.ai_job_record_v1(j));
END $$;

-- The newest job and proposal on the rubric the application is pinned to: the only
-- proposals staff can score with. A rescore on a newer rubric stays on its board;
-- while such a job is queued or running it is `busy`, because an application has one
-- unfinished job at a time (AI_BUSY) whatever rubric it reads.
CREATE FUNCTION cv.ai_assessment_latest_v2(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 RETURN jsonb_build_object(
  'job',(SELECT cv.ai_job_record_v1(j) FROM cv.ai_assessment_job j
   WHERE (j.tenant_id,j.scope_id,j.application_id,j.rubric_definition_id)=
    (t,a.scope_id,target,a.rubric_definition_id)
   ORDER BY j.created_at DESC,j.id DESC LIMIT 1),
  'proposal',(SELECT cv.ai_proposal_record_v1(p) FROM cv.ai_assessment_proposal p
   WHERE (p.tenant_id,p.scope_id,p.application_id,p.rubric_definition_id)=
    (t,a.scope_id,target,a.rubric_definition_id)
   ORDER BY p.created_at DESC,p.id DESC LIMIT 1),
  'busy',(SELECT cv.ai_job_record_v1(j) FROM cv.ai_assessment_job j
   WHERE (j.tenant_id,j.scope_id,j.application_id)=(t,a.scope_id,target)
   AND j.state IN ('queued','running')
   AND j.rubric_definition_id IS DISTINCT FROM a.rubric_definition_id LIMIT 1));
END $$;

-- Reports as in 0053, with the AI job state read on the application's own rubric only: a
-- job a rescore run queued on a newer rubric gives an estimate on that run's board and
-- says nothing about the proposals staff can score with.
CREATE FUNCTION cv.report_base_v2(t uuid,filter_company uuid,filter_position uuid)
RETURNS TABLE(application_id uuid,application_revision integer,candidate_id uuid,name_scope uuid,
 company_id uuid,company_name text,position_id uuid,position_title text,stage cv.stage,
 rubric_version integer,assessment_revision integer,total numeric,exact_total text,
 recommendation text,mandatory jsonb,ai_assisted boolean,assessed_at timestamptz,
 assessment_rubric_version integer,sort_total numeric,ai_job_state text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
#variable_conflict use_column
BEGIN
 RETURN QUERY
 SELECT a.id,a.revision,a.candidate_id,coalesce(pr.current_scope_id,a.scope_id),
  p.company_id,c.name,a.position_id,p.title,a.stage,r.version,
  x.revision,x.total,x.exact_total,x.recommendation,x.mandatory,x.ai_proposal_id IS NOT NULL,
  x.created_at,xr.version,
  -- The exact total orders rows; the rounded total is only for display.
  CASE WHEN x.exact_total IS NULL THEN NULL
   WHEN x.exact_total ~ '^[0-9]+/[0-9]+$'
    THEN split_part(x.exact_total,'/',1)::numeric/split_part(x.exact_total,'/',2)::numeric
   ELSE x.exact_total::numeric END,
  j.state
 FROM cv.application a
 JOIN cv.position p ON (p.tenant_id,p.id)=(a.tenant_id,a.position_id)
 JOIN cv.company c ON (c.tenant_id,c.id)=(p.tenant_id,p.company_id)
 LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(a.tenant_id,a.candidate_id)
 LEFT JOIN cv.rubric_definition r
  ON (r.tenant_id,r.position_id,r.id)=(a.tenant_id,a.position_id,a.rubric_definition_id)
 LEFT JOIN LATERAL (SELECT * FROM cv.assessment y
  WHERE (y.tenant_id,y.application_id)=(a.tenant_id,a.id) ORDER BY y.revision DESC LIMIT 1) x ON true
 LEFT JOIN cv.rubric_definition xr
  ON (xr.tenant_id,xr.position_id,xr.id)=(x.tenant_id,x.position_id,x.rubric_definition_id)
 LEFT JOIN LATERAL (SELECT k.state FROM cv.ai_assessment_job k
  WHERE (k.tenant_id,k.application_id,k.rubric_definition_id)=(a.tenant_id,a.id,a.rubric_definition_id)
  ORDER BY k.created_at DESC,k.id DESC LIMIT 1) j ON true
 WHERE a.tenant_id=t AND a.removed_at IS NULL AND p.removed_at IS NULL AND c.removed_at IS NULL
 AND (filter_company IS NULL OR p.company_id=filter_company)
 AND (filter_position IS NULL OR a.position_id=filter_position)
 AND cv.application_visible_v1(a);
END $$;

CREATE FUNCTION cv.report_summary_v2(filter_company uuid,filter_position uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; filter jsonb; result jsonb; instant timestamptz;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 filter:=cv.report_filter_v1(t,filter_company,filter_position);
 instant:=clock_timestamp();
 WITH b AS (SELECT * FROM cv.report_base_v2(t,filter_company,filter_position))
 SELECT jsonb_build_object(
  'as_of',instant,'filter',filter,
  'applications',(SELECT count(*) FROM b),
  'stages',jsonb_build_object(
   'received',(SELECT count(*) FROM b WHERE stage='received'),
   'evaluating',(SELECT count(*) FROM b WHERE stage='evaluating'),
   'interview',(SELECT count(*) FROM b WHERE stage='interview'),
   'hired',(SELECT count(*) FROM b WHERE stage='hired'),
   'not_continuing',(SELECT count(*) FROM b WHERE stage='not_continuing')),
  'assessments',jsonb_build_object(
   'scored',(SELECT count(*) FROM b WHERE assessment_revision IS NOT NULL AND total IS NOT NULL),
   'total_unknown',(SELECT count(*) FROM b WHERE assessment_revision IS NOT NULL AND total IS NULL),
   'not_assessed',(SELECT count(*) FROM b WHERE assessment_revision IS NULL),
   'ai_assisted',(SELECT count(*) FROM b WHERE assessment_revision IS NOT NULL AND ai_assisted)),
  'recommendations',jsonb_build_object(
   'tot',(SELECT count(*) FROM b WHERE recommendation='tot'),
   'xem_xet',(SELECT count(*) FROM b WHERE recommendation='xem_xet'),
   'loai',(SELECT count(*) FROM b WHERE recommendation='loai'),
   'pending',(SELECT count(*) FROM b WHERE recommendation='pending')),
  'mandatory',jsonb_build_object(
   'passed',(SELECT count(*) FROM b WHERE cv.report_mandatory_v1(mandatory)='pass'),
   'failed',(SELECT count(*) FROM b WHERE cv.report_mandatory_v1(mandatory)='fail'),
   'unknown',(SELECT count(*) FROM b WHERE cv.report_mandatory_v1(mandatory)='unknown'),
   'not_required',(SELECT count(*) FROM b WHERE cv.report_mandatory_v1(mandatory)='not_required')),
  'ai_jobs',jsonb_build_object(
   'none',(SELECT count(*) FROM b WHERE ai_job_state IS NULL),
   'queued',(SELECT count(*) FROM b WHERE ai_job_state='queued'),
   'running',(SELECT count(*) FROM b WHERE ai_job_state='running'),
   'completed',(SELECT count(*) FROM b WHERE ai_job_state='completed'),
   'failed',(SELECT count(*) FROM b WHERE ai_job_state='failed')),
  'rubric_versions',coalesce((SELECT jsonb_agg(v ORDER BY v) FROM
   (SELECT DISTINCT rubric_version v FROM b WHERE rubric_version IS NOT NULL) versions),'[]'::jsonb))
 INTO result;
 RETURN result;
END $$;

-- One keyset page as report_rows_v1, over report_base_v2.
CREATE FUNCTION cv.report_rows_v2(filter_company uuid,filter_position uuid,sort text,after_total text,
 after_id uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; item record; items jsonb:='[]'; direction numeric; after_key numeric;
 last_total numeric; last_id uuid; has_more boolean:=false; label text; instant timestamptz;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 -- The API supplies the page size; 5000 is the export ceiling.
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 5000 OR sort IS NULL OR sort NOT IN ('total_desc','total_asc')
 OR (after_total IS NOT NULL AND (after_id IS NULL OR after_total !~ '^[0-9]+(\.[0-9]+)?$'
     OR char_length(after_total)>64)) THEN
  RAISE EXCEPTION 'REPORT_INPUT_INVALID' USING ERRCODE='P1801';
 END IF;
 PERFORM cv.report_filter_v1(t,filter_company,filter_position);
 instant:=clock_timestamp();
 direction:=CASE sort WHEN 'total_desc' THEN -1 ELSE 1 END;
 after_key:=direction*after_total::numeric;
 FOR item IN SELECT b.*,direction*b.sort_total AS sort_key
  FROM cv.report_base_v2(t,filter_company,filter_position) b
  WHERE after_id IS NULL
  OR (b.sort_total IS NULL AND (after_key IS NOT NULL OR b.application_id>after_id))
  OR (b.sort_total IS NOT NULL AND after_key IS NOT NULL
      AND (direction*b.sort_total,b.application_id)>(after_key,after_id))
  ORDER BY (b.sort_total IS NULL),direction*b.sort_total,b.application_id LIMIT cap+1
 LOOP
  IF jsonb_array_length(items)=cap THEN has_more:=true;EXIT;END IF;
  -- The name is private contact data: its consent must still be live at commit.
  PERFORM cv.candidate_obligation(t,item.name_scope,true,false);
  SELECT r.display_name INTO label FROM cv.candidate_assertion z JOIN cv.contact_revision r
   ON (r.tenant_id,r.scope_id,r.id)=(z.tenant_id,z.scope_id,z.contact_id)
  WHERE (z.tenant_id,z.scope_id)=(t,item.name_scope);
  items:=items||jsonb_build_array(jsonb_build_object(
   'application_id',item.application_id,'application_revision',item.application_revision,
   'candidate_id',item.candidate_id,'candidate_name',label,
   'company_id',item.company_id,'company_name',item.company_name,
   'position_id',item.position_id,'position_title',item.position_title,
   'stage',item.stage,
   'stage_label',CASE item.stage WHEN 'received' THEN 'Đã nhận' WHEN 'evaluating' THEN 'Đang đánh giá'
    WHEN 'interview' THEN 'Phỏng vấn' WHEN 'hired' THEN 'Đã tuyển'
    WHEN 'not_continuing' THEN 'Không tiếp tục' END,
   'rubric_version',item.rubric_version,
   'score_group',CASE WHEN item.total IS NULL THEN 'insufficient' ELSE 'scored' END,
   'assessment',CASE WHEN item.assessment_revision IS NULL THEN NULL ELSE jsonb_build_object(
    'revision',item.assessment_revision,
    'total',CASE WHEN item.total IS NULL THEN NULL ELSE to_char(item.total,'FM0.00') END,
    'exact_total',item.exact_total,'recommendation',item.recommendation,
    'mandatory',cv.report_mandatory_v1(item.mandatory),
    'rubric_version',item.assessment_rubric_version,'assessed_at',item.assessed_at,
    'ai_assisted',item.ai_assisted) END,
   'ai_job_state',item.ai_job_state));
  last_total:=item.sort_total;last_id:=item.application_id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'sort',sort,'as_of',instant,
  'next_after',CASE WHEN has_more THEN jsonb_build_object(
   'total',CASE WHEN last_total IS NULL THEN NULL ELSE last_total::text END,'id',last_id) END);
END $$;

REVOKE ALL ON FUNCTION cv.ai_job_run_binding_v1(),cv.screening_run_record_v2(cv.screening_run),
 cv.screening_newer_rubric_v1(cv.screening_run),cv.screening_run_list_v2(uuid,integer),
 cv.screening_rescore_result_v1(cv.screening_run,boolean,boolean),
 cv.screening_run_rescore_v1(uuid,text,uuid,integer),cv.screening_board_v2(uuid,cv.digest),
 cv.ai_job_create_v2(uuid,uuid,uuid,uuid,cv.digest),cv.ai_job_replay_v2(uuid,uuid,uuid),
 cv.ai_assessment_latest_v2(uuid),cv.report_base_v2(uuid,uuid,uuid),
 cv.report_summary_v2(uuid,uuid),cv.report_rows_v2(uuid,uuid,text,text,uuid,integer)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.screening_run_list_v2(uuid,integer),
 cv.screening_run_rescore_v1(uuid,text,uuid,integer),cv.screening_board_v2(uuid,cv.digest),
 cv.ai_job_create_v2(uuid,uuid,uuid,uuid,cv.digest),cv.ai_job_replay_v2(uuid,uuid,uuid),
 cv.ai_assessment_latest_v2(uuid),cv.report_summary_v2(uuid,uuid),
 cv.report_rows_v2(uuid,uuid,text,text,uuid,integer) TO cv_runtime;
-- The API reads only the versions above from now on.
REVOKE EXECUTE ON FUNCTION cv.screening_run_list_v1(uuid,integer),cv.screening_board_v1(uuid,cv.digest),
 cv.ai_assessment_latest_v1(uuid),cv.report_summary_v1(uuid,uuid),
 cv.report_rows_v1(uuid,uuid,text,text,uuid,integer) FROM cv_runtime;
RESET ROLE;
CREATE TRIGGER ai_job_run_binding BEFORE UPDATE ON cv.ai_assessment_job
 FOR EACH ROW EXECUTE FUNCTION cv.ai_job_run_binding_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
