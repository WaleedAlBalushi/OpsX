# OpsX — Active Development Plans

**Purpose:** Keep short-term implementation decisions, weekly deliverables, and completion evidence in one predictable place.
**Current week:** [19–25 October 2026 — Splunk On-Prem & Daily Host Reporting](2026-10-19-weekly-plan.md)

## Plan index

| Week | Focus | Status |
|---|---|---|
| [2026-10-19 to 2026-10-25](2026-10-19-weekly-plan.md) | Splunk on-prem first, daily non-reporting-host sheet, operational UI | Planned / in progress |

## How to use this folder

1. At the start of each week, create `YYYY-MM-DD-weekly-plan.md` with the goal, in-scope tasks, acceptance criteria, dependencies and owner.
2. Before implementation, inspect the current branch and code. A written plan is intent, not proof a feature exists.
3. Deliver a **complete vertical slice** (backend, frontend, test, evidence, documentation) rather than many unverified mini-edits.
4. Update the week file as work proceeds: `Not started` → `In progress` → `Verified` or `Blocked`. Record commands, results, and any decisions that change scope.
5. At week end, record what was demonstrated, what was not finished, and the next week’s carry-over. Do not mark work done based on a successful compile alone.

## Standing product decisions (from 19 October 2026)

- **Primary integration:** Splunk Enterprise on-premises. Cloud-based SIEM connectors are deferred.
- **Evidence:** Replayed BOTSv3 records are ingested into a real lab Splunk instance and processed using the standard connector and assurance path; they are **not** real customer/production data.
- **UI:** Simulation controls must not appear as a normal operational workspace. Preserve the separate lab/replay tooling for development and testing, clearly labeled.
- **Reporting:** A daily, reviewable and exportable non-reporting-host sheet is a priority operational deliverable.
- **Existing functionality:** Reuse customer baselines, source-freshness checks, licensing, issues, existing frontend routes and design system before adding replacements.
- **Phase 4:** Production hardening/auth/RBAC remains **on hold until the project owner explicitly authorizes it**. Keep the lab private and follow existing safe read-only integration practices.

## Authority and change discipline

- [Product and architecture](../project/CURRENT_STATE.md) and [roadmap](../project/ROADMAP.md) remain reference documents. The weekly plans specify **current execution priorities**, not implementation proof.
- Follow [AGENTS.md](../../AGENTS.md), [design system](../ui/DESIGN_SYSTEM.md), and [frontend implementation guidance](../ui/FRONTEND_IMPLEMENTATION.md).
- GitHub `main` documentation may lag local, uncommitted WSL changes: inspect local `git status`, branch and current files before changing code or merging.
- No application-code changes or unrelated security-hardening work are authorized by adding these plans.

## Weekly file checklist

- Goal and scope
- Existing capabilities to reuse
- Delivery milestones, owners, and target days
- Acceptance checks and evidence
- Out-of-scope decisions and dependencies
- End-of-week outcome / carry-over

