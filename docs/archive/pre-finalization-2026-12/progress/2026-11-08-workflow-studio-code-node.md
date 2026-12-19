# 2026-11-08 · Workflow Studio: Code node

Last step of `docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md` (details in §12).

## What changed
- `server/src/workflows/code.ts` (sandbox), node `data.code` (`nodes/code.ts`), migration
  `202611191000_code_nodes.sql` (admin switch). Pinned: `quickjs-emscripten-core` 0.32.0,
  `@jitl/quickjs-wasmfile-release-sync` 0.32.0 (`npm audit --omit=dev`: 0).
- Editor: code box for the Code node.

## Why a worker around QuickJS
Checked before building (scratch test): QuickJS stops endless loops and enforces memory, but very deep recursion
aborted the WebAssembly engine and crashed the whole Node process when the runtime was freed. Each run therefore gets
its own worker thread: such a crash ends only that worker; the next run works (unit test).

## Verified
- Unit tests (7): result as JSON and logs; no `require` / `process` / `fetch` / timers / `std` / `os`; endless loop
  stopped at the limit; deep recursion fails alone and the next run works; memory limit; errors with their line; the
  host's data can't be changed.
- Throwaway stack (real image): uptime on two servers → Collect → Code ranked the servers ("busiest lab-ssh01
  (2.88)"), log line kept; an escape attempt found nothing; an endless loop stopped after 200 ms (step failed, run
  continued); runner kept running. About 0.3 s per Code step.
- Server 355 tests, web 13, builds clean.
