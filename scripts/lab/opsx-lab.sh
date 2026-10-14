#!/usr/bin/env bash
set -euo pipefail

LAB="$HOME/splunk-lab"
OPSX="$HOME/OpsX"

check_tmux() {
    if ! command -v tmux >/dev/null; then
        echo "tmux not installed."
        echo "Install with: sudo apt install tmux"
        exit 1
    fi
}

start_process() {
    local session="$1"
    local pattern="$2"
    local directory="$3"
    local command="$4"

    if pgrep -f "$pattern" >/dev/null; then
        echo "$session already running. Skipping."
        return
    fi

    if tmux has-session -t "$session" 2>/dev/null; then
        echo "$session session already exists."
        return
    fi

    tmux new-session -d \
        -s "$session" \
        -c "$directory" \
        "$command"

    echo "Started $session"
}

case "${1:-status}" in
    start)
        check_tmux

        start_process opsx-pipeline \
            'python3 simulator/pipeline.py run' \
            "$LAB" \
            'python3 simulator/pipeline.py run'

        start_process opsx-assurance \
            'python3 scripts/lab/queue-assurance.py' \
            "$OPSX" \
            'python3 scripts/lab/queue-assurance.py --interval 30'

        start_process opsx-replay \
            'python3 simulator/full_replay.py' \
            "$LAB" \
            'python3 simulator/full_replay.py --limit 0 --batch 20 --delay 2'

        echo
        echo "If replay was newly started, enter credentials using:"
        echo "tmux attach -t opsx-replay"
        ;;

    stop)
        check_tmux

        for session in opsx-replay opsx-assurance opsx-pipeline; do
            if tmux has-session -t "$session" 2>/dev/null; then
                tmux send-keys -t "$session" C-c
                echo "Stop requested: $session"
            fi
        done

        echo "Manually started processes must be stopped in their own terminals."
        ;;

    status)
        echo "===== SIMULATION PROCESSES ====="
        pgrep -af \
          'python3 simulator/(pipeline.py run|full_replay.py)|python3 scripts/lab/queue-assurance.py' \
          || echo "No active simulation processes"

        echo
        echo "===== CUSTOMER QUEUES ====="
        python3 "$LAB/simulator/pipeline.py" status

        echo
        echo "===== DOCKER SERVICES ====="
        cd "$OPSX"
        docker compose ps
        ;;

    attach)
        check_tmux
        case "${2:-}" in
            replay|pipeline|assurance)
                tmux attach -t "opsx-${2}"
                ;;
            *)
                echo "Usage: bash scripts/lab/opsx-lab.sh attach replay|pipeline|assurance"
                exit 1
                ;;
        esac
        ;;

    *)
        echo "Usage: bash scripts/lab/opsx-lab.sh start|stop|status|attach"
        exit 1
        ;;
esac
