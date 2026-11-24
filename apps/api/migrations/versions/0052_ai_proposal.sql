-- Local AI proposals (M2). A staff action queues one AI job per application; the
-- API's single background runner claims it, runs AI 1 and AI 2 and stores one
-- append-only proposal. A proposal is advice: it never writes cv.assessment.
-- assessment_write_v3 takes the proposal the rater looked at and derives each
-- rating's source in SQL: no proposal is staff, the AI level kept is ai_confirmed,
-- a different level (Unknown included) is ai_overridden and needs a reason. The
-- 0051 evidence rule still applies through v2, and runtime loses EXECUTE on v2.
--
-- The runner has no staff session. Its authority over a job is a capability: the
-- API process that queues a job draws a random secret, keeps it in memory with the
-- job's input, and stores only its SHA-256 (runner_digest) with its runner id.
-- Claiming, completing and failing a job need that secret, so a cv_runtime
-- connection without it can neither take a job nor store a proposal.
--
-- A job also fixes, when it is queued, the CV upload AI 1 reads (source_document_id,
-- the document id the desktop opens). A proposal's quotes are offsets into that
-- upload, so the desktop opens exactly it for a citation, never a newer upload; the
-- proposal record says whether it is still the newest one staff can open.
CREATE TABLE cv.ai_assessment_job (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, id uuid NOT NULL UNIQUE,
 application_id uuid NOT NULL, position_id uuid NOT NULL, rubric_definition_id uuid NOT NULL,
 -- The upload AI 1 reads (cv.ai_source_upload_v1 when the job is queued) and its
 -- version number; null when the candidate had none staff can open, and such a job
 -- fails at once (AI_CV_TEXT_MISSING), so a completed job always has one.
 source_document_id uuid, source_version integer CHECK (source_version>=1),
 state text NOT NULL CHECK (state IN ('queued','running','completed','failed')),
 error_code text CHECK (error_code ~ '^AI_[A-Z0-9_]{1,60}$'),
 runner_id uuid NOT NULL, runner_digest cv.digest NOT NULL,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 started_at timestamptz, finished_at timestamptz,
 PRIMARY KEY (tenant_id,scope_id,id),
 CHECK ((source_document_id IS NULL)=(source_version IS NULL)),
 CHECK (state<>'completed' OR source_document_id IS NOT NULL),
 CHECK (
  (state='queued' AND started_at IS NULL AND finished_at IS NULL AND error_code IS NULL) OR
  (state='running' AND started_at IS NOT NULL AND finished_at IS NULL AND error_code IS NULL) OR
  (state='completed' AND started_at IS NOT NULL AND finished_at IS NOT NULL AND error_code IS NULL) OR
  -- A queued job that never started can still fail (interrupted before the runner took it).
  (state='failed' AND finished_at IS NOT NULL AND error_code IS NOT NULL)
 ),
 CHECK (started_at IS NULL OR started_at>=created_at),
 CHECK (finished_at IS NULL OR finished_at>=coalesce(started_at,created_at)),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,scope_id,application_id)
  REFERENCES cv.application(tenant_id,scope_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,position_id,rubric_definition_id)
  REFERENCES cv.rubric_definition(tenant_id,position_id,id),
 FOREIGN KEY (tenant_id,created_by) REFERENCES cv.membership(tenant_id,user_id)
);
-- At most one unfinished job per application.
CREATE UNIQUE INDEX ai_assessment_job_open ON cv.ai_assessment_job(tenant_id,application_id)
 WHERE state IN ('queued','running');
CREATE INDEX ai_assessment_job_queue ON cv.ai_assessment_job(created_at,id) WHERE state='queued';
CREATE INDEX ai_assessment_job_history ON cv.ai_assessment_job(tenant_id,application_id,created_at DESC);

CREATE TABLE cv.ai_assessment_proposal (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, id uuid NOT NULL,
 job_id uuid NOT NULL, application_id uuid NOT NULL,
 position_id uuid NOT NULL, rubric_definition_id uuid NOT NULL,
 runtime_tag text NOT NULL CHECK (runtime_tag ~ '^[A-Za-z0-9._-]{1,64}$'),
 manifest_digest cv.digest NOT NULL,
 criteria jsonb NOT NULL CHECK (jsonb_typeof(criteria)='array'),
 summary_vi text NOT NULL,
 verify_items_vi jsonb NOT NULL CHECK (jsonb_typeof(verify_items_vi)='array'),
 interview_questions_vi jsonb NOT NULL CHECK (jsonb_typeof(interview_questions_vi)='array'),
 rejected_quotes integer NOT NULL CHECK (rejected_quotes>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,scope_id,id),
 UNIQUE (tenant_id,scope_id,job_id),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,scope_id,job_id)
  REFERENCES cv.ai_assessment_job(tenant_id,scope_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,scope_id,application_id)
  REFERENCES cv.application(tenant_id,scope_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,position_id,rubric_definition_id)
  REFERENCES cv.rubric_definition(tenant_id,position_id,id)
);
CREATE INDEX ai_assessment_proposal_history
 ON cv.ai_assessment_proposal(tenant_id,application_id,created_at DESC);
-- Sealed like other history: no update, and deletion only by the privacy-scope erasure.
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.ai_assessment_proposal
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();

ALTER TABLE cv.ai_assessment_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.ai_assessment_job FORCE ROW LEVEL SECURITY;
ALTER TABLE cv.ai_assessment_proposal ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.ai_assessment_proposal FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.ai_assessment_job TO cv_guard USING (true) WITH CHECK (true);
CREATE POLICY guard ON cv.ai_assessment_proposal TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.ai_assessment_job,cv.ai_assessment_proposal FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT,UPDATE ON cv.ai_assessment_job TO cv_guard;
GRANT SELECT,INSERT ON cv.ai_assessment_proposal TO cv_guard;

-- The proposal a revision was scored against, and the reason a rater gave for
-- leaving the AI level. Only ai_overridden ratings carry (and need) a reason.
ALTER TABLE cv.assessment ADD COLUMN ai_proposal_id uuid,
 ADD CONSTRAINT assessment_ai_proposal_fkey FOREIGN KEY (tenant_id,scope_id,ai_proposal_id)
  REFERENCES cv.ai_assessment_proposal(tenant_id,scope_id,id);
ALTER TABLE cv.assessment_rating ADD COLUMN override_reason text
  CONSTRAINT assessment_rating_override_reason_text
  CHECK (override_reason IS NULL OR (btrim(override_reason,E' \t\n')<>''
   AND override_reason !~ '[\x01-\x08\x0b-\x1f\x7f]')),
 ADD CONSTRAINT assessment_rating_override_reason_check
  CHECK ((source='ai_overridden') = (override_reason IS NOT NULL));

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- A job transition only moves forward; its bindings never change.
CREATE FUNCTION cv.ai_job_transition_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,cv AS $$
BEGIN
 IF (NEW.tenant_id,NEW.scope_id,NEW.id,NEW.application_id,NEW.position_id,NEW.rubric_definition_id,
  NEW.source_document_id,NEW.source_version,NEW.runner_id,NEW.runner_digest,NEW.created_by,
  NEW.created_at) IS DISTINCT FROM (OLD.tenant_id,OLD.scope_id,OLD.id,OLD.application_id,
  OLD.position_id,OLD.rubric_definition_id,OLD.source_document_id,OLD.source_version,OLD.runner_id,
  OLD.runner_digest,OLD.created_by,OLD.created_at)
 OR NOT ((OLD.state='queued' AND NEW.state IN ('running','failed'))
  OR (OLD.state='running' AND NEW.state IN ('completed','failed'))) THEN
  RAISE EXCEPTION 'AI_JOB_CONFLICT' USING ERRCODE='P1702';
 END IF;
 RETURN NEW;
END $$;

-- The candidate's upload staff can open (the filter of storage_record_v1's
-- security_state and the desktop's viewable PDF: finalized and admitted, of the
-- current privacy epoch, not removed, not quarantined, no scan pending): the newest
-- one, or the given document when it is still one of them. NULL when there is none.
CREATE FUNCTION cv.ai_source_upload_v1(t uuid,scope uuid,document uuid) RETURNS cv.file_intent
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT i.* FROM cv.file_intent i
 JOIN cv.staff_pdf_upload p ON (p.tenant_id,p.scope_id,p.intent_id)=(i.tenant_id,i.scope_id,i.id)
 JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id)
 LEFT JOIN cv.document_version d ON (d.tenant_id,d.scope_id,d.intent_id)=(i.tenant_id,i.scope_id,i.id)
 WHERE (i.tenant_id,i.scope_id,i.storage_epoch)=
  (ai_source_upload_v1.t,ai_source_upload_v1.scope,s.privacy_epoch)
 AND (ai_source_upload_v1.document IS NULL OR i.storage_document_id=ai_source_upload_v1.document)
 AND i.state='finalized' AND p.version_number IS NOT NULL
 AND i.storage_removed_at IS NULL AND i.storage_invalidated_at IS NULL
 AND coalesce(d.security_state,CASE WHEN i.storage_scan_required THEN 'scan_pending'
  ELSE 'not_required' END)='not_required'
 ORDER BY p.version_number DESC LIMIT 1
$$;

-- The upload a proposal's quotes belong to, and where it stands now: current while
-- it is the newest upload staff can open (the one a new job would read), replaced
-- while a newer one is, unavailable once it can no longer be opened (removed,
-- quarantined, or of an earlier privacy epoch). Matches
-- cv_foundation.ai_proposal_contracts.AiProposalSource.
CREATE FUNCTION cv.ai_proposal_source_v1(p cv.ai_assessment_proposal) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('document_id',j.source_document_id,'version_number',j.source_version,
  'state',CASE
   WHEN (cv.ai_source_upload_v1(j.tenant_id,j.scope_id,NULL)).storage_document_id=j.source_document_id
    THEN 'current'
   WHEN (cv.ai_source_upload_v1(j.tenant_id,j.scope_id,j.source_document_id)).id IS NOT NULL
    THEN 'replaced'
   ELSE 'unavailable' END)
 FROM cv.ai_assessment_job j WHERE (j.tenant_id,j.scope_id,j.id)=(p.tenant_id,p.scope_id,p.job_id)
$$;

-- Matches cv_foundation.ai_proposal_contracts.AiJob.
CREATE FUNCTION cv.ai_job_record_v1(j cv.ai_assessment_job) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',j.id,'application_id',j.application_id,'state',j.state,
  'error_code',j.error_code,'created_at',j.created_at,'finished_at',j.finished_at)
$$;

-- Matches cv_foundation.ai_proposal_contracts.AiProposal.
CREATE FUNCTION cv.ai_proposal_record_v1(p cv.ai_assessment_proposal) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',p.id,'job_id',p.job_id,'application_id',p.application_id,
  'rubric_definition_id',p.rubric_definition_id,'runtime_tag',p.runtime_tag,
  'manifest_digest',p.manifest_digest,'criteria',p.criteria,'summary_vi',p.summary_vi,
  'verify_items_vi',p.verify_items_vi,'interview_questions_vi',p.interview_questions_vi,
  'rejected_quotes',p.rejected_quotes,'source',cv.ai_proposal_source_v1(p),
  'created_at',p.created_at)
$$;

-- True when every element of a JSON array is a string free of control characters
-- (line breaks and tabs allowed, as in any authored text).
CREATE FUNCTION cv.ai_texts_valid_v1(items jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_typeof(items)='array' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(items) e
  WHERE jsonb_typeof(e)<>'string' OR e#>>'{}' ~ '[\x01-\x08\x0b-\x1f\x7f]')
$$;

-- The structural contract of a stored proposal, checked against the job's rubric.
-- Text lengths are bounded by the runner's frozen output bounds, not here. Matches
-- cv_foundation.ai_proposal_contracts.AiCriterionProposal: a status per criterion, an
-- evidence kind per quote, and no level above 2 (DECLARED_LEVEL_CAP) for a criterion
-- whose quotes all only list the skill.
CREATE FUNCTION cv.ai_proposal_valid_v1(proposal jsonb,rd cv.rubric_definition,scope uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE c jsonb; q jsonb; keys text[]; proposed text[]; level text; reason text; status text;
 declared boolean;
BEGIN
 IF NOT coalesce(cv.staff_pdf_fields_v1(proposal,
  '{"runtime_tag":"string","manifest_digest":"string","criteria":"array","summary_vi":"string",
    "verify_items_vi":"array","interview_questions_vi":"array","rejected_quotes":"number"}'),false)
 OR proposal->>'runtime_tag' !~ '^[A-Za-z0-9._-]{1,64}$'
 OR proposal->>'manifest_digest' !~ '^[0-9a-f]{64}$'
 OR proposal->>'rejected_quotes' !~ '^[0-9]{1,9}$'
 OR proposal->>'summary_vi' ~ '[\x01-\x08\x0b-\x1f\x7f]'
 OR NOT cv.ai_texts_valid_v1(proposal->'verify_items_vi')
 OR NOT cv.ai_texts_valid_v1(proposal->'interview_questions_vi') THEN
  RETURN false;
 END IF;
 -- Every rubric criterion exactly once.
 SELECT array_agg(value->>'key' ORDER BY value->>'key') INTO keys
 FROM jsonb_array_elements(rd.definition->'criteria');
 SELECT array_agg(value->>'criterion_key' ORDER BY value->>'criterion_key') INTO proposed
 FROM jsonb_array_elements(proposal->'criteria');
 IF keys IS NULL OR proposed IS DISTINCT FROM keys
 OR cardinality(ARRAY(SELECT DISTINCT unnest(proposed)))<>cardinality(keys) THEN
  RETURN false;
 END IF;
 FOR c IN SELECT value FROM jsonb_array_elements(proposal->'criteria') LOOP
  IF NOT coalesce(cv.staff_pdf_fields_v1(c,
   '{"criterion_key":"string","level":"number|null","reason":"string","status":"string",
     "probabilities":"object|null","quotes":"array","jd_keywords":"array","explanation_vi":"string",
     "missing_vi":"string","suggested_review_ids":"array"}'),false)
  OR c->>'explanation_vi' ~ '[\x01-\x08\x0b-\x1f\x7f]'
  OR c->>'missing_vi' ~ '[\x01-\x08\x0b-\x1f\x7f]'
  OR NOT cv.ai_texts_valid_v1(c->'jd_keywords') THEN
   RETURN false;
  END IF;
  level:=c->>'level'; reason:=c->>'reason'; status:=c->>'status';
  -- A level exists exactly when AI 2 scored (declared_only: held at the cap); Unknown otherwise.
  IF (level IS NOT NULL AND level !~ '^[1-5]$')
  OR reason NOT IN ('scored','no_quotes','low_confidence','declared_only')
  OR (reason IN ('scored','declared_only')) <> (level IS NOT NULL)
  OR status NOT IN ('MATCH','PARTIAL','NOT_SHOWN','UNKNOWN')
  -- NOT_SHOWN has no quote; MATCH and PARTIAL rest on at least one.
  OR (status='NOT_SHOWN' AND jsonb_array_length(c->'quotes')>0)
  OR (status IN ('MATCH','PARTIAL') AND jsonb_array_length(c->'quotes')=0) THEN
   RETURN false;
  END IF;
  -- Without a validated quote AI 2 is never asked; otherwise it answered for all five levels.
  IF reason='no_quotes' THEN
   IF jsonb_array_length(c->'quotes')>0 OR jsonb_typeof(c->'probabilities')<>'null' THEN
    RETURN false;
   END IF;
  ELSIF jsonb_array_length(c->'quotes')=0 OR jsonb_typeof(c->'probabilities')<>'object'
  OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(c->'probabilities') k)
   IS DISTINCT FROM ARRAY['1','2','3','4','5']
  OR EXISTS (SELECT 1 FROM jsonb_each(c->'probabilities') e
   WHERE jsonb_typeof(e.value)<>'number' OR (e.value#>>'{}')::numeric NOT BETWEEN 0 AND 1) THEN
   RETURN false;
  END IF;
  -- Quotes are verbatim spans of the redacted page text: page >= 1 and start < end.
  declared:=jsonb_array_length(c->'quotes')>0;
  FOR q IN SELECT value FROM jsonb_array_elements(c->'quotes') LOOP
   IF NOT coalesce(cv.staff_pdf_fields_v1(q,
    '{"page":"number","start":"number","end":"number","text":"string","kind":"string"}'),false)
   OR q->>'page' !~ '^[1-9][0-9]{0,5}$' OR q->>'start' !~ '^[0-9]{1,9}$'
   OR q->>'end' !~ '^[0-9]{1,9}$' OR (q->>'end')::integer<=(q->>'start')::integer
   OR (q->>'end')::integer-(q->>'start')::integer<>char_length(q->>'text')
   OR q->>'kind' NOT IN ('DECLARED','CONTEXTUAL','SUPPORTED') THEN
    RETURN false;
   END IF;
   declared:=declared AND q->>'kind'='DECLARED';
  END LOOP;
  -- A skill the CV only lists never gets a level above the cap (declared_only says it was held).
  IF (reason='declared_only' AND NOT declared) OR (declared AND level::integer>2) THEN
   RETURN false;
  END IF;
  -- Suggested evidence names distinct reviewed facts of this candidate's scope.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(c->'suggested_review_ids') s
   WHERE jsonb_typeof(s)<>'string'
   OR s#>>'{}' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR NOT EXISTS (SELECT 1 FROM cv.fact_review f
    WHERE (f.tenant_id,f.scope_id,f.id)=(rd.tenant_id,scope,(s#>>'{}')::uuid)))
  OR (SELECT count(DISTINCT s#>>'{}') FROM jsonb_array_elements(c->'suggested_review_ids') s)
   <>jsonb_array_length(c->'suggested_review_ids') THEN
   RETURN false;
  END IF;
 END LOOP;
 RETURN true;
END $$;

-- Queues one AI evaluation of an application on its pinned, approved rubric, held
-- by the given runner under the SHA-256 of the job's secret, and fixes the CV upload
-- it reads: the newest one staff can open now. A replay returns the stored job
-- whatever runner asks.
CREATE FUNCTION cv.ai_job_create_v1(target uuid,key uuid,runner uuid,secret_digest cv.digest)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; a cv.application; rd cv.rubric_definition; j cv.ai_assessment_job;
 fingerprint cv.digest; prior uuid; f cv.file_intent; upload_version integer;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF target IS NULL OR key IS NULL OR runner IS NULL OR secret_digest IS NULL THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(a.scope_id,target));
 prior:=cv.phase12_command_begin_v1('evaluation.ai_job',key,fingerprint);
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
 IF a.removed_at IS NOT NULL THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 IF a.rubric_definition_id IS NOT NULL THEN
  SELECT * INTO rd FROM cv.rubric_definition
  WHERE (tenant_id,position_id,id)=(t,a.position_id,a.rubric_definition_id);
 END IF;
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
  rubric_definition_id,source_document_id,source_version,state,runner_id,runner_digest,created_by)
 VALUES(t,a.scope_id,gen_random_uuid(),target,a.position_id,a.rubric_definition_id,
  f.storage_document_id,upload_version,'queued',runner,secret_digest,u)
 RETURNING * INTO j;
 PERFORM cv.command_finish_v2('evaluation.ai_job',key,fingerprint,a.scope_id,j.id);
 RETURN jsonb_build_object('job',cv.ai_job_record_v1(j),'replayed',false);
END $$;

-- {"job": the job an earlier request with this key queued, or null when the key is new}.
-- Called instead of ai_job_create_v1 while AI cannot run, so a resent request
-- still gets its job back; it checks the caller and the application the same way
-- and writes nothing.
CREATE FUNCTION cv.ai_job_replay_v1(target uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; j cv.ai_assessment_job; prior uuid;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;
 IF target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 prior:=cv.phase12_command_begin_v1('evaluation.ai_job',key,
  cv.canonical_digest_v1(jsonb_build_array(a.scope_id,target)));
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
 IF prior IS NULL THEN RETURN jsonb_build_object('job',NULL); END IF;
 SELECT * INTO j FROM cv.ai_assessment_job WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
 IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
 RETURN jsonb_build_object('job',cv.ai_job_record_v1(j));
END $$;

-- Runner: the job's row, locked, when the secret is the job's; refused unless the
-- job is in one of the given states. A wrong secret reads as a missing job.
CREATE FUNCTION cv.ai_job_lock_v1(job uuid,secret bytea,states text[]) RETURNS cv.ai_assessment_job
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job;
BEGIN
 IF job IS NULL OR secret IS NULL OR octet_length(secret)<>32 THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO j FROM cv.ai_assessment_job WHERE id=job FOR UPDATE;
 IF NOT FOUND OR j.runner_digest::text<>encode(sha256(secret),'hex') THEN
  RAISE EXCEPTION 'AI_JOB_NOT_FOUND' USING ERRCODE='P1703';
 END IF;
 IF NOT j.state=ANY(states) THEN RAISE EXCEPTION 'AI_JOB_CONFLICT' USING ERRCODE='P1702'; END IF;
 RETURN j;
END $$;

-- Runner: of the given jobs and their secrets, the ones still queued, in the given
-- order. The runner drops the input of any other job (erased, or failed meanwhile).
CREATE FUNCTION cv.ai_job_held_v1(jobs uuid[],secrets bytea[]) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jobs IS NULL OR secrets IS NULL OR cardinality(jobs)<>cardinality(secrets) THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 RETURN coalesce((SELECT array_agg(h.job ORDER BY h.n)
  FROM unnest(jobs,secrets) WITH ORDINALITY h(job,secret,n)
  JOIN cv.ai_assessment_job j ON j.id=h.job
  WHERE j.state='queued' AND j.runner_digest::text=encode(sha256(h.secret),'hex')),'{}'::uuid[]);
END $$;

-- Runner: which of the jobs it claimed are still running, i.e. neither erased with their
-- privacy scope nor settled meanwhile; asked before each model turn of a batch.
CREATE FUNCTION cv.ai_job_running_v1(jobs uuid[],secrets bytea[]) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF jobs IS NULL OR secrets IS NULL OR cardinality(jobs)<>cardinality(secrets) THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 RETURN coalesce((SELECT array_agg(h.job ORDER BY h.n)
  FROM unnest(jobs,secrets) WITH ORDINALITY h(job,secret,n)
  JOIN cv.ai_assessment_job j ON j.id=h.job
  WHERE j.state='running' AND j.runner_digest::text=encode(sha256(h.secret),'hex')),'{}'::uuid[]);
END $$;

-- Runner: start a queued job it holds.
CREATE FUNCTION cv.ai_job_claim_v1(job uuid,secret bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job;
BEGIN
 j:=cv.ai_job_lock_v1(job,secret,ARRAY['queued']);
 UPDATE cv.ai_assessment_job SET state='running',started_at=clock_timestamp()
 WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.id) RETURNING * INTO j;
 RETURN cv.ai_job_record_v1(j);
END $$;

-- Runner: store the proposal of a running job and complete it. A suggested review
-- must be a fact review of the candidate's scope; one that is no longer usable as
-- evidence (rejected or revised since the job read it) is dropped, since
-- assessment_write_v2 would refuse it.
CREATE FUNCTION cv.ai_job_complete_v1(job uuid,secret bytea,proposal jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job; rd cv.rubric_definition; p cv.ai_assessment_proposal; kept jsonb;
BEGIN
 j:=cv.ai_job_lock_v1(job,secret,ARRAY['running']);
 -- Quotes are offsets into the job's upload; a job that had none never read a CV.
 IF j.source_document_id IS NULL THEN RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705'; END IF;
 SELECT * INTO STRICT rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(j.tenant_id,j.position_id,j.rubric_definition_id);
 IF proposal IS NULL OR NOT cv.ai_proposal_valid_v1(proposal,rd,j.scope_id) THEN
  RAISE EXCEPTION 'AI_PROPOSAL_INVALID' USING ERRCODE='P1704';
 END IF;
 SELECT jsonb_agg(c.value||jsonb_build_object('suggested_review_ids',
   coalesce((SELECT jsonb_agg(s.value ORDER BY s.n)
    FROM jsonb_array_elements(c.value->'suggested_review_ids') WITH ORDINALITY s(value,n)
    JOIN cv.fact_review f ON (f.tenant_id,f.scope_id,f.id)=(j.tenant_id,j.scope_id,(s.value#>>'{}')::uuid)
    WHERE cv.fact_review_usable_v1(f)),'[]'::jsonb)) ORDER BY c.n)
 INTO kept FROM jsonb_array_elements(proposal->'criteria') WITH ORDINALITY c(value,n);
 INSERT INTO cv.ai_assessment_proposal(tenant_id,scope_id,id,job_id,application_id,position_id,
  rubric_definition_id,runtime_tag,manifest_digest,criteria,summary_vi,verify_items_vi,
  interview_questions_vi,rejected_quotes)
 VALUES(j.tenant_id,j.scope_id,gen_random_uuid(),j.id,j.application_id,j.position_id,
  j.rubric_definition_id,proposal->>'runtime_tag',proposal->>'manifest_digest',kept,
  proposal->>'summary_vi',proposal->'verify_items_vi',proposal->'interview_questions_vi',
  (proposal->>'rejected_quotes')::integer)
 RETURNING * INTO p;
 UPDATE cv.ai_assessment_job SET state='completed',finished_at=clock_timestamp()
 WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.id);
 RETURN cv.ai_proposal_record_v1(p);
END $$;

-- Runner: record why a queued or running job stopped. The code is a stable AI_* code.
CREATE FUNCTION cv.ai_job_fail_v1(job uuid,secret bytea,code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE j cv.ai_assessment_job;
BEGIN
 IF code IS NULL OR code !~ '^AI_[A-Z0-9_]{1,60}$' THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 j:=cv.ai_job_lock_v1(job,secret,ARRAY['queued','running']);
 UPDATE cv.ai_assessment_job SET state='failed',error_code=code,finished_at=clock_timestamp()
 WHERE (tenant_id,scope_id,id)=(j.tenant_id,j.scope_id,j.id) RETURNING * INTO j;
 RETURN cv.ai_job_record_v1(j);
END $$;

-- API startup: the runner and the evaluation inputs live in the API process, so
-- every unfinished job of another runner (an earlier process) is failed
-- AI_INTERRUPTED; the calling runner's own jobs are kept. Returns the count. Its
-- secrets died with that process, so this needs no secret: a caller can stop open
-- jobs early, but never complete one.
CREATE FUNCTION cv.ai_job_interrupt_running_v1(runner uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE n integer;
BEGIN
 IF runner IS NULL THEN RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705'; END IF;
 UPDATE cv.ai_assessment_job SET state='failed',error_code='AI_INTERRUPTED',finished_at=clock_timestamp()
 WHERE state IN ('queued','running') AND runner_id<>runner;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;

-- The newest job and the newest proposal of an application (the proposal may
-- belong to an earlier job while a new one runs).
CREATE FUNCTION cv.ai_assessment_latest_v1(target uuid) RETURNS jsonb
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
   WHERE (j.tenant_id,j.scope_id,j.application_id)=(t,a.scope_id,target)
   ORDER BY j.created_at DESC,j.id DESC LIMIT 1),
  'proposal',(SELECT cv.ai_proposal_record_v1(p) FROM cv.ai_assessment_proposal p
   WHERE (p.tenant_id,p.scope_id,p.application_id)=(t,a.scope_id,target)
   ORDER BY p.created_at DESC,p.id DESC LIMIT 1));
END $$;

-- What AI 1 reads for a job: the position title, the JD the job's rubric was
-- written from, the rubric, and the stored extraction, under the given parser
-- definition, of the upload the job fixed when it was queued (the newest PDF staff
-- could open then, which the desktop opens for the proposal's citations). NULL when
-- that upload has none yet or can no longer be opened: another version's text is
-- never used. Reviews are the usable fact reviews of that extraction; they only
-- suggest citations. The API redacts contact and private spans before any model
-- reads the pages.
CREATE FUNCTION cv.ai_assessment_source_v1(job uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; j cv.ai_assessment_job; a cv.application; rd cv.rubric_definition;
 f cv.file_intent; e cv.staff_pdf_extraction;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF job IS NULL OR definition IS NULL THEN
  RAISE EXCEPTION 'AI_INPUT_INVALID' USING ERRCODE='P1705';
 END IF;
 SELECT * INTO j FROM cv.ai_assessment_job WHERE (tenant_id,id)=(t,job);
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_JOB_NOT_FOUND' USING ERRCODE='P1703'; END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,scope_id,id)=(t,j.scope_id,j.application_id);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 SELECT * INTO rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(t,j.position_id,j.rubric_definition_id);
 IF rd.id IS NULL OR rd.status<>'approved' THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 IF j.source_document_id IS NOT NULL THEN
  f:=cv.ai_source_upload_v1(t,j.scope_id,j.source_document_id);
 END IF;
 SELECT x.* INTO e FROM cv.staff_pdf_extraction x
 WHERE (x.tenant_id,x.scope_id,x.instance_id,x.content_digest,x.definition_digest)=
  (t,j.scope_id,f.storage_instance_id,f.content_digest,definition);
 RETURN jsonb_build_object('rubric_definition_id',rd.id,
  'position_title',(SELECT p.title FROM cv.position p WHERE (p.tenant_id,p.id)=(t,j.position_id)),
  'jd_text',(SELECT d.content FROM cv.jd_version d
   WHERE (d.tenant_id,d.position_id,d.id)=(t,j.position_id,rd.jd_id)),
  'definition',rd.definition,
  'extraction',e.result,
  'reviews',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'item',r.item)
    ORDER BY r.item,r.id)
   FROM cv.fact_review r
   WHERE (r.tenant_id,r.scope_id,r.content_digest,r.definition_digest)=
    (t,j.scope_id,e.content_digest,e.definition_digest)
   AND cv.fact_review_usable_v1(r)),'[]'::jsonb));
END $$;

-- v1 now also stores ai_proposal_id and override_reason. It is reachable only
-- through v3 -> v2, which derive both; every other check is unchanged.
CREATE OR REPLACE FUNCTION cv.assessment_write_v1(target uuid,expected integer,key uuid,body jsonb,reason_cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; a cv.application; rd cv.rubric_definition; x cv.assessment;
 current_revision integer; current_id uuid; fingerprint cv.digest; prior uuid; item jsonb; c jsonb;
 numerator numeric := 0; denominator numeric := 0; weighted_unknown boolean := false;
 rating_level integer; weight numeric; keys text[]; rated text[]; total numeric; exact text;
 note text; rule jsonb; state text; states jsonb := '{}'::jsonb; policy jsonb; outcome text;
 matched integer; interval_item jsonb; lower_bound numeric; upper_bound numeric; chosen text;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 note:=body->>'reason';
 IF target IS NULL OR expected IS NULL OR expected<0 OR key IS NULL OR reason_cap IS NULL
 OR reason_cap NOT BETWEEN 1 AND 10000 OR coalesce(jsonb_typeof(body),'')<>'object'
 OR coalesce(jsonb_typeof(body->'ratings'),'')<>'array'
 OR coalesce(body->>'recommendation','') NOT IN ('tot','xem_xet','loai','pending')
 OR coalesce(jsonb_typeof(body->'mandatory'),'')<>'object'
 OR coalesce(jsonb_typeof(body->'reasons'),'')<>'array'
 OR (note IS NOT NULL AND (char_length(note)>reason_cap OR note ~ '[\x01-\x08\x0b-\x1f\x7f]'
     OR btrim(note)='')) THEN
  RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(a.scope_id,target,expected,body)::text,'UTF8')),'hex');
 prior:=cv.phase12_command_begin_v1('evaluation.assessment',key,fingerprint);
 PERFORM cv.lock_scope_v2(a.scope_id);
 -- Serialize assessment writes per application; assessment rows stay insert-only.
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
 -- A retry of a committed write replays it even if the application was archived since.
 IF prior IS NOT NULL THEN
  SELECT * INTO x FROM cv.assessment WHERE (tenant_id,scope_id,id)=(t,a.scope_id,prior);
  IF NOT FOUND THEN RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003'; END IF;
  RETURN jsonb_build_object('assessment',cv.assessment_record_v1(x),'replayed',true);
 END IF;
 IF a.removed_at IS NOT NULL THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 IF a.rubric_definition_id IS NULL THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 SELECT * INTO rd FROM cv.rubric_definition
 WHERE (tenant_id,position_id,id)=(t,a.position_id,a.rubric_definition_id);
 IF NOT FOUND OR rd.status<>'approved' THEN
  RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502';
 END IF;
 SELECT revision,id INTO current_revision,current_id FROM cv.assessment
 WHERE (tenant_id,application_id)=(t,target) ORDER BY revision DESC LIMIT 1;
 IF coalesce(current_revision,0)<>expected THEN
  RAISE EXCEPTION 'ASSESSMENT_REVISION_CONFLICT' USING ERRCODE='P1503';
 END IF;
 IF expected>0 AND note IS NULL THEN
  RAISE EXCEPTION 'ASSESSMENT_REASON_REQUIRED' USING ERRCODE='P1505';
 END IF;
 -- Ratings must name every rubric criterion exactly once.
 SELECT array_agg(value->>'key' ORDER BY value->>'key') INTO keys
 FROM jsonb_array_elements(rd.definition->'criteria');
 SELECT array_agg(value->>'criterion_key' ORDER BY value->>'criterion_key') INTO rated
 FROM jsonb_array_elements(body->'ratings');
 IF keys IS NULL OR rated IS DISTINCT FROM keys
 OR (SELECT count(DISTINCT value->>'criterion_key') FROM jsonb_array_elements(body->'ratings'))
  <> cardinality(keys) THEN
  RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
 END IF;
 FOR c IN SELECT value FROM jsonb_array_elements(rd.definition->'criteria') LOOP
  SELECT value INTO item FROM jsonb_array_elements(body->'ratings')
  WHERE value->>'criterion_key'=c->>'key';
  IF coalesce(jsonb_typeof(item->'level'),'missing') NOT IN ('null','number')
  OR coalesce(item->>'source','') NOT IN ('staff','ai_confirmed','ai_overridden')
  OR coalesce(jsonb_typeof(item->'evidence_confirmed'),'')<>'boolean' THEN
   RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
  END IF;
  weight:=(c->>'weight')::numeric;
  rating_level:=NULL;
  IF jsonb_typeof(item->'level')='number' THEN
   IF (item->>'level') !~ '^[1-5]$' THEN
    RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
   END IF;
   rating_level:=(item->>'level')::integer;
   IF NOT (item->>'evidence_confirmed')::boolean THEN
    RAISE EXCEPTION 'ASSESSMENT_EVIDENCE_REQUIRED' USING ERRCODE='P1506';
   END IF;
   IF weight>0 THEN
    numerator:=numerator+weight*rating_level; denominator:=denominator+weight;
   END IF;
  ELSIF weight>0 THEN
   weighted_unknown:=true;
  END IF;
  rule:=c->'mandatory';
  state:=CASE
   WHEN coalesce(jsonb_typeof(rule),'')<>'object' THEN 'not_required'
   WHEN rating_level IS NULL THEN 'unknown'
   WHEN rule->>'kind'='minimum_level' THEN
    CASE WHEN rating_level>=(rule->>'level')::integer THEN 'pass' ELSE 'fail' END
   WHEN rule->>'kind'='evidence_present' THEN
    CASE WHEN (item->>'evidence_confirmed')::boolean THEN 'pass' ELSE 'fail' END
   END;
  IF state IS NULL THEN RAISE EXCEPTION 'ASSESSMENT_RUBRIC_REQUIRED' USING ERRCODE='P1502'; END IF;
  states:=states||jsonb_build_object(c->>'key',state);
 END LOOP;
 exact:=body->>'exact_total';
 total:=(body->>'total')::numeric;
 IF weighted_unknown THEN
  IF exact IS NOT NULL OR total IS NOT NULL THEN
   RAISE EXCEPTION 'ASSESSMENT_TOTAL_MISMATCH' USING ERRCODE='P1504';
  END IF;
 ELSIF denominator=0 OR exact IS NULL OR total IS NULL
 -- Half-up to two places: total-0.005 <= exact < total+0.005, compared exactly.
 OR NOT ((total-0.005)*denominator<=numerator AND numerator<(total+0.005)*denominator)
 OR (exact ~ '^[0-9]+(\.[0-9]+)?$' AND exact::numeric*denominator<>numerator)
 OR (exact ~ '^[0-9]+/[0-9]+$' AND split_part(exact,'/',1)::numeric*denominator
     <>split_part(exact,'/',2)::numeric*numerator) THEN
  RAISE EXCEPTION 'ASSESSMENT_TOTAL_MISMATCH' USING ERRCODE='P1504';
 END IF;
 -- Recommendation precedence: missing policy, Unknown, mandatory fail, exact interval.
 policy:=rd.definition->'policy';
 IF coalesce(jsonb_typeof(policy),'')<>'object' OR policy->>'precedence' IS DISTINCT FROM
  'missing_policy_then_unknown_then_mandatory_fail_then_exact_interval' THEN
  outcome:='pending';
 ELSIF weighted_unknown OR EXISTS(SELECT 1 FROM jsonb_each_text(states) WHERE value='unknown') THEN
  outcome:='pending';
 ELSIF EXISTS(SELECT 1 FROM jsonb_each_text(states) WHERE value='fail') THEN
  outcome:=policy->>'mandatory_fail';
 ELSE
  matched:=0;
  FOR interval_item IN SELECT value FROM jsonb_array_elements(policy->'intervals') LOOP
   lower_bound:=(interval_item->>'lower')::numeric; upper_bound:=(interval_item->>'upper')::numeric;
   -- Compare numerator/denominator with each bound exactly (denominator > 0).
   IF (CASE WHEN (interval_item->>'lower_closed')::boolean THEN numerator>=lower_bound*denominator
        ELSE numerator>lower_bound*denominator END)
   AND (CASE WHEN (interval_item->>'upper_closed')::boolean THEN numerator<=upper_bound*denominator
        ELSE numerator<upper_bound*denominator END) THEN
    matched:=matched+1; chosen:=interval_item->>'recommendation';
   END IF;
  END LOOP;
  outcome:=CASE WHEN matched=1 THEN chosen ELSE 'pending' END;
 END IF;
 IF body->'mandatory' IS DISTINCT FROM states OR body->>'recommendation' IS DISTINCT FROM outcome THEN
  RAISE EXCEPTION 'ASSESSMENT_TOTAL_MISMATCH' USING ERRCODE='P1504';
 END IF;
 INSERT INTO cv.assessment(tenant_id,scope_id,id,application_id,revision,previous_id,position_id,
  rubric_definition_id,exact_total,total,recommendation,mandatory,reasons,actor_id,reason,ai_proposal_id)
 VALUES(t,a.scope_id,gen_random_uuid(),target,expected+1,current_id,a.position_id,
  a.rubric_definition_id,exact,total,body->>'recommendation',body->'mandatory',body->'reasons',u,note,
  (body->>'ai_proposal_id')::uuid)
 RETURNING * INTO x;
 INSERT INTO cv.assessment_rating(tenant_id,scope_id,assessment_id,criterion_key,level,source,
  evidence_confirmed,override_reason)
 SELECT t,a.scope_id,x.id,value->>'criterion_key',
  CASE WHEN jsonb_typeof(value->'level')='number' THEN (value->>'level')::smallint END,
  value->>'source',(value->>'evidence_confirmed')::boolean,value->>'override_reason'
 FROM jsonb_array_elements(body->'ratings');
 PERFORM cv.command_finish_v2('evaluation.assessment',key,fingerprint,a.scope_id,x.id);
 RETURN jsonb_build_object('assessment',cv.assessment_record_v1(x),'replayed',false);
END $$;

CREATE FUNCTION cv.assessment_record_v3(x cv.assessment) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT r || jsonb_build_object('ai_proposal_id',x.ai_proposal_id,'ratings',
  coalesce((SELECT jsonb_agg(e.value || jsonb_build_object('override_reason',g.override_reason)
    ORDER BY e.n)
   FROM jsonb_array_elements(r->'ratings') WITH ORDINALITY e(value,n)
   JOIN cv.assessment_rating g ON (g.tenant_id,g.scope_id,g.assessment_id,g.criterion_key)=
    (x.tenant_id,x.scope_id,x.id,e.value->>'criterion_key')),'[]'::jsonb))
 FROM (SELECT cv.assessment_record_v2(x) AS r) recorded
$$;

CREATE FUNCTION cv.assessment_list_v3(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(cv.assessment_record_v3(x) ORDER BY x.revision DESC)
  FROM cv.assessment x WHERE (x.tenant_id,x.application_id)=(t,target)),'[]'::jsonb);
END $$;

-- The caller never states a rating's source: with no proposal every rating is
-- staff; with one, keeping its level (Unknown equals Unknown) is ai_confirmed and
-- any other level is ai_overridden, which needs a trimmed, non-empty reason of at
-- most reason_cap characters. The proposal must be one of this application's, on
-- its pinned rubric. Scoring, evidence, revision and idempotency stay in v2 -> v1.
CREATE FUNCTION cv.assessment_write_v3(target uuid,expected integer,key uuid,body jsonb,
 reason_cap integer,proposal uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; p cv.ai_assessment_proposal; rating jsonb; ai jsonb;
 derived jsonb:='[]'::jsonb; origin text; note text; result jsonb; x cv.assessment;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;
 IF reason_cap IS NULL OR reason_cap NOT BETWEEN 1 AND 10000
 OR coalesce(jsonb_typeof(body),'')<>'object' OR coalesce(jsonb_typeof(body->'ratings'),'')<>'array'
 OR body ? 'ai_proposal_id' THEN
  RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
 END IF;
 IF proposal IS NOT NULL THEN
  SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
  IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208'; END IF;
  SELECT * INTO p FROM cv.ai_assessment_proposal
  WHERE (tenant_id,scope_id,id)=(t,a.scope_id,proposal) AND application_id=target
  AND (position_id,rubric_definition_id)=(a.position_id,a.rubric_definition_id);
  IF NOT FOUND THEN
   RAISE EXCEPTION 'ASSESSMENT_PROPOSAL_INVALID' USING ERRCODE='P1509';
  END IF;
 END IF;
 FOR rating IN SELECT value FROM jsonb_array_elements(body->'ratings') LOOP
  IF jsonb_typeof(rating)<>'object' OR rating ? 'source'
  OR coalesce(jsonb_typeof(rating->'override_reason'),'null') NOT IN ('null','string') THEN
   RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
  END IF;
  note:=btrim(rating->>'override_reason',E' \t\n');
  IF proposal IS NULL THEN
   origin:='staff';
  ELSE
   SELECT value INTO ai FROM jsonb_array_elements(p.criteria)
   WHERE value->>'criterion_key'=rating->>'criterion_key';
   IF NOT FOUND THEN RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501'; END IF;
   origin:=CASE WHEN ai->'level' IS NOT DISTINCT FROM rating->'level' THEN 'ai_confirmed'
    ELSE 'ai_overridden' END;
  END IF;
  IF origin='ai_overridden' THEN
   IF coalesce(note,'')='' THEN
    RAISE EXCEPTION 'ASSESSMENT_OVERRIDE_REASON_REQUIRED' USING ERRCODE='P1508';
   END IF;
   IF char_length(note)>reason_cap OR note ~ '[\x01-\x08\x0b-\x1f\x7f]' THEN
    RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
   END IF;
  ELSIF rating->>'override_reason' IS NOT NULL THEN
   -- A reason explains leaving the AI level; anywhere else it is a client error.
   RAISE EXCEPTION 'ASSESSMENT_INPUT_INVALID' USING ERRCODE='P1501';
  END IF;
  derived:=derived||jsonb_build_array((rating-'override_reason')||jsonb_build_object('source',origin,
   'override_reason',CASE WHEN origin='ai_overridden' THEN note END));
 END LOOP;
 result:=cv.assessment_write_v2(target,expected,key,
  jsonb_set(body,'{ratings}',derived)||jsonb_build_object('ai_proposal_id',proposal),reason_cap);
 SELECT * INTO STRICT x FROM cv.assessment WHERE (tenant_id,id)=(t,(result->'assessment'->>'id')::uuid);
 RETURN jsonb_build_object('assessment',cv.assessment_record_v3(x),'replayed',result->'replayed');
END $$;

REVOKE ALL ON FUNCTION cv.ai_source_upload_v1(uuid,uuid,uuid),
 cv.ai_proposal_source_v1(cv.ai_assessment_proposal),cv.ai_job_record_v1(cv.ai_assessment_job),
 cv.ai_proposal_record_v1(cv.ai_assessment_proposal),cv.ai_texts_valid_v1(jsonb),
 cv.ai_proposal_valid_v1(jsonb,cv.rubric_definition,uuid),cv.ai_job_create_v1(uuid,uuid,uuid,cv.digest),
 cv.ai_job_replay_v1(uuid,uuid),cv.ai_job_lock_v1(uuid,bytea,text[]),cv.ai_job_held_v1(uuid[],bytea[]),
 cv.ai_job_running_v1(uuid[],bytea[]),cv.ai_job_claim_v1(uuid,bytea),cv.ai_job_complete_v1(uuid,bytea,jsonb),cv.ai_job_fail_v1(uuid,bytea,text),
 cv.ai_job_interrupt_running_v1(uuid),cv.ai_assessment_latest_v1(uuid),
 cv.ai_assessment_source_v1(uuid,cv.digest),cv.ai_job_transition_v1(),
 cv.assessment_record_v3(cv.assessment),cv.assessment_list_v3(uuid),
 cv.assessment_write_v3(uuid,integer,uuid,jsonb,integer,uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.ai_job_create_v1(uuid,uuid,uuid,cv.digest),cv.ai_job_replay_v1(uuid,uuid),
 cv.ai_job_held_v1(uuid[],bytea[]),cv.ai_job_running_v1(uuid[],bytea[]),cv.ai_job_claim_v1(uuid,bytea),
 cv.ai_job_complete_v1(uuid,bytea,jsonb),cv.ai_job_fail_v1(uuid,bytea,text),cv.ai_job_interrupt_running_v1(uuid),
 cv.ai_assessment_latest_v1(uuid),cv.ai_assessment_source_v1(uuid,cv.digest),
 cv.assessment_list_v3(uuid),cv.assessment_write_v3(uuid,integer,uuid,jsonb,integer,uuid) TO cv_runtime;
REVOKE EXECUTE ON FUNCTION cv.assessment_write_v2(uuid,integer,uuid,jsonb,integer) FROM cv_runtime;
RESET ROLE;
CREATE TRIGGER ai_job_transition BEFORE UPDATE ON cv.ai_assessment_job
 FOR EACH ROW EXECUTE FUNCTION cv.ai_job_transition_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
