-- Permanent deletion of any company together with its positions, JDs, sources, rubrics,
-- screening runs, applications and derived records; candidates, CV files and consent stay.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

CREATE TABLE cv.company_purge_context (
 backend_pid integer PRIMARY KEY,
 transaction_id xid8 NOT NULL,
 tenant_id uuid NOT NULL,
 company_id uuid NOT NULL
);
ALTER TABLE cv.company_purge_context ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.company_purge_context FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.company_purge_context TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.company_purge_context FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT,UPDATE,DELETE ON cv.company_purge_context TO cv_guard;

GRANT DELETE ON
 cv.position_change,
 cv.job_source_version,
 cv.recommendation_policy_version,
 cv.rubric_definition,
 cv.rubric_source_reference,
 cv.rubric_engine_activation,
 cv.rubric_change,
 cv.screening_run
 TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE OR REPLACE FUNCTION cv.immutable_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF current_user='cv_guard' AND EXISTS(SELECT 1 FROM cv.erasure_context c
   WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
   AND c.tenant_id=(to_jsonb(OLD)->>'tenant_id')::uuid
   AND c.scope_id=(to_jsonb(OLD)->>'scope_id')::uuid) THEN
   RETURN OLD;
  END IF;
  IF current_user='cv_guard' AND EXISTS(SELECT 1 FROM cv.company_purge_context c
   JOIN cv.position p ON (p.tenant_id,p.company_id)=(c.tenant_id,c.company_id)
   WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
   AND c.tenant_id=(to_jsonb(OLD)->>'tenant_id')::uuid
   AND p.id=coalesce((to_jsonb(OLD)->>'position_id')::uuid,
    (SELECT a.position_id FROM cv.application a
     WHERE a.tenant_id=c.tenant_id
     AND a.id=(to_jsonb(OLD)->>'application_id')::uuid))) THEN
   RETURN OLD;
  END IF;
 END IF;
 RAISE EXCEPTION 'IMMUTABLE_HISTORY' USING ERRCODE='23514';
END $$;

CREATE FUNCTION cv.company_purge_unsupported_positions_v1(tenant uuid,spots uuid[])
RETURNS TABLE(position_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT rv.position_id FROM cv.rubric_version rv
  WHERE rv.tenant_id=tenant AND rv.position_id=ANY(spots)
 UNION
 SELECT ps.position_id FROM cv.publication_snapshot ps
  WHERE ps.tenant_id=tenant AND ps.position_id=ANY(spots)
 UNION
 SELECT m.position_id FROM cv.advisory_manifest m
  WHERE m.tenant_id=tenant AND m.position_id=ANY(spots);
$$;

CREATE FUNCTION cv.company_delete_v2(
 target uuid,expected integer,max_positions integer,max_applications integer,key uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; old cv.company; fingerprint cv.digest; prior uuid;
 spots uuid[]; app_count integer;
BEGIN
 a:=cv.staff_require_v2('staff.manage'); t:=(a->>'tenant_id')::uuid;
 IF target IS NULL OR expected IS NULL OR expected<1
  OR max_positions IS NULL OR max_positions<0
  OR max_applications IS NULL OR max_applications<0
  OR key IS NULL THEN
  RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701';
 END IF;
 fingerprint:=cv.canonical_digest_v1(
  jsonb_build_array(target,expected,max_positions,max_applications));
 prior:=cv.phase12_command_begin_v1('company.delete',key,fingerprint);
 IF prior IS NOT NULL THEN RETURN jsonb_build_object('id',prior,'replayed',true); END IF;
 SELECT * INTO old FROM cv.company WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_NOT_FOUND' USING ERRCODE='P0708'; END IF;
 IF old.revision<>expected THEN RAISE EXCEPTION 'COMPANY_REVISION_CONFLICT' USING ERRCODE='P0703'; END IF;
 spots:=ARRAY(SELECT p.id FROM cv.position p
  WHERE (p.tenant_id,p.company_id)=(t,target) ORDER BY p.id);
 -- Fixed lock order: company -> privacy_scope -> ai_assessment_job -> application -> position.
 PERFORM 1 FROM cv.privacy_scope s
  WHERE s.tenant_id=t AND s.id IN (
   SELECT ap.scope_id FROM cv.application ap
   WHERE ap.tenant_id=t AND ap.position_id=ANY(spots)
  ) ORDER BY s.id FOR KEY SHARE;
 PERFORM 1 FROM cv.ai_assessment_job j
  WHERE j.tenant_id=t AND j.application_id IN (
   SELECT ap.id FROM cv.application ap
   WHERE ap.tenant_id=t AND ap.position_id=ANY(spots)
  ) ORDER BY j.id FOR UPDATE;
 PERFORM 1 FROM cv.application ap
  WHERE ap.tenant_id=t AND ap.position_id=ANY(spots) ORDER BY ap.id FOR UPDATE;
 PERFORM 1 FROM cv.position p
  WHERE p.tenant_id=t AND p.id=ANY(spots) ORDER BY p.id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM cv.company_purge_unsupported_positions_v1(t,spots)) THEN
  RAISE EXCEPTION 'COMPANY_PURGE_UNSUPPORTED' USING ERRCODE='P0712';
 END IF;
 SELECT count(*)::integer INTO app_count FROM cv.application ap
  WHERE ap.tenant_id=t AND ap.position_id=ANY(spots);
 IF cardinality(spots)>max_positions OR app_count>max_applications THEN
  RAISE EXCEPTION 'COMPANY_CONTENTS_CHANGED' USING ERRCODE='P0713';
 END IF;
 INSERT INTO cv.company_purge_context(backend_pid,transaction_id,tenant_id,company_id)
 VALUES(pg_backend_pid(),pg_current_xact_id(),t,target)
 ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id,
  tenant_id=excluded.tenant_id,company_id=excluded.company_id;
 UPDATE cv.position
  SET current_jd_id=NULL,current_rubric_definition_id=NULL,
   removed_at=coalesce(removed_at,clock_timestamp())
  WHERE tenant_id=t AND id=ANY(spots);
 DELETE FROM cv.stage_event se
  USING cv.application ap
  WHERE (se.tenant_id,se.scope_id,se.application_id)=(ap.tenant_id,ap.scope_id,ap.id)
   AND ap.tenant_id=t AND ap.position_id=ANY(spots);
 DELETE FROM cv.application WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.screening_run WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.rubric_engine_activation WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.rubric_source_reference WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.rubric_change WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.position_change WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.rubric_definition WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.recommendation_policy_version WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.job_source_version WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.jd_version WHERE tenant_id=t AND position_id=ANY(spots);
 DELETE FROM cv.position WHERE tenant_id=t AND id=ANY(spots);
 DELETE FROM cv.company WHERE (tenant_id,id)=(t,target);
 DELETE FROM cv.company_purge_context WHERE backend_pid=pg_backend_pid();
 PERFORM cv.command_finish_v2('company.delete',key,fingerprint,NULL,target);
 RETURN jsonb_build_object('id',target,'replayed',false);
END $$;

CREATE FUNCTION cv.company_delete_preview_v1(targets uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; result jsonb;
BEGIN
 a:=cv.staff_require_v2('staff.manage'); t:=(a->>'tenant_id')::uuid;
 IF targets IS NULL OR array_ndims(targets) IS DISTINCT FROM 1
  OR cardinality(targets)<1
  OR EXISTS(SELECT 1 FROM unnest(targets) x WHERE x IS NULL) THEN
  RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701';
 END IF;
 WITH picked AS MATERIALIZED (
  SELECT c.id,c.name,c.revision
  FROM cv.company c
  WHERE c.tenant_id=t AND c.id=ANY(targets)
 ),
 all_spot AS MATERIALIZED (
  SELECT p.id,p.company_id
  FROM cv.position p
  JOIN picked c ON c.id=p.company_id
  WHERE p.tenant_id=t
 ),
 all_app AS MATERIALIZED (
  SELECT x.id,x.scope_id,x.candidate_id,x.position_id,s.company_id
  FROM cv.application x
  JOIN all_spot s ON s.id=x.position_id
  WHERE x.tenant_id=t
 ),
 unsupported_company AS MATERIALIZED (
  SELECT DISTINCT s.company_id
  FROM all_spot s
  JOIN cv.company_purge_unsupported_positions_v1(
   t,ARRAY(SELECT id FROM all_spot)
  ) u ON u.position_id=s.id
 ),
 spot AS MATERIALIZED (
  SELECT s.id,s.company_id
  FROM all_spot s
  WHERE NOT EXISTS(SELECT 1 FROM unsupported_company u WHERE u.company_id=s.company_id)
 ),
 app AS MATERIALIZED (
  SELECT x.id,x.scope_id,x.candidate_id,x.position_id,x.company_id
  FROM all_app x
  WHERE NOT EXISTS(SELECT 1 FROM unsupported_company u WHERE u.company_id=x.company_id)
 ),
 company_counts AS (
  SELECT c.id,c.name,c.revision,
   coalesce(s.total,0) AS positions,coalesce(x.total,0) AS applications,
   EXISTS(SELECT 1 FROM unsupported_company u WHERE u.company_id=c.id) AS unsupported
  FROM picked c
  LEFT JOIN (SELECT company_id,count(*)::integer AS total FROM all_spot GROUP BY company_id) s
   ON s.company_id=c.id
  LEFT JOIN (SELECT company_id,count(*)::integer AS total FROM all_app GROUP BY company_id) x
   ON x.company_id=c.id
 ),
 leaving_ids AS (
  SELECT x.candidate_id
  FROM cv.application x
  LEFT JOIN spot s ON s.id=x.position_id
  WHERE x.tenant_id=t
   AND x.candidate_id IN (SELECT DISTINCT candidate_id FROM app)
  GROUP BY x.candidate_id
  HAVING count(*)=count(s.id)
 )
 SELECT jsonb_build_object(
  'companies',coalesce((
   SELECT jsonb_agg(
    jsonb_build_object(
     'id',cc.id,'name',cc.name,'revision',cc.revision,
     'positions',cc.positions,'applications',cc.applications,
     'unsupported',cc.unsupported
    ) ORDER BY cc.name,cc.id
   )
   FROM company_counts cc
  ),'[]'::jsonb),
  'totals',jsonb_build_object(
   'positions',(SELECT count(*)::integer FROM spot),
   'applications',(SELECT count(*)::integer FROM app),
   'screening_runs',(SELECT count(*)::integer FROM cv.screening_run r
    WHERE r.tenant_id=t AND r.position_id IN (SELECT id FROM spot)),
   'assessments',(SELECT count(*)::integer FROM app x
    WHERE EXISTS(SELECT 1 FROM cv.assessment asmt
     WHERE (asmt.tenant_id,asmt.application_id)=(t,x.id))),
   'ai_proposals',(SELECT count(*)::integer FROM cv.ai_assessment_proposal pr
    JOIN app x ON (pr.tenant_id,pr.scope_id,pr.application_id)=(t,x.scope_id,x.id)),
   'messages',(SELECT count(*)::integer FROM cv.support_message m
    JOIN app x ON (m.tenant_id,m.scope_id,m.application_id)=(t,x.scope_id,x.id)),
   'people',(SELECT count(DISTINCT candidate_id)::integer FROM app)
  ),
  'leaving',coalesce((
   SELECT jsonb_agg(
    jsonb_build_object('id',l.candidate_id,'revision',coalesce(pr.revision,1))
    ORDER BY l.candidate_id
   )
   FROM leaving_ids l
   LEFT JOIN cv.candidate_profile_v2 pr
    ON (pr.tenant_id,pr.candidate_id)=(t,l.candidate_id)
  ),'[]'::jsonb)
 ) INTO result;
 RETURN result;
END $$;

-- Whether a candidate has no applications outside `companies`. Called right before
-- candidate_erase_v2, in its transaction and with its locks: a new application locks the profile
-- first, so it commits before the check or waits for the erasure. Works both before and after
-- `companies` (and their applications) have been deleted.
CREATE FUNCTION cv.candidate_only_in_companies_v1(target uuid,companies uuid[]) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; all_inside boolean;
BEGIN
 a:=cv.staff_require_v2('staff.manage'); t:=(a->>'tenant_id')::uuid;
 IF companies IS NULL OR array_ndims(companies) IS DISTINCT FROM 1
  OR EXISTS(SELECT 1 FROM unnest(companies) x WHERE x IS NULL) THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 PERFORM 1 FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
 SELECT bool_and(p.company_id=ANY(companies)) INTO all_inside
  FROM cv.application x
  JOIN cv.position p ON (p.tenant_id,p.id)=(x.tenant_id,x.position_id)
  WHERE (x.tenant_id,x.candidate_id)=(t,target);
 IF all_inside IS FALSE THEN
  RAISE EXCEPTION 'CANDIDATE_APPLIED_ELSEWHERE' USING ERRCODE='P1963';
 END IF;
 IF all_inside IS NULL AND NOT EXISTS(
  SELECT 1 FROM cv.audit_event e
  WHERE e.tenant_id=t AND e.action='company.delete' AND e.record_id=ANY(companies)
 ) THEN
  RAISE EXCEPTION 'CANDIDATE_APPLIED_ELSEWHERE' USING ERRCODE='P1963';
 END IF;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION
 cv.candidate_only_in_companies_v1(uuid,uuid[]),
 cv.company_delete_v2(uuid,integer,integer,integer,uuid),
 cv.company_delete_preview_v1(uuid[]),
 cv.company_purge_unsupported_positions_v1(uuid,uuid[])
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION
 cv.candidate_only_in_companies_v1(uuid,uuid[]),
 cv.company_delete_v2(uuid,integer,integer,integer,uuid),
 cv.company_delete_preview_v1(uuid[])
 TO cv_runtime;
DROP FUNCTION cv.company_delete_v1(uuid,integer,uuid);
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
