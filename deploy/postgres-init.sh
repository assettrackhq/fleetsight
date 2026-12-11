#!/bin/sh
# Runs once, as the superuser, when the postgres volume is empty (docker-entrypoint-initdb.d).
#
# The server must not connect as a superuser: a superuser skips FORCE ROW LEVEL SECURITY and every
# policy. It connects as fleetsight_app instead, which owns the database and the schema and may
# create roles, because the migrations create fs_app and fs_system. CREATEROLE is the whole of its
# power over the cluster; it is not a superuser, has no BYPASSRLS and cannot create databases.
# The superuser stays for administration and for pg_dump, which has to read past the policies.
: "${FS_DB_APP_PASSWORD:?set the password of the role the server connects as}"

psql -v ON_ERROR_STOP=1 -v app_password="$FS_DB_APP_PASSWORD" \
	--username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE fleetsight_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB CREATEROLE
  PASSWORD :'app_password';
ALTER DATABASE :"DBNAME" OWNER TO fleetsight_app;
SQL
