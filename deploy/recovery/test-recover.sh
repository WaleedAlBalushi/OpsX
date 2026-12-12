#!/usr/bin/env bash
# Local checks of the recovery agent (ADR-0016), without installing it: the wrapper's refusals and a read-only
# discovery of this machine with a temporary settings file and state folder. Run as a normal user (results are partial
# by design) or with sudo for the full picture. It changes nothing outside its temporary folder.
#   deploy/recovery/test-recover.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
pass=0 failed=0
ok() { echo "  ok   $*"; pass=$((pass + 1)); }
no() { echo "  FAIL $*"; failed=$((failed + 1)); }
decode() { python3 -c 'import sys,base64,zlib,json; l=[x for x in sys.stdin.read().splitlines() if x.startswith("OPSXRC1 ")]; print(json.dumps(json.loads(zlib.decompress(base64.b64decode(l[0][8:]))) if l else None))'; }

echo "Wrapper refusals"
for req in "rm -rf /" "discover e30;id" "discover e30 e30" "cat /etc/shadow" "discover e3/0"; do
  OPSX_RECOVER_HELPER=/nonexistent "$HERE/opsx-recover" "$req" >/dev/null 2>&1
  [ $? -eq 2 ] && ok "refuses: $req" || no "accepted: $req"
done
[ "$("$HERE/opsx-recover" uname -s)" = Linux ] && ok "uname -s" || no "uname -s"

echo "Helper"
printf 'ROOTS=/\nDENY=/mnt\n' > "$TMP/recovery.conf"
export OPSX_RECOVER_TEST=1 OPSX_RECOVER_CONF="$TMP/recovery.conf" OPSX_RECOVER_STATE="$TMP/state"
h() { python3 -I "$HERE/recover.py" "$@"; }
h start e30 >/dev/null 2>&1; [ $? -eq 2 ] && ok "export verbs refused in this version" || no "start accepted"
info=$(h info e30 | decode)
echo "$info" | grep -q '"opsx_recover": 1' && ok "info answers" || no "info: $info"
started=$(date +%s)
disc=$(h discover e30)
line_len=${#disc}
sum=$(echo "$disc" | decode)
echo "$sum" | python3 -c 'import sys,json; d=json.load(sys.stdin); assert d["host"]["os"]["family"]; assert "inventory" in d' && ok "discover answers in $(( $(date +%s) - started )) s (answer $line_len chars)" || no "discover: $(echo "$sum" | head -c 400)"
[ "$line_len" -le 24000 ] && ok "answer fits SSM's 24,000 characters" || no "answer is $line_len characters"
pages=$(echo "$sum" | python3 -c 'import sys,json; print(json.load(sys.stdin)["inventory"]["pages"])')
sha=$(echo "$sum" | python3 -c 'import sys,json; print(json.load(sys.stdin)["inventory"]["sha256"])')
: > "$TMP/blob.b64"
for ((i = 0; i < pages; i++)); do
  arg=$(python3 -c 'import sys,base64,json; print(base64.urlsafe_b64encode(json.dumps({"page":int(sys.argv[1]),"sha256":sys.argv[2]}).encode()).decode().rstrip("="))' "$i" "$sha")
  page=$(h inventory "$arg")
  [ ${#page} -le 24000 ] || no "page $i is ${#page} characters"
  echo "$page" | decode | python3 -c 'import sys,json; print(json.load(sys.stdin)["data"])' >> "$TMP/blob.b64"
done
python3 - "$TMP/blob.b64" "$sha" <<'EOF' && ok "full inventory: $pages page(s), checksum matches" || no "inventory pages don't reassemble"
import sys, base64, hashlib, zlib, json
blob = b"".join(base64.b64decode(l) for l in open(sys.argv[1]).read().split())
assert hashlib.sha256(blob).hexdigest() == sys.argv[2]
inv = json.loads(zlib.decompress(blob))
print("     os:", inv["host"]["os"]["pretty"], "| apps:", [a["name"] for a in inv["apps"]], "| unreadable:", len(inv["unreadable"]), "| took", inv["seconds"], "s")
EOF
# The agent's own key is the only one allowed here: OpsX seals secrets to it, and only its user may read it.
python3 - "$TMP/state" <<'EOF' && ok "no key material in the state folder or the inventory" || no "a private key reached the state folder"
import os, sys, zlib
found = []
for d, _, files in os.walk(sys.argv[1]):
    for f in files:
        data = open(os.path.join(d, f), "rb").read()
        if f.endswith(".z"): data = zlib.decompress(data)
        if b"PRIVATE KEY" in data and f != "agent-key.pem": found.append(f)
assert not found, found
EOF
[ "$(stat -c %a "$TMP/state/agent-key.pem")" = 600 ] && ok "the agent's own key is private" || no "agent-key.pem is readable by others"
echo "$pass passed, $failed failed"
[ "$failed" -eq 0 ]
