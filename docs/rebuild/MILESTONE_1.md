# Milestone 1: the SOC workflow on real lab data

Goal (owner, 24 Nov 2026): one real workflow, end to end, next to old OpsX:
**monitoring → detecting → investigating → impact → recovery → verification → reporting**.
- Data: real Splunk reads from the lab, through read-only connections. Nothing invented.
- Old OpsX is the functional baseline: its rules and tests are ported, not rewritten.
- The prototype is the visual reference.

## Slices (each one: build → `check.sh` → push → owner pulls and tests)

| # | Slice | What it brings | Status |
|---|---|---|---|
| 1 | SOC rules + Splunk reads | `packages/assurance` (checks, states, baselines, situations, known problems, licence explanation, KPIs, lab scenario judging, notification text) and `packages/splunk` (REST client with pinned TLS, reads, doctor steps). Old tests ported. | **Locally Verified**, 24 Nov: 157/157 old tests pass unchanged (baseline on `main` `0d33fee`: 157/157) |
| 2 | Data model | Migration `0008_soc`: Splunk connections (token sealed), expectations / baseline, results, alarms, situations, all per tenant with forced RLS. **Customer = tenant**, so each customer is isolated by the existing RLS. | Next: confirm the mapping |
| 3 | Splunk connection + doctor | Add a connection in Admin (read-only token), run the doctor, discover what Splunk reports. Runs in the `discovery` worker queue. | Planned |
| 4 | Check runner | The 5-minute check run as a Temporal workflow (A4): results, alarms open and close, recovery needs consecutive healthy checks | Planned |
| 5 | Investigation | Situations, the "Why" page (expected vs observed, evidence, next checks), impact path | Planned |
| 6 | Recovery, verification, report | Verified recovery, lab scenario rerun, KPIs and report; side-by-side page against old OpsX | Planned |

## What only the server can test

The lab Splunk servers have private addresses in the AWS VPC (172.31.x). They are reachable from the server, not
from a developer machine.
- Live reads (slice 3 onwards) run on the server's OpsX Next stack.
- That needs new read-only Splunk tokens, issued by you (decision B1).
- The tokens are entered in the OpsX Next UI, sealed, and never put in chat or git.

## Changes made while porting (behaviour unchanged; the old tests prove it)

- **Strict types:** 25 places where `noUncheckedIndexedAccess` needed an explicit check, in `checks.ts`, `kpis.ts` and `situations.ts`.
- **One new error:** `rootOf([])` now throws a clear error. Before, it returned `undefined`, which would have crashed further down.
- **Pure functions moved** out of old I/O modules into the pure package:
  - `infrastructureCondition` and `resourcesOf`, from `console.controller.ts` → `states.ts`;
  - `reportingProposal`, from `discovery.ts` → `baseline.ts`;
  - `formatSituation` and `slackUrl`, from `notify.ts` → `notify-format.ts`. Sending stays for the worker.
- **One rename:** the doctor's simple index summary in `splunk.ts` is now `IndexSummary` / `parseIndexSummary`. It clashed with the richer `IndexActivity` in `splunk-reads.ts`.
