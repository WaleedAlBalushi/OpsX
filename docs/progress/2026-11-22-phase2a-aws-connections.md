# 2026-11-22 · Phase 2a: AWS connections and discovery core

Status: **built and verified without AWS**; the live lab check waits on the owner's AWS sign-in and role deployment
(`docs/runbooks/aws-connect.md`). Not committed yet.

## Built

| Area | Delivered |
|---|---|
| Schema `0002_aws_discovery` | `aws_connections` (per environment, OpsX-generated external ID, Region mode, daily call and cost budgets, pause), `aws_resources`, `aws_resource_links`, `aws_resource_changes` (append-only), `aws_coverage` (incl. back-off and failure count), `aws_regions` (activity class), `api_call_ledger`; RLS forced on all seven |
| `packages/aws` | Ported from OpsX v2 with tests: collector types, 19 collectors (VPC set, EC2 set, CloudWatch alarms, AWS Health), engine helpers (stable hash, diff, bounded config, missing action, failure kinds), denial causes, least-privilege policy generator, doctor. New: credentials cached per tenant + role + external ID and shared across Regions (C1); SDK middleware that records every attempt in the **ledger** with a list-price estimate (C8); daily budgets; **Region activity classes** active / quiet / empty / unknown with intervals 1× / 4× (≤6 h) / 12 h (C2, C3); back-off for denied (24 h), not enabled (7 d) and transient failures (5 min doubling, ≤4 h) (C7); trust policy and CloudFormation template generated from the doctor's base identity |
| Discovery worker | Separate `worker-discovery` container (queue `opsx-discovery`), the only one with the AWS base identity (`~/.aws` mounted read-only). Temporal `awsDiscovery` per connection: plan → run due collectors 3 at a time → reclassify Regions → sleep until due or a refresh signal; continue-as-new bounds history. `awsDoctor`: base identity → assume role → account match → Regions → one probe per collector |
| API | `/aws/connections`: create (AWS-account environments only, Tenant/Platform Admin), list, detail (coverage, Regions, 7-day ledger, counts by type), setup kit, doctor (runs in the worker, starts discovery when it passes), refresh, budgets/pause/Regions update; evidence on every action |
| Web | AWS connections card and Connect dialog on Customers & Integrations; connection page with Setup (role, external ID, CloudFormation, trust and permissions JSON with copy/download), Doctor, Coverage matrix, Regions, API usage |

## Verified

- Unit 48/48 (incl. ported registry/policy/engine/collector tests, ledger middleware against a real SDK client,
  Region classes, back-off, templates).
- Integration 41/41: tenancy (13), API (22, incl. AWS connection rules), discovery storage (6: baseline, diff,
  gone only after a complete listing, denied read keeps resources and backs off 24 h, ledger sums, tenant isolation).
- Smoke 21/21 on a fresh stack, incl. API → Temporal → discovery worker: with no AWS identity the doctor reports
  "Could not load credentials" on its first step, the connection shows *Can't connect*, and nothing is seeded or read.
- Browser: connection page at 1440 px.

## Not yet verified (needs the owner)

- Real lab inventory vs console counts, real ledger numbers, Region classes on real data: after the AWS CLI + SSO
  profile and the `OpsX-ReadOnly` stack exist (runbook steps 1–3).

## Fixed during the milestone

- PostgreSQL regex repetition limit (255) in the role ARN check → length checked separately.
- Docker image missed `packages/aws` (caught by the smoke test).
- A failed doctor no longer seeds "not read yet" coverage rows (nothing will be read).
