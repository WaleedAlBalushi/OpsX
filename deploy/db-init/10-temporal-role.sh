#!/bin/sh
# Runs once, on a fresh database volume: a separate login role for Temporal and its two databases, owned by it.
# Temporal's auto-setup then only installs its schema (SKIP_DB_CREATE). OpsX's own roles come from `migrate`.
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v pw="$TEMPORAL_DB_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE temporal LOGIN PASSWORD %L', :'pw') \gexec
CREATE DATABASE temporal OWNER temporal;
CREATE DATABASE temporal_visibility OWNER temporal;
SQL
