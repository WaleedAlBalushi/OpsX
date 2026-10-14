#!/usr/bin/env bash
# OpsX one-command local BOTSv3 simulation manager.
# Run: ./scripts/lab/opsx-lab.sh [start|status|stop|logs|pause|resume]
set -Eeuo pipefail
umask 077

OPSX="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
LAB="${OPSX_LAB_DIR:-$HOME/splunk-lab}"
SIM="$LAB/simulator"
RUNTIME="${XDG_RUNTIME_DIR:-/tmp}/opsx-${USER:-$(id -un)}/simulation"
DASHBOARD="http://localhost:5173/simulation-lab"
API="http://localhost:3000"
mkdir -p "$RUNTIME"
chmod 700 "$RUNTIME"

ok()   { printf '  [OK] %s\n' "$*"; }
info() { printf '  [..] %s\n' "$*"; }
warn() { printf '  [!!] %s\n' "$*" >&2; }
error() { warn "$*"; exit 1; }

require_lab() {
  command -v docker >/dev/null || error 'Docker is missing.'
  command -v python3 >/dev/null || error 'Python 3 is missing.'
  command -v curl >/dev/null || error 'curl is missing.'
  docker info >/dev/null 2>&1 || error 'Docker is not running. Start Docker Desktop first.'
  for f in "$SIM/pipeline.py" "$SIM/replay.py" "$SIM/full_replay.py"; do
    [[ -f "$f" ]] || error "Lab file missing: $f (see docs/lab/BOTSV3_SIMULATION.md)"
  done
  [[ -s "$LAB/secrets/hec-token" ]] || error "HEC token missing: $LAB/secrets/hec-token"
}

pid_for() { cat "$RUNTIME/$1.pid" 2>/dev/null || true; }
owned_running() {
  local name="$1" needle="$2" pid cmd
  pid="$(pid_for "$name")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  cmd="$(ps -p "$pid" -o args= 2>/dev/null || true)"
  [[ "$cmd" == *"$needle"* ]] || return 1
  [[ "$(ps -p "$pid" -o stat= 2>/dev/null || true)" != Z* ]]
}

any_running() {
  local name="$1" needle="$2" legacy="$3"
  if owned_running "$name" "$needle"; then return 0; fi
  if pgrep -f "$legacy" >/dev/null 2>&1; then return 0; fi
  return 1
}

# Only our previously managed tmux sessions are migrated. No SQLite/checkpoint
# state is removed, and unrelated/manual sessions are never killed.
migrate_legacy_sessions() {
  command -v tmux >/dev/null || return 0
  local session found=0
  for session in opsx-replay opsx-assurance opsx-pipeline; do
    if tmux has-session -t "$session" 2>/dev/null; then
      found=1
      info "Closing old managed tmux session: $session"
      tmux send-keys -t "$session" C-c 2>/dev/null || true
    fi
  done
  if ((found)); then
    sleep 2
    for session in opsx-replay opsx-assurance opsx-pipeline; do
      tmux has-session -t "$session" 2>/dev/null && tmux kill-session -t "$session" 2>/dev/null || true
    done
    ok 'Old tmux launcher migrated. Replay checkpoints were preserved.'
  fi
}

start_splunk() {
  local current
  current="$(docker inspect -f '{{.State.Running}}' opsx-splunk 2>/dev/null || true)"
  [[ -n "$current" ]] || error 'Splunk lab container opsx-splunk not found. Prepare ~/splunk-lab first.'
  if [[ "$current" != true ]]; then
    info 'Starting existing opsx-splunk container...'
    docker start opsx-splunk >/dev/null
  fi
  info 'Waiting for Splunk REST API on localhost:8089...'
  local code n
  for n in $(seq 1 60); do
    code="$(curl -sk --connect-timeout 2 --max-time 3 -o /dev/null -w '%{http_code}' https://localhost:8089/services/server/info || true)"
    if [[ "$code" =~ ^[1-5][0-9][0-9]$ ]]; then
      ok 'Splunk API is reachable (authentication will be checked by replay).'
      return 0
    fi
    sleep 2
  done
  error 'Splunk API is not reachable on port 8089. Check: docker logs --tail=60 opsx-splunk'
}

start_daemon() {
  local name="$1" needle="$2" legacy="$3" cwd="$4" script="$5"
  shift 5
  if any_running "$name" "$needle" "$legacy"; then
    ok "$name is already running"
    return
  fi
  info "Starting $name..."
  (
    cd "$cwd"
    nohup python3 "$script" "$@" >>"$RUNTIME/$name.log" 2>&1 </dev/null &
    echo $! >"$RUNTIME/$name.pid"
  )
  sleep 1
  if ! owned_running "$name" "$needle"; then
    error "$name could not start. See $RUNTIME/$name.log"
  fi
  ok "$name started"
}

start_replay() {
  if any_running replay replay-runner.py '[p]ython3 .*full_replay.py'; then
    ok 'BOTSv3 replay is already running'
    return 0
  fi
  python3 "$OPSX/scripts/lab/replay-runner.py" launch \
    --lab "$SIM" --pid-file "$RUNTIME/replay.pid" --log-file "$RUNTIME/replay.log" || \
    error "Replay could not start; see $RUNTIME/replay.log"
}

start() {
  printf '\n=== OpsX: Start complete simulation ===\n'
  require_lab
  start_splunk
  info 'Starting database, API, worker and frontend...'
  "$OPSX/opsx.sh" start
  curl -fsS --max-time 5 "$API/health" >/dev/null || error 'OpsX API unavailable after startup.'
  curl -fsS --max-time 5 http://localhost:5173/ >/dev/null || error 'OpsX frontend unavailable after startup.'
  migrate_legacy_sessions
  start_daemon pipeline pipeline.py '[p]ython3 .*pipeline.py run' \
    "$LAB" "$SIM/pipeline.py" run
  start_daemon assurance queue-assurance.py '[p]ython3 .*queue-assurance.py' \
    "$OPSX" "$OPSX/scripts/lab/queue-assurance.py" --interval 30
  start_replay
  printf '\n==========================================\n'
  ok 'OpsX simulation launched!'
  printf '  Dashboard: %s\n' "$DASHBOARD"
  printf '  Check:     ./scripts/lab/opsx-lab.sh status\n'
  printf '  Stop:      ./scripts/lab/opsx-lab.sh stop\n'
  printf '==========================================\n\n'
  # Some Linux/WSL environments may not support browser opening. Failure is benign.
  if command -v cmd.exe >/dev/null 2>&1; then
    cmd.exe /c start "$DASHBOARD" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$DASHBOARD" >/dev/null 2>&1 || true
  fi
}

stop_daemon() {
  local name="$1" needle="$2" pid n
  pid="$(pid_for "$name")"
  if ! owned_running "$name" "$needle"; then
    rm -f "$RUNTIME/$name.pid"
    return
  fi
  kill -TERM "$pid" 2>/dev/null || true
  for n in 1 2 3 4 5; do
    owned_running "$name" "$needle" || break
    sleep 1
  done
  if owned_running "$name" "$needle"; then
    warn "$name did not stop yet (PID $pid); check before restarting."
    return 1
  fi
  rm -f "$RUNTIME/$name.pid"
  ok "$name stopped"
}

stop() {
  printf '\n=== OpsX: Stop simulation ===\n'
  local failed=0
  stop_daemon replay replay-runner.py || failed=1
  stop_daemon assurance queue-assurance.py || failed=1
  stop_daemon pipeline pipeline.py || failed=1
  # Legacy manager compatibility: stop ONLY sessions with our known names.
  if command -v tmux >/dev/null 2>&1; then
    local session
    for session in opsx-replay opsx-assurance opsx-pipeline; do
      if tmux has-session -t "$session" 2>/dev/null; then
        tmux send-keys -t "$session" C-c || true
        sleep 1
        tmux kill-session -t "$session" 2>/dev/null || true
      fi
    done
  fi
  # OpsX core is left running so existing investigations and stored findings
  # remain accessible. No database volume, queue, or checkpoint is deleted.
  ok 'Simulation stop requested. OpsX dashboard and database remain running.'
  ((failed == 0))
}

status() {
  printf '\n=== OpsX Simulation Status ===\n'
  local n needle legacy
  for n in pipeline assurance replay; do
    case "$n" in
      pipeline) needle=pipeline.py; legacy='[p]ython3 .*pipeline.py run' ;;
      assurance) needle=queue-assurance.py; legacy='[p]ython3 .*queue-assurance.py' ;;
      replay) needle=replay-runner.py; legacy='[p]ython3 .*full_replay.py' ;;
    esac
    if any_running "$n" "$needle" "$legacy"; then ok "$n: running"; else warn "$n: stopped"; fi
  done
  if curl -fsS --max-time 3 "$API/health" >/dev/null 2>&1; then ok 'OpsX API: healthy'; else warn 'OpsX API: unavailable'; fi
  if curl -fsS --max-time 3 http://localhost:5173/ >/dev/null 2>&1; then ok 'Dashboard: available'; else warn 'Dashboard: unavailable'; fi
  if [[ -f "$SIM/pipeline.py" ]]; then
    python3 "$SIM/pipeline.py" status || warn 'Could not read queue status'
  else
    warn "Simulation files missing in $SIM"
  fi
  printf '\nOpen: %s\n' "$DASHBOARD"
}

logs() {
  printf 'Log files in %s\n' "$RUNTIME"
  local name
  for name in replay pipeline assurance; do
    if [[ -f "$RUNTIME/$name.log" ]]; then
      printf '\n--- %s (latest 15 lines) ---\n' "$name"
      tail -n 15 "$RUNTIME/$name.log"
    fi
  done
}

usage() {
  cat <<'EOF'
Usage: ./scripts/lab/opsx-lab.sh [start|status|stop|logs|pause|resume]
  start (default)  Start Splunk, OpsX UI/API, pipeline, assurance and replay
  status           Show process health and customer queue state
  stop             Stop managed simulator processes (preserves all data)
  logs             Read latest simulator logs
  pause CUSTOMER   Pause the customer's simulated TRANSPORT queue
  resume CUSTOMER  Resume that simulated TRANSPORT queue

The first replay start asks for Splunk username/password in your normal
terminal; credentials are NOT saved, and the replay runs in the background.
EOF
}

case "${1:-start}" in
  start) start ;;
  stop) stop ;;
  status) status ;;
  logs) logs ;;
  pause|resume)
    [[ $# -ge 2 ]] || { usage; exit 2; }
    [[ -f "$SIM/pipeline.py" ]] || error "Missing $SIM/pipeline.py"
    python3 "$SIM/pipeline.py" "$1" "$2" TRANSPORT ;;
  -h|--help|help) usage ;;
  *) usage; exit 2 ;;
esac