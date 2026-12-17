#!/bin/sh
# Runs once, when the postgres volume is first created (docker-entrypoint-initdb.d).
# The API and migrations connect as orbyte_app: a plain owner role, because row-level security never applies to superusers.
set -eu
psql -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE orbyte_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD :'pw';
ALTER DATABASE orbyte OWNER TO orbyte_app;
ALTER SCHEMA public OWNER TO orbyte_app;
SQL
