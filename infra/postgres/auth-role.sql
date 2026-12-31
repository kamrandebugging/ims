-- Before a person has chosen an institute, the login must list the institutes they belong
-- to. It does that as ims_auth, a role with no password that can only read the rows of the
-- one person named in app.user_id. ims_app does not inherit it: it must ask with
-- "SET LOCAL ROLE ims_auth", so no normal query ever sees another institute's rows.
--
-- It runs by itself when the database volume is empty, after create-roles.sh.
-- It is safe to run again, for a database that was created before this file.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ims_auth') THEN
    CREATE ROLE ims_auth NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
  END IF;
END
$$;

GRANT ims_auth TO ims_app WITH INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO ims_auth;
