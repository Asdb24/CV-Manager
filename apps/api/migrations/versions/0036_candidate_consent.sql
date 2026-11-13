-- New source/consent revisions only. All existing rows and migration bytes remain intact.
CREATE TABLE cv.candidate_context (
 tenant_id uuid NOT NULL, candidate_id uuid NOT NULL, purpose_id uuid NOT NULL,
 scope_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0), archived_at timestamptz,
 PRIMARY KEY(tenant_id,candidate_id,purpose_id), UNIQUE(tenant_id,scope_id),
 FOREIGN KEY(tenant_id,candidate_id) REFERENCES cv.candidate(tenant_id,id),
 FOREIGN KEY(tenant_id,scope_id,candidate_id) REFERENCES cv.privacy_scope(tenant_id,id,candidate_id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,purpose_id) REFERENCES cv.policy_version(tenant_id,id)
);
CREATE TABLE cv.candidate_assertion (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, contact_id uuid NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('staff_entry','candidate_provided','referral')),
 source_description text NOT NULL CHECK(btrim(source_description)<>''),
 actor_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,scope_id),
 FOREIGN KEY(tenant_id,scope_id,contact_id) REFERENCES cv.contact_revision(tenant_id,scope_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE TABLE cv.candidate_normalization (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, contact_id uuid NOT NULL,
 name_key text COLLATE "C" NOT NULL, email_key text COLLATE "C", phone_key text COLLATE "C",
 definition text NOT NULL CHECK(definition='candidate-contact-v1'),
 PRIMARY KEY(tenant_id,scope_id),
 FOREIGN KEY(tenant_id,scope_id,contact_id) REFERENCES cv.contact_revision(tenant_id,scope_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX candidate_match_email ON cv.candidate_normalization(tenant_id,email_key,scope_id) WHERE email_key IS NOT NULL;
CREATE INDEX candidate_match_phone ON cv.candidate_normalization(tenant_id,phone_key,scope_id) WHERE phone_key IS NOT NULL;
CREATE TABLE cv.candidate_change (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, candidate_id uuid NOT NULL, purpose_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('create','edit','archive','restore','withdraw')),
 reason text NOT NULL CHECK(btrim(reason)<>''), privacy_epoch uuid NOT NULL,
 record jsonb NOT NULL CHECK(jsonb_typeof(record)='object'),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,candidate_id,purpose_id,revision),
 FOREIGN KEY(tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,candidate_id) REFERENCES cv.candidate(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,purpose_id) REFERENCES cv.policy_version(tenant_id,id)
);
CREATE TABLE cv.candidate_command (
 tenant_id uuid NOT NULL, scope_id uuid NOT NULL, actor_id uuid NOT NULL, purpose_id uuid NOT NULL,
 operation_key uuid NOT NULL, operation text NOT NULL, payload_digest cv.digest NOT NULL,
 candidate_id uuid NOT NULL,
 PRIMARY KEY(tenant_id,actor_id,purpose_id,operation_key),
 FOREIGN KEY(tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,candidate_id) REFERENCES cv.candidate(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY(tenant_id,purpose_id) REFERENCES cv.policy_version(tenant_id,id)
);
DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['candidate_context','candidate_assertion','candidate_normalization','candidate_change','candidate_command'] LOOP
  EXECUTE format('ALTER TABLE cv.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('ALTER TABLE cv.%I FORCE ROW LEVEL SECURITY',n);
  EXECUTE format('CREATE POLICY guard ON cv.%I TO cv_guard USING(true) WITH CHECK(true)',n);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON cv.%I TO cv_guard',n);
  EXECUTE format('CREATE POLICY staff ON cv.%I TO cv_runtime USING(cv.scope_allowed(tenant_id,scope_id))',n);
  EXECUTE format('GRANT SELECT ON cv.%I TO cv_runtime',n);
  IF n<>'candidate_context' THEN
   EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON cv.%I FOR EACH ROW EXECUTE FUNCTION cv.immutable_row()',n);
  END IF;
 END LOOP;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- Separate connection-local obligations preserve the existing final validator,
-- including deliberate old-scope revocation performed by a correction/withdrawal.
CREATE FUNCTION cv.candidate_obligation(t uuid,s uuid,need_consent boolean,allow_revoked boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor uuid; BEGIN
 actor:=cv.require_authority(t,false);
 IF to_regclass('pg_temp.cv_candidate_obligations') IS NULL THEN
  CREATE TEMPORARY TABLE cv_candidate_obligations (
   tenant_id uuid NOT NULL, scope_id uuid NOT NULL, actor_id uuid NOT NULL,
   need_consent boolean NOT NULL, allow_revoked boolean NOT NULL,
   PRIMARY KEY(tenant_id,scope_id,actor_id)
  ) ON COMMIT DROP;
  ALTER TABLE pg_temp.cv_candidate_obligations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pg_temp.cv_candidate_obligations FORCE ROW LEVEL SECURITY;
  CREATE POLICY guard ON pg_temp.cv_candidate_obligations TO cv_guard USING(true) WITH CHECK(true);
  REVOKE ALL ON pg_temp.cv_candidate_obligations FROM PUBLIC;
 ELSIF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_candidate_obligations')
  AND relowner='cv_guard'::regrole AND relpersistence='t' AND relkind='r'
  AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 INSERT INTO pg_temp.cv_candidate_obligations VALUES(t,s,actor,need_consent,allow_revoked)
 ON CONFLICT(tenant_id,scope_id,actor_id) DO UPDATE SET
 need_consent=cv_candidate_obligations.need_consent OR excluded.need_consent,
 allow_revoked=cv_candidate_obligations.allow_revoked AND excluded.allow_revoked;
END $$;

CREATE FUNCTION cv.candidate_validate_final() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE o record; s cv.privacy_scope; instant timestamptz; BEGIN
 IF to_regclass('pg_temp.cv_candidate_obligations') IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('pg_temp.cv_candidate_obligations')
 AND relowner='cv_guard'::regrole AND relpersistence='t' AND relkind='r'
 AND relrowsecurity AND relforcerowsecurity) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 FOR o IN SELECT * FROM pg_temp.cv_candidate_obligations ORDER BY tenant_id,scope_id LOOP
  PERFORM cv.require_authority(o.tenant_id,false);
  SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.scope_id) FOR SHARE;
  PERFORM 1 FROM cv.purpose_grant WHERE (tenant_id,user_id,purpose_id)=
   (o.tenant_id,o.actor_id,s.purpose_id) FOR SHARE;
  PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(s));
 END LOOP;
 instant:=clock_timestamp();
 FOR o IN SELECT * FROM pg_temp.cv_candidate_obligations ORDER BY tenant_id,scope_id LOOP
  IF NOT EXISTS(SELECT 1 FROM cv.transaction_context context
   JOIN cv.staff_session ss ON (ss.tenant_id,ss.id)=(context.tenant_id,context.session_id)
   JOIN cv.membership m ON (m.tenant_id,m.user_id)=(context.tenant_id,context.user_id)
   JOIN cv.staff_user staff ON (staff.tenant_id,staff.id)=(m.tenant_id,m.user_id)
   WHERE context.backend_pid=pg_backend_pid() AND context.transaction_id=pg_current_xact_id()
   AND (context.tenant_id,context.user_id)=(o.tenant_id,o.actor_id)
   AND ss.revoked_at IS NULL AND ss.expires_at>instant AND m.active AND staff.active) THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
  SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.scope_id);
  IF NOT FOUND OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(s),instant)
  OR (o.need_consent AND s.consent_expires_at<=instant)
  OR (NOT o.allow_revoked AND s.revoked_at IS NOT NULL)
  OR NOT EXISTS(SELECT 1 FROM cv.purpose_grant WHERE (tenant_id,user_id,purpose_id)=
   (o.tenant_id,o.actor_id,s.purpose_id) AND active) THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 END LOOP;
END $$;

ALTER FUNCTION cv.validate_transaction() RENAME TO validate_pre_candidate_transaction;
CREATE FUNCTION cv.validate_transaction() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 PERFORM cv.candidate_validate_final();
 PERFORM cv.validate_pre_candidate_transaction();
 PERFORM cv.candidate_validate_final();
END $$;
GRANT EXECUTE ON FUNCTION cv.validate_transaction() TO cv_runtime,cv_public;
REVOKE EXECUTE ON FUNCTION cv.validate_pre_candidate_transaction() FROM cv_runtime,cv_public;

CREATE FUNCTION cv.candidate_authorize(purpose uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; BEGIN
 a:=cv.company_authorize(purpose);
 IF NOT EXISTS(SELECT 1 FROM cv.policy_version WHERE
 (tenant_id,id,kind)=((a->>'tenant_id')::uuid,purpose,'purpose')
 AND definition->'candidate_enabled'='true'::jsonb) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 RETURN a;
END $$;

CREATE FUNCTION cv.candidate_policy_pins(s cv.privacy_scope) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'version',version,
 'owner_user_id',owner_user_id,'owner_role',owner_role,'expires_at',expires_at,
 'synthetic_only',synthetic_only) ORDER BY kind) FROM cv.policy_version WHERE tenant_id=s.tenant_id
 AND id IN(s.purpose_id,s.source_policy_id,s.consent_policy_id,s.retention_policy_id,s.erasure_policy_id,s.resource_policy_id)
$$;

CREATE FUNCTION cv.candidate_read_cap(t uuid,p uuid,cap integer,dimension text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE maximum integer; BEGIN
 IF dimension NOT IN ('candidate_max_page_size','candidate_duplicate_limit','candidate_search_characters')
 OR cap IS NULL OR cap<1 THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 SELECT min((definition->>dimension)::integer) INTO maximum FROM cv.policy_version v
 WHERE v.tenant_id=t AND v.kind='resource' AND cv.policy_live(t,v.id,'resource')
 AND v.definition->'candidate_purpose_ids' @> jsonb_build_array(p::text)
 AND jsonb_typeof(v.definition->dimension)='number' AND v.definition->>dimension ~ '^[1-9][0-9]{0,8}$';
 IF maximum IS NULL THEN RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107'; END IF;
 IF cap>maximum THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
END $$;

CREATE FUNCTION cv.candidate_context_guard(t uuid,p uuid,target uuid,active_required boolean)
RETURNS cv.candidate_context LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE c cv.candidate_context; s cv.privacy_scope; BEGIN
 PERFORM cv.candidate_authorize(p);
 SELECT * INTO c FROM cv.candidate_context WHERE (tenant_id,candidate_id,purpose_id)=(t,target,p);
 IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(t,c.scope_id);
 IF NOT FOUND OR s.candidate_id IS DISTINCT FROM target OR s.purpose_id IS DISTINCT FROM p
 OR NOT cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 OR (active_required AND (s.revoked_at IS NOT NULL OR s.consent_expires_at<=clock_timestamp())) THEN
  RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
 PERFORM cv.candidate_obligation(t,c.scope_id,active_required,NOT active_required);
 RETURN c;
END $$;

CREATE FUNCTION cv.candidate_record(c cv.candidate_context) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE s cv.privacy_scope; contact cv.contact_revision; assertion cv.candidate_assertion;
 live boolean; restore_ok boolean; erase_ok boolean; actor_role text; BEGIN
 SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(c.tenant_id,c.scope_id);
 live:=s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp();
 IF live THEN
  SELECT * INTO assertion FROM cv.candidate_assertion WHERE (tenant_id,scope_id)=(c.tenant_id,c.scope_id);
  SELECT * INTO contact FROM cv.contact_revision WHERE
   (tenant_id,scope_id,id)=(c.tenant_id,c.scope_id,assertion.contact_id);
 END IF;
 SELECT definition->'candidate_restore_allowed'='true'::jsonb INTO restore_ok
 FROM cv.policy_version WHERE (tenant_id,id)=(c.tenant_id,s.retention_policy_id);
 SELECT definition->'candidate_erasure_allowed'='true'::jsonb INTO erase_ok
 FROM cv.policy_version WHERE (tenant_id,id)=(c.tenant_id,s.erasure_policy_id);
 SELECT role INTO actor_role FROM cv.current_authority() WHERE tenant_id=c.tenant_id;
 RETURN jsonb_build_object('id',c.candidate_id,'scope_id',c.scope_id,'purpose_id',c.purpose_id,
 'revision',c.revision,'privacy_epoch',s.privacy_epoch,'display_name',contact.display_name,
 'email',contact.email,'phone',contact.phone,'source_kind',assertion.source_kind,
 'source_description',assertion.source_description,'policy_pins',cv.candidate_policy_pins(s),
 'consent_expires_at',s.consent_expires_at,'consent_status',CASE WHEN s.revoked_at IS NOT NULL
 THEN 'withdrawn' WHEN NOT live THEN 'expired' ELSE 'active' END,'archived_at',c.archived_at,
 'eligibility',jsonb_build_object('can_edit',live AND c.archived_at IS NULL,
 'can_archive',live AND c.archived_at IS NULL,'can_restore',live AND c.archived_at IS NOT NULL AND coalesce(restore_ok,false),
 'can_withdraw',live,'can_request_erasure',actor_role='admin' AND coalesce(erase_ok,false),
 'actual_erasure','later_owner_required'),'score',NULL);
END $$;

CREATE FUNCTION cv.candidate_read_record(c cv.candidate_context) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE result jsonb; BEGIN
 result:=cv.candidate_record(c);
 -- Emitted private content must still have live consent at final read commit.
 PERFORM cv.candidate_obligation(c.tenant_id,c.scope_id,result->>'consent_status'='active',
  result->>'consent_status'<>'active');
 RETURN result;
END $$;

CREATE FUNCTION cv.candidate_get_v1(purpose uuid,target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; c cv.candidate_context; BEGIN
 a:=cv.candidate_authorize(purpose);
 c:=cv.candidate_context_guard((a->>'tenant_id')::uuid,purpose,target,false);
 RETURN cv.candidate_read_record(c);
END $$;

CREATE FUNCTION cv.candidate_page_v1(purpose uuid,after_id uuid,term text,archived boolean,cap integer,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; c cv.candidate_context; items jsonb:='[]'; next_id uuid; count_rows integer:=0; literal text; BEGIN
 a:=cv.candidate_authorize(purpose); t:=(a->>'tenant_id')::uuid;
 PERFORM cv.candidate_read_cap(t,purpose,cap,'candidate_max_page_size');
 IF term IS NOT NULL AND term<>'' THEN
  PERFORM cv.candidate_read_cap(t,purpose,char_length(term),'candidate_search_characters'); END IF;
 IF cap IS NULL OR cap<1 OR cap>coalesce((bounds->>'max_page_size')::integer,0)
 OR archived IS NULL OR (term IS NOT NULL AND (char_length(term)>coalesce((bounds->>'search_characters')::integer,0)
 OR term ~ '[[:cntrl:]]')) THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 literal:=replace(replace(replace(cv.company_comparison_v1(term),E'\\',E'\\\\'),'%',E'\\%'),'_',E'\\_');
 FOR c IN SELECT x.* FROM cv.candidate_context x
 JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(x.tenant_id,x.scope_id)
 LEFT JOIN cv.candidate_normalization n ON (n.tenant_id,n.scope_id)=(x.tenant_id,x.scope_id)
 WHERE x.tenant_id=t AND x.purpose_id=purpose AND (after_id IS NULL OR x.candidate_id>after_id)
 AND (archived OR x.archived_at IS NULL)
 AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 AND (term IS NULL OR term='' OR (s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp()
 AND (n.name_key LIKE '%'||literal||'%' OR n.email_key LIKE '%'||literal||'%' OR n.phone_key LIKE '%'||literal||'%')))
 ORDER BY x.candidate_id LIMIT cap+1 LOOP
  count_rows:=count_rows+1;
  IF count_rows>cap THEN EXIT; END IF;
  PERFORM cv.candidate_obligation(t,c.scope_id,false,true);
  items:=items||jsonb_build_array(cv.candidate_read_record(c)); next_id:=c.candidate_id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'next_after',CASE WHEN count_rows>cap THEN next_id ELSE NULL END,
 'limit',cap,'constraints',bounds);
END $$;

CREATE FUNCTION cv.candidate_history_v1(purpose uuid,target uuid,after_revision integer,cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; c cv.candidate_context; items jsonb; more boolean; next_revision integer; BEGIN
 a:=cv.candidate_authorize(purpose); t:=(a->>'tenant_id')::uuid;
 c:=cv.candidate_context_guard(t,purpose,target,true);
 PERFORM cv.candidate_read_cap(t,purpose,cap,'candidate_max_page_size');
 IF cap IS NULL OR cap<1 THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 SELECT coalesce(jsonb_agg(value ORDER BY revision),'[]'),max(revision) INTO items,next_revision FROM (
  SELECT h.revision,jsonb_build_object('revision',h.revision,'scope_id',h.scope_id,
  'privacy_epoch',h.privacy_epoch,'actor_id',h.actor_id,'action',h.action,'reason',h.reason,
  'observed_at',h.observed_at,'assertion_status','staff_assertion','record',h.record) value
  FROM cv.candidate_change h WHERE (h.tenant_id,h.candidate_id,h.purpose_id)=(t,target,purpose)
  AND (after_revision IS NULL OR h.revision>after_revision) ORDER BY h.revision LIMIT cap
 ) page;
 SELECT EXISTS(SELECT 1 FROM cv.candidate_change h WHERE (h.tenant_id,h.candidate_id,h.purpose_id)=(t,target,purpose)
 AND h.revision>next_revision) INTO more;
 RETURN jsonb_build_object('items',items,'next_after_revision',CASE WHEN more THEN next_revision ELSE NULL END,'limit',cap);
END $$;

CREATE FUNCTION cv.candidate_duplicates_v1(purpose uuid,target uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; base cv.candidate_context; n cv.candidate_normalization;
 c record; items jsonb:='[]'; fields jsonb; label text; BEGIN
 a:=cv.candidate_authorize(purpose); t:=(a->>'tenant_id')::uuid;
 base:=cv.candidate_context_guard(t,purpose,target,true);
 PERFORM cv.candidate_read_cap(t,purpose,cap,'candidate_duplicate_limit');
 IF cap IS NULL OR cap<1 THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 SELECT * INTO n FROM cv.candidate_normalization WHERE (tenant_id,scope_id)=(t,base.scope_id);
 FOR c IN SELECT x.*,s.consent_expires_at,other.email_key,other.phone_key FROM cv.candidate_context x
 JOIN cv.privacy_scope s ON (s.tenant_id,s.id)=(x.tenant_id,x.scope_id)
 JOIN cv.candidate_normalization other ON (other.tenant_id,other.scope_id)=(x.tenant_id,x.scope_id)
 WHERE x.tenant_id=t AND x.purpose_id=purpose AND x.candidate_id<>target AND x.archived_at IS NULL
 AND s.revoked_at IS NULL AND s.consent_expires_at>clock_timestamp()
 AND cv.authority_policies_live(t,to_jsonb(s),clock_timestamp())
 AND ((n.email_key IS NOT NULL AND other.email_key=n.email_key)
 OR (n.phone_key IS NOT NULL AND other.phone_key=n.phone_key)) ORDER BY x.candidate_id LIMIT cap LOOP
  PERFORM cv.candidate_obligation(t,c.scope_id,true,false);
  fields:='[]';
  IF n.email_key IS NOT NULL AND n.email_key=c.email_key THEN fields:=fields||'"email"'::jsonb; END IF;
  IF n.phone_key IS NOT NULL AND n.phone_key=c.phone_key THEN fields:=fields||'"phone"'::jsonb; END IF;
  SELECT r.display_name INTO label FROM cv.candidate_assertion z JOIN cv.contact_revision r
   ON (r.tenant_id,r.scope_id,r.id)=(z.tenant_id,z.scope_id,z.contact_id) WHERE (z.tenant_id,z.scope_id)=(t,c.scope_id);
  items:=items||jsonb_build_array(jsonb_build_object('id',c.candidate_id,'display_name',label,'matched_fields',fields));
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'automatic_merge',false);
END $$;

CREATE FUNCTION cv.candidate_metadata_v1(purpose uuid,after_id uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; p cv.policy_version; policies jsonb:='[]'; purposes jsonb:='[]';
 n integer:=0; next_id uuid; auth_cap integer; BEGIN
 a:=cv.auth_current(); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
 PERFORM cv.require_authority(t,false);
 IF cap IS NULL OR cap<1 THEN RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101'; END IF;
 SELECT (policy->>'page_size')::integer INTO auth_cap FROM cv.auth_installation WHERE singleton;
 IF cap>auth_cap THEN cap:=auth_cap; END IF;
 IF purpose IS NOT NULL THEN PERFORM cv.candidate_authorize(purpose); END IF;
 FOR p IN SELECT v.* FROM cv.policy_version v
 WHERE v.tenant_id=t AND cv.policy_live(t,v.id,v.kind) AND v.synthetic_only
 AND (after_id IS NULL OR v.id>after_id)
 AND ((purpose IS NULL AND v.kind='purpose' AND v.definition->'candidate_enabled'='true'::jsonb
 AND EXISTS(SELECT 1 FROM cv.purpose_grant g WHERE (g.tenant_id,g.user_id,g.purpose_id)=(t,u,v.id) AND g.active))
 OR (purpose IS NOT NULL AND ((v.kind='purpose' AND v.id=purpose)
 OR (v.kind<>'purpose' AND v.definition->'candidate_purpose_ids' @> jsonb_build_array(purpose::text)))))
 ORDER BY v.id LIMIT cap+1 LOOP
  n:=n+1; IF n>cap THEN EXIT; END IF; next_id:=p.id;
  IF p.kind='purpose' THEN
   PERFORM cv.register_obligation('purpose',t,u,p.id);
   purposes:=purposes||jsonb_build_array(jsonb_build_object('id',p.id,'version',p.version,'expires_at',p.expires_at));
  END IF;
  IF purpose IS NOT NULL THEN
   policies:=policies||jsonb_build_array(jsonb_build_object('id',p.id,'kind',p.kind,'version',p.version,
    'owner_user_id',p.owner_user_id,'owner_role',p.owner_role,'expires_at',p.expires_at,'synthetic_only',p.synthetic_only,
    'description',coalesce(p.definition->>'description',''),
    'source_kinds',CASE WHEN p.kind='source' THEN p.definition->'candidate_source_kinds' ELSE '[]'::jsonb END,
    'data_classes',CASE WHEN p.kind='retention' THEN p.definition->'candidate_data_classes' ELSE '[]'::jsonb END));
  END IF;
 END LOOP;
 RETURN jsonb_build_object('purposes',purposes,'policies',policies,'next_after',CASE WHEN n>cap THEN next_id ELSE NULL END,
 'limit',cap,'source_kinds',jsonb_build_array('staff_entry','candidate_provided','referral'),'actual_erasure','later_owner_required');
END $$;

CREATE FUNCTION cv.candidate_write_v1(op text,target uuid,expected integer,purpose uuid,key uuid,body jsonb,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; c cv.candidate_context; old_scope cv.privacy_scope;
 s cv.privacy_scope; prior cv.candidate_command; digest cv.digest; person uuid; scope uuid;
 contact uuid; v cv.policy_version; name text; value text; maximum integer; retention integer;
 expiry timestamptz; reason text; before_record jsonb; changed_record jsonb; pin uuid; kind text;
BEGIN
 a:=cv.candidate_authorize(purpose); t:=(a->>'tenant_id')::uuid; u:=(a->>'user_id')::uuid;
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
 digest:=cv.canonical_digest_v1(jsonb_build_object('definition','candidate-v1','op',op,'target',target,'expected',expected,'body',body));
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||u::text||purpose::text||key::text,0));
 SELECT * INTO prior FROM cv.candidate_command WHERE (tenant_id,actor_id,purpose_id,operation_key)=(t,u,purpose,key);
 IF FOUND THEN
  IF prior.payload_digest<>digest OR prior.operation<>op THEN
   RAISE EXCEPTION 'CANDIDATE_IDEMPOTENCY_CONFLICT' USING ERRCODE='P1105'; END IF;
  c:=cv.candidate_context_guard(t,purpose,prior.candidate_id,false);
  RETURN jsonb_build_object('candidate',cv.candidate_read_record(c),'replayed',true);
 END IF;
 IF op<>'create' THEN
  SELECT * INTO c FROM cv.candidate_context WHERE (tenant_id,candidate_id,purpose_id)=(t,target,purpose) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
  SELECT * INTO old_scope FROM cv.privacy_scope WHERE (tenant_id,id)=(t,c.scope_id) FOR UPDATE;
  IF c.revision<>expected THEN RAISE EXCEPTION 'CANDIDATE_REVISION_CONFLICT' USING ERRCODE='P1103'; END IF;
  IF NOT cv.authority_policies_live(t,to_jsonb(old_scope),clock_timestamp()) OR old_scope.revoked_at IS NOT NULL
  OR old_scope.consent_expires_at<=clock_timestamp() THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102'; END IF;
  IF (op IN ('edit','archive') AND c.archived_at IS NOT NULL)
  OR (op='restore' AND c.archived_at IS NULL) THEN
   RAISE EXCEPTION 'CANDIDATE_LIFECYCLE_CONFLICT' USING ERRCODE='P1109'; END IF;
  before_record:=cv.candidate_record(c); person:=target;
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
   OR NOT coalesce(v.definition->'candidate_purpose_ids' @> jsonb_build_array(purpose::text),false)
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
  VALUES(t,scope,person,purpose,gen_random_uuid(),(body->>'source_policy_id')::uuid,(body->>'consent_policy_id')::uuid,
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
   INSERT INTO cv.candidate_context VALUES(t,person,purpose,scope,1,NULL) RETURNING * INTO c;
   reason:='staff_entry';
  ELSE
   UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE (tenant_id,id)=(t,c.scope_id);
   UPDATE cv.candidate_context SET scope_id=scope,revision=revision+1 WHERE
    (tenant_id,candidate_id,purpose_id)=(t,person,purpose) RETURNING * INTO c;
   reason:=body->>'correction_reason';
  END IF;
  PERFORM cv.candidate_obligation(t,scope,true,false);
 ELSE
  scope:=c.scope_id; reason:=body->>'reason';
  IF op='restore' AND NOT EXISTS(SELECT 1 FROM cv.policy_version WHERE (tenant_id,id)=(t,old_scope.retention_policy_id)
   AND definition->'candidate_restore_allowed'='true'::jsonb) THEN
   RAISE EXCEPTION 'CANDIDATE_LIFECYCLE_CONFLICT' USING ERRCODE='P1109'; END IF;
  IF op='withdraw' THEN
   UPDATE cv.privacy_scope SET revoked_at=clock_timestamp() WHERE (tenant_id,id)=(t,scope);
  END IF;
  UPDATE cv.candidate_context SET revision=revision+1,archived_at=CASE WHEN op='archive' THEN clock_timestamp()
   WHEN op='restore' THEN NULL ELSE archived_at END WHERE
   (tenant_id,candidate_id,purpose_id)=(t,person,purpose) RETURNING * INTO c;
 END IF;
 changed_record:=cv.candidate_record(c);
 -- This immutable, scope-cascading event is the command's attributed audit;
 -- no unscoped personal receipt/hash survives privacy erasure.
 INSERT INTO cv.candidate_change VALUES(t,c.scope_id,person,purpose,c.revision,u,op,reason,
  (changed_record->>'privacy_epoch')::uuid,changed_record,clock_timestamp());
 INSERT INTO cv.candidate_command VALUES(t,c.scope_id,u,purpose,key,op,digest,person);
 RETURN jsonb_build_object('candidate',changed_record,'replayed',false);
END $$;

CREATE FUNCTION cv.candidate_person_allowed(t uuid,person uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE s record; BEGIN
 FOR s IN SELECT id FROM cv.privacy_scope WHERE tenant_id=t AND candidate_id=person LOOP
  IF cv.scope_allowed(t,s.id) THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
END $$;
REVOKE ALL ON FUNCTION cv.candidate_obligation(uuid,uuid,boolean,boolean),cv.candidate_validate_final(),
 cv.candidate_authorize(uuid),cv.candidate_policy_pins(cv.privacy_scope),
 cv.candidate_read_cap(uuid,uuid,integer,text),
 cv.candidate_context_guard(uuid,uuid,uuid,boolean),cv.candidate_record(cv.candidate_context),
 cv.candidate_read_record(cv.candidate_context),
 cv.candidate_get_v1(uuid,uuid),cv.candidate_page_v1(uuid,uuid,text,boolean,integer,jsonb),
 cv.candidate_history_v1(uuid,uuid,integer,integer),cv.candidate_duplicates_v1(uuid,uuid,integer),
 cv.candidate_metadata_v1(uuid,uuid,integer),cv.candidate_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb),
 cv.candidate_person_allowed(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cv.candidate_get_v1(uuid,uuid),cv.candidate_page_v1(uuid,uuid,text,boolean,integer,jsonb),
 cv.candidate_history_v1(uuid,uuid,integer,integer),cv.candidate_duplicates_v1(uuid,uuid,integer),
 cv.candidate_metadata_v1(uuid,uuid,integer),cv.candidate_write_v1(text,uuid,integer,uuid,uuid,jsonb,jsonb),
 cv.candidate_person_allowed(uuid,uuid) TO cv_runtime;
RESET ROLE;
DROP POLICY staff ON cv.candidate;
CREATE POLICY staff ON cv.candidate TO cv_runtime USING(cv.candidate_person_allowed(tenant_id,id));
DO $$ DECLARE r record; cols text; BEGIN
 FOR r IN SELECT c.oid,c.conname,c.conrelid::regclass AS relation,c.conkey FROM pg_constraint c
 WHERE c.contype='f' AND c.conrelid IN ('cv.candidate_context'::regclass,'cv.candidate_assertion'::regclass,
 'cv.candidate_normalization'::regclass,'cv.candidate_change'::regclass,'cv.candidate_command'::regclass)
 AND NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid=c.conrelid AND i.indisvalid
 AND (i.indkey::smallint[])[0:cardinality(c.conkey)-1]=c.conkey) LOOP
  SELECT string_agg(quote_ident(a.attname),',' ORDER BY x.ordinality) INTO cols
  FROM unnest(r.conkey) WITH ORDINALITY x(attnum,ordinality)
  JOIN pg_attribute a ON a.attrelid=r.relation AND a.attnum=x.attnum;
  EXECUTE format('CREATE INDEX %I ON %s(%s)','fk_'||substr(md5(r.conname||r.relation::text),1,20),r.relation,cols);
 END LOOP;
END $$;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
