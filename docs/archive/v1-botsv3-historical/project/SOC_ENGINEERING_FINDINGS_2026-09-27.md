# SOC Engineering Findings — 2026-09-27

**Status:** Confirmed meeting notes / working reference  
**Purpose:** Preserve facts learned directly from SOC Engineering and separate them from assumptions.

## Confirmed Operational Picture

The SOC Engineering discussion established a useful reference flow for managed log delivery:

```text
Customer / Managed Sources
- Linux / Windows hosts
- Routers / switches
- Network devices
- Cloud applications/services such as AWS, Microsoft 365 and Azure
- Other log-producing systems
        ↓
Collector
        ↓
Network transport / VPN tunnel
        ↓
SIEM / Indexer
- examples discussed: Splunk, Microsoft Sentinel, others
        ↓
Internal indexing / filtering / processing
```

Exact products and topology can vary by customer or organization. OpsX must therefore model this as a generic dependency chain rather than hard-code one vendor topology.

## Confirmed Problems Worth Assuring

SOC Engineering specifically highlighted operational issues including:

- license / ingestion issues;
- SIEM errors;
- host/source not reporting.

The meeting also reinforced the need to inspect operational error logs while distinguishing important actionable errors from known noise that does not require attention.

## Product Direction Reinforced by the Meeting

OpsX should help an engineer answer:

> Is the end-to-end log delivery path healthy, and if not, where in the path is the problem?

The first reference domain should therefore cover the chain:

```text
Source / Host
    -> Collector
    -> Transport / VPN
    -> SIEM / Indexer
```

Useful initial assurance areas include:

- source/host reporting and last-seen freshness;
- collector health where observable;
- transport/VPN health where observable;
- SIEM/indexer operational health;
- ingestion/license/capacity conditions;
- important operational errors;
- integration/data confidence.

## Troubleshooting Direction

A guided troubleshooting view was discussed as a useful direction to reduce repeated scripts and command-heavy investigation.

The safe first version should be read-only guidance, for example:

```text
Host not reporting
  -> check last event
  -> check collector status
  -> check transport/VPN status
  -> check SIEM/indexer state
  -> check related operational errors
  -> show approved runbook/command references
```

Executing commands, changing infrastructure, restarting systems, or other remediation remains outside the initial MVP.

## Still Unknown

The meeting did not yet establish all implementation details. Important unknowns remain:

- exact authoritative source for customer/service baselines;
- exact SIEM/indexer APIs or data access methods;
- exact collector technologies and health interfaces;
- how VPN/transport health can be observed;
- where license/ingestion capacity data is exposed;
- which SIEM/internal logs contain the operational errors OpsX should consume;
- the list of known benign/no-action errors vs actionable errors;
- exact freshness and severity thresholds;
- approved credentials/read-only access;
- pilot environment and approved real data.

These stay configurable/mockable until confirmed.
