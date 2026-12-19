# D1 · Repository assessment and reusable-component analysis

Assessed: `/home/stone/OpsX` at `7c2e3e7` (2026-11-18), 207 commits, read-only. Nothing in that repository was
changed. The running lab instance (`localhost:15180`, Stockholm account `251783195338`) was inspected through the
browser, read-only: no action was clicked.

Confidence marks: **HIGH** = read in code or seen live; **MEDIUM** = inferred from code and docs; **LOW** = assumption.

## 1. What the existing OpsX is

| Area | State | Evidence |
|---|---|---|
| Splunk assurance (core product) | **Working in the lab.** Discovery → approved baseline → 5-min checks → issues → playbooks → verified recovery (3 healthy checks) | Live home page: 2 customers, 150 checks, 31 verified recoveries in 7 days (HIGH) |
| AWS discovery (≈30 collectors, coverage, denial causes, least-privilege policy generator) | **Working on one account / one Region** | Live Command Center: 39 of 46 checks visible, 4 denied (HIGH) |
| AWS Command Center, Resource 360°, investigations | Built 2026-11-18, iteration 2, awaiting owner review | `REDESIGN_PLAN.md` §11 (HIGH) |
| Cost (Cost Explorer, budgets, reconciliation) | Working; capped at 20 CE requests/day | Live: $102.50 of $100 budget (HIGH) |
| Security & IAM (exposure rules, findings, security changes) | Working, read-only | Live: "SSH (22) open to the internet on 3 instances" (HIGH) |
| Activity Log (append-only, hash-chained; audit + CloudTrail + config diffs + workflows) | Working | Live `/activity`; CloudTrail event from `OpsX-Operator-Routine / opsx-op-2` matched (HIGH) |
| AWS Control Center (operations that change AWS, ADR-0010) | **Two real operations executed**: `ec2.reboot` on `opsx-splunk-01` (2026-11-17) and `ec2.create_image` on `opsx-platform` (2026-11-18), both `succeeded`, **0 approvals required** | `GET /api/aws/operations` (HIGH) |
| Backup & Recovery, Templates & Migration, DR plans, portability assessment | Code built (phases 2b–5); in the lab 0 of 3 volumes are proven recoverable and no restore test has run | Live `/aws/recovery` (HIGH) |
| Workflow Studio (node graph, sandboxed code nodes, SSH/SSM allow-listed commands) | Built; not reviewed live in this assessment | `workflows/`, `execution/` (MEDIUM) |
| Change Management (requests, approvals, email decisions, evidence verification) | Built | `assurance/change-*.ts` (MEDIUM) |
| Workload migration (OS-level, application-aware) | **Does not exist.** Only an AWS-level portability *assessment* (`operations/planning.ts` `assess`) | Code search (HIGH) |
| Agent / in-OS discovery | **Does not exist.** Only allow-listed one-shot commands over SSH/SSM | `execution/commands.ts` (HIGH) |

Size: server 206 files / 64.5k lines, web 102 files / 58.3k lines, 50 SQL migrations, 51 test files.
Stack: NestJS 12 + Express 5, raw `pg` with hand-written SQL, React 19 + Vite, hand-written CSS, `@xyflow/react`.

## 2. Structural gaps that justify a new implementation

These are architectural, not cosmetic. Each would need deep surgery in the old repo, which the brief forbids.

| # | Gap | Why it matters for OpsX Next | Evidence |
|---|---|---|---|
| G1 | **No tenant isolation.** Users have one global role; every user sees every customer. "Engineers seeing only their customers" is parked under *Later*. No row-level security | Brief §15 requires isolation at API, DB, worker, storage and infrastructure level | `auth/guard.ts` (role only), `ROADMAP.md` §Later (HIGH) |
| G2 | **Jobs are in-memory timers.** `worker.ts` `due()` keeps last-run times in a `Map`; a restart re-runs or skips jobs. Only `operations` has a DB claim + heartbeat | Migrations and backups run for hours and must survive restarts, resume, and retry safely | `server/src/worker.ts:19` (HIGH) |
| G3 | **Approval floor ignores environment.** Policy forces approvals only for `high`/`critical` risk; a production Splunk reboot (`medium`) ran with 0 approvals | Brief §2: every destructive operation has safety checks; production should require approval by default | `operations/policy.ts` `decide`, operation #1 (HIGH) |
| G4 | **Six UI generations coexist** (v0 helpers, kit, console v1, Signal Deck, console DS, ops DS); an explicit 2026-11-10 decision rejected Tailwind and UI libraries | Brief §3 mandates shadcn/ui as the single visual foundation | `REDESIGN_PLAN.md` §11 (HIGH) |
| G5 | **One process image, one database, one org.** No artifact store, no per-tenant encryption keys, no off-site copy of OpsX's own state | Backups and migration packages need isolated, encrypted object storage; OpsX must not depend on what it recovers | `deploy/docker-compose.yml` (HIGH) |
| G6 | **No in-OS execution channel beyond one-shot commands** | Application-aware backup and migration need discovery, file transfer, service control and validation inside the OS | `execution/` (HIGH) |
| G7 | **Avoidable AWS calls** (see D10): uncached AssumeRole per call, empty Regions polled every 5 min, AWS Health retried every 15 min without a support plan, a workflow node that fetches 4 metrics and keeps 1, `s3:ListBuckets` read twice | Brief §4: low additional customer cost | Prior cost audit, re-checked against `aws/client.ts:91`, `scheduler.ts:37-40` (HIGH) |

## 3. Component-by-component reuse decision

Rule: nothing is copied as a folder. **Port** = copy the module with its tests, adapt types to tenancy, keep
behaviour. **Reference** = re-implement, using the old code as the behavioural spec. **Drop** = not carried.

### 3.1 Port (pure, tested logic with proven behaviour)

| Old module | New home | Adaptation |
|---|---|---|
| `operations/policy.ts` (`decide`, deny > approve > allow, risk floors) | `packages/policy` | Add tenant scope, environment floor (production ⇒ ≥1 approval), separation-of-duties rules (D9) |
| `operations/run.ts` (precheck by state hash, 4xx = refused vs no-answer = `unknown`, safe retry, read-back verify) | `packages/operations` as Temporal activities | Same semantics; retries move to Temporal retry policies |
| `operations/catalog.ts` (typed actions, risk, tiers, `tierPolicy`, `deployRolePolicies`) | `packages/operations/catalog` | Becomes provider-neutral `ActionDef` with an AWS implementation |
| `operations/templates.ts` (`buildTemplate`, `diffTemplates`), `planning.ts` (`readiness`, `assess`, `clonePlan`) | `packages/recovery` | Keep; feed migration assessment |
| `execution/commands.ts` (shell-free tokenizer + allow-list patterns) | `packages/exec-safety` | Used by agent and SSM channel; rules become signed capability manifests |
| `activity/ingest.ts` (`canonical`, `hashOf`, `verifyChain`, adapters) | `packages/evidence` | Per-tenant chains + optional S3 Object Lock anchor |
| `security/secretbox.ts`, `totp.ts`, `password.ts`, `proof-signing.ts` | `packages/crypto` | Secretbox gains a key ID (`v2:<kid>:…`) for envelope encryption and rotation |
| `aws/client.ts` (`classify`, `fixFor`), `aws/denial.ts` (`denialCause`) | `packages/aws-core` | Credential cache per account+role (not per call/Region) |
| `aws/collectors/*` registry + 30 collectors, `aws/discovery.ts` (upsert, `gone_at` only after a complete listing, diff, links) | `packages/aws-discovery` | Add per-collector cost class, budget accounting and adaptive interval (D10) |
| `aws/policy.ts` (least-privilege policy from the registry) | `packages/aws-core` | Unchanged idea; also emits the operator-tier and backup roles |
| `aws/cloudtrail.ts`, `security-changes.ts`, `exposure.ts`, `cost-analysis.ts`, `command-center.ts`, `resource360.ts` (`dependencyOf`) | `packages/aws-intel` | Pure builders; keep their tests |
| `assurance/checks.ts`, `states.ts` (condition vs evidence quality, 15-min staleness), `correlate.ts`, `playbooks.ts` | `packages/assurance` | Phase 6; Splunk becomes one evidence source among several |
| `connectors/http.ts` (pinned-cert HTTPS, failure kinds), `connectors/splunk.ts`, `splunk-reads.ts` | `packages/splunk` | Shared by SOC (Phase 6) and the Splunk migration adapter (validation queries) |
| `web/src/pages/awsLayout.ts` (deterministic account → Region → VPC → AZ → subnet layout), `awsRegions.ts`, `web/public/aws-icons/` | `apps/web/src/features/topology` | Rendered with shadcn surfaces around React Flow |

### 3.2 Reference (re-implement; old code is the spec)

| Old | Why not port | New approach |
|---|---|---|
| All 72 pages, `styles.css`, `ops.css`, `console.css` | Wrong foundation (G4) | shadcn/ui rebuild (D11); copy wording and state rules, not markup |
| `worker.ts`, `aws-collector.ts`, `operator.ts`, `workflow-runner.ts` loops | In-memory timing (G2) | Temporal schedules + workflows (D5) |
| `db.ts` pool helpers, 50 migrations | No tenancy, no RLS (G1) | Drizzle schema + SQL migrations with RLS (D4) |
| `auth/guard.ts`, `session.ts` | Global roles only | Same cookie/MFA flow + tenant-scoped role bindings |
| Workflow Studio (`workflows/`) | Large surface, overlaps playbooks | Playbooks on Temporal with a typed step catalog (Phase 7); node ideas reused |
| Change Management (`assurance/change-*`) | Separate approval path | Folded into Operations Studio's single request → approve → execute → verify path |

### 3.3 Drop

`v1-prototype` tag content, Signal Deck and console v1 component sets, per-user mail OAuth apps (re-evaluate when
notifications are designed), lab-only fixtures.

## 4. Lessons to keep (from the old docs and the live system)

1. *No data ≠ Healthy; integration down ≠ customer down; acknowledged ≠ recovered; hypothesis ≠ cause.* These rules
   are the product's strongest asset and become platform invariants (D2 §2).
2. *Backed up ≠ recoverable.* The old Recovery page already states it; OpsX Next builds the engine behind it.
3. *An accepted API call is not success; the read-back is.* (`run.ts`)
4. *One benchmark page, owner review, then roll out.* The 2026-11-10 UI rewrite was reverted because it was done in
   one pass. OpsX Next applies the same rule per module.
5. *Denied ≠ zero.* Coverage states (`complete / partial / denied / not_enabled / failed / never`) carry over unchanged.
