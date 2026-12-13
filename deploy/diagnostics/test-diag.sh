#!/usr/bin/env bash
# Tests for OpsX diagnostic commands (ADR-0027). Without root: the list itself. With `--container`: the whole install
# (root, then the drop to opsx-diag, and the SSH forced command's words) in a throwaway Debian container.
set -u
cd "$(dirname "$0")"
pass=0 fail=0
ok() { pass=$((pass + 1)); }
no() { fail=$((fail + 1)); echo "FAIL: $1"; }

if [ "${1:-}" = --inside ]; then
  bash ./install.sh --ssh-key 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGNvbnRhaW5lcnRlc3Rjb250YWluZXJ0ZXN0Y29udGFpbmVy test' >/tmp/i.txt 2>&1 && ok || { no "install"; cat /tmp/i.txt; }
  bash ./install.sh >/tmp/i2.txt 2>&1 && grep -q 'already this version' /tmp/i2.txt && ok || no "install again"
  [ "$(/usr/local/bin/opsx-diag "'whoami'")" = opsx-diag ] && ok || no "root drops to opsx-diag"
  [ "$(su opsx-diag -c "SSH_ORIGINAL_COMMAND=\"'uname' '-s'\" /usr/local/bin/opsx-diag")" = Linux ] && ok || no "ssh route"
  su opsx-diag -c "SSH_ORIGINAL_COMMAND=\"'cat' '/etc/shadow'\" /usr/local/bin/opsx-diag" >/dev/null 2>&1 && no "cat refused" || ok
  grep -q 'command="/usr/local/bin/opsx-diag",no-port-forwarding' /home/opsx-diag/.ssh/authorized_keys && ok || no "forced command"
  id -nG opsx-diag | grep -qwE 'sudo|root|docker' && no "no privileged group" || ok
  echo 'login ok password=hunter2 user=x' > /var/log/app.log; chmod 644 /var/log/app.log
  o=$(/usr/local/bin/opsx-diag "'tail' '-n' '5' '/var/log/app.log'"); echo "$o" | grep -q 'user=x' && ! echo "$o" | grep -q hunter2 && ok || no "secret in a log is hidden: $o"
  ln -s /etc/passwd /var/log/link.log; /usr/local/bin/opsx-diag "'tail' '/var/log/link.log'" >/dev/null 2>&1 && no "a link out of /var/log" || ok
  bash ./install.sh --uninstall >/dev/null 2>&1 && [ ! -e /usr/local/bin/opsx-diag ] && ok || no "uninstall"
  echo "container: $pass passed, $fail failed"; [ "$fail" = 0 ]; exit
fi

run() { python3 -I diag.py "$@" >/tmp/diag-out.$$ 2>/tmp/diag-err.$$; }
allowed() { run "$@"; [ $? != 2 ] && ok || no "should be allowed: $* ($(cat /tmp/diag-err.$$))"; }
refused() { run "$@"; [ $? = 2 ] && ok || no "should be refused: $*"; }
trap 'rm -f /tmp/diag-out.$$ /tmp/diag-err.$$' EXIT
[ "$(id -u)" != 0 ] || { echo "run as a normal user"; exit 1; }

allowed uname -s; allowed uname -a; allowed uptime; allowed df -h; allowed df -h /; allowed free -m; allowed id; allowed ls -la /var/log
allowed ps -eo pid,user,pcpu,comm --sort=-pcpu; allowed du -sh /etc/hostname; allowed stat /etc/hosts; allowed ip addr; allowed ip -br link show
for a in "rm -rf /tmp/x" "sh -c id" "bash" "cat /etc/shadow" "curl http://x" "ps aux" "ps -ef" "ps -eo args" "systemctl restart ssh" "systemctl show ssh" \
  "systemctl stop x" "systemctl" "systemctl status --root=/x" "journalctl -f" "journalctl --vacuum-time=1s" "journalctl --file=/x" "tail -f /var/log/syslog" \
  "tail /etc/passwd" "tail /var/log/../../etc/passwd" "tail -n 99999 /var/log/x" "head /var/log/a /var/log/b" "ip addr add 1.1.1.1 dev lo" "ip link set lo down" "df --output=source" \
  "date -s 10:00" "hostname evil" "vmstat 1000 1000" "ss -K" "lsblk --output=x" "ls -R /" "ls ../x" "find / -delete" "env"; do
  # shellcheck disable=SC2086
  refused $a
done
refused
expect=$(python3 -I - <<'EOF'
import importlib.util as u
s = u.spec_from_file_location("d", "diag.py"); d = u.module_from_spec(s); s.loader.exec_module(d)
print(d.hide('a password=hunter2 b token: "abc" Authorization: Bearer xyz AKIA' + 'ABCDEFGHIJKLMNOP end'))
EOF
)
case "$expect" in *hunter2*|*abc\"*|*xyz*|*AKIAABC*) no "hide: $expect" ;; *end) ok ;; *) no "hide: $expect" ;; esac
SSH_ORIGINAL_COMMAND="'uname' '-s'; id" bash ./opsx-diag >/dev/null 2>&1; [ $? = 2 ] && ok || no "wrapper refuses shell characters"
echo "list: $pass passed, $fail failed"
[ "$fail" = 0 ] || exit 1
[ "${1:-}" = --container ] || exit 0
docker run --rm -v "$PWD:/src:ro" "${IMAGE:-python:3.12-slim}" bash -c 'cp -r /src /t && cd /t && [ -x /usr/bin/python3 ] || ln -s "$(command -v python3)" /usr/local/bin/python3 2>/dev/null; bash ./test-diag.sh --inside'
