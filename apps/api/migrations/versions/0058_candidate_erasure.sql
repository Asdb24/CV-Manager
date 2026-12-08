-- Erasure for admins. cv.erase_scope (0040) already removes one privacy scope with everything
-- in it (contacts, applications, documents, facts, assessments, AI proposals, screening items,
-- fairness checks...), and storage maintenance (0043) then deletes the scope's files and marks
-- the request verified. Nothing reached them from the API. This revision adds the way in:
--
-- * erasure_due_v1: the candidates whose consent has expired or been withdrawn, or whose pinned
--   policies are no longer live (staff cannot open any of them any more). The owner chose
--   (2026-12-08) that an admin reviews this list and erases after confirmation; nothing is
--   purged automatically. The list names no person: once consent ends, contact details are
--   closed (candidate_read_record_v2), so a row carries the candidate id, when consent ended,
--   and the positions applied for.
-- * candidate_erase_v1: erases every privacy scope of one candidate (a person may hold several
--   after a consent renewal), the way erase_scope erases one. A resent request finds no scope
--   left and is told CANDIDATE_NOT_FOUND.
-- * Erasure authority no longer lapses with the erasure policy. A scope pins one erasure
--   policy version for life, and a policy version always has an end date; until now an erasure
--   needed that version to be live (erase_scope, the final_erasure trigger and the transaction
--   validator), so the data of exactly the people whose consent ended longest ago could not be
--   erased at all. An expired or revoked policy stops new data being taken under it; it must
--   not keep old data from being deleted. erasure_authority_v1 therefore asks only that the
--   pinned version is an erasure policy that had come into force; an admin is still required,
--   and a candidate scope still needs a policy whose definition allows candidate erasure
--   (storage_require_candidate_erasure_v1, 0043). erase_scope itself is unchanged.
-- * Any current admin may finish an erasure whose files are still pending; the commit-time
--   check asked for the admin who made the request (see final_erasure_check below).
-- * erasure_status_v1: where given erasure requests stand (files_pending until storage
--   maintenance has deleted their files, then verified).
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- The pinned erasure policy version authorizes an erasure once it has come into force,
-- whether or not it has since expired or been revoked.
CREATE FUNCTION cv.erasure_authority_v1(t uuid,p uuid,instant timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT EXISTS(SELECT 1 FROM cv.policy_version v
  WHERE (v.tenant_id,v.id,v.kind)=(t,p,'erasure') AND v.activated_at<=instant)
$$;

-- 0010's check with erasure_authority_v1 in place of policy_live, and with the two events told
-- apart. A new request must still belong to the admin acting at commit. An update is storage
-- maintenance recording that the request's files are gone (storage_maintenance_finish_v1,
-- 0043), which any current admin may finish: 0010 asked for the original requester there too,
-- so after an erasure left files pending, another admin's maintenance deleted the files on disk
-- and then lost its receipts at commit, for as long as the requester stayed away (for ever, once
-- that account was disabled). Who asked stays on the request (actor_id may not change) and who
-- deleted each file is on erasure_file.storage_deleted_by.
CREATE OR REPLACE FUNCTION cv.final_erasure_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF session_user='cv_runtime' THEN
  IF TG_OP='UPDATE' AND NEW.actor_id IS DISTINCT FROM OLD.actor_id THEN
   RAISE EXCEPTION 'ERASURE_AUTH_REVOKED' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM cv.current_authority() a
  WHERE (a.tenant_id,a.role)=(NEW.tenant_id,'admin')
  AND (TG_OP='UPDATE' OR a.user_id=NEW.actor_id))
  OR NOT cv.erasure_authority_v1(NEW.tenant_id,NEW.erasure_policy_id,statement_timestamp()) THEN
   RAISE EXCEPTION 'ERASURE_AUTH_REVOKED' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NULL;
END $$;

-- 0040's validator with erasure_authority_v1 in place of policy_live_at for an erasure
-- obligation; every other line is unchanged.
CREATE OR REPLACE FUNCTION cv.validate_pre_candidate_transaction() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE o record; context cv.transaction_context; s cv.privacy_scope; p cv.publication;
 i cv.intake; g cv.public_upload_grant; instant timestamptz; staff_role text; cap integer;
BEGIN
 IF session_user NOT IN ('cv_runtime','cv_public') THEN
  RAISE EXCEPTION 'TRANSACTION_ROLE_INVALID' USING ERRCODE='42501'; END IF;
 PERFORM cv.ensure_obligations();
 IF session_user='cv_runtime' THEN
  SELECT * INTO context FROM cv.transaction_context WHERE backend_pid=pg_backend_pid()
  AND transaction_id=pg_current_xact_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM cv.staff_session ss JOIN cv.membership m
  ON (m.tenant_id,m.user_id)=(ss.tenant_id,ss.user_id)
  JOIN cv.staff_user u ON (u.tenant_id,u.id)=(m.tenant_id,m.user_id)
  WHERE (ss.tenant_id,ss.id,ss.user_id)=(context.tenant_id,context.session_id,context.user_id)
  FOR SHARE OF ss,m,u;
 END IF;
 -- Acquire every potentially blocking lock before taking the validation clock.
 FOR o IN SELECT * FROM pg_temp.cv_authority_obligations ORDER BY kind,tenant_id,subject_id LOOP
  IF o.backend_pid<>pg_backend_pid() OR o.transaction_id<>pg_current_xact_id() THEN
   RAISE EXCEPTION 'TRANSACTION_STATE_INVALID' USING ERRCODE='42501'; END IF;
  IF o.kind='scope' THEN
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.subject_id) FOR SHARE;
   PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(s));
  ELSIF o.kind='erasure' THEN
   PERFORM 1 FROM cv.policy_version WHERE (tenant_id,id)=(o.tenant_id,o.subject_id) FOR SHARE;
  ELSE
   SELECT * INTO i FROM cv.intake WHERE (tenant_id,receipt)=(o.tenant_id,o.subject_id) FOR SHARE;
   SELECT * INTO p FROM cv.publication WHERE (tenant_id,id)=(i.tenant_id,i.publication_id) FOR SHARE;
   PERFORM 1 FROM cv.position j JOIN cv.company c ON (c.tenant_id,c.id)=(j.tenant_id,j.company_id)
    WHERE (j.tenant_id,j.id)=(p.tenant_id,p.position_id) FOR SHARE OF j,c;
   PERFORM 1 FROM cv.privacy_scope WHERE (tenant_id,id)=(i.tenant_id,i.scope_id) FOR SHARE;
   PERFORM 1 FROM cv.public_upload_grant WHERE (tenant_id,id)=(i.tenant_id,i.upload_grant_id) FOR SHARE;
   PERFORM cv.lock_authority_policies(o.tenant_id,to_jsonb(p));
  END IF;
 END LOOP;
 instant:=clock_timestamp();
 IF session_user='cv_runtime' THEN
  SELECT m.role INTO staff_role FROM cv.staff_session ss JOIN cv.membership m
  ON (m.tenant_id,m.user_id)=(ss.tenant_id,ss.user_id)
  JOIN cv.staff_user u ON (u.tenant_id,u.id)=(m.tenant_id,m.user_id)
  WHERE (ss.tenant_id,ss.id,ss.user_id)=(context.tenant_id,context.session_id,context.user_id)
  AND ss.revoked_at IS NULL AND ss.expires_at>instant AND m.active AND u.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'AUTH_REVOKED' USING ERRCODE='42501'; END IF;
 END IF;
 FOR o IN SELECT * FROM pg_temp.cv_authority_obligations ORDER BY kind,tenant_id,subject_id LOOP
  IF o.kind<>'public' AND (session_user<>'cv_runtime' OR
    (o.tenant_id,o.actor_id) IS DISTINCT FROM (context.tenant_id,context.user_id)) THEN
   RAISE EXCEPTION 'AUTH_REVOKED' USING ERRCODE='42501'; END IF;
  IF o.kind='scope' THEN
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(o.tenant_id,o.subject_id);
   IF NOT FOUND OR s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
   OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(s),instant) THEN
    RAISE EXCEPTION 'SCOPE_DENIED' USING ERRCODE='42501'; END IF;
  ELSIF o.kind='purpose' THEN
   RAISE EXCEPTION 'RETIRED_AUTHORITY_CONTEXT' USING ERRCODE='42501';
  ELSIF o.kind='erasure' THEN
   IF staff_role<>'admin' OR NOT cv.erasure_authority_v1(o.tenant_id,o.subject_id,instant) THEN
    RAISE EXCEPTION 'ERASURE_AUTH_REVOKED' USING ERRCODE='42501'; END IF;
  ELSE
   IF session_user<>'cv_public' THEN RAISE EXCEPTION 'TRANSACTION_ROLE_INVALID' USING ERRCODE='42501'; END IF;
   SELECT * INTO i FROM cv.intake WHERE (tenant_id,receipt)=(o.tenant_id,o.subject_id);
   SELECT * INTO p FROM cv.publication WHERE (tenant_id,id)=(i.tenant_id,i.publication_id);
   SELECT * INTO s FROM cv.privacy_scope WHERE (tenant_id,id)=(i.tenant_id,i.scope_id);
   SELECT * INTO g FROM cv.public_upload_grant WHERE (tenant_id,id)=(i.tenant_id,i.upload_grant_id);
   SELECT (definition->>'public_submission_quota')::integer INTO cap
    FROM cv.policy_version WHERE (tenant_id,id)=(p.tenant_id,p.resource_policy_id);
   IF p.id IS NULL OR s.id IS NULL OR g.id IS NULL OR p.state<>'published'
   OR p.snapshot_id IS DISTINCT FROM i.snapshot_id OR p.expires_at<=instant OR g.expires_at<=instant
   OR s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
   OR NOT cv.authority_policies_live(o.tenant_id,to_jsonb(p),instant)
   OR cap IS NULL OR cap<=0 OR (SELECT count(*) FROM cv.intake
    WHERE (tenant_id,publication_id)=(p.tenant_id,p.id))>cap
   OR NOT EXISTS(SELECT 1 FROM cv.position j JOIN cv.company c
    ON (c.tenant_id,c.id)=(j.tenant_id,j.company_id)
    WHERE (j.tenant_id,j.id)=(p.tenant_id,p.position_id) AND j.removed_at IS NULL AND c.removed_at IS NULL) THEN
    RAISE EXCEPTION 'INTAKE_UNAVAILABLE' USING ERRCODE='42501'; END IF;
  END IF;
 END LOOP;
END $$;

CREATE FUNCTION cv.erasure_due_v1(cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; instant timestamptz:=clock_timestamp();
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 -- Due: consent withdrawn or expired, or a pinned policy no longer live. In each case staff
 -- can no longer open the record (candidate_profile_guard_v2), so only erasure is left.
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
      FROM cv.policy_version v WHERE (v.tenant_id,v.id)=(t,d0.erasure_policy_id)),false)) item
   FROM (SELECT p.candidate_id,s.erasure_policy_id,
     CASE WHEN s.revoked_at IS NOT NULL THEN 'withdrawn'
      WHEN s.consent_expires_at<=instant THEN 'expired' ELSE 'policy_ended' END state,
     CASE WHEN s.revoked_at IS NOT NULL THEN s.revoked_at
      WHEN s.consent_expires_at<=instant THEN s.consent_expires_at END ended
    FROM cv.candidate_profile_v2 p JOIN cv.privacy_scope s
     ON (s.tenant_id,s.id)=(p.tenant_id,p.current_scope_id)
    WHERE p.tenant_id=t AND (s.revoked_at IS NOT NULL OR s.consent_expires_at<=instant
     OR NOT cv.authority_policies_live(t,to_jsonb(s),instant))
    ORDER BY 4 NULLS LAST,1 LIMIT cap) d0) d),'[]'::jsonb),
  'files_pending',(SELECT count(*) FROM cv.erasure_request r
   WHERE r.tenant_id=t AND r.status='files_pending'));
END $$;

CREATE FUNCTION cv.candidate_erase_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; scope uuid; request uuid; requests jsonb:='[]'::jsonb;
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF target IS NULL THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 -- One erasure of a person at a time.
 PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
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

CREATE FUNCTION cv.erasure_status_v1(requests uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid;
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;
 IF requests IS NULL OR cardinality(requests) NOT BETWEEN 1 AND 100 THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'status',r.status) ORDER BY r.id)
  FROM cv.erasure_request r WHERE r.tenant_id=t AND r.id=ANY(requests)),'[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION cv.erasure_due_v1(integer),cv.candidate_erase_v1(uuid),
 cv.erasure_status_v1(uuid[]),cv.erasure_authority_v1(uuid,uuid,timestamptz)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.erasure_due_v1(integer),cv.candidate_erase_v1(uuid),
 cv.erasure_status_v1(uuid[]) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
