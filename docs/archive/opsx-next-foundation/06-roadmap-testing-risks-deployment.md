# D12–D15 · Roadmap, testing and acceptance, risk register, deployment and recovery

## D12 · Phased implementation roadmap

Each phase ends with a **demonstration on real infrastructure** (lab account `251783195338` / Stockholm, the two lab
Splunk servers, plus a second AWS account where noted), an evidence pack, a security review of the phase's
surfaces, and owner sign-off. Sizes are relative (S ≈ 1–2 weeks, M ≈ 3–4, L ≈ 5–8 for one engineer with AI
assistance) and will be re-estimated after Phase 1.

| Phase | Builds | Acceptance (real proof) | Size |
|---|---|---|---|
| **0 · Design** (this) | D1–D15, ADRs for the ⚑ decisions | Owner approves | — |
| **1 · Foundation** | Monorepo, CI, Postgres + RLS + migrations, Temporal, auth (password + TOTP, sessions), tenants/role bindings, activity log with hash chain (ported), shadcn shell with all 14 areas as honest "not built yet" states, `DataState` kit, `opsxctl` (init/start/status/backup) | Two tenants; cross-tenant suite green; login + MFA; a worker killed mid-job resumes; audit chain verifies | M |
| **2 · AWS Operations (read)** | Connections + doctor (ported), collectors (ported) with ledger, budgets, Region activity classes, adaptive intervals; Infrastructure Explorer, resource page, Monitoring & Health, Cost Intelligence, coverage | Lab inventory matches the console; denied shows as denied; ledger-measured cost and event counts meet D10 §3 targets over 7 days | L |
| **3 · Unified management** | Operations Studio (ported operation semantics on Temporal), policies, approval matrix, kill switch, topology, Security & IAM read views, Activity & Evidence | One complete authorized change on a throwaway `t3.micro` (stop → resize → start) with approval, read-back verification and CloudTrail correlation; refused-drift and concurrent-lock cases shown | L |
| **4 · Workload discovery & backup** | SSM capability channel, Go agent v1 (Linux), artifact store, manifest, Splunk adapter discover/backup/package, restore rehearsal to an isolated instance | Consistent backup of lab Splunk 01; manifest signed; corruption injected into one chunk is detected; restore rehearsal returns **Verified** with D7 §6 evidence | L |
| **5 · Cross-OS migration** | Splunk restore/transform/validate/cutover/rollback; migration dashboard | Real Amazon Linux → Ubuntu migration of a realistic Splunk (BOTSv3 slice, apps, saved searches, forwarders), Verified, cutover with forwarder repointing, rollback rehearsed; compatibility limits documented | L |
| **6 · SOC intelligence** | Splunk assurance (ported checks/states/correlation), CloudTrail ↔ log-delivery correlation, investigations | A cross-system investigation: a security-group change in AWS + forwarder silence in Splunk, linked with retrieved evidence, labelled correlation not cause, recovery verified | M |
| **7 · Recovery & automation** | Scheduled backups, restore drills with RPO/RTO measurement, DR runbooks, playbooks on Temporal, reports | A repeatable drill run twice; measured RPO/RTO; an injected failure is detected and reported | M |
| **8 · Expansion & hardening** | Windows agent, assessment-only paths, Azure connector, more AWS services and adapters, pen test, performance tests | Compatibility matrix from evidence; security test report; load test at 50 accounts / 5 000 resources; deployment readiness review | L |

Order rule: Phases 1 → 3 are sequential. Phase 4 may start after Phase 1 in parallel with 2–3 (different
packages). Nothing changes customer infrastructure before Phase 3's approval path exists.

## D13 · Testing and acceptance criteria

| Layer | What | Tooling |
|---|---|---|
| Unit | Pure modules (policy, catalog, assessment, manifest, tokenizer, hash chain, cost model), including the ported test suites | Vitest |
| Contract | API schemas, generated client, problem details | Zod + OpenAPI diff in CI |
| Tenancy | Every route and repository with a foreign tenant ID → 404; RLS presence test for all `tenant_id` tables | Vitest + Testcontainers Postgres |
| AWS | Collectors against recorded responses; throttling, denied, `SubscriptionRequired`, partial pages; budget exhaustion | Fake clients; recorded fixtures labelled |
| Workflows | Kill worker mid-activity; restart Temporal; duplicate signals; cancellation at each step; retry safety | Temporal test server + chaos script |
| Mobility | Corrupted chunk, interrupted transfer, wrong arch, version mismatch, full disk, service fails to start, failed validation → rollback | Lab instances created and destroyed per run (tagged `opsx:test`) |
| Splunk | Bucket counts and `tstats` totals equal before/after; saved searches dispatch; auth works | Lab Splunk with BOTSv3 slice |
| UI | States (7), keyboard paths, axe accessibility, visual regression at 1440/960/390 in both themes, Chromium + Firefox + WebKit | Playwright |
| Security | Secrets-in-logs grep, dependency audit, SAST, agent signature bypass attempts, IAM self-escalation attempt | CI + manual review per phase |
| Cost | Ledger totals vs CloudTrail event counts over 7 days | Lab measurement |

Rules: simulated results are always labelled and never shown as real AWS or production outcomes. No destructive
test runs on resources not created by the test itself. Each acceptance demo produces an evidence export.

## D14 · Risk register and unresolved limitations

| # | Risk / limitation | Likelihood | Impact | Mitigation / status |
|---|---|---|---|---|
| R1 | Scope is very large for the team size | High | High | Strict phase gates; benchmark-first UI; port, don't rewrite, proven logic |
| R2 | Temporal adds an operational component | Medium | Medium | Postgres persistence (no Cassandra/ES); fallback pg-boss documented; ADR |
| R3 | Splunk bucket portability across OS/arch unproven | High | High | Assessment-only until lab proof (D8) |
| R4 | Splunk licence terms on new hosts / during dual-running | Medium | High | Licence check in assessment; owner confirms licensing with Splunk before Phase 5 |
| R5 | Customer refuses agent install | Medium | Medium | SSM channel for EC2; read-only SSH/WinRM discovery fallback; assessment still possible |
| R6 | CloudTrail-driven indirect cost underestimated for some customers | Medium | Medium | Ledger + per-account event estimate shown before connecting |
| R7 | Effective IAM permissions can't be computed exactly (SCPs, boundaries, resource policies) | Certain | Medium | Show configured facts; "effective access not evaluated" unless Access Analyzer/simulator evaluated it |
| R8 | Hot-bucket and live-data consistency during migration | Medium | High | Two-phase sync, final copy stopped, ACK forwarders, validation counts |
| R9 | OpsX control plane outage during a migration/DR event | Low | High | Separate account/Region, Temporal resumes, runbooks exportable offline |
| R10 | Owner-only lab access limits real-environment tests | High | Medium | Throwaway resources per test; owner runs production-adjacent steps |
| R11 | Second AWS account needed (cloning/DR/cross-account) | Certain | Medium | ⚑ owner decision (who pays) |
| R12 | Azure connector without an Azure subscription | Certain | Low | Phase 8 only; needs a subscription |
| R13 | Old OpsX and OpsX Next diverge while both run | Medium | Medium | Old stays as-is (brief); Next imports ported modules once; no syncing |
| R14 | Vendor facts in this design (Splunk, AWS pricing) change | Medium | Medium | Every **(verify)** item checked at build time against current docs |

## D15 · Deployment and recovery strategy (for OpsX itself)

| Aspect | Design |
|---|---|
| Placement | Control plane in a **dedicated OpsX account** (or on-prem site), never inside a customer account it manages. Artifact store in that account, replicated to a second Region |
| Packaging | Docker images per app (`web`, `api`, `worker-*`, `agent-gateway`), signed; Docker Compose for single-host, Helm chart later |
| Network | Private by default (VPN/SSO proxy); TLS everywhere; agents reach only the gateway |
| Database | PostgreSQL 17 with WAL archiving to object storage (PITR), daily base backup, restore tested weekly by OpsX's own drill |
| Temporal | Separate database on the same cluster; its history is part of the PITR backup |
| Keys | KEK in KMS (multi-Region key) or Vault; documented key-ceremony and offline escrow for on-prem |
| Recovery | `opsxctl restore` rebuilds the control plane from images + PITR + artifact store in another Region; RTO target 4 h, RPO 15 min for OpsX state (to be measured in Phase 7) |
| Break-glass | DR runbooks and the latest evidence export are written hourly to the replicated bucket so they are readable even if OpsX is down |
| Upgrades | Expand-then-contract migrations; workers drain Temporal task queues before version switch; rollback = previous image + compatible schema |
