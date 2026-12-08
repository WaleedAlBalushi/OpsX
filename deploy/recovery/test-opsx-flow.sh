#!/usr/bin/env bash
# Application backups end to end THROUGH OpsX (ADR-0016), on a throwaway OpsX stack and throwaway servers (containers
# with sshd). Back up now without a policy (a SOC lead approves), a backup policy approved once, then Back up now and a
# scheduled run with no further approval; completeness and integrity make it "verified". Then the downloaded package
# is used with no OpsX at all: signature, APPLICATION.md, and the database restored by hand. OpsX restores nothing.
# Removes everything it created. Nothing else is touched.
set -Eeuo pipefail
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
P=opsx-p6-flow
ENV=$(mktemp) A=$(mktemp) E=$(mktemp) W=$(mktemp -d /tmp/opsx-p6.XXXXXX)
BASE=http://127.0.0.1:5193/api
PASS=0 FAIL=0
dc() { docker compose -p $P --env-file "$ENV" -f "$ROOT/deploy/docker-compose.yml" "$@"; }
cleanup() { docker rm -f opsx-p6-src opsx-p6-dst >/dev/null 2>&1 || true; dc down -v >/dev/null 2>&1 || true; rm -rf "$ENV" "$A" "$E" "$W"; }
trap cleanup EXIT
check() { if [[ "$3" == *"$2"* ]]; then PASS=$((PASS + 1)); printf '  ✓ %s\n' "$1"; else FAIL=$((FAIL + 1)); printf '  ✕ %s\n    expected: %s\n    got: %s\n' "$1" "$2" "${3:0:600}"; fi; }
call() { curl -sS -b "$1" -c "$1" -X "$2" -H 'Content-Type: application/json' -H 'X-OpsX-Request: 1' ${4:+-d "$4"} -w ' HTTP%{http_code}' "$BASE$3"; }
id_of() { sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$1"; }
json() { python3 -c "import json,sys; d=json.loads(sys.stdin.read().rsplit(' HTTP',1)[0]); print($1)"; }

cat >"$ENV" <<EOF
OPSX_BIND=127.0.0.1
OPSX_WEB_PORT=5193
OPSX_DB_PORT=5453
POSTGRES_PASSWORD=$(openssl rand -hex 16)
OPSX_MASTER_KEY=$(openssl rand -base64 32)
OPSX_SETUP_TOKEN=$(openssl rand -hex 16)
EOF
echo "Starting a throwaway OpsX…"
dc up -d --build >/dev/null 2>&1
for _ in $(seq 1 90); do curl -fsS "$BASE/health" >/dev/null 2>&1 && break; sleep 2; done
NET=${P}_default

echo "People: an admin, a SOC lead, an engineer"
call "$A" POST /auth/setup '{"name":"Ada Admin","username":"ada","password":"long-password-123"}' >/dev/null
call "$A" POST /auth/login '{"username":"ada","password":"long-password-123"}' >/dev/null
U=$(call "$A" POST /users '{"name":"Eve Engineer","username":"eve","role":"engineer"}'); T=$(sed -E 's/.*"temporaryPassword":"([^"]+)".*/\1/' <<<"$U")
call "$E" POST /auth/login "{\"username\":\"eve\",\"password\":\"$T\"}" >/dev/null; call "$E" POST /auth/password "{\"current\":\"$T\",\"next\":\"eve-own-password-1\"}" >/dev/null
L=$(mktemp); U=$(call "$A" POST /users '{"name":"Sam Lead","username":"sam","role":"soc_lead"}'); T=$(sed -E 's/.*"temporaryPassword":"([^"]+)".*/\1/' <<<"$U")
call "$L" POST /auth/login "{\"username\":\"sam\",\"password\":\"$T\"}" >/dev/null; call "$L" POST /auth/password "{\"current\":\"$T\",\"next\":\"sam-own-password-1\"}" >/dev/null

echo "Recovery set-up in OpsX: a store and two recovery keys (public halves only)"
docker run -d --name opsx-p6-keys ubuntu:24.04 sleep infinity >/dev/null
docker exec opsx-p6-keys bash -c 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq age >/dev/null; age-keygen -o /k1 2>/dev/null; age-keygen -o /k2 2>/dev/null'
docker cp opsx-p6-keys:/k1 "$W/primary.key"; docker cp opsx-p6-keys:/k2 "$W/glass.key"; docker rm -f opsx-p6-keys >/dev/null
PUB1=$(sed -n 's/^# public key: //p' "$W/primary.key"); PUB2=$(sed -n 's/^# public key: //p' "$W/glass.key")
check "a private key is refused" 'PRIVATE key' "$(call "$A" POST /recovery/keys "{\"name\":\"oops\",\"publicKey\":\"$(grep AGE-SECRET "$W/primary.key")\"}")"
check "primary key registered" '"id"' "$(call "$A" POST /recovery/keys "{\"name\":\"Primary (vault)\",\"publicKey\":\"$PUB1\",\"role\":\"primary\"}")"
check "break-glass key registered" '"id"' "$(call "$A" POST /recovery/keys "{\"name\":\"Break-glass (safe)\",\"publicKey\":\"$PUB2\",\"role\":\"break_glass\"}")"
check "engineer can't add a store" 'HTTP403' "$(call "$E" POST /recovery/stores '{"name":"x","kind":"opsx","agentUrl":"http://api:3100"}')"
STORE=$(id_of "$(call "$A" POST /recovery/stores '{"name":"OpsX volume","kind":"opsx","agentUrl":"http://api:3100"}')")
SETUP=$(call "$A" GET /recovery/setup)
echo "$SETUP" | json 'd["signingKey"]["pem"]' > "$W/signing.pem"
SPKI=$(openssl pkey -pubin -in "$W/signing.pem" -outform DER | base64 -w0)

echo "Two throwaway servers with sshd, the agent installed with OpsX's command"
ssh-keygen -q -t ed25519 -N '' -f "$W/opsx_recover" -C opsx-recover
CMD=$(call "$A" POST /recovery/install-command "{\"sshKey\":\"$(cat "$W/opsx_recover.pub")\"}" | json 'd["command"]')
check "install command carries the signing key and the store" "--store' 'http://api:3100'" "$CMD"
for h in src dst; do
  docker rm -f opsx-p6-$h >/dev/null 2>&1 || true
  docker run -d --name opsx-p6-$h --hostname opsx-p6-$h --network "$NET" ubuntu:24.04 sleep infinity >/dev/null
  docker exec opsx-p6-$h bash -c 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq openssh-server sudo python3 age zstd openssl postgresql acl curl >/dev/null && mkdir -p /run/sshd && /usr/sbin/sshd && echo "  $(hostname): ready"'
  printf '%s\n' "$CMD" | docker exec -i opsx-p6-$h bash -c 'cat > /root/install.cmd && bash /root/install.cmd' | tail -2
done
docker exec opsx-p6-src bash -c 'set -e; pg_ctlcluster 16 main start; mkdir -p /srv/app; for i in $(seq 1 50); do head -c 20000 /dev/urandom > /srv/app/f$i; done
  su postgres -c "createdb shop; psql -q -d shop -c \"create table orders(id int); insert into orders select generate_series(1,1234)\""'
docker exec opsx-p6-dst pg_ctlcluster 16 main start

echo "Registering them in OpsX, trusting their host keys, binding the agent's SSH route"
CR=$(call "$A" POST /connections "{\"name\":\"recovery ssh\",\"kind\":\"ssh\",\"port\":22,\"username\":\"opsx-recover\",\"secret\":$(python3 -c 'import json,sys; print(json.dumps(open(sys.argv[1]).read()))' "$W/opsx_recover")}")
echo "    connection: ${CR:0:200}"
CONN=$(id_of "$CR")
echo "    doctor: $(call "$A" POST "/connections/$CONN/test" | head -c 300)"
declare -A SID
for h in src dst; do
  SID[$h]=$(id_of "$(call "$A" POST /servers "{\"name\":\"opsx-p6-$h\",\"address\":\"opsx-p6-$h\",\"os\":\"linux\",\"environment\":\"lab\"}")")
  echo "    binding: $(call "$A" POST /execution-bindings "{\"connectionId\":\"$CONN\",\"serverId\":\"${SID[$h]}\"}" | head -c 200)"
  echo "    check: $(call "$A" POST "/servers/${SID[$h]}/check" "{\"connectionId\":\"$CONN\"}" | head -c 300)"
  FP=$(docker exec opsx-p6-$h ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}')
  echo "    trust $FP: $(call "$A" POST "/servers/${SID[$h]}/trust-host-key" "{\"connectionId\":\"$CONN\",\"fingerprint\":\"$FP\"}" | head -c 300)"
  call "$A" PUT "/recovery/servers/${SID[$h]}/agent" "{\"connectionId\":\"$CONN\",\"viewRoles\":[\"engineer\",\"soc_lead\",\"admin\"]}" >/dev/null
  check "agent on $h answers as root, exports enabled" '"exports":true' "$(call "$A" POST "/recovery/servers/${SID[$h]}/check")"
done
call "$E" POST "/recovery/servers/${SID[src]}/discover" >/dev/null
for _ in $(seq 1 60); do s=$(call "$E" GET "/recovery/servers/${SID[src]}" | json 'd["discovery"]["state"]'); [ "$s" = running ] || break; sleep 3; done
check "discovery done" 'done' "$s"

echo "Applications: one card each"
APPS=$(call "$E" GET /recovery/apps)
APP=$(echo "$APPS" | json '[a["key"] for s in d for a in s["apps"] if a["adapter"]=="postgresql"][0]')
check "PostgreSQL found as an application" 'postgresql:' "$APP"
check "restoring through OpsX is gone" 'HTTP404' "$(call "$E" POST /recovery/restores "{\"packageId\":\"x\"}")"
wait_job() { for _ in $(seq 1 90); do st=$(call "$E" GET "/recovery/jobs/$1" | json 'd["state"]'); case "$st" in done|failed|cancelled|rejected) break ;; esac; sleep 3; done; echo "$st $(call "$E" GET "/recovery/jobs/$1" | json 'd.get("error")')"; }

echo "Back up now, no policy yet: waits for an approval"
R=$(call "$E" POST /recovery/apps/backup "{\"serverId\":\"${SID[src]}\",\"appKey\":\"$APP\"}")
check "without a policy it waits" '"started":false' "$R"
JOB=$(id_of "$R")
check "an engineer can't approve" 'HTTP403' "$(call "$E" POST "/recovery/jobs/$JOB/approve" '{}')"
check "the SOC lead approves" '"approved":true' "$(call "$L" POST "/recovery/jobs/$JOB/approve" '{"note":"test"}')"
check "backup finished" 'done None' "$(wait_job "$JOB")"
PK=$(call "$E" GET /recovery/packages)
check "verified: complete on the server, every file intact" '"status":"verified"' "$PK"
check "one application per package (name)" "-postgresql-" "$(echo "$PK" | json 'd[0]["name"]')"
check "the card shows it" '"status":"verified"' "$(call "$E" GET /recovery/apps)"

echo "A backup policy for the application: approved once, then routine runs need no approval"
check "only an admin creates a policy" 'HTTP403' "$(call "$E" POST /recovery/schedules "{\"serverId\":\"${SID[src]}\",\"appKey\":\"$APP\",\"storeId\":\"$STORE\",\"intervalHours\":24,\"keepLast\":2}")"
POL=$(id_of "$(call "$A" POST /recovery/schedules "{\"serverId\":\"${SID[src]}\",\"appKey\":\"$APP\",\"storeId\":\"$STORE\",\"intervalHours\":24,\"keepLast\":2}")")
check "one policy per application" 'HTTP409' "$(call "$A" POST /recovery/schedules "{\"serverId\":\"${SID[src]}\",\"appKey\":\"$APP\",\"storeId\":\"$STORE\"}")"
check "its creator can't approve it" 'HTTP403' "$(call "$A" POST "/recovery/schedules/$POL/approve" '{"password":"long-password-123"}')"
check "the SOC lead approves it" '"approved":true' "$(call "$L" POST "/recovery/schedules/$POL/approve" '{"password":"sam-own-password-1"}')"
R=$(call "$E" POST /recovery/apps/backup "{\"serverId\":\"${SID[src]}\",\"appKey\":\"$APP\"}")
check "Back up now starts at once under the policy" '"started":true' "$R"
check "…and finishes" 'done None' "$(wait_job "$(id_of "$R")")"
check "…decided by the standing approval" 'standing approval of the backup policy' "$(call "$E" GET "/recovery/jobs/$(id_of "$R")")"
dc exec -T db psql -q -U opsx -d opsx -c "UPDATE recovery_schedules SET next_run_at = NOW() WHERE id = '$POL'" >/dev/null
for _ in $(seq 1 30); do SJ=$(call "$E" GET /recovery/jobs | json 'next((j["id"] for j in d if j.get("schedule_id")), "")'); [ -n "$SJ" ] && break; sleep 2; done
check "the schedule ran by itself" 'done None' "$(wait_job "$SJ")"

echo "Download and use it with no OpsX"
PKG=$(call "$E" GET /recovery/packages | json 'd[0]["id"]')
check "an engineer can't download" 'HTTP403' "$(call "$E" POST "/recovery/packages/$PKG/download" '{"password":"eve-own-password-1"}')"
check "download needs the password" 'HTTP401' "$(call "$L" POST "/recovery/packages/$PKG/download" '{"password":"wrong"}')"
DL=$(call "$L" POST "/recovery/packages/$PKG/download" '{"password":"sam-own-password-1"}' | json 'd["url"]')
curl -sS -o "$W/pkg.tar" "http://127.0.0.1:5193$DL"
check "the link works once" 'HTTP404' "$(curl -sS -o /dev/null -w ' HTTP%{http_code}' "http://127.0.0.1:5193$DL")"
mkdir -p "$W/dl" && tar -xf "$W/pkg.tar" -C "$W/dl"
NAME=$(ls "$W/dl")
grep -q "orders" -r "$W/dl/$NAME/parts" && check "parts are ciphertext" no yes || check "parts are ciphertext" ok ok
docker rm -f opsx-p6-dst >/dev/null
docker run -d --name opsx-p6-dst --hostname dr-host ubuntu:24.04 sleep infinity >/dev/null
docker exec opsx-p6-dst bash -c 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq python3 age zstd openssl postgresql >/dev/null; pg_ctlcluster 16 main start'
docker cp "$W/dl/$NAME" opsx-p6-dst:/root/pkg
docker cp "$W/glass.key" opsx-p6-dst:/root/glass.key
docker cp "$W/signing.pem" opsx-p6-dst:/root/signing.pem
check "signature and every file check out, no OpsX" 'Signature: valid' "$(docker exec opsx-p6-dst python3 /root/pkg/restore/opsx-restore verify /root/pkg --pubkey /root/signing.pem)"
DOC=$(docker exec opsx-p6-dst age -d -i /root/glass.key /root/pkg/APPLICATION.md.age)
check "APPLICATION.md opens with the break-glass key" 'Compatibility' "$DOC"
check "…and lists the completeness checks" 'database shop dumped' "$DOC"
docker exec opsx-p6-dst bash -c 'cd /root/pkg; for p in "parts/postgresql/db-shop".*.age; do age -d -i /root/glass.key "$p"; done > /tmp/shop.dump; chmod 644 /tmp/shop.dump; su postgres -c "createdb shop && pg_restore -d shop /tmp/shop.dump"' || true
check "the database dump restores by hand (age + pg_restore)" '1234' "$(docker exec opsx-p6-dst su postgres -c 'psql -At -d shop -c "select count(*) from orders"')"

echo "Audit"
AUD=$(call "$A" GET "/audit?limit=300")
for a in recovery.export.requested recovery.export.approved recovery.export.done recovery.schedule.approved recovery.schedule.run recovery.package.download_link; do check "audited: $a" "$a" "$AUD"; done

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
