---
name: opsx-workflow-studio
description: Workflow Studio (n8n/Shuffle-like custom workflows) proposed 2026-11-07 in docs/WORKFLOW_STUDIO_DESIGN.md; architecture must be approved before building the engine
metadata:
  node_type: memory
  type: project
  originSessionId: 81d434c1-76f4-4a10-b764-a7a4a70e2eea
  modified: 2026-11-07T18:30:35.973Z
---

User asked (2026-11-07) for Workflow Studio: general-purpose visual automation (nodes, dynamic targets, schedules,
webhooks, versions, history), separate from fixed System Playbooks, must never disturb mandatory monitoring.
Direction agreed 2026-11-07: Operational Control Platform, 3 classes (diagnostic / internal / external change); ADR-0009 Proposed; Phase 1 externally read-only + internal ops; remote diagnostics later; external change needs ADR-0010. Proposal written in docs/WORKFLOW_STUDIO_DESIGN.md (not built): own TS graph interpreter + Postgres SKIP LOCKED queue,
separate workflow-runner container, React Flow editor, Target & Capability Registry over existing tables, node
contract with effect none/read/external/write. Phases 1–2 read-only.

**Why:** conflicts with README "Read-only" + ADR-0004 (no write/remediation) → ADR-0009 needed before Phase 3 write
actions. n8n can't be embedded without an Embed agreement; Temporal adds a cluster.
Approved + ADR-0009 Accepted 2026-11-07 (0ee839d). Phase 1 milestones 1–2 pushed 59ac7e6: engine server/src/workflows/, runner container workflow-runner, Studio /workflows (React Flow 12.12.0). Next: lab validation (AWS nodes on Stockholm), then Phase 2 (schedules, webhooks, loops, sub-workflows). Remote diagnostics adapter-neutral (SSM likely first).
**How to apply:** wait for the user's answers to §15 decisions before any engine code. AWS Stage 4a validated on the
Stockholm lab the same day (see [[opsx-final-refinement]]).
