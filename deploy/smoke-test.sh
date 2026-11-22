#!/usr/bin/env bash
# End-to-end smoke test on a throwaway stack (project opsx-next-smoke, ports 5290/5451). Builds the current code,
# runs scripts/smoke.mjs, then removes the stack and its volumes. KEEP=1 leaves it running for a manual look; then
# remove it with: docker compose -p opsx-next-smoke -f deploy/docker-compose.yml --env-file deploy/.smoke.env down -v
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=deploy/.smoke.env
PROJECT=opsx-next-smoke
COMPOSE=(docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f deploy/docker-compose.yml)

umask 077
# A stack left by an earlier KEEP=1 run would keep its database (old passwords) and fail the new run's migrate step:
# remove that throwaway stack first. Only this script's own project (opsx-next-smoke) is touched.
if [[ -f "$ENV_FILE" ]]; then
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
fi
cat > "$ENV_FILE" <<EOF
OPSX_VERSION=0.1.0-dev
OPSX_WEB_PORT=5290
OPSX_DB_PORT=5451
OPSX_TEMPORAL_UI_PORT=8243
OPSX_DB_ADMIN_PASSWORD=$(openssl rand -hex 24)
OPSX_DB_APP_PASSWORD=$(openssl rand -hex 24)
TEMPORAL_DB_PASSWORD=$(openssl rand -hex 24)
OPSX_MASTER_KEYS=smoke:$(openssl rand -base64 32)
OPSX_SETUP_TOKEN=$(openssl rand -hex 24)
SMOKE_ADMIN_PASSWORD=$(openssl rand -hex 16)
EOF

cleanup() {
  if [[ "${KEEP:-0}" != "1" ]]; then
    "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    rm -f "$ENV_FILE"
  else
    echo "KEEP=1: stack left running on http://127.0.0.1:5290 (credentials in $ENV_FILE)"
  fi
}
trap cleanup EXIT

npm run build -w packages/crypto >/dev/null
"${COMPOSE[@]}" up -d --build --quiet-pull 2>&1 | grep -E 'Error|error' || true

set -a; . "$ENV_FILE"; set +a
SMOKE_BASE="http://127.0.0.1:5290" \
SMOKE_SETUP_TOKEN="$OPSX_SETUP_TOKEN" \
SMOKE_ADMIN_PASSWORD="$SMOKE_ADMIN_PASSWORD" \
SMOKE_COMPOSE="$(printf '%s\n' "${COMPOSE[@]}" | node -e 'console.log(JSON.stringify(require("fs").readFileSync(0,"utf8").trim().split("\n")))')" \
  node scripts/smoke.mjs
