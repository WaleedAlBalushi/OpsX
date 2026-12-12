#!/usr/bin/env bash
# UI fixtures (final improvements part 3) on a THROWAWAY stack: two customers, an AWS account with resources and the
# coverage a real account shows, recovery agents, storage and backups. For screenshots and page checks without real AWS
# or servers. Never point it at a real OpsX.
#   deploy/test-ui-fixtures.sh <compose project> <env file> <base url> <admin user> <admin password>
set -Eeuo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
P=$1 ENV=$2 BASE=$3 USER_=$4 PASS_=$5
case "$P" in *smoke*|*flow*|*p2*|*p3*|*scale*|*ui*) ;; *) echo "refusing: '$P' doesn't look like a throwaway project" >&2; exit 2 ;; esac
dc() { docker compose -p "$P" --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" "$@"; }
# The collector and worker would replace fixture rows with failed reads (no AWS here).
dc stop aws-collector worker >/dev/null 2>&1 || true
dc exec -T db psql -q -v ON_ERROR_STOP=1 -U opsx -d opsx < "$ROOT/test/fixtures/ui/seed-ui.sql"
dc exec -T db psql -q -v ON_ERROR_STOP=1 -U opsx -d opsx < "$ROOT/test/fixtures/ui/seed-ui-allowances.sql"
dc exec -T db psql -q -v ON_ERROR_STOP=1 -U opsx -d opsx < "$ROOT/test/fixtures/ui/seed-ui-telemetry.sql"
dc exec -T db psql -q -v ON_ERROR_STOP=1 -U opsx -d opsx < "$ROOT/test/fixtures/ui/seed-ui-cost.sql"
JAR=$(mktemp); trap 'rm -f "$JAR"' EXIT
curl -sS -c "$JAR" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' -d "{\"username\":\"$USER_\",\"password\":\"$PASS_\"}" "$BASE/api/auth/login" >/dev/null
[ "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM recovery_packages WHERE name LIKE 'opsx-recovery-fixture-%'")" != "0" ] ||
curl -fsS -b "$JAR" "$BASE/api/recovery/workspace" | python3 "$ROOT/test/fixtures/ui/seed-ui-backups.py" | dc exec -T db psql -q -v ON_ERROR_STOP=1 -U opsx -d opsx
dc exec -T db psql -tA -U opsx -d opsx -c "SELECT (SELECT count(*) FROM aws_resources) AS aws, (SELECT count(*) FROM recovery_packages) AS backups, (SELECT count(*) FROM backup_repos) AS repos"
