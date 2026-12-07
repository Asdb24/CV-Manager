-- Erasure for admins. cv.erase_scope (0040) already removes one privacy scope with everything
-- in it (contacts, applications, documents, facts, assessments, AI proposals, screening items,
-- fairness checks...), and storage maintenance (0043) then deletes the scope's files and marks
-- the request verified. Nothing reached them from the API. This revision adds the way in:
--
-- * erasure_due_v1: the candidates whose consent has expired or been withdrawn. The owner chose
--   (2026-12-08) that an admin reviews this list and erases after confirmation; nothing is
--   purged automatically. The list names no person: once consent ends, contact details are
--   closed (candidate_read_record_v2), so a row carries the candidate id, when consent ended,
--   and the positions applied for.
-- * candidate_erase_v1: erases every privacy scope of one candidate (a person may hold several
--   after a consent renewal) through erase_scope, under the same admin and erasure-policy
--   rules. A resent request finds no scope left and is told CANDIDATE_NOT_FOUND.
-- * erasure_status_v1: where given erasure requests stand (files_pending until storage
--   maintenance has deleted their files, then verified).
GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.erasure_due_v1(cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid;
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'ERASURE_INPUT_INVALID' USING ERRCODE='P1961';
 END IF;
 RETURN jsonb_build_object(
  'items',coalesce((SELECT jsonb_agg(d.item ORDER BY d.n) FROM (
   SELECT row_number() OVER (ORDER BY coalesce(s.revoked_at,s.consent_expires_at),p.candidate_id) n,
    jsonb_build_object('candidate_id',p.candidate_id,
     'consent_status',CASE WHEN s.revoked_at IS NOT NULL THEN 'withdrawn' ELSE 'expired' END,
     'consent_ended_at',coalesce(s.revoked_at,s.consent_expires_at),
     'applications',(SELECT count(*) FROM cv.application x
      WHERE (x.tenant_id,x.candidate_id)=(t,p.candidate_id)),
     'positions',coalesce((SELECT jsonb_agg(q.title ORDER BY q.title) FROM (
       SELECT DISTINCT y.title FROM cv.application x JOIN cv.position y
       ON (y.tenant_id,y.id)=(x.tenant_id,x.position_id)
       WHERE (x.tenant_id,x.candidate_id)=(t,p.candidate_id)) q),'[]'::jsonb),
     'erasure_allowed',coalesce((SELECT v.definition->'candidate_erasure_allowed'='true'::jsonb
      FROM cv.policy_version v WHERE (v.tenant_id,v.id)=(t,s.erasure_policy_id)),false)) item
   FROM cv.candidate_profile_v2 p JOIN cv.privacy_scope s
    ON (s.tenant_id,s.id)=(p.tenant_id,p.current_scope_id)
   WHERE p.tenant_id=t AND (s.revoked_at IS NOT NULL OR s.consent_expires_at<=clock_timestamp())
   ORDER BY coalesce(s.revoked_at,s.consent_expires_at),p.candidate_id LIMIT cap) d),'[]'::jsonb),
  'files_pending',(SELECT count(*) FROM cv.erasure_request r
   WHERE r.tenant_id=t AND r.status='files_pending'));
END $$;

CREATE FUNCTION cv.candidate_erase_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; scope uuid; request uuid; requests jsonb:='[]'::jsonb;
BEGIN
 a:=cv.staff_require_v2('staff.manage');t:=(a->>'tenant_id')::uuid;
 IF target IS NULL THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 -- One erasure of a person at a time.
 PERFORM 1 FROM cv.candidate WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108'; END IF;
 FOR scope IN SELECT s.id FROM cv.privacy_scope s
  WHERE (s.tenant_id,s.candidate_id)=(t,target) ORDER BY s.id
 LOOP
  request:=gen_random_uuid();
  PERFORM cv.erase_scope(scope,request);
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
 cv.erasure_status_v1(uuid[]) FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.erasure_due_v1(integer),cv.candidate_erase_v1(uuid),
 cv.erasure_status_v1(uuid[]) TO cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
