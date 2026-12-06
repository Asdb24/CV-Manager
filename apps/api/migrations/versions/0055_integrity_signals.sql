-- CV integrity signals (ig-v1). The API derives neutral review hints (a page with hidden
-- text, a line that reads like an instruction to software, a dense or repeated skill list)
-- from the stored extraction of an application's current CV, on read. Nothing is stored:
-- no table, no audit entry, no write. The extraction row lives in the candidate's privacy
-- scope, so erasing the scope removes every signal with it.
--
-- A signal never scores, blocks or reorders anything. The board reads only cache keys
-- (no CV text, no detoast of the result); one application's extraction is read only by the
-- review screen and to fill the API's cache. Every function is VOLATILE because
-- application_visible_v1 locks rows FOR SHARE.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- The application's current CV (the newest upload staff can open, as for AI and the board)
-- when it has a ready extraction under the definition; NULL otherwise.
CREATE FUNCTION cv.integrity_file_v1(t uuid,a cv.application,definition cv.digest)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE f cv.file_intent;
BEGIN
 f:=cv.ai_source_upload_v1(t,a.scope_id,NULL);
 IF f.id IS NULL OR NOT EXISTS (SELECT 1 FROM cv.staff_pdf_parse_attempt r
  WHERE (r.tenant_id,r.scope_id,r.instance_id,r.document_id,r.definition_digest,r.document_revision)=
   (t,a.scope_id,f.storage_instance_id,f.storage_document_id,definition,f.revision)
  AND r.state='ready') THEN RETURN NULL; END IF;
 RETURN f;
END $$;

-- Cache keys for a run's board, in the board's order: the application, its current CV and
-- the digest of that CV's stored extraction. Rows the caller cannot read and CVs without a
-- ready extraction are absent.
CREATE FUNCTION cv.integrity_board_v1(run uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; r cv.screening_run; a cv.application; f cv.file_intent;
 d cv.digest; items jsonb:='[]';
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF run IS NULL OR definition IS NULL THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 SELECT * INTO r FROM cv.screening_run WHERE (tenant_id,id)=(t,run);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 PERFORM cv.screening_position_v1(t,r.position_id);
 FOR a IN SELECT y.* FROM cv.screening_item i
  JOIN cv.application y ON (y.tenant_id,y.scope_id,y.id)=(i.tenant_id,i.scope_id,i.application_id)
  WHERE (i.tenant_id,i.run_id)=(t,run) ORDER BY i.added_at,i.application_id
 LOOP
  IF NOT cv.application_visible_v1(a) THEN CONTINUE; END IF;
  f:=cv.integrity_file_v1(t,a,definition);
  IF f.id IS NULL THEN CONTINUE; END IF;
  SELECT e.result_digest INTO d FROM cv.staff_pdf_extraction e
  WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
   (t,a.scope_id,f.storage_instance_id,f.content_digest,definition);
  IF FOUND THEN
   items:=items||jsonb_build_array(jsonb_build_object('application_id',a.id,
    'document_id',f.storage_document_id,'result_digest',d));
  END IF;
 END LOOP;
 RETURN items;
END $$;

-- The stored extraction of one application's current CV, for the API to derive its signals.
-- The consent rule is the board's (screening_board_v1): the candidate's consent must still be
-- live at commit. Without a ready extraction every field but application_id is null.
CREATE FUNCTION cv.integrity_source_v1(target uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; f cv.file_intent; name_scope uuid;
 e cv.staff_pdf_extraction; n integer;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF target IS NULL OR definition IS NULL THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 a:=cv.application_read_row_v1(t,target);
 SELECT coalesce(pr.current_scope_id,a.scope_id) INTO name_scope FROM (SELECT 1) one
 LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(t,a.candidate_id);
 PERFORM cv.candidate_obligation(t,name_scope,true,false);
 f:=cv.integrity_file_v1(t,a,definition);
 IF f.id IS NOT NULL THEN
  SELECT * INTO e FROM cv.staff_pdf_extraction x
  WHERE (x.tenant_id,x.scope_id,x.instance_id,x.content_digest,x.definition_digest)=
   (t,a.scope_id,f.storage_instance_id,f.content_digest,definition);
  SELECT p.version_number INTO n FROM cv.staff_pdf_upload p
  WHERE (p.tenant_id,p.scope_id,p.intent_id)=(t,a.scope_id,f.id);
 END IF;
 RETURN jsonb_build_object('application_id',a.id,
  'document_id',CASE WHEN e.result IS NULL THEN NULL ELSE f.storage_document_id END,
  'version_number',CASE WHEN e.result IS NULL THEN NULL ELSE n END,
  'result_digest',e.result_digest,'extraction',e.result);
END $$;

REVOKE ALL ON FUNCTION cv.integrity_file_v1(uuid,cv.application,cv.digest),
 cv.integrity_board_v1(uuid,cv.digest),cv.integrity_source_v1(uuid,cv.digest)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.integrity_board_v1(uuid,cv.digest),
 cv.integrity_source_v1(uuid,cv.digest) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
