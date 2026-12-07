-- The review screen's fact count. cv.assessment_evidence_state_v1 counts the reviewable
-- facts of every stored extraction in the candidate's scope: every CV version and every
-- parser the CV was ever read with. That total still decides whether ratings must cite
-- evidence (assessment_write_v2), but it is not what staff see in the "Dữ kiện" tab: the
-- tab lists the facts of the current CV as the current parser read it.
--
-- v2 returns both: `reviewable` as v1, and `current`, the reviewable facts of the
-- application's current CV (the newest upload staff can open, as for AI and the board)
-- under the given parser definition; 0 while that CV has no ready extraction under it.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.assessment_evidence_state_v2(target uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; f cv.file_intent; shown integer:=0;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF target IS NULL OR definition IS NULL THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 f:=cv.integrity_file_v1(t,a,definition);
 IF f.id IS NOT NULL THEN
  SELECT count(*)::integer INTO shown FROM cv.staff_pdf_extraction e
  CROSS JOIN LATERAL jsonb_array_elements(e.result->'assertions') x
  WHERE (e.tenant_id,e.scope_id,e.instance_id,e.content_digest,e.definition_digest)=
   (t,a.scope_id,f.storage_instance_id,f.content_digest,definition)
  AND x->>'kind' NOT IN ('contact','private');
 END IF;
 RETURN jsonb_build_object('reviewable',cv.assessment_reviewable_v1(t,a.scope_id),'current',shown);
END $$;

REVOKE ALL ON FUNCTION cv.assessment_evidence_state_v2(uuid,cv.digest)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.assessment_evidence_state_v2(uuid,cv.digest) TO cv_runtime;
-- The API reads only v2 from now on.
REVOKE EXECUTE ON FUNCTION cv.assessment_evidence_state_v1(uuid) FROM cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
