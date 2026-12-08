#!/usr/bin/env bash
# The recovery agent's backups to S3 with Restic (ADR-0016 amendment 4), end to end in throwaway containers: SeaweedFS's
# S3 gateway stands in for S3 (it accepts any signed request, so the session is a stand-in too; AWS's own roles, tags and
# isolation are proven by OpsX's storage test against the real bucket), Ubuntu 24.04 is the source. Nothing outside the containers and
# network it creates (opsx-s3t-*) and one temporary folder is touched.
#   deploy/recovery/test-s3.sh [agent-folder]
# The agent downloads the pinned Restic from GitHub itself (SHA-256 checked), so this needs internet once.
set -euo pipefail
A=$(cd "${1:-$(dirname "$0")}" && pwd)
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

echo "== containers: an S3 gateway and a source server"
cleanup; docker network create $NET >/dev/null
docker run -d --name opsx-s3t-s3 --network $NET chrislusf/seaweedfs server -s3 -dir=/data >/dev/null
docker run -d --name opsx-s3t-src --hostname opsx-s3t-src --network $NET ubuntu:24.04 sleep infinity >/dev/null
sh_in 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq python3 openssl postgresql ca-certificates sudo >/dev/null && echo tools-ok'

echo "== source data, the agent (exports on, store s3:$BUCKET, S3_ENDPOINT for the gateway)"
sh_in 'set -e; mkdir -p /opt/app/data /opt/app/conf
for i in $(seq 1 300); do head -c 20000 /dev/urandom > /opt/app/data/f$i.bin; done; echo "port=8080" > /opt/app/conf/app.conf
pg_ctlcluster 16 main start; su postgres -c "createdb shop; psql -q -d shop -c \"create table orders(id int primary key, v text); insert into orders select g, md5(g::text) from generate_series(1,3000) g\""'
openssl genpkey -algorithm ed25519 -out "$W/sign.pem" 2>/dev/null
SPKI=$(openssl pkey -in "$W/sign.pem" -pubout -outform DER | base64 -w0)
docker cp "$A" opsx-s3t-src:/root/agent
sh_in "cd /root/agent && bash ./install.sh --signing-key $SPKI --store s3:$BUCKET --no-tools" | tail -2
sh_in 'echo "S3_ENDPOINT=http://opsx-s3t-s3:8333" >> /etc/opsx/recovery.conf'

echo "== a stand-in session (OpsX gives the agent a one-hour AWS session)"
echo '{"accessKeyId":"opsxtest","secretAccessKey":"opsxtestsecret","sessionToken":"stand-in-session-token","region":"us-east-1"}' > "$W/sts.json"
for i in $(seq 1 60); do sh_in 'python3 -c "import urllib.request;urllib.request.urlopen(\"http://opsx-s3t-s3:8333/\", timeout=2)"' >/dev/null 2>&1 && break; sleep 2; done
PW=$(head -c 24 /dev/urandom | base64 | tr -d '/+=')

# OpsX's part: it makes the repository (here with the same session and restic, after the agent fetched restic).
plan() { # job backupType repo recipients-json -> plan file
  python3 - "$W" "$1" "$2" "$3" "$4" "$PW" "$V" "$SHA" <<'PY'
import json, sys, time
w, job, typ, repo, rec, pw, v, sha = sys.argv[1:9]
aws = json.load(open(w + "/sts.json"))
p = {"format": "opsx-plan/1", "kind": "export", "job": job, "host": "opsx-s3t-src", "serverName": "opsx-s3t-src", "encryption": "restic",
     "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "expiresAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 3600)),
     "package": "opsx-recovery-opsx-s3t-src-files-" + job[:8], "recipients": json.loads(rec), "keyFingerprints": [], "partBytes": 1 << 30,
     "store": {"kind": "s3", "repo": repo, "password": pw, "aws": aws}, "restic": {"version": v, "url": "https://github.com/restic/restic/releases/download/v%s/restic_%s_linux_amd64.bz2" % (v, v), "sha256": sha},
     "appSlug": "files-opt-app-12345678", "backupType": typ, "signingKeyPem": "", "signingKeyId": "test", "exclude": [], "secrets": [],
     "components": [{"name": "files-opt-app", "adapter": "files", "support": "generic", "paths": ["/opt/app"]},
                    {"name": "postgresql", "adapter": "postgresql", "support": "supported", "owner": "postgres", "version": "16", "databases": ["shop"]}]}
open(w + "/plan-" + job + ".json", "w").write(json.dumps(p, separators=(",", ":")))
PY
  echo "$W/plan-$1.json"
}
call() {
  local arg; arg=$(printf '%s' "$2" | base64 -w0 | tr '+/' '-_' | tr -d '=')
  docker exec opsx-s3t-src /usr/local/bin/opsx-recover "$1" "$arg" | sed -n 's/^OPSXRC1 //p' | base64 -d | python3 -c 'import sys,zlib; print(zlib.decompress(sys.stdin.buffer.read()).decode())'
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
run_job() { # job -> final status JSON
  call start "{\"job\":\"$1\"}" >/dev/null
  local st s
  for i in $(seq 1 150); do st=$(call status "{\"job\":\"$1\"}"); s=$(echo "$st" | python3 -c 'import json,sys; print(json.load(sys.stdin)["state"])'); [ "$s" = running ] || [ "$s" = prepared ] || break; sleep 2; done
  echo "$st"
}
R() { sh_in "export RESTIC_REPOSITORY='$REPO' RESTIC_PASSWORD='$PW' AWS_ACCESS_KEY_ID=$(python3 -c "import json;print(json.load(open('$W/sts.json'))['accessKeyId'])") AWS_SECRET_ACCESS_KEY='$(python3 -c "import json;print(json.load(open('$W/sts.json'))['secretAccessKey'])")' AWS_SESSION_TOKEN='$(python3 -c "import json;print(json.load(open('$W/sts.json'))['sessionToken'])")'; $1"; }

echo "== refusals"
J=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J" complete "${REPO/$BUCKET/other-bucket}" '[]')" "$J")
echo "$ans" | grep -q "isn't an allowed store" && ok "a bucket recovery.conf doesn't name: refused" || bad "other bucket: $ans"
J=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J" complete "s3:http://evil.example:8333/$BUCKET/repos/$CUST/$SRV/x" '[]')" "$J")
echo "$ans" | grep -q "isn't one OpsX makes" && ok "another S3 endpoint: refused" || bad "other endpoint: $ans"
J=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J" complete "$REPO" '["age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq"]')" "$J")
echo "$ans" | grep -q "holds no age recipients" && ok "an S3 plan with age recipients: refused" || bad "recipients: $ans"

echo "== first backup: the agent fetches Restic (pinned, SHA-256), OpsX's repository, then the backup straight to S3"
J1=$(cat /proc/sys/kernel/random/uuid)
ans=$(send "$(plan "$J1" complete "$REPO" '[]')" "$J1")
echo "$ans" | python3 -c 'import json,sys; sys.exit(0 if any(c["name"] == "restic" and c["ok"] for c in json.load(sys.stdin)["checks"]) else 1)' && ok "Restic $V downloaded and checked on the server" || bad "restic preflight: $ans"
R "/var/lib/opsx-recover/bin/restic-$V init" >/dev/null 2>&1 && ok "repository made (OpsX's step)" || bad "init"
st=$(run_job "$J1")
s=$(echo "$st" | python3 -c 'import json,sys; print(json.load(sys.stdin)["state"])')
[ "$s" = done ] && ok "backup finished" || { bad "state $s: $(echo "$st" | head -c 600)"; docker exec opsx-s3t-src tail -20 /var/lib/opsx-recover/jobs/$J1/job.log; }
echo "$st" | python3 -c '
import json,sys,zlib,base64
st=json.load(sys.stdin); ix=json.loads(json.loads(zlib.decompress(base64.b64decode(st["indexZ"])))["raw"])
json.dump(ix, open(sys.argv[1], "w"))' "$W/index1.json"
python3 - "$W/index1.json" <<'PY' && ok "index: complete, Restic-encrypted, every file a snapshot with its SHA-256" || bad "index"
import json, sys
i = json.load(open(sys.argv[1]))
print("  ", i["state"], i["encryption"], [(f["name"], f["bytes"], f.get("snapshot", "")[:8]) for f in i["files"]])
assert i["state"] == "complete" and i["encryption"] == "restic" and i["repository"].startswith("s3:")
names = {f["name"] for f in i["files"]}
assert {"files-opt-app.tar.tar", "postgresql.db-shop.dump", "postgresql.globals.sql", "manifest.json", "APPLICATION.md"} <= names, names
assert all(f.get("snapshot") and len(f["sha256"]) == 64 for f in i["files"])
assert all(c["complete"] and c["checks"] == c["checksPassed"] > 0 for c in i["components"])
PY

echo "== retrieval without the agent: restic dump, SHA-256, tar and pg_restore"
python3 -c "import json;[print(f['snapshot'], f['name'], f['sha256']) for f in json.load(open('$W/index1.json'))['files']]" > "$W/files1"
while read -r snap name sha; do
  got=$(R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $snap /$name | sha256sum | cut -c1-64" </dev/null)
  [ "$got" = "$sha" ] && ok "read back $name: SHA-256 matches" || bad "$name: $got vs $sha"
done < "$W/files1"
snap=$(awk '$2=="files-opt-app.tar.tar"{print $1}' "$W/files1")
n=$(R "mkdir -p /tmp/r && cd /tmp/r && /var/lib/opsx-recover/bin/restic-$V restore --no-lock --no-cache $snap --target . >/dev/null && tar -xf files-opt-app.tar.tar && ls opt/app/data | wc -l")
[ "$n" = 300 ] && ok "restored with restic restore + tar: all 300 files" || bad "restore count: $n"
diff <(sh_in 'cd / && sha256sum opt/app/data/* | sort') <(sh_in 'cd /tmp/r && sha256sum opt/app/data/* | sort') >/dev/null && ok "files identical" || bad "files differ"
snap=$(awk '$2=="postgresql.db-shop.dump"{print $1}' "$W/files1")
R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $snap /postgresql.db-shop.dump > /tmp/shop.dump && pg_restore --list /tmp/shop.dump | grep -q 'TABLE DATA public orders'" && ok "database dump readable by pg_restore" || bad "dump"
R "/var/lib/opsx-recover/bin/restic-$V dump --no-lock --no-cache $(awk '$2=="APPLICATION.md"{print $1}' "$W/files1") /APPLICATION.md" > "$W/APPLICATION.md"
for want in "Stored in S3 by Restic" "restic snapshots --tag opsx-job=$J1" "files-opt-app.tar.tar" "every file captured" "database shop dumped"; do
  grep -qF "$want" "$W/APPLICATION.md" && ok "APPLICATION.md has: $want" || bad "APPLICATION.md lacks: $want"
done
R "/var/lib/opsx-recover/bin/restic-$V snapshots --no-lock --no-cache --tag opsx-job=$J1 --json" | python3 -c 'import json,sys; s=json.load(sys.stdin); print(len(s)); sys.exit(0 if len(s) >= 6 and all("opsx-type=complete" in x["tags"] for x in s) else 1)' >/dev/null && ok "snapshots tagged with the job, application and type" || bad "tags"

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
sh_in "test ! -e /var/lib/opsx-recover/jobs/$J2/staging || [ -z \"\$(ls -A /var/lib/opsx-recover/jobs/$J2/staging)\" ]" && ok "nothing staged on the server's disk" || bad "staging left"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
