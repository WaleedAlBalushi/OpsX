# OpsX Next · Design package (Phase 0)

Status: **approved 2026-11-22** (all ⚑ recommendations accepted) · **Phase 1 built and verified**
([progress note](progress/2026-11-22-phase1-foundation.md)) · **Phase 2 built**, live lab check pending
([plan](phase2-plan.md)) · **Phase 3 built** (operations, Security & IAM, topology; live demo pending; [plan](phase3-plan.md)) · **Phase 4a built** (backup engine; [plan](phase4-plan.md)) · the original
OpsX repository (`/home/stone/OpsX`) was read only, never modified.

OpsX Next is a new, independent platform where SOC, cloud and infrastructure engineers
**Discover → Monitor → Investigate → Operate → Protect → Back up → Migrate → Restore → Verify**,
with every stage secure, explainable, measurable and reliable.

## Deliverables

| # | Deliverable | File |
|---|---|---|
| D1 | Repository assessment and reusable components | [01-repository-assessment.md](01-repository-assessment.md) |
| D2 | System architecture | [02-architecture.md](02-architecture.md) §1–2 |
| D3 | Architecture diagrams and data flows | [02-architecture.md](02-architecture.md) §1, §3 |
| D4 | Database and tenant isolation | [02-architecture.md](02-architecture.md) §4 |
| D5 | API and background jobs | [02-architecture.md](02-architecture.md) §5–6 |
| D6 | Workload migration engine | [03-workload-mobility.md](03-workload-mobility.md) D6 |
| D7 | Splunk adapter specification | [03-workload-mobility.md](03-workload-mobility.md) D7 |
| D8 | OS compatibility matrix | [03-workload-mobility.md](03-workload-mobility.md) D8 |
| D9 | Security and permissions model | [04-security-and-cost.md](04-security-and-cost.md) D9 |
| D10 | AWS API usage and cost model | [04-security-and-cost.md](04-security-and-cost.md) D10 |
| D11 | UI information architecture and design | [05-ui-specification.md](05-ui-specification.md) |
| D12 | Phased roadmap | [06-roadmap-testing-risks-deployment.md](06-roadmap-testing-risks-deployment.md) D12 |
| D13 | Testing and acceptance | same file, D13 |
| D14 | Risk register and limitations | same file, D14 |
| D15 | Deployment and recovery | same file, D15 |

## Key findings from the assessment

1. Old OpsX is strong in **evidence rules** and **pure logic** (policy, operation read-back, hash-chained activity,
   AWS collectors with denial causes, Splunk assurance). These are **ported with their tests**, not rewritten.
2. It cannot be extended in place to the brief: **no tenant isolation**, **in-memory job timing**, **six UI
   generations without shadcn**, **no in-OS execution or artifact storage**.
3. Live lab evidence: 2 real AWS changes ran through the old Control Center (a production Splunk reboot with
   0 approvals). OpsX Next makes "no environment tag = production = approval required" the default.
4. The old AWS cost audit holds up (≈ $8–25 per account-month direct; ≈ 1.8 M CloudTrail events/month), but 92 % of
   the events come from polling **empty Regions**. The new collection design targets ≈ $3–8 direct and ≈ 94 % fewer
   events, to be *measured* in Phase 2.
5. Workload migration doesn't exist yet. The Splunk adapter starts with **standalone Splunk, Linux → Linux, same
   architecture, same version**. Windows paths stay assessment-only until lab evidence proves them.

## ⚑ Decisions needed before Phase 1

| # | Decision | Recommendation |
|---|---|---|
| 1 | Durable execution engine | **Temporal** (self-hosted, PostgreSQL persistence); fallback pg-boss |
| 2 | Agent language | **Go** static binary (the only non-TypeScript component) |
| 3 | ORM / schema | **Drizzle** + SQL migrations with RLS |
| 4 | Where OpsX Next runs | A **dedicated OpsX AWS account** (or a separate on-prem host), not the customer/lab account it manages |
| 5 | Second AWS account | Needed for cloning, cross-account backup and DR tests (Phase 4+); who owns and pays? |
| 6 | Splunk licensing for migration tests | Confirm the lab licence allows a second Splunk host during the rollback window |
| 7 | Default approval rule | No environment tag ⇒ production ⇒ medium-risk changes need 1 approver |
| 8 | Repository hosting | New git repository `OpsX-Next` (separate remote); old repository untouched |

After approval: Phase 1 is implemented in this folder with working code, tests and a demonstration.
