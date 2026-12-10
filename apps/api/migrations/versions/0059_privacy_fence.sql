-- The privacy fence: what a restored copy of the database must never bring back (DAT-007).
--
-- A backup made before an erasure holds the erased person. cv.privacy_fence keeps one row per
-- erasure, consent withdrawal and policy revocation, with ids and a time only: no name, no
-- contact, no file key, no content. The standalone runtime copies these rows into a journal
-- file outside the database (cv_api.standalone.journal); the two copies are merged both ways,
-- so either can be rebuilt from the other, and the journal is replayed onto a restored copy
-- before it opens.
--
-- * erasure: written when an erasure request is made, keyed by the erased scope. The scope id
--   must be kept here: erasure_request.scope_id is set to NULL when the scope goes.
-- * withdrawal: written at commit when a candidate's current scope loses its consent. A
--   contact correction also sets revoked_at, on the old scope, but moves current_scope_id to a
--   new one in the same transaction; only a scope that is still some profile's current scope
--   at commit was withdrawn. The withdrawal is then fenced for every scope of the person, so
--   a copy made before a correction, whose current scope is the old one, loses it as well.
--   Revoking an intake scope that no candidate holds is not fenced.
-- * policy_revocation: written when a policy version is revoked.
--
-- Each trigger also sends a notification on channel cv_privacy_fence, delivered at commit, so
-- the running application writes the journal at once instead of at its next minute's pass.
--
-- privacy_fence_replay_v1 applies one journal record to this database, for the cluster
-- superuser only: it writes the fence row even when the subject is absent here, so the
-- database keeps the record after the file is lost, then erases the scope, withdraws the
-- consent or revokes the policy if this copy still has it. It returns the file keys the
-- caller must remove from the document store.
ALTER TABLE cv.erasure_request ADD COLUMN replayed_at timestamptz;
-- No foreign key: a row must outlive the scope, the policy and even the agency it names.
CREATE TABLE cv.privacy_fence (
 kind text NOT NULL CHECK (kind IN ('erasure','withdrawal','policy_revocation')),
 tenant_id uuid NOT NULL, subject_id uuid NOT NULL, at timestamptz NOT NULL CHECK (isfinite(at)),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (kind,tenant_id,subject_id)
);
ALTER TABLE cv.privacy_fence ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
CREATE POLICY guard ON cv.privacy_fence TO cv_guard USING (true) WITH CHECK (true);
-- Nothing for cv_runtime, cv_public or cv_probe; nobody updates or deletes a row.
GRANT SELECT,INSERT ON cv.privacy_fence TO cv_guard;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- What the database still knows. Erasures made before this revision left no scope id behind,
-- so they cannot be fenced; no backup made with the fence can hold those scopes, and the copy
-- made before this upgrade is newer than them too.
-- A withdrawn current scope, and with it every other scope of the same person (as the trigger
-- below does).
INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
 SELECT 'withdrawal',o.tenant_id,o.id,s.revoked_at FROM cv.privacy_scope s
 JOIN cv.candidate_profile_v2 p ON (p.tenant_id,p.current_scope_id)=(s.tenant_id,s.id)
 JOIN cv.privacy_scope o ON o.tenant_id=s.tenant_id AND o.candidate_id=p.candidate_id
 WHERE s.revoked_at IS NOT NULL
 ON CONFLICT DO NOTHING;
INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
 SELECT 'policy_revocation',r.tenant_id,r.policy_id,r.revoked_at FROM cv.policy_revocation r;

CREATE FUNCTION cv.privacy_fence_erasure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF NEW.scope_id IS NOT NULL THEN
  INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
  VALUES('erasure',NEW.tenant_id,NEW.scope_id,NEW.requested_at) ON CONFLICT DO NOTHING;
  PERFORM pg_notify('cv_privacy_fence','');
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION cv.privacy_fence_withdrawal_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 -- Runs at commit (a deferred trigger), so a correction has already moved the profile on.
 IF EXISTS (SELECT 1 FROM cv.privacy_scope s JOIN cv.candidate_profile_v2 p
   ON (p.tenant_id,p.current_scope_id)=(s.tenant_id,s.id)
   WHERE (s.tenant_id,s.id)=(NEW.tenant_id,NEW.id) AND s.revoked_at IS NOT NULL) THEN
  INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
  VALUES('withdrawal',NEW.tenant_id,NEW.id,NEW.revoked_at) ON CONFLICT DO NOTHING;
  -- The person withdrew, not one scope: an older copy may still have an earlier scope as
  -- current (before a contact correction), and it must lose its consent too.
  INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
  SELECT 'withdrawal',o.tenant_id,o.id,NEW.revoked_at FROM cv.privacy_scope o
  WHERE o.tenant_id=NEW.tenant_id AND o.candidate_id=NEW.candidate_id AND o.id<>NEW.id
  ON CONFLICT DO NOTHING;
  PERFORM pg_notify('cv_privacy_fence','');
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION cv.privacy_fence_policy_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
 VALUES('policy_revocation',NEW.tenant_id,NEW.policy_id,NEW.revoked_at) ON CONFLICT DO NOTHING;
 PERFORM pg_notify('cv_privacy_fence','');
 RETURN NULL;
END $$;

-- One journal record onto this database. Returns the keys (32 hex) of the files the caller
-- removes from the document store: those of an erased scope, otherwise none.
CREATE FUNCTION cv.privacy_fence_replay_v1(k text,t uuid,subject uuid,instant timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor uuid; request uuid; keys jsonb:='[]'::jsonb; s cv.privacy_scope;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=session_user AND rolsuper) THEN
  RAISE EXCEPTION 'ERASURE_REPLAY_DENIED' USING ERRCODE='42501'; END IF;
 IF k IS NULL OR k NOT IN ('erasure','withdrawal','policy_revocation')
  OR t IS NULL OR subject IS NULL OR instant IS NULL OR NOT isfinite(instant) THEN
  RAISE EXCEPTION 'ERASURE_REPLAY_INVALID' USING ERRCODE='22023'; END IF;
 -- The fence row first, even when the subject is absent here: this database must keep the
 -- record after the journal file is lost.
 INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at) VALUES(k,t,subject,instant)
  ON CONFLICT DO NOTHING;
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

REVOKE ALL ON FUNCTION cv.privacy_fence_replay_v1(text,uuid,uuid,timestamptz),
 cv.privacy_fence_erasure_v1(),cv.privacy_fence_withdrawal_v1(),cv.privacy_fence_policy_v1()
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
RESET ROLE;

CREATE TRIGGER privacy_fence_erasure AFTER INSERT ON cv.erasure_request
 FOR EACH ROW EXECUTE FUNCTION cv.privacy_fence_erasure_v1();
CREATE CONSTRAINT TRIGGER privacy_fence_withdrawal AFTER UPDATE OF revoked_at ON cv.privacy_scope
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
 WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL)
 EXECUTE FUNCTION cv.privacy_fence_withdrawal_v1();
CREATE TRIGGER privacy_fence_policy AFTER INSERT ON cv.policy_revocation
 FOR EACH ROW EXECUTE FUNCTION cv.privacy_fence_policy_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
