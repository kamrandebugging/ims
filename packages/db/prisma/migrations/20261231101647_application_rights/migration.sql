-- The application gets only the rights it needs (ims_app is created by
-- infra/postgres/create-roles.sh, with SELECT, INSERT, UPDATE and DELETE by default).

-- It has no use for the migration history. The table is missing in Prisma's shadow database.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE "_prisma_migrations" FROM ims_app;
  END IF;
END
$$;

-- An institute is suspended, not removed. An account is shared by all institutes, so no
-- request may remove one.
REVOKE DELETE ON "tenants", "users" FROM ims_app;
