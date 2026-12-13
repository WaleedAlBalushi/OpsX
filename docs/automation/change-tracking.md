# Change history

Every change made through OpsX is recorded by itself, with what was seen elsewhere.

<!-- diagram: automation/change-recording -->
```mermaid
%% Purpose: how every change is recorded by itself and ends in one tamper-evident history.
flowchart LR
  w["Any write through the API"]
  job["Background jobs, operator,<br/>the database itself"]
  rec["Change recorder<br/>handler's own entry, or a generic one;<br/>failures too; secrets removed"]
  aud[("audit_log<br/>append-only")]
  trg["Database trigger<br/>every configuration row:<br/>before and after"]
  rc2[("record_changes")]
  subgraph other["Other sources"]
    ct["CloudTrail events"]
    rc["AWS configuration changes"]
    wf["Workflow runs"]
    cv["Change verification"]
    sp["Splunk's change tracker"]
  end
  ing["Worker, every minute:<br/>normalize, classify, find the customer"]
  chain[("activity_events<br/>each row holds the hash of the one before")]
  hist["Change history page<br/>before and after"]
  mgr["Send to manager"]
  ver["Verify: walk the chain"]
  w --> rec --> aud --> ing
  w --> trg --> rc2 --> ing
  job --> trg
  other --> ing --> chain --> hist --> mgr
  chain --> ver
```

<sub>Source: [change-recording.mmd](../diagrams/automation/change-recording.mmd) · [SVG](../diagrams/automation/change-recording.svg)</sub>
<!-- /diagram -->

## 1. Recording

The [change recorder](../../server/src/change-recorder.ts) wraps every write of a signed-in user. Most handlers write an entry in their own words; for the rest it writes a generic one. Failed and refused writes are recorded too. Below it, the database writes the value before and after of every configuration row that changed, whoever changed it. The design, and what is recorded where: [audit](../security/audit.md), [coverage](../security/audit-coverage.md). `redact()` removes values whose name or content looks like a secret.

## 2. One log from many sources

Each minute the worker copies new rows of `audit_log`, `record_changes`, CloudTrail, AWS configuration changes, Splunk's change tracker, workflow runs and change verifications into `activity_events` ([ingest.ts](../../server/src/activity/ingest.ts)). Rules:

- A missing actor stays empty.
- A configuration change isn't presented as an API call, or the other way round.
- Each row stores `SHA-256(previous hash + its own canonical content)`.

`opsxctl activity-verify`, or *Verify* on the page, walks the chain. A changed or deleted row shows as the first row that doesn't fit. Rows are kept 365 days; after that the oldest remaining row is the anchor.

## 3. Sending it to a manager

<!-- diagram: automation/send-to-manager -->
```mermaid
%% Purpose: sending one change, or a report, to a manager.
sequenceDiagram
  autonumber
  actor E as Engineer
  participant A as API
  participant D as Database
  participant M as Mail sender
  actor L as SOC lead or admin
  E->>A: Send to manager
  A-->>E: people who may receive it: active, not yourself, allowed to see the customer
  A->>D: the change, what is wrong now, last changes on it
  A->>A: secrets removed
  A-->>E: exactly what will be sent
  E->>A: send, with a reason
  A->>D: change_shares row
  opt a sender is set up and the person has an address
    A->>M: email with a link into OpsX
  end
  L->>A: Shared with me
  A->>D: opened at
```

<sub>Source: [send-to-manager.mmd](../diagrams/automation/send-to-manager.mmd) · [SVG](../diagrams/automation/send-to-manager.svg)</sub>
<!-- /diagram -->

The engineer sees exactly what will be sent. It always appears in OpsX under *Shared with me*; an email is added when a sender is set up.

## 4. Before and after

An entry shows the fields that changed. For operations it shows the state before, what was asked, and what was read back afterwards.

## 5. Limits

- Changes made outside OpsX appear only where AWS or Splunk reports them.
- A Splunk file changed by hand is seen through Splunk's own change tracker (Splunk 9 and newer, if OpsX's user may search `_configtracker`). It never says who.
- "Shared with me" isn't available to accounts limited to some customers; a direct link is.
