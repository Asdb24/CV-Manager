-- Empty developer lifecycle only; env.py forbids downgrading a populated database.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

DROP FUNCTION cv.candidate_consent_renew_v1(uuid,integer,uuid,boolean,timestamptz,text,text,jsonb),
 cv.candidate_erase_v2(uuid,integer),
 cv.screening_consent_v1(uuid);
GRANT EXECUTE ON FUNCTION cv.candidate_erase_v1(uuid) TO cv_runtime;

CREATE OR REPLACE FUNCTION cv.candidate_record_v2(c cv.candidate_profile_v2) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE s cv.privacy_scope; contact cv.contact_revision; assertion cv.candidate_assertion;
 live boolean; restore_ok boolean; erase_ok boolean; actor_role text; BEGIN
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(c.tenant_id,c.current_scope_id);
 live:=s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp();
 IF live THEN
  SELECT * INTO assertion FROM cv.candidate_assertion WHERE (tenant_id,scope_id)=(c.tenant_id,c.current_scope_id);
  SELECT * INTO contact FROM cv.contact_revision WHERE
   (tenant_id,scope_id,id)=(c.tenant_id,c.current_scope_id,assertion.contact_id);
 END IF;
 SELECT definition->'candidate_restore_allowed'='true'::jsonb INTO restore_ok
 FROM cv.policy_version WHERE (tenant_id,id)=(c.tenant_id,s.retention_policy_id);
 SELECT definition->'candidate_erasure_allowed'='true'::jsonb INTO erase_ok
 FROM cv.policy_version WHERE (tenant_id,id)=(c.tenant_id,s.erasure_policy_id);
 SELECT role INTO actor_role FROM cv.current_authority() WHERE tenant_id=c.tenant_id;
 RETURN jsonb_build_object('id',c.candidate_id,'scope_id',c.current_scope_id,
 'revision',c.revision,'privacy_epoch',s.privacy_epoch,'display_name',contact.display_name,
 'email',contact.email,'phone',contact.phone,'source_kind',assertion.source_kind,
 'source_description',assertion.source_description,'policy_pins',cv.candidate_policy_pins_v2(s),
 'consent_expires_at',s.consent_expires_at,'consent_status',CASE WHEN s.revoked_at IS NOT NULL
 THEN 'withdrawn' WHEN NOT live THEN 'expired' ELSE 'active' END,'archived_at',c.archived_at,
 'eligibility',jsonb_build_object('can_edit',live AND c.archived_at IS NULL,
 'can_archive',live AND c.archived_at IS NULL,'can_restore',live AND c.archived_at IS NOT NULL AND coalesce(restore_ok,false),
 'can_withdraw',live,'can_request_erasure',actor_role='admin' AND coalesce(erase_ok,false),
 'actual_erasure','later_owner_required'),'score',NULL);
END $$;

CREATE OR REPLACE FUNCTION cv.candidate_write_base_v2(op text,target uuid,expected integer,key uuid,body jsonb,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; c cv.candidate_profile_v2; old_scope cv.privacy_scope;
 s cv.privacy_scope; prior uuid; digest cv.digest; person uuid; scope uuid;
 contact uuid; v cv.policy_version; name text; value text; maximum integer; retention integer;
 expiry timestamptz; reason text; before_record jsonb; changed_record jsonb; pin uuid; kind text;
BEGIN
 a:=cv.staff_require_v2('candidate.write');
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';END IF; t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 IF op IS NULL OR op NOT IN ('create','edit','archive','restore','withdraw') OR key IS NULL
 OR (op='create' AND (target IS NOT NULL OR expected IS NOT NULL))
 OR (op<>'create' AND (target IS NULL OR expected IS NULL OR expected<1))
 OR jsonb_typeof(body) IS DISTINCT FROM 'object' OR jsonb_typeof(bounds) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 IF op IN ('create','edit') THEN
  IF NOT body ?& ARRAY['display_name','email','phone','source_kind','source_description','source_policy_id',
  'consent_policy_id','retention_policy_id','erasure_policy_id','resource_policy_id','consent_expires_at','consent_confirmed','synthetic']
  OR (body-ARRAY['display_name','email','phone','source_kind','source_description','source_policy_id','consent_policy_id',
   'retention_policy_id','erasure_policy_id','resource_policy_id','consent_expires_at','consent_confirmed','synthetic','correction_reason'])<>'{}'
  OR body->'synthetic' IS DISTINCT FROM 'true'::jsonb OR body->'consent_confirmed' IS DISTINCT FROM 'true'::jsonb
  OR jsonb_typeof(body->'source_kind') IS DISTINCT FROM 'string'
  OR body->>'source_kind' NOT IN ('staff_entry','candidate_provided','referral')
  OR (body->>'email' IS NULL AND body->>'phone' IS NULL)
  OR (op='edit' AND jsonb_typeof(body->'correction_reason') IS DISTINCT FROM 'string')
  OR (op='create' AND body ? 'correction_reason') THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 ELSE
  IF body-ARRAY['reason']<>'{}' OR jsonb_typeof(body->'reason') IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 END IF;
 FOR name,value,maximum IN SELECT * FROM (VALUES
 ('display_name',body->>'display_name',(bounds->>'name_characters')::integer),
 ('email',body->>'email',(bounds->>'email_characters')::integer),
 ('phone',body->>'phone',(bounds->>'phone_characters')::integer),
 ('source_description',body->>'source_description',(bounds->>'source_characters')::integer),
 ('correction_reason',body->>'correction_reason',(bounds->>'reason_characters')::integer),
 ('reason',body->>'reason',(bounds->>'reason_characters')::integer)) AS fields(k,v,cap) LOOP
  IF maximum IS NULL OR maximum<1 THEN RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
  IF body ? name AND jsonb_typeof(body->name) NOT IN ('string','null') THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
  IF value IS NOT NULL AND (cv.company_comparison_v1(value)='' OR char_length(value)>maximum
   OR value ~ '[[:cntrl:]]' OR NOT cv.rubric_text_v1(to_jsonb(value))) THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 END LOOP;
 IF op IN ('create','edit') AND (jsonb_typeof(body->'display_name') IS DISTINCT FROM 'string'
 OR jsonb_typeof(body->'source_description') IS DISTINCT FROM 'string') THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 digest:=cv.canonical_digest_v1(jsonb_build_object('definition','candidate-role-v2','op',op,'target',target,'expected',expected,'body',body));
 BEGIN
  prior:=cv.command_begin_v2('candidate.'||op,key,digest);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN RAISE EXCEPTION 'CANDIDATE_IDEMPOTENCY_CONFLICT' USING ERRCODE='P1105';END IF;
  RAISE;
 END;
 IF prior IS NOT NULL THEN
  c:=cv.candidate_profile_guard_v2(t,prior,false);
  RETURN jsonb_build_object('candidate',cv.candidate_read_record_v2(c),'replayed',true);
 END IF;
 IF op<>'create' THEN
  SELECT * INTO c FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
  SELECT * INTO old_scope FROM cv.privacy_scope WHERE (tenant_id,id)=(t,c.current_scope_id) FOR UPDATE;
  IF c.revision<>expected THEN RAISE EXCEPTION 'CANDIDATE_REVISION_CONFLICT' USING ERRCODE='P1103'; END IF;
  IF NOT cv.authority_policies_live(t,to_jsonb(old_scope),clock_timestamp()) OR old_scope.revoked_at IS NOT NULL
  OR old_scope.consent_expires_at<=clock_timestamp() THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
  IF (op IN ('edit','archive') AND c.archived_at IS NOT NULL)
  OR (op='restore' AND c.archived_at IS NULL) THEN
   RAISE EXCEPTION 'CANDIDATE_LIFECYCLE_CONFLICT' USING ERRCODE='P1109'; END IF;
  before_record:=cv.candidate_record_v2(c); person:=target;
  PERFORM cv.candidate_obligation(t,old_scope.id,true,op IN ('edit','withdraw'));
 ELSE person:=gen_random_uuid(); END IF;
 IF op IN ('create','edit') THEN
  IF jsonb_typeof(body->'consent_expires_at') IS DISTINCT FROM 'string'
  OR body->>'consent_expires_at' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
  BEGIN expiry:=(body->>'consent_expires_at')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
   RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END;
  IF NOT isfinite(expiry) OR expiry<=clock_timestamp() THEN
   RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
  FOR name,kind IN SELECT * FROM (VALUES('source_policy_id','source'),('consent_policy_id','consent'),
   ('retention_policy_id','retention'),('erasure_policy_id','erasure'),('resource_policy_id','resource')) pins(k,v) LOOP
   IF jsonb_typeof(body->name) IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
   BEGIN pin:=(body->>name)::uuid;
   EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END;
   SELECT * INTO v FROM cv.policy_version WHERE (tenant_id,id)=(t,pin) FOR SHARE;
   IF NOT FOUND OR v.kind<>kind OR NOT v.synthetic_only OR NOT cv.policy_live(t,pin,kind)
   OR NOT cv.candidate_policy_definition_v2(kind,v.definition)
   OR expiry>v.expires_at THEN RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   IF kind='source' AND NOT coalesce(v.definition->'candidate_source_kinds' @> jsonb_build_array(body->>'source_kind'),false) THEN
    RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   IF kind='consent' AND v.definition->'candidate_consent_required' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   IF kind='retention' THEN
    IF jsonb_typeof(v.definition->'retention_seconds') IS DISTINCT FROM 'number'
    OR v.definition->>'retention_seconds' !~ '^[1-9][0-9]{0,8}$'
    OR jsonb_typeof(v.definition->'candidate_restore_allowed') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(v.definition->'candidate_data_classes') IS DISTINCT FROM 'array'
    OR NOT v.definition->'candidate_data_classes' @> '["contact","source_assertion","consent","history"]'::jsonb THEN
     RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
    retention:=(v.definition->>'retention_seconds')::integer;
    IF expiry>clock_timestamp()+make_interval(secs=>retention) THEN
     RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   END IF;
   IF kind='erasure' AND jsonb_typeof(v.definition->'candidate_erasure_allowed') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
   IF kind='resource' THEN
    IF v.definition->>'contact_max_characters' !~ '^[1-9][0-9]{0,8}$'
    OR jsonb_typeof(v.definition->'contact_max_characters') IS DISTINCT FROM 'number' THEN
     RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110'; END IF;
    maximum:=(v.definition->>'contact_max_characters')::integer;
    IF greatest(char_length(body->>'display_name'),char_length(body->>'email'),char_length(body->>'phone'))>maximum THEN
     RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
   END IF;
  END LOOP;
  scope:=gen_random_uuid(); contact:=gen_random_uuid();
  IF op='create' THEN INSERT INTO cv.candidate VALUES(t,person,1,NULL); END IF;
  INSERT INTO cv.privacy_scope(tenant_id,id,candidate_id,purpose_id,privacy_epoch,source_policy_id,consent_policy_id,
  retention_policy_id,erasure_policy_id,resource_policy_id,consent_at,consent_expires_at,revoked_at,synthetic)
  VALUES(t,scope,person,NULL,gen_random_uuid(),(body->>'source_policy_id')::uuid,(body->>'consent_policy_id')::uuid,
  (body->>'retention_policy_id')::uuid,(body->>'erasure_policy_id')::uuid,(body->>'resource_policy_id')::uuid,
  clock_timestamp(),expiry,NULL,true) RETURNING * INTO s;
  INSERT INTO cv.contact_revision VALUES(t,scope,contact,1,normalize(btrim(body->>'display_name'),NFC),
   CASE WHEN body->>'email' IS NULL THEN NULL ELSE normalize(btrim(body->>'email'),NFC) END,
   CASE WHEN body->>'phone' IS NULL THEN NULL ELSE normalize(btrim(body->>'phone'),NFC) END,u);
  INSERT INTO cv.candidate_assertion VALUES(t,scope,contact,body->>'source_kind',normalize(btrim(body->>'source_description'),NFC),u,clock_timestamp());
  INSERT INTO cv.candidate_normalization VALUES(t,scope,contact,cv.company_comparison_v1(body->>'display_name'),
   cv.company_comparison_v1(body->>'email'),
   CASE WHEN body->>'phone' IS NULL THEN NULL ELSE regexp_replace(normalize(body->>'phone',NFKC),'[[:space:]().-]','','g') END,
   'candidate-contact-v1');
  IF op='create' THEN
   INSERT INTO cv.candidate_profile_v2 VALUES(t,person,scope,1,NULL) RETURNING * INTO c;
   reason:='staff_entry';
  ELSE
   UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE (tenant_id,id)=(t,c.current_scope_id);
   UPDATE cv.candidate_profile_v2 SET current_scope_id=scope,revision=revision+1 WHERE
    (tenant_id,candidate_id)=(t,person) RETURNING * INTO c;
   reason:=body->>'correction_reason';
  END IF;
  PERFORM cv.candidate_obligation(t,scope,true,false);
 ELSE
  scope:=c.current_scope_id; reason:=body->>'reason';
  IF op='restore' AND NOT EXISTS(SELECT 1 FROM cv.policy_version WHERE (tenant_id,id)=(t,old_scope.retention_policy_id)
   AND definition->'candidate_restore_allowed'='true'::jsonb) THEN
   RAISE EXCEPTION 'CANDIDATE_LIFECYCLE_CONFLICT' USING ERRCODE='P1109'; END IF;
  IF op='withdraw' THEN
   UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE (tenant_id,id)=(t,scope);
  END IF;
  UPDATE cv.candidate_profile_v2 SET revision=revision+1,archived_at=CASE WHEN op='archive' THEN clock_timestamp()
   WHEN op='restore' THEN NULL ELSE archived_at END WHERE
   (tenant_id,candidate_id)=(t,person) RETURNING * INTO c;
 END IF;
 changed_record:=cv.candidate_record_v2(c);
 -- This immutable, scope-cascading event is the command's attributed audit;
 -- no unscoped personal receipt/hash survives privacy erasure.
 INSERT INTO cv.candidate_change_v2 VALUES(t,person,c.current_scope_id,c.revision,u,op,reason,
  (changed_record->>'privacy_epoch')::uuid,changed_record,clock_timestamp());
 PERFORM cv.command_finish_v2('candidate.'||op,key,digest,c.current_scope_id,person);
 RETURN jsonb_build_object('candidate',changed_record,'replayed',false);
END $$;

CREATE OR REPLACE FUNCTION cv.privacy_fence_replay_v1(k text,t uuid,subject uuid,instant timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor uuid; request uuid; keys jsonb:='[]'::jsonb; s cv.privacy_scope;
 author uuid; sender_key uuid;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND rolsuper) THEN
  RAISE EXCEPTION 'ERASURE_REPLAY_DENIED' USING ERRCODE='42501'; END IF;
 IF k IS NULL OR k NOT IN ('erasure','withdrawal','policy_revocation','message_deletion',
  'announcement_deletion')
  OR t IS NULL OR subject IS NULL OR instant IS NULL OR NOT isfinite(instant) THEN
  RAISE EXCEPTION 'ERASURE_REPLAY_INVALID' USING ERRCODE='22023'; END IF;
 -- The fence row first, even when the subject is absent here: this database must keep the
 -- record after the journal file is lost.
 INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at) VALUES(k,t,subject,instant)
  ON CONFLICT DO NOTHING;
 IF k='message_deletion' THEN
  DELETE FROM cv.support_message x WHERE (x.tenant_id,x.id)=(t,subject)
  RETURNING x.author_id,x.client_key INTO author,sender_key;
  IF FOUND THEN
   INSERT INTO cv.support_deleted_key(tenant_id,author_id,kind,client_key,deleted_at)
   VALUES(t,author,'message',sender_key,instant) ON CONFLICT DO NOTHING;
  END IF;
  RETURN keys;
 END IF;
 IF k='announcement_deletion' THEN
  DELETE FROM cv.center_announcement x WHERE (x.tenant_id,x.id)=(t,subject)
  RETURNING x.author_id,x.client_key INTO author,sender_key;
  IF FOUND THEN
   INSERT INTO cv.support_deleted_key(tenant_id,author_id,kind,client_key,deleted_at)
   VALUES(t,author,'announcement',sender_key,instant) ON CONFLICT DO NOTHING;
  END IF;
  RETURN keys;
 END IF;
 IF k='policy_revocation' THEN
  IF EXISTS(SELECT 1 FROM cv.policy_version WHERE (tenant_id,id)=(t,subject))
  AND NOT EXISTS(SELECT 1 FROM cv.policy_revocation WHERE (tenant_id,policy_id)=(t,subject)) THEN
   SELECT user_id INTO actor FROM cv.membership WHERE tenant_id=t AND role='admin'
    ORDER BY active DESC,user_id LIMIT 1;
   IF actor IS NULL THEN RAISE EXCEPTION 'ERASURE_REPLAY_NO_ADMIN' USING ERRCODE='P1963'; END IF;
   INSERT INTO cv.policy_revocation VALUES(t,subject,instant,actor,'restore-replay');
  END IF;
  RETURN keys;
 END IF;
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(t,subject) FOR UPDATE;
 IF NOT FOUND THEN RETURN keys; END IF;
 IF k='withdrawal' THEN
  -- Setting revoked_at alone is accepted whatever the pinned policies (0040's
  -- scope_policy_check), and a set revoked_at never changes again.
  IF s.revoked_at IS NULL THEN
   UPDATE cv.privacy_scope SET revoked_at=instant WHERE (tenant_id,id)=(t,subject);
  END IF;
  RETURN keys;
 END IF;
 SELECT user_id INTO actor FROM cv.membership WHERE tenant_id=t AND role='admin'
  ORDER BY active DESC,user_id LIMIT 1;
 IF actor IS NULL THEN RAISE EXCEPTION 'ERASURE_REPLAY_NO_ADMIN' USING ERRCODE='P1963'; END IF;
 -- As candidate_erase_v1 (0058) for one scope, with the original time.
 request:=gen_random_uuid();
 INSERT INTO cv.erasure_request(tenant_id,id,scope_id,actor_id,status,requested_at,replayed_at)
 VALUES(t,request,subject,actor,'requested',instant,clock_timestamp());
 INSERT INTO cv.erasure_file SELECT t,request,object_key,NULL FROM cv.file_intent
  WHERE (tenant_id,scope_id)=(t,subject);
 SELECT coalesce(jsonb_agg(replace(f.object_key::text,'-','') ORDER BY f.object_key),'[]'::jsonb)
  INTO keys FROM cv.erasure_file f WHERE (f.tenant_id,f.request_id)=(t,request);
 INSERT INTO cv.erasure_context VALUES(pg_backend_pid(),pg_current_xact_id(),t,subject)
 ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id,
  tenant_id=excluded.tenant_id,scope_id=excluded.scope_id;
 DELETE FROM cv.privacy_scope WHERE (tenant_id,id)=(t,subject);
 UPDATE cv.erasure_request SET status=CASE WHEN jsonb_array_length(keys)>0
  THEN 'files_pending' ELSE 'database_purged' END WHERE (tenant_id,id)=(t,request);
 DELETE FROM cv.erasure_context WHERE backend_pid=pg_backend_pid();
 RETURN keys;
END $$;

CREATE OR REPLACE FUNCTION cv.candidate_page_v2(after_id uuid,term text,archived boolean,cap integer,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;listed uuid;c cv.candidate_profile_v2;items jsonb:='[]';next_id uuid;count_rows integer:=0;
 literal text;phone_term text;phone_literal text;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';END IF;
 PERFORM cv.candidate_read_cap_v2(t,cap,'candidate_max_page_size');
 IF term IS NOT NULL AND term<>'' THEN PERFORM cv.candidate_read_cap_v2(t,char_length(term),'candidate_search_characters');END IF;
 IF archived IS NULL OR (term IS NOT NULL AND term ~ '[[:cntrl:]]') THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';END IF;
 literal:=replace(replace(replace(cv.company_comparison_v1(term),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 phone_term:=regexp_replace(normalize(term,NFKC),'[[:space:]().-]','','g');
 phone_literal:=replace(replace(replace(phone_term,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 FOR listed IN SELECT x.candidate_id FROM cv.candidate_profile_v2 x JOIN cv.privacy_scope s
 ON (s.tenant_id,s.id)=(x.tenant_id,x.current_scope_id)
 LEFT JOIN cv.candidate_normalization n ON (n.tenant_id,n.scope_id)=(x.tenant_id,x.current_scope_id)
 WHERE x.tenant_id=t AND (after_id IS NULL OR x.candidate_id>after_id) AND (archived OR x.archived_at IS NULL)
 AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 AND (term IS NULL OR term='' OR (s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp()
 AND (n.name_key LIKE '%'||literal||'%' OR n.email_key LIKE '%'||literal||'%'
 OR (phone_term<>'' AND n.phone_key LIKE '%'||phone_literal||'%'))))
 ORDER BY x.candidate_id LIMIT cap+1 LOOP
  count_rows:=count_rows+1;IF count_rows>cap THEN EXIT;END IF;next_id:=listed;
  c:=cv.candidate_profile_current_v1(t,listed);
  -- Erased, or archived, since the page was selected: the cursor still moves past it.
  CONTINUE WHEN c.candidate_id IS NULL OR (c.archived_at IS NOT NULL AND NOT archived);
  items:=items||jsonb_build_array(cv.candidate_read_record_v2(c));
 END LOOP;
 RETURN jsonb_build_object('items',items,'next_after',CASE WHEN count_rows>cap THEN next_id ELSE NULL END,'limit',cap,'constraints',bounds);
END $$;

CREATE OR REPLACE FUNCTION cv.report_summary_v2(filter_company uuid,filter_position uuid) RETURNS jsonb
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

CREATE OR REPLACE FUNCTION cv.erasure_due_v1(cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; instant timestamptz:=clock_timestamp();
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 -- Due: consent withdrawn or expired, or a pinned policy no longer live. `openable` tells
 -- whether staff can still open the record (candidate_profile_guard_v2: authority_policies_live).
 RETURN jsonb_build_object(
  'items',coalesce((SELECT jsonb_agg(d.item ORDER BY d.n) FROM (
   SELECT row_number() OVER (ORDER BY d0.ended NULLS LAST,d0.candidate_id) n,
    jsonb_build_object('candidate_id',d0.candidate_id,'consent_status',d0.state,
     'consent_ended_at',d0.ended,
     'applications',(SELECT count(*) FROM cv.application x
      WHERE (x.tenant_id,x.candidate_id)=(t,d0.candidate_id)),
     'positions',coalesce((SELECT jsonb_agg(q.title ORDER BY q.title) FROM (
       SELECT DISTINCT y.title FROM cv.application x JOIN cv.position y
       ON (y.tenant_id,y.id)=(x.tenant_id,x.position_id)
       WHERE (x.tenant_id,x.candidate_id)=(t,d0.candidate_id)) q),'[]'::jsonb),
     'erasure_allowed',coalesce((SELECT v.definition->'candidate_erasure_allowed'='true'::jsonb
      FROM cv.policy_version v WHERE (v.tenant_id,v.id)=(t,d0.erasure_policy_id)),false),
     'openable',d0.openable) item
   FROM (SELECT p.candidate_id,s.erasure_policy_id,
     CASE WHEN s.revoked_at IS NOT NULL THEN 'withdrawn'
      WHEN s.consent_expires_at<=instant THEN 'expired'
      -- A policy that ended counts first: setting the clock right brings none back.
      WHEN EXISTS(SELECT 1 FROM cv.policy_version v WHERE v.tenant_id=t
       AND v.id IN (s.source_policy_id,s.consent_policy_id,s.retention_policy_id,
        s.erasure_policy_id,s.resource_policy_id)
       AND (v.expires_at<=instant OR EXISTS(SELECT 1 FROM cv.policy_revocation r
        WHERE (r.tenant_id,r.policy_id)=(t,v.id)))) THEN 'policy_ended'
      ELSE 'policy_not_started' END state,
     CASE WHEN s.revoked_at IS NOT NULL THEN s.revoked_at
      WHEN s.consent_expires_at<=instant THEN s.consent_expires_at END ended,
     cv.authority_policies_live(t,to_jsonb(s),instant) openable
    FROM cv.candidate_profile_v2 p JOIN cv.privacy_scope s
     ON (s.tenant_id,s.id)=(p.tenant_id,p.current_scope_id)
    WHERE p.tenant_id=t AND (s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
     OR NOT cv.authority_policies_live(t,to_jsonb(s),instant))
    ORDER BY 4 NULLS LAST,1 LIMIT cap) d0) d),'[]'::jsonb),
  'files_pending',(SELECT count(*) FROM cv.erasure_request r
   WHERE r.tenant_id=t AND r.status='files_pending'));
END $$;

RESET ROLE;

CREATE OR REPLACE FUNCTION cv.scope_policy_check() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,cv AS $$
DECLARE p uuid;k text;v cv.policy_version;BEGIN
 IF TG_OP='UPDATE' AND OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
 AND (to_jsonb(OLD)-'revoked_at')=(to_jsonb(NEW)-'revoked_at') THEN RETURN NEW;END IF;
 IF TG_OP='UPDATE' AND NEW.candidate_id IS DISTINCT FROM OLD.candidate_id
 AND (OLD.revoked_at IS NOT NULL OR OLD.consent_expires_at<=clock_timestamp()) THEN
  RAISE EXCEPTION 'INACTIVE_SCOPE_LINK_DENIED' USING ERRCODE='23514';END IF;
 FOR p,k IN SELECT * FROM (VALUES(NEW.source_policy_id,'source'),(NEW.consent_policy_id,'consent'),
  (NEW.retention_policy_id,'retention'),(NEW.erasure_policy_id,'erasure'),(NEW.resource_policy_id,'resource')) required(id,kind) LOOP
  SELECT * INTO v FROM cv.policy_version WHERE tenant_id=NEW.tenant_id AND id=p FOR SHARE;
  IF NOT FOUND OR v.kind<>k OR NOT cv.policy_live(NEW.tenant_id,p,k)
  OR (v.synthetic_only AND NOT NEW.synthetic) OR NEW.consent_expires_at>v.expires_at THEN
   RAISE EXCEPTION 'POLICY_SCOPE_INVALID' USING ERRCODE='23514';END IF;
 END LOOP;
 IF TG_OP='UPDATE' AND (to_jsonb(OLD)-ARRAY['revoked_at','candidate_id']) IS DISTINCT FROM
  (to_jsonb(NEW)-ARRAY['revoked_at','candidate_id']) THEN
  RAISE EXCEPTION 'PRIVACY_SCOPE_IMMUTABLE' USING ERRCODE='23514';END IF;
 IF TG_OP='UPDATE' AND OLD.candidate_id IS NOT NULL AND NEW.candidate_id IS DISTINCT FROM OLD.candidate_id THEN
  RAISE EXCEPTION 'PERSON_LINK_IMMUTABLE' USING ERRCODE='23514';END IF;
 IF TG_OP='UPDATE' AND OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
  RAISE EXCEPTION 'REVOCATION_IMMUTABLE' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;

DO $$
DECLARE ck_name text;
BEGIN
 SELECT conname INTO STRICT ck_name FROM pg_constraint
 WHERE conrelid='cv.candidate_change_v2'::regclass
  AND contype='c'
  AND pg_get_constraintdef(oid) LIKE '%withdraw%';
 EXECUTE format('ALTER TABLE cv.candidate_change_v2 DROP CONSTRAINT %I',ck_name);
 EXECUTE format(
  'ALTER TABLE cv.candidate_change_v2 ADD CONSTRAINT %I '
  'CHECK (action IN (''create'',''edit'',''archive'',''restore'',''withdraw''))',
  ck_name
 );
END $$;

DROP TABLE cv.consent_renewal;

REVOKE CREATE ON SCHEMA cv FROM cv_guard;
