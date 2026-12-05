-- Batch screening (M3, phase 3). Staff drop many CVs into a position; the desktop
-- creates each candidate and application, uploads and extracts the CV and queues the
-- local AI, one file after another, and adds each application to a screening run.
-- The board reads every item of the run under current authority.
--
-- A run holds no personal data: the position, the approved rubric it was opened
-- under, a staff-written title and who opened it. An item names one application and
-- lives in that application's privacy scope, so erasing the scope deletes the item.
-- An item's application always belongs to the run's position (a composite key, not
-- a check in a function).
--
-- The board never states a score: it returns AI proposal levels and the newest
-- staff-confirmed assessment side by side. The API derives an "AI estimate" from the
-- levels on read; it is never stored, never a recommendation and never in reports.
CREATE TABLE cv.screening_run (
 tenant_id uuid NOT NULL, id uuid NOT NULL, position_id uuid NOT NULL,
 -- The position's approved rubric when the run was opened; AI levels are read for it.
 rubric_definition_id uuid NOT NULL,
 title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120 AND title=btrim(title)
  AND title !~ '[[:cntrl:]]'),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,id),
 UNIQUE (tenant_id,id,position_id),
 FOREIGN KEY (tenant_id,position_id) REFERENCES cv.position(tenant_id,id),
 FOREIGN KEY (tenant_id,position_id,rubric_definition_id)
  REFERENCES cv.rubric_definition(tenant_id,position_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE INDEX screening_run_position ON cv.screening_run(tenant_id,position_id,created_at DESC,id);

CREATE TABLE cv.screening_item (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, run_id uuid NOT NULL,
 position_id uuid NOT NULL, application_id uuid NOT NULL,
 added_by uuid NOT NULL, added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,scope_id,run_id,application_id),
 UNIQUE (tenant_id,run_id,application_id),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,run_id,position_id) REFERENCES cv.screening_run(tenant_id,id,position_id),
 FOREIGN KEY (tenant_id,scope_id,application_id,position_id)
  REFERENCES cv.application(tenant_id,scope_id,id,position_id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,added_by) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE INDEX screening_item_application ON cv.screening_item(tenant_id,scope_id,application_id);
CREATE INDEX screening_item_board ON cv.screening_item(tenant_id,run_id,added_at,application_id);
-- Items are added, never changed; only the privacy-scope erasure removes them.
CREATE TRIGGER immutable BEFORE UPDATE ON cv.screening_item
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.screening_run
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();

ALTER TABLE cv.screening_run ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.screening_run FORCE ROW LEVEL SECURITY;
ALTER TABLE cv.screening_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.screening_item FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.screening_run TO cv_guard USING (true) WITH CHECK (true);
CREATE POLICY guard ON cv.screening_item TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.screening_run,cv.screening_item FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.screening_run,cv.screening_item TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Matches cv_foundation.screening_contracts.ScreeningRun.
CREATE FUNCTION cv.screening_run_record_v1(r cv.screening_run) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',r.id,'position_id',r.position_id,'position_title',p.title,
  'company_id',p.company_id,
  'rubric_definition_id',r.rubric_definition_id,'rubric_version',d.version,'title',r.title,
  'created_by',r.created_by,'created_at',r.created_at)
 FROM cv.position p JOIN cv.rubric_definition d
  ON (d.tenant_id,d.position_id,d.id)=(r.tenant_id,r.position_id,r.rubric_definition_id)
 WHERE (p.tenant_id,p.id)=(r.tenant_id,r.position_id)
$$;

-- The position, locked for share, when it and its company are active; else not found.
CREATE FUNCTION cv.screening_position_v1(t uuid,target uuid) RETURNS cv.position
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE p cv.position;
BEGIN
 SELECT * INTO p FROM cv.position WHERE (tenant_id,id)=(t,target) AND removed_at IS NULL FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM cv.company c
  WHERE (c.tenant_id,c.id)=(t,p.company_id) AND c.removed_at IS NULL) THEN
  RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902';
 END IF;
 RETURN p;
END $$;

-- Opens a run on the position's current approved rubric (the one a new application
-- is pinned to).
CREATE FUNCTION cv.screening_run_create_v1(target_position uuid,title text,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; p cv.position; r cv.screening_run; fingerprint cv.digest;
 prior uuid;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF target_position IS NULL OR key IS NULL OR title IS NULL OR char_length(title) NOT BETWEEN 1 AND 120
 OR title<>btrim(title) OR title ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(target_position,title));
 prior:=cv.phase12_command_begin_v1('evaluation.screening_run',key,fingerprint);
 IF prior IS NOT NULL THEN
  SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id,position_id)=(t,prior,target_position);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('run',cv.screening_run_record_v1(r),'replayed',true);
 END IF;
 p:=cv.screening_position_v1(t,target_position);
 IF NOT EXISTS(SELECT 1 FROM cv.rubric_definition d JOIN cv.jd_version j
  ON (j.tenant_id,j.position_id,j.id)=(d.tenant_id,d.position_id,d.jd_id)
  WHERE (d.tenant_id,d.position_id,d.id,d.jd_id)=(t,p.id,p.current_rubric_definition_id,p.current_jd_id)
  AND d.status='approved' AND j.status='approved') THEN
  RAISE EXCEPTION 'SCREENING_RUBRIC_REQUIRED' USING ERRCODE='P1903';
 END IF;
 INSERT INTO cv.screening_run(tenant_id,id,position_id,rubric_definition_id,title,created_by)
 VALUES(t,gen_random_uuid(),p.id,p.current_rubric_definition_id,title,u) RETURNING * INTO r;
 PERFORM cv.command_finish_v2('evaluation.screening_run',key,fingerprint,NULL,r.id);
 RETURN jsonb_build_object('run',cv.screening_run_record_v1(r),'replayed',false);
END $$;

-- Adds one application of the run's position. Adding an application already in the
-- run returns its item (added: false). A run holds at most `cap` items.
CREATE FUNCTION cv.screening_item_add_v1(run uuid,target uuid,key uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; r cv.screening_run; a cv.application; i cv.screening_item;
 fingerprint cv.digest; prior uuid;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF run IS NULL OR target IS NULL OR key IS NULL OR cap IS NULL OR cap NOT BETWEEN 1 AND 1000 THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(run,a.scope_id,target));
 prior:=cv.phase12_command_begin_v1('evaluation.screening_item',key,fingerprint);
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
 -- One writer per run at a time, so the item count stays within the cap.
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
 IF (SELECT count(*) FROM cv.screening_item WHERE (tenant_id,run_id)=(t,run))>=cap THEN
  RAISE EXCEPTION 'SCREENING_RUN_FULL' USING ERRCODE='P1905';
 END IF;
 INSERT INTO cv.screening_item(tenant_id,scope_id,run_id,position_id,application_id,added_by)
 VALUES(t,a.scope_id,run,r.position_id,target,u) RETURNING * INTO i;
 PERFORM cv.command_finish_v2('evaluation.screening_item',key,fingerprint,a.scope_id,target);
 RETURN jsonb_build_object('item',jsonb_build_object('run_id',i.run_id,'application_id',i.application_id,
  'added_by',i.added_by,'added_at',i.added_at),'added',true,'replayed',false);
END $$;

-- The position's runs, newest first, at most `cap`.
CREATE FUNCTION cv.screening_run_list_v1(target_position uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; p cv.position;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF target_position IS NULL OR cap IS NULL OR cap NOT BETWEEN 1 AND 1000 THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 p:=cv.screening_position_v1(t,target_position);
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(cv.screening_run_record_v1(r)
  ORDER BY r.created_at DESC,r.id) FROM (SELECT * FROM cv.screening_run x
  WHERE (x.tenant_id,x.position_id)=(t,p.id) ORDER BY x.created_at DESC,x.id LIMIT cap) r),'[]'::jsonb));
END $$;

-- Where the candidate's CV stands: the newest upload staff can open, its extraction
-- under the given parser definition, an upload still being received (a live, unexpired
-- intent that is neither removed nor quarantined), or a stored CV held back by the
-- security check ('held'). An abandoned or refused reservation is 'none' once it expires.
CREATE FUNCTION cv.screening_document_v1(t uuid,scope uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE f cv.file_intent; version_number integer; attempt cv.staff_pdf_parse_attempt; saved text;
BEGIN
 f:=cv.ai_source_upload_v1(t,scope,NULL);
 IF f.id IS NULL THEN
  RETURN jsonb_build_object('upload',CASE WHEN EXISTS(SELECT 1 FROM cv.staff_pdf_upload p
   JOIN cv.file_intent i ON (i.tenant_id,i.scope_id,i.id)=(p.tenant_id,p.scope_id,p.intent_id)
   JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id)
   WHERE (p.tenant_id,p.scope_id)=(t,scope) AND i.storage_epoch=s.privacy_epoch
   AND i.state='finalized' AND p.version_number IS NOT NULL
   AND i.storage_removed_at IS NULL) THEN 'held'
   WHEN EXISTS(SELECT 1 FROM cv.staff_pdf_upload p
   JOIN cv.file_intent i ON (i.tenant_id,i.scope_id,i.id)=(p.tenant_id,p.scope_id,p.intent_id)
   JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id)
   WHERE (p.tenant_id,p.scope_id)=(t,scope) AND i.storage_epoch=s.privacy_epoch
   AND i.state IN ('reserved','written','committed') AND i.expires_at>clock_timestamp()
   AND i.storage_removed_at IS NULL AND i.storage_invalidated_at IS NULL)
   THEN 'receiving' ELSE 'none' END,
   'document_id',NULL,'version_number',NULL,'extraction',NULL,'extraction_error',NULL);
 END IF;
 SELECT p.version_number INTO version_number FROM cv.staff_pdf_upload p
 WHERE (p.tenant_id,p.scope_id,p.intent_id)=(t,scope,f.id);
 SELECT * INTO attempt FROM cv.staff_pdf_parse_attempt a
 WHERE (a.tenant_id,a.scope_id,a.document_id,a.definition_digest,a.document_revision)=
  (t,scope,f.storage_document_id,definition,f.revision)
 ORDER BY (a.state='running') DESC,a.closed_at DESC,a.id LIMIT 1;
 IF attempt.state='ready' THEN
  SELECT e.result->>'state' INTO saved FROM cv.staff_pdf_extraction e
  WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
   (t,scope,attempt.instance_id,f.content_digest,definition);
 END IF;
 RETURN jsonb_build_object('upload','ready','document_id',f.storage_document_id,
  'version_number',version_number,
  'extraction',CASE WHEN attempt.id IS NULL THEN 'pending'
   WHEN attempt.state='running' AND attempt.deadline<=clock_timestamp() THEN 'failed'
   WHEN attempt.state='ready' THEN coalesce(saved,'failed')
   ELSE attempt.state END,
  'extraction_error',CASE WHEN attempt.state='running' AND attempt.deadline<=clock_timestamp()
   THEN 'EXTRACTION_INTERRUPTED' WHEN attempt.state='ready' AND saved IS NULL
   THEN 'EXTRACTION_SOURCE_UNAVAILABLE' ELSE attempt.error_code END);
END $$;

-- Every item of the run the caller may read now, in the order they were added, with
-- the same visibility as report_rows_v1 (removed application, position or company,
-- archived candidate, withdrawn or expired consent and erased scopes are absent).
-- `ai_levels` are the levels of the newest proposal on the run's rubric and only when
-- the application is pinned to that rubric, with the state of the CV it read
-- (cv.ai_proposal_source_v1: current, replaced or unavailable); `assessment` is the newest staff-confirmed
-- revision. `ai_median_ms` is the median run time of the tenant's last 20 finished AI
-- jobs, for an ETA. Matches cv_foundation.screening_contracts.ScreeningBoardSource.
CREATE FUNCTION cv.screening_board_v1(run uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; r cv.screening_run; rd cv.rubric_definition; item record; a cv.application;
 items jsonb:='[]'; label text; name_scope uuid; job cv.ai_assessment_job;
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
  job:=NULL;proposal:=NULL;x:=NULL;
  SELECT * INTO job FROM cv.ai_assessment_job k
  WHERE (k.tenant_id,k.scope_id,k.application_id)=(t,a.scope_id,a.id)
  ORDER BY k.created_at DESC,k.id DESC LIMIT 1;
  IF a.rubric_definition_id=r.rubric_definition_id THEN
   SELECT * INTO proposal FROM cv.ai_assessment_proposal q
   WHERE (q.tenant_id,q.scope_id,q.application_id,q.rubric_definition_id)=
    (t,a.scope_id,a.id,r.rubric_definition_id)
   ORDER BY q.created_at DESC,q.id DESC LIMIT 1;
  END IF;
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
 RETURN jsonb_build_object('run',cv.screening_run_record_v1(r),
  'rubric',jsonb_build_object('id',rd.id,'version',rd.version,'definition',rd.definition),
  'items',items,'ai_median_ms',median_ms,'as_of',clock_timestamp());
END $$;

REVOKE ALL ON FUNCTION cv.screening_run_record_v1(cv.screening_run),cv.screening_position_v1(uuid,uuid),
 cv.screening_run_create_v1(uuid,text,uuid),cv.screening_item_add_v1(uuid,uuid,uuid,integer),
 cv.screening_run_list_v1(uuid,integer),cv.screening_document_v1(uuid,uuid,cv.digest),
 cv.screening_board_v1(uuid,cv.digest)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.screening_run_create_v1(uuid,text,uuid),
 cv.screening_item_add_v1(uuid,uuid,uuid,integer),cv.screening_run_list_v1(uuid,integer),
 cv.screening_board_v1(uuid,cv.digest) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
