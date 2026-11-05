# 2026-11-04 · Design polish, steps 3–5 (every page) and a fixed sidebar

Finishes the design polish so new ideas can start. Same rule as steps 1–2 (UI_GUIDE §1.8): **verdict → numbers →
limit bar → evidence**, one primary action.

## What changed

| Page | Now opens with |
|---|---|
| **Home** | "3 situations need you" / "Every customer on promise" / "Checks are not current"; one fact strip (customers on promise, open situations and alarms, telemetry SLO, cannot verify now); **Open the worst situation**. "Needs you now" lists **one row per situation** (shared cause), then setup steps, top 5. Licence per customer as a small limit bar. The time window sits on the SLO chart it changes |
| Telemetry · Sources | The summary title is the answer: "3 of 6 sources not reporting" |
| Telemetry · Ingestion & licence | All customers: "1 customer over the allowance" + facts; each row a limit bar with "x of y MiB". One customer: the check's verdict ("Over the allowance by 14.7 MiB"), facts and a limit bar |
| Telemetry · SIEM health | "Every Splunk can receive, index and search" / "1 Splunk with a problem on the data path"; facts split **problems on the data path** from **other warnings** (a red IOWait cannot stop data); each server card says it in one line ("IOWait red · not on the data path") |
| Telemetry · Delivery check | The answer, then one fact strip (happened, received, arrived late, missing even now, indexing delay); the proof (searches, fingerprint, signature) stays visible because it is printed |
| Issues · Action queue | Each row's title is its verdict ("Not reporting for 37 min"), the check name below; the issues API now returns the check kind and limits |
| Issues · Situations | "3 open situations · 5 alarms" + facts; the table shows each situation's probable cause |
| Customer page | State and the answer ("On promise" / "5 open alarms · …"), then Telemetry / Service / Infra / licence / checks as facts |
| Infrastructure, server page | "All 2 servers healthy" / "1 server low on disk"; the server page: "Splunk Lab: IOWait red · not on the data path", CPU / memory / disk as facts, what OpsX found in one line (the uppercase "WHAT OPSX FOUND" label is gone) |
| Splunk logs, Coverage, Change Approval, Onboarding | KPI rows replaced by a verdict card ("Nothing worth a look", "87% of promises can be verified now", "2 requests waiting for your decision", "1 connection needs fixing") |
| Service report | KPI tiles → one fact strip (prints the same) |
| Everywhere | `Verdict` component in `kit.tsx`; no coloured card edges left (customer cards, change requests, doctor tiles, cause map) |
| **Sidebar** | Fixed on desktop: stays in place while the page scrolls, scrolls inside itself if the menu is long |

Not changed on purpose: Assurance KPIs (the numbers are the page), Playbooks, Lab, Connections, Admin and Account
(tools and forms; they got the screen-shape work).

## Verified

- Server unit tests 190 passed; web tests 9 passed (new: Splunk health on/off the data path).
- All 33 pages at 390 / 768 / 1024 / 1440 / 1920 px (both themes): no console errors, nothing off screen; only the two
  diagrams and the coverage matrix scroll inside their card on a phone (on purpose).
- Fixed sidebar: page scrolled 630–1190 px, the sidebar stayed at the top.
- Smoke test: 166 passed, 0 failed.
