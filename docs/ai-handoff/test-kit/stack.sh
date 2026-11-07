# Throwaway stack for this work session. Test data only here. "up" builds and seeds; "web"/"api" rebuild; "down" removes it.
set -uo pipefail
SC=$(dirname "$(readlink -f "$0")"); ROOT=$HOME/OpsX-v2; P=opsx-v2-ui; ENV=$SC/.env; JAR=$SC/.jar; BASE=http://127.0.0.1:5191
dc() { docker compose -p $P --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" "$@"; }
call() { curl -sS -b "$JAR" -c "$JAR" -X "$1" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' ${3:+-d "$3"} "$BASE/api$2"; }
case "${1:-}" in
down) dc down -v >/dev/null 2>&1; rm -f "$ENV" "$JAR"; echo removed ;;
web) dc up -d --build web >/dev/null 2>&1; echo web ;;
api) dc up -d --build >/dev/null 2>&1; echo api ;;
sql) dc exec -T db psql -q -U opsx -d opsx ;;
up)
  TOKEN=$(openssl rand -hex 16)
  cat >"$ENV" <<E
OPSX_BIND=127.0.0.1
OPSX_WEB_PORT=5191
OPSX_DB_PORT=5451
POSTGRES_PASSWORD=$(openssl rand -hex 16)
OPSX_MASTER_KEY=$(openssl rand -base64 32)
OPSX_SETUP_TOKEN=$TOKEN
E
  (cd $ROOT/server && npm run build >/dev/null 2>&1)
  dc up -d --build >/dev/null 2>&1
  for _ in $(seq 1 60); do curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break; sleep 2; done
  call POST /auth/setup "{\"setupToken\":\"$TOKEN\",\"name\":\"Ada\",\"email\":\"admin@lab.io\",\"password\":\"long-password-123\"}" >/dev/null
  call POST /auth/login '{"email":"admin@lab.io","password":"long-password-123"}' >/dev/null
  SECRET=$(call POST /auth/mfa/enroll/start | sed -E 's/.*"secret":"([A-Z2-7]+)".*/\1/')
  CODE=$(docker run --rm -v "$ROOT/server/dist:/d:ro" node:22-alpine node -e "const t=require('/d/security/totp.js');console.log(t.totpAt('$SECRET',t.currentStep()))")
  call POST /auth/mfa/enroll/confirm "{\"code\":\"$CODE\"}" | cut -c1-50; echo
  : no seed, real temporary Splunk only
  ;;
esac
