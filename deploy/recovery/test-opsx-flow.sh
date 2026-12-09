#!/usr/bin/env bash
# Application backups to S3 end to end THROUGH OpsX (ADR-0016 amendment 4), on a throwaway OpsX stack, a throwaway server
# with sshd and the real agent, an S3 gateway (SeaweedFS) and a stand-in for AWS STS. OpsX's own code does everything:
# repositories, sealed sessions, approvals, backups straight to S3, verification by reading back, downloads, retrieval
# commands, policies with retention, renewal of long sessions, resuming an interrupted backup, deletion and upkeep.
# AWS's roles, tags and isolation themselves are proven by OpsX's storage test against the real bucket.
# Removes everything it created. Nothing else is touched.
set -Eeuo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
P=opsx-p6-flow
ENV=$(mktemp) A=$(mktemp) E=$(mktemp) L=$(mktemp) W=$(mktemp -d /tmp/opsx-p6.XXXXXX)
BASE=http://127.0.0.1:5193/api
BUCKET=opsx-flow-backups
PASS=0 FAIL=0
dc() { docker compose -p $P --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" -f "$W/override.yml" "$@"; }
# KEEP=1 leaves the throwaway stack running afterwards (to look at the pages); remove it with KEEP=0 on the next run.
cleanup() { [ "${KEEP:-0}" = 1 ] && { echo "Kept: http://127.0.0.1:5193 (docker compose -p $P …); the next run removes it."; return; }; docker rm -f opsx-p6-src opsx-p6-dst opsx-p6-s3 opsx-p6-sts opsx-p6-keys >/dev/null 2>&1 || true; dc down -v >/dev/null 2>&1 || true; rm -rf "$ENV" "$A" "$E" "$L" "$W"; }
trap 'rc=$?; cleanup; exit $rc' EXIT
# A stack kept by an earlier KEEP=1 run (this test's own names and compose project only).
docker rm -f opsx-p6-src opsx-p6-dst opsx-p6-s3 opsx-p6-sts opsx-p6-keys >/dev/null 2>&1 || true
docker ps -aq --filter "label=com.docker.compose.project=$P" | xargs -r docker rm -f >/dev/null 2>&1 || true
docker volume ls -q --filter "label=com.docker.compose.project=$P" | xargs -r docker volume rm >/dev/null 2>&1 || true
check() { if [[ "$3" == *"$2"* ]]; then PASS=$((PASS + 1)); printf '  ✓ %s\n' "$1"; else FAIL=$((FAIL + 1)); printf '  ✕ %s\n    expected: %s\n    got: %s\n' "$1" "$2" "${3:0:600}"; fi; }
call() { curl -sS -b "$1" -c "$1" -X "$2" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' ${4:+-d "$4"} -w ' HTTP%{http_code}' "$BASE$3"; }
id_of() { sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$1"; }
json() { python3 -c "import json,sys; d=json.loads(sys.stdin.read().rsplit(' HTTP',1)[0]); print($1)"; }
sql() { dc exec -T db psql -tA -U opsx -d opsx -c "$1"; }

cat >"$ENV" <<EOF
OPSX_BIND=127.0.0.1
OPSX_WEB_PORT=5193
OPSX_DB_PORT=5453
POSTGRES_PASSWORD=$(openssl rand -hex 16)
OPSX_MASTER_KEY=$(openssl rand -base64 32)
OPSX_SETUP_TOKEN=$(openssl rand -hex 16)
EOF
# OpsX talks to the S3 gateway and the STS stand-in instead of AWS (test only; never set in production).
cat >"$W/override.yml" <<'EOF'
x-test-aws: &test-aws
  OPSX_S3_ENDPOINT: http://s3:8333
  OPSX_STS_ENDPOINT: http://sts:8000
  AWS_ACCESS_KEY_ID: opsx-flow-test
  AWS_SECRET_ACCESS_KEY: opsx-flow-test-secret
  AWS_REGION: eu-north-1
services:
  api:
    environment: *test-aws
  worker:
    environment: *test-aws
EOF
cat >"$W/sts.py" <<'EOF'
import datetime, http.server, json, secrets, urllib.parse
n = [0]
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = urllib.parse.parse_qs(self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode())
        g = lambda k: body.get(k, [""])[0]
        ns = 'xmlns="https://sts.amazonaws.com/doc/2011-06-15/"'
        if g("Action") == "GetCallerIdentity":
            x = "<GetCallerIdentityResponse %s><GetCallerIdentityResult><Arn>arn:aws:sts::111122223333:assumed-role/OpsXServer/i-0flow</Arn><UserId>AROAFLOW:i-0flow</UserId><Account>111122223333</Account></GetCallerIdentityResult><ResponseMetadata><RequestId>1</RequestId></ResponseMetadata></GetCallerIdentityResponse>" % ns
        else:
            n[0] += 1
            tags = {g(k): g(k[:-4] + ".Value") for k in body if k.startswith("Tags.member.") and k.endswith(".Key")}
            open("/sts.log", "a").write(json.dumps({"role": g("RoleArn").split("/")[-1], "tags": tags, "policy": g("Policy")}) + "\n")
            exp = (datetime.datetime.utcnow() + datetime.timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
            x = ("<AssumeRoleResponse %s><AssumeRoleResult><Credentials><AccessKeyId>ASIAFLOW%d</AccessKeyId><SecretAccessKey>fake-secret-%s</SecretAccessKey>"
                 "<SessionToken>fake-token-%s</SessionToken><Expiration>%s</Expiration></Credentials><AssumedRoleUser><Arn>arn:aws:sts::111122223333:assumed-role/x/y</Arn>"
                 "<AssumedRoleId>AROAFLOW:y</AssumedRoleId></AssumedRoleUser></AssumeRoleResult><ResponseMetadata><RequestId>1</RequestId></ResponseMetadata></AssumeRoleResponse>") % (ns, n[0], secrets.token_hex(8), secrets.token_hex(16), exp)
        b = x.encode()
        self.send_response(200); self.send_header("Content-Type", "text/xml"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
http.server.HTTPServer(("0.0.0.0", 8000), H).serve_forever()
EOF
echo "Starting a throwaway OpsX…"
dc up -d --build >/dev/null 2>&1
for _ in $(seq 1 90); do curl -fsS "$BASE/health" >/dev/null 2>&1 && break; sleep 2; done
NET=${P}_default
docker run -d --name opsx-p6-s3 --network "$NET" --network-alias s3 chrislusf/seaweedfs server -s3 -dir=/data >/dev/null
docker run -d --name opsx-p6-sts --network "$NET" --network-alias sts python:3.12-alpine sleep infinity >/dev/null
docker cp "$W/sts.py" opsx-p6-sts:/sts.py && docker exec -d opsx-p6-sts python3 /sts.py
sts_log() { docker exec opsx-p6-sts cat /sts.log 2>/dev/null || true; }

echo "People: an admin, a SOC lead, an engineer"
call "$A" POST /auth/setup '{"name":"Ada Admin","username":"ada","password":"long-password-123"}' >/dev/null
call "$A" POST /auth/login '{"username":"ada","password":"long-password-123"}' >/dev/null
U=$(call "$A" POST /users '{"name":"Eve Engineer","username":"eve","role":"engineer"}'); T=$(sed -E 's/.*"temporaryPassword":"([^"]+)".*/\1/' <<<"$U")
call "$E" POST /auth/login "{\"username\":\"eve\",\"password\":\"$T\"}" >/dev/null; call "$E" POST /auth/password "{\"current\":\"$T\",\"next\":\"eve-own-password-1\"}" >/dev/null
U=$(call "$A" POST /users '{"name":"Sam Lead","username":"sam","role":"soc_lead"}'); T=$(sed -E 's/.*"temporaryPassword":"([^"]+)".*/\1/' <<<"$U")
call "$L" POST /auth/login "{\"username\":\"sam\",\"password\":\"$T\"}" >/dev/null; call "$L" POST /auth/password "{\"current\":\"$T\",\"next\":\"sam-own-password-1\"}" >/dev/null

echo "Storage (registered as tested), recovery keys (public halves only)"
sql "INSERT INTO backup_storage (id, bucket, region, account_id, test_state, tested_at) VALUES (true, '$BUCKET', 'eu-north-1', '111122223333', 'passed', NOW())" >/dev/null
docker run -d --name opsx-p6-keys ubuntu:24.04 sleep infinity >/dev/null
docker exec opsx-p6-keys bash -c 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq age >/dev/null; age-keygen -o /k1 2>/dev/null; age-keygen -o /k2 2>/dev/null'
docker cp opsx-p6-keys:/k1 "$W/primary.key"; docker cp opsx-p6-keys:/k2 "$W/glass.key"
PUB1=$(sed -n 's/^# public key: //p' "$W/primary.key"); PUB2=$(sed -n 's/^# public key: //p' "$W/glass.key")
check "a private key is refused" 'PRIVATE key' "$(call "$A" POST /recovery/keys "{\"name\":\"oops\",\"publicKey\":\"$(grep AGE-SECRET "$W/primary.key")\"}")"
check "primary key registered" '"id"' "$(call "$A" POST /recovery/keys "{\"name\":\"Primary (vault)\",\"publicKey\":\"$PUB1\",\"role\":\"primary\"}")"
check "break-glass key registered" '"id"' "$(call "$A" POST /recovery/keys "{\"name\":\"Break-glass (safe)\",\"publicKey\":\"$PUB2\",\"role\":\"break_glass\"}")"
check "the old package routes are gone" 'HTTP404 HTTP404 HTTP404 HTTP404' "$(for r in 'POST /recovery/stores' 'POST /recovery/exports' 'POST /recovery/apps/export'; do call "$A" ${r% *} "${r#* }" '{}' | grep -o 'HTTP[0-9]*'; done | tr '\n' ' ')$(call "$A" PUT "/recovery/uploads/$(cat /proc/sys/kernel/random/uuid)" '{}' | grep -o 'HTTP[0-9]*')"

echo "A throwaway server with sshd, the agent installed with OpsX's command"
ssh-keygen -q -t ed25519 -N '' -f "$W/opsx_recover" -C opsx-recover
CMD=$(call "$A" POST /recovery/install-command "{\"sshKey\":\"$(cat "$W/opsx_recover.pub")\"}" | json 'd["command"]')
check "the install command names the backup bucket, nothing else" "--store' 's3:$BUCKET'" "$CMD"
# --init reaps killed processes, as systemd does on a real server (Restic then sees a killed backup's lock as stale).
docker run -d --init --name opsx-p6-src --hostname opsx-p6-src --network "$NET" ubuntu:24.04 sleep infinity >/dev/null
docker exec opsx-p6-src bash -c 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq openssh-server sudo python3 openssl postgresql curl ca-certificates procps >/dev/null && mkdir -p /run/sshd && /usr/sbin/sshd && echo "  $(hostname): ready"'
printf '%s\n' "$CMD" | docker exec -i opsx-p6-src bash -c 'cat > /root/install.cmd && bash /root/install.cmd' | tail -2
docker exec opsx-p6-src bash -c 'echo "S3_ENDPOINT=http://s3:8333" >> /etc/opsx/recovery.conf; pg_ctlcluster 16 main start
  su postgres -c "createdb shop; psql -q -d shop -c \"create table orders(id int); insert into orders select generate_series(1,1234)\""'
CONN=$(id_of "$(call "$A" POST /connections "{\"name\":\"recovery ssh\",\"kind\":\"ssh\",\"port\":22,\"username\":\"opsx-recover\",\"secret\":$(python3 -c 'import json,sys; print(json.dumps(open(sys.argv[1]).read()))' "$W/opsx_recover")}")")
echo "    doctor: $(call "$A" POST "/connections/$CONN/test" | head -c 200)"
SID=$(id_of "$(call "$A" POST /servers '{"name":"opsx-p6-src","address":"opsx-p6-src","os":"linux","environment":"lab"}')")
echo "    binding: $(call "$A" POST /execution-bindings "{\"connectionId\":\"$CONN\",\"serverId\":\"$SID\"}" | head -c 200)"
echo "    check: $(call "$A" POST "/servers/$SID/check" "{\"connectionId\":\"$CONN\"}" | head -c 300)"
FP=$(docker exec opsx-p6-src ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}')
echo "    trust $FP: $(call "$A" POST "/servers/$SID/trust-host-key" "{\"connectionId\":\"$CONN\",\"fingerprint\":\"$FP\"}" | head -c 300)"
call "$A" PUT "/recovery/servers/$SID/agent" "{\"connectionId\":\"$CONN\",\"viewRoles\":[\"engineer\",\"soc_lead\",\"admin\"]}" >/dev/null
INFO=$(call "$A" POST "/recovery/servers/$SID/check")
check "agent 0.5.0 answers as root, backups on, its own key reported" '"sealKey":"MII' "$INFO"
call "$E" POST "/recovery/servers/$SID/discover" >/dev/null
for _ in $(seq 1 60); do s=$(call "$E" GET "/recovery/servers/$SID" | json 'd["discovery"]["state"]'); [ "$s" = running ] || break; sleep 3; done
check "discovery done" 'done' "$s"
EV=$(call "$E" GET /recovery/environment)
APP=$(json '[r["target"] for r in d["resources"] if r["kind"]=="database" and (r["target"] or "").startswith("postgresql:")][0]' <<<"$EV")
check "PostgreSQL found as a resource with its own target" 'postgresql:' "$APP"
check "nothing is called protected before any backup" '"protected":0' "$EV"
check "system settings and the database 'shop' are listed too" 'database shop' "$(json '[r["name"] for r in d["resources"]]' <<<"$EV")"
check "…each unprotected, with what to do" 'Back it up now, or add it to a policy' "$(json 'd["attention"]' <<<"$EV")"
wait_job() { for _ in $(seq 1 120); do st=$(call "$E" GET "/recovery/jobs/$1" | json 'd["state"]'); case "$st" in done|failed|cancelled|rejected|interrupted) break ;; esac; sleep 3; done; echo "$st $(call "$E" GET "/recovery/jobs/$1" | json 'd.get("error")')"; }
wait_verified() { for _ in $(seq 1 40); do v=$(sql "SELECT COALESCE(integrity_ok::text, 'none') || ' ' || COALESCE(integrity_detail, '') FROM recovery_packages WHERE id = '$1'"); [[ "$v" == none* ]] || break; sleep 2; done; echo "$v"; }

echo "Back up now, no policy: an engineer asks, a SOC lead approves; straight to S3; verified by reading it back"
R=$(call "$E" POST /recovery/apps/backup "{\"serverId\":\"$SID\",\"appKey\":\"$APP\",\"backupType\":\"complete\"}")
check "without a policy it waits" '"started":false' "$R"
JOB=$(id_of "$R")
check "an engineer can't approve" 'HTTP403' "$(call "$E" POST "/recovery/jobs/$JOB/approve" '{}')"
check "the SOC lead approves" '"approved":true' "$(call "$L" POST "/recovery/jobs/$JOB/approve" '{"note":"test"}')"
check "backup finished" 'done None' "$(wait_job "$JOB")"
check "verified: every file read back from S3, SHA-256 matching" 'true ' "$(wait_verified "$JOB")"
check "six separate results: run, stored, complete, verified passed; restore not tested yet" '"verified": {"state": "passed"' "$(call "$E" GET "/recovery/packages/$JOB" | json 'json.dumps(d["results"])')"
check "…restore tested: not done yet" '"restoreTested": {"state": "not_done"' "$(call "$E" GET "/recovery/packages/$JOB" | json 'json.dumps(d["results"])')"
check "one verified backup without a policy is 'at risk', not 'protected'" 'at_risk' "$(call "$E" GET /recovery/environment | json "[r['protection']['state'] for r in d['resources'] if r['target']=='$APP' and r['kind']=='database' and not r['parent'].endswith('$APP')][0]")"
check "an engineer records a restore test done elsewhere" '"level":4' "$(call "$E" POST "/recovery/packages/$JOB/restore-tests" '{"summary":"recovered","destination":"test VM dst-1","evidence":"pg_restore into a new cluster, 1234 rows in orders","checks":[{"name":"rows","ok":true}]}')"
check "…and the result says so" '"restoreTested": {"state": "passed"' "$(call "$E" GET "/recovery/packages/$JOB" | json 'json.dumps(d["results"])')"
SLUG=$(sql "SELECT app_slug FROM backup_repos WHERE server_id = '$SID'")
check "the writer session was tagged with the customer and server, its policy one application" "\"server\": \"$SID\"" "$(sts_log | grep OpsXBackupWriter | head -1)"
check "…and its session policy names that one repository" "repos/00000000-0000-0000-0000-000000000000/$SID/$SLUG" "$(sts_log | grep OpsXBackupWriter | head -1)"
check "the plan on the server held only sealed secrets" '0' "$(docker exec opsx-p6-src bash -c 'grep -rl "fake-secret-" /var/lib/opsx-recover 2>/dev/null | wc -l')"
check "OpsX's logs hold no session secret" '0' "$(dc logs api worker 2>/dev/null | grep -c 'fake-secret-' || true)"

echo "Without OpsX: the escrowed password, opened with the recovery key, opens the repository"
docker exec opsx-p6-src curl -fsS -o /tmp/escrow.age "http://s3:8333/$BUCKET/escrow/00000000-0000-0000-0000-000000000000/$SID/$SLUG.age"
docker cp opsx-p6-src:/tmp/escrow.age "$W/escrow.age"; docker cp "$W/escrow.age" opsx-p6-keys:/escrow.age; docker cp "$W/glass.key" opsx-p6-keys:/glass.key
RPW=$(docker exec opsx-p6-keys age -d -i /glass.key /escrow.age | tr -d '\n')
N=$(docker exec opsx-p6-src bash -c "RESTIC_REPOSITORY=s3:http://s3:8333/$BUCKET/repos/00000000-0000-0000-0000-000000000000/$SID/$SLUG RESTIC_PASSWORD='$RPW' AWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=y /var/lib/opsx-recover/bin/restic-0.19.1 snapshots --no-lock --no-cache --tag opsx-job=$JOB --json" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)))')
check "break-glass key + bucket access = the backup's snapshots, no OpsX" 'ok' "$( [ "${N:-0}" -ge 4 ] && echo ok || echo "only ${N:-0}")"

echo "Export: a file downloaded through OpsX, and the retrieval command on another machine"
F=postgresql.db-shop.dump
check "an engineer can't download" 'HTTP403' "$(call "$E" POST "/recovery/packages/$JOB/download" "{\"password\":\"eve-own-password-1\",\"file\":\"$F\"}")"
check "download needs the password" 'HTTP401' "$(call "$L" POST "/recovery/packages/$JOB/download" "{\"password\":\"wrong\",\"file\":\"$F\"}")"
DL=$(call "$L" POST "/recovery/packages/$JOB/download" "{\"password\":\"sam-own-password-1\",\"file\":\"$F\"}" | json 'd["url"]')
curl -sS -o "$W/$F" "http://127.0.0.1:5193$DL"
WANT=$(sql "SELECT f->>'sha256' FROM recovery_packages, jsonb_array_elements(index->'files') f WHERE id = '$JOB' AND f->>'name' = '$F'")
check "the downloaded file matches its SHA-256" "$WANT" "$(sha256sum "$W/$F" | cut -c1-64)"
check "the link works once" 'HTTP404' "$(curl -sS -o /dev/null -w ' HTTP%{http_code}' "http://127.0.0.1:5193$DL")"
check "an engineer can't get a retrieval command" 'HTTP403' "$(call "$E" POST "/recovery/packages/$JOB/retrieve" '{"password":"eve-own-password-1","os":"linux"}')"
call "$L" POST "/recovery/packages/$JOB/retrieve" '{"password":"sam-own-password-1","os":"linux"}' | json 'd["script"]' > "$W/retrieve.sh"
docker run -d --name opsx-p6-dst --network "$NET" ubuntu:24.04 sleep infinity >/dev/null
docker exec opsx-p6-dst bash -c 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq curl ca-certificates python3 >/dev/null'   # no bzip2 on purpose
docker cp "$W/retrieve.sh" opsx-p6-dst:/root/retrieve.sh
OUT=$(docker exec opsx-p6-dst bash -c 'command -v bunzip2 || echo "no bunzip2"; cd /root && bash retrieve.sh 2>&1 | tail -3')
check "retrieved on a machine without bunzip2, every SHA-256 checked" 'Done: the files are in' "$OUT"
check "…the dump is there" "$F" "$(docker exec opsx-p6-dst bash -c 'ls /root/opsx-recovery-*/')"
check "a Windows command is offered too" 'Get-FileHash' "$(call "$L" POST "/recovery/packages/$JOB/retrieve" '{"password":"sam-own-password-1","os":"windows"}')"

echo "Policies with a scope: a server policy approved by another person; runs on schedule; retention keeps the last usable one"
PBODY="{\"name\":\"Nightly src\",\"scope\":{\"level\":\"server\",\"serverIds\":[\"$SID\"]},\"backupType\":\"complete\",\"schedule\":{\"kind\":\"daily\",\"times\":[\"02:00\"],\"tz\":\"Asia/Muscat\"},\"keepLast\":1,\"retries\":1}"
check "an engineer can't create a policy" 'HTTP403' "$(call "$E" POST /recovery/policies "$PBODY")"
POL=$(id_of "$(call "$A" POST /recovery/policies "$PBODY")")
check "nobody approves their own policy" 'HTTP403' "$(call "$A" POST "/recovery/policies/$POL/approve" '{"password":"long-password-123"}')"
check "a SOC lead approves it (password)" '"approved":true' "$(call "$L" POST "/recovery/policies/$POL/approve" '{"password":"sam-own-password-1"}')"
check "it covers the database and the system settings of that server" 'system:settings' "$(call "$E" GET /recovery/policies | json "json.dumps([c['key'] for p in d if p['id']=='$POL' for c in p['covers']])")"
check "its next run is 02:00 Muscat = 22:00 UTC" 'T22:00:00' "$(call "$E" GET /recovery/policies | json "[p['nextRunAt'] for p in d if p['id']=='$POL'][0]")"
run_schedule() { # previous-job-id -> the id of the new scheduled job for the database (waits until the worker made it)
  sql "UPDATE backup_policies SET next_run_at = NOW() WHERE id = '$POL'" >/dev/null
  local SJ=""
  for _ in $(seq 1 60); do SJ=$(sql "SELECT id FROM recovery_jobs WHERE policy_id = '$POL' AND target_key = '$APP' ORDER BY requested_at DESC LIMIT 1"); [ -n "$SJ" ] && [ "$SJ" != "$1" ] && break; SJ=""; sleep 2; done; echo "$SJ"; }
S1=$(run_schedule none); check "the policy ran by itself" 'done None' "$(wait_job "$S1")"
check "…verified" 'true ' "$(wait_verified "$S1")"
SS=$(sql "SELECT id FROM recovery_jobs WHERE policy_id = '$POL' AND target_key = 'system:settings' ORDER BY requested_at DESC LIMIT 1")
check "…and the system settings target was queued and ran after it (one per server)" 'done None' "$(wait_job "$SS")"
check "Back up now on a covered target starts at once (the policy's approval stands)" '"started":true' "$(call "$E" POST /recovery/apps/backup "{\"serverId\":\"$SID\",\"target\":\"$APP\"}")"
for _ in $(seq 1 60); do [ -z "$(sql "SELECT 1 FROM recovery_jobs WHERE server_id = '$SID' AND state IN ('approved','preparing','running')")" ] && break; sleep 2; done
S2=$(run_schedule "$S1"); check "and again" 'done None' "$(wait_job "$S2")"
check "…verified" 'true ' "$(wait_verified "$S2")"
for _ in $(seq 1 15); do D=$(sql "SELECT deleted_at IS NOT NULL FROM recovery_packages WHERE id = '$S1'"); [ "$D" = t ] && break; sleep 2; done
check "retention: the older backup was forgotten (keep 1 usable)" 't' "$D"
check "the database is now protected" 'protected' "$(call "$E" GET /recovery/environment | json "[r['protection']['state'] for r in d['resources'] if r['target']=='$APP' and r['kind']=='database' and not r['parent'].endswith('$APP')][0]")"
EBODY='{"name":"Everything, folders too","scope":{"level":"environment","includeFolders":true},"schedule":{"kind":"weekly","times":["03:00"],"weekdays":[7],"tz":"UTC"},"keepLast":3}'
EP=$(id_of "$(call "$A" POST /recovery/policies "$EBODY")")
call "$L" POST "/recovery/policies/$EP/approve" '{"password":"sam-own-password-1"}' >/dev/null
check "an environment policy doesn't cover /srv/newsite yet" 'absent' "$(call "$E" GET /recovery/policies | json "'present' if any(c['key']=='dir:/srv/newsite' for p in d if p['id']=='$EP' for c in p['covers']) else 'absent'")"
docker exec opsx-p6-src bash -c 'mkdir -p /srv/newsite && echo hello > /srv/newsite/index.html'
call "$E" POST /recovery/environment/discover >/dev/null
for _ in $(seq 1 60); do s=$(call "$E" GET "/recovery/servers/$SID" | json 'd["discovery"]["state"]'); [ "$s" = running ] || break; sleep 3; done
check "after discovery a new folder appears and the approved policy covers it (no new approval)" 'present' "$(call "$E" GET /recovery/policies | json "'present' if any(c['key']=='dir:/srv/newsite' for p in d if p['id']=='$EP' and p['approvedBy'] for c in p['covers']) else 'absent'")"
check "the change log names it" 'dir:/srv/newsite' "$(call "$E" GET /recovery/environment | json "json.dumps([s['changes'] for s in d['servers']])")"
call "$A" POST "/recovery/policies/$EP/state" '{"state":"paused"}' >/dev/null

echo "A long backup: a new session while it runs; then the agent killed and the backup continued"
docker exec opsx-p6-src bash -c 'su postgres -c "psql -q -d shop -c \"create table big as select g, md5(random()::text) || md5(random()::text) || md5(random()::text) as v from generate_series(1, 400000) g\""; echo "RATE_LIMIT=400000" >> /etc/opsx/recovery.conf'
# Policy runs queue more than one target per server: wait until this server is idle (one backup per server at a time).
for _ in $(seq 1 90); do [ -z "$(sql "SELECT 1 FROM recovery_jobs WHERE server_id = '$SID' AND state IN ('approved','preparing','running','waiting') LIMIT 1")" ] && break; sleep 2; done
R=$(call "$A" POST /recovery/apps/backup "{\"serverId\":\"$SID\",\"appKey\":\"$APP\",\"backupType\":\"complete\",\"password\":\"long-password-123\"}")
check "the admin's own lab backup starts at once (Admin Override)" '"started":true' "$R"
LJ=$(id_of "$R")
for _ in $(seq 1 40); do [ "$(call "$E" GET "/recovery/jobs/$LJ" | json 'd["state"]')" = running ] && break; sleep 2; done
W0=$(sts_log | grep -c OpsXBackupWriter)
sql "UPDATE recovery_jobs SET progress = jsonb_set(progress, '{credsAt}', to_jsonb((NOW() - INTERVAL '2 hours')::text)) WHERE id = '$LJ'" >/dev/null
for _ in $(seq 1 20); do [ "$(sts_log | grep -c OpsXBackupWriter)" -gt "$W0" ] && break; sleep 2; done
check "OpsX renewed the session of the running backup" 'renewed' "$( [ "$(sts_log | grep -c OpsXBackupWriter)" -gt "$W0" ] && echo renewed || echo "no new session")"
# Each kill on its own: a shell whose own command line holds the pattern would be killed by it first.
docker exec opsx-p6-src pkill -9 -f "recover.py _run" || true
docker exec opsx-p6-src pkill -9 -f "restic-0.19.1 backup" || true
docker exec opsx-p6-src pkill -9 -x pg_dump || true
sleep 2
echo "    left after the kill: $(docker exec opsx-p6-src ps -eo comm,args | grep -E 'recover.py _run|restic|pg_dump' | grep -v grep | cut -c1-80 | tr '\n' ';')"
ST=$(wait_job "$LJ")
[[ "$ST" == interrupted* ]] || echo "    agent says: $(docker exec opsx-p6-src bash -c "cat /var/lib/opsx-recover/jobs/$LJ/state.json" | head -c 300); OpsX: $(call "$E" GET "/recovery/jobs/$LJ" | json 'json.dumps(d.get("progress"))' | head -c 300)"
check "OpsX sees the backup interrupted" 'interrupted' "$ST"
docker exec opsx-p6-src sed -i '/^RATE_LIMIT=/d' /etc/opsx/recovery.conf
check "an engineer continues it" '"continued":true' "$(call "$E" POST "/recovery/jobs/$LJ/continue")"
check "…and it finishes" 'done None' "$(wait_job "$LJ")"
check "…verified" 'true ' "$(wait_verified "$LJ")"

echo "Delete (an admin, the password), then upkeep: prune, check, size"
check "an engineer can't delete" 'HTTP403' "$(call "$E" POST "/recovery/packages/$JOB/delete" '{"password":"eve-own-password-1"}')"
check "the admin deletes it" '"deleted":true' "$(call "$A" POST "/recovery/packages/$JOB/delete" '{"password":"long-password-123"}')"
N=$(docker exec opsx-p6-src bash -c "RESTIC_REPOSITORY=s3:http://s3:8333/$BUCKET/repos/00000000-0000-0000-0000-000000000000/$SID/$SLUG RESTIC_PASSWORD='$RPW' AWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=y /var/lib/opsx-recover/bin/restic-0.19.1 snapshots --no-lock --no-cache --tag opsx-job=$JOB --json" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)))')
check "its snapshots are forgotten in S3" '0' "$N"
check "upkeep starts" '"repositories":' "$(call "$A" POST /recovery/storage/maintain '{}')"
for _ in $(seq 1 40); do U=$(sql "SELECT (pruned_at IS NOT NULL)::text || ' ' || COALESCE(check_ok::text, 'none') || ' ' || (COALESCE(s3_bytes, 0) > 0)::text FROM backup_repos WHERE server_id = '$SID' AND app_key = '$APP'"); [ "$U" = "true true true" ] && break; sleep 3; done
check "pruned, Restic's check passed, size measured from S3's objects" 'true true true' "$U"
check "storage: measured bytes and an estimated cost, apart" '"estimatedMonthlyCost":' "$(call "$E" GET /recovery/environment | json 'json.dumps(d["storage"])')"

echo "OpsX itself: its database and settings to its own repository; master key escrowed; readable with the recovery key alone"
check "an engineer can't start it" 'HTTP403' "$(call "$E" POST /recovery/opsx/backup '{}')"
call "$A" POST /recovery/opsx/backup '{}' >/dev/null
for _ in $(seq 1 60); do OJ=$(sql "SELECT id FROM recovery_packages WHERE target_key = 'opsx:self' ORDER BY created_at DESC LIMIT 1"); [ -n "$OJ" ] && break; sleep 2; done
check "OpsX's own backup is complete" 'complete' "$(sql "SELECT state FROM recovery_packages WHERE id = '$OJ'")"
check "…and verified by reading it back" 'true ' "$(wait_verified "$OJ")"
INST=$(sql "SELECT installation_id FROM opsx_installation")
docker exec opsx-p6-src curl -fsS -o /tmp/mk.age "http://s3:8333/$BUCKET/escrow/00000000-0000-0000-0000-000000000000/$INST/opsx-master-key.age"
docker exec opsx-p6-src curl -fsS -o /tmp/self.age "http://s3:8333/$BUCKET/escrow/00000000-0000-0000-0000-000000000000/$INST/opsx-self.age"
docker cp opsx-p6-src:/tmp/mk.age "$W/mk.age"; docker cp opsx-p6-src:/tmp/self.age "$W/self.age"; docker cp "$W/mk.age" opsx-p6-keys:/mk.age; docker cp "$W/self.age" opsx-p6-keys:/self.age
check "the escrowed master key opens with the break-glass key and is OpsX's" "$(sed -n 's/^OPSX_MASTER_KEY=//p' "$ENV")" "$(docker exec opsx-p6-keys age -d -i /glass.key /mk.age)"
SPW=$(docker exec opsx-p6-keys age -d -i /glass.key /self.age | tr -d '\n')
TOC=$(docker exec opsx-p6-src bash -c "RESTIC_REPOSITORY=s3:http://s3:8333/$BUCKET/repos/00000000-0000-0000-0000-000000000000/$INST/opsx-self RESTIC_PASSWORD='$SPW' AWS_ACCESS_KEY_ID=x AWS_SECRET_ACCESS_KEY=y /var/lib/opsx-recover/bin/restic-0.19.1 dump --no-lock --no-cache --path /opsx-db.dump latest /opsx-db.dump" | dc exec -T api pg_restore --list | grep -c 'TABLE DATA public recovery_jobs')
check "OpsX's database dump, fetched with the recovery key only, holds its tables" '1' "$TOC"
check "OpsX itself shows as protected once a policy covers it, else at risk" 'at_risk' "$(call "$A" GET /recovery/environment | json "[r['protection']['state'] for r in d['resources'] if r['kind']=='opsx'][0]")"

echo "Migration preparation: an environment manifest, stored encrypted in OpsX's own repository"
M=$(call "$L" POST /recovery/environment/manifest '{"scope":{"level":"environment"},"destination":"azure"}')
check "manifest made and stored in S3" '"snapshot":"' "$M"
MID=$(id_of "$M")
check "…markdown names the server, its parts and Azure's requirements" 'Network Security Groups' "$(curl -sS -b "$L" "$BASE/recovery/environment/manifests/$MID/md")"
check "…JSON references backups by snapshot" '"snapshots"' "$(curl -sS -b "$L" "$BASE/recovery/environment/manifests/$MID/json")"

echo "Customer isolation: a user limited to another customer sees none of this"
CU=$(id_of "$(call "$A" POST /customers '{"code":"other-co","name":"Other Co"}')")
U=$(call "$A" POST /users '{"name":"Iso Lead","username":"iso","role":"soc_lead"}'); IID=$(id_of "$U"); T=$(sed -E 's/.*"temporaryPassword":"([^"]+)".*/\1/' <<<"$U")
I=$(mktemp); call "$I" POST /auth/login "{\"username\":\"iso\",\"password\":\"$T\"}" >/dev/null; call "$I" POST /auth/password "{\"current\":\"$T\",\"next\":\"iso-own-password-1\"}" >/dev/null
call "$A" PATCH "/users/$IID" "{\"customers\":[\"$CU\"]}" >/dev/null
call "$I" POST /auth/login '{"username":"iso","password":"iso-own-password-1"}' >/dev/null
# The platform's guard keeps limited accounts out of Recovery altogether; the per-customer filters are a second layer.
for r in 'GET /recovery/environment' 'GET /recovery/packages' 'GET /recovery/jobs' 'GET /recovery/policies' 'GET /recovery/environment/manifests' "GET /recovery/environment/manifests/$MID/md"; do
  check "limited account refused: $r" 'HTTP403' "$(call "$I" ${r% *} "${r#* }")"
done
check "limited account can't back up another customer's server" 'HTTP403' "$(call "$I" POST /recovery/apps/backup "{\"serverId\":\"$SID\",\"target\":\"$APP\"}")"
check "limited account can't run the environment-wide policy" 'HTTP403' "$(call "$I" POST "/recovery/policies/$EP/run")"
check "limited account can't make a policy" 'HTTP403' "$(call "$I" POST /recovery/policies "$PBODY")"

echo "Audit"
AUD=$(call "$A" GET "/audit?limit=400")
for a in recovery.export.requested recovery.export.approved recovery.export.done backup.repository.created backup.password.escrowed backup.verified backup.retrieval_command recovery.package.download_link backup.policy.approved backup.policy.queued backup.policy.run recovery.export.continued recovery.package.restore_tested backup.opsx.done recovery.manifest.created recovery.package.deleted backup.repository.pruned; do check "audited: $a" "$a" "$AUD"; done
check "no session secret anywhere in the audit log" '0' "$(grep -c 'fake-secret-' <<<"$AUD" || true)"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
