DROP FUNCTION cv.fact_review_write_v1(text,uuid,integer,uuid,cv.digest,integer,integer,uuid,jsonb,integer);
DROP FUNCTION cv.fact_review_list_v1(text,uuid,integer,uuid,cv.digest);
DROP FUNCTION cv.fact_review_extraction_v1(cv.auth_installation,cv.privacy_scope,cv.file_intent,uuid,cv.digest);
DROP FUNCTION cv.fact_review_record_v1(cv.fact_review);
DROP TABLE cv.fact_review;
