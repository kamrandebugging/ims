-- The outbox relay in the worker reads the events of every institute. It does that as
-- ims_relay, a role with no password that can reach the outbox table and nothing else.
-- ims_app does not inherit it: it must ask with "SET LOCAL ROLE ims_relay", so no
-- normal query ever sees another institute's rows.
--
-- It runs by itself when the database volume is empty, after create-roles.sh.
-- It is safe to run again, for a database that was created before this file.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ims_relay') THEN
    CREATE ROLE ims_relay NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
  END IF;
END
$$;

GRANT ims_relay TO ims_app WITH INHERIT FALSE, SET TRUE;
GRANT USAGE ON SCHEMA public TO ims_relay;
