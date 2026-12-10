#!/usr/bin/env bash
# The recovery agent's backups to S3 with Restic (ADR-0016 amendment 4), end to end in throwaway containers: SeaweedFS's
# S3 gateway stands in for S3 (it accepts any signed request, so the session is a stand-in too; AWS's own roles, tags and
# isolation are proven by OpsX's storage test against the real bucket), Ubuntu 24.04 is the source. Secrets are sealed
# with OpsX's own code (server/dist, so build the server first). Nothing outside the containers and network it creates
# (opsx-s3t-*) and one temporary folder is touched.
#   deploy/recovery/test-s3.sh [agent-folder]
# The agent downloads the pinned Restic from GitHub itself (SHA-256 checked), so this needs internet once.
set -euo pipefail
A=$(cd "${1:-$(dirname "$0")}" && pwd)
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
SEAL_JS="$ROOT/server/dist/recovery/s3.js"
[ -f "$SEAL_JS" ] || { echo "build the server first (cd server && npm run build)"; exit 1; }
W=$(mktemp -d /tmp/opsx-s3t.XXXXXX)
NET=opsx-s3t-net
PASS=0 FAIL=0
ok() { echo "  PASS $*"; PASS=$((PASS + 1)); }
bad() { echo "  FAIL $*"; FAIL=$((FAIL + 1)); }
cleanup() { docker rm -f opsx-s3t-s3 opsx-s3t-src >/dev/null 2>&1 || true; docker network rm $NET >/dev/null 2>&1 || true; }
trap 'rc=$?; cleanup; rm -rf "$W"; exit $rc' EXIT
sh_in() { docker exec -i opsx-s3t-src bash -c "$1"; }
BUCKET=opsx-test-backups
CUST=$(cat /proc/sys/kernel/random/uuid); SRV=$(cat /proc/sys/kernel/random/uuid)
REPO="s3:http://opsx-s3t-s3:8333/$BUCKET/repos/$CUST/$SRV/files-opt-app-12345678"
V=0.19.1; SHA=f415415624dcc452f2a02b8c33641791a8c6d6d3b65bbb3543fcf9a25151585c
state_of() { python3 -c 'import json,sys; print(json.load(sys.stdin)["state"])'; }

echo "== containers: an S3 gateway and a source server"
cleanup; docker network create $NET >/dev/null
docker run -d --name opsx-s3t-s3 --network $NET chrislusf/seaweedfs server -s3 -dir=/data >/dev/null
# --init: like systemd on a real server, PID 1 reaps killed processes (a zombie Restic would look like a live lock holder).
docker run -d --init --name opsx-s3t-src --hostname opsx-s3t-src --network $NET ubuntu:24.04 sleep infinity >/dev/null
sh_in 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq python3 openssl postgresql ca-certificates sudo procps >/dev/null && echo tools-ok'

echo "== source data, the agent (backups on, store s3:$BUCKET, S3_ENDPOINT for the gateway)"
sh_in 'set -e; mkdir -p /opt/app/data /opt/app/conf
for i in $(seq 1 300); do head -c 20000 /dev/urandom > /opt/app/data/f$i.bin; done; echo "port=8080" > /opt/app/conf/app.conf
pg_ctlcluster 16 main start; su postgres -c "createdb shop; psql -q -d shop -c \"create table orders(id int primary key, v text); insert into orders select g, md5(g::text) from generate_series(1,3000) g\""'
openssl genpkey -algorithm ed25519 -out "$W/sign.pem" 2>/dev/null
SPKI=$(openssl pkey -in "$W/sign.pem" -pubout -outform DER | base64 -w0)
docker cp "$A" opsx-s3t-src:/root/agent
sh_in "cd /root/agent && bash ./install.sh --signing-key $SPKI --store s3:$BUCKET --store folder:/old --no-tools" | grep -E 'skipped|backups:' || true
sh_in 'echo "S3_ENDPOINT=http://opsx-s3t-s3:8333" >> /etc/opsx/recovery.conf'
sh_in 'grep -q "^STORES=s3:opsx-test-backups$" /etc/opsx/recovery.conf' && ok "installer keeps only the S3 bucket as a store" || bad "STORES: $(sh_in 'grep STORES /etc/opsx/recovery.conf')"

call() {
  local arg; arg=$(printf '%s' "$2" | base64 -w0 | tr '+/' '-_' | tr -d '=')
  docker exec opsx-s3t-src /usr/local/bin/opsx-recover "$1" "$arg" | sed -n 's/^OPSXRC1 //p' | base64 -d | python3 -c 'import sys,zlib; print(zlib.decompress(sys.stdin.buffer.read()).decode())'
}
INFO=$(call info '{}')
KEY=$(echo "$INFO" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("sealKey") or "")')
[ -n "$KEY" ] && ok "the agent made its own key and reports only the public half" || bad "no sealKey: $INFO"
sh_in 'stat -c %a /var/lib/opsx-recover/agent-key.pem' | grep -qx 600 && ok "its private key is root-only (600)" || bad "agent key mode"
echo "$INFO" | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d["version"]=="0.7.0" and "seal" not in d["verbs"] and "renew" in d["verbs"] and "restore_start" not in d["verbs"] else 1)' && ok "agent 0.7.0: renew in, seal and restore out" || bad "verbs: $INFO"

echo "== a stand-in session (OpsX gives the agent a one-hour AWS session)"
EXP=$(date -u -d '+1 hour' +%Y-%m-%dT%H:%M:%SZ)
echo "{\"accessKeyId\":\"opsxtest\",\"secretAccessKey\":\"opsxtestsecret-$RANDOM\",\"sessionToken\":\"stand-in-session-token\",\"region\":\"us-east-1\",\"expiration\":\"$EXP\"}" > "$W/sts.json"
for i in $(seq 1 60); do sh_in 'python3 -c "import urllib.request;urllib.request.urlopen(\"http://opsx-s3t-s3:8333/\", timeout=2)"' >/dev/null 2>&1 && break; sleep 2; done
PW=$(head -c 24 /dev/urandom | base64 | tr -d '/+=')
SECRET=$(python3 -c "import json;print(json.load(open('$W/sts.json'))['secretAccessKey'])")
seal() { # spki json -> JSON array of sealed chunks (OpsX's own sealFor)
  node -e 'const { sealFor } = require(process.argv[1]); process.stdout.write(JSON.stringify(sealFor(process.argv[2], JSON.parse(process.argv[3]))))' "$SEAL_JS" "$1" "$2"
}
plan() { # job backupType repo recipients-json [spki] -> plan file
  local sealed; sealed=$(seal "${5:-$KEY}" "{\"password\":\"$PW\",\"aws\":$(cat "$W/sts.json")}")
  python3 - "$W" "$1" "$2" "$3" "$4" "$V" "$SHA" "$sealed" <<'PY'
import json, sys, time
w, job, typ, repo, rec, v, sha, sealed = sys.argv[1:9]
p = {"format": "opsx-plan/1", "kind": "export", "job": job, "host": "opsx-s3t-src", "serverName": "opsx-s3t-src", "encryption": "restic",
     "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "expiresAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 3600)),
     "package": "opsx-recovery-opsx-s3t-src-files-" + job[:8], "recipients": json.loads(rec),
     "store": {"kind": "s3", "repo": repo, "sealed": json.loads(sealed)}, "restic": {"version": v, "url": "https://github.com/restic/restic/releases/download/v%s/restic_%s_linux_amd64.bz2" % (v, v), "sha256": sha},
     "appSlug": "files-opt-app-12345678", "backupType": typ, "signingKeyId": "test", "exclude": [], "secrets": [],
     "components": [{"name": "files-opt-app", "adapter": "files", "support": "generic", "paths": ["/opt/app"]},
                    {"name": "postgresql", "adapter": "postgresql", "support": "supported", "owner": "postgres", "version": "16", "databases": ["shop"]}]}
open(w + "/plan-" + job + ".json", "w").write(json.dumps(p, separators=(",", ":")))
PY
  echo "$W/plan-$1.json"
}
send() { # plan-file job -> last prepare answer
  openssl pkeyutl -sign -inkey "$W/sign.pem" -rawin -in "$1" | base64 -w0 > "$1.sig"
  local c; c=$(python3 -c "
import base64,json
d=open('$1','rb').read(); n=2500; parts=[d[i:i+n] for i in range(0,len(d),n)]
for i,p in enumerate(parts):
  a={'job':'$2','seq':i,'of':len(parts),'data':base64.b64encode(p).decode()}
  if i==len(parts)-1: a['sig']=open('$1.sig').read().strip()
  print(json.dumps(a))")
  local ans; while IFS= read -r line; do ans=$(call prepare "$line" || true); done <<<"$c"; echo "$ans"
}
renew() { # job session-json [signing-key] -> answer
  local sealed sig; sealed=$(seal "$KEY" "{\"aws\":$2}")
  python3 -c "import json,sys; print(sys.argv[1] + '\n' + '\n'.join(json.loads(sys.argv[2])), end='')" "$1" "$sealed" > "$W/renew.txt"
  sig=$(openssl pkeyutl -sign -inkey "${3:-$W/sign.pem}" -rawin -in "$W/renew.txt" | base64 -w0)
  call renew "{\"job\":\"$1\",\"sealed\":$sealed,\"sig\":\"$sig\"}" || true
}
wait_job() { # job -> final status JSON
  local st s
  for i in $(seq 1 200); do st=$(call status "{\"job\":\"$1\"}"); s=$(echo "$st" | state_of); [ "$s" = running ] || [ "$s" = prepared ] || break; sleep 2; done
  echo "$st"
}
run_job() { call start "{\"job\":\"$1\"}" >/dev/null; wait_job "$1"; }
R() { sh_in "export RESTIC_REPOSITORY='$REPO' RESTIC_PASSWORD='$PW' AWS_ACCESS_KEY_ID=opsxtest AWS_SECRET_ACCESS_KEY='$SECRET' AWS_SESSION_TOKEN=stand-in-session-token; $1"; }

echo "== refusals"
J=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J" complete "${REPO/$BUCKET/other-bucket}" '[]')" "$J")
echo "$ans" | grep -q "isn't an allowed store" && ok "a bucket recovery.conf doesn't name: refused" || bad "other bucket: $ans"
J=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J" complete "s3:http://evil.example:8333/$BUCKET/repos/$CUST/$SRV/x" '[]')" "$J")
echo "$ans" | grep -q "isn't one OpsX makes" && ok "another S3 endpoint: refused" || bad "other endpoint: $ans"
J=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J" complete "$REPO" '["age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq"]')" "$J")
echo "$ans" | grep -q "holds no age recipients" && ok "a plan with age recipients: refused" || bad "recipients: $ans"
OTHER=$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 2>/dev/null | openssl pkey -pubout -outform DER | base64 -w0)
J=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J" complete "$REPO" '[]' "$OTHER")" "$J")
echo "$ans" | grep -q "aren't for this server's key" && ok "secrets sealed for another server: refused" || bad "foreign seal: $ans"

echo "== first backup: Restic fetched (pinned, SHA-256), the repository (OpsX's step), then straight to S3"
J1=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J1" complete "$REPO" '[]')" "$J1")
echo "$ans" | python3 -c 'import json,sys; sys.exit(0 if any(c["name"] == "restic" and c["ok"] for c in json.load(sys.stdin)["checks"]) else 1)' && ok "Restic $V downloaded and checked on the server" || bad "restic preflight: $ans"
docker exec opsx-s3t-src cat /var/lib/opsx-recover/jobs/$J1/plan.json > "$W/plan-on-server.json"
if grep -qF -e "$SECRET" -e "$PW" "$W/plan-on-server.json"; then bad "plaintext secret in plan.json: $(grep -oF -e "$SECRET" -e "$PW" "$W/plan-on-server.json" | head -2 | tr '\n' ' ')"; else ok "the plan on the server holds no session or password in plain text"; fi
sh_in "stat -c %a /var/lib/opsx-recover/jobs/$J1/secret.json" | grep -qx 600 && ok "the decrypted secret is root-only, for this job" || bad "secret file mode"
R "/var/lib/opsx-recover/bin/restic-$V init" >/dev/null 2>&1 && ok "repository made (OpsX's step)" || bad "init"
st=$(run_job "$J1")
[ "$(echo "$st" | state_of)" = done ] && ok "backup finished (Restic took its session from the agent's local credential endpoint)" || { bad "state: $(echo "$st" | head -c 600)"; docker exec opsx-s3t-src tail -20 /var/lib/opsx-recover/jobs/$J1/job.log; }
echo "$st" | python3 -c '
import json,sys,zlib,base64
st=json.load(sys.stdin); ix=json.loads(json.loads(zlib.decompress(base64.b64decode(st["indexZ"])))["raw"])
json.dump(ix, open(sys.argv[1], "w"))' "$W/index1.json"
python3 - "$W/index1.json" <<'PY' && ok "index: complete; the folder as a native snapshot (300+ files), dumps and documents with their SHA-256" || bad "index"
import json, sys
i = json.load(open(sys.argv[1]))
print("  ", i["state"], i["encryption"], [(f["name"], f["bytes"], f.get("files"), f.get("snapshot", "")[:8]) for f in i["files"]])
assert i["format"] == "opsx-backup/1" and i["state"] == "complete" and i["encryption"] == "restic" and i["repository"].startswith("s3:")
names = {f["name"] for f in i["files"]}
assert {"files-opt-app.files", "postgresql.db-shop.dump", "postgresql.globals.sql", "manifest.json", "APPLICATION.md", "SERVER.md", "server.json"} <= names, names
folder = next(f for f in i["files"] if f["name"] == "files-opt-app.files")
assert folder["sha256"] is None and folder["kind"] == "files" and folder["files"] >= 301 and folder["paths"] == ["/opt/app"], folder
assert all(f.get("snapshot") and len(f["sha256"]) == 64 for f in i["files"] if f["name"] != "files-opt-app.files")
assert all(c["complete"] and c["checks"] == c["checksPassed"] > 0 for c in i["components"])
PY
docker exec opsx-s3t-src cat /var/lib/opsx-recover/jobs/$J1/job.log > "$W/job1.log" 2>/dev/null || true
if grep -qF -e "$SECRET" -e "$PW" "$W/job1.log"; then bad "secret in job.log: $(grep -F -e "$SECRET" -e "$PW" "$W/job1.log" | head -2 | cut -c1-200)"; else ok "nothing secret in the job's log ($(wc -c < "$W/job1.log") bytes)"; fi

echo "== retrieval without the agent: restic dump and SHA-256 for dumps, restic restore --verify for the folder, pg_restore"
python3 -c "import json;[print(f['snapshot'], f['name'], f['sha256']) for f in json.load(open('$W/index1.json'))['files'] if f['sha256']]" > "$W/files1"
while read -r snap name sha; do
  got=$(R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $snap /$name | sha256sum | cut -c1-64" </dev/null)
  [ "$got" = "$sha" ] && ok "read back $name: SHA-256 matches" || bad "$name: $got vs $sha"
done < "$W/files1"
snap=$(python3 -c "import json;print(next(f['snapshot'] for f in json.load(open('$W/index1.json'))['files'] if f['name']=='files-opt-app.files'))")
n=$(R "mkdir -p /tmp/r && cd /tmp/r && /var/lib/opsx-recover/bin/restic-$V restore --no-lock --no-cache $snap --target . --verify >/dev/null && ls opt/app/data | wc -l")
[ "$n" = 300 ] && ok "restored with restic restore --verify: all 300 files, at their own paths" || bad "restore count: $n"
sh_in 'stat -c "%a %U" /opt/app/conf/app.conf' > "$W/perm-src"; sh_in 'stat -c "%a %U" /tmp/r/opt/app/conf/app.conf' > "$W/perm-dst"
cmp -s "$W/perm-src" "$W/perm-dst" && ok "owner and permissions kept" || bad "permissions differ: $(cat "$W/perm-src") vs $(cat "$W/perm-dst")"
diff <(sh_in 'cd / && sha256sum opt/app/data/* | sort') <(sh_in 'cd /tmp/r && sha256sum opt/app/data/* | sort') >/dev/null && ok "files identical" || bad "files differ"
snap=$(awk '$2=="postgresql.db-shop.dump"{print $1}' "$W/files1")
R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $snap /postgresql.db-shop.dump > /tmp/shop.dump && pg_restore --list /tmp/shop.dump | grep -q 'TABLE DATA public orders'" && ok "database dump readable by pg_restore" || bad "dump"
R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $(awk '$2=="APPLICATION.md"{print $1}' "$W/files1") /APPLICATION.md" > "$W/APPLICATION.md"
for want in "Stored in S3 by Restic" "restic snapshots --tag opsx-job=$J1" "restic restore" "files stored" "database shop dumped" "Compatibility" "SERVER.md"; do
  grep -qF "$want" "$W/APPLICATION.md" && ok "APPLICATION.md has: $want" || bad "APPLICATION.md lacks: $want"
done
R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $(awk '$2=="SERVER.md"{print $1}' "$W/files1") /SERVER.md" > "$W/SERVER.md"
for want in "# Server opsx-s3t-src" "## Installed by hand" "## Listening" "## Users" "## Not portable"; do
  grep -qF "$want" "$W/SERVER.md" && ok "SERVER.md has: $want" || bad "SERVER.md lacks: $want"
done
R "/var/lib/opsx-recover/bin/restic-$V snapshots --no-lock --no-cache --tag opsx-job=$J1 --json" | python3 -c 'import json,sys; s=json.load(sys.stdin); sys.exit(0 if len(s) >= 8 and all("opsx-type=complete" in x["tags"] for x in s) else 1)' && ok "snapshots tagged with the job, application and type" || bad "tags"
call cleanup "{\"job\":\"$J1\"}" >/dev/null; sh_in "test ! -e /var/lib/opsx-recover/jobs/$J1" && ok "cleanup removes the job, its secret included" || bad "cleanup"

echo "== second backup: only what changed is stored"
sh_in 'echo changed > /opt/app/conf/app.conf; cat /opt/app/data/* > /dev/null'   # one change, and every file read (access times move)
J2=$(cat /proc/sys/kernel/random/uuid)
send "$(plan "$J2" complete "$REPO" '[]')" "$J2" >/dev/null
st=$(run_job "$J2")
python3 - "$W/index1.json" <<PY && ok "second backup added far less than the first (deduplicated)" || bad "dedup"
import json, sys, zlib, base64
st = json.loads('''$st''')
ix = json.loads(json.loads(zlib.decompress(base64.b64decode(st["indexZ"])))["raw"])
one = sum(f.get("dataAdded", 0) for f in json.load(open(sys.argv[1]))["files"])
two = sum(f.get("dataAdded", 0) for f in ix["files"])
print("   first %d bytes new, second %d" % (one, two))
assert st["state"] == "done" and two < one * 0.1
PY
python3 - <<PY && ok "the second backup didn't read the unchanged files again (Restic's own file cache)" || bad "unchanged files were read again"
import json, zlib, base64
st = json.loads('''$st''')
ix = json.loads(json.loads(zlib.decompress(base64.b64decode(st["indexZ"])))["raw"])
c = next(x for x in ix["components"] if x["name"] == "files-opt-app")
chk = next(k for k in c["completeness"]["checks"] if k["name"] == "files stored")
print("   " + chk["detail"])
assert "1 changed" in chk["detail"] and "300 unchanged" in chk["detail"], chk
PY

echo "== a long backup: a new session while it runs (renew), signed by OpsX"
sh_in 'head -c 40000000 /dev/urandom > /opt/app/big.bin; echo "RATE_LIMIT=4000000" >> /etc/opsx/recovery.conf'
J3=$(cat /proc/sys/kernel/random/uuid)
send "$(plan "$J3" complete "$REPO" '[]')" "$J3" >/dev/null
call start "{\"job\":\"$J3\"}" >/dev/null; sleep 3
NEW="{\"accessKeyId\":\"renewed-key\",\"secretAccessKey\":\"$SECRET\",\"sessionToken\":\"renewed-token\",\"region\":\"us-east-1\",\"expiration\":\"$EXP\"}"
openssl genpkey -algorithm ed25519 -out "$W/evil.pem" 2>/dev/null
renew "$J3" "$NEW" "$W/evil.pem" | grep -q "isn't signed by OpsX" && ok "a session not signed by OpsX: refused" || bad "unsigned renew accepted"
renew "$J3" "$NEW" | grep -q '"renewed": *true' && ok "renew accepted while the backup runs" || bad "renew"
sh_in "grep -q renewed-key /var/lib/opsx-recover/jobs/$J3/secret.json" && ok "the new session is what Restic gets next" || bad "secret not updated"
st=$(wait_job "$J3")
[ "$(echo "$st" | state_of)" = done ] && ok "the long backup finished" || bad "long backup: $(echo "$st" | head -c 400)"

echo "== interrupted (the agent killed mid-backup): resumed, nothing sent twice that was done"
sh_in 'head -c 40000000 /dev/urandom > /opt/app/big.bin'
J4=$(cat /proc/sys/kernel/random/uuid)
send "$(plan "$J4" complete "$REPO" '[]')" "$J4" >/dev/null
call start "{\"job\":\"$J4\"}" >/dev/null; sleep 4
sh_in 'pkill -9 -f "recover.py _run"; pkill -9 -f "restic-0.19.1 backup"' || true
sleep 33
st=$(call status "{\"job\":\"$J4\"}")
[ "$(echo "$st" | state_of)" = interrupted ] && ok "status says interrupted, not running" || bad "after kill: $(echo "$st" | head -c 300)"
renew "$J4" "$(cat "$W/sts.json")" | grep -q '"renewed": *true' && ok "a fresh session for the resume" || bad "renew for resume"
st=$(run_job "$J4")
[ "$(echo "$st" | state_of)" = done ] && ok "resumed and finished" || bad "resume: $(echo "$st" | head -c 400)"
sh_in 'sed -i "/^RATE_LIMIT=/d" /etc/opsx/recovery.conf; rm -f /opt/app/big.bin'
R "/var/lib/opsx-recover/bin/restic-$V unlock --no-cache >/dev/null 2>&1; /var/lib/opsx-recover/bin/restic-$V check --no-cache" > "$W/check-kill.txt" 2>&1 && ok "repository intact after the kill (restic check)" || bad "restic check after kill: $(tail -6 "$W/check-kill.txt" | tr '\n' ' ' | cut -c1-500) PROCESSES: $(sh_in 'ps -eo pid,ppid,etimes,args | grep -E "restic|recover|tar|pg_dump" | grep -v grep' | cut -c1-220 | tr '\n' ';')"

echo "== application-aware (ADR-0026): discovery facts, OpsX's planner, Splunk indexes, hot buckets, Splunk's PostgreSQL, MariaDB"
sh_in 'set -e; export DEBIAN_FRONTEND=noninteractive; apt-get install -y -qq mariadb-server >/dev/null
useradd -r -m -d /home/splunk splunk 2>/dev/null || true
H=/opt/splunk; mkdir -p $H/etc/apps $H/etc/system/local $H/bin $H/lib $H/var/lib/splunk/defaultdb/db/db_1_0_1 $H/var/lib/splunk/defaultdb/db/hot_v1_2 /data/cold/main/db_0_0_0
printf "VERSION=10.0.1\nBUILD=test\nPRODUCT=splunk\nPLATFORM=Linux-x86_64\n" > $H/etc/splunk.version
head -c 50000 /dev/urandom > $H/var/lib/splunk/defaultdb/db/db_1_0_1/rawdata; head -c 30000 /dev/urandom > $H/var/lib/splunk/defaultdb/db/hot_v1_2/journal; head -c 9000 /dev/urandom > /data/cold/main/db_0_0_0/rawdata
cat > $H/bin/splunk <<EOF
#!/bin/sh
printf "[main]\nhomePath = \\\$SPLUNK_DB/defaultdb/db\ncoldPath = /data/cold/main\nthawedPath = \\\$SPLUNK_DB/defaultdb/thaweddb\n[splunklogger]\nhomePath = \\\$SPLUNK_DB/splunklogger/db\ndisabled = true\n[ghost]\nhomePath = /data/ghost/db\n"
EOF
chmod 755 $H/bin/splunk
# Like Splunk 10: its PostgreSQL tools in SPLUNK_HOME/bin, their libpq in SPLUNK_HOME/lib (only splunk cmd adds it to the path).
cp /usr/lib/postgresql/16/bin/pg_dumpall /usr/lib/postgresql/16/bin/pg_dump /usr/lib/postgresql/16/bin/psql $H/bin/
L=$(ldconfig -p | grep -m1 "libpq.so.5 " | sed "s/.*=> //"); cp -P $(dirname $L)/libpq.so.5* $H/lib/
# Like Splunk 10: data in postgres/db, password logins only, the admin password in a .pgpass beside the data.
P=$H/var/packages/data/postgres; D=$P/db; mkdir -p $D; PGPW=$(head -c 18 /dev/urandom | base64 | tr -dc A-Za-z0-9)
printf "%s" "$PGPW" > /tmp/pgpw; printf "*:*:*:postgres_admin:%s\n" "$PGPW" > $P/.pgpass; chmod 600 $P/.pgpass /tmp/pgpw; chown -R splunk:splunk $H /data /tmp/pgpw
su splunk -s /bin/sh -c "/usr/lib/postgresql/16/bin/initdb -D $D -U postgres_admin -A scram-sha-256 --pwfile=/tmp/pgpw >/dev/null && /usr/lib/postgresql/16/bin/pg_ctl -D $D -o \"-k /tmp -p 5433 -c listen_addresses=\" -l /tmp/spg.log start >/dev/null"
rm -f /tmp/pgpw
su splunk -s /bin/sh -c "PGPASSFILE=$P/.pgpass psql -w -h /tmp -p 5433 -U postgres_admin -d postgres -qc \"create table kv(k text primary key, v text); insert into kv values (1, 2)\""
su splunk -s /bin/sh -c "psql -w -h /tmp -p 5433 -U splunk -d postgres -qc \"select 1\" 2>/dev/null" && echo "TRUST-LOGIN-WORKS" || true
(mysqld_safe >/dev/null 2>&1 &); for i in $(seq 1 30); do mysql -e "select 1" >/dev/null 2>&1 && break; sleep 1; done
mysql -e "create database inv; create table inv.items(id int primary key, n text) engine=innodb; insert into inv.items values (1, \"a\"), (2, \"b\")"
mkdir -p /opt/acme/bin; cp /usr/bin/python3 /opt/acme/bin/acmed; cd /opt/acme && (setsid /opt/acme/bin/acmed -m http.server 9000 >/dev/null 2>&1 &)
sleep 2; echo app-setup-ok'
discover_inv() { # a discovery, its paged inventory reassembled into $W/inv.json (what OpsX does)
  call discover '{}' > "$W/disc.json"
  python3 -c "import json; d=json.load(open('$W/disc.json')); print(d['inventory']['pages'], d['inventory']['sha256'])" > "$W/pages.txt"
  read -r NP ISHA < "$W/pages.txt"
  : > "$W/inv.b64"; for i in $(seq 0 $((NP - 1))); do call inventory "{\"page\":$i}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"])' >> "$W/inv.b64"; done
  python3 -c "import base64,zlib,sys; b=b''.join(base64.b64decode(l) for l in open('$W/inv.b64').read().split()); open('$W/inv.json','wb').write(zlib.decompress(b))"
}
discover_inv
python3 - "$W/inv.json" <<'PY' && ok "discovery: Splunk with its PostgreSQL (tools inside SPLUNK_HOME), MariaDB, an unrecognised program on port 9000" || bad "discovery facts: $(head -c 600 "$W/inv.json")"
import json, sys
inv = json.load(open(sys.argv[1]))
sp = next(a for a in inv["apps"] if a["adapter"] == "splunk")
b = sp["bundled"][0]
assert b["binDir"] == "/opt/splunk/bin" and b["port"] == "5433" and b["socketDir"] == "/tmp", b
assert any(a["adapter"] == "mysql" for a in inv["apps"]), [a["adapter"] for a in inv["apps"]]
acme = [p for p in inv["processes"] if p["name"] == "acmed"]
assert acme and "9000/tcp" in acme[0]["ports"] and acme[0]["cwd"] == "/opt/acme", inv["processes"]
PY
plan_from() { # job key -> plan file built with OpsX's own planner from the discovered inventory
  local sealed; sealed=$(seal "$KEY" "{\"password\":\"$PW\",\"aws\":$(cat "$W/sts.json")}")
  node -e '
    const { planExport } = require(process.argv[1]); const fs = require("fs");
    const [, , job, key, w, repo, v, sha, sealed] = process.argv;
    const inv = JSON.parse(fs.readFileSync(w + "/inv.json", "utf8"));
    const p = planExport(inv, { apps: [key], linux: false });
    const now = new Date(); const iso = (d) => d.toISOString().replace(/\.\d+Z$/, "Z");
    fs.writeFileSync(w + "/plan-" + job + ".json", JSON.stringify({ format: "opsx-plan/1", kind: "export", job, host: "opsx-s3t-src", serverName: "opsx-s3t-src", encryption: "restic",
      createdAt: iso(now), expiresAt: iso(new Date(now.getTime() + 3600e3)), package: "opsx-recovery-opsx-s3t-src-app-" + job.slice(0, 8), recipients: [],
      store: { kind: "s3", repo, sealed: JSON.parse(sealed) }, restic: { version: v, url: "https://github.com/restic/restic/releases/download/v" + v + "/restic_" + v + "_linux_amd64.bz2", sha256: sha },
      appSlug: "files-opt-app-12345678", backupType: "complete", signingKeyId: "test", exclude: [], secrets: [], components: p.components }));
  ' "$ROOT/server/dist/recovery/planner.js" "$1" "$2" "$W" "$REPO" "$V" "$SHA" "$sealed"
  echo "$W/plan-$1.json"
}
checks_of() { python3 -c '
import json,sys,zlib,base64
st=json.load(sys.stdin); ix=json.loads(zlib.decompress(base64.b64decode(st["indexZ"])).decode()) if st.get("indexZ") else {}
raw=json.loads(ix.get("raw","{}")) if "raw" in ix else ix
for c in raw.get("components",[]):
  for x in (c.get("completeness") or {}).get("checks",[]): print(("OK " if x["ok"] else "NO ")+x["name"]+" :: "+x["detail"])
print("STATE "+str(raw.get("state")))'; }
J5=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan_from "$J5" splunk:/opt/splunk)" "$J5")
echo "    prepare: $(echo "$ans" | head -c 300)"
# The system's libpq out of the way while the Splunk backup runs: Splunk's psql fails exactly as on the real servers.
sh_in 'L=$(ldconfig -p | grep -m1 "libpq.so.5 " | sed "s/.*=> //"); dirname $L > /root/libpq-dir; mkdir -p /root/hidden-libpq; mv $(dirname $L)/libpq.so.5* /root/hidden-libpq/; ldconfig'
LIBERR=$(sh_in '/opt/splunk/bin/psql --version 2>&1' || true)
grep -q "libpq.so.5: cannot open shared object file" <<<"$LIBERR" && ok "reproduced: Splunk's own psql can't load libpq.so.5 by itself" || bad "libpq not hidden: $(sh_in '/opt/splunk/bin/psql --version 2>&1')"
st=$(run_job "$J5")
sh_in 'mv /root/hidden-libpq/libpq.so.5* $(cat /root/libpq-dir)/; ldconfig' 
echo "$st" | checks_of > "$W/checks5.txt" || true
[ -s "$W/checks5.txt" ] && grep -q '^OK\|^NO' "$W/checks5.txt" || echo "    job: $(echo "$st" | head -c 400); log: $(sh_in "tail -5 /var/lib/opsx-recover/jobs/$J5/job.log" | tr '\n' ' ' | cut -c1-600)"
grep '^NO' "$W/checks5.txt" | sed 's/^/    /' || true
grep -q "^OK index splunklogger (home) :: disabled in Splunk" "$W/checks5.txt" && ok "a disabled index (splunklogger) is 'nothing on disk', not missing" || bad "splunklogger: $(grep splunklogger "$W/checks5.txt")"
grep -q "^NO index ghost (home) :: enabled in Splunk, but its folder /data/ghost/db doesn't exist" "$W/checks5.txt" && ok "an enabled index without its folder is reported missing, with the reason" || bad "ghost: $(grep ghost "$W/checks5.txt")"
grep -q "^OK index main (cold)" "$W/checks5.txt" && ok "the cold folder outside SPLUNK_HOME is in the backup" || bad "cold: $(grep 'main (cold)' "$W/checks5.txt")"
grep -q "^OK hot buckets (newest events) :: 1 hot bucket(s) copied while Splunk wrote them" "$W/checks5.txt" && ok "hot buckets included by default and labelled crash-consistent" || bad "hot: $(grep hot "$W/checks5.txt")"
grep -q "^OK Splunk's PostgreSQL (/opt/splunk/var/packages/data/postgres/db) :: dumped with its own pg_dumpall as postgres_admin" "$W/checks5.txt" && ok "Splunk's own PostgreSQL (password login only) dumped with its own pg_dumpall, via its .pgpass" || bad "embedded pg: $(grep PostgreSQL "$W/checks5.txt"; sh_in "tail -5 /var/lib/opsx-recover/jobs/$J5/job.log")"
grep -q "^STATE incomplete" "$W/checks5.txt" && ok "with the missing index the backup is incomplete (never called complete)" || bad "state: $(grep STATE "$W/checks5.txt")"
sh_in 'mkdir -p /data/ghost/db && chown -R splunk:splunk /data/ghost'
discover_inv  # the plan comes from the newest discovery, as in OpsX
J6=$(cat /proc/sys/kernel/random/uuid)
send "$(plan_from "$J6" splunk:/opt/splunk)" "$J6" >/dev/null
run_job "$J6" | checks_of > "$W/checks6.txt" || true
grep -q "^STATE complete" "$W/checks6.txt" && ok "with the folder there, the same backup is complete" || bad "second state: $(cat "$W/checks6.txt" | tr '\n' ';' | cut -c1-900)"
SNAP=$(R "/var/lib/opsx-recover/bin/restic-$V snapshots --no-lock --no-cache --tag opsx-job=$J6 --json" | python3 -c 'import json,sys; print(next(s["short_id"] for s in json.load(sys.stdin) if any("embedded-postgres" in p for p in s["paths"])))')
R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $SNAP /splunk.embedded-postgres.sql" | grep -q "COPY public.kv" && ok "the embedded dump holds Splunk's table (read back from S3)" || bad "embedded dump content"
mk=$(node -e 'const {targetsOf}=require(process.argv[1]); console.log(targetsOf(JSON.parse(require("fs").readFileSync(process.argv[2],"utf8"))).find(t=>t.adapter==="mysql").key)' "$ROOT/server/dist/recovery/planner.js" "$W/inv.json")
J7=$(cat /proc/sys/kernel/random/uuid)
send "$(plan_from "$J7" "$mk")" "$J7" >/dev/null
run_job "$J7" | checks_of > "$W/checks7.txt" || true
grep -q "^OK databases dumped (mysqldump)" "$W/checks7.txt" && grep -q "^STATE complete" "$W/checks7.txt" && ok "MariaDB dumped with mysqldump (one transaction), complete" || bad "mysql: $(cat "$W/checks7.txt"; sh_in "tail -5 /var/lib/opsx-recover/jobs/$J7/job.log")"
SNAP=$(R "/var/lib/opsx-recover/bin/restic-$V snapshots --no-lock --no-cache --tag opsx-job=$J7 --json" | python3 -c 'import json,sys; print(next(s["short_id"] for s in json.load(sys.stdin) if any(".dump.sql" in p for p in s["paths"])))')
R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $SNAP /mysql.dump.sql" > "$W/my.sql" 2>&1 || true
grep -q 'INSERT INTO `items`' "$W/my.sql" && ok "the MariaDB dump holds the table's rows" || bad "mysql dump content (snapshot $SNAP): $(grep -m3 -iE 'items|error|insert' "$W/my.sql" | cut -c1-200 | tr '\n' ';')"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
