---
name: opsx-build-speed
description: User wants milestones built fast and token-light; gstack removed 2026-11-03; lean build workflow
metadata:
  node_type: memory
  type: feedback
  originSessionId: d9360c2e-5bf2-46e8-b3e3-500fe887e2f6
  modified: 2026-11-03T08:08:22.803Z
---

On 2026-11-03 the user noticed builds took over an hour (vs ~10 min before) and had gstack removed entirely ("eating the tokens"). Do not reinstall or reference gstack skills.

**Why:** long review skills, repeated smoke runs and real-clock waits on fresh temporary Splunks made M2/M2.1 slow and token-heavy.

**How to apply:** per milestone — short design review in my own words; one smoke test at the end (not after every fix); live check on a temporary local Splunk kept running during the session with short test limits (2–3 min), skipped for docs/page-only changes; short code review of the diff before asking to push. Live checks stay: they caught real bugs (see [[opsx-local-verification]]). Push only on the user's OK.
