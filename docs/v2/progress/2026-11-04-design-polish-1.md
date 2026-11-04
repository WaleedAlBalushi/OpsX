# 2026-11-04 · Design polish, steps 1–2 (shared pieces, issue and situation pages)

**Why:** pages were correct but hard to read. One check sentence did four jobs (number, normal, rule, meaning) and
was repeated as the table cell, the page title, the cause-map box and the hypothesis; splunkd.log errors that cannot
explain missing data (KV store, internal HTTP calls) were shown as causes. A SOC engineer would ignore such a page.

**Rule (UI_GUIDE §1.8):** every result is read as **verdict → numbers → limit bar → evidence**. The title is the
verdict in at most 8 words; the numbers sit in a fact strip, once per page; a value against a limit is a bar with a
tick; what OpsX checked is one line per step, with the full text and query behind "Details"; evidence that cannot
explain the problem is folded and labelled; one primary button, rare actions under "More ▾".

## What changed

| Part | Change |
|---|---|
| `web/src/facts.ts` | `readResult()` turns any check result into `{verdict, facts, limit}` from the check's stored numbers (`detail`), for volume, silence (index/host/log type), allowance, quality, forwarder and Splunk health. Unknown results say why ("OpsX cannot read the Splunk", "Still learning what is normal"), never OK or down. Tests: `web/src/facts.test.ts` (`npm test` in `web/`, runs the server's vitest — no new dependency) |
| `kit.tsx` | `FactStrip`, `LimitBar`, `Checked` |
| Issue page (`IssueWhy.tsx`) | Verdict card: state line, short title, facts, limit bar, one "Probable cause (not confirmed)" line, the situation in one line, Open situation / Acknowledge / More ▾. "What OpsX checked": problems first, then what to look at, then what was ruled out. Cause and impact map moved below; its "What OpsX saw" box (a copy of the title) removed |
| Situation page (`SituationDetail.tsx`) | The probable cause is the title; facts (alarms open, potentially affected, owner, acknowledged) replace four KPI cards; "Why OpsX thinks so" lists Evidence, Ruled out and Cannot see in one list; causal chain nodes say level and start only |
| Telemetry · Visibility gaps | Each row: verdict, a compact limit bar, the numbers in one line |
| Styles | Coloured card edges and tinted hero borders removed; table numbers use tabular figures |
| Relevance (server) | splunkd.log patterns are marked on or off the data path; only on-path ones reach the cause map. A Splunk health problem off the data path (red IOWait) is flagged `offPath` in the silent-source playbook, shown as "Unrelated", and no longer named as the probable cause (`concludeSilent`, same rule as situations) |
| One cause per page | An alarm in a situation shows the situation's probable cause (it weighs every alarm on the path) |
| Sentences (Slack, reports, lists) | Volume and allowance lead with the verdict: "Down 69% from normal: 2,260 events …", "Near the allowance (88.08%): 17.62 MiB of 20 MiB …" |

Also fixed: four stale doc spots (ROADMAP M2.1 row, `baseline.ts` comments, ASSURANCE_CHECKS "Silence allowed",
README roadmap diagram).

## Verified

- Unit tests: server 190 passed (new: an off-path Splunk problem is named, not blamed); web 8 passed.
- Smoke test: 166 passed, 0 failed.
- Live check on a temporary local Splunk 10 with a throwaway OpsX stack: three sources (fw01, fw02 on `pan:traffic`,
  win01 on `WinEventLog:Security`) discovered and approved; fw01 and fw02 stopped at 07:49.
  - Late at 07:55, Not reporting at 08:00 (Critical, 10 min), grouped into one situation "3 sources stopped together";
    Splunk's own red IOWait stayed its own situation.
  - **Found by the check:** the fw01 page said "Probable cause: Splunk itself reports problems" (the IOWait) while
    its situation said "a shared path before Splunk". Fixed as above; the page now shows the situation's cause and
    lists the IOWait as "Unrelated · not on the data path".
  - New allowance sentence seen live: "Within the allowance (46.57%): … of 0.01 MiB used on 2026-11-04 (UTC)."
- Pages (issue, situation, Telemetry): no console errors, no horizontal or card overflow at 1440 px (dark, light)
  and 390 px.

## Not changed yet

Telemetry's other sections, Home, Customers, Infrastructure, Reports and the remaining pages follow in steps 3–5.
