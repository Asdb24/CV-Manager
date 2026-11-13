GRANT CREATE ON SCHEMA cv TO cv_guard;
SET ROLE cv_guard;
-- Keep the exact preceding approval contract as a separately named dependency.
-- Existing immutable definition JSON/digests and approvals are not rewritten.
ALTER FUNCTION cv.rubric_approval_valid_v1(jsonb,jsonb) RENAME TO rubric_approval_base_v1;
CREATE FUNCTION cv.rubric_approval_valid_v1(d jsonb,warnings jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,cv AS $$
DECLARE c jsonb; feature_text text; term text;
BEGIN
 IF cv.rubric_approval_base_v1(d,warnings) IS DISTINCT FROM true THEN RETURN false; END IF;
 FOR c IN SELECT * FROM jsonb_array_elements(d->'criteria') LOOP
  feature_text:=lower(normalize((c->>'title')||' '||(c->>'description'),NFC));
  FOREACH term IN ARRAY ARRAY['giới tính','tôn giáo','chủng tộc','tình trạng hôn nhân',
   'pregnancy','ethnicity','religion','marital status','gender','select by race',
   'candidate race','candidate age','date of birth','tuổi ứng viên','ngày sinh',
   'sexual orientation','disability status'] LOOP
   IF strpos(feature_text,term)>0 THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 -- Literal declaration checks are bounded; mandatory semantic review remains.
 -- This is not a claim to detect every protected-trait proxy or ambiguous prose.
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION cv.rubric_approval_valid_v1(jsonb,jsonb) FROM PUBLIC;
RESET ROLE;
REVOKE CREATE ON SCHEMA cv FROM cv_guard;
