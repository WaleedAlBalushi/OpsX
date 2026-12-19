# OpsX Open Questions

**Status:** Active  
**Last Updated:** 2026-09-30

This file tracks facts that still require confirmation. Do not guess them.

## Confirmed Direction from SOC Engineering

The first reference operational chain is:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing
```

Important problems confirmed:

- license / ingestion issues;
- SIEM errors;
- host/source not reporting;
- operational errors where some are important and some can be ignored.

The current frontend/demo now represents these areas directly.

## Baseline / Expected State

### OQ-001 — Baseline source
Where does the authoritative expected customer/service/source inventory live?

**Status:** TBD

### OQ-002 — Baseline granularity
Does it identify individual sources/components, package limits, relationships, or only summary values?

**Status:** TBD

## Source / Host Reporting

### OQ-003 — Last-event source
Which system/API/query provides source/host last-event or reporting state?

**Status:** TBD

### OQ-004 — Freshness thresholds
What thresholds apply per source/source type/customer?

**Status:** TBD

## Ingestion / License

### OQ-005 — Ingestion data source
Where are actual ingestion volume and license/capacity values exposed?

**Status:** TBD

### OQ-006 — Capacity rules
What Warning/Critical limits/tolerances should be used?

**Status:** TBD

## Collector

### OQ-007 — Collector technologies
Which collectors are used and what health/status data can be read?

**Status:** TBD

### OQ-008 — Collector/customer mapping
How are sources/customers mapped to collectors?

**Status:** TBD

## Transport / VPN

### OQ-009 — VPN/transport health source
Which system can show tunnel/transport availability and state?

**Status:** TBD

### OQ-010 — Topology mapping
Can OpsX determine which collector/customer pipeline uses which tunnel/path?

**Status:** TBD

## SIEM / Indexer

### OQ-011 — SIEM platforms in pilot
Which SIEM/indexer system should the first real connector support?

Examples discussed include Splunk and Microsoft Sentinel, but the pilot target is not fixed.

**Status:** TBD

### OQ-012 — SIEM access method
Which approved interface is available: REST/API, SDK, query interface, export, other?

**Status:** TBD

### OQ-013 — SIEM health/error sources
Which indexes/logs/endpoints contain the operational errors and health information OpsX should consume?

**Status:** TBD

## Operational Errors

### OQ-014 — Important vs ignorable errors
What known error codes/messages should be classified as Ignore/Info/Warning/Critical?

**Status:** TBD

### OQ-015 — Error ownership
Who maintains/approves error-classification and noise-suppression rules?

**Status:** TBD

## Dependencies / Impact

### OQ-016 — Relationship source
Where can OpsX obtain trustworthy mappings between source -> collector -> transport -> SIEM/indexer -> processing?

**Status:** TBD

### OQ-017 — Shared components
Which collectors/transports/indexers/processors serve multiple customer environments?

**Status:** TBD

## Troubleshooting / Runbooks

### OQ-018 — Existing scripts/runbooks
Which scripts, commands or runbooks do SOC Engineers currently use for common issues?

**Status:** TBD

### OQ-019 — Approved display
Which commands/runbook references may OpsX display in read-only troubleshooting guidance?

**Status:** TBD

## Integrations / Access

### OQ-020 — Read-only credentials
Which systems can provide approved read-only accounts/tokens/queries?

**Status:** TBD

### OQ-021 — Network restrictions
What VPN/VPC/allowlist/proxy/certificate requirements apply to OpsX connectors?

**Status:** TBD

## Pilot / Validation

### OQ-022 — Pilot environment
Will first validation use a test/lab environment, sanitized data or a managed customer?

**Status:** TBD

### OQ-023 — Allowed operational data
What fields/data may be stored by OpsX and what must be masked/excluded?

**Status:** TBD

## Authentication / Deployment

### OQ-024 — Organization authentication
Which SSO/identity provider should be used for a real deployment?

**Status:** TBD

### OQ-025 — Production hosting
Where would the first real OpsX instance run?

**Status:** TBD

The generic project remains self-hostable through Docker Compose regardless of this answer.

## Retention / Governance

### OQ-026 — Retention
How long should observations, operational events, assurance history and future approval history be retained?

**Status:** TBD

## Change Approval / Management Workflow

The direction has changed from a reporting-only idea toward an **approval-focused workflow**. The current frontend prototype demonstrates Change Request -> Impact Review -> Approval Decision.

The following details remain open before backend implementation.

### OQ-027 — Official scope
Should Change Approval become an official persisted OpsX capability after prototype review?

**Status:** Review required

### OQ-028 — System of record
Should OpsX own the authoritative change record, or should it integrate with ServiceNow/another ITSM as the system of record?

**Status:** TBD

### OQ-029 — Requester roles
Who is allowed to create and submit a change request?

**Status:** TBD

### OQ-030 — Approver roles
Who can approve/reject/request changes?

**Status:** TBD

### OQ-031 — Approval levels
Is one approval sufficient, or are multiple approval stages/teams required depending on risk/customer/component?

**Status:** TBD

### OQ-032 — Required change fields
Besides title, owner, planned window, target and expected impact, which fields are mandatory?

Examples to confirm:

- implementation plan;
- rollback/backout plan;
- testing/validation plan;
- risk level;
- maintenance reference;
- customer notification requirement.

**Status:** TBD

### OQ-033 — Change targets
Should a change link directly to components, services, customers, environments, or all of them?

**Status:** TBD

### OQ-034 — Approval audit
What identity, timestamp, comment, history and immutability requirements apply to approval decisions?

**Status:** TBD

### OQ-035 — Active-change operational behavior
When an approved change is active, should OpsX only display it as context or influence any workflow behavior?

Current safety rule: **it must not hide or downgrade real assurance findings.**

**Status:** Context-only is the current safe default; final requirement TBD

### OQ-036 — Notifications
Should request/approval/rejection notifications be sent, and through which approved channels?

**Status:** TBD

## Future Write / Remediation Boundary

### OQ-037 — Production write actions
Could any remediation/write capability ever be approved after separate security and architecture review?

**Status:** Future / TBD

Current core rule: no automatic production remediation/write actions.

## Rule

If an answer is required and has not been confirmed:

> Keep the design configurable/mockable and mark it `TBD`. Do not invent organization-specific facts.
