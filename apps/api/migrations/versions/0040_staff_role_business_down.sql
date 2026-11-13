-- Authority/provenance cutover is forward-only, including empty installations.
-- A later reviewed forward revision must repair an executed revision.
DO $$ BEGIN RAISE EXCEPTION 'FORWARD_ONLY_ROLE_AUTHORITY'; END $$;
