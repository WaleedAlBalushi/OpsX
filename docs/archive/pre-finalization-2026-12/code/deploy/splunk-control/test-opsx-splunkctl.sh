#!/usr/bin/env bash
# Tests for the OpsX Splunk control wrapper with a stub `docker` (no real Splunk, no root needed).
# Run: bash deploy/splunk-control/test-opsx-splunkctl.sh
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
# The wrapper pins its own PATH (so a caller can't swap programs). The test runs a copy whose PATH is ONLY the stub
# folder plus the basic tools, so the real docker, systemctl or splunk can never be reached from a test.
W="$T/opsx-splunkctl"
sed "s#^export PATH=.*#export PATH=$T/bin:/usr/bin:/bin#" "$HERE/opsx-splunkctl" > "$W"
grep -q "^export PATH=$T/bin:/usr/bin:/bin$" "$W" || { echo "could not pin the test PATH"; exit 1; }
# Every program the wrapper can call to act on a service is a stub here (systemctl, runuser and journalctl refuse
# loudly), so a test can never touch a real service.
for p in systemctl runuser journalctl; do printf '#!/bin/sh\necho "stub %s called" >&2\nexit 99\n' "$p" > "$T/bin/$p"; chmod +x "$T/bin/$p"; done
# Stub docker: records each call, answers inspect/exec/logs like a running container.
cat > "$T/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$STUB_LOG"
case "$1 $2" in
  "container inspect") echo "${STUB_STATE:-running} 2026-11-28T10:00:00Z 4242" ;;
  "exec opsx-splunk") if [ "$3" = cat ]; then echo "VERSION=9.4.1"; else printf 'line1\nline2\n'; fi ;;
  *) [ "$1" = start ] || [ "$1" = stop ] || [ "$1" = restart ] && echo "opsx-splunk" ;;
esac
EOF
chmod +x "$T/bin/docker"
# Guard: with the test PATH, `docker` must be the stub, or the test stops before running anything.
[ "$(PATH="$T/bin:/usr/bin:/bin" command -v docker)" = "$T/bin/docker" ] || { echo "stub docker not first on PATH; refusing to run"; exit 1; }
printf 'MODE=docker\nCONTAINER=opsx-splunk\n' > "$T/conf"
export STUB_LOG="$T/log" OPSX_SPLUNKCTL_CONF="$T/conf"
run() { PATH="$T/bin:$PATH" env -u SSH_ORIGINAL_COMMAND bash "$W" "$@"; }
pass=0; fail=0
check() { if [ "$1" = "$2" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL: $3 (got '$1', want '$2')"; fi; }

# Refused requests never reach docker.
: > "$STUB_LOG"
for bad in "rm -rf /" "status; reboot" 'status $(id)' "status && id" "restart now" "logs 9999" "logs 0" "logs -5" "logs abc" "STATUS" "start | sh" "uname -a" "" "logs 10 20"; do
  run "$bad" >/dev/null 2>&1; check "$?" "2" "refuses [$bad]"
done
check "$(wc -c < "$STUB_LOG" | tr -d ' ')" "0" "no docker call for refused requests"

# SSH form: the request arrives quoted in SSH_ORIGINAL_COMMAND (PATH and the stub log must survive env).
out=$(PATH="$T/bin:$PATH" SSH_ORIGINAL_COMMAND="'status'" bash "$W"); check "$?" "0" "ssh status exit"
echo "$out" | grep -q '^state=running$'; check "$?" "0" "ssh status state=running"
echo "$out" | grep -q '^version=9.4.1$'; check "$?" "0" "status version"
echo "$out" | grep -q '^pid=4242$'; check "$?" "0" "status pid"
out=$(PATH="$T/bin:$PATH" SSH_ORIGINAL_COMMAND="'status'; id" bash "$W" 2>&1); check "$?" "2" "ssh injection refused"

# SSM form: words as arguments after the shell removed the quotes.
out=$(STUB_STATE=exited run status); echo "$out" | grep -q '^state=stopped$'; check "$?" "0" "exited -> stopped"
: > "$STUB_LOG"; out=$(run restart); check "$?" "0" "restart exit"
grep -q '^restart --time 120 opsx-splunk$' "$STUB_LOG"; check "$?" "0" "restart calls docker restart with the configured container"
echo "$out" | grep -q '^result=sent$'; check "$?" "0" "restart reports sent"
out=$(run logs 2); check "$out" "$(printf 'line1\nline2')" "logs returns lines"
check "$(run uname -s)" "$(uname -s)" "uname -s answers (access check)"

# Settings are parsed, never sourced; unsafe values refused; missing file = not set up.
printf 'MODE=docker\nCONTAINER=x;reboot\n' > "$T/conf"; run status >/dev/null 2>&1; check "$?" "2" "unsafe conf value refused"
printf 'MODE=docker\nEVIL=1\n' > "$T/conf"; run status >/dev/null 2>&1; check "$?" "2" "unknown conf key refused"
rm -f "$T/conf"; run status >/dev/null 2>&1; check "$?" "3" "missing conf -> not set up"

echo "wrapper tests: $pass passed, $fail failed"
[ "$fail" = 0 ]
