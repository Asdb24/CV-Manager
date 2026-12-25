-- Empty developer lifecycle only; env.py forbids downgrading a populated database.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

DROP FUNCTION cv.candidate_only_in_companies_v1(uuid,uuid[]),
 cv.company_delete_v2(uuid,integer,integer,integer,uuid),
 cv.company_delete_preview_v1(uuid[]),
 cv.company_purge_unsupported_positions_v1(uuid,uuid[]);

CREATE FUNCTION cv.company_delete_v1(target uuid,expected integer,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; old cv.company; fingerprint cv.digest; prior uuid;
BEGIN
 a:=cv.staff_require_v2('staff.manage'); t:=(a->>'tenant_id')::uuid;
 IF target IS NULL OR expected IS NULL OR expected<1 OR key IS NULL THEN
  RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(target,expected));
 prior:=cv.phase12_command_begin_v1('company.delete',key,fingerprint);
 IF prior IS NOT NULL THEN RETURN jsonb_build_object('id',prior,'replayed',true); END IF;
 SELECT * INTO old FROM cv.company WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_NOT_FOUND' USING ERRCODE='P0708'; END IF;
 IF old.revision<>expected THEN RAISE EXCEPTION 'COMPANY_REVISION_CONFLICT' USING ERRCODE='P0703'; END IF;
 IF EXISTS(SELECT 1 FROM cv.position WHERE (tenant_id,company_id)=(t,target)) THEN
  RAISE EXCEPTION 'COMPANY_HAS_POSITIONS' USING ERRCODE='P0711';
 END IF;
 DELETE FROM cv.company WHERE (tenant_id,id)=(t,target);
 PERFORM cv.command_finish_v2('company.delete',key,fingerprint,NULL,target);
 RETURN jsonb_build_object('id',target,'replayed',false);
END $$;

REVOKE ALL ON FUNCTION cv.company_delete_v1(uuid,integer,uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.company_delete_v1(uuid,integer,uuid) TO cv_runtime;

CREATE OR REPLACE FUNCTION cv.immutable_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF TG_OP='DELETE' AND current_user='cv_guard' AND EXISTS(SELECT 1 FROM cv.erasure_context c
 WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
 AND c.tenant_id=(to_jsonb(OLD)->>'tenant_id')::uuid AND c.scope_id=(to_jsonb(OLD)->>'scope_id')::uuid)
 THEN RETURN OLD; END IF;
 RAISE EXCEPTION 'IMMUTABLE_HISTORY' USING ERRCODE='23514';
END $$;

RESET ROLE;

REVOKE DELETE ON
 cv.position_change,
 cv.job_source_version,
 cv.recommendation_policy_version,
 cv.rubric_definition,
 cv.rubric_source_reference,
 cv.rubric_engine_activation,
 cv.rubric_change,
 cv.screening_run
 FROM cv_guard;

DROP TABLE cv.company_purge_context;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
