# 2026-11-05 · R3 Known Problem Matching

**Question it answers:** has this happened before — and was it the customer's side or ours, and what did we do?

**Why it matters (the SOC engineering view):** our SOC engineers are not responsible for customer endpoints; the
customer owns its devices, their configuration and its network. Our engineers are responsible for what reaches us and
for our side (collectors, forwarders, transport, Splunk, parsing, licence, OpsX). The most useful thing a past case can
say is "last time it was the customer's side — this is what we sent them" or "last time it was ours — this is how we
fixed it". That removes the start-from-zero investigation for recurring problems.

## What was built

| Part | What it does |
|---|---|
| Confirmed cause | After verified recovery only (refused before): a cause from a list grouped by side, **whose side** (customer · ours · not determined, defaulted from the cause, changeable), **what was done** (optional, ≤ 300 chars), who and when; audited |
| Cause list | Customer side: device or agent stopped · configuration change · network · planned work. Our side: collector or forwarder · network or transport to us · Splunk configuration, parsing or add-on · Splunk resources · scheduled search · monitoring itself. Not determined: volume change · other |
| Matching (`known.ts`, pure) | Past situations of the last 180 days, verified recovered with a confirmed cause, **same customer only** (shared Splunk: same Splunk). Strong: same check, or same kind of problem on the same Splunk (scheduler kept apart from health). Possible: same kind of check on another subject (same log type, another host). At most 3, strong and newest first |
| Where | Computed every cycle with the situation analysis (`seenBefore`); Situation page under the cause, Issue page, one Slack line: *Seen before (2×): customer side — … (date, fixed in N min). Done then: … Not proof it is the same cause.* |
| KPIs | "Confirmed causes": cause recorded of verified situations, our side, customer side, came back (by side) |
| Situations list | Resolved rows show cause, side and note; a cause can be picked by side |

## Verified on a temporary Splunk (deleted afterwards)

Throwaway OpsX + temporary Splunk with the R1 test source (fw01–fw03, generated test events only).

1. fw01 `pan:url` stopped → Partial reporting → situation.
2. Recording a cause before recovery → **refused** (409 "only after verified recovery").
3. Resumed → verified recovery → cause recorded: *Customer configuration change*, side defaulted to **customer**,
   note "sent the customer the gap times; they restored the URL logging profile".
4. Stopped again → the new situation showed **Seen before**: customer side, the cause, the note, "fixed in 8 min",
   "same check: fw01 · pan:url", strong, "not proof it is the same cause" — on the Situation page and the Issue page.
5. KPIs: cause recorded 1 of 1, customer side 1.
6. Pages: Situations, both situation pages, the issue page, KPIs at 390 / 768 / 1440 px, both themes — no errors,
   nothing off screen.

## Known limits

- Only as good as the causes engineers record; the KPI "closed without a cause" makes the habit visible.
- Same customer only: a problem seen at another customer is not shown (agreed).
- Causes recorded before R3 have no side; they count as "not determined".
- Matching is by rules on checks and Splunk servers, not on free text.

## Tests

Server 248 (9 new in `known.test.ts`), web 9, smoke 166, both builds clean.
