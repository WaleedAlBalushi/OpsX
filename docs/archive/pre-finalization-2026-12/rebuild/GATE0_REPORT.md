# Gate 0 report: freeze, reconcile, compare, recommend (2026-11-23)

Status: **for owner review.** No feature code was written for Gate 0; `main` was not modified; nothing was deployed;
no AWS resource was touched. Deliverables: this report, `FEATURE_REGISTER.md`, `ARCHITECTURE.md` (domain model),
`DESIGN_SYSTEM.md`, the handoff files in this folder, and four connected clickable prototypes
(https://claude.ai/artifact/CZVox8LYZEXZjM4qmTCF7f).

## 1. Frozen starting points

| Branch | Commit | Notes |
|---|---|---|
| `main` (GitHub) | `0d33fee78209c74e00fa196dbcb177e49fedeca3` (2026-11-22) | One commit ahead of the local copy `7c2e3e7`: adds `docs/planning/OPSX_INVESTIGATION_UX_REDESIGN_BACKLOG.md` only |
| `opsx-next` (GitHub = local) | `825bc16131a544fe334229f3eb6721e25558d3d1` (2026-11-23) | Clean working tree |

The two branches share no history: GitHub can't diff them. Comparison here is by capability, tests and evidence.
**Confirmed by the owner (23 Nov):** the AWS server runs `main` at `0d33fee` with no local changes, so the audited
commit is exactly what is live.

## 2. Tests run today

| | Result |
|---|---|
| `main` server | **52 test files, 529 tests: all pass** (scratch clone of `0d33fee`, `npm ci`, `tsc` build OK) |
| `main` web | 2 test files, 14 tests: pass. `vite build` failed in the scratch clone only because the clone sat on a case-insensitive Windows folder: `AwsRegions.tsx` and `awsRegions.ts` differ only by case. Likely fine on the Linux server; a portability hazard to fix |
| `opsx-next` | Type checks clean; unit 126/126, integration 75/75, smoke 32/32 (run for commit `825bc16`, 23 Nov) |

## 3. Status contradictions reconciled

| Where | Says | Truth |
|---|---|---|
| `opsx-next` `README.md` | "Phase 1 (foundation) built" | Phases 1, 2, 3 and 4a are built in code; **none verified live** |
| `opsx-next` `docs/00-README.md` | Phases 1–4a built | Correct as "built", must add "not verified live" |
| `main` `docs/01…` assessment in `opsx-next` | "Working in the lab" | True on 18 Nov (read-only browser check); not re-checked since |
| Owner's understanding (22–23 Nov) | AWS already connected | True for `main` on its server (instance role); `opsx-next` has never reached AWS |

Fix (not done yet, needs your OK to commit): update `opsx-next` `README.md` to the register's wording.

## 4. Comparison

| Dimension | `main` | `opsx-next` |
|---|---|---|
| SOC / Splunk assurance (the core product) | **Strong and live**: baselines, checks, situations, playbooks, verified recovery (19.2k lines, 21 test files) | **Absent** (planned as Phase 6) |
| Real-environment proof | Lab-verified on 18 Nov across Splunk and one AWS account | None |
| Tenant isolation | None (global roles) | Forced RLS, tested |
| Durable jobs | In-memory timers (restart re-runs or skips) | Temporal, kill-tested |
| Change safety | Ran a production reboot with 0 approvals | Matrix floor, requester ≠ approver in the database, kill switch, lock, read-back |
| UI consistency | 6 coexisting UI generations; investigation UX documented as noisy | One shadcn system; every page checked at phone width |
| AWS breadth | Wider (Stage C services, more actions, polished topology) | Narrower but with cost ledger and budgets |
| Backup | AWS-level views and restore-test action | Encrypted, signed recovery points, integrity, copy, download (simulated only) |
| Change Management, Workflow Studio, reports, notifications | Built | Not built |

## 5. Recommendation

**Foundation: the `opsx-next` platform, with `main`'s SOC core ported into it as the next gate, before any more
AWS-only features.**

Why `opsx-next` as the foundation: tenant isolation, durable jobs, change safety and one design system are
architectural. Adding them to `main` means rewriting its data access, job runner, auth and every page, which is
the same work as porting `main`'s domain logic into `opsx-next`, with more risk.

Why not `opsx-next` as it stands: it lacks the product's core (SOC/Splunk assurance) and has no live proof. The
roadmap order (SOC in Phase 6) is wrong for a SOC-engineering platform; the SOC journey becomes Gate 2–3.

What is preserved: `main`'s assurance, Splunk connector, situations, playbooks and recovery logic are ported **with
their 25 test files** as the behavioural spec; `main` stays untouched and running as the reference and the live
service until the rebuild proves itself on the same journeys.

**Rebuild branch (recommended, not created):** `rebuild/unified-soc-platform`, cut from `opsx-next` at
`825bc16`. `main` and `opsx-next` stay as they are. Created only after your approval of this report.

## 6. What the prototypes test (Gate 1 task checks)

1. "Find the customer with a coverage failure" → Command Center queue row 1.
2. "Explain missing logs" → Investigation Room: facts, hypothesis, unknowns, matrix.
3. "Find the next check" → the black-bordered "Next best check".
4. "Show proof" → click a fact → evidence inspector (query, read time, result).
5. "Preview a change" → Resource 360° → operation #14 stepper and approval.

Suggested: two engineers who haven't seen OpsX try these on the prototypes; time each and note where they hesitate.

## 7. Risks

- Porting ~19k lines of assurance is the largest piece of work; mitigated by porting tests first.
- Two systems running in parallel for a while (old live, new in validation).
- No live verification of `opsx-next` until the server can reach AWS and Splunk for it.

## 8. Decisions for you

See `DECISIONS_FOR_APPROVAL.md` (supersedes `MASTER_PLAN.md` §Decisions) and `OPEN_ISSUES.md`.

## 9. Revision after the owner's review (23 Nov)

The owner approved the direction, not the prototypes, and asked to improve OpsX without reducing it. Done:

| Asked | Delivered |
|---|---|
| Feature parity and gap analysis | `FEATURE_PARITY.md`: 108 capabilities from both branches, each with a home, source files and a plan: Reuse 57, Merge 16, Keep 15, Improve 10, Planned 9, Rebuild 1. None dropped |
| Revise the prototypes to the complete experience | 7 boards: Connected workflow, Command Center, Investigation Room (5 views), Customer 360° (5 views), Resource 360° + Operations, Connections, Platform map. Navigation lists every workspace's pages |
| Show how real integrations carry over | `INTEGRATION_TRANSITION.md` + the Connections board: per connection, how it authenticates today, its doctor, and the move steps (owner vs developer) |
| Reused / improved / rebuilt / planned | The plan column of the parity matrix; the Platform map board filters by it |
| One connected workflow on an actual problem | The 5 Nov lab run (host FYODOR-L stopped in the BOTSv3 replay), from detection to verified recovery and signed proof. Real observations carry a dated **LAB** chip; anything else is marked illustrative |
| Remaining architectural decisions | `DECISIONS_FOR_APPROVAL.md`: A1–A7, B1–B6, revised gates, 5 questions |

New finding from the audit: `main` and `opsx-next` use the **same** AWS change role name (`OpsX-Operator-Routine`) and
session pattern (`opsx-op-<n>`); they would clash in the lab account (B6). Not touched: `main`, the lab, the server,
AWS. No branch created, nothing committed.
