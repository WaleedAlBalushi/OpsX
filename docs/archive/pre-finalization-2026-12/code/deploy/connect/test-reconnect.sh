#!/usr/bin/env bash
# Running the connection command again on a Linux server OpsX connected before (update and repair), with the real script
# and the real installers in a throwaway Ubuntu container. Nothing outside that container and one temporary folder.
#   deploy/connect/test-reconnect.sh
# 1. first run: the full questions, agents and SSH access installed
# 2. a new command, nothing changed: no question, nothing installed, OpsX's SSH key left as it is
# 3. an older agent file: one question, only that agent updated, the SSH key still the same
# 4. OpsX's key is gone from the server: repaired with the new command's key
# 5. --change: every question again
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
W=$(mktemp -d /tmp/opsx-reconnect.XXXXXX)
C=opsx-reconnect
PASS=0 FAIL=0
ok() { echo "  PASS $*"; PASS=$((PASS + 1)); }
bad() { echo "  FAIL $*"; FAIL=$((FAIL + 1)); }
cleanup() { docker rm -f $C >/dev/null 2>&1 || true; rm -rf "$W"; }
trap cleanup EXIT
in_c() { docker exec -i $C bash -c "$1"; }

echo "== a throwaway server"
docker rm -f $C >/dev/null 2>&1 || true
docker run -d --name $C --hostname reconnect-test ubuntu:24.04 sleep infinity >/dev/null
in_c 'export DEBIAN_FRONTEND=noninteractive; apt-get update -qq && apt-get install -y -qq python3 openssh-server sudo age zstd openssl >/dev/null && mkdir -p /run/sshd && echo ready'

echo "== the script and agents, as the bundle carries them"
mkdir -p "$W/b/agents"
python3 - "$ROOT/deploy" "$W/b" <<'PY'
import pathlib, shutil, sys
sys.path.insert(0, sys.argv[1] + "/connect")
import bundle
for name, src in bundle.FILES.items():
    shutil.copy(pathlib.Path(sys.argv[1], src), pathlib.Path(sys.argv[2], name))
PY
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$W/session.pem" 2>/dev/null
DER=$(openssl pkey -in "$W/session.pem" -pubout -outform DER | base64 -w0)
ssh-keygen -q -t ed25519 -N '' -f "$W/k1" -C opsx; ssh-keygen -q -t ed25519 -N '' -f "$W/k2" -C opsx
cat > "$W/driver.py" <<'PY'
import json, os, pty, select, sys, time
steps = json.loads(os.environ["ANSWERS"])
pid, fd = pty.fork()
if pid == 0:
    os.execvp(sys.argv[1], sys.argv[1:])
out, asked, mark, end = "", [], 0, time.time() + 300
while time.time() < end:
    try:
        if select.select([fd], [], [], 0.2)[0]:
            out += os.read(fd, 65536).decode("utf-8", "replace")
    except OSError:
        break
    new = out[mark:]
    at = next((i for i, (q, _) in enumerate(steps) if q in new), None)
    if at is not None:
        q, a = steps.pop(at)
        asked.append(q)
        mark = len(out)
        os.write(fd, (a + "\n").encode())
    elif "[y/N]" in new or "[Y/n]" in new or "(Enter = " in new:
        print(out); print("UNEXPECTED QUESTION"); os.kill(pid, 9); sys.exit(9)
print(out)
print("ASKED " + json.dumps(asked))
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
PY
docker cp "$W/b" $C:/root/opsx-connect
docker cp "$W/driver.py" $C:/root/driver.py

# params.json as OpsX writes it, for a new command (session) with SSH key $1 and the servers OpsX knows ($2).
params() {
  python3 - "$DER" "$(cat "$1.pub")" "$2" > "$W/params.json" <<'PY'
import json, sys, time, uuid
print(json.dumps({"tag": "test", "session": str(uuid.uuid4()), "principal": None, "host": None, "known": [], "linked": [], "der": sys.argv[1],
                  "ssh": sys.argv[2], "ext": "x", "token": "t" * 43, "exp": int(time.time()) + 3600, "sign": "", "stores": [], "servers": json.loads(sys.argv[3]), "envs": {}}))
PY
  docker cp "$W/params.json" $C:/root/opsx-connect/params.json
}
run() { # answers-json [args] -> output
  docker exec -e ANSWERS="$1" $C python3 /root/driver.py python3 /root/opsx-connect/connect.py "${@:2}" || true
}
line_of() { python3 -c 'import base64,gzip,json,re,sys; m=re.search(r"OPSXHOST1\.([A-Za-z0-9_-]+)\.",sys.stdin.read()); b=m.group(1); print(json.dumps(json.loads(gzip.decompress(base64.urlsafe_b64decode(b+"="*(-len(b)%4))))))'; }
fp_of() { python3 -c 'import base64,hashlib,sys; print(base64.b64encode(hashlib.sha256(base64.b64decode(open(sys.argv[1]).read().split()[1])).digest()).decode()[:16])' "$1"; }
keys_sum() { in_c 'cat /home/opsx-recover/.ssh/authorized_keys /home/opsx-fsread/.ssh/authorized_keys 2>/dev/null | sha256sum | cut -c1-16'; }

echo "== 1. first run: OpsX doesn't know this server"
params "$W/k1" '[]'
OUT=$(run '[["Continue?","y"],["the strictest)","lab"]]')
echo "$OUT" | grep -q 'ASKED \["Continue?", "the strictest)"\]' && ok "asked: continue, environment" || bad "first run questions: $(echo "$OUT" | tail -5)"
in_c 'grep -q "$(cut -d" " -f2 /dev/stdin)" /home/opsx-recover/.ssh/authorized_keys' < "$W/k1.pub" && ok "OpsX's key is on the server" || bad "key 1 not installed"
L=$(echo "$OUT" | line_of)
[ "$(echo "$L" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("update"), d["env"])')" = "None lab" ] && ok "the line: a new connection, environment lab" || bad "line: $L"
HOSTFPS=$(in_c 'for f in /etc/ssh/ssh_host_*_key.pub; do cut -d" " -f2 "$f"; done' | python3 -c 'import base64,hashlib,json,sys; print(json.dumps([base64.b64encode(hashlib.sha256(base64.b64decode(l.strip())).digest()).decode().rstrip("=")[:16] for l in sys.stdin if l.strip()]))')
K1=$(fp_of "$W/k1.pub")
KNOWN="[[null, $HOSTFPS, \"l\", 4, \"$K1\"]]"
SUM1=$(keys_sum)

echo "== 2. a new command, nothing changed"
params "$W/k2" "$KNOWN"
OUT=$(run '[]')
echo "$OUT" | grep -q "OpsX knows this server already (environment lab)" && ok "recognised by its host key" || bad "not recognised: $(echo "$OUT" | head -5)"
echo "$OUT" | grep -q 'ASKED \[\]' && ok "no question" || bad "asked something: $(echo "$OUT" | tail -3)"
echo "$OUT" | grep -q "Nothing needs changing here." && ok "nothing to change" || bad "plan: $(echo "$OUT" | grep -A3 'To change')"
[ "$(keys_sum)" = "$SUM1" ] && ok "OpsX's SSH key left as it was" || bad "SSH keys changed"
[ "$(echo "$OUT" | line_of | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["update"], d["sshKept"], d["env"])')" = "True True lab" ] && ok "the line says: update, key kept" || bad "line"

echo "== 3. an older agent file"
in_c 'echo "# older" >> /usr/local/lib/opsx/recover.py'
OUT=$(run '[["Apply these changes?","y"]]')
echo "$OUT" | grep -q "Discovery and backup agent: older files → this version" && ok "the plan names only the agent" || bad "plan: $(echo "$OUT" | grep -A4 'To change')"
echo "$OUT" | grep -q 'Up to date: File reader, SSH access (OpsX' && ok "the rest is up to date" || bad "up to date list"
echo "$OUT" | grep -q 'ASKED \["Apply these changes?"\]' && ok "one question" || bad "questions: $(echo "$OUT" | grep ASKED)"
in_c 'cmp -s /usr/local/lib/opsx/recover.py /root/opsx-connect/agents/recover.py' && ok "agent updated to the bundle's" || bad "agent not updated"
echo "$OUT" | grep -q "Checked: everything is current." && ok "checked again afterwards" || bad "no check"
[ "$(keys_sum)" = "$SUM1" ] && ok "SSH key still the same" || bad "SSH keys changed"

echo "== 4. OpsX's key is gone from the server"
params "$W/k2" "[[null, $HOSTFPS, \"l\", 4, \"AAAAAAAAAAAAAAAA\"]]"
OUT=$(run '[["Apply these changes?","y"]]')
echo "$OUT" | grep -q "OpsX's key isn't on this server" && ok "the plan says why" || bad "plan: $(echo "$OUT" | grep -A4 'To change')"
in_c 'grep -q "$(cut -d" " -f2 /dev/stdin)" /home/opsx-fsread/.ssh/authorized_keys' < "$W/k2.pub" && ok "the new key is in place" || bad "key 2 not installed"
[ "$(echo "$OUT" | line_of | python3 -c 'import json,sys; print(json.load(sys.stdin)["sshKept"])')" = "False" ] && ok "the line tells OpsX to switch keys" || bad "line"

echo "== 5. --change asks again"
OUT=$(run '[["Continue?","n"]]' --change)
echo "$OUT" | grep -q "Nothing was changed." && ok "--change: the full questions" || bad "--change: $(echo "$OUT" | tail -3)"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
