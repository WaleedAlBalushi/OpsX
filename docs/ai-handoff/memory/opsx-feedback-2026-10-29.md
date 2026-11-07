---
name: opsx-feedback-2026-10-29
description: "The user's 5 dashboard feedback points (29 Oct 2026) to discuss one by one before building — licence ownership, licence tab, package-driven setup, detailed change approval with email approve/reject, summary-first layout"
metadata:
  node_type: memory
  type: project
  originSessionId: d9360c2e-5bf2-46e8-b3e3-500fe887e2f6
  modified: 2026-10-29T07:33:48.265Z
---

Feedback given 2026-10-29 after the canvas build (commit 5194fb9). The user wants each point discussed separately (in depth where needed) before building, and expects improvements beyond the literal points ("make it more powerful").

1. **OpsX owns licence ingestion.** No central licence-monitor Splunk (Server 02 role); customer Splunks hold the data, OpsX measures licence itself.
2. **Licence & ingestion gets its own high-priority tab** (and a place on Home); the Issues page holds only issues.
3. **Packages drive setup.** A package defines licence allowance, health expectations, services, thresholds; new client = pick (or create) package and map it — no per-item coding/config.
4. **Change Approval in more detail:** choose customer → exact service/device → change; a field to type the approver's email; email arrives with Approve / Reject buttons. User will test it.
5. **Summary first, details on demand:** each page shows level/graph/diagram summary with buttons to drill down; avoid noisy pages so engineers instantly see what is happening.
6. **Easy to go through the customers** (added after the 5 points). Built same day: Ctrl+K search, sidebar customer list, portfolio cards, prev/next on customer page, Home "Needs you now" (not pushed until approved).

Later same day: user approved F2 global customer picker WITH an "All customers" summary option (built). Detection-rule health (skipped/failed correlation searches) is OUT of scope — it belongs to the detection department, maybe later. Features per user type (shift handover, SLA timers, manager reports, SSO) come LAST.

User also asked (29 Oct) for auto-investigation that runs commands on servers + a cause/harm map + a splunkd.log explorer. Built read-only: Splunk logs page (via _internal, no shell), splunkd.log step in investigations, cause→harm map on issues. Running commands on servers (SSH/SSM) NOT built — needs security design + user decision per AGENTS.md; options were proposed, awaiting answer.

Agreed order after that: 5 (summary first, rest of pages) → 2 & 1 (licence tab) → 3 (packages) → 4 (email approval, needs HTTPS/SMTP decisions).

**Why:** the user felt the platform covers the needs but is not ordered well and is noisy. **How to apply:** start with the point the user picks; follow [[opsx-product-spec-sources]] and verify per [[opsx-local-verification]].
