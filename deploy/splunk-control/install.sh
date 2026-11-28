#!/usr/bin/env bash
# OpsX Splunk control installer (ADR-0011). Run as root on the Splunk server, once; running it again is safe.
# It installs the fixed wrapper /usr/local/bin/opsx-splunkctl, writes /etc/opsx/splunkctl.conf (how Splunk runs here,
# detected or given), optionally sets up the SSH route (dedicated user, forced command, one sudoers line), then checks
# the wrapper. It never starts, stops or restarts Splunk: the only Splunk command it runs is the wrapper's read-only
# "status". Existing files it replaces are kept as *.bak-<time>.
#
#   sudo ./install.sh                          # detect Docker / systemd / Splunk CLI
#   sudo ./install.sh --mode docker --container splunk
#   sudo ./install.sh --mode systemd --unit Splunkd --splunk-home /opt/splunk
#   sudo ./install.sh --mode cli --splunk-home /opt/splunk --splunk-user splunk
#   sudo ./install.sh --ssh-key 'ssh-ed25519 AAAA... opsx'   # also set up the SSH route (skip for AWS SSM)
#   sudo ./install.sh --uninstall              # remove the wrapper, settings, sudoers line and SSH key
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C

WRAPPER_DST=/usr/local/bin/opsx-splunkctl
CONF=/etc/opsx/splunkctl.conf
SUDOERS=/etc/sudoers.d/opsx-splunkctl
SSH_USER=opsx-splunkctl
STAMP=$(date +%Y%m%d%H%M%S)
MODE="" CONTAINER="" UNIT="" SPLUNK_HOME="" SPLUNK_USER="" SSH_KEY="" UNINSTALL=0
WRAPPER_SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/opsx-splunkctl"

die() { echo "OpsX setup stopped: $*" >&2; exit 1; }
say() { echo "  $*"; }
safe() { case "$2" in ''|*[!A-Za-z0-9_./@:-]*) die "$1 may only use letters, digits and _ . / @ : -" ;; esac; }
keep() { [ -e "$1" ] && cp -p "$1" "$1.bak-$STAMP" && say "kept the old $1 as $1.bak-$STAMP" || true; }

while [ $# -gt 0 ]; do
  case "$1" in
    --mode) MODE="${2:-}"; shift 2 ;;
    --container) CONTAINER="${2:-}"; shift 2 ;;
    --unit) UNIT="${2:-}"; shift 2 ;;
    --splunk-home) SPLUNK_HOME="${2:-}"; shift 2 ;;
    --splunk-user) SPLUNK_USER="${2:-}"; shift 2 ;;
    --ssh-key) SSH_KEY="${2:-}"; shift 2 ;;
    --wrapper) WRAPPER_SRC="${2:-}"; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done

[ "$(id -u)" = 0 ] || die "run it as root (sudo)."
[ "$(uname -s)" = Linux ] || die "Splunk control works on Linux servers only."

if [ "$UNINSTALL" = 1 ]; then
  echo "Removing OpsX Splunk control from $(hostname)…"
  [ -e "$WRAPPER_DST" ] && rm -f "$WRAPPER_DST" && say "removed $WRAPPER_DST"
  [ -e "$CONF" ] && mv "$CONF" "$CONF.bak-$STAMP" && say "moved $CONF to $CONF.bak-$STAMP"
  [ -e "$SUDOERS" ] && rm -f "$SUDOERS" && say "removed $SUDOERS"
  if id "$SSH_USER" >/dev/null 2>&1; then
    home=$(getent passwd "$SSH_USER" | cut -d: -f6)
    [ -e "$home/.ssh/authorized_keys" ] && mv "$home/.ssh/authorized_keys" "$home/.ssh/authorized_keys.bak-$STAMP" && say "disabled the SSH key of $SSH_USER"
    say "the user $SSH_USER is kept (locked); remove it with: userdel -r $SSH_USER"
  fi
  echo "Done. Splunk itself was not touched. In OpsX, remove the set-up on the Splunk page › Control."
  exit 0
fi

[ -r "$WRAPPER_SRC" ] || die "the wrapper file isn't next to this script ($WRAPPER_SRC). Use the command OpsX shows, or --wrapper FILE."
head -c 200 "$WRAPPER_SRC" | grep -q 'OpsX Splunk control wrapper' || die "$WRAPPER_SRC isn't the OpsX wrapper."

# ---- How does Splunk run here? -------------------------------------------------------------------------------------
found=()
if [ -z "$MODE" ]; then
  if command -v docker >/dev/null 2>&1; then
    while IFS=$'\t' read -r name image; do
      case "$(echo "$image" | tr 'A-Z' 'a-z')" in *splunk*) found+=("docker:$name") ;; esac
    done < <(docker ps -a --format '{{.Names}}\t{{.Image}}' 2>/dev/null || true)
  fi
  if command -v systemctl >/dev/null 2>&1; then
    while read -r unit _; do
      case "$unit" in [Ss]plunk.service|[Ss]plunkd.service) found+=("systemd:${unit%.service}") ;; esac
    done < <(systemctl list-unit-files --type=service --no-legend 2>/dev/null || true)
  fi
  if [ ${#found[@]} -eq 0 ] && [ -x /opt/splunk/bin/splunk ]; then found+=("cli:/opt/splunk"); fi
  case ${#found[@]} in
    0) die "no Splunk found (no Splunk container, no Splunk systemd unit, no /opt/splunk). Say how it runs with --mode." ;;
    1) ;;
    *) die "more than one Splunk found: ${found[*]}. Pick one with --mode and --container / --unit / --splunk-home." ;;
  esac
  MODE="${found[0]%%:*}"
  case "$MODE" in
    docker) CONTAINER="${found[0]#docker:}" ;;
    systemd) UNIT="${found[0]#systemd:}" ;;
    cli) SPLUNK_HOME="${found[0]#cli:}" ;;
  esac
fi

case "$MODE" in
  docker) [ -n "$CONTAINER" ] || die "--mode docker needs --container NAME."
          safe CONTAINER "$CONTAINER"
          docker container inspect "$CONTAINER" >/dev/null 2>&1 || die "Docker has no container called $CONTAINER." ;;
  systemd) [ -n "$UNIT" ] || die "--mode systemd needs --unit NAME."
           safe UNIT "$UNIT"
           SPLUNK_HOME="${SPLUNK_HOME:-/opt/splunk}" ;;
  cli) SPLUNK_HOME="${SPLUNK_HOME:-/opt/splunk}"
       [ -x "$SPLUNK_HOME/bin/splunk" ] || die "$SPLUNK_HOME/bin/splunk not found; give --splunk-home." ;;
  *) die "--mode must be docker, systemd or cli." ;;
esac
if [ "$MODE" != docker ]; then
  safe SPLUNK_HOME "$SPLUNK_HOME"
  [ -n "$SPLUNK_USER" ] || SPLUNK_USER=$(stat -c %U "$SPLUNK_HOME/etc" 2>/dev/null || echo splunk)
  safe SPLUNK_USER "$SPLUNK_USER"
fi

echo "Setting up OpsX Splunk control on $(hostname)…"
say "Splunk runs as: $MODE${CONTAINER:+ (container $CONTAINER)}${UNIT:+ (unit $UNIT)}${SPLUNK_HOME:+ (home $SPLUNK_HOME, user $SPLUNK_USER)}"

# ---- Wrapper and settings ---------------------------------------------------------------------------------------------
if ! cmp -s "$WRAPPER_SRC" "$WRAPPER_DST" 2>/dev/null; then
  keep "$WRAPPER_DST"
  install -o root -g root -m 0755 "$WRAPPER_SRC" "$WRAPPER_DST.new"
  mv -f "$WRAPPER_DST.new" "$WRAPPER_DST"
  say "installed $WRAPPER_DST"
else
  say "$WRAPPER_DST is already this version"
fi
install -d -o root -g root -m 0755 /etc/opsx
tmp=$(mktemp /etc/opsx/.splunkctl.conf.XXXXXX)
{
  echo "# Written by the OpsX installer on $(date -u +%Y-%m-%dT%H:%M:%SZ). How Splunk runs on this server."
  echo "MODE=$MODE"
  case "$MODE" in
    docker) echo "CONTAINER=$CONTAINER" ;;
    systemd) echo "UNIT=$UNIT"; echo "SPLUNK_HOME=$SPLUNK_HOME" ;;
    cli) echo "SPLUNK_HOME=$SPLUNK_HOME"; echo "SPLUNK_USER=$SPLUNK_USER" ;;
  esac
} > "$tmp"
if ! cmp -s <(grep -v '^#' "$tmp") <(grep -v '^#' "$CONF" 2>/dev/null); then
  keep "$CONF"
  chmod 0644 "$tmp" && chown root:root "$tmp" && mv -f "$tmp" "$CONF"
  say "wrote $CONF"
else
  rm -f "$tmp"
  say "$CONF already says this"
fi

# ---- SSH route (only with --ssh-key) ---------------------------------------------------------------------------------
if [ -n "$SSH_KEY" ]; then
  case "$SSH_KEY" in
    ssh-ed25519\ *|ssh-rsa\ *|ecdsa-sha2-nistp256\ *) ;;
    *) die "--ssh-key must be one public key line (ssh-ed25519 …)." ;;
  esac
  case "$SSH_KEY" in *$'\n'*|*\"*) die "--ssh-key must be a single line without quotes." ;; esac
  if ! id "$SSH_USER" >/dev/null 2>&1; then
    useradd --system --create-home --shell /bin/sh "$SSH_USER"
    say "created the user $SSH_USER"
  fi
  passwd --lock "$SSH_USER" >/dev/null 2>&1 || true
  home=$(getent passwd "$SSH_USER" | cut -d: -f6)
  install -d -o "$SSH_USER" -g "$(id -gn "$SSH_USER")" -m 0700 "$home/.ssh"
  line="command=\"sudo -n $WRAPPER_DST\",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty $SSH_KEY"
  if [ "$(cat "$home/.ssh/authorized_keys" 2>/dev/null)" != "$line" ]; then
    keep "$home/.ssh/authorized_keys"
    printf '%s\n' "$line" > "$home/.ssh/authorized_keys"
    chown "$SSH_USER:$(id -gn "$SSH_USER")" "$home/.ssh/authorized_keys"
    chmod 0600 "$home/.ssh/authorized_keys"
    say "set the SSH key of $SSH_USER (it can only run the wrapper)"
  fi
  tmp=$(mktemp /etc/sudoers.d/.opsx-splunkctl.XXXXXX)
  printf '%s\n' "# OpsX Splunk control (ADR-0011): the $SSH_USER user may run the OpsX wrapper as root, nothing else." \
    "$SSH_USER ALL=(root) NOPASSWD: $WRAPPER_DST" "Defaults:$SSH_USER !requiretty" > "$tmp"
  chmod 0440 "$tmp"
  visudo -cf "$tmp" >/dev/null || { rm -f "$tmp"; die "the sudoers line didn't pass visudo; nothing was changed in /etc/sudoers.d."; }
  if ! cmp -s "$tmp" "$SUDOERS" 2>/dev/null; then keep "$SUDOERS"; mv -f "$tmp" "$SUDOERS"; say "wrote $SUDOERS"; else rm -f "$tmp"; fi
fi

# ---- Check -----------------------------------------------------------------------------------------------------------
echo "Checking…"
out=$("$WRAPPER_DST" status 2>&1 || true)
echo "$out" | grep -q '^opsx_splunkctl=1' || die "the wrapper didn't answer as expected: $(echo "$out" | head -3 | tr '\n' ' ')"
state=$(echo "$out" | sed -n 's/^state=//p')
say "wrapper answers: state=$state ($(echo "$out" | sed -n 's/^detail=//p'))"
if "$WRAPPER_DST" 'rm -rf /' >/dev/null 2>&1; then die "the wrapper accepted a request it must refuse. Remove it (--uninstall) and report this."; fi
say "wrapper refuses anything else: ok"
[ "$state" = unknown ] && say "note: the state is unknown; check the settings above match how Splunk runs here."

# ---- What to enter in OpsX -------------------------------------------------------------------------------------------
iid=""
if t=$(curl -fsS -m 1 -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' 2>/dev/null); then
  iid=$(curl -fsS -m 1 -H "X-aws-ec2-metadata-token: $t" http://169.254.169.254/latest/meta-data/instance-id 2>/dev/null || true)
fi
echo
echo "Done. Splunk itself was not touched."
echo "Next, in OpsX:"
echo "  1. Automation › Access › Servers & access: register this server (${iid:+EC2 instance id $iid, }address $(hostname -I 2>/dev/null | awk '{print $1}'))."
if [ -n "$SSH_KEY" ]; then
  echo "     Use the SSH connection for user $SSH_USER. Run Check access and trust the host key."
else
  echo "     Use an AWS SSM connection with document OpsX-SplunkControl (the SSM agent must be running here). Run Check access."
fi
echo "  2. Platforms › Splunk › this Splunk › Control › Set up: pick this server, that connection and the environment."
echo "  3. An operation policy that allows Start / Restart / Stop Splunk (Platforms › AWS › Accounts & access)."
