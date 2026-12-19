# 2026-11-02 · M2 Situations: correlation and probable root cause

**Goal:** many alarms become one situation with one probable root cause. Agreed with the user on 2026-11-02:
30-minute window, automatic grouping plus Split / Merge for engineers, one Slack message per situation, one
customer per Splunk (never shared), cross-customer only for "OpsX cannot read several Splunks at once". Built on
real customers and connections only; no test customer added to the platform.

## What was built

| Part | Where |
|---|---|
| Rules (pure, tested): path level of each issue, link types, 30-min window, probable root cause, placement and merges, potentially affected, measured impact, ruled out, Slack events | `server/src/assurance/situations.ts`, `situations.test.ts` |
| Worker job every cycle after the checks: place every open issue, refresh each situation's analysis, close recovered ones, notify Slack after the transaction | `server/src/assurance/correlate.ts`, `server/src/worker.ts` |
| Storage: `situations` table, `issues.situation_id`, `issues.situation_pinned` | `server/migrations/202611021000_situations.sql` |
| API: list, detail, acknowledge / assign / notes (situation or issue id), split, merge, confirmed cause | `server/src/assurance/situations.controller.ts` |
| Slack: one message per situation (opened, worse, resolved); single issues no longer notify | `server/src/notify.ts`, `runner.ts` |
| Issue "Why?" links its situation (banner, Open situation button) | `charts.controller.ts`, `web/src/pages/IssueWhy.tsx` |
| Lab: new lines prove one situation and the right root (whole feed, cannot read, forwarder lost, disk low) | `server/src/assurance/lab.ts`, `lab.test.ts` |
| Pages: Situations list (KPIs, worst first, root-cause level, resolved with confirmed cause) and situation page (causal chain diagram, impact, ruled out, changes, alarms with Split, workflow with Merge) | `web/src/pages/Situations.tsx`, `SituationDetail.tsx` |

Engineering review before building (`/gstack-plan-eng-review`): advisory lock shared by the worker and Split/Merge;
every open issue must land in a situation (issues no longer notify themselves); old acknowledge links with an issue
id keep working; merges refused across customers.

## Not included

- Splunk restart detection as a "change at the time" (needs a new splunkd.log search) — changes are change requests
  and changed expectations.
- Slack threads (need a bot token instead of webhooks), forecasts (M3), MTTD/MTTR (M4).

## Verified

- Unit tests: 157 passed (situation rules, Slack text, lab lines).
- Smoke test on a throwaway stack: 130 passed, 0 failed (new: placement by the worker, detail, issue link, 404/400,
  split/merge refused input, sign-in, cause only after recovery).
- Live check on a temporary local Splunk 10 (read-only role and token, pinned certificate, 4 hosts sending through
  HEC; Splunk and test stack removed afterwards; nothing added to the real platform):

| Scenario | Result |
|---|---|
| The whole feed stops (4 hosts + the index silent) | **One** situation "5 sources stopped together", root = the whole-index alarm, hosts linked by *same index*, impact "5 sources blind for N min" |
| OpsX loses access (Splunk stopped) | **One** situation "OpsX cannot read Splunk 01 – Aster" with all 6 alarms, 0 Broken (cannot read ≠ outage); the earlier health situation recorded as *merged*, not resolved |
| Recovery (Splunk and hosts back) | The 5 alarms closed after 3 healthy checks each; the situation closed as **verified**; the still-yellow health alarm moved to its own situation |
| Pages | Situations list, open / closed / merged situation pages, issue "Why?": no console errors, no sideways overflow, no clipped cards at 1440 px (dark, light) and 390 px |

## What the live check changed (rules found wrong on real data)

1. **Server health on the data path only.** The temporary Splunk's health report went yellow, then red, for IOWait
   while the hosts had simply stopped sending. The first rule ("the server explains anything on it") blamed IOWait.
   Now only failing parts on the data path (forwarding, inputs, indexing, queues, disk space, ingestion latency)
   explain silent sources — whatever the colour.
2. **Regrouped every cycle.** Alarms change while open (a silent source becomes "cannot read"). Grouping is worked
   out again each cycle; ids stay with the situation holding most of the alarms; situations emptied this way are
   recorded as merged. Open "cannot read" alarms of one Splunk are always one situation, whenever each opened.
3. **Ruled out = causes only.** Investigation steps that measure scope ("is any source still sending?") are not
   listed as ruled-out causes.

## Pre-push review (`/gstack-review`, core pass)

- A person's Merge could be undone when no rule links the alarms → pinned alarms of one situation stay together.
- A situation closed because its alarms were removed (connection deleted) or no longer watched (check not approved,
  customer paused) would have been called "Resolved, verified" in Slack and on the page → only a verified
  recovery (every alarm 3 healthy checks) is called resolved; the others say "not a verified recovery".
- First deploy would have re-announced problems Slack already heard about → situations made only of
  already-notified issues start as notified.
