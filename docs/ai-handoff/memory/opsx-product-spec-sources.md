---
name: opsx-product-spec-sources
description: Where the agreed OpsX product vision lives (design canvases) and how the user wants it used — read before any OpsX UI/feature work
metadata:
  node_type: memory
  type: feedback
  originSessionId: d9360c2e-5bf2-46e8-b3e3-500fe887e2f6
  modified: 2026-10-28T11:43:58.823Z
---

The agreed OpsX product vision is in the user's Claude artifacts, not only in the repo:
- "OpsX Platform" design canvas (https://claude.ai/artifact/FEJMjkJeiUuMj6NuEdxgxA) — 28 screens: categories, pages, flows, look.
- "OpsX Level-Up Plan" canvas (https://claude.ai/artifact/4dQeXPBvTrmeSeZKRDgeec) — usefulness for SOC engineers: Control Tower 8 questions, "what changed" feed, incident case with evidence pack and "what changed before it broke", grouping by dependency + neighbour checks, normal range / indexing lag / SLO error budget, verified recovery, Internal Issues (visibility lost), Assets mapped/unmapped/never seen, pipeline view, canary.
- Also "OpsX Reshape Plan" and "OpsX Workspace Mockups" artifacts.

**Why:** On 2026-10-28 the user was very unhappy: I built status pages from my own interpretation and lost the agreed idea of making OpsX genuinely useful for SOC engineers. They rejected both my own design and a literal 1:1 copy of the canvas.

**How to apply:** Before building any OpsX page or feature, read the relevant canvas screens and the Level-Up Plan; take the ideas (features, flows, questions answered) and implement them natively in the dashboard's components with real data only. Confirm the idea list with the user before large builds. See [[opsx-direction-2026-10]].
