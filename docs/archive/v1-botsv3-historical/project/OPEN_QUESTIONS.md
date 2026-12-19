# OpsX Open Questions

**Status:** Active  
**Last Updated:** 2026-09-27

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

These are no longer open conceptual questions.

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
Which SIEM/indexer systems should the first real connector support?

Examples discussed include Splunk and Microsoft Sentinel, but the pilot target is not yet fixed.

**Status:** TBD

### OQ-012 — SIEM access method
Which approved interface is available: REST/API, SDK, database/query, export, other?

**Status:** TBD

### OQ-013 — SIEM health/error sources
Which indexes/logs/endpoints contain the operational errors and health information OpsX should consume?

**Status:** TBD

## Operational Errors

### OQ-014 — Important vs ignorable errors
What known error codes/messages should be classified as ignore/info/warning/critical?

**Status:** TBD

### OQ-015 — Error ownership
Who maintains/approves the error classification/noise-suppression rules?

**Status:** TBD

## Dependencies / Impact

### OQ-016 — Relationship source
Where can OpsX obtain trustworthy mappings between source -> collector -> transport -> SIEM/indexer?

**Status:** TBD

### OQ-017 — Shared components
Which collectors/transports/indexers serve multiple customer environments?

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
Will the first real validation use a test/lab environment, sanitized data or a managed customer?

**Status:** TBD

### OQ-023 — Allowed operational data
What fields/data may be stored by OpsX and what must be masked/excluded?

**Status:** TBD

## Authentication / Deployment

### OQ-024 — Organization authentication
For the Beyon deployment, which SSO/identity provider should be used?

**Status:** TBD

### OQ-025 — Production hosting
Where would the Beyon instance eventually run?

**Status:** TBD

The generic project remains self-hostable through Docker Compose regardless of this answer.

## Retention / Governance

### OQ-026 — Retention
How long should observations, operational events and assurance history be retained?

**Status:** TBD

## Future Workflows

### OQ-027 — Notification channels
If workflows are approved later, which channels are allowed?

**Status:** Future / TBD

### OQ-028 — Write/remediation boundary
Could any write/remediation capability ever be approved after separate design/security review?

**Status:** Future / TBD

Current project rule: **no production remediation/write actions in the MVP.**

## Rule

If an answer is required and has not been confirmed:

> Keep the design configurable/mockable and mark it `TBD`. Do not invent organization-specific facts.
