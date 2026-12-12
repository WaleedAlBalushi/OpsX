#!/usr/bin/env bash
# Build the web app exactly as the server's Docker build does (web/Dockerfile): a copy of web/ alone, with no parent
# node_modules to fall back on, `npm ci` from the lockfile, then `npm run build`. A local build can pass while the
# server's fails when something resolves only through a folder above web/ (25 Nov 2026: nav.test.ts imported vitest,
# found in a stray ../node_modules). Run before every push that touches web/. Needs a case-sensitive filesystem
# (Linux or WSL home, not /mnt/c): old OpsX has files whose names differ only in case.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DST="$(mktemp -d "${HOME}/.cache/opsx-web-check.XXXXXX")"
trap 'rm -rf "$DST"' EXIT
cd "$SRC"
# Same exclusions as web/.dockerignore.
tar --exclude=./node_modules --exclude=./dist -cf - . | tar -xf - -C "$DST"
cd "$DST"
npm ci --no-audit --no-fund >/dev/null
npm run build
echo "clean build: OK (as on the server)"
