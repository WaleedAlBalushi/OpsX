---
name: opsx-discuss-before-building
description: "For each new OpsX roadmap item, discuss the design and open questions with the user and get agreement before writing any code"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d9360c2e-5bf2-46e8-b3e3-500fe887e2f6
  modified: 2026-11-01T07:25:45.335Z
---

On 2026-11-01 the user said "let's get back to what we stopped on" and I started building I-1 (blind spots) straight away; the user stopped me: "why you directly work, let's discuss first and see our goals".

**Why:** the user wants to agree goals and design per item first; building early wastes work and tokens and skips their input (thresholds, lab facts like BOTSv3 timestamps, HEC vs forwarders).

**How to apply:**
- For a new roadmap item, first present the goal gap, the proposed design (rules, thresholds, what engineers see) and the questions. Wait for answers, then build.
- "Get back to what we stopped" means resume the discussion, not start coding.
- Small fixes the user explicitly asks for can still be done directly.
- Related: [[opsx-roadmap-file]], [[opsx-senior-soc-vision]].
