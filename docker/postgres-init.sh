#!/bin/bash
# Fresh-cluster init (M4 deploy): two databases (the app store and the DBOS
# system store) plus the restricted app role. The app password comes from the
# environment (compose interpolates it) — never a hardcoded credential.
set -e

: "${APP_PASSWORD:?APP_PASSWORD must be set (the speedai_app role's password)}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<-EOSQL
	CREATE ROLE speedai_app LOGIN PASSWORD '${APP_PASSWORD}';
	CREATE DATABASE speedai;
	CREATE DATABASE speedai_dbos_system;
EOSQL
