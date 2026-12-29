#!/usr/bin/env bash
# Runs once, when the database volume is empty.
#   ims_migrator owns the schema and runs migrations (direct connection).
#   ims_app      is used by the API and worker (through PgBouncer). It is not a
#                superuser, owns no table and cannot bypass Row-Level Security.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v migrator_password="$IMS_MIGRATOR_PASSWORD" -v app_password="$IMS_APP_PASSWORD" <<'SQL'
CREATE ROLE ims_migrator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE CREATEDB PASSWORD :'migrator_password';
CREATE ROLE ims_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD :'app_password';

ALTER DATABASE ims OWNER TO ims_migrator;
REVOKE ALL ON DATABASE ims FROM PUBLIC;
GRANT CONNECT ON DATABASE ims TO ims_app;

ALTER SCHEMA public OWNER TO ims_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO ims_app;

-- Tables created later by migrations.
ALTER DEFAULT PRIVILEGES FOR ROLE ims_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ims_app;
ALTER DEFAULT PRIVILEGES FOR ROLE ims_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO ims_app;
SQL
