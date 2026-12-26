-- The AI reads several CVs as one batch: their jobs start together and finish together, so
-- the run time of one job is the time of its whole batch. screening_board_v3 gave the median
-- of those times as `ai_median_ms`, and the screen multiplied it by the CVs still waiting: a
-- batch of five promised five times too long.
DO $$ BEGIN
 IF session_user<>'cv_migrator' OR current_user<>'cv_migrator' THEN
  RAISE EXCEPTION 'MIGRATION_OWNER_REQUIRED' USING ERRCODE='42501';
 END IF;
END $$;

GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;

-- The board of screening_board_v3 with `ai_ms_per_cv` in place of `ai_median_ms`: the time
-- the newest 20 finished AI jobs covered, each moment counted once however many jobs shared
-- it, divided by their number. Null before the first one. Matches
-- cv_foundation.screening_contracts.ScreeningBoardSource.
CREATE FUNCTION cv.screening_board_v4(run uuid,definition cv.digest) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cv AS $$
DECLARE board jsonb; t uuid; pace bigint;
BEGIN
 board:=cv.screening_board_v3(run,definition);
 t:=(cv.staff_require_v2('candidate.read')->>'tenant_id')::uuid;
 WITH recent AS (
  SELECT tstzrange(j.started_at,j.finished_at) AS worked FROM cv.ai_assessment_job j
  WHERE j.tenant_id=t AND j.state='completed' ORDER BY j.finished_at DESC LIMIT 20
 ), covered AS (SELECT unnest(range_agg(worked)) AS span FROM recent)
 SELECT (sum(extract(epoch FROM upper(span)-lower(span)))*1000
  /(SELECT count(*) FROM recent))::bigint INTO pace FROM covered;
 RETURN (board-'ai_median_ms')||jsonb_build_object('ai_ms_per_cv',pace);
END $$;

REVOKE ALL ON FUNCTION cv.screening_board_v4(uuid,cv.digest)
 FROM PUBLIC,cv_runtime,cv_public,cv_probe;
GRANT EXECUTE ON FUNCTION cv.screening_board_v4(uuid,cv.digest) TO cv_runtime;
-- The API reads only the board above from now on.
REVOKE EXECUTE ON FUNCTION cv.screening_board_v3(uuid,cv.digest) FROM cv_runtime;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
