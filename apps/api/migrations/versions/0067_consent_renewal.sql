-- Candidate consent renewal (E1) and screening run consent expiry dates (D9).
-- Extending consent_expires_at keeps the current privacy scope, epoch, CV uploads,
-- applications, AI proposals and assessments intact; cv.scope_policy_check allows the
-- extension only when a matching append-only cv.consent_renewal row exists.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

CREATE TABLE cv.consent_renewal (
 tenant_id uuid NOT NULL,
 scope_id uuid NOT NULL,
 candidate_id uuid NOT NULL,
 revision integer NOT NULL CHECK (revision>0),
 previous_expires_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 actor_id uuid NOT NULL,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,scope_id,revision),
 CHECK (expires_at>previous_expires_at),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.consent_renewal
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();
ALTER TABLE cv.consent_renewal ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.consent_renewal FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.consent_renewal TO cv_guard USING (true) WITH CHECK (true);
REVOKE ALL ON cv.consent_renewal FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT SELECT,INSERT ON cv.consent_renewal TO cv_guard;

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
  'CHECK (action IN (''create'',''edit'',''archive'',''restore'',''withdraw'',''renew''))',
  ck_name
 );
END $$;

-- Invoker-rights trigger owned by cv_migrator (0001/0040); keep owner and mode.
CREATE OR REPLACE FUNCTION cv.scope_policy_check() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,cv AS $$
DECLARE p uuid;k text;v cv.policy_version;renewed boolean:=false;BEGIN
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
 IF TG_OP='UPDATE' THEN
  renewed:=OLD.revoked_at IS NULL AND NEW.revoked_at IS NULL
   AND NEW.candidate_id IS NOT DISTINCT FROM OLD.candidate_id
   AND NEW.consent_expires_at>OLD.consent_expires_at
   AND EXISTS(SELECT 1 FROM cv.consent_renewal r
    WHERE (r.tenant_id,r.scope_id)=(OLD.tenant_id,OLD.id)
    AND r.previous_expires_at=OLD.consent_expires_at
    AND r.expires_at=NEW.consent_expires_at);
 END IF;
 IF TG_OP='UPDATE' AND (CASE WHEN renewed
  THEN to_jsonb(OLD)-ARRAY['revoked_at','candidate_id','consent_expires_at']
  ELSE to_jsonb(OLD)-ARRAY['revoked_at','candidate_id'] END) IS DISTINCT FROM (CASE WHEN renewed
  THEN to_jsonb(NEW)-ARRAY['revoked_at','candidate_id','consent_expires_at']
  ELSE to_jsonb(NEW)-ARRAY['revoked_at','candidate_id'] END) THEN
  RAISE EXCEPTION 'PRIVACY_SCOPE_IMMUTABLE' USING ERRCODE='23514';END IF;
 IF TG_OP='UPDATE' AND OLD.candidate_id IS NOT NULL AND NEW.candidate_id IS DISTINCT FROM OLD.candidate_id THEN
  RAISE EXCEPTION 'PERSON_LINK_IMMUTABLE' USING ERRCODE='23514';END IF;
 IF TG_OP='UPDATE' AND OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
  RAISE EXCEPTION 'REVOCATION_IMMUTABLE' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE OR REPLACE FUNCTION cv.candidate_record_v2(c cv.candidate_profile_v2) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE s cv.privacy_scope; contact cv.contact_revision; assertion cv.candidate_assertion;
 live boolean; restore_ok boolean; erase_ok boolean; actor_role text; retention_secs integer; BEGIN
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(c.tenant_id,c.current_scope_id);
 live:=s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp();
 IF live THEN
  SELECT * INTO assertion FROM cv.candidate_assertion WHERE (tenant_id,scope_id)=(c.tenant_id,c.current_scope_id);
  SELECT * INTO contact FROM cv.contact_revision WHERE
   (tenant_id,scope_id,id)=(c.tenant_id,c.current_scope_id,assertion.contact_id);
 END IF;
 SELECT definition->'candidate_restore_allowed'='true'::jsonb,
  CASE WHEN jsonb_typeof(definition->'retention_seconds')='number'
   AND definition->>'retention_seconds' ~ '^[1-9][0-9]{0,8}$'
   THEN (definition->>'retention_seconds')::integer END
 INTO restore_ok, retention_secs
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
 'consent_max_seconds',retention_secs,
 'eligibility',jsonb_build_object('can_edit',live AND c.archived_at IS NULL,
 'can_archive',live AND c.archived_at IS NULL,'can_restore',live AND c.archived_at IS NOT NULL AND coalesce(restore_ok,false),
 'can_withdraw',s.revoked_at IS NULL,
 'can_renew',s.revoked_at IS NULL AND NOT EXISTS(
  SELECT 1 FROM cv.privacy_fence f JOIN cv.privacy_scope o
   ON (o.tenant_id,o.id)=(f.tenant_id,f.subject_id)
  WHERE f.kind='withdrawal' AND f.tenant_id=c.tenant_id AND o.candidate_id=c.candidate_id),
 'can_request_erasure',actor_role='admin' AND coalesce(erase_ok,false),
 'actual_erasure','later_owner_required'),'score',NULL);
END $$;

-- 0040's candidate_write_v2 (renamed to candidate_write_base_v2 in 0041), letting an expired
-- scope still record a consent withdrawal so it is revoked and fenced before it could be renewed.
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

-- 0061's replay, acting across every scope of the same person on a withdrawal or erasure replay
-- so an action recorded on a restored pre-correction copy also covers and fences later scopes.
CREATE OR REPLACE FUNCTION cv.privacy_fence_replay_v1(k text,t uuid,subject uuid,instant timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor uuid; request uuid; target uuid; removed jsonb; keys jsonb:='[]'::jsonb;
 s cv.privacy_scope; author uuid; sender_key uuid;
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
  UPDATE cv.privacy_scope SET revoked_at=instant
  WHERE tenant_id=t AND revoked_at IS NULL
   AND (id=subject OR (s.candidate_id IS NOT NULL AND candidate_id=s.candidate_id));
  RETURN keys;
 END IF;
 SELECT user_id INTO actor FROM cv.membership WHERE tenant_id=t AND role='admin'
  ORDER BY active DESC,user_id LIMIT 1;
 IF actor IS NULL THEN RAISE EXCEPTION 'ERASURE_REPLAY_NO_ADMIN' USING ERRCODE='P1963'; END IF;
 -- As candidate_erase_v2 for every scope of the same person, with the original time.
 FOR target IN SELECT x.id FROM cv.privacy_scope x
  WHERE x.tenant_id=t AND (x.id=subject OR (s.candidate_id IS NOT NULL AND x.candidate_id=s.candidate_id))
  ORDER BY x.id FOR UPDATE
 LOOP
  request:=gen_random_uuid();
  INSERT INTO cv.erasure_request(tenant_id,id,scope_id,actor_id,status,requested_at,replayed_at)
  VALUES(t,request,target,actor,'requested',instant,clock_timestamp());
  INSERT INTO cv.erasure_file SELECT t,request,object_key,NULL FROM cv.file_intent
   WHERE (tenant_id,scope_id)=(t,target);
  SELECT coalesce(jsonb_agg(replace(f.object_key::text,'-','') ORDER BY f.object_key),'[]'::jsonb)
   INTO removed FROM cv.erasure_file f WHERE (f.tenant_id,f.request_id)=(t,request);
  INSERT INTO cv.erasure_context VALUES(pg_backend_pid(),pg_current_xact_id(),t,target)
  ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id,
   tenant_id=excluded.tenant_id,scope_id=excluded.scope_id;
  DELETE FROM cv.privacy_scope WHERE (tenant_id,id)=(t,target);
  UPDATE cv.erasure_request SET status=CASE WHEN jsonb_array_length(removed)>0
   THEN 'files_pending' ELSE 'database_purged' END WHERE (tenant_id,id)=(t,request);
  DELETE FROM cv.erasure_context WHERE backend_pid=pg_backend_pid();
  keys:=keys||removed;
 END LOOP;
 RETURN keys;
END $$;

-- 0065's page: an expired, not withdrawn profile also matches when the whole term equals
-- its normalized email or phone key, staying masked so staff can open and renew the right row.
CREATE OR REPLACE FUNCTION cv.candidate_page_v2(after_id uuid,term text,archived boolean,cap integer,bounds jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;listed uuid;c cv.candidate_profile_v2;items jsonb:='[]';next_id uuid;count_rows integer:=0;
 exact_term text;literal text;phone_term text;phone_literal text;instant timestamptz;record jsonb;BEGIN
 a:=cv.staff_require_v2('candidate.read');t:=(a->>'tenant_id')::uuid;
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';END IF;
 PERFORM cv.candidate_read_cap_v2(t,cap,'candidate_max_page_size');
 IF term IS NOT NULL AND term<>'' THEN PERFORM cv.candidate_read_cap_v2(t,char_length(term),'candidate_search_characters');END IF;
 IF archived IS NULL OR (term IS NOT NULL AND term ~ '[[:cntrl:]]') THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';END IF;
 exact_term:=cv.company_comparison_v1(term);
 literal:=replace(replace(replace(exact_term,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 phone_term:=regexp_replace(normalize(term,NFKC),'[[:space:]().-]','','g');
 phone_literal:=replace(replace(replace(phone_term,E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 instant:=clock_timestamp();
 FOR listed IN SELECT x.candidate_id FROM cv.candidate_profile_v2 x JOIN cv.privacy_scope s
 ON (s.tenant_id,s.id)=(x.tenant_id,x.current_scope_id)
 LEFT JOIN cv.candidate_normalization n ON (n.tenant_id,n.scope_id)=(x.tenant_id,x.current_scope_id)
 WHERE x.tenant_id=t AND (after_id IS NULL OR x.candidate_id>after_id) AND (archived OR x.archived_at IS NULL)
 AND cv.authority_policies_live(t,to_jsonb(s),instant)
 AND (term IS NULL OR term='' OR (s.revoked_at IS NULL AND (
  (s.consent_expires_at>instant
   AND (n.name_key LIKE '%'||literal||'%' OR n.email_key LIKE '%'||literal||'%'
    OR (phone_term<>'' AND n.phone_key LIKE '%'||phone_literal||'%')))
  OR (s.consent_expires_at<=instant
   AND NOT EXISTS(
    SELECT 1 FROM cv.privacy_fence f JOIN cv.privacy_scope o
     ON (o.tenant_id,o.id)=(f.tenant_id,f.subject_id)
    WHERE f.kind='withdrawal' AND f.tenant_id=t AND o.candidate_id=x.candidate_id)
   AND ((exact_term<>'' AND n.email_key=exact_term)
    OR (phone_term<>'' AND n.phone_key=phone_term)))
 )))
 ORDER BY x.candidate_id LIMIT cap+1 LOOP
  count_rows:=count_rows+1;IF count_rows>cap THEN EXIT;END IF;next_id:=listed;
  c:=cv.candidate_profile_current_v1(t,listed);
  -- Erased, or archived, since the page was selected: the cursor still moves past it.
  CONTINUE WHEN c.candidate_id IS NULL OR (c.archived_at IS NOT NULL AND NOT archived);
  record:=cv.candidate_read_record_v2(c);
  CONTINUE WHEN term IS NOT NULL AND term<>'' AND record->>'consent_status'='withdrawn';
  items:=items||jsonb_build_array(record);
 END LOOP;
 RETURN jsonb_build_object('items',items,'next_after',CASE WHEN count_rows>cap THEN next_id ELSE NULL END,'limit',cap,'constraints',bounds);
END $$;

-- 0056's summary, adding `locked_by_consent`: non-removed applications in live positions
-- whose candidate is not archived, not withdrawn and whose pinned policies are live,
-- hidden only because consent has expired.
CREATE OR REPLACE FUNCTION cv.report_summary_v2(filter_company uuid,filter_position uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; filter jsonb; result jsonb; instant timestamptz;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 filter:=cv.report_filter_v1(t,filter_company,filter_position);
 instant:=clock_timestamp();
 WITH b AS MATERIALIZED (SELECT * FROM cv.report_base_v2(t,filter_company,filter_position))
 SELECT jsonb_build_object(
  'as_of',instant,'filter',filter,
  'applications',(SELECT count(*) FROM b),
  'locked_by_consent',(SELECT count(*)
   FROM cv.application a
   JOIN cv.position p ON (p.tenant_id,p.id)=(a.tenant_id,a.position_id)
   JOIN cv.company c ON (c.tenant_id,c.id)=(p.tenant_id,p.company_id)
   JOIN cv.candidate cand ON (cand.tenant_id,cand.id)=(a.tenant_id,a.candidate_id)
   JOIN cv.privacy_scope sa ON (sa.tenant_id,sa.id)=(a.tenant_id,a.scope_id)
   LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(a.tenant_id,a.candidate_id)
   LEFT JOIN cv.privacy_scope sp ON (sp.tenant_id,sp.id)=(pr.tenant_id,pr.current_scope_id)
   WHERE a.tenant_id=t AND a.removed_at IS NULL AND p.removed_at IS NULL
    AND c.removed_at IS NULL AND cand.removed_at IS NULL
    AND (filter_company IS NULL OR p.company_id=filter_company)
    AND (filter_position IS NULL OR a.position_id=filter_position)
    AND NOT EXISTS(SELECT 1 FROM b WHERE b.application_id=a.id)
    AND sa.revoked_at IS NULL
    AND cv.authority_policies_live(t,to_jsonb(sa),clock_timestamp())
    AND ((pr.candidate_id IS NOT NULL
      AND pr.archived_at IS NULL
      AND sp.id IS NOT NULL
      AND sp.revoked_at IS NULL
      AND cv.authority_policies_live(t,to_jsonb(sp),clock_timestamp()))
     OR (pr.candidate_id IS NULL AND a.rubric_definition_id IS NULL))
    AND NOT EXISTS(
     SELECT 1 FROM cv.privacy_fence f JOIN cv.privacy_scope o
      ON (o.tenant_id,o.id)=(f.tenant_id,f.subject_id)
     WHERE f.kind='withdrawal' AND f.tenant_id=t AND o.candidate_id=a.candidate_id)
    AND (sa.consent_expires_at<=clock_timestamp()
     OR (sp.id IS NOT NULL AND sp.consent_expires_at<=clock_timestamp()))),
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

-- 0065's due list, adding each item's current profile revision for guarded permanent erasure
-- and `total`, the uncapped due count over the same snapshot.
CREATE OR REPLACE FUNCTION cv.erasure_due_v1(cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; instant timestamptz:=clock_timestamp(); result jsonb;
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 -- Due: consent withdrawn or expired, or a pinned policy no longer live. `openable` tells
 -- whether staff can still open the record (candidate_profile_guard_v2: authority_policies_live).
 WITH due AS MATERIALIZED (
  SELECT p.candidate_id,s.erasure_policy_id,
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
   cv.authority_policies_live(t,to_jsonb(s),instant) openable,
   p.revision
  FROM cv.candidate_profile_v2 p JOIN cv.privacy_scope s
   ON (s.tenant_id,s.id)=(p.tenant_id,p.current_scope_id)
  WHERE p.tenant_id=t AND (s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
   OR NOT cv.authority_policies_live(t,to_jsonb(s),instant))
 )
 SELECT jsonb_build_object(
  'items',coalesce((SELECT jsonb_agg(d.item ORDER BY d.n) FROM (
   SELECT row_number() OVER (ORDER BY d0.ended NULLS LAST,d0.candidate_id) n,
    jsonb_build_object('candidate_id',d0.candidate_id,'revision',d0.revision,
     'consent_status',d0.state,'consent_ended_at',d0.ended,
     'applications',(SELECT count(*) FROM cv.application x
      WHERE (x.tenant_id,x.candidate_id)=(t,d0.candidate_id)),
     'positions',coalesce((SELECT jsonb_agg(q.title ORDER BY q.title) FROM (
       SELECT DISTINCT y.title FROM cv.application x JOIN cv.position y
       ON (y.tenant_id,y.id)=(x.tenant_id,x.position_id)
       WHERE (x.tenant_id,x.candidate_id)=(t,d0.candidate_id)) q),'[]'::jsonb),
     'erasure_allowed',coalesce((SELECT v.definition->'candidate_erasure_allowed'='true'::jsonb
      FROM cv.policy_version v WHERE (v.tenant_id,v.id)=(t,d0.erasure_policy_id)),false),
     'openable',d0.openable) item
   FROM (SELECT * FROM due ORDER BY ended NULLS LAST,candidate_id LIMIT cap) d0) d),'[]'::jsonb),
  'total',(SELECT count(*) FROM due),
  'files_pending',(SELECT count(*) FROM cv.erasure_request r
   WHERE r.tenant_id=t AND r.status='files_pending'))
 INTO result;
 RETURN result;
END $$;

-- 0058's candidate_erase_v1 with a revision check so a stale due row or open page cannot erase
-- a candidate whose consent was just renewed (or whose profile changed).
CREATE FUNCTION cv.candidate_erase_v2(target uuid,expected integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; scope uuid; request uuid; requests jsonb:='[]'::jsonb;
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF target IS NULL THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 IF expected IS NULL OR expected<1 THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 -- One erasure of a person at a time.
 PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 -- Every change of a candidate locks the profile first, so a renewal or a new application under
 -- way ends before the revision is read, and the next one waits until this erasure ends.
 PERFORM 1 FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
 IF EXISTS(SELECT 1 FROM cv.candidate_profile_v2 p
  WHERE (p.tenant_id,p.candidate_id)=(t,target) AND p.revision<>expected) THEN
  RAISE EXCEPTION 'CANDIDATE_REVISION_CONFLICT' USING ERRCODE='P1103';
 END IF;
 FOR scope IN SELECT s.id FROM cv.privacy_scope s
  WHERE (s.tenant_id,s.candidate_id)=(t,target) ORDER BY s.id FOR UPDATE
 LOOP
  IF NOT EXISTS(SELECT 1 FROM cv.privacy_scope s WHERE (s.tenant_id,s.id)=(t,scope)
   AND cv.erasure_authority_v1(s.tenant_id,s.erasure_policy_id,statement_timestamp())) THEN
   RAISE EXCEPTION 'ERASURE_POLICY_REQUIRED' USING ERRCODE='P1962';
  END IF;
  -- As erase_scope (0040): the request, its files, the erasure context that lets the scope's
  -- rows go, the scope itself, then where the request stands.
  request:=gen_random_uuid();
  INSERT INTO cv.erasure_request(tenant_id,id,scope_id,actor_id,status)
  VALUES(t,request,scope,u,'requested');
  INSERT INTO cv.erasure_file SELECT t,request,object_key,NULL FROM cv.file_intent
  WHERE (tenant_id,scope_id)=(t,scope);
  INSERT INTO cv.erasure_context VALUES(pg_backend_pid(),pg_current_xact_id(),t,scope)
  ON CONFLICT(backend_pid) DO UPDATE SET transaction_id=excluded.transaction_id,
   tenant_id=excluded.tenant_id,scope_id=excluded.scope_id;
  DELETE FROM cv.privacy_scope WHERE (tenant_id,id)=(t,scope);
  UPDATE cv.erasure_request r SET status=CASE WHEN EXISTS(SELECT 1 FROM cv.erasure_file f
   WHERE (f.tenant_id,f.request_id)=(t,request)) THEN 'files_pending' ELSE 'database_purged' END
  WHERE (r.tenant_id,r.id)=(t,request);
  DELETE FROM cv.erasure_context WHERE backend_pid=pg_backend_pid();
  requests:=requests||jsonb_build_array(request);
 END LOOP;
 IF jsonb_array_length(requests)=0 THEN
  RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108';
 END IF;
 RETURN jsonb_build_object('candidate_id',target,'requests',requests);
END $$;

CREATE FUNCTION cv.candidate_consent_renew_v1(target uuid,expected integer,key uuid,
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
  phone_norm:=regexp_replace(normalize(contact,NFKC),'[[:space:]().-]','','g');
  IF NOT FOUND OR NOT (
   (n.email_key IS NOT NULL AND cv.company_comparison_v1(contact)=n.email_key)
   OR (n.phone_key IS NOT NULL AND phone_norm<>'' AND phone_norm=n.phone_key)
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

-- Consent expiry dates of a screening run's items: {application_id: consent_expires_at}.
-- No name and no contact. Matches the run and position checks of screening_board_v3.
CREATE FUNCTION cv.screening_consent_v1(run uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; r cv.screening_run; result jsonb;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 IF run IS NULL THEN
  RAISE EXCEPTION 'SCREENING_INPUT_INVALID' USING ERRCODE='P1901';
 END IF;
 SELECT * INTO r FROM cv.screening_run sr WHERE (sr.tenant_id,sr.id)=(t,run);
 IF NOT FOUND THEN RAISE EXCEPTION 'SCREENING_NOT_FOUND' USING ERRCODE='P1902'; END IF;
 PERFORM cv.screening_position_v1(t,r.position_id);
 SELECT coalesce(jsonb_object_agg(i.application_id::text,s.consent_expires_at),'{}'::jsonb)
 INTO result
 FROM cv.screening_item i
 JOIN cv.application a ON (a.tenant_id,a.scope_id,a.id)=(i.tenant_id,i.scope_id,i.application_id)
 LEFT JOIN cv.candidate_profile_v2 pr
  ON (pr.tenant_id,pr.candidate_id)=(a.tenant_id,a.candidate_id)
 JOIN cv.privacy_scope s
  ON (s.tenant_id,s.id)=(t,coalesce(pr.current_scope_id,a.scope_id))
 WHERE (i.tenant_id,i.run_id)=(t,r.id)
  AND s.revoked_at IS NULL
  AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp());
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION
 cv.candidate_erase_v1(uuid),
 cv.candidate_erase_v2(uuid,integer),
 cv.candidate_consent_renew_v1(uuid,integer,uuid,boolean,timestamptz,text,text,jsonb),
 cv.screening_consent_v1(uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION
 cv.candidate_erase_v2(uuid,integer),
 cv.candidate_consent_renew_v1(uuid,integer,uuid,boolean,timestamptz,text,text,jsonb),
 cv.screening_consent_v1(uuid)
 TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
