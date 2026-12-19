# ADR-0004: Mock-First and Read-Only MVP Integrations

**Status:** Accepted  
**Date:** 2026-09-23

## Context

Real Beyon access, pilot environment and authoritative systems are not yet confirmed.

Development must continue without production credentials while preserving a path to real validation.

## Decision

- Build core OpsX using mock/synthetic/sanitized data first.
- Mock and real integrations must use the same adapter/normalization contracts.
- Approved production/pilot integrations are read-only in the MVP.
- Do not implement remediation/write actions against external operational systems.

## Rationale

This allows development before access approval and reduces operational risk during the internship.

## Consequences

- Mock adapters must behave like real integrations, including failures/staleness.
- Real adapters should replace mocks without bypassing normalization/persistence/assurance.
- Write/remediation capabilities remain future scope.

## Revisit When

Revisit if SOC Engineering explicitly approves a future operational workflow requiring controlled write actions and a separate security/design review is completed.

## Amendment, 19 December 2026: controlled write operations

Added in a documentation review. The decision above stays as written; this says what later records changed.

**What still holds**
- Reading stays read-only: connectors use least-privilege, read-only credentials (`AGENTS.md`, Security rules).
- Mock and real integrations shared one contract. The mock data left the product on 28 October 2026
  ([decision log](../archive/pre-finalization-2026-12/progress/HISTORY.md), a copy from the tag
  `archive/pre-finalization-2026-12`). Since then test data lives only in fixtures
  (`test/fixtures/`, `server/test/fixtures/`).

**What changed:** writes were introduced, each through one controlled path named in its record, and audited. A change
through the operations engine is previewed, allowed by a policy, approved by someone other than the requester (except
a recorded Admin Override, ADR-0013), executed once and read back. Routine backups differ: an engineer's *Back up now*
and saved schedules start at once; a backup that includes secrets needs a SOC lead or admin, and one that needs
downtime is not started (ADR-0026, amendment 1; `server/src/recovery/exports.controller.ts`).

| Record | Date | Write it allows |
|---|---|---|
| [ADR-0009](ADR-0009-operational-control-capability-classes.md) | 7 Nov 2026 | Formally amends this record: three capability classes; workflows read and note, changes need an operation |
| [ADR-0010](ADR-0010-external-change-operations.md) | 16 Nov 2026 | AWS change operations through the operations engine (accepted by the owner) |
| [ADR-0011](ADR-0011-splunk-service-control.md) | 28 Nov 2026 | Splunk start, stop and restart through a fixed wrapper |
| [ADR-0012](ADR-0012-splunk-search-studio.md) | 28 Nov 2026 | Splunk macro changes, with an approver |
| [ADR-0014](ADR-0014-splunk-config-explorer.md) | 29 Nov 2026 | Splunk configuration changes, a later addendum: built, **switched off** |
| [ADR-0016](ADR-0016-server-recovery-packages.md), [ADR-0026](ADR-0026-environment-recovery.md) | 1 and 9 Dec 2026 | Backups from a server to S3; OpsX restores nothing |
| [ADR-0027](ADR-0027-automatic-access-and-accountability.md) | 14 Dec 2026 | Read-only commands and AWS change roles set up by the connection |

**The "Revisit when" condition:** the owner's acceptance of the write records is in their status lines. The repository
holds no report of a separate security review: `docs/security/threat-model.md` is the project's own threat model, and
a security test by others has not been done ([limitations](../product/limitations.md#1-not-production-proven)).
