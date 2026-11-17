DROP FUNCTION cv.staff_pdf_parse_finish_v1(text,uuid,integer,uuid,uuid,cv.digest,cv.digest,text,text,cv.digest),
 cv.staff_pdf_parse_claim_v1(text,uuid,integer,uuid,cv.digest,integer,integer),
 cv.staff_pdf_parse_read_v1(text,uuid,integer,uuid,cv.digest,text,integer),
 cv.staff_pdf_parse_source_v1(cv.auth_installation,cv.privacy_scope,uuid),
 cv.staff_pdf_result_mac_v1(bytea,bytea),cv.staff_pdf_enroll_signer_v1(text,bytea);
DROP FUNCTION cv.staff_pdf_assertion_shape_v1(jsonb),cv.staff_pdf_date_shape_v1(jsonb),
 cv.staff_pdf_fields_v1(jsonb,jsonb);
DROP TABLE cv.staff_pdf_parse_attempt,cv.staff_pdf_extraction,cv.staff_pdf_extraction_signer;
