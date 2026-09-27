# OpsX Integrations

**Status:** Integration framework planning  
**Last Updated:** 2026-09-27

## Purpose

OpsX is provider-neutral. External systems connect through adapters/connectors and are normalized before core logic consumes them.

> **New technology should normally require a new connector and mapping, not a redesign of OpsX.**

## First Reference Integration Domains

The first validated operational chain is:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
    -> Internal Processing / Error Logs
```

Relevant data domains now include:

| Data Domain | Example Source | Status |
|---|---|---|
| Source reporting / last event | SIEM/source monitoring | TBD |
| Ingestion / license capacity | SIEM/indexer/platform | TBD |
| Collector health | collector/monitoring platform | TBD |
| Transport/VPN health | network/VPN monitoring | TBD |
| SIEM/indexer health | Splunk/Sentinel/other | TBD |
| Operational errors | SIEM/platform internal logs | TBD |
| Expected baseline/inventory | CMDB/onboarding/config/manual import | TBD |

Examples such as Splunk and Microsoft Sentinel are reference systems, not hard-coded platform requirements.

## Supported Integration Patterns

Connectors may use where approved:

- REST/HTTP APIs;
- provider/cloud SDKs;
- read-only database views/queries;
- polling;
- webhooks;
- controlled CSV/file import;
- future event/stream mechanisms if justified.

## Connector Capability Model

Potential capabilities:

```text
TEST_CONNECTION
DISCOVER_RESOURCES
COLLECT_OBSERVATIONS
COLLECT_HEALTH
DISCOVER_RELATIONSHIPS
COLLECT_WORKFLOW_CONTEXT
```

Not every connector implements every capability.

## Canonical Normalization

Provider data must become stable OpsX concepts.

Examples:

```text
Provider A: last_seen=...
Provider B: latest_event_time=...
        ↓
OpsX: metric_key=last_event_at
```

or:

```text
Provider A: license_usage=94
Provider B: daily_ingest_ratio=0.94
        ↓
OpsX canonical observation/configured assurance input
```

## Operational Error Collection

Connectors may also produce normalized `OperationalEvent` records for relevant platform/SIEM errors.

OpsX then applies deterministic configurable rules:

```text
IGNORE
INFO
WARNING
CRITICAL
```

This allows known-noise suppression without hiding important errors.

## Resource Mapping

External identities map to internal `ManagedComponent` records.

A single component may be represented in more than one external system.

Provider-specific IDs must not leak into core schema as one-off columns.

## Integration Health

Track separately:

- last attempt;
- last success;
- failure/error;
- freshness;
- affected domain.

Integration failure must not create false Healthy service state.

## Mock-First Requirement

First connectors should include synthetic versions for:

- source/host reporting;
- ingestion/license;
- collector health;
- transport/VPN health;
- SIEM/indexer health;
- operational errors.

Mocks use exactly the same connector/normalization path as real integrations.

## Real Connector Documentation

For each approved real connector, document:

1. purpose/data domain;
2. authentication;
3. minimum read-only permissions;
4. transport/interface;
5. capabilities;
6. resources/endpoints used;
7. fields collected;
8. collection frequency;
9. mapping;
10. normalization;
11. retry/rate limits;
12. integration-health behavior;
13. freshness expectations;
14. sensitive-data handling;
15. mock/test strategy;
16. known limitations/open questions.

Never commit credentials or secrets.
