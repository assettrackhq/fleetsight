#!/bin/sh
# Runs as the postgres superuser when the volume is empty (docker-entrypoint-initdb.d), and again
# from install.sh on every start. It creates the server's login if missing and updates its password
# and ownership from the current .env, so an existing cluster keeps its data and needs no new
# volume.
#
# The server must not connect as a superuser: a superuser skips FORCE ROW LEVEL SECURITY and every
# policy. It connects as routly_app instead, which owns the database and the schema and may
# create roles, because the migrations create fs_app and fs_system. CREATEROLE is the whole of its
# power over the cluster; it is not a superuser, has no BYPASSRLS and cannot create databases.
# The superuser stays for administration and for pg_dump, which has to read past the policies.
: "${FS_DB_APP_PASSWORD:?set the password of the role the server connects as}"

psql -v ON_ERROR_STOP=1 \
	--username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
\getenv app_password FS_DB_APP_PASSWORD
-- The statements below are not logged.
SET log_statement = 'none'; SET log_min_error_statement = 'panic'; SET log_min_duration_statement = -1;
SET log_min_duration_sample = -1; SET log_transaction_sample_rate = 0; SET track_activities = off;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'routly_app') THEN
    CREATE ROLE routly_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB CREATEROLE;
  END IF;
END
$$;
ALTER ROLE routly_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB CREATEROLE
  PASSWORD :'app_password';
ALTER DATABASE :"DBNAME" OWNER TO routly_app;
-- An install from before the routly_app login ran the server as the superuser, so its tables,
-- schemas and migration history belong to that login. Hand the application's objects in this
-- database to the login the server uses now; on a cluster that already transferred them this
-- changes nothing. REASSIGN OWNED cannot be used here: the superuser created by the image also
-- owns template databases, which it refuses to reassign.
DO $$
DECLARE
  target text := 'routly_app';
  old_role oid := (SELECT oid FROM pg_roles WHERE rolname = current_user);
  obj record;
BEGIN
  FOR obj IN
    SELECT n.nspname, c.relname, c.relkind,
      EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
          AND d.refclassid = 'pg_class'::regclass AND d.refobjsubid > 0
          AND d.deptype IN ('a', 'i')
      ) AS follows_table
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relowner = old_role
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp%'
  LOOP
    IF obj.relkind IN ('r', 'p') THEN
      EXECUTE format('ALTER TABLE %I.%I OWNER TO %I', obj.nspname, obj.relname, target);
    ELSIF obj.relkind = 'v' THEN
      EXECUTE format('ALTER VIEW %I.%I OWNER TO %I', obj.nspname, obj.relname, target);
    ELSIF obj.relkind = 'm' THEN
      EXECUTE format('ALTER MATERIALIZED VIEW %I.%I OWNER TO %I', obj.nspname, obj.relname, target);
    ELSIF obj.relkind = 'S' AND NOT obj.follows_table THEN
      EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO %I', obj.nspname, obj.relname, target);
    ELSIF obj.relkind = 'f' THEN
      EXECUTE format('ALTER FOREIGN TABLE %I.%I OWNER TO %I', obj.nspname, obj.relname, target);
    END IF;
  END LOOP;
  FOR obj IN
    SELECT nspname FROM pg_namespace
    WHERE nspowner = old_role
      AND nspname NOT IN ('pg_catalog', 'information_schema')
      AND nspname NOT LIKE 'pg_toast%'
      AND nspname NOT LIKE 'pg_temp%'
  LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO %I', obj.nspname, target);
  END LOOP;
  FOR obj IN
    SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prokind
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proowner = old_role
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp%'
  LOOP
    EXECUTE format('ALTER %s %I.%I(%s) OWNER TO %I',
      CASE WHEN obj.prokind = 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END,
      obj.nspname, obj.proname, obj.args, target);
  END LOOP;
END
$$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fs_app')
    AND NOT pg_has_role('routly_app', 'fs_app', 'MEMBER') THEN
    EXECUTE 'GRANT fs_app TO routly_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fs_system')
    AND NOT pg_has_role('routly_app', 'fs_system', 'MEMBER') THEN
    EXECUTE 'GRANT fs_system TO routly_app WITH INHERIT FALSE, SET TRUE';
  END IF;
END
$$;
-- Default privileges belong to the role that creates the objects, not to the database or schema,
-- so making routly_app the owner of the tables does not move the grants 0000 and 0004 attached to
-- the old owner. Attach the same table and sequence grants to routly_app, or a later migration
-- leaves its new table unreadable to fs_app and fs_system. The roles exist only once migrations
-- have created them; on a fresh cluster they attach these defaults themselves.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fs_app') THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE routly_app IN SCHEMA public '
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fs_app';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE routly_app IN SCHEMA public '
      'GRANT USAGE, SELECT ON SEQUENCES TO fs_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fs_system') THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE routly_app IN SCHEMA public '
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fs_system';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE routly_app IN SCHEMA public '
      'GRANT USAGE, SELECT ON SEQUENCES TO fs_system';
  END IF;
END
$$;
SQL
