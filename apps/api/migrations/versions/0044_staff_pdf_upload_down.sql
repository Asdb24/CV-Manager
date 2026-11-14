DROP TRIGGER staff_pdf_require_admission ON cv.file_intent;
DROP FUNCTION cv.staff_pdf_require_admission_v1();
DROP FUNCTION cv.staff_pdf_list_v1(text,uuid,integer,integer,uuid),
 cv.staff_pdf_registered_v1(text,uuid,integer,uuid),
 cv.staff_pdf_admit_v1(text,uuid,integer,uuid,integer),
 cv.staff_pdf_reserve_v1(text,uuid,integer,uuid,bigint,cv.digest,integer,boolean,text,boolean);
DROP INDEX cv.file_intent_staff_pdf_lookup;
DROP TABLE cv.staff_pdf_upload;
