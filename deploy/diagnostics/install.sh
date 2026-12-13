#!/usr/bin/env bash
# OpsX diagnostic commands installer (ADR-0027). Run as root on a Linux server, once; running it again is safe.
# It creates the unprivileged system user opsx-diag, installs /usr/local/bin/opsx-diag and its helper (the fixed list of
# read-only commands), optionally sets up an SSH route (that user, forced command, no sudo), then checks it. The user
# joins adm and systemd-journal when they exist, so it can read logs; never a group that can change something.
#
#   sudo ./install.sh                                      # for AWS SSM
#   sudo ./install.sh --ssh-key 'ssh-ed25519 AAAA... opsx' # also the SSH route
#   sudo ./install.sh --uninstall                          # remove the program and the SSH key (the user is kept)
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C

WRAP=/usr/local/bin/opsx-diag
HELPER=/usr/local/lib/opsx/diag.py
USER_NAME=opsx-diag
STAMP=$(date +%Y%m%d%H%M%S)
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SSH_KEY="" UNINSTALL=0

die() { echo "OpsX setup stopped: $*" >&2; exit 1; }
say() { echo "  $*"; }
keep() { [ -e "$1" ] && cp -p "$1" "$1.bak-$STAMP" && say "kept the old $1 as $1.bak-$STAMP" || true; }

while [ $# -gt 0 ]; do
  case "$1" in
    --ssh-key) SSH_KEY="${2:-}"; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
done
[ "$(id -u)" = 0 ] || die "run it as root (sudo)."
[ "$(uname -s)" = Linux ] || die "diagnostic commands work on Linux servers only."

if [ "$UNINSTALL" = 1 ]; then
  echo "Removing OpsX diagnostic commands from $(uname -n)…"
  for f in "$WRAP" "$HELPER"; do [ -e "$f" ] && rm -f "$f" && say "removed $f"; done
  if id "$USER_NAME" >/dev/null 2>&1; then
    home=$(getent passwd "$USER_NAME" | cut -d: -f6)
    [ -e "$home/.ssh/authorized_keys" ] && mv "$home/.ssh/authorized_keys" "$home/.ssh/authorized_keys.bak-$STAMP" && say "disabled the SSH key of $USER_NAME"
    say "the user $USER_NAME is kept (locked); remove it with: userdel -r $USER_NAME"
  fi
  echo "Done."
  exit 0
fi

for f in opsx-diag diag.py; do [ -r "$HERE/$f" ] || die "$f isn't next to this script."; done
PY=""
for p in /usr/bin/python3 /usr/libexec/platform-python /usr/local/bin/python3; do [ -x "$p" ] && { PY="$p"; break; }; done
[ -n "$PY" ] || die "python3 is needed; install it with the system package manager."
"$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 6) else 1)' || die "python3 is older than 3.6."

echo "Setting up OpsX diagnostic commands on $(uname -n)…"
if ! id "$USER_NAME" >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/sh "$USER_NAME"
  say "created the user $USER_NAME"
fi
passwd --lock "$USER_NAME" >/dev/null 2>&1 || true
for g in adm systemd-journal; do getent group "$g" >/dev/null && usermod -aG "$g" "$USER_NAME"; done
if id -nG "$USER_NAME" | tr ' ' '\n' | grep -qxE 'root|wheel|sudo|admin|docker|disk|shadow|lxd'; then
  die "$USER_NAME is in a privileged group ($(id -nG "$USER_NAME")); remove it from that group first."
fi

for pair in "opsx-diag:$WRAP:0755" "diag.py:$HELPER:0644"; do
  src="$HERE/${pair%%:*}"; rest="${pair#*:}"; dst="${rest%%:*}"; mode="${rest#*:}"
  install -d -o root -g root -m 0755 "$(dirname "$dst")"
  if ! cmp -s "$src" "$dst" 2>/dev/null; then
    keep "$dst"
    install -o root -g root -m "$mode" "$src" "$dst.new" && mv -f "$dst.new" "$dst"
    say "installed $dst"
  else
    say "$dst is already this version"
  fi
done

if [ -n "$SSH_KEY" ]; then
  case "$SSH_KEY" in ssh-ed25519\ *|ssh-rsa\ *|ecdsa-sha2-nistp256\ *) ;; *) die "--ssh-key must be one public key line (ssh-ed25519 …)." ;; esac
  case "$SSH_KEY" in *$'\n'*|*\"*) die "--ssh-key must be a single line without quotes." ;; esac
  home=$(getent passwd "$USER_NAME" | cut -d: -f6)
  install -d -o "$USER_NAME" -g "$(id -gn "$USER_NAME")" -m 0700 "$home/.ssh"
  line="command=\"$WRAP\",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty $SSH_KEY"
  if [ "$(cat "$home/.ssh/authorized_keys" 2>/dev/null)" != "$line" ]; then
    keep "$home/.ssh/authorized_keys"
    printf '%s\n' "$line" > "$home/.ssh/authorized_keys"
    chown "$USER_NAME:$(id -gn "$USER_NAME")" "$home/.ssh/authorized_keys"
    chmod 0600 "$home/.ssh/authorized_keys"
    say "set the SSH key of $USER_NAME (it can only run diagnostic commands)"
  fi
fi

echo "Checking…"
[ "$("$WRAP" uname -s 2>&1)" = Linux ] || die "the program didn't answer as expected."
[ "$("$WRAP" whoami 2>&1)" = "$USER_NAME" ] || die "it doesn't run as $USER_NAME. Remove it (--uninstall) and report this."
for bad in 'rm -rf /tmp/x' 'sh -c id' 'uname -s; id' 'systemctl restart ssh' 'tail -n 1 /etc/passwd' 'ps aux'; do
  if "$WRAP" "$bad" >/dev/null 2>&1; then die "it accepted '$bad', which it must refuse. Remove it (--uninstall) and report this."; fi
done
say "runs as $USER_NAME, read-only commands only; refuses everything else: ok"
echo "Done. Every command also needs a rule a SOC lead approved in OpsX."
