#!/usr/bin/env bash
# Runs the integration test project against a throwaway PostgreSQL container, then removes it.
# The container is named opsx-next-testdb, listens on 127.0.0.1:5442, keeps data in tmpfs only.
set -euo pipefail
cd "$(dirname "$0")/.."

NAME=opsx-next-testdb
PORT=${OPSX_TEST_PORT:-5442}
PASS=$(openssl rand -hex 16)

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

docker run -d --name "$NAME" --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_USER=opsx_admin -e POSTGRES_PASSWORD="$PASS" -e POSTGRES_DB=postgres \
  -p "127.0.0.1:${PORT}:5432" postgres:17-alpine >/dev/null

for _ in $(seq 1 60); do
  docker exec "$NAME" pg_isready -U opsx_admin -d postgres >/dev/null 2>&1 && break
  sleep 1
done
sleep 1

export OPSX_TEST_ADMIN_URL="postgres://opsx_admin:${PASS}@127.0.0.1:${PORT}/postgres"
npx vitest run --project integration "$@"
