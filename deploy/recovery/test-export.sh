#!/usr/bin/env bash
# End-to-end test of the recovery agent's exports and the standalone restore (ADR-0016), in throwaway containers.
# Nothing outside the two containers it creates (opsx-rt-src, opsx-rt-dst) and one temporary folder is touched.
#   deploy/recovery/test-export.sh [agent-folder]      # default: this folder
# Source: Ubuntu 24.04 with a folder of files and PostgreSQL; the agent exports it to a folder store with a plan signed
# by a test Ed25519 key. Destination: a clean Ubuntu 24.04 that never saw the agent: it verifies, plans and restores
# with opsx-restore only (the disaster-recovery path). Then tampering, a wrong key and an existing target.
set -euo pipefail
A=$(cd "${1:-$(dirname "$0")}" && pwd)
W=$(mktemp -d /tmp/opsx-rt.XXXXXX)
IMG=ubuntu:24.04
PASS=0 FAIL=0
ok() { echo "  PASS $*"; PASS=$((PASS + 1)); }
bad() { echo "  FAIL $*"; FAIL=$((FAIL + 1)); }
cleanup() { docker rm -f opsx-rt-src opsx-rt-dst >/dev/null 2>&1 || true; rm -rf "$W"; }
trap cleanup EXIT
sh_in() { docker exec -i "$1" bash -c "$2"; }

echo "== containers"
for c in opsx-rt-src opsx-rt-dst; do
  docker rm -f "$c" >/dev/null 2>&1 || true
  docker run -d --name "$c" --hostname "$c" "$IMG" sleep infinity >/dev/null
done
sh_in opsx-rt-src 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq python3 age zstd openssl postgresql sudo acl >/dev/null && echo tools-src-ok'
sh_in opsx-rt-dst 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq python3 age zstd openssl postgresql acl >/dev/null && echo tools-dst-ok'

echo "== keys (test only): OpsX signing key and two age recovery keys"
openssl genpkey -algorithm ed25519 -out "$W/sign.pem" 2>/dev/null
openssl pkey -in "$W/sign.pem" -pubout -out "$W/sign.pub.pem"
SPKI=$(openssl pkey -in "$W/sign.pem" -pubout -outform DER | base64 -w0)
docker cp "$A" opsx-rt-src:/root/agent
sh_in opsx-rt-src 'age-keygen -o /root/primary.key 2>/dev/null; age-keygen -o /root/breakglass.key 2>/dev/null; age-keygen -o /root/wrong.key 2>/dev/null; grep -h "public key" /root/primary.key /root/breakglass.key | sed "s/.*: //"' > "$W/recipients"
docker cp opsx-rt-src:/root/primary.key "$W/primary.key"
docker cp opsx-rt-src:/root/wrong.key "$W/wrong.key"

echo "== source data"
sh_in opsx-rt-src 'set -e
mkdir -p /opt/app/data /opt/app/conf /backup && useradd -r -m appuser
for i in $(seq 1 200); do head -c 5000 /dev/urandom > /opt/app/data/f$i.bin; done
echo "secret=1" > /opt/app/conf/app.env; echo "port=8080" > /opt/app/conf/app.conf
ln -s /opt/app/conf/app.conf /opt/app/current.conf; chown -R appuser: /opt/app/data; setfacl -m u:appuser:r /opt/app/conf/app.conf
printf "[Unit]\nDescription=test\n[Service]\nExecStart=/bin/true\n" > /etc/systemd/system/opsx-test.service
pg_ctlcluster 16 main start
su postgres -c "psql -q -c \"create role shop login password '"'"'x'"'"'\"; createdb -O shop shop; psql -q -d shop -c \"create table orders(id int primary key, v text); insert into orders select g, md5(g::text) from generate_series(1,5000) g; create table items(id int);\""
find /opt/app | sort | xargs -d "\n" sha256sum 2>/dev/null | sort > /root/src.sums || true
echo data-ok'

echo "== install the agent (exports enabled, folder store /backup)"
sh_in opsx-rt-src "cd /root/agent && bash ./install.sh --signing-key $SPKI --store folder:/backup --no-tools" | tail -4

echo "== a signed export plan"
JOB=$(cat /proc/sys/kernel/random/uuid)
python3 - "$W" "$JOB" <<'PY'
import json, sys, time
w, job = sys.argv[1], sys.argv[2]
rec = open(w + "/recipients").read().split()
plan = {"format": "opsx-plan/1", "kind": "export", "job": job, "host": "opsx-rt-src", "serverName": "opsx-rt-src",
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "expiresAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 3600)),
        "package": "opsx-recovery-opsx-rt-src-test", "recipients": rec, "keyFingerprints": ["primary", "breakglass"],
        "store": {"kind": "folder", "path": "/backup"}, "partBytes": 1 << 20, "signingKeyPem": open(w + "/sign.pub.pem").read(), "signingKeyId": "test",
        "exclude": ["/opt/app/conf/app.env"], "secrets": [{"class": "application", "path": "/opt/app/conf/app.env", "included": False, "why": "test secret"}],
        "components": [
            {"name": "linux", "adapter": "linux", "support": "supported", "paths": ["/etc/systemd/system"], "users": ["appuser"]},
            {"name": "files-opt-app", "adapter": "files", "support": "generic", "paths": ["/opt/app"]},
            {"name": "postgresql", "adapter": "postgresql", "support": "supported", "owner": "postgres", "version": "16", "databases": ["shop"]}]}
open(w + "/plan.json", "w").write(json.dumps(plan, separators=(",", ":")))
PY
openssl pkeyutl -sign -inkey "$W/sign.pem" -rawin -in "$W/plan.json" | base64 -w0 > "$W/plan.sig"
call() { # verb json -> agent answer (decoded)
  local arg; arg=$(printf '%s' "$2" | base64 -w0 | tr '+/' '-_' | tr -d '=')
  docker exec opsx-rt-src /usr/local/bin/opsx-recover "$1" "$arg" | sed -n 's/^OPSXRC1 //p' | base64 -d | python3 -c 'import sys,zlib; print(zlib.decompress(sys.stdin.buffer.read()).decode())'
}
chunks=$(python3 -c "
import base64,json,sys
d=open('$W/plan.json','rb').read(); n=2500; parts=[d[i:i+n] for i in range(0,len(d),n)]
sig=open('$W/plan.sig').read().strip()
for i,p in enumerate(parts):
  a={'job':'$JOB','seq':i,'of':len(parts),'data':base64.b64encode(p).decode()}
  if i==len(parts)-1: a['sig']=sig
  print(json.dumps(a))")
while IFS= read -r line; do ans=$(call prepare "$line"); done <<<"$chunks"
echo "$ans" | grep -q '"prepared": *true\|"prepared":true' && ok "signed plan accepted" || bad "plan not accepted: $ans"

echo "== a forged plan is refused"
python3 -c "import json;p=json.load(open('$W/plan.json'));p['components'][1]['paths']=['/root'];open('$W/forged.json','w').write(json.dumps(p,separators=(',',':')))"
FJOB=$(cat /proc/sys/kernel/random/uuid)
forged=$(python3 -c "
import base64,json
d=open('$W/forged.json','rb').read().replace(b'$JOB',b'$FJOB')
print(json.dumps({'job':'$FJOB','seq':0,'of':1,'data':base64.b64encode(d).decode(),'sig':open('$W/plan.sig').read().strip()}))")
ans=$(call prepare "$forged" || true)
echo "$ans" | grep -qi "signature doesn't match" && ok "forged plan refused" || bad "forged plan: $ans"

echo "== export"
call start "{\"job\":\"$JOB\"}" >/dev/null
for i in $(seq 1 120); do
  st=$(call status "{\"job\":\"$JOB\"}"); s=$(echo "$st" | python3 -c 'import json,sys; print(json.load(sys.stdin)["state"])')
  [ "$s" = running ] || [ "$s" = prepared ] || break; sleep 2
done
echo "$st" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("  state", d["state"], "bytesIn", d.get("bytesIn"), "error", d.get("error"))'
[ "$s" = done ] && ok "export finished" || { bad "export state $s"; docker exec opsx-rt-src cat /var/lib/opsx-recover/jobs/$JOB/job.log | tail -20; }

echo "== seal (OpsX signs PACKAGE.json)"
docker cp "opsx-rt-src:/backup/opsx-recovery-opsx-rt-src-test" "$W/pkg"
openssl pkeyutl -sign -inkey "$W/sign.pem" -rawin -in "$W/pkg/PACKAGE.json" | base64 -w0 > "$W/pkg.sig"
ans=$(call seal "{\"job\":\"$JOB\",\"sig\":\"$(cat "$W/pkg.sig")\"}")
echo "$ans" | grep -q sealed && ok "package sealed" || bad "seal: $ans"
docker cp "opsx-rt-src:/backup/opsx-recovery-opsx-rt-src-test/PACKAGE.json.sig" "$W/pkg/PACKAGE.json.sig"
grep -q "secret=1" -r "$W/pkg" && bad "plaintext secret found in the package" || ok "no plaintext in the package (excluded secret and encrypted data)"
grep -aq "orders" -r "$W/pkg/parts" && bad "plaintext table name in the parts" || ok "parts are ciphertext"

echo "== completeness and the package's own documentation"
python3 - "$W/pkg/PACKAGE.json" <<'PY' && ok "index: complete, every component's checks passed" || bad "index completeness"
import json, sys
i = json.load(open(sys.argv[1]))
print("  ", [(c["name"], c["complete"], "%d/%d" % (c["checksPassed"], c["checks"])) for c in i["components"]])
assert i["state"] == "complete" and not i["failed"]
assert all(c["complete"] and c["checks"] == c["checksPassed"] > 0 for c in i["components"] if c["adapter"] != "linux")
assert any(f["name"] == "APPLICATION.md.age" for f in i["files"])
PY
docker cp "$W/pkg" opsx-rt-dst:/root/raw
docker cp "$W/primary.key" opsx-rt-dst:/root/primary.key
sh_in opsx-rt-dst 'age -d -i /root/primary.key /root/raw/APPLICATION.md.age' > "$W/APPLICATION.md" || true
[ -n "${KEEP_DOC:-}" ] && cp "$W/APPLICATION.md" "$KEEP_DOC"
for want in "## files-opt-app (files)" "## postgresql (postgresql)" "every file captured" "database shop dumped" "Compatibility" "Dumped with: pg_dump" "On Windows (PowerShell)" "/opt/app/conf/app.env"; do
  grep -qF "$want" "$W/APPLICATION.md" && ok "APPLICATION.md has: $want" || bad "APPLICATION.md lacks: $want"
done
grep -q "✗" "$W/APPLICATION.md" && bad "a failed check in APPLICATION.md" || ok "no failed check listed"
# The engineer's way, with the commands APPLICATION.md gives: age + zstd + tar / pg_restore only, no OpsX tool.
sh_in opsx-rt-dst 'set -euo pipefail; cd /root/raw; mkdir -p /root/manual
for p in "parts/files-opt-app/tar".*.age; do age -d -i /root/primary.key "$p"; done | zstd -d | tar -x -p -C /root/manual
for p in "parts/postgresql/db-shop".*.age; do age -d -i /root/primary.key "$p"; done > /root/shop.dump
pg_restore --list /root/shop.dump | grep -c "TABLE DATA"' > "$W/manual.out" 2>&1 && ok "manual unpack with age, zstd, tar and pg_restore ($(tail -1 "$W/manual.out") tables with data)" || bad "manual unpack: $(tail -3 "$W/manual.out")"
[ "$(docker exec opsx-rt-dst bash -c 'ls /root/manual/opt/app/data | wc -l')" = 200 ] && ok "manual unpack: all 200 files" || bad "manual unpack file count"
docker exec opsx-rt-dst rm -rf /root/raw /root/manual /root/shop.dump

echo "== disaster recovery on a clean server (no agent, no OpsX)"
docker cp "$W/pkg" opsx-rt-dst:/root/pkg
docker cp "$W/primary.key" opsx-rt-dst:/root/primary.key
docker cp "$W/wrong.key" opsx-rt-dst:/root/wrong.key
docker cp "$W/sign.pub.pem" opsx-rt-dst:/root/opsx-signing.pem
# A folder package carries no restore tool (OpsX adds it only to packages in its own store): it comes from OpsX
# (Recovery › Download opsx-restore) or the public opsx-connect repository, as README-RESTORE.md says.
docker cp "$A/opsx-restore" opsx-rt-dst:/root/opsx-restore
sh_in opsx-rt-dst 'pg_ctlcluster 16 main start'
R="python3 /root/opsx-restore"
sh_in opsx-rt-dst "$R verify /root/pkg --pubkey /root/opsx-signing.pem" && ok "verify (signature and checksums)" || bad "verify"
out=$(sh_in opsx-rt-dst "$R inspect /root/pkg -i /root/wrong.key" || true)
echo "$out" | grep -q "None of the given keys" && ok "wrong key refused clearly" || bad "wrong key: $out"
sh_in opsx-rt-dst "$R plan /root/pkg -i /root/primary.key" >/dev/null && ok "plan (dry run) has nothing blocked" || bad "plan blocked"
sh_in opsx-rt-dst "test ! -e /opt/app && echo untouched" | grep -q untouched && ok "plan changed nothing" || bad "plan changed something"
sh_in opsx-rt-dst "$R apply /root/pkg -i /root/primary.key --yes" | tail -12 || true
sh_in opsx-rt-dst "$R report /root/pkg --json" > "$W/report.json" || true
python3 -c "import json;r=json.load(open('$W/report.json'));print('  summary', r['summary'], [ (c['name'], c['result']) for c in r['components']])"
python3 -c "import json,sys;r=json.load(open('$W/report.json'));sys.exit(0 if r['summary']=='recovered' else 1)" && ok "restore report says recovered" || bad "restore report"
docker exec opsx-rt-src bash -c 'cd / && find /opt/app ! -path /opt/app/conf/app.env | sort | xargs -d "\n" sha256sum 2>/dev/null | sort' > "$W/src.sums" || true
docker exec opsx-rt-dst bash -c 'cd / && find /opt/app | sort | xargs -d "\n" sha256sum 2>/dev/null | sort' > "$W/dst.sums" || true
diff -q "$W/src.sums" "$W/dst.sums" >/dev/null && ok "files identical (content)" || bad "files differ: $(diff "$W/src.sums" "$W/dst.sums" | head -3)"
[ "$(docker exec opsx-rt-dst stat -c %U /opt/app/data/f1.bin)" = appuser ] && ok "owner restored (appuser created first)" || bad "owner"
docker exec opsx-rt-dst getfacl -p /opt/app/conf/app.conf 2>/dev/null | grep -q "user:appuser:r" && ok "ACL restored" || bad "ACL"
[ "$(docker exec opsx-rt-dst readlink /opt/app/current.conf)" = /opt/app/conf/app.conf ] && ok "symlink restored" || bad "symlink"
docker exec opsx-rt-dst test ! -e /opt/app/conf/app.env && ok "unapproved secret not restored" || bad "secret restored"
n=$(sh_in opsx-rt-dst 'su postgres -c "psql -At -d shop -c \"select count(*) from orders\""')
[ "$n" = 5000 ] && ok "PostgreSQL database restored (5000 rows)" || bad "database rows: $n"
docker exec opsx-rt-dst test -f /etc/systemd/system/opsx-test.service && ok "system settings merged (new unit written)" || bad "unit"

set +o pipefail  # below, commands are expected to fail; grep judges their output
echo "== again: resumable and never overwriting"
sh_in opsx-rt-dst "$R apply /root/pkg -i /root/primary.key --yes" | grep -q "already restored (journal)" && ok "second apply skips done parts" || bad "journal"
sh_in opsx-rt-dst "rm -rf /var/lib/opsx-restore; $R plan /root/pkg -i /root/primary.key --only files-opt-app" | grep -q "isn't empty" && ok "existing target blocks (nothing overwritten)" || bad "overwrite guard"
sh_in opsx-rt-dst "$R apply /root/pkg -i /root/primary.key --yes --only files-opt-app --move-aside >/dev/null; ls -d /opt/app.pre-restore-*" >/dev/null && ok "--move-aside keeps the old folder" || bad "move-aside"

echo "== tampering"
sh_in opsx-rt-dst 'f=$(ls /root/pkg/parts/files-opt-app/*.age | head -1); printf "\x00" | dd of="$f" bs=1 seek=300 count=1 conv=notrunc 2>/dev/null'
sh_in opsx-rt-dst "$R verify /root/pkg --pubkey /root/opsx-signing.pem" | grep -q "SHA-256 differs" && ok "a flipped byte is named" || bad "flipped byte"
sh_in opsx-rt-dst 'sed -i "s/opsx-rt-src/opsx-rt-evil/" /root/pkg/PACKAGE.json'
sh_in opsx-rt-dst "$R verify /root/pkg --pubkey /root/opsx-signing.pem" | grep -q "signature doesn't match" && ok "an edited index is detected" || bad "edited index"

echo "== a lab export without encryption, kept on the server (no store configured for it)"
sign_send() { # plan-file job -> last answer of prepare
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
plain_plan() { # job secrets-json recipients-json -> plan file
  python3 - "$W" "$1" "$2" "$3" <<'PY'
import json, sys, time
w, job, secrets, rec = sys.argv[1], sys.argv[2], json.loads(sys.argv[3]), json.loads(sys.argv[4])
plan = {"format": "opsx-plan/1", "kind": "export", "job": job, "host": "opsx-rt-src", "serverName": "opsx-rt-src", "encryption": "none",
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "expiresAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 3600)),
        "package": "opsx-recovery-opsx-rt-src-plain-" + job[:8], "recipients": rec, "keyFingerprints": [], "store": {"kind": "folder", "path": "/var/lib/opsx-recover/exports"},
        "partBytes": 1 << 20, "signingKeyPem": open(w + "/sign.pub.pem").read(), "signingKeyId": "test", "exclude": ["/opt/app/conf/app.env"], "secrets": secrets,
        "components": [{"name": "files-opt-app", "adapter": "files", "support": "generic", "paths": ["/opt/app"]}]}
open(w + "/plain-" + job + ".json", "w").write(json.dumps(plan, separators=(",", ":")))
PY
  echo "$W/plain-$1.json"
}
BAD=$(cat /proc/sys/kernel/random/uuid)
ans=$(sign_send "$(plain_plan "$BAD" '[{"class":"application","path":"/opt/app/conf/app.env","included":true,"why":"x"}]' '[]')" "$BAD")
echo "$ans" | grep -qi "no recipients and no secret" && ok "unencrypted with a secret: refused" || bad "secret in unencrypted plan: $ans"
BAD=$(cat /proc/sys/kernel/random/uuid)
ans=$(sign_send "$(plain_plan "$BAD" '[]' "[\"$(head -1 "$W/recipients")\"]")" "$BAD")
echo "$ans" | grep -qi "no recipients and no secret" && ok "unencrypted with recipients: refused (it's one or the other)" || bad "mixed plan: $ans"
PJOB=$(cat /proc/sys/kernel/random/uuid)
ans=$(sign_send "$(plain_plan "$PJOB" '[]' '[]')" "$PJOB")
echo "$ans" | grep -q '"prepared": *true\|"prepared":true' && ok "the server's own folder needs no store setting" || bad "plain plan: $ans"
started=$(call start "{\"job\":\"$PJOB\"}" || true)
for i in $(seq 1 60); do st=$(call status "{\"job\":\"$PJOB\"}"); s=$(echo "$st" | python3 -c 'import json,sys; print(json.load(sys.stdin)["state"])'); [ "$s" = running ] || [ "$s" = prepared ] || break; sleep 2; done
[ "$s" = done ] && ok "unencrypted export finished" || bad "plain export state $s: start said $started; status $st; $(docker exec opsx-rt-src tail -5 /var/lib/opsx-recover/jobs/$PJOB/job.log 2>&1)"
P=/var/lib/opsx-recover/exports/opsx-recovery-opsx-rt-src-plain-${PJOB:0:8}
sh_in opsx-rt-src "ls $P $P/parts/files-opt-app" > "$W/plain.ls"
grep -q '^APPLICATION.md$' "$W/plain.ls" && grep -q '^manifest.json$' "$W/plain.ls" && ! grep -q '\.age$' "$W/plain.ls" && ok "plain files, no .age anywhere" || bad "files: $(tr '\n' ' ' < "$W/plain.ls")"
sh_in opsx-rt-src "python3 -c 'import json;print(json.load(open(\"$P/PACKAGE.json\"))[\"encryption\"])'" | grep -qx none && ok "the index says: encryption none" || bad "index encryption"
sh_in opsx-rt-src "grep -c 'NOT ENCRYPTED' $P/APPLICATION.md" | grep -qx 1 && ok "APPLICATION.md warns it isn't encrypted" || bad "no warning"
sh_in opsx-rt-src "grep -q 'cat \"parts/files-opt-app/tar\"' $P/APPLICATION.md" && ok "and gives the commands without age" || bad "commands"
sh_in opsx-rt-src "mkdir -p /root/plain && cd $P && cat \"parts/files-opt-app/tar\".[0-9]* | zstd -d | tar -x -C /root/plain && ls /root/plain/opt/app/data | wc -l" | grep -qx 200 && ok "unpacked with cat, zstd and tar: all 200 files" || bad "plain unpack"
sh_in opsx-rt-src "stat -c %a /var/lib/opsx-recover/exports $P" | sort -u | grep -qx 700 && ok "root-only folders" || bad "permissions"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
