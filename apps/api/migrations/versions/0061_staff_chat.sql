-- The message box between staff and the administrators, and the centre's announcements
-- (approved by the owner on 15/12/2026; one machine, offline).
--
-- Each staff member (role recruiter) has at most one thread with the administrators, made
-- when its first message is sent, never when a list is read. Staff read and write their own
-- thread only; an administrator (support.manage) reads and answers every thread. A message is
-- text only, 1 to 2000 characters, and is never edited. It may point at one application the
-- sender can open now; the message then also lives in that application's privacy scope, so
-- every erasure path (cv.erase_scope, cv.candidate_erase_v1, cv.privacy_fence_replay_v1, all
-- of which delete the scope) removes it with the scope. Which application it points at, and
-- the candidate's name, are worked out for each reader when it is read: a reader who cannot
-- open the application now learns only that it is unavailable. An administrator may delete a
-- message; the deletion leaves an audit entry (who, what, the message id) and no text, and
-- keeps the sender's idempotency key (cv.support_deleted_key) so a retry cannot bring it back.
--
-- An announcement is written by an administrator (announcement.manage) for every account of
-- the centre. Everyone reads it and marks it read; administrators see who has read it,
-- archive it (staff no longer see it) or delete it, again with an audit entry and no text.
--
-- Unread counts: a thread numbers its messages (seq) under the thread row's lock, and each
-- reader keeps the number it has read up to (cv.support_thread_read). The reader says which
-- number it has seen, so a message that arrives while the thread is marked read stays unread.
--
-- Neither text goes to the AI, a report or a log. Backups are not encrypted (the owner's
-- decision of 09/12), so a backup holds these texts as it holds the CVs.
--
-- An administrator's delete is fenced like an erasure (the owner's decision of 15/12): in the
-- same transaction it writes a cv.privacy_fence row (0059) of kind message_deletion or
-- announcement_deletion, with the deleted row's id and the time only, and notifies
-- cv_privacy_fence, so the standalone runtime copies it to the journal. Restoring a copy made
-- before the delete replays it through cv.privacy_fence_replay_v1, which deletes the row again
-- if the copy holds it (an announcement with who read it) and keeps the sender's key in
-- support_deleted_key, so a retry of the original request is refused there too.

CREATE TABLE cv.support_thread (
 tenant_id uuid NOT NULL, id uuid NOT NULL,
 -- The staff member whose thread this is.
 staff_user_id uuid NOT NULL,
 -- The number of the newest message; the next one gets last_seq+1.
 last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,id),
 UNIQUE (tenant_id,staff_user_id),
 FOREIGN KEY (tenant_id,staff_user_id) REFERENCES cv.membership(tenant_id,user_id)
);

CREATE TABLE cv.support_message (
 tenant_id uuid NOT NULL, id uuid NOT NULL, thread_id uuid NOT NULL,
 seq bigint NOT NULL CHECK (seq>0),
 author_id uuid NOT NULL,
 body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000
  AND btrim(body,E' \n\t')<>'' AND translate(body,E'\n\t','') !~ '[[:cntrl:]]'),
 -- The sender's idempotency key and the digest of what it sent with it: a resent request gets
 -- the stored message back. Both go with the message.
 client_key uuid NOT NULL, request_digest cv.digest NOT NULL,
 -- The application the message points at, in that application's privacy scope: erasing the
 -- scope erases the message.
 scope_id uuid, application_id uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,id),
 UNIQUE (tenant_id,thread_id,seq),
 UNIQUE (tenant_id,author_id,client_key),
 CHECK ((scope_id IS NULL)=(application_id IS NULL)),
 FOREIGN KEY (tenant_id,thread_id) REFERENCES cv.support_thread(tenant_id,id),
 FOREIGN KEY (tenant_id,author_id) REFERENCES cv.membership(tenant_id,user_id),
 FOREIGN KEY (tenant_id,scope_id) REFERENCES cv.privacy_scope(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,scope_id,application_id)
  REFERENCES cv.application(tenant_id,scope_id,id) ON DELETE CASCADE
);
-- An erasure's cascade finds the messages of a scope without reading the table.
CREATE INDEX support_message_reference ON cv.support_message(tenant_id,scope_id,application_id)
 WHERE scope_id IS NOT NULL;
-- Never edited. Deletes are not blocked: an administrator's delete and the erasure cascades.
CREATE TRIGGER immutable BEFORE UPDATE ON cv.support_message
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();

-- How far each reader of a thread has read: the staff member and each administrator.
CREATE TABLE cv.support_thread_read (
 tenant_id uuid NOT NULL, thread_id uuid NOT NULL, user_id uuid NOT NULL,
 read_seq bigint NOT NULL CHECK (read_seq>=0),
 read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,thread_id,user_id),
 FOREIGN KEY (tenant_id,thread_id) REFERENCES cv.support_thread(tenant_id,id),
 FOREIGN KEY (tenant_id,user_id) REFERENCES cv.membership(tenant_id,user_id)
);

CREATE TABLE cv.center_announcement (
 tenant_id uuid NOT NULL, id uuid NOT NULL,
 author_id uuid NOT NULL,
 title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160 AND title=btrim(title)
  AND title !~ '[[:cntrl:]]'),
 body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000
  AND btrim(body,E' \n\t')<>'' AND translate(body,E'\n\t','') !~ '[[:cntrl:]]'),
 -- As on support_message.
 client_key uuid NOT NULL, request_digest cv.digest NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 archived_at timestamptz,
 PRIMARY KEY (tenant_id,id),
 UNIQUE (tenant_id,author_id,client_key),
 CHECK (archived_at IS NULL OR archived_at>=created_at),
 FOREIGN KEY (tenant_id,author_id) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE INDEX center_announcement_recent
 ON cv.center_announcement(tenant_id,created_at DESC,id DESC);

CREATE TABLE cv.center_announcement_read (
 tenant_id uuid NOT NULL, announcement_id uuid NOT NULL, user_id uuid NOT NULL,
 read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,announcement_id,user_id),
 FOREIGN KEY (tenant_id,announcement_id) REFERENCES cv.center_announcement(tenant_id,id)
  ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,user_id) REFERENCES cv.membership(tenant_id,user_id)
);

-- The sender's idempotency key of a message or announcement an administrator deleted, and no
-- text: a retry of the original request (its response lost) must not store the deleted text
-- again. An erased message leaves none: a retry pointing at the erased application is refused
-- by application_read_row_v1.
CREATE TABLE cv.support_deleted_key (
 tenant_id uuid NOT NULL, author_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('message','announcement')),
 client_key uuid NOT NULL,
 deleted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,author_id,kind,client_key),
 FOREIGN KEY (tenant_id,author_id) REFERENCES cv.membership(tenant_id,user_id)
);
CREATE TRIGGER immutable BEFORE UPDATE ON cv.support_deleted_key
 FOR EACH ROW EXECUTE FUNCTION cv.immutable_row();

DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['support_thread','support_message','support_thread_read',
  'center_announcement','center_announcement_read','support_deleted_key'] LOOP
  EXECUTE format('ALTER TABLE cv.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('ALTER TABLE cv.%I FORCE ROW LEVEL SECURITY',n);
  EXECUTE format('CREATE POLICY guard ON cv.%I TO cv_guard USING (true) WITH CHECK (true)',n);
  EXECUTE format('REVOKE ALL ON cv.%I FROM PUBLIC,cv_runtime,cv_public,cv_probe',n);
 END LOOP;
END $$;
GRANT SELECT,INSERT,UPDATE ON cv.support_thread TO cv_guard;
GRANT SELECT,INSERT,DELETE ON cv.support_message TO cv_guard;
GRANT SELECT,INSERT,UPDATE ON cv.support_thread_read TO cv_guard;
GRANT SELECT,INSERT,UPDATE,DELETE ON cv.center_announcement TO cv_guard;
GRANT SELECT,INSERT ON cv.center_announcement_read TO cv_guard;
GRANT SELECT,INSERT ON cv.support_deleted_key TO cv_guard;

-- 0059's fence kinds with an administrator's delete of a message or an announcement added.
ALTER TABLE cv.privacy_fence DROP CONSTRAINT privacy_fence_kind_check,
 ADD CONSTRAINT privacy_fence_kind_check CHECK (kind IN ('erasure','withdrawal',
  'policy_revocation','message_deletion','announcement_deletion'));

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- 0039's role permissions with the message box and the announcements added after the
-- existing ones; nothing existing changes.
CREATE OR REPLACE FUNCTION cv.staff_access() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE identity jsonb; business_permissions jsonb; permissions jsonb; choices jsonb;
 message_permissions jsonb;
BEGIN
 identity:=cv.auth_current();
 PERFORM cv.require_authority((identity->>'tenant_id')::uuid,false);
 IF identity->>'role' IS NULL OR identity->>'role' NOT IN ('admin','recruiter') THEN
  RAISE EXCEPTION 'AUTH_DENIED' USING ERRCODE='42501'; END IF;
 -- These role/capability definitions are versioned source invariants, not
 -- account identifiers, configuration defaults or client-selected authority.
 business_permissions:=jsonb_build_array('company.read','company.write',
  'position.read','position.write','candidate.read','candidate.write');
 -- 0061: every account has its thread with the administrators and reads the centre's
 -- announcements; an administrator also answers every thread (support.manage) and writes,
 -- archives and deletes announcements (announcement.manage).
 message_permissions:=jsonb_build_array('support.read','support.write','announcement.read');
 permissions:=business_permissions||message_permissions;
 choices:='[]'::jsonb;
 IF identity->>'role'='admin' THEN
  permissions:=jsonb_build_array('staff.manage')||business_permissions||message_permissions
   ||jsonb_build_array('support.manage','announcement.manage');
  choices:=jsonb_build_array(
   jsonb_build_object('value','admin','label','Quản trị'),
   jsonb_build_object('value','recruiter','label','Nhân viên tuyển dụng'));
 END IF;
 -- auth_bind/bind_session already hold the installation/session/member/user
 -- locks. auth_validate_transaction remains the fresh-clock final boundary;
 -- no purpose obligation or artificial grant is created by this metadata read.
 RETURN jsonb_build_object('identity',identity,'permissions',permissions,
  'assignable_roles',choices);
END $$;

-- 0040's command receipts with the administrators' message and announcement commands added.
CREATE OR REPLACE FUNCTION cv.command_begin_v2(op text,key uuid,payload cv.digest) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb;t uuid;u uuid;r cv.command_result_v2;permission text;BEGIN
 permission:=CASE split_part(op,'.',1) WHEN 'company' THEN 'company.write'
  WHEN 'position' THEN 'position.write' WHEN 'rubric' THEN 'position.write' WHEN 'candidate' THEN 'candidate.write'
  WHEN 'intake' THEN 'candidate.write' WHEN 'application' THEN 'candidate.write' WHEN 'extraction' THEN 'candidate.write' WHEN 'evaluation' THEN 'candidate.write'
  WHEN 'support' THEN 'support.manage' WHEN 'announcement' THEN 'announcement.manage' END;
 a:=cv.staff_require_v2(permission);t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF key IS NULL OR payload IS NULL THEN RAISE EXCEPTION 'INPUT_INVALID' USING ERRCODE='23514';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(t::text||u::text||op||key::text,0));
 SELECT * INTO r FROM cv.command_result_v2 WHERE (tenant_id,actor_id,operation,operation_key)=(t,u,op,key);
 IF FOUND THEN
  IF r.payload_digest<>payload THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='23514';END IF;
  RETURN r.result_id;
 END IF;
 IF EXISTS(SELECT 1 FROM cv.command_result WHERE (tenant_id,actor_id,operation,operation_key)=(t,u,op,key))
 OR (split_part(op,'.',1)='candidate' AND EXISTS(SELECT 1 FROM cv.candidate_command WHERE
  (tenant_id,actor_id,operation_key)=(t,u,key))) THEN
  RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';END IF;
 RETURN NULL;
END $$;

-- A thread changes only by numbering one more message.
CREATE FUNCTION cv.support_thread_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,cv AS $$
BEGIN
 IF (NEW.tenant_id,NEW.id,NEW.staff_user_id,NEW.created_at)
  IS DISTINCT FROM (OLD.tenant_id,OLD.id,OLD.staff_user_id,OLD.created_at)
 OR NEW.last_seq<=OLD.last_seq THEN
  RAISE EXCEPTION 'IMMUTABLE_HISTORY' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

-- An announcement changes only by being archived, once.
CREATE FUNCTION cv.center_announcement_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,cv AS $$
BEGIN
 IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL
 AND (to_jsonb(NEW)-'archived_at')=(to_jsonb(OLD)-'archived_at') THEN
  RETURN NEW;
 END IF;
 RAISE EXCEPTION 'IMMUTABLE_HISTORY' USING ERRCODE='23514';
END $$;

-- The caller, and `manager`: whether it answers every thread (support.manage) or reads and
-- writes its own only (support.<need>). Either way the permission is rechecked at commit.
CREATE FUNCTION cv.support_actor_v1(need text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE manager boolean; a jsonb;
BEGIN
 IF need IS NULL OR need NOT IN ('read','write') THEN
  RAISE EXCEPTION 'SUPPORT_INPUT_INVALID' USING ERRCODE='P1971';
 END IF;
 manager:=coalesce((cv.staff_access()->'permissions') ? 'support.manage',false);
 a:=cv.staff_require_v2(CASE WHEN manager THEN 'support.manage' ELSE 'support.'||need END);
 RETURN a||jsonb_build_object('manager',manager);
END $$;

-- The thread of `staff_user` as the caller may reach it. Staff reach their own thread only:
-- for them no other thread exists. Without a thread yet, the row is all null, or with
-- `creating` a new thread, locked; only an active staff member (role recruiter) may have one.
-- An existing thread is locked FOR UPDATE when `creating`, so its messages are numbered in turn.
CREATE FUNCTION cv.support_thread_v1(t uuid,u uuid,manager boolean,staff_user uuid,creating boolean)
RETURNS cv.support_thread LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE thr cv.support_thread;
BEGIN
 IF staff_user IS NULL OR manager IS NULL OR creating IS NULL THEN
  RAISE EXCEPTION 'SUPPORT_INPUT_INVALID' USING ERRCODE='P1971';
 END IF;
 IF NOT manager AND staff_user<>u THEN
  RAISE EXCEPTION 'SUPPORT_THREAD_NOT_FOUND' USING ERRCODE='P1972';
 END IF;
 IF creating THEN
  SELECT * INTO thr FROM cv.support_thread y WHERE (y.tenant_id,y.staff_user_id)=(t,staff_user)
  FOR UPDATE;
 ELSE
  SELECT * INTO thr FROM cv.support_thread y WHERE (y.tenant_id,y.staff_user_id)=(t,staff_user);
 END IF;
 IF FOUND THEN RETURN thr; END IF;
 IF NOT EXISTS(SELECT 1 FROM cv.membership mb
  JOIN cv.staff_user su ON (su.tenant_id,su.id)=(mb.tenant_id,mb.user_id)
  WHERE (mb.tenant_id,mb.user_id)=(t,staff_user) AND mb.role='recruiter' AND mb.active AND su.active)
 THEN
  RAISE EXCEPTION 'SUPPORT_THREAD_NOT_FOUND' USING ERRCODE='P1972';
 END IF;
 IF NOT creating THEN RETURN thr; END IF;
 INSERT INTO cv.support_thread(tenant_id,id,staff_user_id) VALUES(t,gen_random_uuid(),staff_user)
 ON CONFLICT (tenant_id,staff_user_id) DO NOTHING;
 SELECT * INTO STRICT thr FROM cv.support_thread y
 WHERE (y.tenant_id,y.staff_user_id)=(t,staff_user) FOR UPDATE;
 RETURN thr;
END $$;

-- The messages of a thread that `viewer` has not read: those from the other side (the staff
-- member's for an administrator, the administrators' for the staff member) after its mark.
CREATE FUNCTION cv.support_unread_v1(thr cv.support_thread,viewer uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT count(*)::integer FROM cv.support_message x
 WHERE (x.tenant_id,x.thread_id)=(thr.tenant_id,thr.id)
 AND x.seq>coalesce((SELECT r.read_seq FROM cv.support_thread_read r
  WHERE (r.tenant_id,r.thread_id,r.user_id)=(thr.tenant_id,thr.id,viewer)),0)
 AND (x.author_id=thr.staff_user_id)<>(viewer=thr.staff_user_id)
$$;

-- Matches cv_foundation.support_contracts.SupportThreadSummary.
CREATE FUNCTION cv.support_thread_record_v1(thr cv.support_thread,viewer uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('staff_user_id',thr.staff_user_id,'login_name',su.login_name,
  'active',mb.active AND su.active,'created_at',thr.created_at,'last_seq',thr.last_seq,
  'last_message_at',newest.created_at,
  'last_message_side',CASE WHEN newest.id IS NULL THEN NULL
   WHEN newest.author_id=thr.staff_user_id THEN 'staff' ELSE 'admin' END,
  'last_message_preview',left(newest.body,120),
  'read_seq',coalesce(r.read_seq,0),'unread',cv.support_unread_v1(thr,viewer))
 FROM cv.staff_user su JOIN cv.membership mb ON (mb.tenant_id,mb.user_id)=(su.tenant_id,su.id)
 LEFT JOIN LATERAL (SELECT x.id,x.author_id,x.body,x.created_at FROM cv.support_message x
  WHERE (x.tenant_id,x.thread_id)=(thr.tenant_id,thr.id) ORDER BY x.seq DESC LIMIT 1) newest ON true
 LEFT JOIN cv.support_thread_read r ON (r.tenant_id,r.thread_id,r.user_id)=(thr.tenant_id,thr.id,viewer)
 WHERE (su.tenant_id,su.id)=(thr.tenant_id,thr.staff_user_id)
$$;

-- Matches cv_foundation.support_contracts.SupportMessageRecord. The application a message
-- points at is shown as the reader may see it now: application_visible_v1 (which locks FOR
-- SHARE, so this function is VOLATILE, and registers the scope's consent check for commit);
-- then the name, read as the screening board reads it, with its consent checked at commit.
-- A reader who cannot open the application gets {"state": "unavailable"}: no id, no name.
CREATE FUNCTION cv.support_message_record_v1(msg cv.support_message,staff_user uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE app cv.application; pointer jsonb; name_scope uuid; shown text; position_title text;
 author text;
BEGIN
 IF msg.application_id IS NOT NULL THEN
  SELECT * INTO app FROM cv.application y
  WHERE (y.tenant_id,y.scope_id,y.id)=(msg.tenant_id,msg.scope_id,msg.application_id);
  IF FOUND AND cv.application_visible_v1(app) THEN
   SELECT coalesce(pr.current_scope_id,app.scope_id) INTO name_scope FROM (SELECT 1) one
   LEFT JOIN cv.candidate_profile_v2 pr ON (pr.tenant_id,pr.candidate_id)=(app.tenant_id,app.candidate_id);
   PERFORM cv.candidate_obligation(app.tenant_id,name_scope,true,false);
   SELECT c.display_name INTO shown FROM cv.candidate_assertion s
   JOIN cv.contact_revision c ON (c.tenant_id,c.scope_id,c.id)=(s.tenant_id,s.scope_id,s.contact_id)
   WHERE (s.tenant_id,s.scope_id)=(app.tenant_id,name_scope);
   SELECT p.title INTO position_title FROM cv.position p
   WHERE (p.tenant_id,p.id)=(app.tenant_id,app.position_id);
   pointer:=jsonb_build_object('state','visible','application_id',app.id,
    'candidate_id',app.candidate_id,'candidate_name',shown,'position_title',position_title);
  ELSE
   pointer:=jsonb_build_object('state','unavailable');
  END IF;
 END IF;
 SELECT su.login_name INTO author FROM cv.staff_user su
 WHERE (su.tenant_id,su.id)=(msg.tenant_id,msg.author_id);
 RETURN jsonb_build_object('id',msg.id,'seq',msg.seq,'author_id',msg.author_id,
  'author_login_name',author,
  'author_side',CASE WHEN msg.author_id=staff_user THEN 'staff' ELSE 'admin' END,
  'body',msg.body,'reference',pointer,'created_at',msg.created_at);
END $$;

-- The threads the caller reads: every thread for an administrator, its own (if any) for a
-- staff member; the most recent first. Reading the list never makes a thread.
CREATE FUNCTION cv.support_threads_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; manager boolean;
BEGIN
 a:=cv.support_actor_v1('read');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 manager:=(a->>'manager')::boolean;
 RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(cv.support_thread_record_v1(y,u)
  ORDER BY w.newest DESC NULLS LAST,y.created_at DESC,y.staff_user_id)
  FROM cv.support_thread y
  LEFT JOIN LATERAL (SELECT max(x.created_at) AS newest FROM cv.support_message x
   WHERE (x.tenant_id,x.thread_id)=(y.tenant_id,y.id)) w ON true
  WHERE y.tenant_id=t AND (manager OR y.staff_user_id=u)),'[]'::jsonb));
END $$;

-- A page of a thread's messages, oldest first: the newest `cap` before message number
-- `before_seq` (none: the newest). `next_before` asks for the page before this one.
CREATE FUNCTION cv.support_messages_v1(staff_user uuid,before_seq bigint,cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; manager boolean; thr cv.support_thread; msg cv.support_message;
 items jsonb:='[]'::jsonb; taken integer:=0; has_more boolean:=false; oldest bigint;
BEGIN
 a:=cv.support_actor_v1('read');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 manager:=(a->>'manager')::boolean;
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 100 OR before_seq<1 THEN
  RAISE EXCEPTION 'SUPPORT_INPUT_INVALID' USING ERRCODE='P1971';
 END IF;
 thr:=cv.support_thread_v1(t,u,manager,staff_user,false);
 IF thr.id IS NOT NULL THEN
  FOR msg IN SELECT * FROM cv.support_message x WHERE (x.tenant_id,x.thread_id)=(t,thr.id)
   AND (before_seq IS NULL OR x.seq<before_seq) ORDER BY x.seq DESC LIMIT cap+1
  LOOP
   IF taken=cap THEN has_more:=true; EXIT; END IF;
   items:=jsonb_build_array(cv.support_message_record_v1(msg,staff_user))||items;
   taken:=taken+1; oldest:=msg.seq;
  END LOOP;
 END IF;
 RETURN jsonb_build_object('staff_user_id',staff_user,'items',items,'has_more',has_more,
  'next_before',CASE WHEN has_more THEN oldest END);
END $$;

-- Send a message in `staff_user`'s thread, made now if it has none. `application`, when given,
-- must be one the sender can open now (application_read_row_v1, which registers the scope's
-- consent check for commit). The same key again with the same content returns the stored
-- message; with other content it is IDEMPOTENCY_CONFLICT; after an administrator deleted that
-- message it is SUPPORT_MESSAGE_NOT_FOUND, and nothing is stored.
CREATE FUNCTION cv.support_message_send_v1(staff_user uuid,message_body text,application uuid,key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; manager boolean; thr cv.support_thread; msg cv.support_message;
 app cv.application; fingerprint cv.digest;
BEGIN
 a:=cv.support_actor_v1('write');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 manager:=(a->>'manager')::boolean;
 IF staff_user IS NULL OR key IS NULL OR message_body IS NULL
 OR char_length(message_body) NOT BETWEEN 1 AND 2000 OR btrim(message_body,E' \n\t')=''
 OR translate(message_body,E'\n\t','') ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'SUPPORT_INPUT_INVALID' USING ERRCODE='P1971';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(staff_user,message_body,application));
 PERFORM pg_advisory_xact_lock(hashtextextended('support.message'||t::text||u::text||key::text,0));
 SELECT * INTO msg FROM cv.support_message x WHERE (x.tenant_id,x.author_id,x.client_key)=(t,u,key);
 IF FOUND THEN
  IF msg.request_digest<>fingerprint THEN
   RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='P1205';
  END IF;
  -- The sender may still reach the thread (a demoted administrator may not).
  PERFORM cv.support_thread_v1(t,u,manager,staff_user,false);
  RETURN jsonb_build_object('message',cv.support_message_record_v1(msg,staff_user),'replayed',true);
 END IF;
 IF EXISTS(SELECT 1 FROM cv.support_deleted_key k
  WHERE (k.tenant_id,k.author_id,k.kind,k.client_key)=(t,u,'message',key)) THEN
  RAISE EXCEPTION 'SUPPORT_MESSAGE_NOT_FOUND' USING ERRCODE='P1973';
 END IF;
 thr:=cv.support_thread_v1(t,u,manager,staff_user,true);
 IF application IS NOT NULL THEN
  BEGIN
   app:=cv.application_read_row_v1(t,application);
  EXCEPTION WHEN SQLSTATE 'P1208' THEN
   RAISE EXCEPTION 'SUPPORT_REFERENCE_NOT_FOUND' USING ERRCODE='P1974';
  END;
 END IF;
 INSERT INTO cv.support_message(tenant_id,id,thread_id,seq,author_id,body,client_key,
  request_digest,scope_id,application_id)
 VALUES(t,gen_random_uuid(),thr.id,thr.last_seq+1,u,message_body,key,fingerprint,
  app.scope_id,app.id)
 RETURNING * INTO msg;
 UPDATE cv.support_thread y SET last_seq=msg.seq WHERE (y.tenant_id,y.id)=(t,thr.id);
 RETURN jsonb_build_object('message',cv.support_message_record_v1(msg,staff_user),'replayed',false);
END $$;

-- The caller has read `staff_user`'s thread up to message `through_seq` (the newest it has
-- shown). The mark only moves forward and never past the newest message.
CREATE FUNCTION cv.support_thread_read_v1(staff_user uuid,through_seq bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; manager boolean; thr cv.support_thread; marked bigint;
BEGIN
 a:=cv.support_actor_v1('read');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 manager:=(a->>'manager')::boolean;
 IF through_seq IS NULL OR through_seq<0 THEN
  RAISE EXCEPTION 'SUPPORT_INPUT_INVALID' USING ERRCODE='P1971';
 END IF;
 thr:=cv.support_thread_v1(t,u,manager,staff_user,false);
 IF thr.id IS NULL THEN
  RETURN jsonb_build_object('staff_user_id',staff_user,'read_seq',0,'unread',0);
 END IF;
 INSERT INTO cv.support_thread_read AS r (tenant_id,thread_id,user_id,read_seq)
 VALUES(t,thr.id,u,least(through_seq,thr.last_seq))
 ON CONFLICT (tenant_id,thread_id,user_id) DO UPDATE SET
  read_seq=greatest(r.read_seq,excluded.read_seq),
  read_at=CASE WHEN excluded.read_seq>r.read_seq THEN clock_timestamp() ELSE r.read_at END
 RETURNING r.read_seq INTO marked;
 RETURN jsonb_build_object('staff_user_id',staff_user,'read_seq',marked,
  'unread',cv.support_unread_v1(thr,u));
END $$;

-- What the caller has not read: messages (in every thread for an administrator, in its own
-- for a staff member) and announcements in force that someone else wrote. For polling.
CREATE FUNCTION cv.support_unread_totals_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; manager boolean; messages integer; notices integer;
BEGIN
 a:=cv.support_actor_v1('read');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 manager:=(a->>'manager')::boolean;
 PERFORM cv.staff_require_v2('announcement.read');
 SELECT coalesce(sum(cv.support_unread_v1(y,u)),0)::integer INTO messages
 FROM cv.support_thread y WHERE y.tenant_id=t AND (manager OR y.staff_user_id=u);
 SELECT count(*)::integer INTO notices FROM cv.center_announcement x
 WHERE x.tenant_id=t AND x.archived_at IS NULL AND x.author_id<>u
 AND NOT EXISTS(SELECT 1 FROM cv.center_announcement_read r
  WHERE (r.tenant_id,r.announcement_id,r.user_id)=(t,x.id,u));
 RETURN jsonb_build_object('messages',messages,'announcements',notices,
  'total',messages+notices);
END $$;

-- An administrator deletes a message. The audit entry (command_finish_v2: who, the action,
-- the message id) holds no text and no digest of it. The sender's key is kept in
-- support_deleted_key, so a retry of the sender's request does not store the text again. The
-- privacy fence gets the message id and the time, so a restored older copy loses it again.
CREATE FUNCTION cv.support_message_delete_v1(target uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; fingerprint cv.digest; prior uuid; author uuid; sender_key uuid;
 deleted timestamptz:=clock_timestamp();
BEGIN
 a:=cv.staff_require_v2('support.manage');t:=(a->>'tenant_id')::uuid;
 IF target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'SUPPORT_INPUT_INVALID' USING ERRCODE='P1971';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(target));
 prior:=cv.phase12_command_begin_v1('support.message_delete',key,fingerprint);
 IF prior IS NOT NULL THEN
  RETURN jsonb_build_object('id',prior,'replayed',true);
 END IF;
 DELETE FROM cv.support_message x WHERE (x.tenant_id,x.id)=(t,target)
 RETURNING x.author_id,x.client_key INTO author,sender_key;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'SUPPORT_MESSAGE_NOT_FOUND' USING ERRCODE='P1973';
 END IF;
 INSERT INTO cv.support_deleted_key(tenant_id,author_id,kind,client_key,deleted_at)
 VALUES(t,author,'message',sender_key,deleted) ON CONFLICT DO NOTHING;
 INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
 VALUES('message_deletion',t,target,deleted) ON CONFLICT DO NOTHING;
 PERFORM pg_notify('cv_privacy_fence','');
 PERFORM cv.command_finish_v2('support.message_delete',key,fingerprint,NULL,target);
 RETURN jsonb_build_object('id',target,'replayed',false);
END $$;

-- Who an announcement is for: every active account of the centre but its author, with when
-- each read it (null: not yet).
CREATE FUNCTION cv.announcement_audience_v1(x cv.center_announcement)
RETURNS TABLE(user_id uuid,login_name text,role text,read_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT mb.user_id,su.login_name,mb.role,r.read_at FROM cv.membership mb
 JOIN cv.staff_user su ON (su.tenant_id,su.id)=(mb.tenant_id,mb.user_id)
 LEFT JOIN cv.center_announcement_read r
  ON (r.tenant_id,r.announcement_id,r.user_id)=(x.tenant_id,x.id,mb.user_id)
 WHERE mb.tenant_id=x.tenant_id AND mb.active AND su.active AND mb.user_id<>x.author_id
$$;

-- Matches cv_foundation.support_contracts.AnnouncementRecord; the read counts for an
-- administrator only.
CREATE FUNCTION cv.announcement_record_v1(x cv.center_announcement,viewer uuid,manager boolean)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',x.id,'title',x.title,'body',x.body,'author_id',x.author_id,
  'author_login_name',(SELECT su.login_name FROM cv.staff_user su
   WHERE (su.tenant_id,su.id)=(x.tenant_id,x.author_id)),
  'created_at',x.created_at,'archived_at',x.archived_at,
  'read_at',(SELECT r.read_at FROM cv.center_announcement_read r
   WHERE (r.tenant_id,r.announcement_id,r.user_id)=(x.tenant_id,x.id,viewer)),
  'read_count',CASE WHEN manager THEN (SELECT count(*)::integer
   FROM cv.announcement_audience_v1(x) w WHERE w.read_at IS NOT NULL) END,
  'recipient_count',CASE WHEN manager THEN (SELECT count(*)::integer
   FROM cv.announcement_audience_v1(x) w) END)
$$;

-- A page of the announcements in force, newest first; an administrator may ask for the
-- archived ones too. The page holds the newest `cap` older than the announcement at
-- (`before_at`,`before_id`) in that order (both null: the newest; one alone is refused).
-- `next_before` (the last one's created_at and id) asks for the page after this one.
CREATE FUNCTION cv.announcements_v1(include_archived boolean,cap integer,before_at timestamptz,
 before_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; manager boolean; ann cv.center_announcement;
 oldest cv.center_announcement; items jsonb:='[]'::jsonb; taken integer:=0;
 has_more boolean:=false;
BEGIN
 a:=cv.staff_require_v2('announcement.read');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF include_archived IS NULL OR cap IS NULL OR cap NOT BETWEEN 1 AND 100
 OR (before_at IS NULL)<>(before_id IS NULL) THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_INPUT_INVALID' USING ERRCODE='P1975';
 END IF;
 IF include_archived THEN PERFORM cv.staff_require_v2('announcement.manage'); END IF;
 manager:=coalesce((cv.staff_access()->'permissions') ? 'announcement.manage',false);
 FOR ann IN SELECT * FROM cv.center_announcement x
  WHERE x.tenant_id=t AND (include_archived OR x.archived_at IS NULL)
  AND (before_at IS NULL OR (x.created_at,x.id)<(before_at,before_id))
  ORDER BY x.created_at DESC,x.id DESC LIMIT cap+1
 LOOP
  IF taken=cap THEN has_more:=true; EXIT; END IF;
  items:=items||jsonb_build_array(cv.announcement_record_v1(ann,u,manager));
  taken:=taken+1; oldest:=ann;
 END LOOP;
 RETURN jsonb_build_object('items',items,'has_more',has_more,
  'next_before',CASE WHEN has_more
   THEN jsonb_build_object('at',oldest.created_at,'id',oldest.id) END);
END $$;

-- An administrator publishes an announcement. The same key again with the same content
-- returns it; with other content it is IDEMPOTENCY_CONFLICT; after it was deleted it is
-- ANNOUNCEMENT_NOT_FOUND, and nothing is stored. The audit entry holds no text.
CREATE FUNCTION cv.announcement_create_v1(title_text text,body_text text,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; ann cv.center_announcement; fingerprint cv.digest;
BEGIN
 a:=cv.staff_require_v2('announcement.manage');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF key IS NULL OR title_text IS NULL OR body_text IS NULL
 OR char_length(title_text) NOT BETWEEN 1 AND 160 OR title_text<>btrim(title_text)
 OR title_text ~ '[[:cntrl:]]'
 OR char_length(body_text) NOT BETWEEN 1 AND 4000 OR btrim(body_text,E' \n\t')=''
 OR translate(body_text,E'\n\t','') ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_INPUT_INVALID' USING ERRCODE='P1975';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(title_text,body_text));
 PERFORM pg_advisory_xact_lock(
  hashtextextended('announcement.create'||t::text||u::text||key::text,0));
 SELECT * INTO ann FROM cv.center_announcement x WHERE (x.tenant_id,x.author_id,x.client_key)=(t,u,key);
 IF FOUND THEN
  IF ann.request_digest<>fingerprint THEN
   RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='P1205';
  END IF;
  RETURN jsonb_build_object('announcement',cv.announcement_record_v1(ann,u,true),'replayed',true);
 END IF;
 IF EXISTS(SELECT 1 FROM cv.support_deleted_key k
  WHERE (k.tenant_id,k.author_id,k.kind,k.client_key)=(t,u,'announcement',key)) THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_NOT_FOUND' USING ERRCODE='P1976';
 END IF;
 INSERT INTO cv.center_announcement(tenant_id,id,author_id,title,body,client_key,request_digest)
 VALUES(t,gen_random_uuid(),u,title_text,body_text,key,fingerprint) RETURNING * INTO ann;
 -- The author has read what they wrote.
 INSERT INTO cv.center_announcement_read(tenant_id,announcement_id,user_id) VALUES(t,ann.id,u);
 INSERT INTO cv.audit_event(tenant_id,id,actor_id,scope_id,action,record_id)
 VALUES(t,gen_random_uuid(),u,NULL,'announcement.create',ann.id);
 RETURN jsonb_build_object('announcement',cv.announcement_record_v1(ann,u,true),'replayed',false);
END $$;

-- An administrator archives an announcement: staff no longer see it. Archiving one already
-- archived changes nothing.
CREATE FUNCTION cv.announcement_archive_v1(target uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; ann cv.center_announcement; fingerprint cv.digest; prior uuid;
BEGIN
 a:=cv.staff_require_v2('announcement.manage');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_INPUT_INVALID' USING ERRCODE='P1975';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(target));
 prior:=cv.phase12_command_begin_v1('announcement.archive',key,fingerprint);
 SELECT * INTO ann FROM cv.center_announcement x WHERE (x.tenant_id,x.id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_NOT_FOUND' USING ERRCODE='P1976';
 END IF;
 IF prior IS NOT NULL THEN
  RETURN jsonb_build_object('announcement',cv.announcement_record_v1(ann,u,true),'replayed',true);
 END IF;
 IF ann.archived_at IS NULL THEN
  UPDATE cv.center_announcement x SET archived_at=clock_timestamp()
  WHERE (x.tenant_id,x.id)=(t,target) RETURNING * INTO ann;
 END IF;
 PERFORM cv.command_finish_v2('announcement.archive',key,fingerprint,NULL,target);
 RETURN jsonb_build_object('announcement',cv.announcement_record_v1(ann,u,true),'replayed',false);
END $$;

-- An administrator deletes an announcement and who read it. The audit entry holds no text; the
-- author's key stays in support_deleted_key and the privacy fence gets the id, as for a message.
CREATE FUNCTION cv.announcement_delete_v1(target uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; fingerprint cv.digest; prior uuid; author uuid; author_key uuid;
 deleted timestamptz:=clock_timestamp();
BEGIN
 a:=cv.staff_require_v2('announcement.manage');t:=(a->>'tenant_id')::uuid;
 IF target IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_INPUT_INVALID' USING ERRCODE='P1975';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(target));
 prior:=cv.phase12_command_begin_v1('announcement.delete',key,fingerprint);
 IF prior IS NOT NULL THEN
  RETURN jsonb_build_object('id',prior,'replayed',true);
 END IF;
 DELETE FROM cv.center_announcement x WHERE (x.tenant_id,x.id)=(t,target)
 RETURNING x.author_id,x.client_key INTO author,author_key;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_NOT_FOUND' USING ERRCODE='P1976';
 END IF;
 INSERT INTO cv.support_deleted_key(tenant_id,author_id,kind,client_key,deleted_at)
 VALUES(t,author,'announcement',author_key,deleted) ON CONFLICT DO NOTHING;
 INSERT INTO cv.privacy_fence(kind,tenant_id,subject_id,at)
 VALUES('announcement_deletion',t,target,deleted) ON CONFLICT DO NOTHING;
 PERFORM pg_notify('cv_privacy_fence','');
 PERFORM cv.command_finish_v2('announcement.delete',key,fingerprint,NULL,target);
 RETURN jsonb_build_object('id',target,'replayed',false);
END $$;

-- The caller has read an announcement (once; the first time is kept). Staff cannot reach an
-- archived one.
CREATE FUNCTION cv.announcement_read_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; u uuid; manager boolean; ann cv.center_announcement;
BEGIN
 a:=cv.staff_require_v2('announcement.read');t:=(a->>'tenant_id')::uuid;u:=(a->>'user_id')::uuid;
 IF target IS NULL THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_INPUT_INVALID' USING ERRCODE='P1975';
 END IF;
 manager:=coalesce((cv.staff_access()->'permissions') ? 'announcement.manage',false);
 SELECT * INTO ann FROM cv.center_announcement x WHERE (x.tenant_id,x.id)=(t,target);
 IF NOT FOUND OR (ann.archived_at IS NOT NULL AND NOT manager) THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_NOT_FOUND' USING ERRCODE='P1976';
 END IF;
 INSERT INTO cv.center_announcement_read(tenant_id,announcement_id,user_id) VALUES(t,target,u)
 ON CONFLICT (tenant_id,announcement_id,user_id) DO NOTHING;
 RETURN cv.announcement_record_v1(ann,u,manager);
END $$;

-- For an administrator: who an announcement is for and when each read it, unread first.
CREATE FUNCTION cv.announcement_receipts_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a jsonb; t uuid; ann cv.center_announcement;
BEGIN
 a:=cv.staff_require_v2('announcement.manage');t:=(a->>'tenant_id')::uuid;
 IF target IS NULL THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_INPUT_INVALID' USING ERRCODE='P1975';
 END IF;
 SELECT * INTO ann FROM cv.center_announcement x WHERE (x.tenant_id,x.id)=(t,target);
 IF NOT FOUND THEN
  RAISE EXCEPTION 'ANNOUNCEMENT_NOT_FOUND' USING ERRCODE='P1976';
 END IF;
 RETURN jsonb_build_object('announcement_id',target,'items',coalesce((SELECT jsonb_agg(
  jsonb_build_object('user_id',w.user_id,'login_name',w.login_name,'role',w.role,
   'read_at',w.read_at) ORDER BY w.read_at NULLS FIRST,w.login_name)
  FROM cv.announcement_audience_v1(ann) w),'[]'::jsonb));
END $$;

-- 0059's replay with an administrator's delete added: the row goes again if this copy still
-- has it (an announcement with who read it, by the foreign key's cascade), and the sender's
-- key is kept as the delete kept it, so a retry of the original request is refused. A row this
-- copy does not have leaves the fence row only. Nothing else changes.
CREATE OR REPLACE FUNCTION cv.privacy_fence_replay_v1(k text,t uuid,subject uuid,instant timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor uuid; request uuid; keys jsonb:='[]'::jsonb; s cv.privacy_scope;
 author uuid; sender_key uuid;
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

REVOKE ALL ON FUNCTION cv.support_thread_guard_v1(),cv.center_announcement_guard_v1(),
 cv.support_actor_v1(text),cv.support_thread_v1(uuid,uuid,boolean,uuid,boolean),
 cv.support_unread_v1(cv.support_thread,uuid),cv.support_thread_record_v1(cv.support_thread,uuid),
 cv.support_message_record_v1(cv.support_message,uuid),cv.support_threads_v1(),
 cv.support_messages_v1(uuid,bigint,integer),cv.support_message_send_v1(uuid,text,uuid,uuid),
 cv.support_thread_read_v1(uuid,bigint),cv.support_unread_totals_v1(),
 cv.support_message_delete_v1(uuid,uuid),cv.announcement_audience_v1(cv.center_announcement),
 cv.announcement_record_v1(cv.center_announcement,uuid,boolean),
 cv.announcements_v1(boolean,integer,timestamptz,uuid),
 cv.announcement_create_v1(text,text,uuid),cv.announcement_archive_v1(uuid,uuid),
 cv.announcement_delete_v1(uuid,uuid),cv.announcement_read_v1(uuid),cv.announcement_receipts_v1(uuid)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.support_threads_v1(),cv.support_messages_v1(uuid,bigint,integer),
 cv.support_message_send_v1(uuid,text,uuid,uuid),cv.support_thread_read_v1(uuid,bigint),
 cv.support_unread_totals_v1(),cv.support_message_delete_v1(uuid,uuid),
 cv.announcements_v1(boolean,integer,timestamptz,uuid),cv.announcement_create_v1(text,text,uuid),
 cv.announcement_archive_v1(uuid,uuid),cv.announcement_delete_v1(uuid,uuid),
 cv.announcement_read_v1(uuid),cv.announcement_receipts_v1(uuid) TO cv_runtime;
RESET ROLE;
CREATE TRIGGER support_thread_guard BEFORE UPDATE ON cv.support_thread
 FOR EACH ROW EXECUTE FUNCTION cv.support_thread_guard_v1();
CREATE TRIGGER center_announcement_guard BEFORE UPDATE ON cv.center_announcement
 FOR EACH ROW EXECUTE FUNCTION cv.center_announcement_guard_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
