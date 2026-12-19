# Shared domain model and architecture (Gate 0 draft, for owner review)

> **As built (30 Nov 2026):** the running V3 is `main`'s server and services with a rebuilt web app and the Phase 1–4
> additions; `opsx-next` was not merged. Services, modules, channels and the approval flow as they are today:
> `docs/DEVELOPER_HANDOVER.md` §1, §3, §4. This file stays the target domain model.

Purpose: one backbone every provider (Splunk Enterprise, Splunk Cloud, Sentinel/Azure, AWS, on-prem) plugs into,
so a new provider adds an adapter and capabilities, never another shell or another meaning of "healthy".

## 1. Entities

```
Organization (the MSP) ── Customer (tenant) ── Agreement ── Managed service ── Service instance
                                                     │                              │
                                              Expected control          runs on Environment ── Asset / Resource
                                                                                                   │
                                Configuration evidence · Observation ──► Assurance finding ──► Case
                                                                                                   │
                                                              Operation (change) ──► Verification ──► Report
```

| Entity | What it is | Exists today in |
|---|---|---|
| Organization | The MSP running OpsX | Next `organizations` |
| Customer | A tenant; isolation boundary (RLS) | Next `tenants`; `main` `customers` (no isolation) |
| Agreement | What was promised: services, hours, thresholds that are contractual (not learned) | Neither (main: service catalog partly) |
| Managed service | e.g. Managed SIEM, Cloud operations, Backup & recovery, Endpoint visibility | `main` service catalog (r4a) |
| Service instance | One service for one customer on concrete environments | Neither |
| Environment | AWS account, Azure subscription, Splunk deployment, on-prem site | Next `environments`; `main` environments/connections |
| Asset / Resource | Anything OpsX reads: host, EC2 instance, index, forwarder, Sentinel workspace | Next `aws_resources`; `main` sources, servers, AWS rows |
| Expected control | "Host X sends log type Y every 15 min", "account read every 5 min" | `main` approved baseline |
| Configuration evidence | What is configured (from a read), with source and time | Next `aws_resources.config`; `main` discovery |
| Observation | What actually happened (events, metrics, heartbeats) | `main` check results; Next `aws_metrics` |
| Assurance finding | A rule's verdict on expected vs configured vs observed | `main` issues/alarms |
| Case | Findings grouped by probable shared cause; the unit an engineer works | `main` situations |
| Operation | A requested change: preview → approvals → precheck → sent once → read-back | Next `operations`; `main` operations + changes |
| Verification | Proof a state holds (recovery checks, operation read-back, restore test) | both, separately |
| Report | A period's proof for a customer, signed | `main` reports; Next evidence export (partial) |

A resource may serve several customers or services. Ownership is never guessed from one tag: shared resources stay
**shared** or **unattributed** until a person approves the attribution.

## 2. Identifiers

- Every entity has a stable UUID; provider IDs (`i-0abc…`, Splunk host names, Azure resource IDs) are attributes,
  never primary keys across providers.
- A resource's natural key is `(environment, provider type, provider id, region/scope)`.
- URLs carry the UUID, and keep the scope (customer, environment, provider, time window) in the query string, so back
  and refresh return to the same view.

## 3. Envelopes (one shape per kind, every provider)

```ts
interface EvidenceRef {            // every number and claim points at one of these
  id: string;
  kind: "observed" | "inferred" | "proposed" | "not_observed" | "not_collected" | "denied" | "stale" | "verified";
  source: { provider: string; read: string };   // e.g. "splunk", "| tstats …" · "aws", "ec2:DescribeInstances"
  scope: string;                                 // what the read covered
  observedAt: string; evaluatedAt: string; window?: string;
  units?: string; confidence?: "high" | "medium" | "low";
  customerId: string | null;                     // null = shared / unattributed
  provenance: "real" | "lab" | "simulated";
}

interface Status {                 // two answers, never merged
  condition: "healthy" | "degraded" | "broken" | "not_running" | "unknown";
  evidence: "fresh" | "stale" | "never" | "denied" | "failed" | "not_configured";
}

interface Finding { id; customerId; serviceId; resourceIds; rule; status: Status; evidence: EvidenceRef[]; firstSeen; lastSeen }
interface Case    { id; customerId; title; severity; state; owner; findings: string[]; facts: EvidenceRef[];
                    hypotheses: { text; confidence; for: EvidenceRef[]; against: EvidenceRef[] }[];
                    unknowns: { text; why }[]; nextCheck?: CapabilityCall; recovery: Verification }
interface Operation { id; number; customerId; resourceId; action; risk; environmentClass; preview; decision;
                      approvals; status; before; after; evidence: EvidenceRef[] }
```

Rules carried from both codebases: no evidence ≠ healthy; denied ≠ zero; accepted ≠ done; backed up ≠ recoverable;
correlated ≠ caused; a hypothesis is never promoted to a cause automatically.

## 4. Provider adapters and the capability registry

Each adapter declares what it can do; the UI and the engine read the registry, never provider-specific pages.

```ts
interface Capability {
  id: string;                         // "splunk.search.tstats", "aws.ec2.reboot", "sentinel.incidents.read"
  provider: "splunk-enterprise" | "splunk-cloud" | "sentinel" | "aws" | "onprem";
  kind: "read" | "operate" | "backup" | "verify";
  scope: string;                      // what it can see or change
  permission: string;                 // the exact role/permission it needs
  cost: { unit: string; estimate: number } | null;   // API price, licence impact
  freshness: string;                  // how often it can run
  support: "built" | "simulated" | "planned" | "unsupported";
  approvals: "matrix";                // every "operate" goes through the one operation engine
}
```

| Provider | First capabilities | Honest limits |
|---|---|---|
| Splunk Enterprise (AWS or on-prem) | REST search, management, licence, forwarders, health | OS facts need SSM / SSH / agent: never inferred from Splunk |
| Splunk Cloud | Supported search and admin APIs only | No filesystem, no control-plane parity |
| Sentinel / Azure | Resource Graph, Monitor, Sentinel incidents and workspaces, under Lighthouse delegation | Read-only first; remediation later |
| AWS | Inventory, health, cost, security, CloudTrail, the operation catalog | No `aws:*`; ledger and budgets on every call |
| On-prem servers | OS, services, config via approved agent / SSM hybrid / Arc | Only with explicit authorization |

## 5. Engineering backbone (keep from `opsx-next`)

- PostgreSQL is the source of truth; tenant RLS forced on every customer table; foreign IDs answer 404.
- Durable work on Temporal with separate queues: discovery, assurance (new), operations, mobility; idempotent
  activities, backoff, budgets.
- One operation engine for every change; workflows and playbooks may only call it, never bypass it.
- Identities: read-only monitoring, per-tier change roles, backup capability, each separately authorized; MFA for
  sensitive actions; kill switch; OpsX never changes its own control identities.
- The control plane runs apart from the environments it monitors or would have to recover.

## 6. Mapping the two codebases onto the model

| Model piece | Take from | How |
|---|---|---|
| Tenancy, roles, evidence chain, Temporal, operations, AWS read, backup engine | `opsx-next` | Keep as the foundation |
| Expected controls, checks, states, situations, playbooks, recovery verification | `main` `assurance/` | Port with its tests into a `packages/assurance` + `assurance` queue, tenant-scoped |
| Splunk client and reads | `main` `connectors/` | Port with tests into `packages/splunk` (adapter + capabilities) |
| Change Management semantics (email decisions, evidence) | `main` | Fold into the one operation engine as non-AWS operations |
| AWS Stage C collectors, extra actions, polished topology layout | `main` | Port when a gate needs them |
| Workflow Studio | `main` | Later (Gate 7), rebuilt on Temporal calling the operation engine |
