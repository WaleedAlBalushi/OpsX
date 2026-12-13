# Automation and change

What runs by itself, what a person has to approve, and how everything is recorded.

| Mechanism | Runs by itself? | Can change a customer's system? | Guide |
|---|---|---|---|
| Automatic investigations | Yes, when a problem opens | No | [engineering logic](../engineering/README.md#automatic-investigations) |
| Workflows | No: a person starts them | No | [workflow-studio.md](workflow-studio.md) |
| Operations | Never | **Yes**, after approval | [operations.md](operations.md) |
| Change requests | — | No: people do the work, OpsX verifies | [change-management.md](change-management.md) |
| Backup schedules | Yes | No: they read and store | [recovery](../recovery/README.md) |
| Change recording | Always | No | [change-tracking.md](change-tracking.md) |

## An action from the button to the history

<!-- diagram: automation/operation-execution -->
```mermaid
%% Purpose: one action from the button to the audit entry.
sequenceDiagram
  autonumber
  actor R as Requester
  participant A as API
  participant D as Database
  actor P as Approver
  participant O as Operator
  participant T as Target (AWS or server)
  R->>A: open the resource: what may I do now?
  A->>T: read an instance's state, read-only
  A-->>R: actions, each with the reason if it isn't available
  R->>A: preview
  A->>T: read the current state
  A-->>R: changes, impact, risk, approvals needed
  R->>A: request, with an idempotency key
  A->>D: operation with the state hash
  P->>A: approve (critical: with password, two people)
  A->>D: approval, the trigger refuses the requester
  O->>D: claim
  O->>T: read again: same state hash?
  O->>T: execute once, with the change role or fixed program
  loop until seen or timed out
    O->>T: read back
  end
  O->>D: outcome, every step, audit entry
  D-->>R: Change history shows it, it can be sent to a manager
```

<sub>Source: [operation-execution.mmd](../diagrams/automation/operation-execution.mmd) · [SVG](../diagrams/automation/operation-execution.svg)</sub>
<!-- /diagram -->

## Reports

<!-- diagram: automation/customer-reporting -->
```mermaid
%% Purpose: from a page to a signed document.
flowchart TB
  page["Any page with evidence"]
  cap["Capture: text, every table row,<br/>chart data, whole diagrams"]
  doc["Document of plain parts<br/>findings: confirmed, suspected, not available"]
  aud{"For whom?"}
  int["Internal copy<br/>secrets hidden"]
  cust["Customer copy<br/>other customers, staff, searches,<br/>addresses, AWS ids removed"]
  srv["Server: checks, cleans,<br/>numbers RPT-nnnnn"]
  sig["SHA-256 and Ed25519"]
  out(["A4 pages: PDF, PNG, CSV,<br/>signed file, or to a manager"])
  page --> cap --> doc --> aud
  aud --> int --> srv
  aud --> cust --> srv
  srv --> sig --> out
```

<sub>Source: [customer-reporting.mmd](../diagrams/automation/customer-reporting.mmd) · [SVG](../diagrams/automation/customer-reporting.svg)</sub>
<!-- /diagram -->

Guide: [reports.md](../operations/reports.md).
