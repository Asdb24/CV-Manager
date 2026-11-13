-- The existing migration runner governs downgrade eligibility. No row changes.
SET ROLE cv_guard;
DROP FUNCTION cv.staff_access();
RESET ROLE;
