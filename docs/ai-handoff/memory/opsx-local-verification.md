---
name: opsx-local-verification
description: "How to prove OpsX changes against a real Splunk and screenshot pages before pushing (user requires \"no fake data, verify before push\")"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d9360c2e-5bf2-46e8-b3e3-500fe887e2f6
  modified: 2026-10-28T20:08:51.317Z
---

Before pushing OpsX changes, verify end to end on the dev machine, not only unit/smoke tests:
- `splunk/splunk:latest` image is already present locally; run it temporarily, create a read-only role (search, list_health, _internal, _introspection), a token, pin the cert, send HEC events, connect a fresh OpsX stack (with worker) to it, approve the baseline, wait one worker cycle, check worker logs for failures. Remove everything afterwards.
- Page checks: headless Chromium via playwright in the scratchpad, text-only (no screenshots, see [[opsx-no-screenshots-ui-guide]]); missing libs (libnss3, libnspr4, libasound2t64) unpacked with `apt-get download` + `dpkg -x` and LD_LIBRARY_PATH (no sudo).

**Why:** On 2026-10-28 this caught a worker SQL bug ("inconsistent types deduced for parameter $2") that unit and smoke tests missed and that would have stopped all checks in production. The user explicitly asked that everything be checked with real data before pushing.

**How to apply:** For any change touching the worker, Splunk reads or issue lifecycle, run this live check before asking to push. Related: [[opsx-product-spec-sources]].

**Cleanup:** remove only what the check created, by name (`docker compose -p <project> down -v`, `docker rm -f -v <container>`). Never `docker volume prune` or other broad cleanup — it can hit ~/splunk-lab volumes the user must never lose (blocked once on 2026-11-02). Splunk on 127.0.0.1 is not reachable from the OpsX containers: `docker network connect --alias splunk01 <stack>_default <splunk>`.

