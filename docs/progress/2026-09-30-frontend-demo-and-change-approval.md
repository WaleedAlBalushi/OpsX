# Progress Milestone — Frontend Demo and Change Approval

**Date:** 2026-09-30

## Milestone Summary

OpsX moved from a backend-complete MVP into a working end-to-end operational demo.

The project now has a React/Vite/TypeScript frontend connected to the real OpsX API, expanded demo topology through the full log-delivery pipeline, dashboard investigation workflows, and a proposed management Change Approval prototype.

## Backend / Demo Model Updates

The mock/demo model was expanded to include explicit SIEM and processing stages.

Current representative chain:

```text
SERVER-04 / SERVER-STALE / SERVER-NODATA
    -> COLLECTOR-01
    -> VPN-01
    -> SIEM-01
    -> PROCESSOR-01
```

Current representative assurance states:

```text
SERVER-04        HEALTHY
SERVER-STALE     CRITICAL
SERVER-NODATA    UNKNOWN
COLLECTOR-01     HEALTHY
VPN-01           WARNING
SIEM-01          CRITICAL
PROCESSOR-01     HEALTHY
INGESTION_USAGE  WARNING
```

`INDEXING_FAILURE` is now mapped to `SIEM-01` rather than the collector, making the demo pipeline semantics clearer.

## Frontend Features Added

Implemented dashboard capabilities now include:

- assurance summary cards;
- dashboard insight diagrams;
- operational pipeline visualization;
- ingestion/license utilization gauge;
- integration-health visualization;
- Active Issues queue;
- operational activity timeline;
- customer/service cards;
- responsive multi-column layout.

## Investigation Flow

The dashboard can now open a specific finding directly in the service investigation view.

The service view shows:

- pipeline stages;
- topology edges;
- selected component status;
- Expected vs Actual evidence;
- related operational events;
- potential dependency impact;
- troubleshooting guidance;
- service-level findings.

## Change Approval Prototype

A proposed management workflow was added after feedback that the change-management use case is more valuable as an approval process than as reporting alone.

Prototype steps:

```text
1. Change Request
2. Operational Impact Review
3. Management Approval
```

The impact-review step reuses existing OpsX impact and assurance information.

Prototype decisions:

```text
Approve
Reject
Request Changes
```

This is frontend-only demo behavior and is not yet persisted or authorization-controlled.

## Operator Experience

Added root-level:

```text
opsx.sh
```

The script provides menu and command modes for:

```text
start
restart
stop
status
logs
test
rebuild
open
```

This reduces the need to manually manage Docker Compose and the Vite frontend in separate terminals.

## Testing

Backend automated suite remains at 30 tests.

The integration assertion for the indexing failure was updated to the new `SIEM-01` mapping.

Frontend TypeScript/Vite production build was successfully validated after the UI additions.

## Documentation Updated

This milestone triggered updates to:

- current state;
- MVP scope;
- roadmap;
- API documentation;
- UI documentation;
- deployment documentation;
- testing documentation;
- architecture documentation;
- open questions;
- Change Approval proposal documentation.

## Next Milestone

The next milestone should focus on **SOC Engineering validation and first real integration planning**, not another core redesign.

Primary next decisions:

- authoritative expected-state source;
- first real SIEM/monitoring connector;
- approved read-only access;
- real topology source;
- production identity/RBAC;
- whether Change Approval enters official persisted scope.
