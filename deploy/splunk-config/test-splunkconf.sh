#!/usr/bin/env bash
# Tests for the OpsX Splunk configuration reader (ADR-0014) against a fake SPLUNK_HOME in a temp folder.
# Runs the helper with the system python3 and the entry point's request checks. Touches nothing outside the temp folder.
set -u
cd "$(dirname "$0")"
HERE=$(pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
H="$T/splunk"
pass=0 fail=0
ok() { pass=$((pass + 1)); }
no() { fail=$((fail + 1)); echo "FAIL: $1"; }

mkdir -p "$H"/etc/system/{local,default,bin} "$H"/etc/apps/search/{local,default,auth} "$H"/etc/apps/search/lookups \
  "$H"/etc/auth "$H"/var/log/splunk "$H"/var/lib/splunk/defaultdb "$H"/bin "$H"/etc/apps/.git "$T/outside"
printf 'VERSION=9.4.1\nBUILD=abc\n' > "$H/etc/splunk.version"
printf '[default]\nhost = lab01\n' > "$H/etc/system/default/inputs.conf"
printf '[monitor:///var/log/app.log]\nindex = app\nsourcetype = app\n' > "$H/etc/system/local/inputs.conf"
cat > "$H/etc/system/local/server.conf" <<'EOF'
[general]
serverName = lab01
pass4SymmKey = $7$abcdefghijklmnop==
[sslConfig]
sslPassword = hunter2
# password = in a comment stays
[clustering]
mode = manager
EOF
cat > "$H/etc/apps/search/local/outputs.conf" <<'EOF'
[tcpout:x]
server = 10.0.0.1:9997
token = abc123secret
clientCert = /opt/splunk/etc/auth/client.pem
-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEA
-----END RSA PRIVATE KEY-----
after = visible
EOF
printf 'secret\n' > "$H/etc/auth/splunk.secret"
printf 'x\n' > "$H/etc/apps/search/auth/inside.conf"
printf '[credential::x:]\npassword = $7$zzzzzzzzzz\n' > "$H/etc/apps/search/local/passwords.conf"
printf 'a,b\n1,2\n' > "$H/etc/apps/search/lookups/users.csv"
printf 'root:x:0:0\n' > "$T/outside/passwd.conf"
ln -s "$T/outside" "$H/etc/apps/escape"
ln -s "$T/outside/passwd.conf" "$H/etc/system/local/link.conf"
ln -s "$H/etc/auth/splunk.secret" "$H/etc/apps/search/local/sneaky.conf"
ln -s "$H/etc/apps/search/auth/inside.conf" "$H/etc/apps/search/local/viaauth.conf"
ln -s "$H/etc/system/default/inputs.conf" "$H/etc/apps/search/local/fine.conf"
printf 'bin\0ary' > "$H/etc/system/local/blob.conf"
for i in $(seq 1 20000); do echo "04-01-2026 10:00:00.000 +0000 INFO  Metrics - line $i"; done > "$H/var/log/splunk/splunkd.log"
cat > "$H/bin/splunk" <<EOF
#!/bin/sh
# fake btool: prints what "splunk btool inputs list --debug" prints
[ "\$1" = btool ] || exit 9
echo "$H/etc/system/local/inputs.conf   [monitor:///var/log/app.log]"
echo "$H/etc/system/local/inputs.conf   index = app"
echo "$H/etc/system/default/inputs.conf host = lab01"
echo "$H/etc/system/local/inputs.conf   password = plain"
echo "$H/etc/system/default/inputs.conf [default]"
echo "$H/etc/system/default/inputs.conf host = lab01"
echo "args: \$*" >&2
EOF
chmod +x "$H/bin/splunk"

b64() { python3 -c 'import base64,sys; print(base64.urlsafe_b64encode(sys.argv[1].encode()).decode().rstrip("="))' "$1"; }
run() { OPSX_SPLUNK_HOME="$H" python3 "$HERE/splunkconf.py" "$1" "$(b64 "$2")"; }
dec() { python3 -c 'import base64,zlib,json,sys; l=sys.stdin.read().strip(); assert l.startswith("OPSXCONF1 "), l; print(json.dumps(json.loads(zlib.decompress(base64.b64decode(l[10:])))))'; }
q() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
expect() { local name="$1" got="$2" want="$3"; [ "$got" = "$want" ] && ok || no "$name: got [$got], want [$want]"; }
refused() { local out code; out=$(run "$1" "$2"); code=$?; [ $code = 2 ] && echo "$out" | dec | grep -q '"refused"' && ok || no "refused $1 $2 (exit $code)"; }

# info
j=$(run info '{}' | dec)
expect "info version" "$(echo "$j" | q 'd["version"]')" "9.4.1"
expect "info marker" "$(echo "$j" | q 'd["opsx_splunkconf"]')" "1"

# listing the top shows only the way to allowed places
j=$(run list '{"path":""}' | dec)
expect "top" "$(echo "$j" | q '",".join(e["name"] for e in d["entries"])')" "etc,var"
j=$(run list '{"path":"etc"}' | dec)
expect "etc" "$(echo "$j" | q '",".join(e["name"] for e in d["entries"])')" "apps,system,splunk.version"
j=$(run list '{"path":"etc/system"}' | dec)
expect "etc/system hides bin" "$(echo "$j" | q '",".join(e["name"] for e in d["entries"])')" "default,local"
j=$(run list '{"path":"var"}' | dec)
expect "var hides lib" "$(echo "$j" | q '",".join(e["name"] for e in d["entries"])')" "log"
j=$(run list '{"path":"etc/apps"}' | dec)
expect "escape link" "$(echo "$j" | q '[e for e in d["entries"] if e["name"]=="escape"][0]["readable"]')" "False"
expect ".git protected" "$(echo "$j" | q '[e for e in d["entries"] if e["name"]==".git"][0]["why"]')" "protected folder"
j=$(run list '{"path":"etc/apps/search/local"}' | dec)
expect "passwords.conf locked" "$(echo "$j" | q '[e for e in d["entries"] if e["name"]=="passwords.conf"][0]["why"]')" "may hold secrets"
expect "link into auth locked" "$(echo "$j" | q '[e for e in d["entries"] if e["name"]=="viaauth.conf"][0]["readable"]')" "False"
expect "link to secret locked" "$(echo "$j" | q '[e for e in d["entries"] if e["name"]=="sneaky.conf"][0]["readable"]')" "False"
expect "link inside ok" "$(echo "$j" | q '[e for e in d["entries"] if e["name"]=="fine.conf"][0]["readable"]')" "True"
j=$(run list '{"path":"etc/apps/search/lookups"}' | dec)
expect "csv not shown" "$(echo "$j" | q 'd["entries"][0]["why"]')" "file type not shown"

# refusals
refused list '{"path":"etc/auth"}'
refused read '{"path":"etc/auth/splunk.secret"}'
refused read '{"path":"etc/apps/../auth/splunk.secret"}'
refused read '{"path":"/etc/passwd"}'
refused read '{"path":"etc/apps/escape/passwd.conf"}'
refused list '{"path":"etc/apps/escape"}'
refused read '{"path":"etc/system/local/link.conf"}'
refused read '{"path":"etc/apps/search/local/sneaky.conf"}'
refused read '{"path":"etc/apps/search/local/viaauth.conf"}'
refused read '{"path":"etc/apps/search/local/passwords.conf"}'
refused read '{"path":"etc/apps/search/auth/inside.conf"}'
refused read '{"path":"etc/apps/search/lookups/users.csv"}'
refused list '{"path":"etc/apps/search/auth"}'
refused list '{"path":"var/lib/splunk"}'
refused read '{"path":"etc/system/bin/x.conf"}'
refused btool '{"conf":"inputs; rm -rf /"}'
refused btool '{"conf":"inputs","stanza":"--app=x"}'
refused find '{"q":"a"}'
out=$(OPSX_SPLUNK_HOME="$H" python3 "$HERE/splunkconf.py" read 'not!base64'); [ $? = 2 ] && ok || no "bad base64 refused"
out=$(OPSX_SPLUNK_HOME="$H" python3 "$HERE/splunkconf.py" shell e30); [ $? = 2 ] && ok || no "unknown verb refused"

# reading hides secrets on the server
j=$(run read '{"path":"etc/system/local/server.conf"}' | dec)
t=$(echo "$j" | q 'd["text"]')
echo "$t" | grep -q 'hunter2' && no "sslPassword leaked" || ok
echo "$t" | grep -q 'abcdefghijklmnop' && no "pass4SymmKey leaked" || ok
echo "$t" | grep -q 'serverName = lab01' && ok || no "plain setting kept"
echo "$t" | grep -q '# password = in a comment stays' && ok || no "comment kept"
expect "hidden count" "$(echo "$j" | q 'd["hidden"]')" "2"
t=$(run read '{"path":"etc/apps/search/local/outputs.conf"}' | dec | q 'd["text"]')
echo "$t" | grep -q 'abc123secret' && no "token leaked" || ok
echo "$t" | grep -q 'MIIEowIBAAKCAQEA' && no "private key leaked" || ok
echo "$t" | grep -q 'after = visible' && ok || no "line after the key block kept"
echo "$t" | grep -q 'clientCert = /opt/splunk/etc/auth/client.pem' && ok || no "path to a cert is not a secret"
expect "binary" "$(run read '{"path":"etc/system/local/blob.conf"}' | dec | q 'd["binary"]')" "True"
expect "link inside reads" "$(run read '{"path":"etc/apps/search/local/fine.conf"}' | dec | q 'd["text"].strip()')" "[default]
host = lab01"

# big log: the tail fits the output budget, starts on a whole line and ends at the end of the file
out=$(run read '{"path":"var/log/splunk/splunkd.log","from":"end"}')
[ ${#out} -le 22000 ] && ok || no "output over budget (${#out})"
j=$(echo "$out" | dec)
expect "tail ends at size" "$(echo "$j" | q 'd["end"]==d["size"]')" "True"
expect "tail first line whole" "$(echo "$j" | q 'd["text"].split(chr(10))[0].startswith("04-01-2026")')" "True"
expect "tail last line" "$(echo "$j" | q 'd["text"].rstrip().split(chr(10))[-1]')" "04-01-2026 10:00:00.000 +0000 INFO  Metrics - line 20000"
expect "truncated" "$(echo "$j" | q 'd["truncated"]')" "True"
j=$(run read '{"path":"var/log/splunk/splunkd.log","offset":0}' | dec)
expect "head starts at 0" "$(echo "$j" | q 'd["offset"]')" "0"
expect "head ends on a line" "$(echo "$j" | q 'd["text"].endswith(chr(10))')" "True"

# Splunk's own .spec files (setting explanations) are readable in etc/system/README
mkdir -p "$H/etc/system/README"
printf '[default]\nhost = <string>\n* The host of the events.\n' > "$H/etc/system/README/inputs.conf.spec"
expect "spec readable" "$(run read '{"path":"etc/system/README/inputs.conf.spec"}' | dec | q '"The host of the events" in d["text"]')" "True"
expect "etc/system lists README" "$(run list '{"path":"etc/system"}' | dec | q '",".join(e["name"] for e in d["entries"])')" "default,local,README"

# stat of several files: each answered or refused on its own
j=$(run stat '{"paths":["etc/system/local/inputs.conf","etc/auth/splunk.secret"]}' | dec)
expect "stat many ok" "$(echo "$j" | q 'd["files"][0]["path"]')" "etc/system/local/inputs.conf"
expect "stat many refused" "$(echo "$j" | q 'd["files"][1]["error"]')" "outside the allowed Splunk locations"

# search
j=$(run find '{"q":"inputs.conf"}' | dec)
expect "find" "$(echo "$j" | q '",".join(sorted(h["path"] for h in d["hits"]))')" "etc/system/README/inputs.conf.spec,etc/system/default/inputs.conf,etc/system/local/inputs.conf"
j=$(run find '{"q":"secret"}' | dec)
expect "find skips protected" "$(echo "$j" | q 'len(d["hits"])')" "0"
j=$(run find '{"q":"passwd"}' | dec)
expect "find skips links outside" "$(echo "$j" | q 'len(d["hits"])')" "0"

# btool
j=$(run btool '{"conf":"inputs"}' | dec)
expect "btool stanzas" "$(echo "$j" | q '",".join(s["name"] for s in d["stanzas"])')" "monitor:///var/log/app.log,default"
expect "btool source file" "$(echo "$j" | q 'd["files"][d["stanzas"][0]["settings"][1][2]]')" "etc/system/default/inputs.conf"
expect "btool hides secrets" "$(echo "$j" | q 'd["stanzas"][0]["settings"][2][1]')" "********"
expect "btool args" "$(echo "$j" | q 'd["stderr"].strip()')" "args: btool inputs list --debug"
j=$(run btool '{"conf":"inputs","stanza":"default","app":"search"}' | dec)
expect "btool stanza+app args" "$(echo "$j" | q 'd["stderr"].strip()')" "args: btool inputs list default --debug --app=search"

# ---- P4.4 writes: only with OPSX_CONF_WRITE=1, only local .conf files, approved hash, backup, atomic, restore ----
W() { OPSX_CONF_WRITE=1 OPSX_SPLUNK_HOME="$H" python3 "$HERE/splunkconf.py" "$1" "$(b64 "$2")"; }
sha() { python3 -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"; }
pack() { python3 -c 'import base64,zlib,sys; print(base64.b64encode(zlib.compress(sys.argv[1].encode(),9)).decode())' "$1"; }
txtsha() { python3 -c 'import hashlib,sys; print(hashlib.sha256(sys.argv[1].encode()).hexdigest())' "$1"; }
OP1=11111111-2222-4333-8444-555555555555
OP2=11111111-2222-4333-8444-666666666666
NEW=$'[monitor:///var/log/app.log]\nindex = app2\nsourcetype = app\n'
BEFORE=$(sha "$H/etc/system/local/inputs.conf")
expect "read gives sha256" "$(run read '{"path":"etc/system/local/inputs.conf"}' | dec | q 'd["sha256"]')" "$BEFORE"
expect "stat gives sha256" "$(run stat '{"path":"etc/system/local/inputs.conf"}' | dec | q 'd["sha256"]')" "$BEFORE"
expect "stat absent editable" "$(run stat '{"path":"etc/apps/search/local/indexes.conf"}' | dec | q 'd["absent"]')" "True"
out=$(OPSX_SPLUNK_HOME="$H" python3 "$HERE/splunkconf.py" stage "$(b64 "{\"op\":\"$OP1\",\"i\":0,\"n\":1,\"data\":\"$(pack "$NEW")\"}")"); [ $? = 2 ] && ok || no "stage without the write flag refused"
W stage "{\"op\":\"$OP1\",\"i\":0,\"n\":1,\"data\":\"$(pack "$NEW")\"}" >/dev/null
o=$(W apply "{\"op\":\"$OP1\",\"path\":\"etc/system/local/inputs.conf\",\"n\":1,\"sha\":\"$(txtsha "$NEW")\",\"expect\":\"deadbeef\"}"); [ $? = 2 ] && ok || no "apply with a stale hash refused"
expect "stale hash left the file alone" "$(sha "$H/etc/system/local/inputs.conf")" "$BEFORE"
o=$(W apply "{\"op\":\"$OP1\",\"path\":\"etc/system/default/inputs.conf\",\"n\":1,\"sha\":\"$(txtsha "$NEW")\",\"expect\":\"x\"}"); [ $? = 2 ] && ok || no "apply to default refused"
o=$(W apply "{\"op\":\"$OP1\",\"path\":\"etc/system/local/inputs.conf\",\"n\":1,\"sha\":\"0000\",\"expect\":\"$BEFORE\"}"); [ $? = 2 ] && ok || no "apply with a wrong content hash refused"
j=$(W apply "{\"op\":\"$OP1\",\"path\":\"etc/system/local/inputs.conf\",\"n\":1,\"sha\":\"$(txtsha "$NEW")\",\"expect\":\"$BEFORE\"}" | dec)
expect "apply ok" "$(echo "$j" | q 'd["ok"]')" "True"
expect "apply wrote it" "$(cat "$H/etc/system/local/inputs.conf")" "$(printf '%s' "$NEW" | sed '$!b')"
expect "backup kept" "$(sha "$H/var/opsx/backups/$OP1/file")" "$BEFORE"
o=$(W apply "{\"op\":\"$OP1\",\"path\":\"etc/system/local/inputs.conf\",\"n\":1,\"sha\":\"$(txtsha "$NEW")\",\"expect\":\"$(txtsha "$NEW")\"}"); [ $? = 2 ] && ok || no "apply twice refused"
ls -a "$H/etc/system/local" | grep -q 'opsx-.*tmp' && no "temp file left" || ok
# restore: refused when the file changed after OpsX wrote it; works when it hasn't
AFTER=$(sha "$H/etc/system/local/inputs.conf")
cp "$H/etc/system/local/inputs.conf" "$T/keep"; echo "# hand edit" >> "$H/etc/system/local/inputs.conf"
o=$(W restore "{\"op\":\"$OP1\",\"path\":\"etc/system/local/inputs.conf\",\"expect\":\"$AFTER\"}"); [ $? = 2 ] && ok || no "restore after a hand edit refused"
cp "$T/keep" "$H/etc/system/local/inputs.conf"
j=$(W restore "{\"op\":\"$OP1\",\"path\":\"etc/system/local/inputs.conf\",\"expect\":\"$AFTER\"}" | dec)
expect "restore ok" "$(echo "$j" | q 'd["ok"]')" "True"
expect "restored content" "$(sha "$H/etc/system/local/inputs.conf")" "$BEFORE"
# a new file in an app's local folder (created), then rolled back = removed
NEWF=$'[app]\nfrozenTimePeriodInSecs = 86400\n'
W stage "{\"op\":\"$OP2\",\"i\":0,\"n\":1,\"data\":\"$(pack "$NEWF")\"}" >/dev/null
mkdir -p "$H/etc/apps/newapp"
j=$(W apply "{\"op\":\"$OP2\",\"path\":\"etc/apps/newapp/local/indexes.conf\",\"n\":1,\"sha\":\"$(txtsha "$NEWF")\",\"expect\":\"absent\"}" | dec)
expect "new file ok" "$(echo "$j" | q 'd["ok"] and d["made_dir"] and not d["existed"]')" "True"
expect "new file mode" "$(stat -c %a "$H/etc/apps/newapp/local/indexes.conf")" "600"
j=$(W restore "{\"op\":\"$OP2\",\"path\":\"etc/apps/newapp/local/indexes.conf\",\"expect\":\"$(txtsha "$NEWF")\"}" | dec)
expect "rollback of a new file removes it" "$(echo "$j" | q 'd["restored"]')" "absent"
# refusals: hidden marker, links, passwords.conf, unknown app, damaged chunk
OP3=11111111-2222-4333-8444-777777777777
BAD=$'[x]\npass4SymmKey = ********\n'
W stage "{\"op\":\"$OP3\",\"i\":0,\"n\":1,\"data\":\"$(pack "$BAD")\"}" >/dev/null
o=$(W apply "{\"op\":\"$OP3\",\"path\":\"etc/system/local/server.conf\",\"n\":1,\"sha\":\"$(txtsha "$BAD")\",\"expect\":\"$(sha "$H/etc/system/local/server.conf")\"}"); [ $? = 2 ] && ok || no "content with ******** refused"
o=$(W apply "{\"op\":\"$OP3\",\"path\":\"etc/system/local/link.conf\",\"n\":1,\"sha\":\"x\",\"expect\":\"x\"}"); [ $? = 2 ] && ok || no "write through a link refused"
o=$(W apply "{\"op\":\"$OP3\",\"path\":\"etc/apps/search/local/passwords.conf\",\"n\":1,\"sha\":\"x\",\"expect\":\"x\"}"); [ $? = 2 ] && ok || no "passwords.conf refused"
o=$(W apply "{\"op\":\"$OP3\",\"path\":\"etc/apps/nosuchapp/local/inputs.conf\",\"n\":1,\"sha\":\"x\",\"expect\":\"absent\"}"); [ $? = 2 ] && ok || no "unknown app refused"
o=$(W apply "{\"op\":\"$OP3\",\"path\":\"etc/apps/escape/local/a.conf\",\"n\":1,\"sha\":\"x\",\"expect\":\"absent\"}"); [ $? = 2 ] && ok || no "app link outside refused"
o=$(W stage "{\"op\":\"../../x\",\"i\":0,\"n\":1,\"data\":\"QQ==\"}"); [ $? = 2 ] && ok || no "bad op id refused"
ls "$T/outside" | grep -qv passwd.conf && no "something written outside" || ok

# entry point: request checks (it stops at "not set up" before running anything when the settings file is missing)
ep() { OPSX_SPLUNKCTL_CONF="$T/none" OPSX_SPLUNKCONF_HELPER="$HERE/splunkconf.py" bash "$HERE/opsx-splunkconf" "$@" >/dev/null 2>&1; echo $?; }
expect "ep uname" "$(OPSX_SPLUNKCTL_CONF="$T/none" bash "$HERE/opsx-splunkconf" uname -s)" "Linux"
expect "ep unknown verb" "$(ep cat /etc/passwd)" "2"
expect "ep shell chars" "$(ep list 'e30;id')" "2"
expect "ep path chars" "$(ep read '../../etc/passwd')" "2"
expect "ep three words" "$(ep list e30 e30)" "2"
expect "ep quoted ok" "$(ep "'list'" "'e30'")" "3"
expect "ep ssh form" "$(SSH_ORIGINAL_COMMAND="'list' 'e30'" OPSX_SPLUNKCTL_CONF="$T/none" bash "$HERE/opsx-splunkconf" >/dev/null 2>&1; echo $?)" "3"
expect "ep ssh injection" "$(SSH_ORIGINAL_COMMAND="list e30 && id" OPSX_SPLUNKCTL_CONF="$T/none" bash "$HERE/opsx-splunkconf" >/dev/null 2>&1; echo $?)" "2"
printf 'MODE=cli\nSPLUNK_HOME=%s\nSPLUNK_USER=root\n' "$H" > "$T/root.conf"
expect "ep never root" "$(OPSX_SPLUNKCTL_CONF="$T/root.conf" OPSX_SPLUNKCONF_HELPER="$HERE/splunkconf.py" bash "$HERE/opsx-splunkconf" info e30 >/dev/null 2>&1; echo $?)" "2"

expect "read ep refuses writes" "$(ep stage e30)" "2"
expect "read ep accepts check" "$(ep check e30)" "3"
ap() { OPSX_SPLUNKCTL_CONF="$T/none" OPSX_SPLUNKCONF_HELPER="$HERE/splunkconf.py" bash "$HERE/opsx-splunkconf-apply" "$@" >/dev/null 2>&1; echo $?; }
expect "apply ep refuses reads" "$(ap read e30)" "2"
expect "apply ep refuses no argument" "$(ap apply)" "2"
expect "apply ep stage ok" "$(ap stage e30)" "3"
expect "apply ep uname" "$(OPSX_SPLUNKCTL_CONF="$T/none" bash "$HERE/opsx-splunkconf-apply" uname -s)" "Linux"
expect "apply ep never root" "$(OPSX_SPLUNKCTL_CONF="$T/root.conf" OPSX_SPLUNKCONF_HELPER="$HERE/splunkconf.py" bash "$HERE/opsx-splunkconf-apply" stage e30 >/dev/null 2>&1; echo $?)" "2"

echo "splunkconf: $pass passed, $fail failed"
[ "$fail" = 0 ]
