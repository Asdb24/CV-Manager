-- Rubric health aggregate counts per criterion (Sub-Plan C, raw counts only).
--
-- Read-only SECURITY DEFINER function following the exact visibility rules of
-- report_base_v2 (0056): staff_require_v2('candidate.read'), removed_at IS NULL on
-- application, position and company, cv.application_visible_v1(a), and only the newest
-- staff-confirmed assessment revision per application (LATERAL ... ORDER BY revision DESC
-- LIMIT 1). Erased scopes cascade-delete their applications, so no custom erasure filter
-- is added. Output contains strictly integer counts and rubric/position/company metadata:
-- zero candidate names, zero CV text, and zero AI accuracy or directional bias metrics.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.rubric_health_v1(target_rubric uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; rd cv.rubric_definition; pos cv.position; comp cv.company;
 instant timestamptz; result jsonb;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');
 t:=(actor->>'tenant_id')::uuid;
 IF target_rubric IS NULL THEN
  RAISE EXCEPTION 'REPORT_INPUT_INVALID' USING ERRCODE='P1801';
 END IF;
 SELECT * INTO rd FROM cv.rubric_definition
 WHERE (tenant_id,id)=(t,target_rubric);
 IF NOT FOUND THEN
  RAISE EXCEPTION 'REPORT_FILTER_NOT_FOUND' USING ERRCODE='P1802';
 END IF;
 SELECT * INTO pos FROM cv.position
 WHERE (tenant_id,id)=(t,rd.position_id) AND removed_at IS NULL;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'REPORT_FILTER_NOT_FOUND' USING ERRCODE='P1802';
 END IF;
 SELECT * INTO comp FROM cv.company
 WHERE (tenant_id,id)=(t,pos.company_id) AND removed_at IS NULL;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'REPORT_FILTER_NOT_FOUND' USING ERRCODE='P1802';
 END IF;
 instant:=clock_timestamp();
 WITH visible_apps AS MATERIALIZED (
  SELECT a.id,a.scope_id,a.rubric_definition_id,
   x.id AS assessment_id,x.rubric_definition_id AS assessment_rubric_id,
   x.mandatory,x.ai_proposal_id
  FROM cv.application a
  JOIN cv.position p ON (p.tenant_id,p.id)=(a.tenant_id,a.position_id)
  JOIN cv.company c ON (c.tenant_id,c.id)=(p.tenant_id,p.company_id)
  LEFT JOIN LATERAL (SELECT y.id,y.rubric_definition_id,y.mandatory,y.ai_proposal_id
   FROM cv.assessment y
   WHERE (y.tenant_id,y.application_id)=(a.tenant_id,a.id)
   ORDER BY y.revision DESC LIMIT 1) x ON true
  WHERE a.tenant_id=t AND a.position_id=rd.position_id
   AND a.removed_at IS NULL AND p.removed_at IS NULL AND c.removed_at IS NULL
   AND cv.application_visible_v1(a)
 ),
 scoped AS MATERIALIZED (
  SELECT v.scope_id,v.assessment_id,v.mandatory,v.ai_proposal_id
  FROM visible_apps v
  WHERE v.assessment_id IS NOT NULL AND v.assessment_rubric_id=rd.id
 ),
 ratings AS (
  SELECT r.criterion_key,r.level,s.ai_proposal_id IS NOT NULL AS has_ai,
   CASE WHEN jsonb_typeof(ai.item->'level')='number' THEN (ai.item->>'level')::smallint END AS ai_level,
   s.mandatory->>r.criterion_key AS mandatory_state
  FROM scoped s
  JOIN cv.assessment_rating r
   ON (r.tenant_id,r.scope_id,r.assessment_id)=(t,s.scope_id,s.assessment_id)
  LEFT JOIN cv.ai_assessment_proposal pr
   ON (pr.tenant_id,pr.scope_id,pr.id)=(t,s.scope_id,s.ai_proposal_id)
  LEFT JOIN LATERAL (SELECT e AS item FROM jsonb_array_elements(coalesce(pr.criteria,'[]'::jsonb)) e
   WHERE pr.id IS NOT NULL AND e->>'criterion_key'=r.criterion_key LIMIT 1) ai ON true
 ),
 per_criterion AS (
  SELECT rt.criterion_key,
   count(*)::integer AS assessed_count,
   count(*) FILTER (WHERE rt.level=1)::integer AS level_1,
   count(*) FILTER (WHERE rt.level=2)::integer AS level_2,
   count(*) FILTER (WHERE rt.level=3)::integer AS level_3,
   count(*) FILTER (WHERE rt.level=4)::integer AS level_4,
   count(*) FILTER (WHERE rt.level=5)::integer AS level_5,
   count(*) FILTER (WHERE rt.level IS NULL)::integer AS unknown_count,
   count(*) FILTER (WHERE rt.mandatory_state='pass')::integer AS mandatory_pass_count,
   count(*) FILTER (WHERE rt.mandatory_state='fail')::integer AS mandatory_fail_count,
   count(*) FILTER (WHERE rt.mandatory_state='unknown')::integer AS mandatory_unknown_count,
   count(*) FILTER (WHERE rt.has_ai)::integer AS ai_compared_count,
   count(*) FILTER (WHERE rt.has_ai AND rt.level IS NOT DISTINCT FROM rt.ai_level)::integer AS ai_confirmed_count,
   count(*) FILTER (WHERE rt.has_ai AND rt.level IS DISTINCT FROM rt.ai_level)::integer AS ai_overridden_count,
   count(*) FILTER (WHERE rt.has_ai AND ((rt.level IS NULL)<>(rt.ai_level IS NULL)))::integer AS ai_overridden_unknown_count
  FROM ratings rt
  GROUP BY rt.criterion_key
 )
 SELECT jsonb_build_object(
  'as_of',instant,
  'company_id',comp.id,'company_name',comp.name,
  'position_id',pos.id,'position_title',pos.title,
  'rubric_definition_id',rd.id,'rubric_version',rd.version,
  'rubric_title',rd.definition->>'title','rubric_status',rd.status,
  'applications_count',(SELECT count(*)::integer FROM visible_apps WHERE rubric_definition_id=rd.id),
  'assessed_count',(SELECT count(*)::integer FROM scoped),
  'ai_assisted_count',(SELECT count(*)::integer FROM scoped WHERE ai_proposal_id IS NOT NULL),
  'criteria',coalesce((SELECT jsonb_agg(jsonb_build_object(
   'criterion_key',crit.value->>'key',
   'criterion_title',crit.value->>'title',
   'weight',crit.value->>'weight',
   'mandatory_kind',CASE WHEN jsonb_typeof(crit.value->'mandatory')='object'
    THEN crit.value->'mandatory'->>'kind' END,
   'assessed_count',coalesce(pc.assessed_count,0),
   'level_histogram',jsonb_build_object(
    '1',coalesce(pc.level_1,0),'2',coalesce(pc.level_2,0),'3',coalesce(pc.level_3,0),
    '4',coalesce(pc.level_4,0),'5',coalesce(pc.level_5,0)),
   'unknown_count',coalesce(pc.unknown_count,0),
   'mandatory_pass_count',coalesce(pc.mandatory_pass_count,0),
   'mandatory_fail_count',coalesce(pc.mandatory_fail_count,0),
   'mandatory_unknown_count',coalesce(pc.mandatory_unknown_count,0),
   'ai_compared_count',coalesce(pc.ai_compared_count,0),
   'ai_confirmed_count',coalesce(pc.ai_confirmed_count,0),
   'ai_overridden_count',coalesce(pc.ai_overridden_count,0),
   'ai_overridden_unknown_count',coalesce(pc.ai_overridden_unknown_count,0))
   ORDER BY crit.ord)
   FROM jsonb_array_elements(rd.definition->'criteria') WITH ORDINALITY crit(value,ord)
   LEFT JOIN per_criterion pc ON pc.criterion_key=crit.value->>'key'),'[]'::jsonb))
 INTO result;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION cv.rubric_health_v1(uuid) FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.rubric_health_v1(uuid) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
