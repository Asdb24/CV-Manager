-- Existing application/stage rows are retained. Legacy rows carry no proven JD/rubric pins.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;
ALTER TABLE cv.application ADD COLUMN jd_id uuid, ADD COLUMN rubric_definition_id uuid,
 ADD CONSTRAINT application_tenant_id_key UNIQUE(tenant_id,id),
 ADD CONSTRAINT application_pin_pair CHECK((jd_id IS NULL)=(rubric_definition_id IS NULL));
ALTER TABLE cv.rubric_definition ADD CONSTRAINT rubric_definition_application_pin_key
 UNIQUE(tenant_id,position_id,id,jd_id);
ALTER TABLE cv.application ADD CONSTRAINT application_definition_pin_fk
 FOREIGN KEY(tenant_id,position_id,rubric_definition_id,jd_id)
 REFERENCES cv.rubric_definition(tenant_id,position_id,id,jd_id);
CREATE INDEX application_definition_pin_fk_idx
 ON cv.application(tenant_id,position_id,rubric_definition_id,jd_id)
 WHERE rubric_definition_id IS NOT NULL;
CREATE INDEX application_archived_position_idx ON cv.application(tenant_id,position_id,id)
 WHERE removed_at IS NOT NULL;
ALTER TABLE cv.company_change DROP CONSTRAINT company_change_action_check,
 ADD CONSTRAINT company_change_action_check CHECK(action IN ('create','update','archive','restore'));
ALTER TABLE cv.position_change DROP CONSTRAINT position_change_action_check,
 ADD CONSTRAINT position_change_action_check CHECK(action IN ('create','edit','archive','jd','restore'));

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

CREATE FUNCTION cv.application_pin_immutable_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,cv AS $$
BEGIN
 IF (NEW.tenant_id,NEW.id,NEW.scope_id,NEW.candidate_id,NEW.position_id,NEW.jd_id,NEW.rubric_definition_id)
 IS DISTINCT FROM
 (OLD.tenant_id,OLD.id,OLD.scope_id,OLD.candidate_id,OLD.position_id,OLD.jd_id,OLD.rubric_definition_id) THEN
  RAISE EXCEPTION 'APPLICATION_BINDING_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION cv.application_record_v1(a cv.application,parent uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',a.id,'scope_id',a.scope_id,'candidate_id',a.candidate_id,
  'company_id',parent,'company_name',c.name,'position_id',a.position_id,'position_title',p.title,
  'jd_id',a.jd_id,'jd_version',j.version,'rubric_definition_id',a.rubric_definition_id,
  'rubric_version',r.version,'stage',a.stage,'revision',a.revision,'score',NULL,
  'stage_label',CASE a.stage WHEN 'received' THEN 'Đã nhận' WHEN 'evaluating' THEN 'Đang đánh giá'
   WHEN 'interview' THEN 'Phỏng vấn' WHEN 'hired' THEN 'Đã tuyển'
   WHEN 'not_continuing' THEN 'Không tiếp tục' END)
 FROM cv.position p JOIN cv.company c ON (c.tenant_id,c.id)=(p.tenant_id,p.company_id)
 LEFT JOIN cv.jd_version j ON (j.tenant_id,j.position_id,j.id)=(a.tenant_id,a.position_id,a.jd_id)
 LEFT JOIN cv.rubric_definition r ON (r.tenant_id,r.position_id,r.id)=(a.tenant_id,a.position_id,a.rubric_definition_id)
 WHERE (p.tenant_id,p.id,p.company_id)=(a.tenant_id,a.position_id,parent)
$$;

CREATE FUNCTION cv.application_event_v1(e cv.stage_event) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,cv AS $$
 SELECT jsonb_build_object('id',e.id,'from_stage',e.from_stage,'to_stage',e.to_stage,
  'expected_revision',CASE WHEN e.from_stage IS NOT NULL THEN e.revision-1 END,
  'revision',e.revision,'actor_id',e.actor_id,'actor_login_name',actor.login_name,
  'reason',e.reason,'created_at',e.created_at)
 FROM cv.staff_user actor WHERE (actor.tenant_id,actor.id)=(e.tenant_id,e.actor_id)
$$;

CREATE FUNCTION cv.application_candidate_v1(a cv.application) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE profile cv.candidate_profile_v2;
BEGIN
 PERFORM 1 FROM cv.candidate c
 WHERE (c.tenant_id,c.id)=(a.tenant_id,a.candidate_id) AND c.removed_at IS NULL FOR SHARE;
 IF NOT FOUND THEN
  RETURN false;
 END IF;
 SELECT * INTO profile FROM cv.candidate_profile_v2
 WHERE (tenant_id,candidate_id)=(a.tenant_id,a.candidate_id) FOR SHARE;
 IF FOUND THEN
  IF profile.archived_at IS NOT NULL OR NOT cv.scope_allowed(a.tenant_id,profile.current_scope_id) THEN
   RETURN false;
  END IF;
 ELSIF a.rubric_definition_id IS NOT NULL THEN
  RETURN false;
 END IF;
 RETURN cv.scope_allowed(a.tenant_id,a.scope_id);
END $$;

CREATE FUNCTION cv.application_visible_v1(a cv.application) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 IF a.removed_at IS NOT NULL THEN RETURN false;END IF;
 PERFORM 1 FROM cv.company c WHERE (c.tenant_id,c.id)=(a.tenant_id,
  (SELECT p.company_id FROM cv.position p WHERE (p.tenant_id,p.id)=(a.tenant_id,a.position_id)))
  AND c.removed_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RETURN false;END IF;
 PERFORM 1 FROM cv.position p WHERE (p.tenant_id,p.id)=(a.tenant_id,a.position_id)
 AND p.removed_at IS NULL FOR SHARE;
 IF NOT FOUND THEN
  RETURN false;
 END IF;
 RETURN cv.application_candidate_v1(a);
END $$;

CREATE FUNCTION cv.application_read_row_v1(t uuid,target uuid) RETURNS cv.application
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE a cv.application;
BEGIN
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,target);
 IF NOT FOUND OR NOT cv.application_visible_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 RETURN a;
END $$;

CREATE FUNCTION cv.application_get_v1(target uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; a cv.application; parent uuid;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');
 a:=cv.application_read_row_v1((actor->>'tenant_id')::uuid,target);
 SELECT company_id INTO parent FROM cv.position WHERE (tenant_id,id)=(a.tenant_id,a.position_id);
 RETURN cv.application_record_v1(a,parent);
END $$;

CREATE FUNCTION cv.application_page_v1(after_id uuid,candidate uuid,target_position uuid,filter_stage cv.stage,cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; item record; items jsonb:='[]'; last_id uuid; has_more boolean:=false;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');t:=(actor->>'tenant_id')::uuid;
 -- Same structural ceiling as validated resource settings. The active cap is supplied by the API.
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 1000 THEN
  RAISE EXCEPTION 'APPLICATION_INPUT_INVALID' USING ERRCODE='P1201';
 END IF;
 FOR item IN SELECT a AS application,p.company_id,a.id FROM cv.application a JOIN cv.position p
  ON (p.tenant_id,p.id)=(a.tenant_id,a.position_id)
  WHERE a.tenant_id=t AND a.removed_at IS NULL
  AND (after_id IS NULL OR a.id>after_id)
  AND (candidate IS NULL OR a.candidate_id=candidate)
  AND (target_position IS NULL OR a.position_id=target_position)
  AND (filter_stage IS NULL OR a.stage=filter_stage) AND cv.application_visible_v1(a)
  ORDER BY a.id LIMIT cap+1
 LOOP
  IF jsonb_array_length(items)=cap THEN has_more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(cv.application_record_v1(item.application,item.company_id));
  last_id:=item.id;
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,'next_after',CASE WHEN has_more THEN last_id END);
END $$;

CREATE FUNCTION cv.application_history_v1(target uuid,after_revision integer,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; a cv.application; e cv.stage_event; items jsonb:='[]'; last_revision integer;
 has_more boolean:=false;
BEGIN
 actor:=cv.staff_require_v2('candidate.read');
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 1000 OR after_revision<1 THEN
  RAISE EXCEPTION 'APPLICATION_INPUT_INVALID' USING ERRCODE='P1201';
 END IF;
 a:=cv.application_read_row_v1((actor->>'tenant_id')::uuid,target);
 FOR e IN SELECT * FROM cv.stage_event
  WHERE (tenant_id,scope_id,application_id)=(a.tenant_id,a.scope_id,a.id)
  AND (after_revision IS NULL OR revision>after_revision) ORDER BY revision LIMIT cap+1
 LOOP
  IF jsonb_array_length(items)=cap THEN has_more:=true;EXIT;END IF;
  items:=items||jsonb_build_array(cv.application_event_v1(e));last_revision:=e.revision;
 END LOOP;
 RETURN jsonb_build_object('items',items,'limit',cap,
  'next_after_revision',CASE WHEN has_more THEN last_revision END);
END $$;

CREATE FUNCTION cv.application_parent_v1(t uuid,target uuid) RETURNS cv.position
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE p cv.position; c cv.company;
BEGIN
 SELECT * INTO c FROM cv.company WHERE (tenant_id,id)=(t,
  (SELECT company_id FROM cv.position WHERE (tenant_id,id)=(t,target))) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';END IF;
 SELECT * INTO p FROM cv.position WHERE (tenant_id,id,company_id)=(t,target,c.id) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';END IF;
 IF c.removed_at IS NOT NULL OR p.removed_at IS NOT NULL THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 RETURN p;
END $$;

CREATE FUNCTION cv.phase12_command_begin_v1(operation text,key uuid,fingerprint cv.digest) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
BEGIN
 RETURN cv.command_begin_v2(operation,key,fingerprint);
EXCEPTION WHEN check_violation THEN
 IF SQLERRM='IDEMPOTENCY_CONFLICT' THEN
  RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT' USING ERRCODE='P1205';
 END IF;
 RAISE;
END $$;

CREATE FUNCTION cv.application_create_v1(candidate uuid,target_position uuid,key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; profile cv.candidate_profile_v2; p cv.position; a cv.application;
 e cv.stage_event; fingerprint cv.digest; prior uuid;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF candidate IS NULL OR target_position IS NULL OR key IS NULL THEN
  RAISE EXCEPTION 'APPLICATION_INPUT_INVALID' USING ERRCODE='P1201';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(candidate,target_position));
 prior:=cv.phase12_command_begin_v1('application.create',key,fingerprint);
 p:=cv.application_parent_v1(t,target_position);
 SELECT * INTO profile FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,candidate) FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM cv.candidate c
  WHERE (c.tenant_id,c.id)=(t,candidate) AND c.removed_at IS NULL) THEN
  RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';
 END IF;
 IF profile.archived_at IS NOT NULL THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 PERFORM cv.lock_scope_v2(profile.current_scope_id);
 IF prior IS NOT NULL THEN
  SELECT * INTO a FROM cv.application WHERE (tenant_id,scope_id,id,candidate_id,position_id)
  =(t,profile.current_scope_id,prior,candidate,target_position) AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';END IF;
  SELECT * INTO STRICT e FROM cv.stage_event WHERE (tenant_id,scope_id,application_id,revision)=(t,a.scope_id,a.id,1);
  RETURN jsonb_build_object('application',cv.application_record_v1(a,p.company_id),
   'event',cv.application_event_v1(e),'replayed',true);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM cv.rubric_definition r JOIN cv.jd_version j
  ON (j.tenant_id,j.position_id,j.id)=(r.tenant_id,r.position_id,r.jd_id)
  WHERE (r.tenant_id,r.position_id,r.id,r.jd_id)=(t,p.id,p.current_rubric_definition_id,p.current_jd_id)
  AND r.status='approved' AND j.status='approved') THEN
  RAISE EXCEPTION 'APPLICATION_BINDING_INVALID' USING ERRCODE='P1206';
 END IF;
 INSERT INTO cv.application(tenant_id,scope_id,id,candidate_id,position_id,stage,revision,jd_id,rubric_definition_id)
 VALUES(t,profile.current_scope_id,gen_random_uuid(),candidate,target_position,'received',1,
  p.current_jd_id,p.current_rubric_definition_id)
 ON CONFLICT(tenant_id,candidate_id,position_id,scope_id) DO NOTHING RETURNING * INTO a;
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_DUPLICATE' USING ERRCODE='P1204';END IF;
 INSERT INTO cv.stage_event(tenant_id,scope_id,id,application_id,to_stage,revision,actor_id)
 VALUES(t,a.scope_id,gen_random_uuid(),a.id,'received',1,u) RETURNING * INTO e;
 PERFORM cv.command_finish_v2('application.create',key,fingerprint,a.scope_id,a.id);
 RETURN jsonb_build_object('application',cv.application_record_v1(a,p.company_id),
  'event',cv.application_event_v1(e),'replayed',false);
END $$;

CREATE FUNCTION cv.application_move_v1(application_id uuid,expected integer,target cv.stage,reason text,
 key uuid,reason_cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; p cv.position; a cv.application; e cv.stage_event;
 profile cv.candidate_profile_v2; fingerprint cv.digest; prior uuid; current_stage cv.stage;
 needs_reason boolean; reopen boolean;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF application_id IS NULL OR expected IS NULL OR expected<1 OR target IS NULL OR key IS NULL
 OR reason_cap IS NULL OR reason_cap NOT BETWEEN 1 AND 10000 OR (reason IS NOT NULL AND
 (char_length(reason)>reason_cap OR reason ~ '[[:cntrl:]]' OR NOT cv.rubric_text_v1(to_jsonb(reason)))) THEN
  RAISE EXCEPTION 'APPLICATION_INPUT_INVALID' USING ERRCODE='P1201';
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,application_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';END IF;
 -- Retain the 0040 stage fingerprint so authorized v2 receipts can resolve the same command.
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(a.scope_id,application_id,expected,target,reason)::text,'UTF8')),'hex');
 prior:=cv.phase12_command_begin_v1('application.stage',key,fingerprint);
 p:=cv.application_parent_v1(t,a.position_id);
 SELECT * INTO profile FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,a.candidate_id) FOR SHARE;
 IF profile.archived_at IS NOT NULL THEN
  RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';
 END IF;
 PERFORM cv.lock_scope_v2(a.scope_id);
 IF profile.current_scope_id IS NOT NULL AND profile.current_scope_id<>a.scope_id THEN
  PERFORM cv.lock_scope_v2(profile.current_scope_id);
 END IF;
 SELECT * INTO a FROM cv.application WHERE (tenant_id,id)=(t,application_id) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'APPLICATION_NOT_FOUND' USING ERRCODE='P1208';END IF;
 IF a.removed_at IS NOT NULL THEN RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';END IF;
 IF NOT cv.application_candidate_v1(a) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';
 END IF;
 IF prior IS NOT NULL THEN
  SELECT event.* INTO e FROM cv.stage_event event
  WHERE (event.tenant_id,event.scope_id,event.id,event.application_id,event.actor_id)
  =(t,a.scope_id,prior,a.id,u) AND event.revision-1=expected AND event.to_stage=target
  AND event.reason IS NOT DISTINCT FROM application_move_v1.reason;
  IF NOT FOUND OR e.from_stage IS NULL THEN
   RAISE EXCEPTION 'ROLE_COMMAND_RECONCILIATION_REQUIRED' USING ERRCODE='PR003';
  END IF;
  current_stage:=e.from_stage;
 ELSE
  IF a.revision<>expected THEN RAISE EXCEPTION 'APPLICATION_REVISION_CONFLICT' USING ERRCODE='P1203';END IF;
  current_stage:=a.stage;
 END IF;
 reopen:=current_stage IN ('hired','not_continuing') AND target='received';
 IF reopen THEN
  IF actor->>'role'<>'admin' THEN RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='P1202';END IF;
  PERFORM cv.staff_require_v2('staff.manage');
 END IF;
 IF prior IS NOT NULL THEN
  RETURN jsonb_build_object('application',cv.application_record_v1(a,p.company_id),
   'event',cv.application_event_v1(e),'replayed',true);
 END IF;
 needs_reason:=reopen OR (current_stage='evaluating' AND target='received')
  OR (current_stage='interview' AND target='evaluating');
 IF NOT (needs_reason OR (current_stage='received' AND target='evaluating')
  OR (current_stage='evaluating' AND target='interview') OR (current_stage='interview' AND target='hired')
  OR (current_stage IN ('received','evaluating','interview') AND target='not_continuing')) THEN
  RAISE EXCEPTION 'STAGE_TRANSITION_DENIED' USING ERRCODE='P1207';
 END IF;
 IF needs_reason AND coalesce(cv.company_comparison_v1(reason),'')='' THEN
  RAISE EXCEPTION 'STAGE_REASON_REQUIRED' USING ERRCODE='P1210';
 END IF;
 IF reason IS NOT NULL AND cv.company_comparison_v1(reason)='' THEN
  RAISE EXCEPTION 'APPLICATION_INPUT_INVALID' USING ERRCODE='P1201';
 END IF;
 UPDATE cv.application SET stage=target,revision=revision+1
 WHERE (tenant_id,scope_id,id)=(t,a.scope_id,application_id) RETURNING * INTO a;
 INSERT INTO cv.stage_event(tenant_id,scope_id,id,application_id,from_stage,to_stage,revision,actor_id,reason)
 VALUES(t,a.scope_id,gen_random_uuid(),a.id,current_stage,target,a.revision,u,reason) RETURNING * INTO e;
 PERFORM cv.command_finish_v2('application.stage',key,fingerprint,a.scope_id,e.id);
 RETURN jsonb_build_object('application',cv.application_record_v1(a,p.company_id),
  'event',cv.application_event_v1(e),'replayed',false);
END $$;

CREATE FUNCTION cv.restore_summary_v1(kind text,t uuid,target uuid,restored_revision integer,cap integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE child_id uuid; ids jsonb:='[]'; has_more boolean:=false;
BEGIN
 IF cap IS NULL OR cap NOT BETWEEN 1 AND 1000 THEN
  RAISE EXCEPTION 'APPLICATION_INPUT_INVALID' USING ERRCODE='P1201';
 END IF;
 FOR child_id IN
  SELECT id FROM (
   SELECT p.id FROM cv.position p WHERE kind='company' AND (p.tenant_id,p.company_id)=(t,target)
   AND p.removed_at IS NOT NULL
   UNION ALL
   SELECT a.id FROM cv.application a WHERE kind='position' AND (a.tenant_id,a.position_id)=(t,target)
   AND a.removed_at IS NOT NULL AND cv.application_candidate_v1(a)
   UNION ALL
   SELECT a.id FROM cv.application a WHERE kind='candidate' AND (a.tenant_id,a.candidate_id)=(t,target)
   AND a.removed_at IS NOT NULL AND cv.application_candidate_v1(a)
  ) AS archived ORDER BY id LIMIT cap+1
 LOOP
  IF jsonb_array_length(ids)=cap THEN has_more:=true;EXIT;END IF;
  ids:=ids||jsonb_build_array(child_id);
 END LOOP;
 RETURN jsonb_build_object('history_retained',true,'restored_revision',restored_revision,
  'archived_related_kind',CASE WHEN kind='company' THEN 'position' ELSE 'application' END,
  'archived_related_ids',ids,'archived_related_has_more',has_more);
END $$;

CREATE FUNCTION cv.company_restore_v1(target uuid,expected integer,key uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; old cv.company; changed cv.company;
 fingerprint cv.digest; prior uuid; restored_revision integer;
BEGIN
 actor:=cv.staff_require_v2('company.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF target IS NULL OR expected IS NULL OR expected<1 OR key IS NULL THEN
  RAISE EXCEPTION 'COMPANY_INPUT_INVALID' USING ERRCODE='P0701';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(target,expected));
 prior:=cv.phase12_command_begin_v1('company.restore',key,fingerprint);
 SELECT * INTO old FROM cv.company WHERE (tenant_id,id)=(t,target) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COMPANY_NOT_FOUND' USING ERRCODE='P0708';END IF;
 IF prior IS NOT NULL THEN
  SELECT (after_record->>'revision')::integer INTO STRICT restored_revision FROM cv.company_change
  WHERE (tenant_id,company_id,actor_id,action,operation_key)=(t,prior,u,'restore',key)
  AND purpose_id IS NULL;
  changed:=old;
 ELSE
  IF old.revision<>expected THEN RAISE EXCEPTION 'COMPANY_REVISION_CONFLICT' USING ERRCODE='P0703';END IF;
  IF old.removed_at IS NULL THEN RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';END IF;
  UPDATE cv.company SET removed_at=NULL,revision=revision+1
  WHERE (tenant_id,id)=(t,target) RETURNING * INTO changed;
  restored_revision:=changed.revision;
  INSERT INTO cv.company_change(tenant_id,company_id,actor_id,purpose_id,operation_key,action,before_record,after_record)
  VALUES(t,target,u,NULL,key,'restore',cv.company_record_json(old),cv.company_record_json(changed));
  PERFORM cv.command_finish_v2('company.restore',key,fingerprint,NULL,target);
 END IF;
 RETURN jsonb_build_object('company',cv.company_record_json(changed),'replayed',prior IS NOT NULL,
  'restore',cv.restore_summary_v1('company',t,target,restored_revision,cap));
END $$;

CREATE FUNCTION cv.position_restore_v1(parent uuid,target uuid,expected integer,key uuid,cap integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; c cv.company; old cv.position; changed cv.position;
 fingerprint cv.digest; prior uuid; restored_revision integer;
BEGIN
 actor:=cv.staff_require_v2('position.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF parent IS NULL OR target IS NULL OR expected IS NULL OR expected<1 OR key IS NULL THEN
  RAISE EXCEPTION 'POSITION_INPUT_INVALID' USING ERRCODE='P0901';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_array(parent,target,expected));
 prior:=cv.phase12_command_begin_v1('position.restore',key,fingerprint);
 SELECT * INTO c FROM cv.company WHERE (tenant_id,id)=(t,parent) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'POSITION_PARENT_NOT_FOUND' USING ERRCODE='P0910';END IF;
 IF c.removed_at IS NOT NULL THEN RAISE EXCEPTION 'POSITION_PARENT_ARCHIVED' USING ERRCODE='P0911';END IF;
 SELECT * INTO old FROM cv.position WHERE (tenant_id,id,company_id)=(t,target,parent) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'POSITION_NOT_FOUND' USING ERRCODE='P0908';END IF;
 IF prior IS NOT NULL THEN
  SELECT (after_record->>'revision')::integer INTO STRICT restored_revision FROM cv.position_change
  WHERE (tenant_id,position_id,actor_id,action,operation_key)=(t,prior,u,'restore',key)
  AND purpose_id IS NULL;
  changed:=old;
 ELSE
  IF old.revision<>expected THEN RAISE EXCEPTION 'POSITION_REVISION_CONFLICT' USING ERRCODE='P0903';END IF;
  IF old.removed_at IS NULL THEN RAISE EXCEPTION 'APPLICATION_LIFECYCLE_CONFLICT' USING ERRCODE='P1209';END IF;
  UPDATE cv.position SET removed_at=NULL,revision=revision+1
  WHERE (tenant_id,id)=(t,target) RETURNING * INTO changed;
  restored_revision:=changed.revision;
  INSERT INTO cv.position_change(tenant_id,position_id,actor_id,purpose_id,operation_key,action,before_record,after_record)
  VALUES(t,target,u,NULL,key,'restore',cv.position_record_json(old),cv.position_record_json(changed));
  PERFORM cv.command_finish_v2('position.restore',key,fingerprint,NULL,target);
 END IF;
 RETURN jsonb_build_object('position',cv.position_record_json(changed),'replayed',prior IS NOT NULL,
  'restore',cv.restore_summary_v1('position',t,target,restored_revision,cap));
END $$;

-- Preserve the existing candidate validation, policy and audit path for first execution.
-- Restore replay has the additional obligation to prove the receipt's own privacy scope.
ALTER FUNCTION cv.candidate_write_v2(text,uuid,integer,uuid,jsonb,jsonb) RENAME TO candidate_write_base_v2;
REVOKE ALL ON FUNCTION cv.candidate_write_base_v2(text,uuid,integer,uuid,jsonb,jsonb) FROM cv_runtime;
CREATE FUNCTION cv.candidate_write_v2(op text,target uuid,expected integer,key uuid,body jsonb,bounds jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; u uuid; profile cv.candidate_profile_v2; result jsonb;
 fingerprint cv.digest; prior uuid; restored_revision integer; receipt_scope uuid;
BEGIN
 IF op IS DISTINCT FROM 'restore' THEN
  RETURN cv.candidate_write_base_v2(op,target,expected,key,body,bounds);
 END IF;
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;u:=(actor->>'user_id')::uuid;
 IF bounds IS DISTINCT FROM (cv.candidate_installed_limits()->'definition') THEN
  RAISE EXCEPTION 'CANDIDATE_CONFIGURATION_INVALID' USING ERRCODE='P1107';
 END IF;
 IF target IS NULL OR expected IS NULL OR expected<1 OR key IS NULL THEN
  RAISE EXCEPTION 'CANDIDATE_INPUT_INVALID' USING ERRCODE='P1101';
 END IF;
 fingerprint:=cv.canonical_digest_v1(jsonb_build_object('definition','candidate-role-v2',
  'op',op,'target',target,'expected',expected,'body',body));
 prior:=cv.phase12_command_begin_v1('candidate.restore',key,fingerprint);
 SELECT * INTO profile FROM cv.candidate_profile_v2 WHERE (tenant_id,candidate_id)=(t,target) FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM cv.candidate c
  WHERE (c.tenant_id,c.id)=(t,target) AND c.removed_at IS NULL) THEN
  RAISE EXCEPTION 'CANDIDATE_NOT_FOUND' USING ERRCODE='P1108';
 END IF;
 IF prior IS NULL THEN
  result:=cv.candidate_write_base_v2(op,target,expected,key,body,bounds);
  restored_revision:=(result->'candidate'->>'revision')::integer;
 ELSE
  SELECT scope_id INTO STRICT receipt_scope FROM cv.command_result_v2
  WHERE (tenant_id,actor_id,operation,operation_key,result_id)=(t,u,'candidate.restore',key,target);
  IF receipt_scope IS DISTINCT FROM profile.current_scope_id
  OR NOT cv.scope_allowed(t,receipt_scope) THEN
   RAISE EXCEPTION 'CANDIDATE_ACCESS_DENIED' USING ERRCODE='P1102';
  END IF;
  SELECT revision INTO STRICT restored_revision FROM cv.candidate_change_v2
  WHERE (tenant_id,candidate_id,scope_id,actor_id,action)=(t,target,receipt_scope,u,'restore')
  AND revision-1=expected;
  result:=jsonb_build_object('candidate',cv.candidate_read_record_v2(profile),'replayed',true);
 END IF;
 RETURN result||jsonb_build_object('restore',cv.restore_summary_v1('candidate',t,target,
  restored_revision,(bounds->>'page_size')::integer));
END $$;

-- The historical SQL entry point has no application configuration argument.
-- It is scoped to unpinned legacy rows and shares the new authorization, parent,
-- revision, consent, history and idempotency guards and the structural reason cap.
ALTER FUNCTION cv.move_stage(uuid,uuid,integer,cv.stage,text,uuid) RENAME TO move_stage_pre_0041;
REVOKE ALL ON FUNCTION cv.move_stage_pre_0041(uuid,uuid,integer,cv.stage,text,uuid) FROM cv_runtime;
CREATE FUNCTION cv.move_stage(scope uuid,application uuid,expected_revision integer,
 target cv.stage,reason text,operation_key uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE actor jsonb; t uuid; result jsonb;
BEGIN
 actor:=cv.staff_require_v2('candidate.write');t:=(actor->>'tenant_id')::uuid;
 IF NOT EXISTS(SELECT 1 FROM cv.application a WHERE (a.tenant_id,a.scope_id,a.id)=(t,scope,application)
  AND a.rubric_definition_id IS NULL) THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 IF expected_revision IS NULL THEN RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='40001';END IF;
 result:=cv.application_move_v1(application,expected_revision,target,reason,operation_key,10000);
 RETURN (result->'event'->>'id')::uuid;
EXCEPTION
 WHEN SQLSTATE 'P1203' THEN RAISE EXCEPTION 'REVISION_CONFLICT' USING ERRCODE='40001';
 WHEN SQLSTATE 'P1202' OR SQLSTATE 'P1208' OR SQLSTATE 'P1209' THEN
  RAISE EXCEPTION 'APPLICATION_ACCESS_DENIED' USING ERRCODE='42501';
 WHEN SQLSTATE 'P1201' OR SQLSTATE 'P1205' OR SQLSTATE 'P1207' OR SQLSTATE 'P1210' THEN
  RAISE EXCEPTION '%',SQLERRM USING ERRCODE='23514';
END $$;

REVOKE ALL ON FUNCTION
 cv.application_pin_immutable_v1(),cv.application_record_v1(cv.application,uuid),
 cv.application_event_v1(cv.stage_event),cv.application_candidate_v1(cv.application),
 cv.application_visible_v1(cv.application),cv.application_read_row_v1(uuid,uuid),
 cv.application_get_v1(uuid),cv.application_page_v1(uuid,uuid,uuid,cv.stage,integer),
 cv.application_history_v1(uuid,integer,integer),cv.phase12_command_begin_v1(text,uuid,cv.digest),
 cv.application_parent_v1(uuid,uuid),cv.application_create_v1(uuid,uuid,uuid),
 cv.application_move_v1(uuid,integer,cv.stage,text,uuid,integer),
 cv.restore_summary_v1(text,uuid,uuid,integer,integer),
 cv.company_restore_v1(uuid,integer,uuid,integer),cv.position_restore_v1(uuid,uuid,integer,uuid,integer),
 cv.candidate_write_v2(text,uuid,integer,uuid,jsonb,jsonb),
 cv.move_stage(uuid,uuid,integer,cv.stage,text,uuid)
 FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
 cv.application_get_v1(uuid),cv.application_page_v1(uuid,uuid,uuid,cv.stage,integer),
 cv.application_history_v1(uuid,integer,integer),cv.application_create_v1(uuid,uuid,uuid),
 cv.application_move_v1(uuid,integer,cv.stage,text,uuid,integer),
 cv.company_restore_v1(uuid,integer,uuid,integer),cv.position_restore_v1(uuid,uuid,integer,uuid,integer),
 cv.candidate_write_v2(text,uuid,integer,uuid,jsonb,jsonb),
 cv.move_stage(uuid,uuid,integer,cv.stage,text,uuid)
 TO cv_runtime;

RESET ROLE;
CREATE TRIGGER application_pin_immutable BEFORE UPDATE ON cv.application
 FOR EACH ROW EXECUTE FUNCTION cv.application_pin_immutable_v1();
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
