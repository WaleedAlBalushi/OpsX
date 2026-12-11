#!/usr/bin/env bash
# Scale check (final improvements part 2) on a THROWAWAY stack: loads test/fixtures/scale/seed-scale.sql with N
# customers and times the global overviews and a customer workspace's reads. Never point it at a real OpsX.
#   deploy/test-scale.sh <compose project> <env file> <base url> <admin user> <admin password> [N=100]
set -Eeuo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
P=$1 ENV=$2 BASE=$3 USER_=$4 PASS_=$5 N=${6:-100}
case "$P" in *smoke*|*flow*|*p2*|*p3*|*scale*) ;; *) echo "refusing: '$P' doesn't look like a throwaway project" >&2; exit 2 ;; esac
dc() { docker compose -p "$P" --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" "$@"; }
dc exec -T db psql -q -U opsx -d opsx -v n="$N" < "$ROOT/test/fixtures/scale/seed-scale.sql"
JAR=$(mktemp); trap 'rm -f "$JAR"' EXIT
curl -sS -c "$JAR" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' -d "{\"username\":\"$USER_\",\"password\":\"$PASS_\"}" "$BASE/api/auth/login" >/dev/null
get() { curl -sS -b "$JAR" -o /dev/null -w "%{http_code} %{time_total}s %{size_download}B" "$BASE/api$1"; }
CID=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT id FROM customers WHERE code = 'scale-001'")
for path in /telemetry/fleet /portfolio /ingestion/fleet /servers /server-files/targets "/telemetry/matrix?customerId=$CID" "/telemetry/history?customerId=$CID&hours=24" "/telemetry/history?customerId=$CID&hours=168"; do
  printf '  %-60s %s\n' "$path" "$(get "$path")"
done
