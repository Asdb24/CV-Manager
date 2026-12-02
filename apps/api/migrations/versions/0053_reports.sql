-- M3 reports (REP-001, CSV part of REP-002). Read-only staff functions over the
-- applications the caller may read now: the same candidate.read permission and
-- per-row visibility as the application list (removed application, position or
-- company, archived candidate, withdrawn or expired consent and erased privacy
-- scopes never count). Erasure deletes the rows, so an erased record is absent.
--
-- A score is only the newest staff-confirmed cv.assessment revision. AI proposals
-- never count; the report only says whether the newest revision was scored against
-- one and what the newest AI job is doing. A null total ("Chưa rõ") is never 0: it
-- sorts after every scored row, in its own group, in both directions.
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- The filter must name a company and/or position the caller can read now. A guessed
-- foreign or archived identifier is "not found", with no count.
CREATE FUNCTION cv.report_filter_v1(t uuid,filter_company uuid,filter_position uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE c cv.company; p cv.position;
BEGIN
 IF filter_position IS NOT NULL THEN
  SELECT * INTO p FROM cv.position WHERE (tenant_id,id)=(t,filter_position) AND removed_at IS NULL;
  IF NOT FOUND OR (filter_company IS NOT NULL AND p.company_id<>filter_company) THEN
   RAISE EXCEPTION 'REPORT_FILTER_NOT_FOUND' USING ERRCODE='P1802';
  END IF;
 END IF;
 IF coalesce(filter_company,p.company_id) IS NOT NULL THEN
  SELECT * INTO c FROM cv.company WHERE (tenant_id,id)=(t,coalesce(filter_company,p.company_id))
  AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'REPORT_FILTER_NOT_FOUND' USING ERRCODE='P1802'; END IF;
 END IF;
 RETURN jsonb_build_object('company_id',c.id,'company_name',c.name,
  'position_id',p.id,'position_title',p.title);
END $$;

-- Every readable application in the filter with its newest assessment and AI job.
CREATE FUNCTION cv.report_base_v1(t uuid,filter_company uuid,filter_position uuid)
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
  WHERE (k.tenant_id,k.application_id)=(a.tenant_id,a.id)
  ORDER BY k.created_at DESC,k.id DESC LIMIT 1) j ON true
 WHERE a.tenant_id=t AND a.removed_at IS NULL AND p.removed_at IS NULL AND c.removed_at IS NULL
 AND (filter_company IS NULL OR p.company_id=filter_company)
 AND (filter_position IS NULL OR a.position_id=filter_position)
 AND cv.application_visible_v1(a);
END $$;

CREATE FUNCTION cv.report_mandatory_v1(states jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,cv AS $$
 SELECT CASE WHEN states IS NULL THEN NULL
  WHEN EXISTS(SELECT 1 FROM jsonb_each_text(states) WHERE value='fail') THEN 'fail'
  WHEN EXISTS(SELECT 1 FROM jsonb_each_text(states) WHERE value='unknown') THEN 'unknown'
  WHEN EXISTS(SELECT 1 FROM jsonb_each_text(states) WHERE value='pass') THEN 'pass'
  ELSE 'not_required' END
$$;

CREATE FUNCTION cv.report_summary_v1(filter_company uuid,filter_position uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; filter jsonb; result jsonb; instant timestamptz;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 filter:=cv.report_filter_v1(t,filter_company,filter_position);
 instant:=clock_timestamp();
 WITH b AS (SELECT * FROM cv.report_base_v1(t,filter_company,filter_position))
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

-- One keyset page, ordered by the exact confirmed total (descending by default),
-- then by application id; rows without a total ("Chưa đủ dữ liệu") always come last.
-- The cursor is the last row's exact total (null inside the last group) and id.
CREATE FUNCTION cv.report_rows_v1(filter_company uuid,filter_position uuid,sort text,after_total text,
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
  FROM cv.report_base_v1(t,filter_company,filter_position) b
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

REVOKE ALL ON FUNCTION cv.report_filter_v1(uuid,uuid,uuid),cv.report_base_v1(uuid,uuid,uuid),
 cv.report_mandatory_v1(jsonb),cv.report_summary_v1(uuid,uuid),
 cv.report_rows_v1(uuid,uuid,text,text,uuid,integer)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.report_summary_v1(uuid,uuid),
 cv.report_rows_v1(uuid,uuid,text,text,uuid,integer) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
