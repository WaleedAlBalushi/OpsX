# OpsX Data Flow — Current Implementation

**2026-10-14.** Three distinct pathways coexist; older September-only mock diagrams are no longer exhaustive.

## 1. Read-only provider collection and normalization

```mermaid
flowchart LR
  Provider[Mock / Splunk Lab / Future Approved Provider] --> Connector[Connector Contract]
  Connector --> Discover[Discover Resources]
  Connector --> Observe[Typed Observations]
  Connector --> Events[Operational Events]
  Discover --> Mapping[External Identity Mapping]
  Observe --> DB[(PostgreSQL)]
  Events --> DB
  Mapping --> DB
  Connector --> Health[Integration Health]
  Health --> DB
```

The connector runner tests connection, optionally discovers resources/collects observations/events, maps external IDs where available, normalizes types and timestamps, persists records and logs integration health. Missing observation can reflect disconnected integration, unmapped resource or genuinely absent source data; none alone proves customer host DOWN.

## 2. Baseline evaluation and issue synchronization

```mermaid
flowchart LR
  Baseline[Active Service Baseline + Required Check] --> Evaluate[Rule Evaluators]
  DB[(Observations / Events)] --> Evaluate
  Health[Integration Data Health + Freshness] --> Evaluate
  Evaluate --> Result[Status, Confidence, Reason, Expected/Actual]
  Result --> Sync[Customer / Internal Issue Synchronizers]
  Sync --> Issue[(Issues, History, Notes)]
  Result --> UI[Read API -> React UI]
  Issue --> UI
```

Specialized evaluators include Source Freshness, Ingestion Usage/Estimate, Component Health, lab resource checks, internal Docker assurance, processing diagnostics and simulated queue assurance. `UNKNOWN` results must not be converted to Healthy or automatically close unresolved tickets. The issue lifecycle is episodic, bounded by scope and evidence.

## 3. BOTSv3 simulation (different trust boundary)

```mermaid
flowchart LR
  Original[Original Historical BOTSv3 in Splunk] --> Replay[Re-time and Synthetic Attribution]
  Replay --> Collector[SQLite Collector Queue]
  Collector --> Transport[SQLite Transport Queue]
  Transport --> HEC[Splunk HEC]
  SQLite[Queue State Snapshot] --> Publisher[queue-assurance.py]
  Publisher --> Assurance[(OpsX Assurance Results)]
  Assurance --> Tickets[(Customer Tickets)]
```

This path uses an **active lab HEC writer** and simulated queues, unlike the read-only collection connector. `indexingVerified: false` is explicit in queue publisher. Distinguish accepted HEC deliveries from actually indexed events.

## 4. UI data consumption

```text
React Router URL -> scoped `/api/...` fetch -> NestJS controller
  -> PostgreSQL query/rollup (already normalized)
  -> typed response -> summary / diagram / chart / evidence inspector
```

Current chart paths:

- Device: customer/device scoped numeric observations, 24h.
- Internal: local Docker samples, 6h, latest/5min.
- SIEM: per-Splunk integration index-level rolling metrics, 6h, latest/5min.
- Lab: queue assurance results, 6h, latest/5min; cumulative delivered counter.

**Never combine metrics across customer, SIEM platform and internal Docker domains without explicit scope labels or validated mapping.** For diagrams/axes/units see `../ui/DESIGN_SYSTEM.md`.