---
name: opsx-design-polish-milestone
description: "OpsX design polish milestone agreed 2026-11-04 — rules, order, screenshot exception, push per step"
metadata:
  node_type: memory
  type: project
  originSessionId: 81d434c1-76f4-4a10-b764-a7a4a70e2eea
  modified: 2026-11-04T07:36:24.325Z
---

Agreed 2026-11-04 (user: "all recommended ok"): redesign so information reaches the SOC engineer clearly ("final design").
- Rules: verdict title ≤ 8 words; numbers in a fact strip, never inside sentences; each fact once per page; comparisons as a limit bar; evidence shows only what is on the data path, the rest folded with a reason; one primary button; no coloured left edges, right-aligned numbers, pale pills, one hue per chart. Keep Beyon navy/teal (brief wins over skills' taste). Render from check `detail` numbers, not the `explanation` sentence.
- Status: DONE 2026-11-04 — steps 1–2 f3100a3, screen shapes a4995b3, steps 3–5 + fixed sidebar 0fcea6c. Next: user brings new ideas (discuss first).
- Order: 1 shared pieces + UI_GUIDE → 2 issue + situation pages → 3 Telemetry + Home → 4 Customers, Infrastructure, Reports → 5 the rest.
- Push after each step (on the user's "push it"). Screenshots allowed for this milestone only, ~1 per redesigned page. Server check sentences (Slack/Reports) may be shortened to "verdict + numbers" (needs a short live check).
- Orryx app look unknown; the user gave no description, so use the Beyon palette.
- Skills installed 2026-11-04: impeccable (no binary/hooks), design-taste-frontend (app-screens.md only), emil-design-eng, break-ui, review/remove-animations.

**Why:** pages repeated one long sentence four times and showed irrelevant splunkd.log patterns as causes; engineers would ignore them. Related: [[opsx-no-screenshots-ui-guide]], [[opsx-pending-doc-fixes]].
