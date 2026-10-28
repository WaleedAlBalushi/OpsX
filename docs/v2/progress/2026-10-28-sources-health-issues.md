# 2026-10-28 — Every source, Splunk health, Issues, customer day

## First real-lab results (from the previous milestone, commit 2c66f53)
- Aster allowance went **Degraded at 19.28 MiB**, then **Broken at 20.38 MiB** of 20 — confirmed by both Server 02's
  monitor and Splunk 01's own licence log. Data kept arriving: **Healthy**.

## What changed
| Part | Change |
|---|---|
| Customer day | `customers.timezone` (IANA, default UTC), set on the customer page ("Day starts in"). Aster: Asia/Bahrain |
| Allowance | Measured from the customer Splunk's `license_usage.log`, local midnight → now. Unknown if the log has no entry today or is > 15 min behind. Usage bar with the 80 % line on the Baseline tab. The UTC-day monitor cross-check was removed (different day) |
| Every source | Discovery learns hosts and sourcetypes per index with their rhythm and proposes "Host keeps sending" / "Sourcetype keeps arriving". One `tstats … by host sourcetype` per index per run serves all silence checks |
| Splunk health | Health report of every tested Splunk connection every 5 min (disk space, skipped searches, buckets, ingestion latency …). Shown on Connections; red/yellow/unreadable opens an issue. Shared connections (Server 02) included |
| Issues | New `issues` table and **Issues** page: what is not Healthy, why, since when. One cause = one row. Empty list is not called "all clear" unless checks ran in the last 15 min. Home KPI "Open issues" |
| Baseline tab | Tables instead of stacked cards, grouped by area, **Approve all**. Discovery says "N waiting for approval in total" instead of only "0 new" |

## Lab run (commit 830da60)
- 44 checks approved on Aster (17 hosts, 24 sourcetypes, index, allowance, retention): all telemetry **Healthy**.
- Allowance on the Bahrain day: **Broken 34.67 MiB of 20**. Confirmed by hand in Splunk 01: 7.79 MiB (21:00–24:00
  UTC the day before) + 27.07 MiB (since 00:00 UTC) = 34.86 MiB a few minutes later.
- Decision: the lab is not changed to make it green. OpsX's job is to show **why** → added the investigation below.

## Why? (follow-up)
Degraded/Broken allowance → breakdown by sourcetype and host, same time yesterday, MiB per hour. Stored with the
result and the issue (`issues.detail`). Unit tests 89, smoke 49/49. Searches not yet run against the lab.

## How it was tested
- Unit tests: 85 passed (new: Bahrain day boundary at 20:59:59/21:00 UTC, allowance from the licence log incl. no
  entry / stale, health report red/yellow/green/unreadable, host/sourcetype parsing and value safety).
- Migrations + issue SQL on a throwaway PostgreSQL 17: open → update in place → close when the item is superseded.
- `deploy/smoke-test.sh`: 49/49 (6 new: source subject format, day zone set/refused, issues "watching" counts).

## Not yet verified
- Not run against the AWS lab yet. The **health report response shape is not recorded** — parsed generically.
- `list_health` on the `opsx_reader` role: if missing, the health check shows Unknown with the fix.
- UI built and type-checked, not yet viewed in a browser.
