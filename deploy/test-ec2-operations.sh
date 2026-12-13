#!/usr/bin/env bash
# Start, stop and reboot of an EC2 instance end to end through OpsX, on a throwaway OpsX stack and a stand-in for AWS
# that really changes state (test/fixtures/fake-ec2.py). OpsX's own code does everything: live state, policy, preview,
# approval, the change role with its external ID, one write, read-back, audit and change history. No AWS account is used.
#   deploy/test-ec2-operations.sh          KEEP=1 leaves the stack running, to look at the pages
set -Eeuo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
P=opsx-ui-ec2 AWS=opsx-ui-ec2-aws
ENV=$(mktemp) A=$(mktemp) E=$(mktemp) L=$(mktemp) V=$(mktemp) W=$(mktemp -d /tmp/opsx-ec2.XXXXXX)
WEB=http://127.0.0.1:5197 BASE=http://127.0.0.1:5197/api
PASS=0 FAIL=0
dc() { docker compose -p $P --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" -f "$W/override.yml" "$@"; }
wipe() { docker rm -f $AWS >/dev/null 2>&1 || true; docker ps -aq --filter "label=com.docker.compose.project=$P" | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker volume ls -q --filter "label=com.docker.compose.project=$P" | xargs -r docker volume rm >/dev/null 2>&1 || true; docker network rm ${P}_default >/dev/null 2>&1 || true; }
cleanup() { [ "${KEEP:-0}" = 1 ] && { echo "Kept: $WEB (ada / long-password-123); the next run removes it."; return; }; wipe; rm -rf "$ENV" "$A" "$E" "$L" "$V" "$W"; }
trap 'rc=$?; cleanup; exit $rc' EXIT
wipe
check() { if [[ "$3" == *"$2"* ]]; then PASS=$((PASS + 1)); printf '  ✓ %s\n' "$1"; else FAIL=$((FAIL + 1)); printf '  ✕ %s\n    expected: %s\n    got: %s\n' "$1" "$2" "${3:0:500}"; fi; }
call() { curl -sS -b "$1" -c "$1" -X "$2" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' ${4:+-d "$4"} -w ' HTTP%{http_code}' "$BASE$3"; }
json() { python3 -c "import json,sys; d=json.loads(sys.stdin.read().rsplit(' HTTP',1)[0]); print($1)"; }
id_of() { json 'd["id"]' <<<"$1"; }
sql() { dc exec -T db psql -tA -U opsx -d opsx -c "$1"; }
aws_calls() { docker exec $AWS cat /calls.log 2>/dev/null || true; }
aws_set() { docker exec $AWS python3 -c "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/set?$1')"; }

cat >"$ENV" <<EOF
OPSX_BIND=127.0.0.1
OPSX_WEB_PORT=5197
OPSX_DB_PORT=5457
POSTGRES_PASSWORD=$(openssl rand -hex 16)
OPSX_MASTER_KEY=$(openssl rand -base64 32)
OPSX_SETUP_TOKEN=$(openssl rand -hex 16)
EOF
# OpsX talks to the stand-in instead of AWS (test only; never set in production).
cat >"$W/override.yml" <<EOF
x-test-aws: &test-aws
  AWS_ENDPOINT_URL: http://aws:8000
  AWS_ACCESS_KEY_ID: READER
  AWS_SECRET_ACCESS_KEY: opsx-ec2-test
  AWS_REGION: eu-north-1
services:
  api: { environment: *test-aws }
  operator: { environment: *test-aws }
EOF
echo "Starting a throwaway OpsX and a stand-in for AWS…"
dc up -d --build >/dev/null 2>&1
for _ in $(seq 1 90); do curl -fsS "$BASE/health" >/dev/null 2>&1 && break; sleep 2; done
docker run -d --name $AWS --network ${P}_default --network-alias aws -v "$ROOT/test/fixtures/fake-ec2.py:/fake-ec2.py:ro" python:3.12-alpine python3 /fake-ec2.py >/dev/null

call "$A" POST /auth/setup '{"name":"Ada Admin","username":"ada","password":"long-password-123"}' >/dev/null
call "$A" POST /auth/login '{"username":"ada","password":"long-password-123"}' >/dev/null
person() { local u t; u=$(call "$A" POST /users "{\"name\":\"$2\",\"username\":\"$3\",\"role\":\"$4\"}"); t=$(json 'd["temporaryPassword"]' <<<"$u")
  call "$1" POST /auth/login "{\"username\":\"$3\",\"password\":\"$t\"}" >/dev/null; call "$1" POST /auth/password "{\"current\":\"$t\",\"next\":\"$3-own-password-1\"}" >/dev/null; }
person "$E" "Eve Engineer" eve engineer; person "$L" "Sam Lead" sam soc_lead; person "$V" "Vic Viewer" vic viewer
bash "$ROOT/deploy/test-ui-fixtures.sh" $P "$ENV" "$WEB" ada long-password-123 >/dev/null
ACC=ab000000-0000-4000-8000-000000000001
row() { sql "SELECT id FROM aws_resources WHERE type = 'ec2_instance' AND name = '$1'"; }
R=$(row aster-splunk-01) SELF=$(row opsx-01)
cat_of() { call "${2:-$E}" GET "/aws/operations/catalog?resourceRow=$1&live=1"; }
why() { json "next(str(a['unavailable']) for a in d['actions'] if a['id']=='$1')"; }
preview() { call "$E" POST /aws/operations/preview "{\"action\":\"$1\",\"resourceRow\":\"$2\"}"; }
request() { local p; p=$(preview "$1" "$2"); call "${3:-$E}" POST /aws/operations "{\"action\":\"$1\",\"resourceRow\":\"$2\",\"stateHash\":\"$(json 'd["state_hash"]' <<<"$p")\",\"idempotencyKey\":\"$(cat /proc/sys/kernel/random/uuid)\",\"note\":\"test\"}"; }
finish() { local o; for _ in $(seq 1 60); do o=$(call "$E" GET "/aws/operations/$1"); [[ "$(json 'd["status"]' <<<"$o")" =~ ^(succeeded|failed|unknown|partial)$ ]] && break; sleep 3; done; echo "$o"; }

echo "Who may do what"
C=$(cat_of "$R")
check "the state is read from AWS when the page opens" '"state":{"value":"running","live":true' "$C"
check "without a change connection OpsX only reads" 'can only read this account' "$(why ec2.stop <<<"$C")"
check "a viewer has no operations" 'HTTP403' "$(cat_of "$R" "$V")"
XID=$(openssl rand -hex 16); docker exec $AWS sh -c "echo $XID > /external-id"
CC=$(call "$A" POST /aws/operations/connections "{\"accountRef\":\"$ACC\",\"tier\":\"routine\",\"roleArn\":\"arn:aws:iam::111122223333:role/OpsX-Operator-Routine\",\"externalId\":\"$XID\"}")
check "without a policy everything is denied" 'olic' "$(why ec2.stop <<<"$(cat_of "$R")")"
call "$A" POST /aws/operations/policies '{"effect":"allow","roles":["engineer","soc_lead","admin"],"actions":["ec2.start","ec2.stop","ec2.reboot"],"note":"test: power"}' >/dev/null
C=$(cat_of "$R")
check "running: stop is offered" 'None' "$(why ec2.stop <<<"$C")"
check "running: reboot is offered" 'None' "$(why ec2.reboot <<<"$C")"
check "running: start isn't, and says why" 'It is running; this needs it stopped' "$(why ec2.start <<<"$C")"

echo "OpsX's own server"
C=$(cat_of "$SELF")
check "stop is refused" 'OpsX itself runs on' "$(why ec2.stop <<<"$C")"
check "reboot is refused" 'OpsX itself runs on' "$(why ec2.reboot <<<"$C")"
check "the preview refuses it too" 'OpsX itself runs on' "$(preview ec2.stop "$SELF")"
check "and so does a request sent past the page" 'OpsX itself runs on' "$(request ec2.stop "$SELF" "$A")"

echo "Stop, with approval"
check "the preview names the customer its page names" '"customer":"Aster Finance"' "$(preview ec2.stop "$R")"
O=$(request ec2.stop "$R"); OP=$(id_of "$O")
check "waits for an approver" '"status":"pending_approval"' "$O"
check "the requester can't approve" 'HTTP403' "$(call "$E" POST "/aws/operations/$OP/approve" '{}')"
check "the page shows the open operation" '"action":"ec2.stop"' "$(cat_of "$R" | json 'json.dumps(d["busy"],separators=(",",":"))')"
check "nothing was sent to AWS before the approval" '0' "$(aws_calls | grep -cE 'Stop|Start|Reboot')"
check "a SOC lead approves" 'HTTP2' "$(call "$L" POST "/aws/operations/$OP/approve" '{"note":"ok"}')"
O=$(finish "$OP")
check "verified by reading AWS again" '"status":"succeeded"' "$O"
check "sent once, with the change role, in this operation's session" "1 StopInstances OpsX-Operator-Routine opsx-op-$(json 'd["number"]' <<<"$O")" "$(aws_calls | grep StopInstances | sort | uniq -c | sed 's/^ *//')"
C=$(cat_of "$R")
check "the page follows AWS: stopped" '"value":"stopped","live":true' "$C"
check "stopped: start is offered" 'None' "$(why ec2.start <<<"$C")"
check "stopped: stop isn't" 'It is stopped; this needs it running' "$(why ec2.stop <<<"$C")"

echo "Start, allowed by the policy without approval"
O=$(request ec2.start "$R")
check "queued at once" '"status":"queued"' "$O"
check "verified as running" '"status":"succeeded"' "$(finish "$(id_of "$O")")"

echo "Reboot, with approval"
OP=$(id_of "$(request ec2.reboot "$R")")
call "$L" POST "/aws/operations/$OP/approve" '{}' >/dev/null
O=$(finish "$OP")
check "verified by both status checks" '"status_checks":"passed"' "$O"
check "sent once" '1' "$(aws_calls | grep -c RebootInstances)"

echo "Something changed between preview and approval"
OP=$(id_of "$(request ec2.stop "$R")")
aws_set "id=i-0a51000000a5e7&state=stopped"
call "$L" POST "/aws/operations/$OP/approve" '{}' >/dev/null
check "refused: the resource changed" 'changed after the preview' "$(finish "$OP")"
check "and no second stop was sent" '1' "$(aws_calls | grep -c StopInstances)"
aws_set "id=i-0a51000000a5e7&state=running"

echo "Record"
AUD=$(call "$A" GET "/audit?limit=200")
check "the request is in the audit log" 'operation.requested' "$AUD"
check "the approval too" 'operation.approved' "$AUD"
if [[ "$AUD" == *"$XID"* ]]; then check "the external ID isn't" absent present; else check "the external ID isn't" x x; fi
dc start worker >/dev/null 2>&1
for _ in $(seq 1 45); do [ "$(sql "SELECT count(*) FROM activity_events WHERE resources @> '[{\"id\":\"i-0a51000000a5e7\"}]'")" -gt 3 ] && break; sleep 3; done
check "change history holds the operations on this instance" 'operation.requested,operation.succeeded' "$(sql "SELECT string_agg(DISTINCT action, ',') FROM activity_events WHERE resources @> '[{\"id\":\"i-0a51000000a5e7\"}]'")"
check "the hash chain holds" 'intact' "$(dc exec -T api node dist/activity/verify-cli.js 2>&1 | tr '[:upper:]' '[:lower:]')"
dc stop worker >/dev/null 2>&1

echo "AWS doesn't answer"
docker stop -t 1 $AWS >/dev/null
C=$(cat_of "$R")
check "the stored state is shown, and the page says so" "couldn't be read from AWS" "$C"
check "never as live" '"live":false' "$C"
docker start $AWS >/dev/null

echo; echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
