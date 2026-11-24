# Architectural decisions for owner approval (Gate 0 revision, 2026-11-23)

Nothing below is decided until the owner approves it. Each row has a recommendation, the reason, and what changes
if the answer is no. Evidence: `FEATURE_PARITY.md` (116 capabilities), `INTEGRATION_TRANSITION.md` (connections),
`PLATFORM_EXPLORATION.md` (live walk-through, 23 Nov), the full-platform prototype
https://claude.ai/artifact/MSwiV3FNxPustUZc1RCUDV (replaces the 7 boards at
https://claude.ai/artifact/CZVox8LYZEXZjM4qmTCF7f), and `docs/architecture/REPOSITORY_MAP.md`.

**Owner direction, 23 Nov (later), affects A1:** "We are not building a different OpsX. We are reshaping and
improving the existing OpsX." New work goes in this repository on a separate branch that starts from `main`'s
work, cleaned; it is merged once the result is what the owner wants. This points to the "If no" column of A1
(rebuild on `main`, adding RLS, durable jobs and the operation engine to it) rather than the recommendation. To
confirm with the owner before Gate 1: which commit the new branch starts from, and which `opsx-next` packages
(§12 of the repository map) are brought in.

**Owner direction, 24 Nov (supersedes the note above):**
- Old OpsX is the functional baseline; the prototype is the visual reference.
- `opsx-next` is the proposed foundation (A1 as recommended), subject to the remaining decisions.
- Branch `rebuild/unified-soc-platform` from `825bc16`.
- Milestone 1 is the SOC workflow on real lab data: monitoring → detecting → investigating → impact → recovery → verification → reporting, shown side by side with old OpsX.

## A. Architecture

| # | Decision | Recommendation | Why | If no |
|---|---|---|---|---|
| A1 | Foundation | `opsx-next` platform (tenancy, Temporal, operation engine, design system, evidence chain) + `main`'s domain logic ported **with its tests**. `FEATURE_PARITY.md` is the acceptance list: no row may lose its capability | Adding tenancy, durable jobs and change safety to `main` rewrites its data access, jobs, auth and pages anyway | Rebuild on `main`: add RLS, Temporal and the operation engine to it; the parity matrix still applies |
| A2 | One case model | SOC situations and AWS investigations become one **Case** (alarms → case → evidence → recovery), provider is a field | Engineers stop repeating work across two investigation pages; one export, one report | Two case types; Command Center shows two queues |
| A3 | One write path | Every write (AWS operation, remote command, workflow write step, Splunk change later) runs through the operation engine: preview → policy + approvals → precheck → sent once → read back → evidence. Change Management requests **contain** operations instead of running beside them | One audit trail, one approval model (requester ≠ approver in the database) | Change Management and operations keep separate approvals and histories |
| A4 | Runners | `main`'s 5-min check runner and Workflow Studio runner rebuilt as Temporal workflows; the check rules, node registry, expressions and their tests reused unchanged | Restarts no longer re-run or skip work; already proven by the `opsx-next` kill test | Keep in-memory timers for checks (restart gaps stay) |
| A5 | Provider adapters | One adapter contract per provider (read, doctor, capability limits, change channel). Splunk Enterprise and AWS first; Splunk Cloud and Sentinel / Azure use the same pages and case model | "Connected" means the same everywhere; limits are stated per provider | Provider-specific pages per vendor (today's `main` menu) |
| A6 | Navigation | 8 workspaces as in the prototypes (labels can change); every capability reachable from its workspace and from Ctrl K; the platform map board is the check | Every `main` page has a named home (`FEATURE_PARITY.md`) | Keep `main`'s 14 vendor-first areas |
| A7 | Data honesty in the product | Missing = Not collected / Cannot determine / Not connected / Denied / Stale, never 0 or green; estimates labelled; lab or simulated data labelled; prototype data never ships | Owner direction 23 Nov | — |

## B. Moving the real integrations (details in `INTEGRATION_TRANSITION.md`)

| # | Decision | Recommendation | If no |
|---|---|---|---|
| B1 | Credentials | New credentials for OpsX Next (new Splunk tokens issued by you); no secret, ciphertext or master key copied from `main` | Copying keys couples the two systems: revoking one breaks both |
| B2 | AWS identity for the lab | Port `main`'s instance-role mode: OpsX Next reads with the same EC2 instance role. **No AWS change** | Deploy `OpsX-ReadOnly` with an external ID in the lab account (an IAM change you approve) |
| B3 | Configuration data | One read-only export from `main` (customers, agreements, approved baselines, allowances, tag rules), hashed and imported as evidence. Run by you on the server | Re-learn baselines and re-enter agreements by hand |
| B4 | History | `main`'s activity chain stays in `main`; OpsX Next's chain starts with a genesis event holding `main`'s chain head hash | Import old events (larger work, two chain formats) |
| B5 | Parallel run | OpsX Next on the same server as a second compose project (ports 5280 / 5441), reads every 15 min with concurrency 1, Cost Explorer off while `main` is live | A separate small instance for OpsX Next |
| B6 | Role name clash | OpsX Next change roles `OpsXNext-Operator-Routine` / `-Modify`, sessions `opsxn-op-<n>` while both run | Share `main`'s role (trust both identities): one role, but CloudTrail can't tell the systems apart |

## C. Order of work (revised gates)

| Gate | Builds | Done when |
|---|---|---|
| G1 | You approve this revision: prototypes, parity, transition, decisions | Your sign-off |
| G2 | Shared domain (case, evidence envelopes); Splunk connector + doctor; check rules, baselines, telemetry, ingestion ported with tests; config export / import; OpsX Next connected read-only to Splunk 01 / 02 and the AWS lab | Expected · configured · observed shown for Aster from real reads |
| G3 | The FYODOR-L journey end to end: grouping, investigation, playbooks, verified recovery, notification, signed export; Command Center and Customer 360° live | You stop a host with `replay_control.py` and OpsX Next detects, explains and verifies it, next to `main` |
| G4 | AWS on the same case (Resource 360°, correlation, cost, security); Change Management + operations (A3); Workflow Studio and remote commands on Temporal; first live operation on a throwaway lab resource | approve → execute → verify → audit, live |
| G5 | Splunk Cloud, Sentinel / Azure adapters | Real coverage with stated limits |
| G6 | Backup & Recovery: `main`'s protection, restore tests, DR plans + `opsx-next` recovery points; app-consistent Splunk backup; migration | Verified restore; corrupted backup rejected |
| G7 | Scale, polish, shift brief, handover, onboarding | No production use without your and security's approval |

## D. Still needed from you (questions, not decisions)

1. Which of Slack, email, SSH / SSM and API integrations are configured on the server (names and kinds only).
2. The server's instance size (`free -h`, `nproc`), to confirm both stacks fit.
3. Who Developer 2 is, and whether they work in the same repository.
4. Which thresholds are contractual (agreement) and which are learned from logs.
5. Which users and environment take part in task tests and the G2–G3 live checks.
