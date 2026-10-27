#!/usr/bin/env bash
set -euo pipefail
SCRIPT="$HOME/splunk-lab/simulator/full_replay.py"
case "${1:-status}" in
  status)
    if pgrep -af '[p]ython[^ ]*.*simulator/full_replay.py' ; then : ;
    else echo 'Full replay not running'; fi
    echo 'Source: historical BOTSv3 -> simulated recent event timestamps'
    ;;
  run)
    echo 'Running foreground replay; Splunk credentials prompted interactively.'
    exec python3 "$SCRIPT" --limit 0 --batch 20 --delay 2
    ;;
  *) echo 'Usage: bash scripts/lab/replay-control.sh [status|run]'; exit 2 ;;
esac
