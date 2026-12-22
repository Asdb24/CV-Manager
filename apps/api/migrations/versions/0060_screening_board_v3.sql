-- The screening board, faster and with the same answer (M3, board speed A1).
--
-- screening_board_v2 (0056) built each row with its own queries and appended it to the
-- result inside the loop, and the API then read the run a second time through
-- integrity_board_v1 (0055) for the review hints' cache keys, checking every row's visibility
-- again. screening_board_v3 returns what v2 returns plus each row's integrity key, in one pass.
-- The visibility and consent checks stay the loop of v2, in the same order and with the same
-- calls (so the same rows are locked FOR SHARE in the same order); the rest of each row is
-- read by one set-based query and aggregated once.
--
-- The intake asked for the whole board twice per CV to learn one row's AI jobs.
-- screening_item_state_v1 answers for one application of the run only, with no name and no
-- contact. The API reads v3 and the item state from now on; board v2 and integrity_board_v1
-- stay for the down migration and are no longer granted.

-- The newest proposal of an application on a given rubric (the board's lookup), and the
-- recent finished jobs the board's median reads.
CREATE INDEX ai_assessment_proposal_rubric ON cv.ai_assessment_proposal
 (tenant_id,application_id,rubric_definition_id,created_at DESC,id DESC);
CREATE INDEX ai_assessment_job_finished ON cv.ai_assessment_job(tenant_id,finished_at DESC)
 WHERE state='completed';

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- The same as screening_document_v1 (0054), with the current upload given by the caller
-- (cv.ai_source_upload_v1 without a document), so a row looks it up once.
CREATE FUNCTION cv.screening_document_v2(t uuid,scope uuid,definition cv.digest,f cv.file_intent)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE version_number integer; attempt cv.staff_pdf_parse_attempt; saved text;
BEGIN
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

-- The rows of a run's board, for a caller that has already checked the staff member's
-- authority, the run and its position. First the loop of screening_board_v2, unchanged: the
-- run's items in the order they were added, each one's visibility (application_visible_v1
-- locks FOR SHARE, so this function is VOLATILE) and the consent obligation of the scope the
-- name is read from. Then one query reads every visible row as v2 does, with the same keys and
-- values, plus `integrity_key`, the review hints' cache key of integrity_board_v1 (the current
-- CV and the digest of its ready extraction under the definition; null without one).
CREATE FUNCTION cv.screening_board_rows_v1(t uuid,r cv.screening_run,definition cv.digest)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE item record; seen cv.application; name_scope uuid; apps cv.application[]:='{}';
 scopes uuid[]:='{}'; added timestamptz[]:='{}'; items jsonb;
BEGIN
 FOR item IN SELECT y AS app,i.added_at FROM cv.screening_item i
  JOIN cv.application y ON (y.tenant_id,y.scope_id,y.id)=(i.tenant_id,i.scope_id,i.application_id)
  WHERE (i.tenant_id,i.run_id)=(t,r.id) ORDER BY i.added_at,i.application_id
 LOOP
  seen:=item.app;
  IF NOT cv.application_visible_v1(seen) THEN CONTINUE; END IF;
  SELECT coalesce(pr.current_scope_id,seen.scope_id) INTO name_scope FROM (SELECT 1) one
  LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(t,seen.candidate_id);
  -- The name is private contact data: its consent must still be live at commit.
  PERFORM cv.candidate_obligation(t,name_scope,true,false);
  apps:=array_append(apps,seen);
  scopes:=array_append(scopes,name_scope);
  added:=array_append(added,item.added_at);
 END LOOP;
 -- The application rows are the ones whose visibility was checked above. `cur` is the
 -- newest upload staff can open, looked up once per row (OFFSET 0 keeps it from being
 -- inlined into each use).
 SELECT coalesce(jsonb_agg(z.entry ORDER BY z.ord),'[]'::jsonb) INTO items FROM (
  SELECT g.ord,jsonb_build_object(
   'application_id',a.id,'application_revision',a.revision,'candidate_id',a.candidate_id,
   'candidate_name',nm.display_name,'stage',a.stage,'added_at',added[g.ord],
   'rubric_definition_id',a.rubric_definition_id,
   'rubric_version',(SELECT d.version FROM cv.rubric_definition d
    WHERE (d.tenant_id,d.position_id,d.id)=(t,a.position_id,a.rubric_definition_id)),
   'document',cv.screening_document_v2(t,a.scope_id,screening_board_rows_v1.definition,cur.f),
   'ai_job',CASE WHEN j.id IS NULL THEN NULL ELSE jsonb_build_object('id',j.id,
    'state',j.state,'error_code',j.error_code,'created_at',j.created_at,
    'source_document_id',j.source_document_id,
    'started_at',j.started_at,'finished_at',j.finished_at) END,
   'pinned_job',CASE WHEN pj.id IS NULL THEN NULL ELSE jsonb_build_object('id',pj.id,
    'state',pj.state,'error_code',pj.error_code,'created_at',pj.created_at,
    'source_document_id',pj.source_document_id,
    'started_at',pj.started_at,'finished_at',pj.finished_at) END,
   'ai_proposal',CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',p.id,
    'job_id',p.job_id,'created_at',p.created_at,
    -- cv.ai_proposal_source_v1 (0052) state, with the current upload already at hand; the
    -- second lookup runs only for a proposal on a CV that is no longer the current one.
    'source_state',CASE WHEN (cur.f).storage_document_id=p.job_document THEN 'current'
     WHEN (cv.ai_source_upload_v1(t,a.scope_id,p.job_document)).id IS NOT NULL THEN 'replaced'
     ELSE 'unavailable' END,
    'levels',(SELECT coalesce(jsonb_object_agg(c->>'criterion_key',c->'level'),'{}'::jsonb)
     FROM jsonb_array_elements(p.criteria) c)) END,
   'assessment',CASE WHEN x.id IS NULL THEN NULL ELSE jsonb_build_object('revision',x.revision,
    'total',CASE WHEN x.total IS NULL THEN NULL ELSE to_char(x.total,'FM0.00') END,
    'exact_total',x.exact_total,'recommendation',x.recommendation,
    'rubric_version',(SELECT d.version FROM cv.rubric_definition d
     WHERE (d.tenant_id,d.position_id,d.id)=(t,x.position_id,x.rubric_definition_id)),
    'assessed_at',x.created_at,
    'ai_assisted',x.ai_proposal_id IS NOT NULL) END,
   -- integrity_file_v1 and integrity_board_v1 (0055).
   'integrity_key',CASE WHEN (cur.f).id IS NOT NULL AND EXISTS(SELECT 1
    FROM cv.staff_pdf_parse_attempt w
    WHERE (w.tenant_id,w.scope_id,w.instance_id,w.document_id,w.definition_digest,
     w.document_revision)=(t,a.scope_id,(cur.f).storage_instance_id,(cur.f).storage_document_id,
     screening_board_rows_v1.definition,(cur.f).revision)
    AND w.state='ready')
    THEN (SELECT jsonb_build_object('document_id',(cur.f).storage_document_id,
     'result_digest',e.result_digest) FROM cv.staff_pdf_extraction e
     WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
      (t,a.scope_id,(cur.f).storage_instance_id,(cur.f).content_digest,
       screening_board_rows_v1.definition)) END) AS entry
  FROM generate_subscripts(apps,1) g(ord)
  CROSS JOIN LATERAL (SELECT (apps[g.ord]).*) a
  LEFT JOIN LATERAL (SELECT c.display_name FROM cv.candidate_assertion s
   JOIN cv.contact_revision c ON (c.tenant_id,c.scope_id,c.id)=(s.tenant_id,s.scope_id,s.contact_id)
   WHERE (s.tenant_id,s.scope_id)=(t,scopes[g.ord])) nm ON true
  CROSS JOIN LATERAL (SELECT cv.ai_source_upload_v1(t,a.scope_id,NULL::uuid) AS f OFFSET 0) cur
  LEFT JOIN LATERAL (SELECT k.* FROM cv.ai_assessment_job k
   WHERE (k.tenant_id,k.scope_id,k.application_id,k.rubric_definition_id)=
    (t,a.scope_id,a.id,r.rubric_definition_id)
   ORDER BY k.created_at DESC,k.id DESC LIMIT 1) j ON true
  LEFT JOIN LATERAL (SELECT k.* FROM cv.ai_assessment_job k
   WHERE (k.tenant_id,k.scope_id,k.application_id,k.rubric_definition_id)=
    (t,a.scope_id,a.id,a.rubric_definition_id)
   ORDER BY k.created_at DESC,k.id DESC LIMIT 1) pj
   ON a.rubric_definition_id IS DISTINCT FROM r.rubric_definition_id
  LEFT JOIN LATERAL (SELECT q.*,qj.source_document_id AS job_document
   FROM cv.ai_assessment_proposal q
   JOIN cv.ai_assessment_job qj ON (qj.tenant_id,qj.scope_id,qj.id)=(q.tenant_id,q.scope_id,q.job_id)
   WHERE (q.tenant_id,q.scope_id,q.application_id,q.rubric_definition_id)=
    (t,a.scope_id,a.id,r.rubric_definition_id)
   ORDER BY q.created_at DESC,q.id DESC LIMIT 1) p ON true
  LEFT JOIN LATERAL (SELECT y.* FROM cv.assessment y
   WHERE (y.tenant_id,y.scope_id,y.application_id)=(t,a.scope_id,a.id)
   ORDER BY y.revision DESC LIMIT 1) x ON true
 ) z;
 RETURN items;
END $$;

-- The board of screening_board_v2 with each row's `integrity_key`. Matches
-- cv_foundation.screening_contracts.ScreeningBoardSource. No audit entry, as v2.
CREATE FUNCTION cv.screening_board_v3(run uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; r cv.screening_run; rd cv.rubric_definition; items jsonb;
 median_ms bigint;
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
 items:=cv.screening_board_rows_v1(t,r,definition);
 SELECT (percentile_disc(0.5) WITHIN GROUP (ORDER BY ms))::bigint INTO median_ms FROM
  (SELECT (extract(epoch FROM k.finished_at-k.started_at)*1000)::bigint ms FROM cv.ai_assessment_job k
   WHERE k.tenant_id=t AND k.state='completed' ORDER BY k.finished_at DESC LIMIT 20) recent;
 RETURN jsonb_build_object('run',cv.screening_run_record_v2(r),
  'rubric',jsonb_build_object('id',rd.id,'version',rd.version,'definition',rd.definition),
  'items',items,'ai_median_ms',median_ms,'as_of',clock_timestamp(),
  'newer_rubric',cv.screening_newer_rubric_v1(r));
END $$;

-- One application of a run, for the intake: whether it is pinned to the run's rubric, its
-- newest AI job on the run's rubric and, when pinned to another rubric, its newest job there
-- (the board's `ai_job` and `pinned_job`). No name, no contact. `item` is null when the
-- application is not in the run or the caller may not read it now (as a row missing from the
-- board). Matches cv_foundation.screening_contracts.ScreeningItemState.
CREATE FUNCTION cv.screening_item_state_v1(run uuid,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; r cv.screening_run; a cv.application; job cv.ai_assessment_job;
 pinned_job cv.ai_assessment_job;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF run IS NULL OR target IS NULL THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,run);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 PERFORM cv.screening_position_v1(t,r.position_id);
 SELECT y.* INTO a FROM cv.screening_item i
  JOIN cv.application y ON (y.tenant_id,y.scope_id,y.id)=(i.tenant_id,i.scope_id,i.application_id)
 WHERE (i.tenant_id,i.run_id,i.application_id)=(t,run,target);
 IF NOT FOUND THEN
  RETURN jsonb_build_object('run_id',run,'item',NULL,'as_of',clock_timestamp());
 END IF;
 IF NOT cv.application_visible_v1(a) THEN
  RETURN jsonb_build_object('run_id',run,'item',NULL,'as_of',clock_timestamp());
 END IF;
 SELECT * INTO job FROM cv.ai_assessment_job k
 WHERE (k.tenant_id,k.scope_id,k.application_id,k.rubric_definition_id)=(t,a.scope_id,a.id,r.rubric_definition_id)
 ORDER BY k.created_at DESC,k.id DESC LIMIT 1;
 IF a.rubric_definition_id IS DISTINCT FROM r.rubric_definition_id THEN
  SELECT * INTO pinned_job FROM cv.ai_assessment_job k
  WHERE (k.tenant_id,k.scope_id,k.application_id,k.rubric_definition_id)=
   (t,a.scope_id,a.id,a.rubric_definition_id)
  ORDER BY k.created_at DESC,k.id DESC LIMIT 1;
 END IF;
 RETURN jsonb_build_object('run_id',run,'item',jsonb_build_object('application_id',a.id,
  'rubric_matches_run',coalesce(a.rubric_definition_id=r.rubric_definition_id,false),
  'ai_job',CASE WHEN job.id IS NULL THEN NULL ELSE jsonb_build_object('id',job.id,
   'state',job.state,'error_code',job.error_code,'created_at',job.created_at,
   'source_document_id',job.source_document_id,
   'started_at',job.started_at,'finished_at',job.finished_at) END,
  'pinned_job',CASE WHEN pinned_job.id IS NULL THEN NULL ELSE jsonb_build_object('id',pinned_job.id,
   'state',pinned_job.state,'error_code',pinned_job.error_code,'created_at',pinned_job.created_at,
   'source_document_id',pinned_job.source_document_id,
   'started_at',pinned_job.started_at,'finished_at',pinned_job.finished_at) END),
  'as_of',clock_timestamp());
END $$;

REVOKE ALL ON FUNCTION cv.screening_document_v2(uuid,uuid,cv.digest,cv.file_intent),
 cv.screening_board_rows_v1(uuid,cv.screening_run,cv.digest),cv.screening_board_v3(uuid,cv.digest),
 cv.screening_item_state_v1(uuid,uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.screening_board_v3(uuid,cv.digest),
 cv.screening_item_state_v1(uuid,uuid) TO cv_runtime;
-- The API reads only the board above from now on.
REVOKE EXECUTE ON FUNCTION cv.screening_board_v2(uuid,cv.digest),
 cv.integrity_board_v1(uuid,cv.digest) FROM cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
