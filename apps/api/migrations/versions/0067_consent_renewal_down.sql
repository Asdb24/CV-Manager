-- Empty developer lifecycle only; env.py forbids downgrading a populated database.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

DROP FUNCTION cv.candidate_consent_renew_v1(uuid,integer,uuid,boolean,timestamptz,text,text,jsonb),
 cv.screening_consent_v1(uuid);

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
