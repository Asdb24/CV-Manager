-- Uniform phone key normalization across candidate writes, search and consent renewal,
-- per-row policy and consent re-checks in candidate_page_v2 after locking each scope, and
-- locking cv.candidate before cv.candidate_profile_v2 in candidate writes and renewals.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Canonical phone digits for matching and search, matching desktop contactKey.phone
-- (ASCII digits only, after NFKC so fullwidth digits fold too); NULL when no digit exists.
CREATE FUNCTION cv.contact_phone_key_v1(value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,cv AS $$
 SELECT nullif(regexp_replace(normalize(value,NFKC),'[^0-9]','','g'),'')
$$;

-- 0067's candidate_write_base_v2 using cv.contact_phone_key_v1 for phone_key,
-- locking cv.candidate FOR SHARE before cv.candidate_profile_v2 FOR UPDATE.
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
  PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(t,target) FOR SHARE;
  SELECT * INTO c FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
  SELECT * INTO old_scope FROM cv.privacy_scope WHERE (tenant_id,id)=(t,c.current_scope_id) FOR UPDATE;
  IF c.revision<>expected THEN RAISE EXCEPTION 'CANDIDATE_REVISION_CONFLICT' USING ERRCODE='P1103'; END IF;
  IF NOT cv.authority_policies_live(t,to_jsonb(old_scope),clock_timestamp()) OR old_scope.revoked_at IS NOT NULL
  OR (op<>'withdraw' AND old_scope.consent_expires_at<=clock_timestamp()) THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
  IF (op IN ('edit','archive') AND c.archived_at IS NOT NULL)
  OR (op='restore' AND c.archived_at IS NULL) THEN
   RAISE EXCEPTION 'CANDIDATE_LIFECYCLE_CONFLICT' USING ERRCODE='P1109'; END IF;
  before_record:=cv.candidate_record_v2(c); person:=target;
  PERFORM cv.candidate_obligation(t,old_scope.id,op<>'withdraw',op IN ('edit','withdraw'));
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
   cv.contact_phone_key_v1(body->>'phone'),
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

-- 0067's page: phone search uses cv.contact_phone_key_v1, and each row re-checks policy liveness,
-- withdrawal, expiry and search match after locking its scope and policies so a concurrent policy
-- revocation skips the row instead of failing the page with 403 and a just-expired row never leaks
-- a name or partial-contact search match.
CREATE OR REPLACE FUNCTION cv.candidate_page_v2(after_id uuid,term text,archived boolean,cap integer,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;listed uuid;c cv.candidate_profile_v2;cur_scope cv.privacy_scope;
 cur_norm cv.candidate_normalization;items jsonb:='[]';next_id uuid;count_rows integer:=0;
 exact_term text;literal text;phone_term text;instant timestamptz;now_ts timestamptz;
 exact_match boolean;record jsonb;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';END IF;
 PERFORM cv.candidate_read_cap_v2(t,cap,'candidate_max_page_size');
 IF term IS NOT NULL AND term<>'' THEN PERFORM cv.candidate_read_cap_v2(t,char_length(term),'candidate_search_characters');END IF;
 IF archived IS NULL OR (term IS NOT NULL AND term ~ '[[:cntrl:]]') THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';END IF;
 exact_term:=cv.company_comparison_v1(term);
 literal:=replace(replace(replace(exact_term,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 phone_term:=CASE WHEN term IS NULL OR normalize(term,NFKD) ~ '[A-Za-zĐđ@]' THEN NULL
  ELSE cv.contact_phone_key_v1(term) END;
 instant:=clock_timestamp();
 FOR listed IN SELECT x.candidate_id FROM cv.candidate_profile_v2 x JOIN cv.privacy_scope s
 ON (s.tenant_id,s.id)=(x.tenant_id,x.current_scope_id)
 LEFT JOIN cv.candidate_normalization n ON (n.tenant_id,n.scope_id)=(x.tenant_id,x.current_scope_id)
 WHERE x.tenant_id=t AND (after_id IS NULL OR x.candidate_id>after_id) AND (archived OR x.archived_at IS NULL)
 AND cv.authority_policies_live(t,to_jsonb(s),instant)
 AND (term IS NULL OR term='' OR (s.revoked_at IS NULL AND (
  (s.consent_expires_at>instant
   AND (n.name_key LIKE '%'||literal||'%' OR n.email_key LIKE '%'||literal||'%'
    OR (phone_term IS NOT NULL AND n.phone_key LIKE '%'||phone_term||'%')))
  OR (s.consent_expires_at<=instant
   AND NOT EXISTS(
    SELECT 1 FROM cv.privacy_fence f JOIN cv.privacy_scope o
     ON (o.tenant_id,o.id)=(f.tenant_id,f.subject_id)
    WHERE f.kind='withdrawal' AND f.tenant_id=t AND o.candidate_id=x.candidate_id)
   AND ((exact_term<>'' AND n.email_key=exact_term)
    OR (phone_term IS NOT NULL AND n.phone_key=phone_term)))
 )))
 ORDER BY x.candidate_id LIMIT cap+1 LOOP
  count_rows:=count_rows+1;IF count_rows>cap THEN EXIT;END IF;next_id:=listed;
  c:=cv.candidate_profile_current_v1(t,listed);
  -- Erased, or archived, since the page was selected: the cursor still moves past it.
  CONTINUE WHEN c.candidate_id IS NULL OR (c.archived_at IS NOT NULL AND NOT archived);
  SELECT * INTO cur_scope FROM cv.privacy_scope ps WHERE (ps.tenant_id,ps.id)=(t,c.current_scope_id);
  CONTINUE WHEN NOT FOUND;
  PERFORM cv.lock_authority_policies(t,to_jsonb(cur_scope));
  now_ts:=clock_timestamp();
  CONTINUE WHEN cv.authority_policies_live(t,to_jsonb(cur_scope),now_ts) IS NOT TRUE;
  IF term IS NOT NULL AND term<>'' THEN
   CONTINUE WHEN cur_scope.revoked_at IS NOT NULL;
   SELECT * INTO cur_norm FROM cv.candidate_normalization cn
   WHERE (cn.tenant_id,cn.scope_id)=(t,c.current_scope_id);
   CONTINUE WHEN NOT FOUND;
   exact_match:=NOT EXISTS(
    SELECT 1 FROM cv.privacy_fence f JOIN cv.privacy_scope o
     ON (o.tenant_id,o.id)=(f.tenant_id,f.subject_id)
    WHERE f.kind='withdrawal' AND f.tenant_id=t AND o.candidate_id=c.candidate_id)
   AND ((exact_term<>'' AND cur_norm.email_key IS NOT DISTINCT FROM exact_term)
    OR (phone_term IS NOT NULL AND cur_norm.phone_key IS NOT DISTINCT FROM phone_term));
   IF cur_scope.consent_expires_at<=now_ts THEN
    CONTINUE WHEN exact_match IS NOT TRUE;
   ELSE
    CONTINUE WHEN (coalesce(cur_norm.name_key LIKE '%'||literal||'%',false)
     OR coalesce(cur_norm.email_key LIKE '%'||literal||'%',false)
     OR (phone_term IS NOT NULL AND coalesce(cur_norm.phone_key LIKE '%'||phone_term||'%',false))) IS NOT TRUE;
   END IF;
  END IF;
  record:=cv.candidate_record_v2(c);
  IF term IS NOT NULL AND term<>'' THEN
   CONTINUE WHEN record->>'consent_status'='withdrawn'
    OR (record->>'consent_status'='expired' AND exact_match IS NOT TRUE);
  END IF;
  PERFORM cv.candidate_obligation(c.tenant_id,c.current_scope_id,record->>'consent_status'='active',
   record->>'consent_status'<>'active');
  items:=items||jsonb_build_array(record);
 END LOOP;
 RETURN jsonb_build_object('items',items,'next_after',CASE WHEN count_rows>cap THEN next_id ELSE NULL END,'limit',cap,'constraints',bounds);
END $$;

-- 0067's candidate_consent_renew_v1 using cv.contact_phone_key_v1 for phone contact verification,
-- locking cv.candidate FOR SHARE before cv.candidate_profile_v2 FOR UPDATE.
CREATE OR REPLACE FUNCTION cv.candidate_consent_renew_v1(target uuid,expected integer,key uuid,
 confirmed boolean,consent_end timestamptz,reason text,contact text,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; c cv.candidate_profile_v2; s cv.privacy_scope;
 n cv.candidate_normalization; prior uuid; digest cv.digest; instant timestamptz;
 retention integer; min_policy_end timestamptz; changed_record jsonb;
 reason_cap integer; contact_cap integer; phone_norm text;
BEGIN
 a:=cv.staff_require_v2('candidate.write');
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';
 END IF;
 t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 reason_cap:=(bounds->>'reason_characters')::integer;
 contact_cap:=greatest((bounds->>'email_characters')::integer,(bounds->>'phone_characters')::integer);
 IF reason_cap IS NULL OR reason_cap<1 OR (bounds->>'email_characters')::integer IS NULL
 OR (bounds->>'email_characters')::integer<1 OR (bounds->>'phone_characters')::integer IS NULL
 OR (bounds->>'phone_characters')::integer<1 THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';
 END IF;
 IF target IS NULL OR expected IS NULL OR expected<1 OR key IS NULL
 OR confirmed IS DISTINCT FROM true OR consent_end IS NULL OR NOT isfinite(consent_end)
 OR reason IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';
 END IF;
 IF cv.company_comparison_v1(reason)='' OR char_length(reason)>reason_cap
 OR reason ~ '[[:cntrl:]]' OR NOT cv.rubric_text_v1(to_jsonb(reason)) THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';
 END IF;
 IF contact IS NOT NULL AND (cv.company_comparison_v1(contact)='' OR char_length(contact)>contact_cap
 OR contact ~ '[[:cntrl:]]' OR NOT cv.rubric_text_v1(to_jsonb(contact))) THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';
 END IF;
 digest:=cv.canonical_digest_v1(jsonb_build_object(
  'definition','candidate-renew-v1','target',target,'expected',expected,
  'end',extract(epoch FROM consent_end)::text,'reason',reason,'contact',contact));
 BEGIN
  prior:=cv.command_begin_v2('candidate.renew',key,digest);
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN
   RAISE EXCEPTION 'CANDIDATE_IDEMPOTENCY_CONFLICT' USING ERRCODE='P1105';
  END IF;
  RAISE;
 END;
 IF prior IS NOT NULL THEN
  c:=cv.candidate_profile_guard_v2(t,prior,false);
  RETURN jsonb_build_object('candidate',cv.candidate_read_record_v2(c),'replayed',true);
 END IF;
 PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(t,target) FOR SHARE;
 SELECT * INTO c FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(t,c.current_scope_id) FOR UPDATE;
 IF c.revision<>expected THEN RAISE EXCEPTION 'CANDIDATE_REVISION_CONFLICT' USING ERRCODE='P1103'; END IF;
 IF s.revoked_at IS NOT NULL OR EXISTS(
  SELECT 1 FROM cv.privacy_fence f JOIN cv.privacy_scope o
   ON (o.tenant_id,o.id)=(f.tenant_id,f.subject_id)
  WHERE f.kind='withdrawal' AND f.tenant_id=t AND o.candidate_id=target
 ) THEN
  RAISE EXCEPTION 'CANDIDATE_CONSENT_WITHDRAWN' USING ERRCODE='P1111';
 END IF;
 instant:=clock_timestamp();
 IF NOT cv.authority_policies_live(t,to_jsonb(s),instant) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102';
 END IF;
 IF s.consent_expires_at<=instant THEN
  IF contact IS NULL THEN
   RAISE EXCEPTION 'CANDIDATE_RENEWAL_CONTACT_MISMATCH' USING ERRCODE='P1113';
  END IF;
  SELECT * INTO n FROM cv.candidate_normalization
  WHERE (tenant_id,scope_id)=(t,c.current_scope_id);
  phone_norm:=CASE WHEN position('@' IN contact)=0 THEN cv.contact_phone_key_v1(contact) END;
  IF NOT FOUND OR NOT (
   (n.email_key IS NOT NULL AND cv.company_comparison_v1(contact)=n.email_key)
   OR (n.phone_key IS NOT NULL AND phone_norm IS NOT NULL AND phone_norm=n.phone_key)
  ) THEN
   RAISE EXCEPTION 'CANDIDATE_RENEWAL_CONTACT_MISMATCH' USING ERRCODE='P1113';
  END IF;
 ELSIF contact IS NOT NULL THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';
 END IF;
 SELECT CASE WHEN jsonb_typeof(v.definition->'retention_seconds')='number'
   AND v.definition->>'retention_seconds' ~ '^[1-9][0-9]{0,8}$'
   THEN (v.definition->>'retention_seconds')::integer END
 INTO retention
 FROM cv.policy_version v WHERE (v.tenant_id,v.id)=(t,s.retention_policy_id);
 IF retention IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110';
 END IF;
 SELECT min(v.expires_at) INTO min_policy_end
 FROM cv.policy_version v
 WHERE v.tenant_id=t AND v.id IN (
  s.source_policy_id,s.consent_policy_id,s.retention_policy_id,
  s.erasure_policy_id,s.resource_policy_id
 );
 IF min_policy_end IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_POLICY_INVALID' USING ERRCODE='P1110';
 END IF;
 instant:=clock_timestamp();
 IF NOT (consent_end>instant AND consent_end>s.consent_expires_at
  AND consent_end<=instant+make_interval(secs=>retention)
  AND consent_end<=min_policy_end) THEN
  RAISE EXCEPTION 'CANDIDATE_RENEWAL_END_INVALID' USING ERRCODE='P1112';
 END IF;
 INSERT INTO cv.consent_renewal(tenant_id,scope_id,candidate_id,revision,
  previous_expires_at,expires_at,actor_id)
 VALUES(t,s.id,target,c.revision+1,s.consent_expires_at,consent_end,u);
 UPDATE cv.privacy_scope SET consent_expires_at=consent_end
 WHERE (tenant_id,id)=(t,s.id);
 UPDATE cv.candidate_profile_v2 SET revision=revision+1
 WHERE (tenant_id,candidate_id)=(t,target) RETURNING * INTO c;
 UPDATE cv.staff_pdf_parse_attempt
 SET state='failed',error_code='EXTRACTION_INTERRUPTED',closed_at=clock_timestamp()
 WHERE (tenant_id,scope_id)=(t,s.id) AND state='running';
 changed_record:=cv.candidate_record_v2(c);
 INSERT INTO cv.candidate_change_v2 VALUES(t,target,c.current_scope_id,c.revision,u,'renew',reason,
  (changed_record->>'privacy_epoch')::uuid,changed_record,clock_timestamp());
 PERFORM cv.candidate_obligation(t,c.current_scope_id,true,false);
 PERFORM cv.command_finish_v2('candidate.renew',key,digest,c.current_scope_id,target);
 RETURN jsonb_build_object('candidate',changed_record,'replayed',false);
END $$;

REVOKE ALL ON FUNCTION cv.contact_phone_key_v1(text)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
RESET ROLE;

-- Recompute stored phone_key values from contact_revision under table-owner trigger control
-- and cv_guard's forced-RLS policy; displayed contact_revision rows are untouched.
ALTER TABLE cv.candidate_normalization DISABLE TRIGGER immutable;
SET ROLE cv_guard;
UPDATE cv.candidate_normalization n
SET phone_key=cv.contact_phone_key_v1(r.phone)
FROM cv.contact_revision r
WHERE (r.tenant_id,r.scope_id,r.id)=(n.tenant_id,n.scope_id,n.contact_id)
 AND n.phone_key IS DISTINCT FROM cv.contact_phone_key_v1(r.phone);
RESET ROLE;
ALTER TABLE cv.candidate_normalization ENABLE TRIGGER immutable;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
