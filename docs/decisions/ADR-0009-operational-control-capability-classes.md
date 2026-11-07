# ADR-0009: Operational Control with Three Capability Classes

**Status:** Accepted
**Date:** 2026-11-07
**Amends:** ADR-0004 (read-only MVP integrations)

## Context

OpsX is a read-only monitoring and assurance platform. The product owner's long-term goal is a SOC Engineering
Operational Control Platform: interacting deeply with every authorized environment to collect information, investigate,
run diagnostic checks, analyze configuration and automate operational work, through Workflow Studio
(`docs/WORKFLOW_STUDIO_DESIGN.md`). ADR-0004 and the README describe OpsX as never acting on external systems, which is
stricter than this goal needs and blocks active diagnostics such as running a search or a status command.

## Decision

Every operation OpsX performs belongs to one class:

1. **Diagnostic**: reads information, runs searches, runs approved diagnostic commands, inspects configuration,
   collects evidence. Allowed for authorized resources, with permissions, limits, timeouts and audit, because
   diagnostics can also cost performance.
2. **Internal**: acts only inside OpsX (findings, evidence, reports, notifications on configured channels, workflow
   management). Allowed by OpsX role.
3. **External change**: changes a customer or third-party system (restart, configuration change, deployment,
   deletion). **Not allowed.** It needs its own decision (ADR-0010) and a security review before any of it is built.

Further:

- The **monitoring core** (assurance checks, System Playbooks, evidence collection) stays strictly read-only and
  independent of Workflow Studio, permanently.
- Diagnostic command execution uses **execution connections** separate from monitoring connections, with an approved
  command catalog, never a free shell. Monitoring access never implies command access.
- External changes, when allowed later, use **change connections** separate from both, with approval per action.
- Adapters take their identity from connections, so all of this works whether OpsX runs on AWS, on-premises or hybrid.

## Rationale

Being read-only should mean "doesn't change customer systems", not "passive". Classifying operations, not
integrations, lets OpsX investigate actively while keeping the change boundary explicit and enforced in the engine.

## Consequences

- The README's "Read-only" principle is reworded to: OpsX doesn't change customer systems; it reads and runs approved
  diagnostics, with limits and audit.
- Workflow Studio nodes declare their class; the engine refuses a class it isn't allowed to run.
- Phase 1 of Workflow Studio is externally read-only (class 1 through existing connectors) plus class 2.
- Remote diagnostics (AWS SSM, SSH, agent) follow in a later phase with their own security review; the adapter is chosen per environment.

## Revisit When

When the first external change is wanted: write ADR-0010 with its security review, approval model and rollback rules.
