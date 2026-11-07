---
name: opsx-engineering-workspaces
description: 2026-11-06 direction replacing "no AWS tab": dedicated workspaces incl. AWS Operations, stages 1-3 done locally, AWS connector needs approval
metadata:
  type: project
---
Direction from 2026-11-06: main nav has dedicated Topology & Dependencies, Ingestion & Licensing, Splunk Operations and AWS Operations, all on one assurance model. Replaces the earlier "no AWS, no region map" limits in [[opsx-final-direction-2026-11-06]] and [[opsx-frontend-rebuild]].

**Why:** user wants OpsX as the central SOC Engineering platform for monitoring services and supporting infrastructure.

**How to apply:** AWS stays strictly read-only, never fabricated. Stage 4 (real lab AWS connector) starts only after the user approves docs/AWS_OPERATIONS_DESIGN.md. Status in docs/progress/2026-11-06-engineering-workspaces.md. Contracts, GRC, ITSM and analyst work stay out.
