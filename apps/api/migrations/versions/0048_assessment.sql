-- Staff assessments on the 1–5/Unknown rubric pinned by each application.
-- Rows are append-only: runtime roles have no table privilege, and the only
-- writer creates a new revision. Deleting a privacy scope deletes its rows.
CREATE TABLE cv.assessment (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, id uuid NOT NULL,
 application_id uuid NOT NULL, revision integer NOT NULL CHECK (revision > 0), previous_id uuid,
 position_id uuid NOT NULL, rubric_definition_id uuid NOT NULL,
 exact_total text CHECK (exact_total ~ '^[0-9]+(\.[0-9]+)?$' OR exact_total ~ '^[0-9]+/[0-9]+$'),
 total numeric(3,2) CHECK (total BETWEEN 1 AND 5),
 recommendation text NOT NULL CHECK (recommendation IN ('tot','xem_xet','loai','pending')),
 mandatory jsonb NOT NULL CHECK (jsonb_typeof(mandatory)='object'),
 reasons jsonb NOT NULL CHECK (jsonb_typeof(reasons)='array'),
 actor_id uuid NOT NULL, reason text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,scope_id,id),
 UNIQUE (tenant_id,application_id,revision),
 CHECK ((exact_total IS NULL) = (total IS NULL)),
 CHECK ((revision = 1) = (previous_id IS NULL)),
 CHECK (revision = 1 OR reason IS NOT NULL),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,scope_id,application_id)
  REFERENCES cv.application(tenant_id,scope_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,position_id,rubric_definition_id)
  REFERENCES cv.rubric_definition(tenant_id,position_id,id),
 FOREIGN KEY (tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE INDEX assessment_application_history ON cv.assessment(tenant_id,application_id,revision DESC);

CREATE TABLE cv.assessment_rating (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, assessment_id uuid NOT NULL,
 criterion_key text NOT NULL CHECK (criterion_key ~ '^[a-z][a-z0-9_]{0,63}$'),
 level smallint CHECK (level BETWEEN 1 AND 5),
 source text NOT NULL CHECK (source IN ('staff','ai_confirmed','ai_overridden')),
 evidence_confirmed boolean NOT NULL,
 -- A level needs evidence the rater confirmed in the CV; without it the rating is Unknown.
 CHECK (level IS NULL OR evidence_confirmed),
 PRIMARY KEY (tenant_id,scope_id,assessment_id,criterion_key),
 FOREIGN KEY (tenant_id,scope_id,assessment_id)
  REFERENCES cv.assessment(tenant_id,scope_id,id) ON DELETE CASCADE
);

ALTER TABLE cv.assessment ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.assessment FORCE ROW LEVEL SECURITY;
ALTER TABLE cv.assessment_rating ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.assessment_rating FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.assessment TO cv_guard USING (true) WITH CHECK (true);
CREATE POLICY guard ON cv.assessment_rating TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.assessment,cv.assessment_rating FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.assessment,cv.assessment_rating TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.assessment_record_v1(x cv.assessment) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object(
  'id',x.id,'application_id',x.application_id,'revision',x.revision,'previous_id',x.previous_id,
  'rubric_definition_id',x.rubric_definition_id,'exact_total',x.exact_total,
  'total',CASE WHEN x.total IS NULL THEN NULL ELSE to_char(x.total,'FM0.00') END,
  'recommendation',x.recommendation,'mandatory',x.mandatory,'reasons',x.reasons,
  'actor_id',x.actor_id,
  'actor_login_name',(SELECT s.login_name FROM cv.staff_user s
   WHERE (s.tenant_id,s.id)=(x.tenant_id,x.actor_id)),
  'reason',x.reason,'created_at',x.created_at,
  'ratings',coalesce((SELECT jsonb_agg(jsonb_build_object('criterion_key',r.criterion_key,
    'level',r.level,'source',r.source,'evidence_confirmed',r.evidence_confirmed)
   ORDER BY r.criterion_key)
   FROM cv.assessment_rating r
   WHERE (r.tenant_id,r.scope_id,r.assessment_id)=(x.tenant_id,x.scope_id,x.id)),'[]'::jsonb))
$$;

-- Writes one complete assessment revision. The API computes the result with
-- cv_foundation.scoring; this function re-derives the weighted total with exact
-- numeric bounds, every mandatory state and the recommendation under the pinned
-- policy, and refuses a mismatch, so a faulty caller cannot store a result that
-- does not follow from the stored ratings. Reasons are descriptive and not re-derived.
CREATE FUNCTION cv.assessment_write_v1(target uuid,expected integer,key uuid,body jsonb,reason_cap integer)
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
 OR (note IS NOT NULL AND (char_length(note)>reason_cap OR note ~ '[--]'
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
  rubric_definition_id,exact_total,total,recommendation,mandatory,reasons,actor_id,reason)
 VALUES(t,a.scope_id,gen_random_uuid(),target,expected+1,current_id,a.position_id,
  a.rubric_definition_id,exact,total,body->>'recommendation',body->'mandatory',body->'reasons',u,note)
 RETURNING * INTO x;
 INSERT INTO cv.assessment_rating(tenant_id,scope_id,assessment_id,criterion_key,level,source,
  evidence_confirmed)
 SELECT t,a.scope_id,x.id,value->>'criterion_key',
  CASE WHEN jsonb_typeof(value->'level')='number' THEN (value->>'level')::smallint END,
  value->>'source',(value->>'evidence_confirmed')::boolean
 FROM jsonb_array_elements(body->'ratings');
 PERFORM cv.command_finish_v2('evaluation.assessment',key,fingerprint,a.scope_id,x.id);
 RETURN jsonb_build_object('assessment',cv.assessment_record_v1(x),'replayed',false);
END $$;

CREATE FUNCTION cv.assessment_context_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application; rd cv.rubric_definition;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 -- No row lock: writes lock FOR UPDATE themselves, and a SHARE lock taken first in
 -- the same transaction would make two concurrent saves deadlock on the upgrade.
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 IF a.rubric_definition_id IS NOT NULL THEN
  SELECT * INTO rd FROM cv.rubric_definition
  WHERE (tenant_id,position_id,id)=(t,a.position_id,a.rubric_definition_id);
 END IF;
 RETURN jsonb_build_object('application_id',a.id,'revision',a.revision,
  'archived',a.removed_at IS NOT NULL,
  'rubric',CASE WHEN rd.id IS NULL THEN NULL ELSE jsonb_build_object('id',rd.id,
   'version',rd.version,'status',rd.status,'definition',rd.definition) END,
  'current_revision',coalesce((SELECT max(revision) FROM cv.assessment
   WHERE (tenant_id,application_id)=(t,target)),0));
END $$;

CREATE FUNCTION cv.assessment_list_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; a cv.application;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 -- No row lock: writes lock FOR UPDATE themselves, and a SHARE lock taken first in
 -- the same transaction would make two concurrent saves deadlock on the upgrade.
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(cv.assessment_record_v1(x) ORDER BY x.revision DESC)
  FROM cv.assessment x WHERE (x.tenant_id,x.application_id)=(t,target)),'[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION cv.assessment_record_v1(cv.assessment),
 cv.assessment_write_v1(uuid,integer,uuid,jsonb,integer),cv.assessment_list_v1(uuid),
 cv.assessment_context_v1(uuid) FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.assessment_write_v1(uuid,integer,uuid,jsonb,integer),
 cv.assessment_list_v1(uuid),cv.assessment_context_v1(uuid) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
