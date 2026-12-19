#!/usr/bin/env bash
# Development pipeline checks (docs/rebuild/DEVELOPMENT_PIPELINE.md §4). One command, three levels:
#   scripts/check.sh            quick : secrets, format, build (= type check), unit tests (during development)
#   scripts/check.sh full       full  : quick + integration tests, dependency audit      (before "Locally Verified")
#   scripts/check.sh smoke      smoke : full + end-to-end smoke test on a throwaway stack  (before a server package)
# Every step runs even if an earlier one fails, so one run shows every problem. Exit 1 if any step failed.
# Evidence: a summary in .pipeline/<UTC time>-<level>.md and one log per step in .pipeline/<UTC time>/ (gitignored).
# Paste or link the summary in the task's quality report. Nothing here touches AWS, Splunk or the running stacks.
set -uo pipefail
cd "$(dirname "$0")/.."

LEVEL=${1:-quick}
case "$LEVEL" in quick | full | smoke) ;; *)
  echo "usage: scripts/check.sh [quick|full|smoke]" >&2
  exit 2
  ;;
esac

# npm 9.2 on this host crashes on workspaces (AGENTS.md): use the pinned npm for workspace commands.
NPM=(npx -y npm@10.9.2)
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
OUT=.pipeline/$STAMP
mkdir -p "$OUT"
SUMMARY=.pipeline/$STAMP-$LEVEL.md
FAILED=0
ROWS=()

step() {
  local name=$1
  shift
  local start=$SECONDS
  printf '%-12s ' "$name"
  if "$@" >"$OUT/$name.log" 2>&1; then
    local result=PASS
  else
    local result=FAIL
    FAILED=1
  fi
  local secs=$((SECONDS - start))
  echo "$result (${secs}s)"
  ROWS+=("| $name | $result | ${secs}s | \`$*\` |")
  if [[ $result == FAIL ]]; then tail -n 15 "$OUT/$name.log" | sed 's/^/    /'; fi
}

echo "OpsX pipeline checks: $LEVEL"
step secrets node scripts/check-secrets.mjs
step dockerfile node scripts/check-dockerfile.mjs
step format npx prettier --check .
# The build is the type check: packages resolve each other through their built types (dist/), so a plain
# `tsc --noEmit` would read stale or missing types. Building in dependency order checks every package against the
# current code (and works on a fresh clone, as in CI).
step build "${NPM[@]}" run build
step unit npx vitest run --project unit
if [[ $LEVEL != quick ]]; then
  step integration bash scripts/integration.sh
  step audit "${NPM[@]}" audit --audit-level=high
fi
if [[ $LEVEL == smoke ]]; then
  step smoke bash deploy/smoke-test.sh
fi

DIRTY=$(git status --porcelain | wc -l | tr -d ' ')
{
  echo "# Pipeline checks: $LEVEL"
  echo
  echo "- When (UTC): $STAMP"
  echo "- Branch: $(git branch --show-current) · commit $(git rev-parse --short HEAD) · uncommitted files: $DIRTY"
  echo "- Node $(node -v) · result: $([[ $FAILED == 0 ]] && echo PASS || echo FAIL)"
  echo "- Logs: \`$OUT/\`"
  echo
  echo "| Step | Result | Time | Command |"
  echo "|---|---|---|---|"
  printf '%s\n' "${ROWS[@]}"
  echo
  echo "Test counts (from the logs):"
  for log in unit integration; do
    [[ -f $OUT/$log.log ]] || continue
    sed 's/\x1b\[[0-9;]*m//g' "$OUT/$log.log" | grep -E '^\s+Tests\s+' | sed "s/^ *Tests */- $log: /" || true
  done
} >"$SUMMARY"

echo "Summary: $SUMMARY"
exit $FAILED
