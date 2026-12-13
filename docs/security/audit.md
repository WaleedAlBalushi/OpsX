# Audit and change history

Who changed what, when, where, from which value to which, and whether it worked. This page explains how OpsX records it; [audit-coverage.md](audit-coverage.md) lists every writing route and table with how it is recorded.

## 1. Three layers

<!-- diagram: security/audit-architecture -->
```mermaid
%% Purpose: the three layers that record a change, what each knows, and how they end in one history.
flowchart LR
  subgraph acts["Who acts"]
    web["Person, web app"]
    cli["Person, opsxctl or script"]
    job["Background job, operator,<br/>workflow runner"]
    psql["Someone in the database"]
  end
  guard["Guard<br/>refused: request.denied"]
  hand["Handler's own entry"]
  rec["Change recorder<br/>every other write, and failures"]
  trig["Database trigger<br/>every configuration row:<br/>before and after, secrets hidden"]
  ctx(["Request context:<br/>user, role, origin, one id"])
  aud[("audit_log")]
  rows[("record_changes")]
  subgraph ext["Changed outside OpsX"]
    ct["AWS CloudTrail"]
    diff["AWS resource, two reads"]
    spl["Splunk _configtracker"]
  end
  ing["Worker, every minute<br/>joins entry and values,<br/>finds the customer"]
  chain[("activity_events<br/>hash chain, 365 days")]
  page["Change history<br/>filter, follow one action, export"]
  web --> guard
  cli --> guard
  guard --> hand --> aud
  guard --> rec --> aud
  hand -.-> trig
  rec -.-> trig
  job --> trig
  psql --> trig
  ctx -.-> aud
  ctx -.-> trig
  trig --> rows
  aud --> ing
  rows --> ing
  ct --> ing
  diff --> ing
  spl --> ing
  ing --> chain --> page
```

<sub>Source: [audit-architecture.mmd](../diagrams/security/audit-architecture.mmd) · [SVG](../diagrams/security/audit-architecture.svg)</sub>
<!-- /diagram -->

| Layer | Records | Can be forgotten by a developer? |
|---|---|---|
| **The handler** writes an entry in its own words (`operation.approved`, `server.updated`) | What was meant | Yes, then the next layer does it |
| **The change recorder** ([change-recorder.ts](../../server/src/change-recorder.ts)) writes an entry for every other writing request, and for every one that fails | What was asked | No: it wraps all of them |
| **The database** records every change of a configuration row, with the value before and after ([migration](../../server/migrations/202612311600_accountability.sql)) | What really changed | No: a trigger doesn't care who writes |

Requests that OpsX *refuses* because of a role or a customer limit are written by the guard as `request.denied`, the same attempt at most once a minute.

## 2. What an entry holds

| Field | From |
|---|---|
| Person | Username, permanent user id and the role **at that moment** |
| Origin | The web app, the API (a script or `opsxctl`), an approved operation, Add connection, a workflow, a background job, or outside OpsX |
| Time | When it happened, and when OpsX saw it |
| What and where | Action, customer, server, resource, AWS account and Region |
| Values | Before, requested, after. Only fields that differ; times and measurements are left out |
| Result | Succeeded, failed, partly, cancelled, waiting, unknown, with the reason |
| Approval | Who decided what, or the policy that allowed it |
| Correlation id | The same on everything one action did: request, approval, execution, result and each changed row. *Everything this action did* on the page filters by it |
| Evidence | What the source itself said |

## 3. People, OpsX, and nobody

- A **person** is named only when a signed-in session, an AWS identity or a run's starter proves it.
- **OpsX itself** is named with the job that did it, such as `system:worker:discovery`. What a person started and OpsX carried out (an operation, a connection, a workflow run) names that person.
- **Nobody** is named when the source doesn't know. A row changed with `psql`, or a setting changed in Splunk, says *Unknown person* and why.

## 4. Changes made outside OpsX

| Where | Seen through | Who is known | Not seen |
|---|---|---|---|
| AWS | CloudTrail Event History, and the difference between two reads of a resource | The AWS identity, from CloudTrail | Read-only calls, data events, Regions without CloudTrail access |
| Splunk | Its own change tracker, index `_configtracker` (Splunk 9 and newer), every 10 minutes | Nobody | Older Splunk; a Splunk whose OpsX user may not search that index |
| The OpsX database | Its triggers | Nobody | - |
| A server's shell | - | - | Everything |

A Splunk change during an OpsX operation on the same Splunk is marked with that operation. Files Splunk writes by itself are left out.

## 5. Nobody can rewrite it

- `audit_log`, `activity_events` and `record_changes` refuse updates, deletes and `TRUNCATE` in the database itself.
- `activity_events` is a hash chain: an entry that was edited or removed no longer fits the next one. *Check that no record was changed*, or `opsxctl activity-verify`, walks it.
- Entries are kept 365 days. Only the retention job may remove older ones.

A person with root on the OpsX server can still remove the triggers. The hash chain then shows that something is missing, unless they also rebuild the whole chain. Copy the export elsewhere if that matters to you.

## 6. Secrets

Columns named like a secret are written as `[hidden]`, so an entry shows *that* a password changed, never the value. Values that look like a key are removed whatever their column. Long texts are shortened; file contents are replaced by their size and SHA-256.

## 7. Who sees what

Engineers see changes. SOC leads and admins also see sign-ins, user changes, refused requests and source addresses. An account limited to some customers sees only entries of those customers, also in the export.

## 8. Using it

*Change history* filters by period, kind, result, place, person, *People / OpsX itself / Nobody OpsX knows*, customer and free text, and exports the same selection as CSV or JSON with every field above. *What OpsX can and can't see* on the same page names the AWS Regions it is blind in now.

## 9. Adding something new

1. A new writing route needs nothing: the recorder covers it. Write your own `audit()` when you can say it better.
2. A new configuration table gets its trigger in the migration and its name in `RECORDED_TABLES` ([request-context.ts](../../server/src/request-context.ts)). A test compares the two.
3. A table of measurements gets a reason in [audit-decisions.json](../tools/audit-decisions.json).
4. `node docs/tools/audit.mjs` stops when a route or table has neither.
