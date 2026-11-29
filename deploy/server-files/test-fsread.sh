#!/usr/bin/env bash
# Tests for the OpsX server file reader (ADR-0015) against a temp tree, as the current (non-root) user.
# Touches nothing outside the temp folder (it only reads / for the scope and protection checks).
set -u
cd "$(dirname "$0")"
HERE=$(pwd)
T=$(mktemp -d)
trap 'chmod -R u+rwx "$T" 2>/dev/null; rm -rf "$T"' EXIT
R="$T/root"
pass=0 fail=0
ok() { pass=$((pass + 1)); }
no() { fail=$((fail + 1)); echo "FAIL: $1"; }
[ "$(id -u)" != 0 ] || { echo "run as a normal user"; exit 1; }

mkdir -p "$R"/etc/app "$R"/home/alice/.ssh "$R"/home/alice/.aws "$R"/home/alice/.gnupg "$R"/var/log "$R"/opt/tool "$R"/denied "$R"/locked "$T/outside"
printf 'port = 8080\npassword = hunter2\napi_key: abc123\n# password = in a comment\nurl = postgres://app:s3cr3t@db:5432/x\n' > "$R/etc/app/app.conf"
printf '{"user": "app", "password": "p@ss", "nested": {"client_secret": "zz", "port": 5}}\n' > "$R/etc/app/settings.json"
printf 'DB_HOST=db\nDB_PASSWORD=topsecret\nexport API_TOKEN=tok\n' > "$R/opt/tool/.env"
printf '#!/bin/sh\necho hello\n' > "$R/opt/tool/run.sh"
printf -- '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----\n' > "$R/home/alice/.ssh/id_ed25519"
printf 'ssh-ed25519 AAAA alice\n' > "$R/home/alice/.ssh/id_ed25519.pub"
printf 'ssh-ed25519 AAAA bob\n' > "$R/home/alice/.ssh/authorized_keys"
printf '[default]\naws_secret_access_key = x\n' > "$R/home/alice/.aws/credentials"
printf 'mysql -p secret\n' > "$R/home/alice/.bash_history"
printf 'x\n' > "$R/home/alice/.gnupg/pubring.kbx"
printf 'k\n' > "$R/etc/app/server.key"
printf 'cert\n' > "$R/etc/app/server.pem"
printf '\x7fELF\x02\x01\x01' > "$R/opt/tool/binary"
printf 'a\n' > "$R/denied/x.txt"
printf 'no\n' > "$R/locked/x.txt"; chmod 000 "$R/locked/x.txt"; chmod 000 "$R/locked"
mkfifo "$R/opt/tool/pipe"
printf 'secret outside\n' > "$T/outside/s.txt"
ln -s "$T/outside" "$R/opt/escape"
ln -s "$R/etc/app/app.conf" "$R/opt/inside.conf"
for i in $(seq 1 20000); do echo "Nov 29 10:00:00 host app[1]: line $i"; done > "$R/var/log/app.log"

b64() { python3 -c 'import base64,sys; print(base64.urlsafe_b64encode(sys.argv[1].encode()).decode().rstrip("="))' "$1"; }
rel() { python3 -c 'import sys; print(sys.argv[1].lstrip("/"))' "$1"; }
run() { OPSX_FS_ROOTS="$R" OPSX_FS_DENY="$R/denied" python3 -I "$HERE/fsread.py" "$1" "$(b64 "$2")"; }
runall() { OPSX_FS_ROOTS="/" python3 -I "$HERE/fsread.py" "$1" "$(b64 "$2")"; }
dec() { python3 -c 'import base64,zlib,json,sys; l=sys.stdin.read().strip(); assert l.startswith("OPSXFS1 "), l; print(json.dumps(json.loads(zlib.decompress(base64.b64decode(l[8:])))))'; }
q() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
expect() { [ "$2" = "$3" ] && ok || no "$1: got [$2], want [$3]"; }
P() { rel "$R/$1"; }
refused() { local o c; o=$(run "$1" "$2"); c=$?; [ $c = 2 ] && echo "$o" | dec | grep -qE '"(refused|denied)"' && ok || no "refused $1 $2 (exit $c)"; }
ent() { echo "$1" | q "[e for e in d['entries'] if e['name']=='$2'][0]$3"; }

# info
j=$(run info '{}' | dec)
expect "info marker" "$(echo "$j" | q 'd["opsx_fsread"]')" "1"
expect "info deny has /proc" "$(echo "$j" | q '"/proc" in d["deny"]')" "True"

# listing: the way to the scope, then everything inside it with reasons
top=$(rel "$T")
j=$(run list "{\"path\":\"\"}" | dec)
expect "root shows only the way to the scope" "$(echo "$j" | q 'len(d["entries"])')" "1"
j=$(run list "{\"path\":\"$(P home/alice)\"}" | dec)
expect "hidden shown" "$(ent "$j" .bash_history '["name"]')" ".bash_history"
expect "history protected" "$(ent "$j" .bash_history '["why"]')" "protected (key, credential or history file)"
expect ".gnupg protected" "$(ent "$j" .gnupg '["why"]')" "protected folder (keys or secrets)"
j=$(run list "{\"path\":\"$(P home/alice/.ssh)\"}" | dec)
expect "private key protected" "$(ent "$j" id_ed25519 '["readable"]')" "False"
expect "public key readable" "$(ent "$j" id_ed25519.pub '["readable"]')" "True"
expect "authorized_keys readable" "$(ent "$j" authorized_keys '["readable"]')" "True"
j=$(run list "{\"path\":\"$(P opt/tool)\"}" | dec)
expect "fifo never opened" "$(ent "$j" pipe '["readable"]')" "False"
expect "owner shown" "$(ent "$j" run.sh '["owner"]')" "$(id -un)"
j=$(run list "{\"path\":\"$(P opt)\"}" | dec)
expect "escaping link locked" "$(ent "$j" escape '["why"]')" "points outside the reader's scope"
expect "link target shown" "$(ent "$j" inside.conf '["target"]')" "$R/etc/app/app.conf"
j=$(run list "{\"path\":\"$(rel "$R")\"}" | dec)
expect "denied folder locked" "$(ent "$j" denied '["why"]')" "outside the reader's scope"
expect "permission denied marked" "$(ent "$j" locked '["why"]')" "permission denied"
expect "hidden off" "$(OPSX_FS_ROOTS="$R" OPSX_FS_HIDDEN=no python3 -I "$HERE/fsread.py" list "$(b64 "{\"path\":\"$(P home/alice)\"}")" | dec | q 'd["hiddenNotShown"] > 0 and not any(e["name"].startswith(".") for e in d["entries"])')" "True"

# refusals
refused read "{\"path\":\"$(P home/alice/.ssh/id_ed25519)\"}"
refused read "{\"path\":\"$(P home/alice/.aws/credentials)\"}"
refused read "{\"path\":\"$(P home/alice/.bash_history)\"}"
refused read "{\"path\":\"$(P etc/app/server.key)\"}"
refused read "{\"path\":\"$(P etc/app/server.pem)\"}"
refused list "{\"path\":\"$(P home/alice/.gnupg)\"}"
refused read "{\"path\":\"$(P denied/x.txt)\"}"
refused list "{\"path\":\"$(P denied)\"}"
refused read "{\"path\":\"$(P opt/escape/s.txt)\"}"
refused list "{\"path\":\"$(P opt/escape)\"}"
refused read "{\"path\":\"$(P opt/tool/pipe)\"}"
refused read "{\"path\":\"$(P locked/x.txt)\"}"
refused list "{\"path\":\"$(P locked)\"}"
refused read "{\"path\":\"$(P etc/../../outside/s.txt)\"}"
refused read '{"path":"etc/passwd"}'
refused find '{"q":"a"}'
o=$(runall read '{"path":"etc/shadow"}'); [ $? = 2 ] && ok || no "/etc/shadow refused"
o=$(runall list '{"path":"proc"}'); [ $? = 2 ] && echo "$o" | dec | grep -q '/proc is excluded' && ok || no "/proc excluded"
o=$(runall read '{"path":"proc/self/environ"}'); [ $? = 2 ] && ok || no "/proc/self/environ refused"
o=$(OPSX_FS_ROOTS="$R" python3 -I "$HERE/fsread.py" shell e30); [ $? = 2 ] && ok || no "unknown verb refused"

# secrets hidden on the server, in every common format
t=$(run read "{\"path\":\"$(P etc/app/app.conf)\"}" | dec | q 'd["text"]')
for s in hunter2 abc123 s3cr3t; do echo "$t" | grep -q "$s" && no "$s leaked" || ok; done
echo "$t" | grep -q 'port = 8080' && ok || no "plain setting kept"
echo "$t" | grep -q '# password = in a comment' && ok || no "comment kept"
echo "$t" | grep -q 'postgres://app:\*\*\*\*\*\*\*\*@db' && ok || no "URL credentials hidden, URL kept"
t=$(run read "{\"path\":\"$(P etc/app/settings.json)\"}" | dec | q 'd["text"]')
echo "$t" | grep -qE 'p@ss|"zz"' && no "JSON secret leaked" || ok
echo "$t" | grep -q '"port": 5' && ok || no "JSON plain kept"
t=$(run read "{\"path\":\"$(P opt/tool/.env)\"}" | dec | q 'd["text"]')
echo "$t" | grep -qE 'topsecret|=tok' && no ".env secret leaked" || ok
echo "$t" | grep -q 'DB_HOST=db' && ok || no ".env plain kept"
j=$(run read "{\"path\":\"$(P opt/tool/binary)\"}" | dec)
expect "binary metadata only" "$(echo "$j" | q 'd["binary"] and d["text"]==""')" "True"
expect "magic" "$(echo "$j" | q 'd["magic"]')" "ELF executable or library"
expect "link inside reads" "$(run read "{\"path\":\"$(P opt/inside.conf)\"}" | dec | q '"port = 8080" in d["text"]')" "True"

# big log: tail fits the budget, whole lines, ends at the end
o=$(run read "{\"path\":\"$(P var/log/app.log)\",\"from\":\"end\"}")
[ ${#o} -le 22000 ] && ok || no "over budget (${#o})"
j=$(echo "$o" | dec)
expect "tail ends at size" "$(echo "$j" | q 'd["end"]==d["size"]')" "True"
expect "tail last line" "$(echo "$j" | q 'd["text"].rstrip().split(chr(10))[-1]')" "Nov 29 10:00:00 host app[1]: line 20000"

# search: under a folder, skips protected/denied, doesn't follow links
j=$(run find "{\"q\":\"app\",\"under\":\"$(P etc)\"}" | dec)
expect "find under" "$(echo "$j" | q 'sorted(h["path"].split("/")[-1] for h in d["hits"])')" "['app', 'app.conf']"
j=$(run find "{\"q\":\"id_ed25519\",\"under\":\"$(rel "$R")\"}" | dec)
expect "find skips private key" "$(echo "$j" | q '[h["path"].split("/")[-1] for h in d["hits"]]')" "['id_ed25519.pub']"
j=$(run find "{\"q\":\"s.txt\",\"under\":\"$(rel "$R")\"}" | dec)
expect "find doesn't follow links out" "$(echo "$j" | q 'len(d["hits"])')" "0"
expect "find counts denied folders" "$(echo "$j" | q 'd["deniedFolders"] >= 1')" "True"

# entry point
ep() { OPSX_FSREAD_CONF="$T/none" OPSX_FSREAD_HELPER="$HERE/fsread.py" bash "$HERE/opsx-fsread" "$@" >/dev/null 2>&1; echo $?; }
expect "ep uname" "$(OPSX_FSREAD_CONF="$T/none" bash "$HERE/opsx-fsread" uname -s)" "Linux"
expect "ep unknown verb" "$(ep cat /etc/shadow)" "2"
expect "ep shell chars" "$(ep list 'e30;id')" "2"
expect "ep three words" "$(ep list e30 e30)" "2"
expect "ep not set up" "$(ep list e30)" "3"
printf 'ROOTS=/\n' > "$T/fs.conf"
expect "ep refuses another user" "$(OPSX_FSREAD_CONF="$T/fs.conf" OPSX_FSREAD_HELPER="$HERE/fsread.py" bash "$HERE/opsx-fsread" list e30 >/dev/null 2>&1; echo $?)" "2"
printf 'ROOTS=/;id\n' > "$T/bad.conf"
expect "ep unsafe conf value" "$(OPSX_FSREAD_CONF="$T/bad.conf" OPSX_FSREAD_HELPER="$HERE/fsread.py" bash "$HERE/opsx-fsread" list e30 >/dev/null 2>&1; echo $?)" "2"
expect "ep ssh injection" "$(SSH_ORIGINAL_COMMAND="list e30 && id" OPSX_FSREAD_CONF="$T/fs.conf" bash "$HERE/opsx-fsread" >/dev/null 2>&1; echo $?)" "2"

echo "fsread: $pass passed, $fail failed"
[ "$fail" = 0 ]
