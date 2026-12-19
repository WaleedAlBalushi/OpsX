# 2026-11-08 · Server dependency security update

Follow-up to the note in `2026-11-08-workflow-studio-u2-data.md` about `npm audit` advisories.

## What changed
- `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express`: 12.1.0 → 12.4.0 (exact pins, all on the same version).
- What comes in with them (lockfile): express 5.3.0, body-parser 2.0.x–2.3.0 → 2.4.0, multer 2.4.x → 2.5.0, qs → 6.17.1.
- Fixes GHSA-27r3-jxmh-p828 (body-parser, high), GHSA-q7qp-rjg7-q26m (multer, high), GHSA-6pq8-jhm2-2vcw (qs, moderate).

## Verified
- `npm audit --omit=dev`: 0 vulnerabilities.
- `npm run build` clean; `npm test` 331/331 passed (26 files).
- `deploy/smoke-test.sh` on its throwaway stack (`opsx-v2-smoke`, image built with `npm ci` from the new lockfile):
  191 passed, 0 failed; stack and volume removed afterwards.

## Notes
- The full `npm audit` (dev deps included) still reports vite 8.3.0–8.3.2 and source-map-js (pulled in by vitest).
  These are dev/test-only and do not ship in the image (`npm ci --omit=dev`); a separate task is proposed.
