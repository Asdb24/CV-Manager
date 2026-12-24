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
 'can_withdraw',live,'can_renew',s.revoked_at IS NULL,
 'can_request_erasure',actor_role='admin' AND coalesce(erase_ok,false),
 'actual_erasure','later_owner_required'),'score',NULL);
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
 IF s.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'CANDIDATE_CONSENT_WITHDRAWN' USING ERRCODE='P1111'; END IF;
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
 cv.candidate_consent_renew_v1(uuid,integer,uuid,boolean,timestamptz,text,text,jsonb),
 cv.screening_consent_v1(uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION
 cv.candidate_consent_renew_v1(uuid,integer,uuid,boolean,timestamptz,text,text,jsonb),
 cv.screening_consent_v1(uuid)
 TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
