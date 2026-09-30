# OpsX Change Approval

**Status:** Proposed management workflow; frontend prototype implemented; backend persistence not yet approved  
**Last Updated:** 2026-09-30

## Purpose

OpsX Change Approval is intended to help management make a production-change decision with operational context.

The goal is not to replace a full ITSM platform. The goal is to combine a proposed change with information OpsX already understands:

- target component;
- dependency relationships;
- affected services/customers represented in OpsX;
- current assurance state;
- current operational issues.

Core idea:

> **Approve a change with visibility into what may be affected and what is already unhealthy.**

## Current Prototype Flow

```text
Step 1
Change Request
    |
    v
Step 2
Operational Impact Review
    |
    v
Step 3
Management Approval
```

## Step 1 — Change Request

Current prototype fields:

- change title;
- owner/team;
- target managed component;
- planned start time;
- planned end time;
- expected impact.

The current frontend starts with a demo change such as a shared collector upgrade.

## Step 2 — Operational Impact Review

The prototype calls the existing OpsX impact endpoint for the selected component:

```text
GET /impact/:componentId
```

It combines the result with current assurance findings to show:

- selected target component;
- pipeline stage/component type;
- number of potentially affected customers represented in current findings;
- number of potentially affected services represented in current findings;
- mapped dependent components;
- current non-healthy assurance states within the modeled impact scope;
- expected change impact entered by the requester.

Important language:

> **Potential dependency impact is modeled exposure, not confirmation that an outage will occur.**

## Step 3 — Approval Decision

Current demo decisions:

```text
APPROVED
REJECTED
REQUESTED_CHANGES
```

The approver can add a comment.

The current frontend shows a demo change ID and renders the decision result.

## Current Technical Boundary

The feature is currently implemented only in the frontend.

It uses:

```text
GET /assurance
GET /impact/:componentId
```

It does **not** currently have:

- change database tables;
- change REST write APIs;
- approval persistence;
- approval history persistence;
- authenticated requester identity;
- authenticated approver identity;
- RBAC;
- audit-grade immutable decisions;
- notification integration;
- ServiceNow/ITSM integration.

Refreshing/closing the prototype loses its decision state.

## Safety Principle

A planned or approved change is contextual information.

It must not automatically:

- hide a Critical finding;
- downgrade a Warning/Critical finding;
- mark a component Healthy;
- suppress operational evidence;
- claim a finding is caused by the change without evidence.

Example:

```text
SIEM-01
CRITICAL
INDEXING_FAILURE

Related approved change:
CHG-1042
SIEM maintenance
```

The state remains `CRITICAL`; the change is additional context.

## Multi-Customer Use Case

The feature is particularly useful when a shared component supports multiple customers.

Example:

```text
Shared Collector
   |-- Customer A source
   |-- Customer B source
   `-- Customer C source
```

Before approving a change to the shared collector, OpsX can use explicit dependency mappings to show potential scope.

## Proposed Future Backend Model

Only if SOC Engineering accepts the workflow, a future backend could introduce concepts such as:

```text
changes
change_targets
change_approvals
change_history
```

Possible lifecycle:

```text
DRAFT
  -> PENDING_APPROVAL
      -> APPROVED
      -> REJECTED
      -> REQUESTED_CHANGES
```

Execution lifecycle after approval could later include:

```text
APPROVED
  -> IN_PROGRESS
  -> COMPLETED / FAILED / CANCELLED
```

Exact statuses should not be finalized until requirements are confirmed.

## Questions Required Before Persistence

See `OPEN_QUESTIONS.md` for the authoritative list.

Key decisions include:

- Is OpsX the change system of record or an approval/context layer over ITSM?
- Who can request changes?
- Who can approve?
- Are multiple approval stages required?
- Which fields are mandatory?
- What audit/retention rules apply?
- What notifications are required?
- How should changes link to customers/services/components?

## Demo Message

Suggested explanation:

> **OpsX Change Approval helps management understand the operational and dependency impact of a proposed change before approving it.**

The feature is intentionally presented as a proposed management extension until SOC Engineering confirms the final workflow.