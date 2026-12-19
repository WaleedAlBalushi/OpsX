#!/usr/bin/env bash
# End-to-end smoke test on a throwaway stack (own project, ports and volume; removed at the end).
set -Eeuo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
P=opsx-v2-smoke
ENV=$(mktemp) JAR=$(mktemp) JAR2=$(mktemp)
BASE=http://127.0.0.1:5190/api
PASS=0 FAIL=0
cleanup() { docker compose -p $P --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" down -v >/dev/null 2>&1 || true; rm -f "$ENV" "$JAR" "$JAR2"; }
trap cleanup EXIT

TOKEN=$(openssl rand -hex 16)
cat >"$ENV" <<EOF
OPSX_BIND=127.0.0.1
OPSX_WEB_PORT=5190
OPSX_DB_PORT=5450
POSTGRES_PASSWORD=$(openssl rand -hex 16)
OPSX_MASTER_KEY=$(openssl rand -base64 32)
OPSX_SETUP_TOKEN=$TOKEN
EOF
dc() { docker compose -p $P --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" "$@"; }

check() { # name expected actual
  if [[ "$3" == *"$2"* ]]; then PASS=$((PASS + 1)); printf '  ✓ %s\n' "$1"; else FAIL=$((FAIL + 1)); printf '  ✕ %s\n    expected: %s\n    got: %s\n' "$1" "$2" "$3"; fi
}
call() { # jar method path [json]
  curl -sS -b "$1" -c "$1" -X "$2" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' ${4:+-d "$4"} -w ' HTTP%{http_code}' "$BASE$3"
}

echo "Starting throwaway stack…"
dc up -d --build >/dev/null 2>&1
for _ in $(seq 1 60); do curl -fsS "$BASE/health" >/dev/null 2>&1 && break; sleep 2; done

echo "Setup and security"
check "health responds" '"db":true' "$(curl -sS $BASE/health)"
check "fresh install needs setup" '"needsSetup":true' "$(curl -sS $BASE/auth/setup)"
check "POST without CSRF header refused" 'HTTP403' "$(curl -sS -X POST -H 'Content-Type: application/json' -d '{}' -w ' HTTP%{http_code}' $BASE/auth/setup)"
check "another address needs the setup link" '"linkNeeded":true' "$(curl -sS -H 'Host: opsx.example.org' $BASE/auth/setup)"
check "another address without the link refused" 'HTTP403' "$(curl -sS -X POST -H 'Host: opsx.example.org' -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' -d '{"name":"A","username":"ada","password":"long-password-123"}' -w ' HTTP%{http_code}' $BASE/auth/setup)"
check "behind another proxy without the link refused" 'HTTP403' "$(curl -sS -X POST -H 'X-Forwarded-For: 203.0.113.9' -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' -d '{"name":"A","username":"ada","password":"long-password-123"}' -w ' HTTP%{http_code}' $BASE/auth/setup)"
check "a wrong link token refused" 'HTTP403' "$(curl -sS -X POST -H 'Host: opsx.example.org' -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' -d '{"setupToken":"nope","name":"A","username":"ada","password":"long-password-123"}' -w ' HTTP%{http_code}' $BASE/auth/setup)"
check "short password refused" 'HTTP400' "$(call "$JAR" POST /auth/setup '{"name":"A","username":"ada","password":"short"}')"
check "bad username refused" 'HTTP400' "$(call "$JAR" POST /auth/setup '{"name":"A","username":"a b@c","password":"long-password-123"}')"
check "first admin created on localhost without token or email" '"ok":true' "$(call "$JAR" POST /auth/setup '{"name":"Ada Admin","username":"Ada.Admin","password":"long-password-123"}')"
check "setup doesn't sign anyone in" 'HTTP401' "$(call "$JAR" GET /auth/me)"
check "setup works only once, even with the token" 'HTTP403' "$(call "$JAR" POST /auth/setup "{\"setupToken\":\"$TOKEN\",\"name\":\"B\",\"username\":\"bob\",\"password\":\"long-password-123\"}")"
check "setup reports itself closed" '"needsSetup":false' "$(curl -sS $BASE/auth/setup)"
check "unauthenticated API refused" 'HTTP401' "$(call "$JAR2" GET /overview)"

echo "Sign-in with username and password"
check "wrong password refused" 'HTTP401' "$(call "$JAR" POST /auth/login '{"username":"ada.admin","password":"wrong-password-1"}')"
check "unknown username gives the same answer" 'Username or password is wrong.' "$(call "$JAR" POST /auth/login '{"username":"nobody","password":"wrong-password-1"}')"
check "no password, no session" 'HTTP401' "$(call "$JAR" GET /overview)"
check "username and password sign in (any letter case)" '"stage":"full"' "$(call "$JAR" POST /auth/login '{"username":"ADA.admin","password":"long-password-123"}')"
check "MFA routes are gone" 'HTTP404' "$(call "$JAR" POST /auth/mfa/verify '{"code":"000000"}')"
check "empty overview is Unknown, not Healthy" '"condition":"unknown"' "$(call "$JAR" GET /overview)"

echo "Setup model"
CUST=$(call "$JAR" POST /customers '{"name":"Cedar Logistics","code":"cedar"}')
check "customer created" '"id"' "$CUST"
CID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$CUST")
check "duplicate code refused" 'HTTP400' "$(call "$JAR" POST /customers '{"name":"Other","code":"CEDAR"}')"
check "URL as host refused" 'HTTP400' "$(call "$JAR" POST /connections '{"name":"bad","kind":"splunk","host":"http://evil","port":8089}')"
# An internal HTTP API on the stack network (OpsX's own health route): the admin allows private addresses on it (U6 guard).
CONN=$(call "$JAR" POST /connections "{\"name\":\"Lab DB\",\"kind\":\"http\",\"host\":\"api\",\"port\":3100,\"useTls\":false,\"secret\":\"Sup3r-S3cret-Value\",\"customerId\":\"$CID\",\"settings\":{\"allowPrivate\":true,\"healthPath\":\"/api/health\"}}")
KID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$CONN")
LIST=$(call "$JAR" GET /connections)
check "secret stored" '"has_secret":true' "$LIST"
if [[ "$LIST" == *Sup3r-S3cret-Value* ]]; then check "secret never returned" 'absent' 'present'; else check "secret never returned" 'x' 'x'; fi
DOC=$(call "$JAR" POST "/connections/$KID/test")
check "doctor: address and a real request checked" '"name":"Test request","state":"ok"' "$DOC"
check "doctor: TLS off is a warning, not a pass" '"status":"partial"' "$DOC"
check "certificate trust refused without TLS" 'HTTP400' "$(call "$JAR" POST "/connections/$KID/trust-certificate" '{"fingerprint":"AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA:AA"}')"
SPL=$(call "$JAR" POST /connections '{"name":"Fake Splunk","kind":"splunk","host":"db","port":5432,"useTls":false,"secret":"not-a-real-token"}')
SID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$SPL")
check "splunk doctor: login runs and fails on a non-Splunk port" '"name":"Login","state":"fail"' "$(call "$JAR" POST "/connections/$SID/test")"
check "discovery refused for a non-Splunk connection" 'HTTP400' "$(call "$JAR" POST "/connections/$KID/discover")"
check "baseline starts empty" '"items":[]' "$(call "$JAR" GET "/customers/$CID/baseline")"
check "manual expectation needs its source" 'HTTP400' "$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"ingestion_allowance","subject":"cedar_idx","value":20}')"
check "manual expectation refuses a non-index subject" 'HTTP400' "$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"ingestion_allowance","subject":"x\" | delete","value":20,"note":"contract"}')"
MAN=$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"ingestion_allowance","subject":"cedar_idx","value":20,"note":"Contract 2026, section 4"}')
check "manual expectation saved as approved" '"id"' "$MAN"
BID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$MAN")
check "baseline lists it with its source" '"provenance":"manual"' "$(call "$JAR" GET "/customers/$CID/baseline")"
check "an approved item cannot be approved again" 'HTTP409' "$(call "$JAR" POST "/baseline/$BID/approve")"
check "overview counts approved expectations" '"baseline_approved":1' "$(call "$JAR" GET /overview)"
check "allowance limit edited as a new version" '"id"' "$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"ingestion_allowance","subject":"cedar_idx","value":25,"note":"Contract amendment 1"}')"
ALW=$(call "$JAR" GET "/customers/$CID/allowances")
check "allowance shows the new limit" '"value":25,"status":"approved","version":2' "$ALW"
check "allowance keeps the old limit in history" '"value":20,"status":"superseded","version":1' "$ALW"
check "allowance history names who and why" '"note":"Contract 2026, section 4"' "$ALW"
AID=$(sed -E 's/.*"current":\[\{"id":"([^"]+)".*/\1/' <<<"$ALW")
dc exec -T db psql -q -U opsx -d opsx -c "INSERT INTO issues (key, customer_id, baseline_item_id, title, condition, evidence, explanation) VALUES ('item:$AID', '$CID', '$AID', 'smoke allowance issue', 'broken', 'fresh', 'over the allowance')" >/dev/null
call "$JAR" POST "/customers/$CID/baseline" '{"kind":"ingestion_allowance","subject":"cedar_idx","value":30,"note":"Contract amendment 2"}' >/dev/null
NEWID=$(call "$JAR" GET "/customers/$CID/allowances" | sed -E 's/.*"current":\[\{"id":"([^"]+)".*/\1/')
ISS=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT id || ' ' || baseline_item_id || ' ' || (closed_at IS NULL) FROM issues WHERE title = 'smoke allowance issue'")
check "open issue follows the new limit, still open" "$NEWID true" "$ISS"
check "issue timeline records the limit change" 'issue.expectation_changed' "$(call "$JAR" GET "/issues/${ISS%% *}")"
dc exec -T db psql -q -U opsx -d opsx -c "DELETE FROM issues WHERE title = 'smoke allowance issue'" >/dev/null

echo "Customer allowance (ADR-0025)"
check "customer allowance is about the customer, not an index" 'HTTP400' "$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"customer_allowance","subject":"cedar_idx","value":2048,"note":"contract"}')"
check "customer allowance saved" '"id"' "$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"customer_allowance","subject":"customer","value":2048,"note":"Contract 2026, schedule B"}')"
ING=$(call "$JAR" GET "/customers/$CID/ingestion")
check "customer allowance shown with its version" '"mib":2048,"version":1' "$ING"
check "nothing counts before a Splunk is the customer's" '"resources":[]' "$ING"
check "pipeline shows the allowance step" '"name":"Ingestion allowance","state":"ok"' "$(call "$JAR" GET "/onboarding/$CID")"
check "an internal index can't be assigned" 'HTTP400' "$(call "$JAR" POST "/customers/$CID/ingestion-scope" "{\"connectionId\":\"$SID\",\"index\":\"_internal\",\"assigned\":true}")"
check "only a Splunk's indexes are assigned" 'HTTP404' "$(call "$JAR" POST "/customers/$CID/ingestion-scope" "{\"connectionId\":\"$KID\",\"index\":\"cedar_idx\",\"assigned\":true}")"
check "shared Splunk index assigned" '"ok":true' "$(call "$JAR" POST "/customers/$CID/ingestion-scope" "{\"connectionId\":\"$SID\",\"index\":\"cedar_idx\",\"assigned\":true}")"
ING=$(call "$JAR" GET "/customers/$CID/ingestion")
check "the assigned index counts, only that one" '"shared":true,"indexes":["cedar_idx"]' "$ING"
check "an unreadable Splunk leaves today unknown, not 0" '"usedMib":null' "$ING"
OTHER=$(dc exec -T db psql -tA -U opsx -d opsx -c "INSERT INTO customers (name, code) VALUES ('Smoke Other', 'smoke-other') RETURNING id" | head -1)
check "an index belongs to one customer only" 'HTTP409' "$(call "$JAR" POST "/customers/$OTHER/ingestion-scope" "{\"connectionId\":\"$SID\",\"index\":\"cedar_idx\",\"assigned\":true}")"
check "assignment audited" 'customer.index_assigned' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT action FROM audit_log WHERE action = 'customer.index_assigned' LIMIT 1")"
check "shared index unassigned" '"resources":[]' "$(call "$JAR" POST "/customers/$CID/ingestion-scope" "{\"connectionId\":\"$SID\",\"index\":\"cedar_idx\",\"assigned\":false}" >/dev/null; call "$JAR" GET "/customers/$CID/ingestion")"
dc exec -T db psql -q -U opsx -d opsx -c "DELETE FROM customers WHERE id = '$OTHER'; DELETE FROM baseline_items WHERE kind = 'customer_allowance'" >/dev/null
check "manual source expectation needs index/value" 'HTTP400' "$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"telemetry_host","subject":"cedar_idx","value":30,"note":"runbook"}')"
HOSTITEM=$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"telemetry_host","subject":"cedar_idx/PCERF-L","value":30,"note":"runbook"}')
check "manual host expectation accepted" '"id"' "$HOSTITEM"
HID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$HOSTITEM")
LVL=$(call "$JAR" POST "/baseline/$HID/level" '{"level":"critical","reason":"Firewall: customer contract tier 1"}')
check "reporting level set with a reason" '"ok":true' "$LVL"
HID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$LVL")
check "level needs a reason" 'HTTP400' "$(call "$JAR" POST "/baseline/$HID/level" '{"level":"high","reason":"x"}')"
check "unknown level refused" 'HTTP400' "$(call "$JAR" POST "/baseline/$HID/level" '{"level":"urgent","reason":"because of reasons"}')"
check "same level refused" 'HTTP400' "$(call "$JAR" POST "/baseline/$HID/level" '{"level":"critical","reason":"because of reasons"}')"
check "level only for reporting checks" 'HTTP400' "$(call "$JAR" POST "/baseline/$NEWID/level" '{"level":"high","reason":"because of reasons"}')"
HIST=$(call "$JAR" GET "/baseline/$HID/history")
check "level history keeps who and why" '"note":"Level Critical: Firewall: customer contract tier 1"' "$HIST"
check "level history keeps the earlier version" '"status":"superseded"' "$HIST"
check "critical means 10 min" '"value":10,"sensitivity":"critical"' "$HIST"
call "$JAR" POST "/baseline/$HID/level" '{"level":"standard","reason":"Back to standard for the next checks"}' >/dev/null
STITEM=$(call "$JAR" POST "/customers/$CID/baseline" '{"kind":"telemetry_sourcetype","subject":"cedar_idx/test_fw","value":30,"note":"runbook"}')
STID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$STITEM")
NW=$(call "$JAR" POST "/baseline/$STID/level" '{"level":"not_watched","reason":"Customer: test firewall only, email 2 Nov"}')
check "not watched at the customer's request" '"ok":true' "$NW"
STID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$NW")
check "not watched stays listed" '"sensitivity":"not_watched"' "$(call "$JAR" GET /telemetry)"
check "customer day zone can be set" '"ok":true' "$(call "$JAR" PATCH "/customers/$CID" '{"timezone":"Asia/Bahrain"}')"
check "unknown day zone refused" 'HTTP400' "$(call "$JAR" PATCH "/customers/$CID" '{"timezone":"Mars/Base"}')"
check "customer shows its day zone" '"timezone":"Asia/Bahrain"' "$(call "$JAR" GET "/customers/$CID")"
check "no issues without checks is not called all clear" '"watching":{"checks":0,"health":0}' "$(call "$JAR" GET /issues)"
check "telemetry page answers" 'HTTP200' "$(call "$JAR" GET /telemetry)"
check "infrastructure lists Splunk servers" '"name":"Fake Splunk"' "$(call "$JAR" GET /infrastructure)"
check "test message only for an email sender (Slack removed)" 'Only an email sender' "$(call "$JAR" POST "/connections/$SID/notify-test")"
check "a new Slack connection is refused" 'HTTP400' "$(call "$JAR" POST /connections '{"kind":"slack","name":"old","host":"hooks.slack.com","port":443,"secret":"https://hooks.slack.com/services/T0/B0/x"}')"
check "notification history answers" 'HTTP200' "$(call "$JAR" GET /connections/notifications/log)"
check "control tower answers, Unknown without evidence" '"slo":null' "$(call "$JAR" GET "/control-tower?days=7")"
dc exec -T db psql -q -U opsx -d opsx -c "INSERT INTO assurance_results (baseline_item_id, customer_id, condition, evidence, expected, explanation, detail)
  SELECT id, customer_id, 'broken', 'fresh', 'x', 'No new events from host PCERF-L for 40 min.', '{\"silentMinutes\":40}' FROM baseline_items WHERE kind = 'telemetry_host' AND status = 'approved';
  INSERT INTO issues (key, customer_id, baseline_item_id, title, condition, evidence, explanation)
  SELECT 'item:' || id, customer_id, id, 'Host keeps sending', 'broken', 'fresh', 'No new events from host PCERF-L for 40 min.' FROM baseline_items WHERE kind = 'telemetry_host' AND status = 'approved';" >/dev/null
check "control tower counts real results" '"sloResults":1' "$(call "$JAR" GET "/control-tower?days=1")"
check "control tower 30-day series" '"percent":0' "$(call "$JAR" GET "/control-tower?days=30")"
check "control tower for one customer" '"sloResults":1' "$(call "$JAR" GET "/control-tower?days=1&customerId=$CID")"
check "control tower for an unknown customer is 404" 'HTTP404' "$(call "$JAR" GET "/control-tower?customerId=00000000-0000-4000-8000-000000000000")"
check "control tower refuses a bad customer id" 'HTTP400' "$(call "$JAR" GET "/control-tower?customerId=x")"
IID=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT id FROM issues WHERE key LIKE 'item:%' LIMIT 1")
check "why page has the evidence history" '"silent_minutes":40' "$(call "$JAR" GET "/issues/$IID")"
# The worker groups open issues into situations every cycle (30 s): wait for it to place this one.
SIT=""
for _ in $(seq 1 30); do
  SIT=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT situation_id FROM issues WHERE id = '$IID'")
  [ -n "$SIT" ] && break
  sleep 3
done
check "the worker places the issue in a situation" '-' "$SIT"
check "situations group the open issue" '"members":[{' "$(call "$JAR" GET /situations)"
check "situation page names the probable root cause" "\"rootIssueId\":\"$IID\"" "$(call "$JAR" GET "/situations/$SIT")"
check "an issue links its situation" "\"situation\":{\"id\":\"$SIT\"" "$(call "$JAR" GET "/issues/$IID")"
check "unknown situation is 404" 'HTTP404' "$(call "$JAR" GET /situations/00000000-0000-4000-8000-000000000000)"
check "bad situation id refused" 'HTTP400' "$(call "$JAR" GET /situations/x)"
check "split needs issues" 'HTTP400' "$(call "$JAR" POST "/situations/$SIT/split" '{"issueIds":[]}')"
check "split leaves at least one issue" 'HTTP400' "$(call "$JAR" POST "/situations/$SIT/split" "{\"issueIds\":[\"$IID\"]}")"
check "merge with itself refused" 'HTTP400' "$(call "$JAR" POST "/situations/$SIT/merge" "{\"otherId\":\"$SIT\"}")"
check "merge with an unknown situation refused" 'HTTP409' "$(call "$JAR" POST "/situations/$SIT/merge" '{"otherId":"00000000-0000-4000-8000-000000000000"}')"
check "split needs sign-in" 'HTTP401' "$(call "$JAR2" POST "/situations/$SIT/split" "{\"issueIds\":[\"$IID\"]}")"
check "situation cause only after recovery" 'HTTP409' "$(call "$JAR" POST "/situations/$SIT/cause" '{"cause":"Other"}')"
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ); HOURAGO=$(date -u -d '-1 hour' +%Y-%m-%dT%H:%M:%SZ)
check "delivery: sources of a customer" '"sources":[' "$(call "$JAR" GET "/delivery/sources?customerId=$CID")"
check "delivery: only a source discovery reported" 'HTTP400' "$(call "$JAR" POST /delivery "{\"customerId\":\"$CID\",\"kind\":\"host\",\"subject\":\"cedar_idx/typed-by-hand\",\"from\":\"$HOURAGO\",\"to\":\"$NOW\"}")"
check "delivery: at most 31 days" 'HTTP400' "$(call "$JAR" POST /delivery "{\"customerId\":\"$CID\",\"kind\":\"index\",\"subject\":\"cedar_idx\",\"from\":\"2026-01-01T00:00:00Z\",\"to\":\"$NOW\"}")"
check "delivery: end after start" 'HTTP400' "$(call "$JAR" POST /delivery "{\"customerId\":\"$CID\",\"kind\":\"index\",\"subject\":\"cedar_idx\",\"from\":\"$NOW\",\"to\":\"$HOURAGO\"}")"
check "delivery: not in the future" 'HTTP400' "$(call "$JAR" POST /delivery "{\"customerId\":\"$CID\",\"kind\":\"index\",\"subject\":\"cedar_idx\",\"from\":\"$NOW\",\"to\":\"2099-01-01T00:00:00Z\"}")"
check "delivery: unknown source type refused" 'HTTP400' "$(call "$JAR" POST /delivery "{\"customerId\":\"$CID\",\"kind\":\"file\",\"subject\":\"x\",\"from\":\"$HOURAGO\",\"to\":\"$NOW\"}")"
check "delivery: recent checks listed" 'HTTP200' "$(call "$JAR" GET /delivery)"
check "delivery: unknown proof is 404" 'HTTP404' "$(call "$JAR" GET /delivery/00000000-0000-4000-8000-000000000000)"
check "delivery needs sign-in" 'HTTP401' "$(call "$JAR2" POST /delivery '{}')"
check "proof public key published" 'BEGIN PUBLIC KEY' "$(call "$JAR" GET /delivery/public-key)"
check "exception: only for a waiting proposal" 'HTTP409' "$(call "$JAR" POST /baseline/00000000-0000-4000-8000-000000000000/exception '{"decision":"keep","reason":"customer confirmed"}')"
check "exception: decision must be keep or exception" 'HTTP400' "$(call "$JAR" POST /baseline/00000000-0000-4000-8000-000000000000/exception '{"decision":"lower","reason":"customer confirmed"}')"
check "exception needs sign-in" 'HTTP401' "$(call "$JAR2" POST /baseline/00000000-0000-4000-8000-000000000000/exception '{}')"
check "exceptions: several need a reason" 'HTTP400' "$(call "$JAR" POST /baseline/exceptions '{"ids":["00000000-0000-4000-8000-000000000000"],"decision":"keep","reason":""}')"
check "exceptions: at least one proposal" 'HTTP400' "$(call "$JAR" POST /baseline/exceptions '{"ids":[],"decision":"keep","reason":"lab replay data"}')"
check "exceptions: all or none (unknown one refused)" 'HTTP409' "$(call "$JAR" POST /baseline/exceptions '{"ids":["00000000-0000-4000-8000-000000000000"],"decision":"exception","reason":"lab replay data"}')"
check "exceptions need sign-in" 'HTTP401' "$(call "$JAR2" POST /baseline/exceptions '{}')"
EXC=$(dc exec -T db psql -tA -U opsx -d opsx -c "INSERT INTO baseline_items (customer_id, area, kind, subject, expected_value, unit, provenance, provenance_note, version, sensitivity, exception_level) VALUES ('$CID', 'telemetry', 'telemetry_host', 'cedar_idx/bulk-a', 10, 'min of silence allowed', 'learned', 'smoke', 1, 'critical', 'low'), ('$CID', 'telemetry', 'telemetry_host', 'cedar_idx/bulk-b', 10, 'min of silence allowed', 'learned', 'smoke', 1, 'critical', 'standard') RETURNING id" | grep -v '^INSERT' | sed -E 's/.*/"&"/' | paste -sd,)
check "exceptions: several decided at once" '"decided":2' "$(call "$JAR" POST /baseline/exceptions "{\"ids\":[$EXC],\"decision\":\"exception\",\"reason\":\"lab replay data\"}")"
check "exceptions: each takes its own level" 'low 1440|standard 120' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT string_agg(sensitivity || ' ' || expected_value::int, '|' ORDER BY subject) FROM baseline_items WHERE subject LIKE 'cedar_idx/bulk-%' AND status = 'approved'")"
check "exceptions: each one audited" '2' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM audit_log WHERE action = 'baseline.exception_approved' AND detail->>'subject' LIKE 'cedar_idx/bulk-%'")"
check "KPIs for all customers this month" '"mttd":{' "$(call "$JAR" GET /kpis)"
check "KPIs for one customer with a 6-month trend" '"trend":[' "$(call "$JAR" GET "/kpis?customerId=$CID")"
check "KPIs: bad month refused" 'HTTP400' "$(call "$JAR" GET "/kpis?month=2026-13")"
check "KPIs: future month refused" 'HTTP400' "$(call "$JAR" GET "/kpis?month=2099-01")"
NODE=$(call "$JAR" POST /topology/nodes "{\"customerId\":\"$CID\",\"kind\":\"collector\",\"name\":\"Test collector\",\"site\":\"Lab\"}" | sed -E 's/.*"id":"([^"]+)".*/\1/')
check "a component Splunk can't see can be recorded" '-' "$NODE"
check "the topology shows it as Configured" '"evidence":"configured"' "$(call "$JAR" GET "/topology/customers/$CID")"
check "a recorded component can be edited" '"ok":true' "$(call "$JAR" PATCH "/topology/nodes/$NODE" '{"kind":"vpn","name":"Test VPN"}')"
check "a bad component type is refused" 'HTTP400' "$(call "$JAR" POST /topology/nodes "{\"customerId\":\"$CID\",\"kind\":\"router\",\"name\":\"x\"}")"
NODE2=$(call "$JAR" POST /topology/nodes "{\"customerId\":\"$CID\",\"kind\":\"firewall\",\"name\":\"Test firewall\"}" | sed -E 's/.*"id":"([^"]+)".*/\1/')
LINK=$(call "$JAR" POST /topology/links "{\"customerId\":\"$CID\",\"from\":\"m:$NODE2\",\"to\":\"m:$NODE\",\"relation\":\"sends_to\"}")
check "components can be connected" '"id"' "$LINK"
check "the same link twice is refused" 'HTTP409' "$(call "$JAR" POST /topology/links "{\"customerId\":\"$CID\",\"from\":\"m:$NODE2\",\"to\":\"m:$NODE\",\"relation\":\"sends_to\"}")"
check "a link to an unknown resource is refused" 'HTTP400' "$(call "$JAR" POST /topology/links "{\"customerId\":\"$CID\",\"from\":\"m:$NODE2\",\"to\":\"host:nope\",\"relation\":\"sends_to\"}")"
check "impact follows the link" "m:$NODE" "$(call "$JAR" GET "/topology/customers/$CID/impact?node=m:$NODE2")"
check "layout saves" '"ok":true' "$(call "$JAR" PUT "/topology/layout/$CID" "{\"positions\":[{\"key\":\"m:$NODE\",\"x\":10,\"y\":20}]}")"
check "layout comes back" '"x":10' "$(call "$JAR" GET "/topology/customers/$CID")"
check "topology changes are audited" '2' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM audit_log WHERE action = 'topology.node_added'")"
check "topology edits need sign-in" 'HTTP401' "$(call "$JAR2" POST /topology/nodes '{}')"
check "removing a component removes its links" '0' "$(call "$JAR" DELETE "/topology/nodes/$NODE" >/dev/null; dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM topology_links WHERE to_key = 'm:$NODE'")"
check "fleet topology answers" '"key":"opsx"' "$(call "$JAR" GET /topology/fleet)"
check "source matrix answers" '"totalHosts":' "$(call "$JAR" GET "/telemetry/matrix?customerId=$CID")"
check "reporting history answers" '"buckets":[' "$(call "$JAR" GET "/telemetry/history?customerId=$CID&hours=24")"
check "ingestion for all customers answers" '"allowances":[' "$(call "$JAR" GET /ingestion/fleet)"
echo "Part 2: global overviews and customer analysis"
FLEET=$(call "$JAR" GET /telemetry/fleet)
check "telemetry fleet: one row per customer" '"hosts_blind":' "$FLEET"
check "telemetry fleet: a broken host counts as missing, by name" '"hosts_bad":1' "$FLEET"
check "ingestion breakdown: nothing counted before a Splunk is the customer's" '"complete":false' "$(call "$JAR" GET "/customers/$CID/ingestion/breakdown")"
check "ingestion breakdown: needs sign-in" 'HTTP401' "$(call "$(mktemp)" GET "/customers/$CID/ingestion/breakdown")"
check "telemetry fleet: needs sign-in" 'HTTP401' "$(call "$(mktemp)" GET /telemetry/fleet)"
check "blind spots answer" '"workerGaps":[' "$(call "$JAR" GET /console/blindspots)"
check "what changed answers" '"rows":[' "$(call "$JAR" GET "/console/changed?hours=24")"
check "forwarders answer" 'HTTP200' "$(call "$JAR" GET /splunk/forwarders)"
check "gap report answers" '"kind":"gaps"' "$(call "$JAR" GET "/reports/gaps?customerId=$CID")"
check "gap report needs a customer" 'HTTP400' "$(call "$JAR" GET /reports/gaps)"
check "overview lists what changed" '"recent":[' "$(call "$JAR" GET /control-tower)"
check "monitoring states answer" '"cannot_evaluate":' "$(call "$JAR" GET /monitoring-states)"
check "monitoring states for one customer" '"undecided":' "$(call "$JAR" GET "/monitoring-states?customerId=$CID")"
check "agreements are retired" 'HTTP404' "$(call "$JAR" GET /catalog/agreements)"
check "packages are retired" 'HTTP404' "$(call "$JAR" GET /packages)"
check "KPIs need sign-in" 'HTTP401' "$(call "$JAR2" GET /kpis)"
check "acknowledge a situation" '"ok":true' "$(call "$JAR" POST "/situations/$IID/acknowledge")"
check "add a note" '"ok":true' "$(call "$JAR" POST "/situations/$IID/notes" '{"text":"Checking the replay host"}')"
check "assign needs an active engineer" 'HTTP400' "$(call "$JAR" POST "/situations/$IID/assign" '{"userId":"00000000-0000-4000-8000-000000000000"}')"
check "cause only after recovery" 'HTTP409' "$(call "$JAR" POST "/issues/$IID/cause" '{"cause":"Other"}')"
check "maintenance needs a scope" 'HTTP400' "$(call "$JAR" POST /maintenance '{"hours":1,"reason":"x"}')"
MW=$(call "$JAR" POST /maintenance "{\"customerId\":\"$CID\",\"hours\":1,\"reason\":\"CHG-031 patching\"}")
check "maintenance window starts" '"id"' "$MW"
check "situations show the active window" '"reason":"CHG-031 patching"' "$(call "$JAR" GET /situations)"
check "customer assurance profile" '"steps":[' "$(call "$JAR" GET "/customers/$CID/profile")"
check "customer topology answers" '"layout":[' "$(call "$JAR" GET "/topology/customers/$CID")"
check "coverage matrix shows gaps as not configured" '"evidence":"not_configured"' "$(call "$JAR" GET /coverage)"
check "onboarding steps for a customer" '"name":"Go live"' "$(call "$JAR" GET "/onboarding/$CID")"
check "change assets and approvers listed" '"types":[' "$(call "$JAR" GET /changes/assets)"
check "OpsX writes the change report" '"proof":[' "$(call "$JAR" POST /changes/preview "{\"assetKind\":\"customer\",\"assetId\":\"$CID\"}")"
check "service report: no evidence is not verified" '"notVerified":' "$(call "$JAR" GET "/reports/service?customerId=$CID")"
check "daily host report" '"customers":[' "$(call "$JAR" GET /reports/hosts)"
check "dry run needs a test case" 'HTTP400' "$(call "$JAR" POST /playbooks/ingestion_over/dry-run '{}')"
check "platform shows worker cycles" '"cycles":[' "$(call "$JAR" GET /platform)"
check "fleet topology lists the Splunk server" '"name":"Fake Splunk"' "$(call "$JAR" GET /topology/fleet)"
check "server why answers even when Splunk is unreachable" '"historyError":' "$(call "$JAR" GET "/infrastructure/$SID")"
check "licence history says why it cannot read" '"error":"No connection of this customer has this index."' "$(call "$JAR" GET "/telemetry/licence?customerId=$CID")"
check "unknown issue is 404" 'HTTP404' "$(call "$JAR" GET /issues/00000000-0000-4000-8000-000000000000)"
check "daily report on the customer's day" '"from":"2026-10-27T21:00:00.000Z"' "$(call "$JAR" GET "/reports/daily?customerId=$CID&day=2026-10-28")"
check "daily report refuses a bad day" 'HTTP400' "$(call "$JAR" GET "/reports/daily?customerId=$CID&day=yesterday")"
DBDUMP=$(dc exec -T db psql -U opsx -d opsx -Atc "select ciphertext from secrets" 2>/dev/null)
if [[ "$DBDUMP" == *Sup3r-S3cret-Value* ]]; then check "secret encrypted in database" 'encrypted' 'plaintext'; else check "secret encrypted in database" 'v1:' "$DBDUMP"; fi

echo "Users, roles, audit"
NEWU=$(call "$JAR" POST /users '{"name":"Eve Engineer","username":"eve","role":"engineer"}')
TEMP=$(sed -E 's/.*"temporaryPassword":"([^"]+)".*/\1/' <<<"$NEWU")
EID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$NEWU")
check "user created by username, no email, with temporary password" '"temporaryPassword"' "$NEWU"
check "duplicate username refused (any letter case)" 'HTTP400' "$(call "$JAR" POST /users '{"name":"X","username":"EVE","role":"viewer"}')"
check "new user must change password first" '"stage":"change_password"' "$(call "$JAR2" POST /auth/login "{\"username\":\"eve\",\"password\":\"$TEMP\"}")"
check "data blocked until the password is changed" 'HTTP403' "$(call "$JAR2" GET /overview)"
check "changing it completes sign-in" '"stage":"full"' "$(call "$JAR2" POST /auth/password "{\"current\":\"$TEMP\",\"next\":\"eve-own-password-1\"}")"
check "admin adds an email later" '"ok":true' "$(call "$JAR" PATCH "/users/$EID" '{"email":"eve@lab.io"}')"
check "an account's email still signs in" '"stage":"full"' "$(call "$(mktemp)" POST /auth/login '{"username":"eve@lab.io","password":"eve-own-password-1"}')"
check "admin cannot change their own role" 'HTTP400' "$(call "$JAR" PATCH "/users/$(call "$JAR" GET /auth/me | sed -E 's/.*"id":"([^"]+)".*/\1/')" '{"role":"viewer"}')"
LOCKU=$(call "$JAR" POST /users '{"name":"Lock Test","username":"lock.test","role":"viewer"}')
for _ in 1 2 3 4 5; do call "$(mktemp)" POST /auth/login '{"username":"lock.test","password":"wrong-password-1"}' >/dev/null; done
check "five wrong passwords lock the account" 'Account locked' "$(call "$(mktemp)" POST /auth/login "{\"username\":\"lock.test\",\"password\":\"$(sed -E 's/.*"temporaryPassword":"([^"]+)".*/\1/' <<<"$LOCKU")\"}")"
check "audit names the user by username" '"actor_label":"ada.admin"' "$(call "$JAR" GET /audit)"
check "engineer cannot manage users" 'HTTP403' "$(call "$JAR2" GET /users)"
check "engineer cannot create customers" 'HTTP403' "$(call "$JAR2" POST /customers '{"name":"X","code":"x"}')"
check "engineer cannot approve expectations" 'HTTP403' "$(call "$JAR2" POST "/baseline/$BID/approve")"
check "engineer can read customers" 'Cedar' "$(call "$JAR2" GET /customers)"
check "engineer can read allowances" '"current"' "$(call "$JAR2" GET "/customers/$CID/allowances")"
check "engineer can change a reporting level" '"ok":true' "$(call "$JAR2" POST "/baseline/$STID/level" '{"level":"low","reason":"Customer uses it again, low priority"}')"
check "visibility checks waiting are listed" '[' "$(call "$JAR2" GET /baseline/visibility)"
check "engineer cannot approve all visibility checks" 'HTTP403' "$(call "$JAR2" POST /baseline/visibility/approve '{}')"
check "lead approves all visibility checks (none waiting)" '"approved":0' "$(call "$JAR" POST /baseline/visibility/approve "{\"customerId\":\"$CID\"}")"
check "approve-all refuses a bad customer id" 'HTTP400' "$(call "$JAR" POST /baseline/visibility/approve '{"customerId":"x"}')"
check "engineer cannot change an allowance" 'HTTP403' "$(call "$JAR2" POST "/customers/$CID/baseline" '{"kind":"ingestion_allowance","subject":"cedar_idx","value":99,"note":"x"}')"
CR=$(call "$JAR2" POST /changes '{"title":"Raise Cedar allowance to 25 MiB","reason":"Contract amendment 3"}')
check "engineer can request a change" '"id"' "$CR"
CRID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$CR")
check "engineer cannot approve a change" 'HTTP403' "$(call "$JAR2" POST "/changes/$CRID/approve" '{}')"
check "reject needs a reason" 'HTTP400' "$(call "$JAR" POST "/changes/$CRID/reject" '{}')"
check "lead approves someone else's request" '"ok":true' "$(call "$JAR" POST "/changes/$CRID/approve" '{}')"
check "done needs a note" 'HTTP400' "$(call "$JAR2" POST "/changes/$CRID/done" '{}')"
check "requester records it as done" '"ok":true' "$(call "$JAR2" POST "/changes/$CRID/done" '{"note":"Updated customers.json on Server 02"}')"
OWN=$(call "$JAR" POST /changes '{"title":"Own request","reason":"test"}')
check "nobody approves their own request" 'HTTP403' "$(call "$JAR" POST "/changes/$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$OWN")/approve" '{}')"
check "change trail is listed" '"status":"implemented"' "$(call "$JAR" GET /changes)"
LR=$(call "$JAR2" POST /lab/runs '{"scenario":"one_source_silent"}')
check "lab run starts" '"id"' "$LR"
check "unknown scenario refused" 'HTTP400' "$(call "$JAR2" POST /lab/runs '{"scenario":"rm -rf"}')"
check "an issue open before the run cannot prove detection" '"state":"already_open"' "$(call "$JAR2" GET /lab)"
check "lab run finishes once" '"ok":true' "$(call "$JAR2" POST "/lab/runs/$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$LR")/finish")"
check "playbooks listed" '"source_silent"' "$(call "$JAR2" GET /playbooks)"
check "portfolio lists every customer with areas" '"areas"' "$(call "$JAR2" GET /portfolio)"
check "portfolio names the next setup step" '"next"' "$(call "$JAR2" GET /portfolio)"
check "search finds a customer" '"type":"customer"' "$(call "$JAR2" GET '/search?q=ced')"
check "search finds a change by number" '"type":"change"' "$(call "$JAR2" GET '/search?q=CR-1')"
check "search treats % as text" '"hits":[]' "$(call "$JAR2" GET '/search?q=%25%25')"
check "splunk logs: range over 30 days refused" 'HTTP400' "$(call "$JAR2" GET "/logs/splunkd/$KID?range=31d")"
check "splunk logs: only Splunk connections" 'HTTP404' "$(call "$JAR2" GET "/logs/splunkd/$KID?range=1d")"
check "splunk logs: quote in text filter refused" 'HTTP400' "$(call "$JAR2" GET "/logs/splunkd/$KID/lines?range=1d&q=a%22b")"
check "splunk logs: bad pattern id refused" 'HTTP400' "$(call "$JAR2" GET "/logs/splunkd/$KID/lines?range=1d&pattern=x")"
check "splunk logs need sign-in" 'HTTP401' "$(curl -s -o /dev/null -w 'HTTP%{http_code}' "$BASE/logs/splunkd/$KID?range=1d")"
check "search needs sign-in" 'HTTP401' "$(curl -s -o /dev/null -w 'HTTP%{http_code}' "$BASE/search?q=a")"
check "audit log records actions" 'connection.tested' "$(call "$JAR" GET /audit)"
check "audit log is append-only" 'append-only' "$(dc exec -T db psql -U opsx -d opsx -c 'delete from audit_log' 2>&1 || true)"

echo "Connections in use, customer scope"
SRV=$(call "$JAR" POST /servers "{\"name\":\"smoke-srv\",\"address\":\"10.0.0.9\",\"os\":\"linux\",\"customerId\":\"$CID\"}" | sed -E 's/.*"id":"([^"]+)".*/\1/')
RK=$(call "$JAR" POST /connections '{"name":"Smoke reader","kind":"aws_ssm","settings":{"region":"eu-north-1","accountId":"123456789012","document":"OpsX-FileRead"}}' | sed -E 's/.*"id":"([^"]+)".*/\1/')
dc exec -T db psql -q -U opsx -d opsx -c "INSERT INTO server_file_access (server_id, connection_id, view_roles, updated_by) SELECT '$SRV', '$RK', '{admin}', id FROM users WHERE username = 'ada.admin'" >/dev/null
check "a connection in use can't be deleted" 'Server file reader of smoke-srv' "$(call "$JAR" DELETE "/connections/$RK")"
check "nor turned into something else" 'HTTP409' "$(call "$JAR" PUT "/connections/$RK" '{"settings":{"region":"eu-north-1","accountId":"123456789012","document":"OpsX-Diagnostic"}}')"
call "$JAR" DELETE "/server-files/$SRV/access" >/dev/null
check "it can be deleted once nothing uses it" '"ok":true' "$(call "$JAR" DELETE "/connections/$RK")"
OTHER=$(call "$JAR" POST /customers '{"name":"Other Customer","code":"other"}' | sed -E 's/.*"id":"([^"]+)".*/\1/')
check "an admin can't be limited to some customers" 'HTTP400' "$(call "$JAR" PATCH "/users/$EID" "{\"role\":\"admin\",\"customers\":[\"$CID\"]}")"
check "a user is limited to one customer" '"ok":true' "$(call "$JAR" PATCH "/users/$EID" "{\"customers\":[\"$CID\"]}")"
LIM=$(call "$JAR2" GET /customers)
if [[ "$LIM" == *Cedar* && "$LIM" != *"Other Customer"* ]]; then check "they see only that customer" x x; else check "they see only that customer" 'Cedar only' "$LIM"; fi
check "another customer is refused" 'HTTP403' "$(call "$JAR2" GET "/customers/$OTHER")"
check "an undeclared page is refused, not leaked" 'limited to some customers' "$(call "$JAR2" GET /situations)"
check "a limited user can't make a report of every customer" 'HTTP403' "$(call "$JAR2" POST /reports/documents '{"audience":"internal","doc":{"title":"x","sections":[]}}')"
check "a limited user makes one of their customer" '"ref":"RPT-' "$(call "$JAR2" POST /reports/documents "{\"audience\":\"internal\",\"customerId\":\"$CID\",\"doc\":{\"title\":\"x\",\"sections\":[]}}")"
check "the limit is lifted again" '"ok":true' "$(call "$JAR" PATCH "/users/$EID" '{"customers":null}')"
check "and the page opens" 'HTTP200' "$(call "$JAR2" GET /situations)"

echo "Add connection (one command; no AWS here: it must wait, never pretend)"
check "engineer can't start one" 'HTTP403' "$(call "$JAR2" POST /enrollments/start '{}')"
ENID=$(call "$JAR" POST /enrollments/start '{}' | sed -E 's/.*"id":"([^"]+)".*/\1/')
check "an unused command is reused, not doubled" "$ENID" "$(call "$JAR" POST /enrollments/start '{}')"
for _ in $(seq 1 40); do ED=$(call "$JAR" GET "/enrollments/$ENID"); [[ "$ED" == *'"connect":true'* ]] && break; sleep 3; done
check "it waits for the command" 'Waiting for the command to run' "$ED"
check "an engineer sees progress but not the command" 'An admin has to do this step' "$(call "$JAR2" GET "/enrollments/$ENID")"
check "an engineer gets no command" 'HTTP403' "$(call "$JAR2" POST "/enrollments/$ENID/command")"
SCR=$(call "$JAR" POST "/enrollments/$ENID/command")
check "one command, short enough for CloudShell" '"fitsCloudShell":true' "$SCR"
# The command is packed: unpack it like a target would (this "place" is one OpsX can't connect) and look inside.
# The offline one: the short one downloads from GitHub, and this check stays off the internet (connect.test.ts tests both).
CDIR=$(mktemp -d); python3 -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["offline"])' <<<"${SCR% HTTP*}" > "$CDIR/cmd"
check "an unsupported place is told so" "OpsX can't connect that yet" "$(HOME=$CDIR ACC_CLOUD=1 AWS_EXECUTION_ENV='' bash "$CDIR/cmd" 2>&1)"
# The agents' own patterns that hide private keys are in there as text, so look for a key with content.
check "the secret check itself catches a planted key" yes "$(printf -- '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0B' | tr '\n' ' ' | grep -qE 'PRIVATE KEY----- [A-Za-z0-9+/]{20}' && echo yes)"
if cat "$CDIR"/opsx-connect/*.* "$CDIR"/opsx-connect/agents/* | tr '\n' ' ' | grep -qE 'PRIVATE KEY----- [A-Za-z0-9+/]{20}' || grep -rqF "$(grep OPSX_MASTER_KEY "$ENV" | cut -d= -f2- | tr -d "'")" "$CDIR"; then check "the command holds no secret" 'none' 'secret found'; else check "the command holds no secret" x x; fi
# A line as the script writes it: signed with the enrollment code of the copied command (ADR-0024).
IAT=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT facts->'auth'->>-1 FROM enrollments WHERE id = '$ENID'")
hostline() { python3 -c 'import base64,gzip,hashlib,hmac,json,sys
mk, s, iat, body = sys.argv[1:5]
tok = base64.urlsafe_b64encode(hmac.new(base64.b64decode(mk), ("opsx-enroll:%s:%s" % (s, iat)).encode(), hashlib.sha256).digest()).decode().rstrip("=")
b = base64.urlsafe_b64encode(gzip.compress(body.encode())).decode().rstrip("=")
print("OPSXHOST1.%s.%s" % (b, hmac.new(tok.encode(), b.encode(), hashlib.sha256).hexdigest()))' "$(grep OPSX_MASTER_KEY "$ENV" | cut -d= -f2- | tr -d "'")" "${HS:-$ENID}" "${HI:-$IAT}" "$1"; }
check "an unsigned line is refused" 'missing' "$(call "$JAR" POST "/enrollments/$ENID/answer" '{"line":"OPSXHOST1.H4sIAAAAAAAAA6tWSs7PS8tMVbJSUkrLz1eqBQBp6xaKEgAAAA"}')"
check "a line of another connection is refused" 'another connection' "$(call "$JAR" POST "/enrollments/$ENID/answer" "{\"line\":\"$(hostline '{"kind":"server","s":"x"}')\"}")"
LINE=$(hostline "{\"kind\":\"server\",\"s\":\"$ENID\",\"name\":\"smoke-host\",\"os\":\"Test\",\"ips\":[\"192.0.2.1\"],\"port\":22,\"keys\":[],\"ec2\":null,\"splunk\":null,\"hasSplunk\":false,\"env\":\"lab\"}")
check "a server's line is read" '"ok":true' "$(call "$JAR" POST "/enrollments/$ENID/answer" "{\"line\":\"$LINE\"}")"
dc restart operator >/dev/null 2>&1
for _ in $(seq 1 40); do ED=$(call "$JAR" GET "/enrollments/$ENID"); [[ "$ED" == *"can't reach this server over SSH"* ]] && break; sleep 3; done
check "an unreachable server needs a person, and nothing is called connected" "can't reach this server over SSH" "$ED"
check "a restart in the middle duplicates nothing" '1|1|6' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT (SELECT count(*) FROM enrollments WHERE provider = 'session') || '|' || (SELECT count(*) FROM enrollments WHERE target = 'ssh:smoke-host:192.0.2.1') || '|' || (SELECT count(*) FROM enrollment_steps WHERE enrollment_id = '$ENID')")"
KID=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT id FROM enrollments WHERE target = 'ssh:smoke-host:192.0.2.1'")
check "Splunk changes can't be switched on without the AWS administrator's yes" 'HTTP409' "$(call "$JAR" POST "/enrollments/$KID/allow-changes" '{"password":"long-password-123"}')"
check "nothing is connected or invented meanwhile" '"accounts":[]' "$(call "$JAR" GET /cloud/accounts)"
check "no empty cloud provider is listed" '"providers":[]' "$(call "$JAR" GET /cloud/providers)"
check "every step is in the audit log" 'enrollment.command_issued' "$(call "$JAR" GET /audit)"
# The same command run again on that server (update and repair): no second server, and the SSH key OpsX holds stays when
# the script left it on the server. Only when the script put a new key there does OpsX switch to the new command's key.
KEY1=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT key_secret_id FROM enrollments WHERE id = '$KID'")
again() { # sshKept -> the new session's id, once its line was read and the server's enrollment followed it
  local s i
  s=$(call "$JAR" POST /enrollments/start '{}' | sed -E 's/.*"id":"([^"]+)".*/\1/')
  call "$JAR" POST "/enrollments/$s/command" > "$CDIR/again-command"
  i=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT facts->'auth'->>-1 FROM enrollments WHERE id = '$s'")
  call "$JAR" POST "/enrollments/$s/answer" "{\"line\":\"$(HS=$s HI=$i hostline "{\"kind\":\"server\",\"s\":\"$s\",\"name\":\"smoke-host\",\"os\":\"Test\",\"ips\":[\"192.0.2.1\"],\"port\":22,\"keys\":[],\"ec2\":null,\"splunk\":null,\"hasSplunk\":false,\"env\":\"lab\",\"update\":true,\"sshKept\":$1}")\"}" >/dev/null
  for _ in $(seq 1 40); do [ "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT input->>'session' FROM enrollments WHERE id = '$KID'")" = "$s" ] && break; sleep 2; done
  echo "$s"
}
S2=$(again true)
check "the command tells the script what OpsX connected: environment, flags, its SSH key's fingerprint; no name or address" '"l",4,' "$(python3 -c 'import base64,gzip,json,re,sys; o=json.loads(sys.stdin.read().rsplit(" HTTP",1)[0])["offline"]; p=json.loads(gzip.decompress(base64.b64decode(re.findall(r"'"'"'([A-Za-z0-9+/=]+)'"'"'", o)[-1]))); s=p["servers"]; print(json.dumps(s, separators=(",",":")) if all(len(x)==5 and len(x[4])==16 for x in s) and "smoke-host" not in json.dumps(p["servers"]) else "bad")' < "$CDIR/again-command")"
check "run again with the key kept: the same server, the same key" "1|$KEY1" "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT (SELECT count(*) FROM enrollments WHERE target LIKE 'ssh:smoke-host:%' AND state <> 'cancelled') || '|' || (SELECT key_secret_id FROM enrollments WHERE id = '$KID')")"
check "and it checks everything again" 'pending' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT state FROM enrollment_steps WHERE enrollment_id = '$KID' AND key = 'monitor:start'")"
S3=$(again false)
check "run again with a new key on the server: OpsX switches to it" "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT key_secret_id FROM enrollments WHERE id = '$S3'")" "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT key_secret_id FROM enrollments WHERE id = '$KID'")"
# Production, as if the AWS administrator had allowed Splunk changes: a second person decides, and no leaves it as it was.
dc exec -T db psql -q -U opsx -d opsx -c "UPDATE enrollments SET provider = 'linux_ssm', state = 'active', environment = 'production', input = input || '{\"changeAllowed\":true}', facts = facts || '{\"splunk\":{\"name\":\"x\"}}' WHERE id = '$KID'" >/dev/null
check "letting OpsX change Splunk needs the password" 'Enter your password' "$(call "$JAR" POST "/enrollments/$KID/allow-changes" '{}')"
check "in production it waits for a second person" '"waits":true' "$(call "$JAR" POST "/enrollments/$KID/allow-changes" '{"password":"long-password-123"}')"
check "nobody approves their own" 'approves their own' "$(call "$JAR" POST "/enrollments/$KID/approve" '{"password":"long-password-123"}')"
check "declined: connected as before, no change rights" 'active|{discover,files,splunk_config_read}' "$(call "$JAR" POST "/enrollments/$KID/decline" >/dev/null; dc exec -T db psql -tA -U opsx -d opsx -c "SELECT state, capabilities FROM enrollments WHERE id = '$KID'")"
call "$JAR" POST "/enrollments/$KID/cancel" >/dev/null
check "cancelling its only server ends the session too" 'cancelled' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT state FROM enrollments WHERE id = '$ENID'")"
check "and its key goes" '0' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM secrets WHERE purpose = 'enrollment_key'")"
# Disconnect environment (ADR-0022), on what a failed connection and a removed server leave behind; one connection is shared.
dc exec -T db psql -q -U opsx -d opsx >/dev/null <<SQL
INSERT INTO servers (id, name, address, deleted_at) VALUES ('00000000-0000-4000-8000-0000000000d1', 'smoke-gone', '192.0.2.1', NOW()), ('00000000-0000-4000-8000-0000000000d2', 'smoke-other', '192.0.2.2', NULL);
INSERT INTO connections (id, name, kind, port, username, enrollment_id) VALUES ('00000000-0000-4000-8000-0000000000c1', 'smoke recover', 'ssh', 22, 'opsx-recover', '$KID'), ('00000000-0000-4000-8000-0000000000c2', 'smoke files', 'ssh', 22, 'opsx-fsread', '$KID');
INSERT INTO recovery_agents (server_id, connection_id, updated_by) SELECT '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', id FROM users LIMIT 1;
INSERT INTO server_file_access (server_id, connection_id, updated_by) SELECT s.id, '00000000-0000-4000-8000-0000000000c2', u.id FROM (SELECT id FROM users LIMIT 1) u, servers s WHERE s.name IN ('smoke-gone', 'smoke-other');
SQL
DPLAN=$(call "$JAR" GET "/enrollments/$KID/disconnect")
check "disconnect lists a removed server's forgotten set-up" 'Recovery agent' "$DPLAN"
check "disconnect keeps what another server uses" 'Still used by Server file reader of smoke-other' "$DPLAN"
SEEN=$(sed -E 's/.*"seen":"([0-9a-f]+)".*/\1/' <<<"$DPLAN")
check "disconnect needs the password" 'Enter your password' "$(call "$JAR" POST "/enrollments/$KID/disconnect" "{\"seen\":\"$SEEN\"}")"
check "disconnect refuses a list that changed" 'Something changed' "$(call "$JAR" POST "/enrollments/$KID/disconnect" '{"password":"long-password-123","seen":"x"}')"
check "disconnect needs an admin" 'HTTP403' "$(call "$JAR2" GET "/enrollments/$KID/disconnect")"
check "disconnect removes the rest" '"connections":1' "$(call "$JAR" POST "/enrollments/$KID/disconnect" "{\"password\":\"long-password-123\",\"seen\":\"$SEEN\"}")"
check "and only that" 'smoke files|1|0' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT (SELECT string_agg(name, ',') FROM connections WHERE name LIKE 'smoke %'), (SELECT count(*) FROM server_file_access), (SELECT count(*) FROM recovery_agents)")"
# Connections › Manage (ADR-0023)
EKEY=00000000-0000-4000-8000-0000000000d2
check "environments group a connection under its server" '"key":"server:00000000-0000-4000-8000-0000000000d2"' "$(call "$JAR" GET /environments)"
check "environments need sign-in" 'HTTP401' "$(call "$(mktemp)" GET /environments)"
check "a capability can be switched off" '"ok":true' "$(call "$JAR" POST "/environments/servers/$EKEY/capabilities/files" '{"action":"off"}')"
check "and shows as off, not failed" '"id":"files","label":"Files","connection":"00000000-0000-4000-8000-0000000000c2","checkedAt":null,"state":"off"' "$(call "$JAR" GET /environments)"
check "an unknown capability is refused" 'HTTP404' "$(call "$JAR" POST "/environments/servers/$EKEY/capabilities/splunk_control" '{"action":"check"}')"
check "one owner only" 'Choose a customer' "$(call "$JAR" POST "/environments/servers/$EKEY/owner" '{"shared":true,"newCustomer":"X"}')"
check "a new customer while assigning" '"customer":"Smoke Owner"' "$(call "$JAR" POST "/environments/servers/$EKEY/owner" '{"newCustomer":"Smoke Owner"}')"
check "the same name isn't made twice" 'exists already' "$(call "$JAR" POST "/environments/servers/$EKEY/owner" '{"newCustomer":"smoke owner"}')"
check "back to shared" '"customer":"Shared"' "$(call "$JAR" POST "/environments/servers/$EKEY/owner" '{"shared":true}')"
call "$JAR" DELETE /servers/00000000-0000-4000-8000-0000000000d2 >/dev/null
check "removing a server by hand removes its set-ups" '0' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM server_file_access")"
check "so its connection can be deleted" '"ok":true' "$(call "$JAR" DELETE /connections/00000000-0000-4000-8000-0000000000c2)"
rm -rf "$CDIR"

echo "AWS Account Intelligence (no AWS account: nothing invented)"
check "aws collectors listed with their actions" '"actions":["ec2:DescribeSubnets"]' "$(call "$JAR" GET /aws/collectors)"
check "aws inventory empty without an account" '"rows":[]' "$(call "$JAR" GET /aws/inventory)"
check "aws inventory reports unread parts with the list" '"gaps":[]' "$(call "$JAR" GET /aws/inventory)"
check "aws inventory needs sign-in" 'HTTP401' "$(call "$(mktemp)" GET /aws/inventory)"
check "aws scope change on unknown account refused" 'HTTP404' "$(call "$JAR" PATCH /aws/accounts/00000000-0000-0000-0000-000000000000/scope '{"regionMode":"all"}')"
# Part 4: what an account is to customers is an admin's decision; resources never take a customer from a shared account.
check "aws ownership change on unknown account refused" 'HTTP404' "$(call "$JAR" PATCH /aws/accounts/00000000-0000-0000-0000-000000000000/ownership '{"ownership":"shared","customers":[]}')"
check "engineer cannot change aws account ownership" 'HTTP403' "$(call "$JAR2" PATCH /aws/accounts/00000000-0000-0000-0000-000000000000/ownership '{"ownership":"shared","customers":[]}')"
check "aws account owners view exists (dedicated accounts only)" '0' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM aws_account_owners")"
check "aws topology needs an account" 'HTTP400' "$(call "$JAR" GET /aws/topology)"
check "aws topology of unknown account is 404" 'HTTP404' "$(call "$JAR" GET '/aws/topology?accountId=00000000-0000-0000-0000-000000000000')"
check "aws layout save refuses a bad view name" 'HTTP400' "$(call "$JAR" POST /aws/topology/layout '{"accountId":"00000000-0000-0000-0000-000000000000","view":"../x","positions":{}}')"
check "aws changes listed (none without an account)" '"changes":[]' "$(call "$JAR" GET '/aws/changes?hours=24')"
check "aws changes need sign-in" 'HTTP401' "$(call "$(mktemp)" GET /aws/changes)"
check "aws billing: none connected, nothing invented" 'HTTP200' "$(call "$JAR" GET /aws/billing)"
check "aws billing policy is read-only Cost Explorer / Budgets" '"ce:GetCostAndUsage"' "$(call "$JAR" GET /aws/billing/policy)"
check "aws billing refuses a request limit above 500" 'HTTP400' "$(call "$JAR" POST /aws/billing '{"name":"x","authMode":"default_chain","dailyRequestCap":600}')"
BILL=$(call "$JAR" POST /aws/billing '{"name":"Smoke billing","authMode":"default_chain"}')
check "aws billing connection created (default limit 20)" '"id"' "$BILL"
check "aws billing default request limit is 20" '"daily_request_cap":20' "$(call "$JAR" GET /aws/billing)"
check "aws billing read refused before the doctor" 'HTTP400' "$(call "$JAR" POST "/aws/billing/$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$BILL")/refresh")"
check "aws security needs an account" 'HTTP400' "$(call "$JAR" GET /aws/security)"
check "aws security of unknown account is 404" 'HTTP404' "$(call "$JAR" GET '/aws/security?accountId=00000000-0000-0000-0000-000000000000')"
check "aws collectors include identity and security reads" '"id":"iam.authorization"' "$(call "$JAR" GET /aws/collectors)"
check "aws overview needs an account" 'HTTP400' "$(call "$JAR" GET /aws/overview)"
check "aws overview of unknown account is 404" 'HTTP404' "$(call "$JAR" GET '/aws/overview?accountId=00000000-0000-0000-0000-000000000000')"
check "aws resource 360 of unknown resource is 404" 'HTTP404' "$(call "$JAR" GET /aws/resource360/00000000-0000-0000-0000-000000000000)"
check "aws resource 360 needs sign-in" 'HTTP401' "$(call "$(mktemp)" GET /aws/resource360/00000000-0000-0000-0000-000000000000)"
check "aws regions view lists accounts and AWS Health state" '"health":{' "$(call "$JAR" GET /aws/regions)"
check "aws collectors include AWS Health events" '"id":"health.events"' "$(call "$JAR" GET /aws/collectors)"
check "aws tag rules listed (none yet)" '"rules":[]' "$(call "$JAR" GET /aws/tag-rules)"
check "aws tag rule preview shows matches before approval" '"matches":0' "$(call "$JAR" POST /aws/tag-rules/preview '{"tagKey":"Customer","tagValue":"cedar"}')"
check "aws tag rule refuses an unknown customer" 'HTTP400' "$(call "$JAR" POST /aws/tag-rules '{"tagKey":"Customer","tagValue":"cedar","customerId":"00000000-0000-0000-0000-000000000000"}')"
TRULE=$(call "$JAR" POST /aws/tag-rules "{\"tagKey\":\"Customer\",\"tagValue\":\"cedar\",\"customerId\":\"$CID\"}")
check "aws tag rule approved by an admin" '"id"' "$TRULE"
check "aws tag rule duplicate refused" 'HTTP400' "$(call "$JAR" POST /aws/tag-rules "{\"tagKey\":\"Customer\",\"tagValue\":\"cedar\",\"customerId\":\"$CID\"}")"
check "aws customer resources by tag rule" '"tag":"Customer = cedar"' "$(call "$JAR" GET "/aws/customers/$CID/resources")"
check "aws resources owned by a customer (Environment page)" '"resources":[]' "$(call "$JAR" GET "/aws/customers/$CID/owned-resources")"
check "aws tag rule removed" '"ok":true' "$(call "$JAR" DELETE "/aws/tag-rules/$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$TRULE")")"
check "aws config history of unknown resource is 404" 'HTTP404' "$(call "$JAR" GET /aws/resource360/00000000-0000-0000-0000-000000000000/config-history)"
check "aws collectors include AWS Organizations" '"id":"organizations.accounts"' "$(call "$JAR" GET /aws/collectors)"
check "workflow nodes include AWS resources and AWS changes" '"aws.changes"' "$(call "$JAR" GET /workflows/catalog)"
check "aws collectors include CloudWatch alarms" '"id":"cloudwatch.alarms"' "$(call "$JAR" GET /aws/collectors)"
check "aws-collector container running" 'running' "$(dc ps --format '{{.Service}} {{.State}}' aws-collector)"

echo "Control Center (no AWS writes: no credentials on this stack)"
check "operations not paused by default" '"paused":false' "$(call "$JAR" GET /aws/operations/settings)"
check "no change connection by default" '[] HTTP200' "$(call "$JAR" GET /aws/operations/connections)"
check "engineer cannot add an operation policy" 'HTTP403' "$(call "$JAR2" POST /aws/operations/policies '{"effect":"allow","roles":["engineer"],"note":"x"}')"
check "policy needs a reason" 'HTTP400' "$(call "$JAR" POST /aws/operations/policies '{"effect":"allow","roles":["engineer"]}')"
check "policy refuses an unknown action" 'HTTP400' "$(call "$JAR" POST /aws/operations/policies '{"effect":"allow","roles":["engineer"],"actions":["ec2.terminate"],"note":"x"}')"
OPPOL=$(call "$JAR" POST /aws/operations/policies '{"effect":"allow","roles":["engineer"],"actions":["ec2.start","ec2.tags"],"note":"smoke routine"}')
check "admin adds an operation policy" '"id"' "$OPPOL"
ROW=$(dc exec -T db psql -tA -U opsx -d opsx -c "WITH k AS (INSERT INTO connections (name, kind, host, port, use_tls) VALUES ('smoke-aws', 'aws', 'ec2.eu-north-1.amazonaws.com', 443, true) RETURNING id), a AS (INSERT INTO aws_accounts (connection_id, auth_mode, regions, account_id) SELECT id, 'default_chain', '{eu-north-1}', '123456789012' FROM k RETURNING id) INSERT INTO aws_resources (account_id, region, type, resource_id, name, collector, tags) SELECT id, 'eu-north-1', 'ec2_instance', 'i-0aaaa00000000005', 'smoke-instance', 'ec2.instances', '{\"Environment\":\"production\"}' FROM a RETURNING id" | head -1)
ACC=$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT account_id FROM aws_resources WHERE id = '$ROW'")
CAT=$(call "$JAR2" GET "/aws/operations/catalog?resourceRow=$ROW")
check "catalog: allowed action, production raises its risk" '"id":"ec2.start","label":"Start instance","tier":"routine","fields":[],"risk":"medium","connection":"missing","policy":{"decision":"allow"' "$CAT"
CCJ=$(call "$JAR2" GET "/aws/command-center?accountId=$ACC")
check "command center: computed summary, figures and grouped queue" '"summary":[' "$CCJ"
check "resource 360: backup state of its volumes" '"backup":' "$(call "$JAR2" GET "/aws/resource360/$ROW")"
check "catalog: each action carries its input fields" '"id":"ec2.tags","label":"Add or change tags","tier":"routine","fields":[{"key":"tags"' "$CAT"
check "catalog: action without a policy is denied" 'No operation policy allows this' "$CAT"
check "preview never invents state when AWS can't be read" "couldn't read the resource from AWS" "$(call "$JAR2" POST /aws/operations/preview "{\"action\":\"ec2.start\",\"resourceRow\":\"$ROW\"}")"
check "preview refuses an action for another resource type" 'HTTP400' "$(call "$JAR2" POST /aws/operations/preview "{\"action\":\"ebs.snapshot\",\"resourceRow\":\"$ROW\"}")"
check "request needs an idempotency key" 'HTTP400' "$(call "$JAR2" POST /aws/operations "{\"action\":\"ec2.start\",\"resourceRow\":\"$ROW\"}")"
newop() { dc exec -T db psql -tA -U opsx -d opsx -c "INSERT INTO operations (action, tier, risk, account_ref, region, resource_row, resource_type, resource_id, preview, state_hash, decision, approvals_needed, status, requested_by, idempotency_key, expires_at) SELECT 'ec2.start', 'routine', 'medium', r.account_id, 'eu-north-1', r.id, 'ec2_instance', r.resource_id, '{\"live\":{},\"changes\":[],\"warnings\":[],\"cost\":\"\",\"policy\":{\"reason\":\"smoke\"}}', 'x', 'approve', 1, 'pending_approval', u.id, gen_random_uuid()::text, NOW() + interval '1 day' FROM aws_resources r, users u WHERE r.id = '$ROW' AND u.email = 'eve@lab.io' RETURNING id" | head -1; }
OP=$(newop)
check "engineer cannot approve operations" 'HTTP403' "$(call "$JAR2" POST "/aws/operations/$OP/approve" '{}')"
check "requester can never approve (database check)" 'cannot decide on their own' "$(dc exec -T db psql -U opsx -d opsx -c "INSERT INTO operation_approvals (operation_id, user_id, decision) SELECT '$OP', id, 'approve' FROM users WHERE email = 'eve@lab.io'" 2>&1)"
check "lead approves: operation queued" '"status":"queued"' "$(call "$JAR" POST "/aws/operations/$OP/approve" '{"note":"smoke"}')"
for _ in $(seq 1 20); do OPD=$(call "$JAR" GET "/aws/operations/$OP"); [[ "$OPD" == *'"status":"failed"'* ]] && break; sleep 2; done
check "operator refuses to act without a change connection" 'change connection for this account was removed or disabled' "$OPD"
OP2=$(newop)
check "requester cancels before it runs" '"status":"cancelled"' "$(call "$JAR2" POST "/aws/operations/$OP2/cancel")"
check "engineer cannot pause operations" 'HTTP403' "$(call "$JAR2" POST /aws/operations/settings '{"paused":true}')"
check "admin pauses all operations" '"paused":true' "$(call "$JAR" POST /aws/operations/settings '{"paused":true}')"
check "nothing can be requested while paused" 'paused by an admin' "$(call "$JAR2" POST /aws/operations "{\"action\":\"ec2.start\",\"resourceRow\":\"$ROW\",\"idempotencyKey\":\"$(cat /proc/sys/kernel/random/uuid)\"}")"
check "admin resumes operations" '"paused":false' "$(call "$JAR" POST /aws/operations/settings '{"paused":false}')"
check "change-role policies generated from the catalog" '"sts:ExternalId"' "$(call "$JAR" GET "/aws/operations/iam?accountRef=$ACC")"
check "change connection refuses a role in another account" 'must be in account 123456789012' "$(call "$JAR" POST /aws/operations/connections "{\"accountRef\":\"$ACC\",\"roleArn\":\"arn:aws:iam::999999999999:role/OpsX-Operator-Routine\",\"externalId\":\"0123456789abcdef0123\"}")"
CONN=$(call "$JAR" POST /aws/operations/connections "{\"accountRef\":\"$ACC\",\"roleArn\":\"arn:aws:iam::123456789012:role/OpsX-Operator-Routine\",\"externalId\":\"0123456789abcdef0123\"}")
check "admin adds a change connection" '"id"' "$CONN"
if [[ "$(call "$JAR" GET /aws/operations/connections)" == *0123456789abcdef0123* ]]; then check "external ID never returned" 'absent' 'present'; else check "external ID never returned" 'x' 'x'; fi
check "change connection test fails honestly without AWS" '"status":"fail"' "$(call "$JAR" POST "/aws/operations/connections/$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$CONN")/test")"
check "change connection removed" '"ok":true' "$(call "$JAR" DELETE "/aws/operations/connections/$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$CONN")")"
check "operation policy removed" '"ok":true' "$(call "$JAR" DELETE "/aws/operations/policies/$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$OPPOL")")"
OP3=$(newop)
call "$JAR" POST "/aws/operations/$OP3/approve" '{}' >/dev/null
for _ in $(seq 1 20); do OPD=$(call "$JAR" GET "/aws/operations/$OP3"); [[ "$OPD" == *'"status":"failed"'* ]] && break; sleep 2; done
check "operator re-checks the policy before acting" 'policy no longer allows it' "$OPD"
echo "Phases 2b–5: critical approvals, tiers, templates, cloning, recovery, portability"
CRIT=$(dc exec -T db psql -tA -U opsx -d opsx -c "INSERT INTO operations (action, tier, risk, account_ref, region, resource_row, resource_type, resource_id, preview, state_hash, decision, approvals_needed, status, requested_by, idempotency_key, expires_at) SELECT 'ec2.start', 'routine', 'critical', r.account_id, 'eu-north-1', r.id, 'ec2_instance', r.resource_id, '{\"live\":{},\"changes\":[],\"warnings\":[],\"cost\":\"\",\"policy\":{\"reason\":\"smoke\"}}', 'x', 'approve', 2, 'pending_approval', u.id, gen_random_uuid()::text, NOW() + interval '1 day' FROM aws_resources r, users u WHERE r.id = '$ROW' AND u.email = 'eve@lab.io' RETURNING id" | head -1)
check "critical approval refused without the password" 'enter your current password' "$(call "$JAR" POST "/aws/operations/$CRIT/approve" '{}')"
check "critical approval with the password counts one of two" '"approvals":1' "$(call "$JAR" POST "/aws/operations/$CRIT/approve" '{"password":"long-password-123"}')"
check "build-tier IAM: deletes only restore-test volumes, plus the deploy role" 'OpsXDeleteOnlyRestoreTests' "$(call "$JAR" GET "/aws/operations/iam?accountRef=$ACC&tier=build")"
check "IAM refuses an unknown tier" 'HTTP400' "$(call "$JAR" GET "/aws/operations/iam?accountRef=$ACC&tier=admin")"
check "modify-tier change connection added" '"id"' "$(call "$JAR" POST /aws/operations/connections "{\"accountRef\":\"$ACC\",\"tier\":\"modify\",\"roleArn\":\"arn:aws:iam::123456789012:role/OpsX-Operator-Modify\",\"externalId\":\"0123456789abcdef0123\"}")"
check "catalog: an EC2 instance offers resize and image too" '"id":"ec2.resize"' "$(call "$JAR2" GET "/aws/operations/catalog?resourceRow=$ROW")"
dc exec -T db psql -q -U opsx -d opsx -c "INSERT INTO aws_resources (account_id, region, type, resource_id, name, collector, tags, config) SELECT '$ACC', 'eu-north-1', t, id, n, c, '{}', cfg::jsonb FROM (VALUES
 ('vpc', 'vpc-0aaaa00000000001', 'smoke-vpc', 'vpc.vpcs', '{\"cidr\":\"10.9.0.0/16\"}'),
 ('subnet', 'subnet-0aaaa00000000002', 'smoke-a', 'vpc.subnets', '{\"vpcId\":\"vpc-0aaaa00000000001\",\"cidr\":\"10.9.1.0/24\",\"zone\":\"eu-north-1a\"}'),
 ('security_group', 'sg-0aaaa00000000003', 'smoke-sg', 'ec2.security_groups', '{\"vpcId\":\"vpc-0aaaa00000000001\",\"description\":\"smoke\",\"ingress\":[{\"protocol\":\"tcp\",\"from\":8089,\"to\":8089,\"cidrs\":[\"10.9.0.0/16\"],\"ipv6\":[],\"prefixLists\":[],\"groups\":[]}],\"egress\":[]}'),
 ('nat_gateway', 'nat-0aaaa00000000004', null, 'vpc.nat_gateways', '{\"vpcId\":\"vpc-0aaaa00000000001\"}')
) AS v(t, id, n, c, cfg)"
dc exec -T db psql -q -U opsx -d opsx -c "UPDATE aws_resources SET config = '{\"vpcId\":\"vpc-0aaaa00000000001\",\"subnetId\":\"subnet-0aaaa00000000002\",\"imageId\":\"ami-0smoke\",\"instanceType\":\"t3.micro\",\"securityGroups\":[{\"id\":\"sg-0aaaa00000000003\"}]}' WHERE id = '$ROW'"
check "templates start empty" '[] HTTP200' "$(call "$JAR" GET /aws/templates)"
check "template refuses a VPC OpsX hasn't discovered" 'HTTP400' "$(call "$JAR" POST /aws/templates "{\"accountRef\":\"$ACC\",\"vpcId\":\"vpc-0000000000000000\",\"name\":\"x\"}")"
TPL=$(call "$JAR" POST /aws/templates "{\"accountRef\":\"$ACC\",\"vpcId\":\"vpc-0aaaa00000000001\",\"name\":\"Smoke lab\"}")
check "template generated, unsupported parts listed as manual" 'nat_gateway' "$TPL"
TID=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$TPL")
check "template downloads as CloudFormation" 'AWSTemplateFormatVersion' "$(call "$JAR" GET "/aws/templates/$TID/1/download")"
check "template version 2 diffs against version 1" '"diff":[]' "$(call "$JAR" POST /aws/templates "{\"accountRef\":\"$ACC\",\"vpcId\":\"vpc-0aaaa00000000001\",\"name\":\"Smoke lab\",\"templateId\":\"$TID\"}" >/dev/null; call "$JAR" GET "/aws/templates/$TID/2")"
check "clone plan: image, copy to the Region, deploy, checks" '"action":"ami.copy_region"' "$(call "$JAR" POST /aws/templates/clone-plans "{\"name\":\"Smoke clone\",\"templateId\":\"$TID\",\"version\":1,\"targetAccountRef\":\"$ACC\",\"targetRegion\":\"eu-west-1\",\"stackName\":\"opsx-smoke-clone\"}" >/dev/null; call "$JAR" GET "/aws/templates/clone-plans/$(call "$JAR" GET /aws/templates/clone-plans | sed -E 's/.*"id":"([^"]+)".*/\1/')")"
check "clone plan refuses a stack name outside opsx-*" 'HTTP400' "$(call "$JAR" POST /aws/templates/clone-plans "{\"name\":\"x\",\"templateId\":\"$TID\",\"version\":1,\"targetAccountRef\":\"$ACC\",\"targetRegion\":\"eu-west-1\",\"stackName\":\"prod-stack\"}")"
check "deployment preview needs a build connection" 'No change connection' "$(call "$JAR2" POST /aws/operations/preview "{\"action\":\"cfn.change_set\",\"stack\":{\"accountRef\":\"$ACC\",\"region\":\"eu-west-1\",\"name\":\"opsx-smoke\"},\"input\":{\"template_id\":\"$TID\",\"version\":1,\"parameters\":{},\"purpose\":\"deploy\"}}")"
check "portability to Azure is never fully automated" '"automated":0' "$(call "$JAR2" GET "/aws/templates/portability?accountRef=$ACC&vpcId=vpc-0aaaa00000000001&to=azure")"
check "portability refuses an unknown provider" 'HTTP400' "$(call "$JAR2" GET "/aws/templates/portability?accountRef=$ACC&vpcId=vpc-0aaaa00000000001&to=mars")"
check "operator container running" 'running' "$(dc ps --format '{{.Service}} {{.State}}' operator)"

echo "Activity Log"
for _ in $(seq 1 45); do ACT=$(call "$JAR" GET '/activity?category=opsx&from=2000-01-01T00:00:00Z'); [[ "$ACT" == *customer.created* ]] && break; sleep 2; done
check "activity: worker copies OpsX actions" '"action":"customer.created"' "$ACT"
check "activity: sign-in records visible to admins" '"category":"access"' "$(call "$JAR" GET '/activity?category=access&from=2000-01-01T00:00:00Z')"
check "activity: unknown filter refused" 'HTTP400' "$(call "$JAR" GET '/activity?source=nope')"
check "activity: bad id refused" 'HTTP400' "$(call "$JAR" GET '/activity/abc')"
check "activity: unknown record is 404" 'HTTP404' "$(call "$JAR" GET '/activity/999999999')"
check "activity: visibility states its limits" '"limits":[' "$(call "$JAR" GET /activity/visibility)"
check "activity: facets list who acted" '"actors":[' "$(call "$JAR" GET /activity/facets)"
check "activity: CSV export" 'occurred_at,observed_at' "$(call "$JAR" GET '/activity/export?format=csv')"
check "activity: needs sign-in" 'HTTP401' "$(call "$(mktemp)" GET /activity)"
for _ in $(seq 1 45); do [ "$(dc exec -T db psql -tA -U opsx -d opsx -c 'SELECT count(*) >= 12 FROM activity_events')" = t ] && break; sleep 2; done
check "activity: chain intact" '"ok":true' "$(call "$JAR" GET /activity/verify)"
for _ in $(seq 1 45); do ACTOP=$(call "$JAR" GET '/activity?category=operation&from=2000-01-01T00:00:00Z'); [[ "$ACTOP" == *operation.failed* ]] && break; sleep 2; done
check "activity: operation results recorded with their resource" '"resources":[{"id":"i-0aaaa00000000005"' "$ACTOP"
check "activity: opsxctl activity-verify" 'intact' "$(dc exec -T api node dist/activity/verify-cli.js)"
check "activity: rows can't be edited" 'append-only' "$(dc exec -T db psql -U opsx -d opsx -c "UPDATE activity_events SET actor = 'x' WHERE id = (SELECT min(id) FROM activity_events)" 2>&1)"
check "activity: rows can't be deleted" 'append-only' "$(dc exec -T db psql -U opsx -d opsx -c "DELETE FROM activity_events WHERE id = (SELECT min(id) FROM activity_events)" 2>&1)"
# Tamper behind the trigger's back (throwaway DB only) and prove the chain check notices.
dc exec -T db psql -q -U opsx -d opsx -c "ALTER TABLE activity_events DISABLE TRIGGER activity_events_append_only; UPDATE activity_events SET actor = 'mallory' WHERE id = (SELECT min(id) FROM activity_events); ALTER TABLE activity_events ENABLE TRIGGER activity_events_append_only" >/dev/null 2>&1
check "activity: chain check detects an edited record" '"ok":false' "$(call "$JAR" GET /activity/verify)"

echo "Change History and Send to manager (final improvements part 1)"
HDRS=$(curl -sS -D - -o /dev/null -b "$JAR" -X POST -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' -d '{"name":"","password":"smoke-secret-value-1"}' "$BASE/customers")
check "a refused change still names its record" 'x-opsx-change:' "$(tr 'A-Z' 'a-z' <<<"$HDRS")"
check "the failure is recorded by the recorder" '1' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM audit_log WHERE detail->>'via' = 'recorder' AND detail->>'ok' = 'false' AND action LIKE 'customers%failed'")"
check "no secret sent with a change reaches the audit log" '0' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM audit_log WHERE detail::text LIKE '%smoke-secret-value-1%'")"
check "reads sent as POST are not recorded as changes" '0' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM audit_log WHERE action LIKE '%preview%' AND detail->>'via' = 'recorder'")"
check "change history: what needs a manager, in figures" '"inbox":' "$(call "$JAR2" GET /change-history/summary)"
MGRS=$(call "$JAR2" GET /change-history/managers)
check "an engineer can send to an admin" '"role":"admin"' "$MGRS"
MGR=$(sed -E 's/^\[\{"id":"([^"]+)".*/\1/' <<<"$MGRS")
check "a proposal needs a reason" 'HTTP400' "$(call "$JAR2" POST /change-history/share "{\"to\":\"$MGR\",\"kind\":\"proposed\",\"title\":\"Restart smoke Splunk\",\"email\":false}")"
check "nobody sends to someone who can't decide" 'HTTP400' "$(call "$JAR" POST /change-history/share "{\"to\":\"$EID\",\"kind\":\"proposed\",\"title\":\"x\",\"reason\":\"because\",\"email\":false}")"
check "a proposal is delivered in OpsX, secrets removed" '"channel":"opsx","ok":true' "$(call "$JAR2" POST /change-history/share "{\"to\":\"$MGR\",\"kind\":\"proposed\",\"title\":\"Restart smoke Splunk\",\"reason\":\"queue blocked\",\"email\":false,\"context\":{\"proposed\":{\"token\":\"smoke-secret-value-2\"}}}")"
check "sharing never posts to Slack, even when asked" '0' "$(call "$JAR2" POST /change-history/share "{\"to\":\"$MGR\",\"kind\":\"done\",\"title\":\"x\",\"email\":false,\"slack\":true}" >/dev/null; dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM change_shares WHERE delivery::text LIKE '%slack%'")"
check "the manager finds it in Shared with me" 'Restart smoke Splunk' "$(call "$JAR" GET '/change-history/shared?box=inbox')"
check "shared evidence holds no secret" '0' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT count(*) FROM change_shares WHERE evidence::text LIKE '%smoke-secret-value-2%'")"
check "sending is recorded too" 'change.shared' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT action FROM audit_log WHERE action = 'change.shared' LIMIT 1")"
check "change history lists changes only" 'HTTP200' "$(call "$JAR" GET '/activity?kind=changes&from=2000-01-01T00:00:00Z' | grep -o 'HTTP200')"

echo "Reports from any page (final improvements part 6): cleaned, signed, recorded"
RDOC='{"title":"Smoke report","sections":[{"title":"S","blocks":[{"k":"text","text":"i-0abc12345678 at 10.9.8.7, password=smoke-secret-value-3"},{"k":"code","text":"index=smoke"}]}]}'
RPREV=$(call "$JAR" POST /reports/documents/preview "{\"audience\":\"customer\",\"customerId\":\"$CID\",\"doc\":$RDOC}")
check "a customer copy holds no address, AWS identifier, secret or search" '0' "$(grep -cE '10\.9\.8\.7|i-0abc|smoke-secret|index=smoke' <<<"$RPREV" || true)"
check "a customer copy needs a customer" 'HTTP400' "$(call "$JAR" POST /reports/documents/preview "{\"audience\":\"customer\",\"doc\":$RDOC}")"
check "a report holds known content only" 'HTTP400' "$(call "$JAR" POST /reports/documents/preview '{"doc":{"title":"x","sections":[{"blocks":[{"k":"html"}]}]}}')"
RID=$(call "$JAR" POST /reports/documents "{\"audience\":\"internal\",\"customerId\":\"$CID\",\"doc\":$RDOC}" | sed -E 's/^\{"id":"([^"]+)".*/\1/')
check "a recorded report opens intact with a valid signature" '"intact":true,"signatureValid":true' "$(call "$JAR" GET "/reports/documents/$RID")"
check "another engineer can't open it" 'HTTP404' "$(call "$JAR2" GET "/reports/documents/$RID")"
check "making a report is in the activity log, not in change history" 'report.generated' "$(dc exec -T db psql -tA -U opsx -d opsx -c "SELECT action FROM audit_log WHERE action LIKE 'report%' GROUP BY 1")"
dc exec -T db psql -q -U opsx -d opsx -c "UPDATE report_documents SET payload = replace(payload, 'Smoke', 'Other') WHERE id = '$RID'"
check "a changed report is caught" '"intact":false,"signatureValid":false' "$(call "$JAR" GET "/reports/documents/$RID")"

echo "Recovery workspace (ADR-0026 am. 1): honest empty state, validation, signatures"
check "workspace: OpsX itself listed, not saved, storage not set up" '"key":"opsx:self"' "$(call "$JAR" GET /recovery/workspace)"
check "workspace: nothing called saved without a backup" '"status":{"state":"not_saved"' "$(call "$JAR" GET /recovery/workspace)"
check "workspace: not ready before storage and a recovery key" '"ready":false' "$(call "$JAR" GET /recovery/workspace)"
check "back up now: nothing ticked is refused" 'HTTP400' "$(call "$JAR" POST /recovery/backup '{"selection":{}}')"
check "workspace: activity in the same response (one refresh for the tree and Activity)" '"activity":[' "$(call "$JAR" GET /recovery/workspace)"
check "Export to S3 is gone (Retrieve is the portability path)" 'HTTP404' "$(call "$JAR" POST /recovery/exports/preview '{"selection":{"all":true}}')"
check "retiring a repository needs the password" 'HTTP401' "$(call "$JAR" POST /recovery/storage/repositories/00000000-0000-0000-0000-000000000001/retire '{"password":"wrong"}')"
check "back up now: needs storage first" 'HTTP400' "$(call "$JAR" POST /recovery/backup '{"selection":{"all":true}}')"
check "schedules: a bad time is refused" 'HTTP400' "$(call "$JAR" POST /recovery/schedules '{"selection":{"all":true},"schedule":{"kind":"daily","times":["25:00"]},"keepLast":3}')"
check "schedules: an unknown group is refused" 'HTTP400' "$(call "$JAR" POST /recovery/schedules '{"selection":{"groups":["galaxy"]},"schedule":{"kind":"interval","everyHours":6},"keepLast":3}')"
check "the old environment, policy and manifest routes are gone" 'HTTP404 HTTP404 HTTP404' "$(for r in /recovery/environment /recovery/policies /recovery/environment/manifests; do call "$JAR" GET $r | grep -o 'HTTP[0-9]*'; done | tr '\n' ' ' | sed 's/ $//')"
check "signatures: built-in catalog" '"builtin:redis"' "$(call "$JAR" GET /recovery/signatures)"
check "signatures: a bad pattern is refused" 'HTTP400' "$(call "$JAR" POST /recovery/signatures '{"name":"bad","match":{"exe":"("},"method":"files"}')"
check "OpsX's own backup needs storage first" 'HTTP409' "$(call "$JAR" POST /recovery/opsx/backup '{}')"

echo "Lockout"
for _ in 1 2 3 4 5; do call "$JAR2" POST /auth/login '{"username":"eve","password":"wrong-password-x"}' >/dev/null; done
check "account locks after 5 failures" 'locked' "$(call "$JAR2" POST /auth/login '{"username":"eve","password":"eve-own-password-1"}')"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
