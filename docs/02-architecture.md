# D2–D5 · System architecture, data flows, database, tenancy, API and jobs

Status: **proposal for approval.** Decisions marked ⚑ need the owner's answer (summary in `00-README.md`).

## 1. Shape of the system

OpsX Next is a **control plane** that runs outside the infrastructure it manages, plus **reach-in channels**
into each environment (AWS APIs, SSM, the OpsX agent, Splunk REST).

```mermaid
flowchart LR
  subgraph CP["OpsX control plane (own account / site)"]
    WEB["web<br/>React + shadcn/ui"]
    API["api<br/>NestJS, REST + OpenAPI"]
    TMP["Temporal server<br/>(Postgres-backed)"]
    WD["worker: discovery<br/>AWS collectors, cost-budgeted"]
    WO["worker: operations<br/>change roles only"]
    WM["worker: mobility<br/>backup · migration · restore"]
    WS["worker: soc<br/>Splunk checks, correlation"]
    PG[("PostgreSQL 17<br/>RLS per tenant")]
    OBJ[("Artifact store<br/>S3 / MinIO, per-tenant keys")]
    GW["agent gateway<br/>mTLS, outbound-only agents"]
    KMS["Key service<br/>KMS / Vault / file KEK"]
    WEB --> API
    API --> PG
    API --> TMP
    TMP --> WD & WO & WM & WS
    WD & WO & WM & WS --> PG
    WM --> OBJ
    API & WM --> KMS
    WM --> GW
  end
  subgraph AWS["Customer AWS accounts"]
    RO["OpsX-ReadOnly role"]
    OPR["OpsX-Operator-T1/T2/T3 roles"]
    SSM["SSM Run Command"]
    EC2["EC2 / EBS / VPC / RDS …"]
  end
  subgraph HOSTS["Servers (EC2, on-prem, other clouds)"]
    AG["opsx-agent<br/>Linux / Windows"]
    APP["Workloads, e.g. Splunk"]
  end
  WD -- "STS AssumeRole + external ID" --> RO
  WO -- "STS AssumeRole, session = op id" --> OPR
  WM -- "signed capability scripts" --> SSM --> APP
  AG -- "outbound mTLS" --> GW
  AG --> APP
  WS -- "read-only token, pinned TLS" --> APP
```

| Component | Responsibility | Why separate |
|---|---|---|
| `web` | UI only; no business rules | Static, cacheable |
| `api` | AuthN/Z, validation, tenant context, reads, *requests* work (never executes infra changes) | Stays responsive when workers are busy |
| Temporal | Durable execution: schedules, retries, timers, human-approval signals, resumable multi-hour workflows | Survives restarts by design (brief §2) |
| `worker-discovery` | Read-only AWS collection with budgets | Holds only read-only credentials |
| `worker-operations` | Infrastructure changes through operator-tier roles | Only process that can assume change roles |
| `worker-mobility` | Backup, package, transfer, restore, migrate, validate | Long-running, I/O heavy, isolated resources |
| `worker-soc` | Splunk checks, correlation, investigations | Monitoring never waits on mobility or operations |
| Agent gateway | Terminates agent mTLS, routes signed jobs, streams artifacts | Agents never talk to the DB or the API directly |
| Artifact store | Backups, migration packages, evidence exports | Off-server, cross-environment, Object Lock capable |

Workers are separate Temporal **task queues** in separate containers with separate credentials. A stuck migration
can only block the `mobility` queue (same independence rule as the old `operator`/`aws-collector` split).

### ⚑ Technology choices (recommended)

| Concern | Choice | Reason | Fallback if rejected |
|---|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | Shared typed contracts between web, api, workers | npm workspaces |
| API | NestJS 11/12, Zod contracts, OpenAPI generated | Team knows it; old controllers are a direct reference | Fastify |
| Durable jobs | **Temporal** (self-hosted, PostgreSQL persistence) | Multi-hour workflows with approvals, timers, cancellation and compensation are its core use case | pg-boss + hand-built state machines (more code, weaker guarantees) |
| DB access | Drizzle ORM + SQL migrations | Typed schema, first-class RLS policies | Kysely |
| UI | React 19, Vite, Tailwind v4, **shadcn/ui**, TanStack Query/Table, Recharts (shadcn charts), React Flow | Mandated by brief §3 | — |
| Agent | **Go** single static binary (Linux x86_64/arm64, Windows x64) | No runtime on customer servers, small, cross-compiled, signed | Node SEA binary (≈90 MB, weaker) |
| Artifact store | S3 (in the OpsX account) or MinIO on-prem | Object Lock, versioning, cross-Region replication | — |
| Secrets | Envelope encryption: per-tenant data keys wrapped by a KEK in AWS KMS / Vault / local file | Isolation + rotation; old `secretbox` reused for the data layer | — |

The agent is the one non-TypeScript component. It is justified because it runs on customer Windows and Linux
servers, where a runtime install is unacceptable. Everything else is TypeScript.

## 2. Platform invariants (enforced in code, tested)

1. **No evidence ≠ healthy.** Every result carries `condition` (healthy / degraded / broken / unknown) **and**
   `evidence` (fresh / stale / empty / denied / failed / not_configured), separately.
2. **Accepted ≠ done.** An operation succeeds only when an independent read-back shows the expected state;
   otherwise `failed`, `partial` or `unknown`.
3. **Backed up ≠ recoverable; started ≠ verified; correlated ≠ caused.** These are distinct states in the schema.
4. **Provenance on every fact:** source, observed_at, source_time, collector, confidence, and `real | lab | simulated`.
   The UI never shows a simulated value without its label.
5. **Tenant context is mandatory.** No query runs without it (RLS denies by default).
6. **Every change flows through one path:** request → authorize → approve → execute → verify → record (D9).

## 3. Main data flows

### 3.1 Discovery (read-only)

```mermaid
sequenceDiagram
  participant S as Temporal schedule
  participant D as worker-discovery
  participant B as Budget ledger (PG)
  participant A as AWS (ReadOnly role)
  participant P as PostgreSQL
  S->>D: collect(account, region, collector)
  D->>B: reserve(calls, est. cost)
  alt over budget
    B-->>D: denied → coverage = "budget_paused"
  else ok
    D->>A: AssumeRole (cached per account+role, 55 min)
    D->>A: Describe/List (paged, rate-limited)
    A-->>D: rows / AccessDenied
    D->>P: upsert resources, links, coverage, diff → resource_changes
    D->>B: commit(actual calls)
    D->>S: next interval (adaptive: activity, emptiness)
  end
```

### 3.2 Operation (change)

```mermaid
sequenceDiagram
  participant U as Engineer
  participant API as api
  participant T as Temporal OperationWorkflow
  participant R as Approver
  participant O as worker-operations
  participant A as AWS (Operator role)
  U->>API: preview(action, target, input)
  API-->>U: current state, diff, impact, cost estimate, policy decision, state hash
  U->>API: request (idempotency key)
  API->>T: start workflow(opId)
  T->>T: await approvals (signal), expiry timer
  R->>API: approve (MFA re-check, not requester)
  API->>T: signal approved
  T->>O: precheck (state hash unchanged, lock, policy re-evaluated, kill switch)
  T->>O: execute (session name = opsx-op-<id>, ClientToken)
  O->>A: API call
  T->>O: verify (read-back until expected state or timeout)
  T->>API: result + evidence → activity log (hash chain)
```

### 3.3 Workload migration (summary; detail in D6)

`discover → assess → plan → (approve) → recovery point → package → transfer → prepare target → restore/rebuild →
validate → (approve) cutover → verify → rollback window → close`. Each arrow is a Temporal activity with its own
retry policy, heartbeat and compensation.

## 4. Database and tenant isolation (D4)

### 4.1 Ownership model

```mermaid
erDiagram
  ORGANIZATION ||--o{ TENANT : "serves"
  ORGANIZATION ||--o{ USER : "employs"
  USER ||--o{ ROLE_BINDING : "has"
  ROLE_BINDING }o--|| TENANT : "scoped to (or org-wide)"
  TENANT ||--o{ ENVIRONMENT : "owns"
  ENVIRONMENT ||--o{ CONNECTION : "reached through"
  ENVIRONMENT ||--o{ RESOURCE : "contains"
  RESOURCE }o--o{ TENANT : "attributed (shared infra)"
  RESOURCE ||--o{ RESOURCE_LINK : "relates"
  RESOURCE ||--o{ OBSERVATION : "measured by"
  TENANT ||--o{ OPERATION : "changes"
  OPERATION ||--o{ APPROVAL : "needs"
  TENANT ||--o{ WORKLOAD : "runs"
  WORKLOAD ||--o{ RECOVERY_POINT : "protected by"
  WORKLOAD ||--o{ MIGRATION : "moved by"
  MIGRATION ||--|| MANIFEST : "described by"
  TENANT ||--o{ ACTIVITY_EVENT : "evidence chain"
```

- **Organization** = the MSP running OpsX. **Tenant** = a customer. **Environment** = an AWS account, an Azure
  subscription, an on-prem site, or a shared platform.
- **Shared infrastructure** (e.g. a central Splunk serving several customers) is owned by an *org-level* environment
  and attributed to tenants through `resource_attribution`. A tenant-scoped user sees attributed resources read-only
  and never sees other tenants' attributions.

### 4.2 Enforcement layers

| Layer | Mechanism |
|---|---|
| Database | Every tenant-owned table has `tenant_id NOT NULL`. PostgreSQL **RLS** policies: `tenant_id = ANY(current_setting('opsx.tenant_ids')::uuid[])`. The app role has no `BYPASSRLS`. A dedicated migration role owns tables |
| Connection | `withTenant(ctx, fn)` opens a transaction and runs `SET LOCAL opsx.tenant_ids`, `opsx.user_id`, `opsx.org_id`. Calling `db` outside it fails (lint rule + runtime guard) |
| API | Guard resolves role bindings → allowed tenant set → request context; resource IDs are always looked up *through* RLS, so a foreign ID returns 404, never 403 (no existence leak) |
| Workers | Every workflow input carries `tenantId`; activities re-open tenant context; Temporal namespaces per environment class (prod / lab) |
| Storage | Bucket prefix `t/<tenantId>/…`, per-tenant data key, IAM/MinIO policy per worker; manifests signed with tenant key ID |
| Credentials | AWS role ARNs and secrets are tenant rows; credential cache keyed by `(tenant, account, role)` |
| Infrastructure | Optional dedicated worker pool per tenant (for regulated customers) via Temporal task-queue routing |

**Tests (required, CI):** a cross-tenant suite creates two tenants and asserts every API route, every repository
function and every workflow refuses foreign IDs; a schema test fails if a table with `tenant_id` lacks an RLS policy.

### 4.3 Core tables (first cut)

| Group | Tables |
|---|---|
| Identity | `organizations`, `tenants`, `users`, `role_bindings`, `sessions`, `mfa_factors`, `api_tokens` |
| Environments | `environments`, `connections` (kind: `aws_readonly`, `aws_operator_t1..t3`, `aws_backup`, `aws_billing`, `ssm`, `agent`, `splunk`, `azure`…), `credential_refs` (sealed) |
| Inventory | `resources` (provider, type, native_id, arn, region, config jsonb, config_hash, observed_at, source_time, gone_at), `resource_links` (relation, layer: configured / measured / inferred, evidence), `resource_changes`, `resource_attribution`, `coverage` |
| Collection economics | `api_call_ledger` (tenant, account, region, service, operation, calls, est_cost, day), `collection_budgets`, `collection_schedule_state` |
| Monitoring | `observations` (partitioned by month), `findings`, `issues`, `issue_events` |
| Operations | `operation_requests`, `approvals`, `operation_steps`, `policies`, `locks` |
| Mobility | `workloads`, `workload_components`, `discovery_snapshots`, `compat_reports`, `recovery_points`, `artifacts` (object key, size, sha256, key id), `manifests`, `migrations`, `migration_steps`, `validation_results`, `drills` |
| Evidence | `activity_events` (append-only trigger, per-tenant hash chain), `evidence_exports` |
| Cost | `cost_daily`, `cost_forecast`, `budgets`, `cost_estimates` (labelled estimate) |

Large time series (`observations`, `api_call_ledger`) are range-partitioned by month with retention jobs.

## 5. API design (D5)

- REST under `/api/v1`, resource-oriented, OpenAPI generated from Zod contracts in `packages/contracts`; the web
  client is generated from the same contracts.
- **Every write is a request, not an action.** `POST /operations` returns `202` with an operation ID; progress
  streams over SSE `GET /operations/:id/events`.
- **Idempotency:** writes accept `Idempotency-Key`; duplicates return the original result.
- **Optimistic concurrency:** previews return a `stateHash`; requests must echo it.
- **Pagination:** cursor-based; filters as query params; every list returns `freshness` and `coverage` metadata.
- **Errors:** RFC 9457 problem details with `kind` (`denied`, `not_found`, `conflict`, `budget_exhausted`,
  `approval_required`, `upstream_unavailable`) and a human `fix`.
- CSRF: custom header on mutating requests (kept from old OpsX); cookies `HttpOnly; Secure; SameSite=Strict`.

| Area | Key endpoints |
|---|---|
| Identity | `/auth/*`, `/users`, `/role-bindings`, `/tenants` |
| Environments | `/environments`, `/connections`, `/connections/:id/doctor` |
| Inventory | `/resources`, `/resources/:id` (360 view), `/resources/:id/changes`, `/topology?view=` |
| Monitoring | `/findings`, `/issues`, `/coverage`, `/collection/ledger` |
| Operations | `/catalog`, `/operations/preview`, `/operations`, `/operations/:id/approve`, `/policies`, `/kill-switch` |
| Mobility | `/workloads`, `/workloads/:id/discover`, `/assessments`, `/recovery-points`, `/restore-tests`, `/migrations`, `/migrations/:id/cutover`, `/migrations/:id/rollback` |
| Evidence | `/activity`, `/activity/verify`, `/evidence/exports` |
| Cost | `/cost/summary`, `/cost/budgets`, `/cost/estimates` |

## 6. Background jobs (D5)

| Workflow (Temporal) | Trigger | Retry / durability | Cancellation |
|---|---|---|---|
| `CollectAccount` (per account × collector × region) | Schedule, adaptive interval | Activity retries with backoff; denied → no retry, coverage `denied`, re-probe in 24 h | Stops at next page |
| `CloudTrailPoll` | Schedule 5–60 min (adaptive) | Overlapping window, dedupe by event ID | Safe anytime |
| `CostRefresh` | Schedule 12 h | Hard daily cap from ledger | Safe |
| `OperationWorkflow` | API request | Precheck → execute (retry only if `retrySafe`) → verify loop; state persisted per step | Before execute: clean; during: finishes current call, then `cancelled` with state read-back |
| `BackupWorkflow` | Schedule or manual | Resumable chunks; checksum per chunk | Partial artifacts marked incomplete, never used for restore |
| `RestoreTestWorkflow` | Schedule or manual | Isolated target; teardown compensation always runs | Teardown runs on cancel |
| `MigrationWorkflow` | API, with approvals | Per-step heartbeats; resumes after restarts | Defined per step (D6 §6) |
| `DrDrillWorkflow` | Schedule or manual | Measures RPO/RTO; teardown compensation | Teardown runs on cancel |
| `EvidenceChainSeal` | Hourly | Writes chain head to Object Lock bucket | — |
| `Retention` jobs | Daily | Idempotent deletes by partition | — |

Workers are stateless; killing any container mid-step is part of the test suite (D13).
