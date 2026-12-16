# Database guide

PostgreSQL 17 holds all state. Every table, column, key, rule and index: [schema-reference.md](schema-reference.md), generated from a database the migrations built. One diagram per area is in [docs/diagrams/database](../diagrams/README.md#database).

## 1. Principles

- **SQL, no ORM.** `query`, `one` and `tx` in [db.ts](../../server/src/db.ts). Values are always parameters.
- **The database enforces what must never be wrong:** keys, checks, unique partial indexes ("one approved version per expectation"), and triggers.
- **Rows are the queue.** Processes claim work with a status change and `FOR UPDATE SKIP LOCKED`, so a restart loses nothing.
- **Additive migrations.** Old code runs on a newer schema, which is what makes going back possible.

## 2. Areas

| Area | Main tables | Owner module |
|---|---|---|
| Identity and audit | `users`, `sessions`, `audit_log`, `secrets` | auth, admin |
| Customers and connections | `customers`, `connections`, `customer_indexes` | setup |
| Assurance | `discovered_facts`, `baseline_items`, `assurance_results`, `delivery_checks` | assurance |
| Problems | `issues`, `situations`, `situation_evidence`, `maintenance_windows` | assurance |
| Changes and reports | `change_*`, `activity_events`, `change_shares`, `report_documents` | assurance, activity |
| Operations | `operations`, `operation_approvals`, `operation_policies` | operations |
| Servers | `servers`, `execution_bindings`, `command_rules`, `splunk_config_*`, `server_file_access` | execution, splunk-config, server-files |
| Search, workflows | `spl_*`, `workflow_*` | search-studio, workflows |
| AWS | `aws_*` | aws |
| Recovery | `backup_*`, `recovery_*` | recovery |
| Onboarding | `enrollments`, `enrollment_steps` | onboarding |

**The core on one page.** From a customer and its connections to facts, approved expectations, check results, problems and situations, with the users who decide or work on them. Every relationship is one to many. In the picture a solid line means the row on the many side must have one, a dashed line means it is optional. The two area diagrams below and the [reference](schema-reference.md) have every column.

<!-- diagram: database/core -->
```mermaid
%% Purpose: the core tables on one A4 page, release 3.2.0. Each line runs from the one side to the many side. Solid: the row on the many side must have one. Dashed: optional. situations.root_issue_id is a plain column, not a foreign key. Full detail: the area diagrams.
erDiagram
  customers |o--o{ connections : "customer_id"
  connections ||--o{ discovered_facts : "connection_id"
  discovered_facts |o--o{ baseline_items : "fact_id"
  customers ||--o{ baseline_items : "customer_id"
  users |o--o{ baseline_items : "decided_by"
  baseline_items ||--o{ assurance_results : "baseline_item_id"
  customers ||--o{ assurance_results : "customer_id"
  baseline_items |o--o{ issues : "baseline_item_id"
  customers |o--o{ issues : "customer_id"
  connections |o--o{ issues : "connection_id"
  situations |o--o{ issues : "situation_id"
  users |o--o{ issues : "acknowledged_by, assigned_to, cause_by"
  customers |o--o{ situations : "customer_id"
  connections |o--o{ situations : "connection_id"
  situations |o--o{ situations : "merged_into"
  users ||--o{ user_customers : "user_id"
  customers ||--o{ user_customers : "customer_id"
  customers {
    uuid id PK
    text name
    text code
    customer_status status
    text timezone
  }
  connections {
    uuid id PK
    uuid customer_id FK
    text name
    connection_kind kind
    connection_status status
  }
  users {
    uuid id PK
    text username
    user_role role
    text customer_scope
  }
  user_customers {
    uuid user_id PK, FK
    uuid customer_id PK, FK
  }
  discovered_facts {
    uuid id PK
    uuid connection_id FK
    text kind
    text subject
    jsonb value
    timestamptz observed_at
  }
  baseline_items {
    uuid id PK
    uuid customer_id FK
    uuid fact_id FK
    text kind
    text subject
    numeric expected_value
    baseline_status status
    integer version
    uuid decided_by FK
    timestamptz decided_at
  }
  assurance_results {
    uuid id PK
    uuid baseline_item_id FK
    uuid customer_id FK
    check_condition condition
    evidence_state evidence
    text explanation
    timestamptz evaluated_at
  }
  issues {
    uuid id PK
    text key
    uuid customer_id FK
    uuid baseline_item_id FK
    uuid connection_id FK
    uuid situation_id FK
    check_condition condition
    timestamptz opened_at
    timestamptz closed_at
    integer healthy_streak
    uuid acknowledged_by FK
    uuid assigned_to FK
    uuid cause_by FK
  }
  situations {
    uuid id PK
    uuid customer_id FK
    uuid connection_id FK
    uuid root_issue_id
    text title
    check_condition condition
    timestamptz opened_at
    timestamptz closed_at
    uuid merged_into FK
  }
```

<sub>Source: [core.mmd](../diagrams/database/core.mmd) · [SVG](../diagrams/database/core.svg)</sub>
<!-- /diagram -->

| Rule | Where |
|---|---|
| One approved and one proposed version per customer, kind and subject | `baseline_items_one_approved`, `baseline_items_one_proposed` in [202610281000_discovery_baselines.sql](../../server/migrations/202610281000_discovery_baselines.sql) |
| One fact per connection, kind and subject | `UNIQUE (connection_id, kind, subject)` in the same file |
| One open problem per key | `issues_one_open` in [202610291000_sources_health_issues.sql](../../server/migrations/202610291000_sources_health_issues.sql) |
| An admin always sees every customer | `users_admin_sees_all` in [202612191100_user_customer_scope.sql](../../server/migrations/202612191100_user_customer_scope.sql) |
| `situations.root_issue_id` names the root problem | A plain column: no foreign key |

<!-- diagram: database/assurance -->
```mermaid
%% Generated by docs/tools/database.mjs from the live schema. Assurance: facts, baselines, results.
erDiagram
  baseline_items ||--o{ assurance_results : "baseline_item_id"
  customers ||--o{ assurance_results : "customer_id"
  customers ||--o{ baseline_items : "customer_id"
  users |o--o{ baseline_items : "decided_by"
  discovered_facts |o--o{ baseline_items : "fact_id"
  connections |o--o{ delivery_checks : "connection_id"
  users |o--o{ delivery_checks : "created_by"
  customers ||--o{ delivery_checks : "customer_id"
  connections ||--o{ discovered_facts : "connection_id"
  connections ||--o{ discovery_runs : "connection_id"
  customers |o--o{ kpi_snapshots : "customer_id"
  customers |o--o{ lab_runs : "customer_id"
  users |o--o{ lab_runs : "started_by"
  connections ||--o{ volume_hours : "connection_id"
  assurance_results {
    uuid id PK
    uuid baseline_item_id FK
    uuid customer_id FK
    check_condition condition
    evidence_state evidence
    text explanation
    timestamptz evaluated_at
  }
  baseline_items {
    uuid id PK
    uuid customer_id FK
    text kind
    text subject
    numeric expected_value
    baseline_provenance provenance
    uuid fact_id FK
    baseline_status status
    integer version
    uuid decided_by FK
    text sensitivity
  }
  delivery_checks {
    uuid id PK
    integer number
    uuid customer_id FK
    uuid connection_id FK
    text kind
    text subject
    text fingerprint
    uuid created_by FK
    text signature
  }
  discovered_facts {
    uuid id PK
    uuid connection_id FK
    text kind
    text subject
    jsonb value
    timestamptz observed_at
  }
  discovery_runs {
    uuid id PK
    uuid connection_id FK
    text status
  }
  kpi_snapshots {
    uuid id PK
    uuid customer_id FK
  }
  lab_runs {
    uuid id PK
    uuid customer_id FK
    uuid started_by FK
  }
  volume_hours {
    uuid connection_id PK, FK
    text index_name PK
    timestamptz hour PK
  }
  worker_cycles {
    bigint id PK
  }
  worker_heartbeat {
    text worker_id PK
  }
```

<sub>Source: [assurance.mmd](../diagrams/database/assurance.mmd) · [SVG](../diagrams/database/assurance.svg)</sub>
<!-- /diagram -->

<!-- diagram: database/problems -->
```mermaid
%% Generated by docs/tools/database.mjs from the live schema. Problems and situations.
erDiagram
  users |o--o{ issue_notes : "author_id"
  issues ||--o{ issue_notes : "issue_id"
  users |o--o{ issues : "acknowledged_by"
  users |o--o{ issues : "assigned_to"
  baseline_items |o--o{ issues : "baseline_item_id"
  users |o--o{ issues : "cause_by"
  connections |o--o{ issues : "connection_id"
  customers |o--o{ issues : "customer_id"
  situations |o--o{ issues : "situation_id"
  change_requests |o--o{ maintenance_windows : "change_id"
  connections |o--o{ maintenance_windows : "connection_id"
  users |o--o{ maintenance_windows : "created_by"
  customers |o--o{ maintenance_windows : "customer_id"
  users ||--o{ situation_evidence : "captured_by"
  customers |o--o{ situation_evidence : "customer_id"
  servers |o--o{ situation_evidence : "server_id"
  situations ||--o{ situation_evidence : "situation_id"
  connections |o--o{ situations : "connection_id"
  customers |o--o{ situations : "customer_id"
  situations |o--o{ situations : "merged_into"
  issue_notes {
    uuid id PK
    uuid issue_id FK
    uuid author_id FK
  }
  issues {
    uuid id PK
    text key
    uuid customer_id FK
    uuid baseline_item_id FK
    uuid connection_id FK
    text title
    check_condition condition
    timestamptz opened_at
    timestamptz closed_at
    uuid acknowledged_by FK
    uuid assigned_to FK
    uuid situation_id FK
  }
  maintenance_windows {
    uuid id PK
    uuid customer_id FK
    uuid connection_id FK
    uuid created_by FK
    uuid change_id FK
  }
  notification_log {
    bigint id PK
    text kind
    text subject
  }
  situation_evidence {
    uuid id PK
    uuid situation_id FK
    text kind
    uuid captured_by FK
    uuid customer_id FK
    uuid server_id FK
  }
  situations {
    uuid id PK
    uuid customer_id FK
    uuid connection_id FK
    text title
    check_condition condition
    timestamptz opened_at
    timestamptz closed_at
    uuid merged_into FK
  }
```

<sub>Source: [problems.mmd](../diagrams/database/problems.mmd) · [SVG](../diagrams/database/problems.svg)</sub>
<!-- /diagram -->

## 3. How data gets in and who uses it

| Data | Enters through | Read by |
|---|---|---|
| Facts | Discovery, every 6 hours | Proposals, host profiles, blind spots, maps |
| Expectations | Approval by a person | Checks, coverage, reports |
| Results | Checks in the worker | Every state on every page; problems; reports; KPIs |
| AWS resources | Collectors | Cloud pages, checks, ownership, templates |
| Operations | A request through the API | The operator; history |
| Backups' index | The agent's result, checked by OpsX | Recovery pages, retention |

Nothing is written to the database by hand, and **no demo data is ever part of the product**. Fixtures are in `test/fixtures` and refuse any stack whose name doesn't look like a test.

## 4. Customer isolation

Rows about a customer carry `customer_id` with a foreign key. Filtered handlers use `($n::uuid[] IS NULL OR customer_id = ANY($n))`. Isolation is enforced by the API's guard, **not** by PostgreSQL row-level security: anyone with the database password sees everything.

## 5. Retention

<!-- diagram: database/data-lifecycle -->
```mermaid
%% Purpose: how long each kind of record lives, and what ends it.
flowchart LR
  subgraph short["Days to weeks"]
    a["Sessions: 8 h"]
    b["Search results: 7 days"]
    c["AWS metrics: 14 days"]
    d["Check results: 30 days"]
  end
  subgraph mid["Months"]
    e["CloudTrail events,<br/>workflow runs: 90 days"]
    f["AWS changes: 180 days"]
    g["Activity log: 365 days"]
    h["Change requests:<br/>as set in OpsX"]
  end
  subgraph long["Until someone deletes it"]
    i["Baselines and their versions"]
    j["Problems, situations, evidence"]
    k["Audit log"]
    l["Delivery proofs, reports"]
    m["Monthly figures"]
  end
  job["Daily jobs<br/>worker, collector, runner"]
  job --> short
  job --> mid
```

<sub>Source: [data-lifecycle.mmd](../diagrams/database/data-lifecycle.mmd) · [SVG](../diagrams/database/data-lifecycle.svg)</sub>
<!-- /diagram -->

| Data | Kept | Removed by |
|---|---|---|
| Sessions | 8 hours (`OPSX_SESSION_HOURS`) | worker |
| Check results | 30 days | worker |
| Worker rounds, AWS refresh requests | 7 days | worker, collector |
| Search Studio results | 7 days; the run's record stays | API |
| AWS metrics | 14 days | collector |
| Resources that are gone | 30 days | collector |
| CloudTrail events | 90 days | collector |
| Workflow runs | 90 days, 7 to 365 | workflow-runner |
| AWS configuration changes | 180 days | collector |
| Activity log | 365 days | worker |
| Change requests and their logs | As set under *Change settings* | worker |
| Everything else | Until deleted by a person | — |

The activity log refuses deletes by a trigger; its retention job opens that gate for its own transaction only.

## 6. Rules in the database

| Trigger | Table | Rule |
|---|---|---|
| `audit_log_no_update` | `audit_log` | No update, no delete |
| `activity_events_append_only` | `activity_events` | Only inserts, and the retention job |
| `operation_approvals_not_requester` | `operation_approvals` | The requester can't approve; an override only where allowed |

Their source is in [the reference](schema-reference.md#functions-and-triggers).

## 7. Migrations

`server/migrations/<time>_<name>.sql`, applied in name order by [migrate.ts](../../server/src/migrate.ts), each in one transaction. If one fails, it is rolled back and nothing starts.

1. Add a new file; never edit an applied one.
2. Only add. To remove something, stop using it first; drop it in a later release after a backup.
3. Put the purpose above each `CREATE TABLE`: it becomes the documentation.
4. Write the rollback SQL in the header.
5. Run `node docs/tools/database.mjs <container>`.

## 8. Backup and restore

```bash
cli/opsxctl backup                                             # deploy/backups/opsx-<time>.dump
docker compose -p opsx-v2 exec -T db pg_restore --clean --if-exists -U opsx -d opsx < file.dump
```

A dump holds sealed secrets. It is useful only with the same master key, which belongs somewhere else. OpsX can also back itself up to S3: [recovery](../recovery/README.md).

## 9. Limits

- 14 tables of earlier designs are no longer written: the ten [kept from earlier versions](schema-reference.md#kept-from-earlier-versions) and `recovery_plans`, `recovery_schedules`, `recovery_drills`, `environment_manifests`. Dropping them needs a decision, because an installed system may hold history in them.
- No partitioning. With check results at 30 days, 100 customers are comfortable on one server.
