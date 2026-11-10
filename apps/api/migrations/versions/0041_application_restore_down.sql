-- Disposable empty database lifecycle only. Never discard operational history.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;
SET ROLE cv_guard;
LOCK TABLE cv.agency IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cv.agency) THEN
  RAISE EXCEPTION 'POPULATED_DOWNGRADE_FORBIDDEN' USING ERRCODE='23514';
 END IF;
END $$;
RESET ROLE;

DROP TRIGGER application_pin_immutable ON cv.application;
SET ROLE cv_guard;
DROP FUNCTION cv.move_stage(uuid,uuid,integer,cv.stage,text,uuid);
ALTER FUNCTION cv.move_stage_pre_0041(uuid,uuid,integer,cv.stage,text,uuid) RENAME TO move_stage;
GRANT EXECUTE ON FUNCTION cv.move_stage(uuid,uuid,integer,cv.stage,text,uuid) TO cv_runtime;
DROP FUNCTION cv.candidate_write_v2(text,uuid,integer,uuid,jsonb,jsonb);
ALTER FUNCTION cv.candidate_write_base_v2(text,uuid,integer,uuid,jsonb,jsonb) RENAME TO candidate_write_v2;
GRANT EXECUTE ON FUNCTION cv.candidate_write_v2(text,uuid,integer,uuid,jsonb,jsonb) TO cv_runtime;
DROP FUNCTION cv.company_restore_v1(uuid,integer,uuid,integer),
 cv.position_restore_v1(uuid,uuid,integer,uuid,integer),
 cv.restore_summary_v1(text,uuid,uuid,integer,integer),
 cv.application_move_v1(uuid,integer,cv.stage,text,uuid,integer),
 cv.application_create_v1(uuid,uuid,uuid),cv.phase12_command_begin_v1(text,uuid,cv.digest),
 cv.application_parent_v1(uuid,uuid),cv.application_history_v1(uuid,integer,integer),
 cv.application_page_v1(uuid,uuid,uuid,cv.stage,integer),cv.application_get_v1(uuid),
 cv.application_read_row_v1(uuid,uuid),cv.application_visible_v1(cv.application),
 cv.application_candidate_v1(cv.application),cv.application_event_v1(cv.stage_event),
 cv.application_record_v1(cv.application,uuid),cv.application_pin_immutable_v1();
RESET ROLE;

DROP INDEX cv.application_archived_position_idx,cv.application_definition_pin_fk_idx;
ALTER TABLE cv.application DROP CONSTRAINT application_definition_pin_fk,
 DROP CONSTRAINT application_pin_pair,DROP CONSTRAINT application_tenant_id_key,
 DROP COLUMN rubric_definition_id,DROP COLUMN jd_id;
ALTER TABLE cv.rubric_definition DROP CONSTRAINT rubric_definition_application_pin_key;
ALTER TABLE cv.company_change DROP CONSTRAINT company_change_action_check,
 ADD CONSTRAINT company_change_action_check CHECK(action IN ('create','update','archive'));
ALTER TABLE cv.position_change DROP CONSTRAINT position_change_action_check,
 ADD CONSTRAINT position_change_action_check CHECK(action IN ('create','edit','archive','jd'));
