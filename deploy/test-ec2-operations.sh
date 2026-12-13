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
echo "From read-only to approved changes, without pasting a role"
M=$(call "$A" GET "/aws/operations/manage/$ACC")
CMD=$(json 'd["command"]' <<<"$M")
check "an engineer can't enable it" 'HTTP403' "$(call "$E" GET "/aws/operations/manage/$ACC")"
check "the command names the role OpsX really runs as" 'Principal=arn:aws:iam::111122223333:role/OpsXReadOnly Regions=eu-north-1' "$CMD"
TPL=$(python3 -c "import base64,gzip,re,sys; print(gzip.decompress(base64.b64decode(re.search(r'echo (H4sI[A-Za-z0-9+/=]+)', sys.stdin.read()).group(1))).decode())" <<<"$CMD")
check "its trust policy has a principal AWS accepts" '{"AWS":{"Ref":"Principal"}}' "$TPL"
check "and allows no more than the routine actions, in the account's Regions" '"aws:RequestedRegion":{"Ref":"Regions"}' "$TPL"
XID=$(python3 -c "import json,sys; print(json.load(sys.stdin)['Resources']['RoutineRole']['Properties']['AssumeRolePolicyDocument']['Statement'][0]['Condition']['StringEquals']['sts:ExternalId'])" <<<"$TPL")
BT=$(call "$A" GET "/aws/operations/iam?accountRef=$ACC&tier=build")
check "the policies to copy by hand have a real principal too" '"AWS":"arn:aws:iam::111122223333:role/OpsXReadOnly"' "$BT"
check "build tier: deletes only restore-test volumes" 'OpsXDeleteOnlyRestoreTests' "$BT"
check "before the administrator ran it: nothing is claimed" 'No management role answers yet' "$(call "$A" POST "/aws/operations/manage/$ACC/check")"
check "and nothing was registered" '0' "$(sql "SELECT count(*) FROM aws_change_connections")"
docker exec $AWS sh -c "echo $XID > /external-id"
G=$(call "$A" POST "/aws/operations/manage/$ACC/check")
check "after it: OpsX finds the role and checks it without changing anything" '"ready":["routine"]' "$G"
check "every action was tried with DryRun only" '0' "$(aws_calls | grep -c Instances)"
check "each change may be requested and needs an approval" 'approve|{engineer,soc_lead,admin}' "$(sql "SELECT effect, roles FROM operation_policies WHERE note LIKE '%management enabled%'")"
call "$A" POST "/aws/operations/manage/$ACC/check" >/dev/null
check "looking again makes nothing twice" '1|1' "$(sql "SELECT (SELECT count(*) FROM aws_change_connections), (SELECT count(*) FROM operation_policies)")"
check "now stop needs an approval, nothing more" 'None' "$(why ec2.stop <<<"$(cat_of "$R")")"
call "$A" DELETE "/aws/operations/policies/$(sql "SELECT id FROM operation_policies")" >/dev/null
echo "Operations"
check "without a policy everything is denied" 'olic' "$(why ec2.stop <<<"$(cat_of "$R")")"
call "$A" POST /aws/operations/policies '{"effect":"allow","roles":["engineer","soc_lead","admin"],"actions":["ec2.start","ec2.stop","ec2.reboot"],"note":"test: power"}' >/dev/null
C=$(cat_of "$R")
check "running: stop is offered" 'None' "$(why ec2.stop <<<"$C")"
check "running: reboot is offered" 'None' "$(why ec2.reboot <<<"$C")"
check "running: start isn't, and says why" 'It is running; this needs it stopped' "$(why ec2.start <<<"$C")"

TAG=$(json 'd["command"]' <<<"$M" | grep -oE "OpsX-Manage-[0-9a-f]+" | head -1 | cut -d- -f3)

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
check "sent once, with the change role, in this operation's session" "1 StopInstances OpsX-Operator-Routine-$TAG opsx-op-$(json 'd["number"]' <<<"$O")" "$(aws_calls | grep StopInstances | sort | uniq -c | sed 's/^ *//')"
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

echo "Who changed what"
SRV=$(json 'd["id"]' <<<"$(call "$A" POST /servers '{"name":"audit-01","address":"10.9.9.9","environment":"lab"}')")
call "$L" PUT "/servers/$SRV" '{"name":"audit-01","address":"10.9.9.10","environment":"lab"}' >/dev/null
call "$E" PUT "/servers/$SRV" '{"name":"hacked","address":"10.9.9.11"}' >/dev/null
call "$E" DELETE "/servers/$SRV" >/dev/null; call "$E" DELETE "/servers/$SRV" >/dev/null
sql "UPDATE servers SET environment = 'by-hand' WHERE id = '$SRV'" >/dev/null
call "$A" POST /users '{"name":"Tom Test","username":"tom","role":"viewer"}' >/dev/null
for t in audit_log activity_events record_changes; do check "$t can't be emptied or edited" 'append-only' "$(sql "TRUNCATE $t" 2>&1; true)$(sql "DELETE FROM $t" 2>&1; true)"; done

echo "Record"
AUD=$(call "$A" GET "/audit?limit=200")
check "the request is in the audit log" 'operation.requested' "$AUD"
check "the approval too" 'operation.approved' "$AUD"
if [[ "$AUD" == *"$XID"* ]]; then check "the external ID isn't" absent present; else check "the external ID isn't" x x; fi
dc start worker >/dev/null 2>&1
for _ in $(seq 1 45); do [ "$(sql "SELECT count(*) FROM activity_events WHERE resources @> '[{\"id\":\"i-0a51000000a5e7\"}]'")" -gt 3 ] && break; sleep 3; done
check "change history holds the operations on this instance" 'operation.requested,operation.succeeded' "$(sql "SELECT string_agg(DISTINCT action, ',') FROM activity_events WHERE resources @> '[{\"id\":\"i-0a51000000a5e7\"}]'")"
for _ in $(seq 1 40); do [ "$(sql "SELECT count(*) FROM activity_events WHERE source = 'record' AND resources @> '[{\"id\":\"$SRV\"}]'")" -gt 0 ] && break; sleep 3; done
AC=$(call "$A" GET "/activity?kind=changes&resource=$SRV")
one() { python3 -c "import json,sys; d=json.loads(sys.stdin.read().rsplit(' HTTP',1)[0]); r=[x for x in d['rows'] if $1]; print(json.dumps(r[0] if r else None))" <<<"$AC"; }
ID=$(python3 -c "import json,sys; print(json.loads(sys.stdin.read())['id'])" <<<"$(one "x['action']=='server.updated' and x['actor']=='sam'")")
D=$(call "$A" GET "/activity/$ID")
check "an update names the person, their role then and where it came from" '"role":"soc_lead"' "$D"
check "and the permanent user id" "$(sql "SELECT id FROM users WHERE username='sam'")" "$D"
check "with the value before and after" '10.9.9.9 10.9.9.10' "$(json 'd["before"]["address"]+" "+d["after"]["address"]' <<<"$D")"
check "a change made in the database names nobody" "Changed directly in the database" "$(one "x['source']=='record' and x['action']=='server.updated'")"
check "refused tries are recorded, the same one once a minute" 'eve|2' "$(sql "SELECT actor_label, count(*) FROM audit_log WHERE action='request.denied' AND detail::text LIKE '%$SRV%' GROUP BY 1")"
check "an engineer doesn't see sign-ins and refusals" '0' "$(call "$E" GET "/activity?kind=changes&q=request.denied" | json 'len(d["rows"])')"
check "no password or hash reaches the records" '0' "$(sql "SELECT count(*) FROM activity_events e WHERE e::text ~* 'scrypt|argon|temporaryPassword|\"password_hash\": \"[^\[]'")"
check "an operation's entries share one id, with the approver" '"decision": "approve"' "$(sql "SELECT evidence FROM activity_events WHERE action = 'operation.succeeded' AND evidence::text LIKE '%sam%' LIMIT 1")"
CORR=$(sql "SELECT evidence->>'correlation_id' FROM activity_events WHERE action='operation.succeeded' ORDER BY id LIMIT 1")
check "following that id shows request, approval and result" 'operation.approved,operation.requested,operation.succeeded' "$(sql "SELECT string_agg(DISTINCT action, ',' ORDER BY action) FROM activity_events WHERE evidence->>'correlation_id' = '$CORR' AND action LIKE 'operation.%'")"
check "the export carries who, role and values" 'actor_user_id,actor_type,actor_role,origin' "$(curl -sS -b "$A" "$BASE/activity/export?kind=changes&format=csv" | head -1 | tr -d '"')"
call "$A" POST /auth/logout '{}' >/dev/null; call "$A" POST /auth/login '{"username":"ada","password":"long-password-123"}' >/dev/null
check "signing out is recorded" '1' "$(sql "SELECT count(*) FROM audit_log WHERE action='auth.logout'")"

echo "Counts, reasons and measured hours"
ALL=$(call "$A" GET "/aws/inventory?accountId=$ACC"); NET=$(call "$A" GET "/aws/inventory?accountId=$ACC&category=network")
facet() { json 'sorted((f["category"],f["type"],f["region"],f["n"]) for f in d["facets"])'; }
check "choosing a category doesn't change the other counts" "$(facet <<<"$ALL")" "$(facet <<<"$NET")"
check "All is the sum of the categories and what is listed" 'True' "$(json 'sum(f["n"] for f in d["facets"])==len(d["rows"])' <<<"$ALL")"
check "a category lists what its count says" 'True' "$(json 'sum(f["n"] for f in d["facets"] if f["category"]=="network")==len(d["rows"])>0' <<<"$NET")"
PF=$(call "$A" GET /portfolio)
check "every customer that isn't healthy says why, in exactly that state" 'True' "$(json 'all((c["overall"] in (None,"healthy")) == (c["why"] is None) and all(r["condition"]==c["overall"] for r in (c["why"] or {"reasons":[]})["reasons"]) for c in d) and any(c["why"] for c in d)' <<<"$PF")"
SV=$(call "$A" GET /servers)
check "a server nobody can ask about is unknown, never stopped" 'unknown unknown' "$(json '" ".join(next((s["status"]["power"],s["status"]["reach"]) for s in d if s["id"]=="'"$SRV"'"))' <<<"$SV")"
VQ=$(call "$A" GET "/console/volume-quality?hours=24")
check "volume shows each of the 24 hours, measured or with the reason it isn't" 'True' "$(json 'all(len(i["history"])==24 and all((h["detail"] is None)==bool(h["why"]) for h in i["history"]) for i in d["items"] if i["kind"]=="telemetry_volume")' <<<"$VQ")"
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
