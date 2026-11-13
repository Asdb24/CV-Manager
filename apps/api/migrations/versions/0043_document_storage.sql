-- Nullable trailing columns preserve the format of every pre-0043 row and
-- leave the frozen public-intake positional INSERTs valid. An installation
-- pin identifies rows owned by the configured Phase 13 filesystem adapter.
ALTER TABLE cv.file_intent
 ADD COLUMN storage_instance_id uuid,
 ADD COLUMN storage_candidate_id uuid,
 ADD COLUMN storage_epoch uuid,
 ADD COLUMN storage_candidate_revision integer,
 ADD COLUMN storage_actor_id uuid,
 ADD COLUMN storage_operation_key uuid,
 ADD COLUMN storage_document_id uuid,
 ADD COLUMN storage_copy_source_id uuid,
 ADD COLUMN storage_copy_source_revision integer,
 ADD COLUMN storage_copy_requested_expires_at timestamptz,
 ADD COLUMN storage_scan_required boolean,
 ADD COLUMN storage_integrity_verified_at timestamptz,
 ADD COLUMN storage_removed_at timestamptz,
 ADD COLUMN storage_invalidated_at timestamptz,
 ADD CONSTRAINT file_intent_storage_candidate_fk
  FOREIGN KEY (tenant_id,scope_id,storage_candidate_id)
  REFERENCES cv.privacy_scope (tenant_id,id,candidate_id) ON DELETE CASCADE,
 ADD CONSTRAINT file_intent_storage_copy_fk
  FOREIGN KEY (tenant_id,scope_id,storage_copy_source_id)
  REFERENCES cv.document_version (tenant_id,scope_id,id),
 ADD CONSTRAINT file_intent_storage_shape CHECK (
  (storage_instance_id IS NULL AND storage_candidate_id IS NULL AND storage_epoch IS NULL
   AND storage_candidate_revision IS NULL AND storage_actor_id IS NULL AND storage_operation_key IS NULL
   AND storage_document_id IS NULL AND storage_copy_source_id IS NULL
   AND storage_copy_source_revision IS NULL AND storage_copy_requested_expires_at IS NULL
   AND storage_scan_required IS NULL
   AND storage_integrity_verified_at IS NULL AND storage_removed_at IS NULL AND storage_invalidated_at IS NULL)
  OR
  (storage_instance_id IS NOT NULL AND storage_candidate_id IS NOT NULL AND storage_epoch IS NOT NULL
   AND storage_candidate_revision IS NOT NULL AND storage_candidate_revision>0
   AND storage_actor_id IS NOT NULL AND storage_operation_key IS NOT NULL
   AND storage_scan_required IS NOT NULL AND isfinite(expires_at)
   AND state IN ('reserved','written','finalized')
   AND ((purpose='resume' AND storage_document_id IS NOT NULL AND storage_copy_source_id IS NULL
     AND storage_copy_source_revision IS NULL AND storage_copy_requested_expires_at IS NULL)
    OR (purpose='snapshot' AND storage_document_id IS NULL AND storage_copy_source_id IS NOT NULL
     AND storage_copy_source_revision IS NOT NULL AND storage_copy_source_revision>0
     AND storage_copy_requested_expires_at IS NOT NULL AND isfinite(storage_copy_requested_expires_at)
     AND expires_at<=storage_copy_requested_expires_at
     AND NOT storage_scan_required AND storage_removed_at IS NULL AND storage_invalidated_at IS NULL))
   AND ((state='finalized' AND storage_integrity_verified_at IS NOT NULL AND isfinite(storage_integrity_verified_at))
    OR (state<>'finalized' AND storage_integrity_verified_at IS NULL
     AND storage_removed_at IS NULL AND storage_invalidated_at IS NULL)))
 );
CREATE UNIQUE INDEX file_intent_storage_operation
 ON cv.file_intent (tenant_id,storage_instance_id,storage_actor_id,storage_operation_key)
 WHERE storage_instance_id IS NOT NULL;
CREATE UNIQUE INDEX file_intent_storage_document
 ON cv.file_intent (tenant_id,scope_id,storage_document_id)
 WHERE storage_document_id IS NOT NULL;
CREATE INDEX file_intent_storage_copy_source
 ON cv.file_intent (tenant_id,scope_id,storage_copy_source_id)
 WHERE storage_copy_source_id IS NOT NULL;
CREATE INDEX file_intent_storage_cleanup
 ON cv.file_intent (tenant_id,storage_instance_id,expires_at,scope_id,id)
 WHERE storage_instance_id IS NOT NULL AND (state IN ('reserved','written') OR purpose='snapshot');

ALTER TABLE cv.document_version
 ADD COLUMN integrity_verified_at timestamptz,
 ADD COLUMN security_state text,
 ADD COLUMN parser_state text,
 ADD CONSTRAINT document_storage_readiness CHECK (
  (integrity_verified_at IS NULL AND security_state IS NULL AND parser_state IS NULL)
  OR (integrity_verified_at IS NOT NULL AND isfinite(integrity_verified_at)
   AND security_state IS NOT NULL AND security_state IN ('not_required','quarantined')
   AND parser_state IS NOT NULL AND parser_state='pending')
 );

-- Expired storage requires cleanup even after staff lost access to the
-- person. A separate receipt preserves the existing scope guard on intents.
CREATE TABLE cv.storage_cleanup (
 tenant_id uuid NOT NULL,
 scope_id uuid NOT NULL,
 intent_id uuid NOT NULL,
 cleaned_at timestamptz NOT NULL,
 cleaned_by uuid NOT NULL,
 PRIMARY KEY (tenant_id,scope_id,intent_id),
 FOREIGN KEY (tenant_id,scope_id,intent_id) REFERENCES cv.file_intent (tenant_id,scope_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,cleaned_by) REFERENCES cv.membership (tenant_id,user_id)
);
ALTER TABLE cv.storage_cleanup ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.storage_cleanup FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.storage_cleanup TO cv_guard USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON cv.storage_cleanup TO cv_guard;

-- One immutable physical storage identity per initialized installation.
-- The guard can insert or read a pin; no runtime command can replace it.
CREATE TABLE cv.storage_root_binding (
 instance_id uuid PRIMARY KEY REFERENCES cv.auth_installation(instance_id),
 tenant_id uuid NOT NULL REFERENCES cv.agency(id),
 realm text NOT NULL CHECK (realm IN ('local','server')),
 root_identity cv.digest NOT NULL,
 bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 bound_transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id()
);
ALTER TABLE cv.storage_root_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv.storage_root_binding FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.storage_root_binding TO cv_guard USING (true) WITH CHECK (true);
GRANT SELECT,INSERT ON cv.storage_root_binding TO cv_guard;

ALTER TABLE cv.erasure_file
 ADD COLUMN storage_instance_id uuid,
 ADD COLUMN storage_deleted_by uuid,
 ADD CONSTRAINT erasure_storage_actor_fk
  FOREIGN KEY (tenant_id,storage_deleted_by) REFERENCES cv.membership (tenant_id,user_id),
 ADD CONSTRAINT erasure_storage_actor_check CHECK (
  storage_deleted_by IS NULL OR (storage_instance_id IS NOT NULL AND deleted_at IS NOT NULL)
 );
CREATE INDEX erasure_file_storage_pending
 ON cv.erasure_file (tenant_id,storage_instance_id,request_id,object_key)
 WHERE storage_instance_id IS NOT NULL AND deleted_at IS NULL;

-- The legacy SELECT grants exposed object keys outside the locked storage
-- checks. Legacy writers keep their existing guard-owned access.
REVOKE ALL ON cv.file_intent,cv.document_version,cv.erasure_file,cv.storage_cleanup,cv.storage_root_binding
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.storage_installation_v1(expected_realm text, permission text)
RETURNS cv.auth_installation LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 actor jsonb;
 installation cv.auth_installation;
BEGIN
 actor:=cv.staff_require_v2(permission);
 IF expected_realm IS NULL OR expected_realm NOT IN ('local','server') THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 SELECT w.* INTO installation FROM cv.auth_installation w
 JOIN cv.agency a ON (a.id,a.realm_key)=(w.tenant_id,w.realm_key)
 WHERE w.singleton AND w.state='initialized' AND w.realm=expected_realm
 AND (w.tenant_id,w.instance_id)=((actor->>'tenant_id')::uuid,(actor->>'instance_id')::uuid)
 FOR SHARE OF w,a;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501';
 END IF;
 RETURN installation;
END $$;

CREATE FUNCTION cv.storage_root_require_v1(w cv.auth_installation, allow_new boolean DEFAULT false,
 requested_digest cv.digest DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 actor jsonb;
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_storage_root_context_v1')
  AND relowner='cv_guard'::regrole AND relkind='r' AND relpersistence='t'
  AND relrowsecurity AND relforcerowsecurity
 ) THEN
  RAISE EXCEPTION 'STORAGE_ROOT_MISMATCH' USING ERRCODE='P1311';
 END IF;
 actor:=cv.auth_current();
 IF NOT EXISTS (
  SELECT 1 FROM pg_temp.cv_storage_root_context_v1 c JOIN cv.storage_root_binding b
  ON (b.instance_id,b.tenant_id,b.realm,b.root_identity)=
   (c.instance_id,c.tenant_id,c.realm,c.root_identity)
  WHERE (c.instance_id,c.tenant_id,c.realm)=(w.instance_id,w.tenant_id,w.realm)
  AND c.transaction_id=pg_current_xact_id()
  AND (c.actor_id,c.session_id)=((actor->>'user_id')::uuid,(actor->>'session_id')::uuid)
  AND (requested_digest IS NULL OR c.root_identity=requested_digest)
  AND (allow_new OR b.bound_transaction_id<>pg_current_xact_id())
 ) THEN
  RAISE EXCEPTION 'STORAGE_ROOT_MISMATCH' USING ERRCODE='P1311';
 END IF;
END $$;

CREATE FUNCTION cv.storage_root_context_v1(w cv.auth_installation, requested_digest cv.digest, allow_new boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 actor jsonb;
BEGIN
 IF requested_digest IS NULL THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 IF to_regclass('pg_temp.cv_storage_root_context_v1') IS NULL THEN
  actor:=cv.auth_current();
  CREATE TEMPORARY TABLE cv_storage_root_context_v1 (
   singleton boolean PRIMARY KEY CHECK (singleton), transaction_id xid8 NOT NULL,
   instance_id uuid NOT NULL, tenant_id uuid NOT NULL, realm text NOT NULL,
   root_identity cv.digest NOT NULL, actor_id uuid NOT NULL, session_id uuid NOT NULL
  ) ON COMMIT DROP;
  ALTER TABLE pg_temp.cv_storage_root_context_v1 ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pg_temp.cv_storage_root_context_v1 FORCE ROW LEVEL SECURITY;
  CREATE POLICY guard ON pg_temp.cv_storage_root_context_v1 TO cv_guard USING (true) WITH CHECK (true);
  REVOKE ALL ON pg_temp.cv_storage_root_context_v1 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
  INSERT INTO pg_temp.cv_storage_root_context_v1 VALUES (
   true,pg_current_xact_id(),w.instance_id,w.tenant_id,w.realm,requested_digest,
   (actor->>'user_id')::uuid,(actor->>'session_id')::uuid
  );
 END IF;
 PERFORM cv.storage_root_require_v1(w,allow_new,requested_digest);
END $$;

CREATE FUNCTION cv.storage_bind_root_v1(expected_realm text,root_identity cv.digest)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'candidate.read');
 IF root_identity IS NULL THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 -- A missing pin with existing storage history indicates lost authority.
 -- A reserved intent can already own staged bytes after an interruption.
 INSERT INTO cv.storage_root_binding(instance_id,tenant_id,realm,root_identity)
 SELECT w.instance_id,w.tenant_id,w.realm,root_identity
 WHERE NOT EXISTS (
  SELECT 1 FROM cv.file_intent i
  WHERE (i.tenant_id,i.storage_instance_id)=(w.tenant_id,w.instance_id)
 ) AND NOT EXISTS (
  SELECT 1 FROM cv.erasure_file e
  WHERE (e.tenant_id,e.storage_instance_id)=(w.tenant_id,w.instance_id)
 )
 ON CONFLICT (instance_id) DO NOTHING;
 PERFORM cv.storage_root_context_v1(w,root_identity,true);
END $$;

CREATE FUNCTION cv.storage_use_root_v1(expected_realm text,root_identity cv.digest)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'candidate.read');
 -- The operational transaction must observe a pin committed by an earlier
 -- transaction. A reset or a root mismatch cannot establish a new pin.
 PERFORM cv.storage_root_context_v1(w,root_identity,false);
END $$;

CREATE FUNCTION cv.storage_copy_source_live_v1(t uuid, s uuid, doc uuid, expected integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT EXISTS (
  SELECT 1 FROM cv.file_intent i
  WHERE (i.tenant_id,i.scope_id,i.storage_document_id,i.revision)=(t,s,doc,expected)
  AND i.state='finalized' AND i.storage_removed_at IS NULL AND i.storage_invalidated_at IS NULL
  AND NOT i.storage_scan_required
 )
$$;

CREATE FUNCTION cv.storage_obligation_v1(s cv.privacy_scope, expected integer, deadline timestamptz,
 p_source_id uuid DEFAULT NULL, p_source_revision integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF to_regclass('pg_temp.cv_storage_obligation_v1') IS NULL THEN
  CREATE TEMPORARY TABLE cv_storage_obligation_v1 (
   tenant_id uuid NOT NULL, candidate_id uuid NOT NULL, scope_id uuid NOT NULL,
   epoch uuid NOT NULL, revision integer NOT NULL, deadline timestamptz NOT NULL,
   source_id uuid, source_revision integer,
   UNIQUE NULLS NOT DISTINCT (tenant_id,candidate_id,scope_id,epoch,revision,source_id,source_revision)
  ) ON COMMIT DROP;
  ALTER TABLE pg_temp.cv_storage_obligation_v1 ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pg_temp.cv_storage_obligation_v1 FORCE ROW LEVEL SECURITY;
  CREATE POLICY guard ON pg_temp.cv_storage_obligation_v1 TO cv_guard USING (true) WITH CHECK (true);
  REVOKE ALL ON pg_temp.cv_storage_obligation_v1 FROM PUBLIC;
 ELSIF NOT EXISTS (
  SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_storage_obligation_v1')
  AND relowner='cv_guard'::regrole AND relkind='r' AND relpersistence='t' AND relforcerowsecurity
 ) THEN
  RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501';
 END IF;
 INSERT INTO pg_temp.cv_storage_obligation_v1 AS o
 VALUES(s.tenant_id,s.candidate_id,s.id,s.privacy_epoch,expected,deadline,p_source_id,p_source_revision)
 ON CONFLICT (tenant_id,candidate_id,scope_id,epoch,revision,source_id,source_revision)
 DO UPDATE SET deadline=least(o.deadline,excluded.deadline);
END $$;

CREATE FUNCTION cv.storage_validate_final_v1() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 instant timestamptz;
BEGIN
 IF to_regclass('pg_temp.cv_storage_obligation_v1') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS (
  SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_storage_obligation_v1')
  AND relowner='cv_guard'::regrole AND relkind='r' AND relpersistence='t' AND relforcerowsecurity
 ) THEN
  RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501';
 END IF;
 instant:=clock_timestamp();
 IF EXISTS (
  SELECT 1 FROM pg_temp.cv_storage_obligation_v1 o
  WHERE o.deadline<=instant OR (o.source_id IS NOT NULL AND
   NOT cv.storage_copy_source_live_v1(o.tenant_id,o.scope_id,o.source_id,o.source_revision))
  OR NOT EXISTS (
   SELECT 1 FROM cv.candidate_profile_v2 c
   JOIN cv.candidate p ON (p.tenant_id,p.id)=(c.tenant_id,c.candidate_id)
   JOIN cv.privacy_scope s ON (s.tenant_id,s.id,s.candidate_id)=(c.tenant_id,c.current_scope_id,c.candidate_id)
   WHERE (c.tenant_id,c.candidate_id,c.current_scope_id,s.privacy_epoch,c.revision)=
    (o.tenant_id,o.candidate_id,o.scope_id,o.epoch,o.revision)
   AND c.archived_at IS NULL AND p.removed_at IS NULL
   AND s.revoked_at IS NULL AND s.consent_expires_at>instant
   AND cv.authority_policies_live(c.tenant_id,to_jsonb(s),instant)
  )
 ) THEN
  RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501';
 END IF;
END $$;

CREATE FUNCTION cv.storage_scope_v1(w cv.auth_installation, target uuid, expected integer)
RETURNS cv.privacy_scope LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 profile cv.candidate_profile_v2;
 scope cv.privacy_scope;
BEGIN
 IF target IS NULL OR expected IS NULL OR expected<1 THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(w.tenant_id,target)
 AND removed_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308'; END IF;
 SELECT * INTO profile FROM cv.candidate_profile_v2
 WHERE (tenant_id,candidate_id)=(w.tenant_id,target) FOR SHARE;
 IF NOT FOUND OR profile.archived_at IS NOT NULL THEN
  RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308';
 END IF;
 SELECT * INTO scope FROM cv.privacy_scope
 WHERE (tenant_id,id,candidate_id)=(w.tenant_id,profile.current_scope_id,target) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM cv.lock_authority_policies(w.tenant_id,to_jsonb(scope));
 IF scope.revoked_at IS NOT NULL OR scope.consent_expires_at<=clock_timestamp()
 OR NOT cv.authority_policies_live(w.tenant_id,to_jsonb(scope),clock_timestamp()) THEN
  RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501';
 END IF;
 IF profile.revision<>expected THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
 PERFORM cv.candidate_obligation(w.tenant_id,scope.id,true,false);
 PERFORM cv.storage_obligation_v1(scope,expected,scope.consent_expires_at);
 RETURN scope;
END $$;

-- Extend the existing finalizer so a same-transaction archive/revision
-- change or the expiry of a reservation during IO also refuses the operation.
CREATE OR REPLACE FUNCTION cv.validate_transaction() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM cv.candidate_validate_final();
 PERFORM cv.validate_pre_candidate_transaction();
 IF session_user='cv_runtime' THEN
  PERFORM cv.policy_reads_validate_v2();
  PERFORM cv.staff_validate_final_v2();
 END IF;
 PERFORM cv.candidate_validate_final();
 IF session_user='cv_runtime' THEN
  PERFORM cv.policy_reads_validate_v2();
  PERFORM cv.staff_validate_final_v2();
  PERFORM cv.storage_validate_final_v1();
 END IF;
END $$;

CREATE FUNCTION cv.storage_record_v1(f cv.file_intent, expected integer, as_document boolean)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object(
  'id',CASE WHEN as_document THEN f.storage_document_id ELSE f.id END,
  'intent_id',f.id,'object_key',f.object_key,'candidate_id',f.storage_candidate_id,
  'scope_id',f.scope_id,'privacy_epoch',f.storage_epoch,'candidate_revision',expected,
  'state',f.state,'revision',f.revision,'byte_count',f.byte_count,'content_digest',f.content_digest,
  'expires_at',f.expires_at,'document_id',f.storage_document_id,
  'integrity_verified_at',f.storage_integrity_verified_at,
  'security_state',CASE WHEN f.storage_invalidated_at IS NOT NULL THEN 'quarantined'
   ELSE coalesce(d.security_state,CASE WHEN f.storage_scan_required THEN 'scan_pending' ELSE 'not_required' END)
   END,
  'parser_state',coalesce(d.parser_state,'pending'),'removed_at',f.storage_removed_at,
  'invalidated_at',f.storage_invalidated_at,'cleanup_at',c.cleaned_at,
  'copy_source_id',f.storage_copy_source_id
 )
 FROM (SELECT 1) AS singleton
 LEFT JOIN cv.document_version d ON (d.tenant_id,d.scope_id,d.intent_id)=(f.tenant_id,f.scope_id,f.id)
 LEFT JOIN cv.storage_cleanup c ON (c.tenant_id,c.scope_id,c.intent_id)=(f.tenant_id,f.scope_id,f.id)
$$;

CREATE FUNCTION cv.storage_audit_v1(f cv.file_intent, action text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 INSERT INTO cv.audit_event(tenant_id,id,actor_id,scope_id,action,record_id)
 VALUES(f.tenant_id,gen_random_uuid(),(cv.auth_current()->>'user_id')::uuid,
  f.scope_id,action,coalesce(f.storage_document_id,f.id))
$$;
CREATE FUNCTION cv.storage_document_lock_v1(w cv.auth_installation, s cv.privacy_scope,
 target uuid, access text)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 f cv.file_intent;
BEGIN
 IF target IS NULL OR access IS NULL OR access NOT IN ('read','restore','remove','invalidate') THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 SELECT i.* INTO f FROM cv.file_intent i
 JOIN cv.document_version d ON (d.tenant_id,d.scope_id,d.intent_id,d.id)=
  (i.tenant_id,i.scope_id,i.id,i.storage_document_id)
 WHERE (i.tenant_id,i.scope_id,i.storage_instance_id,i.storage_candidate_id,i.storage_epoch,i.storage_document_id)=
  (w.tenant_id,s.id,w.instance_id,s.candidate_id,s.privacy_epoch,target)
 AND i.state='finalized'
 AND (d.integrity_verified_at,d.byte_count,d.content_digest)=
  (i.storage_integrity_verified_at,i.byte_count,i.content_digest)
 FOR UPDATE OF i;
 IF NOT FOUND THEN RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308'; END IF;
 IF access='restore' AND NOT EXISTS (
  SELECT 1 FROM cv.policy_version WHERE (tenant_id,id)=(w.tenant_id,s.retention_policy_id)
  AND definition->'candidate_restore_allowed'='true'::jsonb
 ) THEN
  RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501';
 END IF;
 IF (access<>'invalidate' AND (access='restore') IS DISTINCT FROM (f.storage_removed_at IS NOT NULL))
 OR (access<>'remove' AND f.storage_invalidated_at IS NOT NULL)
 OR (access='read' AND (f.storage_scan_required OR NOT EXISTS (
  SELECT 1 FROM cv.document_version d
  WHERE (d.tenant_id,d.scope_id,d.id)=(f.tenant_id,f.scope_id,f.storage_document_id)
  AND d.security_state='not_required'
 ))) THEN
  RAISE EXCEPTION 'STORAGE_UNAVAILABLE' USING ERRCODE='P1310';
 END IF;
 RETURN f;
END $$;

CREATE FUNCTION cv.storage_intent_binding_v1(s cv.privacy_scope,f cv.file_intent,expected integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF (f.tenant_id,f.scope_id,f.storage_candidate_id,f.storage_epoch,f.storage_candidate_revision)
  IS DISTINCT FROM (s.tenant_id,s.id,s.candidate_id,s.privacy_epoch,expected) THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
END $$;

-- Call only after locking the original (for copies) and then the intent row.
CREATE FUNCTION cv.storage_intent_check_v1(s cv.privacy_scope,f cv.file_intent,expected integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM cv.storage_intent_binding_v1(s,f,expected);
 IF f.storage_removed_at IS NOT NULL OR f.storage_invalidated_at IS NOT NULL
 OR EXISTS (SELECT 1 FROM cv.storage_cleanup c WHERE (c.tenant_id,c.scope_id,c.intent_id)=(f.tenant_id,f.scope_id,f.id)) THEN
  RAISE EXCEPTION 'STORAGE_UNAVAILABLE' USING ERRCODE='P1310';
 END IF;
 IF f.state<>'finalized' OR f.storage_copy_source_id IS NOT NULL THEN
  IF f.expires_at<=clock_timestamp() THEN
   RAISE EXCEPTION 'STORAGE_UNAVAILABLE' USING ERRCODE='P1310';
  END IF;
  PERFORM cv.storage_obligation_v1(s,expected,f.expires_at,f.storage_copy_source_id,
   f.storage_copy_source_revision);
 END IF;
 -- A remove/restore cycle must never reactivate an earlier copy grant.
 IF f.storage_copy_source_id IS NOT NULL AND NOT cv.storage_copy_source_live_v1(
  f.tenant_id,f.scope_id,f.storage_copy_source_id,f.storage_copy_source_revision
 ) THEN
  RAISE EXCEPTION 'STORAGE_UNAVAILABLE' USING ERRCODE='P1310';
 END IF;
END $$;

CREATE FUNCTION cv.storage_intent_lookup_v1(w cv.auth_installation, key uuid)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 f cv.file_intent;
BEGIN
 IF key IS NULL THEN RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO f FROM cv.file_intent
 WHERE (tenant_id,storage_instance_id,storage_actor_id,storage_operation_key)=
  (w.tenant_id,w.instance_id,(cv.auth_current()->>'user_id')::uuid,key);
 RETURN f;
END $$;

CREATE FUNCTION cv.storage_intent_row_lock_v1(observed cv.file_intent)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 f cv.file_intent;
BEGIN
 SELECT i.* INTO f FROM cv.file_intent i
 WHERE (i.tenant_id,i.scope_id,i.id,i.storage_instance_id,i.storage_actor_id,i.storage_operation_key)=
  (observed.tenant_id,observed.scope_id,observed.id,observed.storage_instance_id,
   observed.storage_actor_id,observed.storage_operation_key)
 AND (i.storage_copy_source_id,i.storage_copy_source_revision,i.storage_copy_requested_expires_at)
  IS NOT DISTINCT FROM (observed.storage_copy_source_id,observed.storage_copy_source_revision,
   observed.storage_copy_requested_expires_at)
 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308'; END IF;
 RETURN f;
END $$;

CREATE FUNCTION cv.storage_intent_lock_v1(w cv.auth_installation,s cv.privacy_scope,expected integer,key uuid)
RETURNS cv.file_intent LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 f cv.file_intent;
BEGIN
 -- Discover the immutable source identity without owning the copy row. Copy
 -- reservation and every subsequent transition lock source before copy,
 -- including for callers using legacy bind_session without the installation lock.
 f:=cv.storage_intent_lookup_v1(w,key);
 IF f.id IS NULL THEN RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308'; END IF;
 PERFORM cv.storage_intent_binding_v1(s,f,expected);
 IF f.storage_copy_source_id IS NOT NULL THEN
  PERFORM cv.storage_document_lock_v1(w,s,f.storage_copy_source_id,'read');
 END IF;
 f:=cv.storage_intent_row_lock_v1(f);
 PERFORM cv.storage_intent_check_v1(s,f,expected);
 RETURN f;
END $$;

CREATE FUNCTION cv.storage_reserve_row_v1(w cv.auth_installation,s cv.privacy_scope,
 expected integer,key uuid,bytes bigint,checksum cv.digest,expires timestamptz,
 scan_required boolean,copy_source uuid,source_revision integer,requested_expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 f cv.file_intent;
BEGIN
 IF key IS NULL OR bytes IS NULL OR bytes<1 OR checksum IS NULL
 OR expires IS NULL OR NOT isfinite(expires) OR scan_required IS NULL OR NOT EXISTS (
  SELECT 1 FROM cv.policy_version WHERE (tenant_id,id)=(w.tenant_id,s.resource_policy_id)
  AND kind='resource'
  AND CASE WHEN definition->>'max_pdf_bytes' ~ '^[1-9][0-9]{0,18}$'
   THEN bytes<=(definition->>'max_pdf_bytes')::numeric ELSE false END
 ) THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 f:=cv.storage_intent_lookup_v1(w,key);
 IF f.id IS NULL THEN
  IF expires<=clock_timestamp() THEN
   RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
  END IF;
  INSERT INTO cv.file_intent (
   tenant_id,scope_id,id,object_key,purpose,state,byte_count,content_digest,expires_at,revision,
   storage_instance_id,storage_candidate_id,storage_epoch,storage_candidate_revision,
   storage_actor_id,storage_operation_key,storage_document_id,storage_copy_source_id,
   storage_copy_source_revision,storage_copy_requested_expires_at,
   storage_scan_required
  ) VALUES (
   w.tenant_id,s.id,gen_random_uuid(),gen_random_uuid(),
   CASE WHEN copy_source IS NULL THEN 'resume' ELSE 'snapshot' END,
   'reserved',bytes,checksum,least(expires,s.consent_expires_at),1,
   w.instance_id,s.candidate_id,s.privacy_epoch,expected,
   (cv.auth_current()->>'user_id')::uuid,key,
   CASE WHEN copy_source IS NULL THEN gen_random_uuid() END,copy_source,
   source_revision,requested_expires,scan_required
  ) ON CONFLICT (tenant_id,storage_instance_id,storage_actor_id,storage_operation_key)
   WHERE storage_instance_id IS NOT NULL DO NOTHING RETURNING * INTO f;
  IF FOUND THEN
   PERFORM cv.storage_audit_v1(f,'storage.reserve');
  ELSE
   f:=cv.storage_intent_lookup_v1(w,key);
  END IF;
 END IF;
 PERFORM cv.storage_intent_binding_v1(s,f,expected);
 -- A concurrent insert can win after the unlocked lookup. Check its
 -- immutable payload before acquiring a row tied to a different source.
 IF (f.byte_count,f.content_digest,f.storage_copy_source_id,f.storage_copy_requested_expires_at)
  IS DISTINCT FROM (bytes,checksum,copy_source,requested_expires) THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
 f:=cv.storage_intent_row_lock_v1(f);
 PERFORM cv.storage_intent_check_v1(s,f,expected);
 IF scan_required AND NOT f.storage_scan_required THEN
  IF f.state='finalized' THEN RAISE EXCEPTION 'STORAGE_UNAVAILABLE' USING ERRCODE='P1310'; END IF;
  UPDATE cv.file_intent SET storage_scan_required=true,revision=revision+1
  WHERE (tenant_id,scope_id,id)=(f.tenant_id,f.scope_id,f.id) RETURNING * INTO f;
  PERFORM cv.storage_audit_v1(f,'storage.scan_required');
 END IF;
 RETURN cv.storage_record_v1(f,expected,false);
END $$;

CREATE FUNCTION cv.storage_reserve_v1(expected_realm text,candidate uuid,expected integer,key uuid,
 bytes bigint,checksum cv.digest,ttl_seconds integer,scan_required boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
 s cv.privacy_scope;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'candidate.write');
 -- Match the supported upper bound of DocumentStoragePolicy.intent_ttl_seconds.
 IF ttl_seconds IS NULL OR ttl_seconds NOT BETWEEN 1 AND 86400 THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 s:=cv.storage_scope_v1(w,candidate,expected);
 RETURN cv.storage_reserve_row_v1(w,s,expected,key,bytes,checksum,
  clock_timestamp()+make_interval(secs=>ttl_seconds),scan_required,NULL,NULL,NULL);
END $$;

CREATE FUNCTION cv.storage_copy_reserve_v1(expected_realm text,candidate uuid,expected integer,
 document uuid,key uuid,expires timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
 s cv.privacy_scope;
 source cv.file_intent;
 prior cv.file_intent;
 policy_expiry timestamptz;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'candidate.write');
 IF w.realm<>'server' THEN RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501'; END IF;
 IF document IS NULL OR expires IS NULL OR NOT isfinite(expires) THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 s:=cv.storage_scope_v1(w,candidate,expected);
 prior:=cv.storage_intent_lookup_v1(w,key);
 IF prior.id IS NOT NULL THEN
  PERFORM cv.storage_intent_binding_v1(s,prior,expected);
  IF (prior.storage_copy_source_id,prior.storage_copy_requested_expires_at)
   IS DISTINCT FROM (document,expires) THEN
   RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
  END IF;
 END IF;
 source:=cv.storage_document_lock_v1(w,s,document,'read');
 SELECT min(expires_at) INTO policy_expiry FROM cv.policy_version
 WHERE tenant_id=w.tenant_id AND id IN
  (s.source_policy_id,s.consent_policy_id,s.retention_policy_id,s.erasure_policy_id,s.resource_policy_id);
 RETURN cv.storage_reserve_row_v1(w,s,expected,key,source.byte_count,source.content_digest,
  least(expires,policy_expiry),false,source.storage_document_id,source.revision,expires);
END $$;

CREATE FUNCTION cv.storage_intent_v1(expected_realm text,candidate uuid,expected integer,key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
 s cv.privacy_scope;
 f cv.file_intent;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'candidate.write');
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.storage_intent_lock_v1(w,s,expected,key);
 RETURN cv.storage_record_v1(f,expected,false);
END $$;

CREATE FUNCTION cv.storage_transition_v1(expected_realm text,candidate uuid,expected integer,key uuid,
 bytes bigint,checksum cv.digest,transition text,current_scan_required boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
 s cv.privacy_scope;
 f cv.file_intent;
 verified_at timestamptz;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'candidate.write');
 IF bytes IS NULL OR bytes<1 OR checksum IS NULL OR current_scan_required IS NULL THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.storage_intent_lock_v1(w,s,expected,key);
 IF (f.byte_count,f.content_digest) IS DISTINCT FROM (bytes,checksum) THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
 IF transition='written' THEN
  IF f.state='reserved' THEN
   UPDATE cv.file_intent SET state='written',revision=revision+1
   WHERE (tenant_id,scope_id,id)=(f.tenant_id,f.scope_id,f.id) RETURNING * INTO f;
   PERFORM cv.storage_audit_v1(f,'storage.written');
  END IF;
 ELSIF transition='finalized' THEN
  IF f.state='reserved' THEN RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309'; END IF;
  IF current_scan_required AND NOT f.storage_scan_required
  AND (f.storage_copy_source_id IS NOT NULL OR f.state='finalized') THEN
   RAISE EXCEPTION 'STORAGE_UNAVAILABLE' USING ERRCODE='P1310';
  END IF;
  IF f.state='written' THEN
   verified_at:=clock_timestamp();
   UPDATE cv.file_intent SET state='finalized',revision=revision+1,
    storage_integrity_verified_at=verified_at,
    storage_scan_required=storage_scan_required OR current_scan_required
   WHERE (tenant_id,scope_id,id)=(f.tenant_id,f.scope_id,f.id) RETURNING * INTO f;
   IF f.storage_document_id IS NOT NULL THEN
    INSERT INTO cv.document_version (
     tenant_id,scope_id,id,intent_id,version,content_digest,media_type,byte_count,
     source_at,integrity_verified_at,security_state,parser_state
    ) VALUES (
     f.tenant_id,f.scope_id,f.storage_document_id,f.id,1,f.content_digest,'application/pdf',f.byte_count,
     verified_at,verified_at,CASE WHEN f.storage_scan_required THEN 'quarantined' ELSE 'not_required' END,'pending'
    );
   END IF;
   PERFORM cv.storage_audit_v1(f,'storage.finalized');
  END IF;
 ELSE
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 RETURN cv.storage_record_v1(f,expected,false);
END $$;

CREATE FUNCTION cv.storage_written_v1(expected_realm text,candidate uuid,expected integer,key uuid,
 bytes bigint,checksum cv.digest)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.storage_transition_v1(expected_realm,candidate,expected,key,bytes,checksum,'written',false)
$$;

CREATE FUNCTION cv.storage_finalize_v1(expected_realm text,candidate uuid,expected integer,key uuid,
 bytes bigint,checksum cv.digest,current_scan_required boolean)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.storage_transition_v1(expected_realm,candidate,expected,key,bytes,checksum,
  'finalized',current_scan_required)
$$;

CREATE FUNCTION cv.storage_document_v1(expected_realm text,candidate uuid,expected integer,document uuid,access text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
 s cv.privacy_scope;
 f cv.file_intent;
BEGIN
 IF access IS NULL OR access NOT IN ('read','restore') THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 w:=cv.storage_installation_v1(expected_realm,CASE WHEN access='read' THEN 'candidate.read' ELSE 'candidate.write' END);
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.storage_document_lock_v1(w,s,document,access);
 RETURN cv.storage_record_v1(f,expected,true);
END $$;

CREATE FUNCTION cv.storage_lifecycle_v1(expected_realm text,candidate uuid,expected integer,document uuid,
 expected_revision integer,action text,bytes bigint,checksum cv.digest)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
 s cv.privacy_scope;
 f cv.file_intent;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'candidate.write');
 IF expected_revision IS NULL OR expected_revision<1 OR action IS NULL
 OR action NOT IN ('remove','restore','invalidate')
 OR (action='restore' AND (bytes IS NULL OR bytes<1 OR checksum IS NULL)) THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 s:=cv.storage_scope_v1(w,candidate,expected);
 f:=cv.storage_document_lock_v1(w,s,document,action);
 IF f.revision<>expected_revision OR (action='restore' AND
  (f.byte_count,f.content_digest) IS DISTINCT FROM (bytes,checksum)) THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
 UPDATE cv.file_intent SET revision=revision+1,
  storage_removed_at=CASE action WHEN 'remove' THEN clock_timestamp() WHEN 'restore' THEN NULL ELSE storage_removed_at END,
  storage_invalidated_at=CASE WHEN action='invalidate' THEN clock_timestamp() ELSE storage_invalidated_at END
 WHERE (tenant_id,scope_id,id)=(f.tenant_id,f.scope_id,f.id) RETURNING * INTO f;
 PERFORM cv.storage_audit_v1(f,'storage.'||action);
 RETURN cv.storage_record_v1(f,expected,true);
END $$;

CREATE FUNCTION cv.storage_remove_v1(expected_realm text,candidate uuid,expected integer,document uuid,revision integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.storage_lifecycle_v1(expected_realm,candidate,expected,document,revision,'remove',NULL,NULL)
$$;

CREATE FUNCTION cv.storage_restore_v1(expected_realm text,candidate uuid,expected integer,document uuid,
 revision integer,bytes bigint,checksum cv.digest)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.storage_lifecycle_v1(expected_realm,candidate,expected,document,revision,'restore',bytes,checksum)
$$;

CREATE FUNCTION cv.storage_invalidate_v1(expected_realm text,candidate uuid,expected integer,document uuid,revision integer)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT cv.storage_lifecycle_v1(expected_realm,candidate,expected,document,revision,'invalidate',NULL,NULL)
$$;

-- The preceding erasure_policy_pin trigger locks and records the policy. The
-- existing final_erasure trigger rechecks its authority and liveness at commit.
CREATE FUNCTION cv.storage_require_candidate_erasure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM cv.privacy_scope s
  WHERE (s.tenant_id,s.id)=(NEW.tenant_id,NEW.scope_id) AND s.candidate_id IS NOT NULL)
 AND NOT EXISTS (SELECT 1 FROM cv.policy_version p
  WHERE (p.tenant_id,p.id)=(NEW.tenant_id,NEW.erasure_policy_id)
  AND p.kind='erasure' AND p.definition->'candidate_erasure_allowed'='true'::jsonb) THEN
  RAISE EXCEPTION 'ERASURE_POLICY_REQUIRED' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;

-- Keep adapter ownership before the erasure cascade removes the live intent.
CREATE FUNCTION cv.storage_tag_erasure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 SELECT i.storage_instance_id INTO NEW.storage_instance_id
 FROM cv.erasure_request r JOIN cv.file_intent i ON (i.tenant_id,i.scope_id)=(r.tenant_id,r.scope_id)
 WHERE (r.tenant_id,r.id,i.object_key)=(NEW.tenant_id,NEW.request_id,NEW.object_key);
 RETURN NEW;
END $$;

CREATE FUNCTION cv.storage_claims_v1() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF to_regclass('pg_temp.cv_storage_claim_v1') IS NULL THEN
  CREATE TEMPORARY TABLE cv_storage_claim_v1 (
   receipt uuid PRIMARY KEY, instance_id uuid NOT NULL, tenant_id uuid NOT NULL,
   scope_or_request_id uuid NOT NULL, object_key uuid NOT NULL, intent_id uuid,
   UNIQUE (tenant_id,object_key)
  ) ON COMMIT DROP;
  ALTER TABLE pg_temp.cv_storage_claim_v1 ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pg_temp.cv_storage_claim_v1 FORCE ROW LEVEL SECURITY;
  CREATE POLICY guard ON pg_temp.cv_storage_claim_v1 TO cv_guard USING (true) WITH CHECK (true);
  REVOKE ALL ON pg_temp.cv_storage_claim_v1 FROM PUBLIC;
 ELSIF NOT EXISTS (
  SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_storage_claim_v1')
  AND relowner='cv_guard'::regrole AND relkind='r' AND relpersistence='t' AND relforcerowsecurity
 ) THEN
  RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501';
 END IF;
END $$;

-- Invalid pending uploads and copies can be reclaimed before their deadline.
-- Finalized source bytes remain retained until an authorized erasure.
CREATE FUNCTION cv.storage_cleanup_eligible_v1(i cv.file_intent,s cv.privacy_scope,instant timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT (i.state IN ('reserved','written') OR i.storage_copy_source_id IS NOT NULL) AND (
  i.expires_at<=instant OR s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
  OR NOT cv.authority_policies_live(i.tenant_id,to_jsonb(s),instant)
  OR NOT EXISTS (
   SELECT 1 FROM cv.candidate_profile_v2 c
   JOIN cv.candidate p ON (p.tenant_id,p.id)=(c.tenant_id,c.candidate_id)
   WHERE (c.tenant_id,c.candidate_id,c.current_scope_id,c.revision)=
    (i.tenant_id,i.storage_candidate_id,i.scope_id,i.storage_candidate_revision)
   AND c.archived_at IS NULL AND p.removed_at IS NULL AND s.privacy_epoch=i.storage_epoch
  )
  OR (i.storage_copy_source_id IS NOT NULL AND NOT cv.storage_copy_source_live_v1(
   i.tenant_id,i.scope_id,i.storage_copy_source_id,i.storage_copy_source_revision
  ))
 )
$$;

CREATE FUNCTION cv.storage_maintenance_v1(expected_realm text,cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
 remaining integer;
 instant timestamptz;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'staff.manage');
 PERFORM cv.storage_root_require_v1(w);
 -- The application's validated cap is further constrained by the installed
 -- administrator's bounded read policy.
 IF cap IS NULL OR cap<1 THEN
  RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514';
 END IF;
 cap:=least(cap,coalesce((w.policy->>'page_size')::integer,0));
 IF cap<1 THEN RAISE EXCEPTION 'STORAGE_DENIED' USING ERRCODE='42501'; END IF;
 PERFORM cv.storage_claims_v1();
 IF EXISTS (SELECT 1 FROM pg_temp.cv_storage_claim_v1) THEN
  RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309';
 END IF;
 instant:=clock_timestamp();
 INSERT INTO pg_temp.cv_storage_claim_v1
 SELECT gen_random_uuid(),w.instance_id,e.tenant_id,e.request_id,e.object_key,NULL
 FROM cv.erasure_file e JOIN cv.erasure_request r ON (r.tenant_id,r.id)=(e.tenant_id,e.request_id)
 WHERE (e.tenant_id,e.storage_instance_id)=(w.tenant_id,w.instance_id)
 AND e.deleted_at IS NULL AND r.status='files_pending'
 ORDER BY e.request_id,e.object_key LIMIT cap FOR UPDATE OF r,e SKIP LOCKED;
 GET DIAGNOSTICS remaining=ROW_COUNT;
 INSERT INTO pg_temp.cv_storage_claim_v1
 SELECT gen_random_uuid(),w.instance_id,i.tenant_id,i.scope_id,i.object_key,i.id
 FROM cv.file_intent i JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id)
 WHERE (i.tenant_id,i.storage_instance_id)=(w.tenant_id,w.instance_id)
 AND (i.state IN ('reserved','written') OR i.purpose='snapshot')
 AND cv.storage_cleanup_eligible_v1(i,s,instant)
 AND NOT EXISTS (
  SELECT 1 FROM cv.storage_cleanup c WHERE (c.tenant_id,c.scope_id,c.intent_id)=(i.tenant_id,i.scope_id,i.id)
 )
 ORDER BY i.expires_at,i.scope_id,i.id LIMIT (cap-remaining) FOR UPDATE OF s,i SKIP LOCKED;
 RETURN coalesce((
  SELECT jsonb_agg(jsonb_build_object('kind',CASE WHEN intent_id IS NULL THEN 'erasure' ELSE 'intent' END,
   'object_key',object_key,'receipt',receipt) ORDER BY intent_id NULLS FIRST,object_key)
  FROM pg_temp.cv_storage_claim_v1
 ),'[]'::jsonb);
END $$;

CREATE FUNCTION cv.storage_maintenance_finish_v1(expected_realm text,claim_receipt uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE
 w cv.auth_installation;
 claim record;
 instant timestamptz;
 actor uuid;
BEGIN
 w:=cv.storage_installation_v1(expected_realm,'staff.manage');
 PERFORM cv.storage_root_require_v1(w);
 IF claim_receipt IS NULL THEN RAISE EXCEPTION 'STORAGE_INPUT_INVALID' USING ERRCODE='23514'; END IF;
 PERFORM cv.storage_claims_v1();
 DELETE FROM pg_temp.cv_storage_claim_v1
 WHERE (tenant_id,instance_id,receipt)=(w.tenant_id,w.instance_id,claim_receipt) RETURNING * INTO claim;
 IF NOT FOUND THEN RAISE EXCEPTION 'STORAGE_NOT_FOUND' USING ERRCODE='P1308'; END IF;
 instant:=clock_timestamp();
 actor:=(cv.auth_current()->>'user_id')::uuid;
 IF claim.intent_id IS NOT NULL THEN
  INSERT INTO cv.storage_cleanup(tenant_id,scope_id,intent_id,cleaned_at,cleaned_by)
  SELECT i.tenant_id,i.scope_id,i.id,instant,actor FROM cv.file_intent i
  JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(i.tenant_id,i.scope_id)
  WHERE (i.tenant_id,i.scope_id,i.id,i.object_key,i.storage_instance_id)=
   (w.tenant_id,claim.scope_or_request_id,claim.intent_id,claim.object_key,w.instance_id)
  AND cv.storage_cleanup_eligible_v1(i,s,instant);
  IF NOT FOUND THEN RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309'; END IF;
 ELSE
  UPDATE cv.erasure_file SET deleted_at=instant,storage_deleted_by=actor
  WHERE (tenant_id,request_id,object_key,storage_instance_id)=
   (w.tenant_id,claim.scope_or_request_id,claim.object_key,w.instance_id) AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'STORAGE_CONFLICT' USING ERRCODE='P1309'; END IF;
  UPDATE cv.erasure_request r SET status='verified'
  WHERE (r.tenant_id,r.id)=(w.tenant_id,claim.scope_or_request_id) AND r.status='files_pending'
  AND NOT EXISTS (SELECT 1 FROM cv.erasure_file e
   WHERE (e.tenant_id,e.request_id)=(r.tenant_id,r.id) AND e.deleted_at IS NULL);
 END IF;
 RETURN jsonb_build_object('kind',CASE WHEN claim.intent_id IS NULL THEN 'erasure' ELSE 'intent' END,
  'deleted_at',instant);
END $$;

RESET ROLE;
CREATE TRIGGER storage_require_candidate_erasure BEFORE INSERT ON cv.erasure_request
 FOR EACH ROW EXECUTE FUNCTION cv.storage_require_candidate_erasure_v1();
CREATE TRIGGER storage_tag_erasure BEFORE INSERT ON cv.erasure_file
 FOR EACH ROW EXECUTE FUNCTION cv.storage_tag_erasure_v1();
CREATE CONSTRAINT TRIGGER storage_root_final AFTER INSERT ON cv.storage_root_binding
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cv.role_final_trigger_v2();
CREATE CONSTRAINT TRIGGER storage_maintenance_final AFTER INSERT ON cv.storage_cleanup
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cv.role_final_trigger_v2();
CREATE CONSTRAINT TRIGGER storage_erasure_final AFTER INSERT OR UPDATE ON cv.erasure_file
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cv.role_final_trigger_v2();
CREATE CONSTRAINT TRIGGER storage_intent_final AFTER INSERT OR UPDATE ON cv.file_intent
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.storage_instance_id IS NOT NULL)
 EXECUTE FUNCTION cv.role_final_trigger_v2();

SET ROLE cv_guard;
DO $$
DECLARE p record;
BEGIN
 FOR p IN SELECT f.oid::regprocedure AS identity FROM pg_proc f
 JOIN pg_namespace n ON n.oid=f.pronamespace
 WHERE n.nspname='cv' AND f.proname LIKE 'storage\_%\_v1' ESCAPE '\'
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,cv_runtime,cv_public,cv_probe',p.identity);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION
 cv.storage_bind_root_v1(text,cv.digest),
 cv.storage_use_root_v1(text,cv.digest),
 cv.storage_reserve_v1(text,uuid,integer,uuid,bigint,cv.digest,integer,boolean),
 cv.storage_intent_v1(text,uuid,integer,uuid),
 cv.storage_written_v1(text,uuid,integer,uuid,bigint,cv.digest),
 cv.storage_finalize_v1(text,uuid,integer,uuid,bigint,cv.digest,boolean),
 cv.storage_document_v1(text,uuid,integer,uuid,text),
 cv.storage_remove_v1(text,uuid,integer,uuid,integer),
 cv.storage_restore_v1(text,uuid,integer,uuid,integer,bigint,cv.digest),
 cv.storage_invalidate_v1(text,uuid,integer,uuid,integer),
 cv.storage_copy_reserve_v1(text,uuid,integer,uuid,uuid,timestamptz),
 cv.storage_maintenance_v1(text,integer),
 cv.storage_maintenance_finish_v1(text,uuid)
 TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;

