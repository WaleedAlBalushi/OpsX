# Project history

How OpsX came to be. The state of today is described everywhere else; this page is only for context.

| When | What |
|---|---|
| Autumn 2026 | **Prototype.** A first version on historical BOTSv3 data proves the idea: compare what a Splunk receives with what was expected |
| 26 Oct – 22 Nov | **First version.** Real Splunk reads, baselines, checks, situations, playbooks, AWS discovery, cost, security, change requests, Workflow Studio, Control Center |
| 22 – 24 Nov | **A second foundation** (`opsx-next`) is tried in parallel: another API framework, Temporal, row-level security. It never ran against a real system. The owner decides to keep the proven server and rebuild the web app instead |
| 24 – 28 Nov | **The web app is rebuilt** on one design system and one navigation |
| 28 – 29 Nov | Splunk service control, Search Studio, configuration explorer, server files, Admin Override |
| 30 Nov – 1 Dec | Cloud cost with credits and allocation; the AWS workspace |
| 1 – 11 Dec | Recovery: agents, then backups straight to S3 with Restic; one signed command to connect everything; customer allowances |
| 11 – 12 Dec | **Final improvements 1 to 6:** change history and sending to a manager, one workspace per resource, customers as the centre, AWS ownership, motion, reports from any page |
| 13 Dec | **Finalization:** one branch, the earlier page generation removed, all documentation rewritten, release 3.0.0 |

## Decisions that shaped it

| Decision | Why |
|---|---|
| Rules decide, not AI | A verdict must be explainable and repeatable |
| A person approves every expectation | What a system does isn't what a customer was promised |
| One program per purpose on a server | A stolen OpsX can do only what those programs allow |
| One process changes infrastructure | One queue, one audit trail, one place to stop it |
| Backups readable without OpsX | A backup that needs the lost system isn't one |
| One command to connect | Set-up by hand took too many steps and went wrong |
| Email only, no chat channel | One channel that everyone has |
| Username sign-in without a second factor | The owner's choice for the lab; [to be revisited](decisions/ADR-0017-username-sign-in.md) |

All 27 records: [decisions](decisions/README.md).

## Archive

Nothing was thrown away. These tags keep what left the tree:

| Tag | Holds |
|---|---|
| `v1-prototype`, `v1-botsv3-historical` | The prototypes |
| `archive/pre-finalization-2026-12` | The last state before the finalization: earlier pages, design plans, 58 dated progress notes, phase documents, design prototype |
| `archive/opsx-next-foundation` | The second foundation and its documents |

**Every document of these tags is also on `main`**, copied byte for byte into [archive/](archive/README.md) with a
manifest to check each copy against its source. Read them there; the tags remain the origin. For example,
`v1-prototype:docs/project/CHANGE_APPROVAL.md` is
[archive/v1-prototype/project/CHANGE_APPROVAL.md](archive/v1-prototype/project/CHANGE_APPROVAL.md), and
`archive/pre-finalization-2026-12:docs/rebuild/V3_PROGRESS.md` is
[archive/pre-finalization-2026-12/rebuild/V3_PROGRESS.md](archive/pre-finalization-2026-12/rebuild/V3_PROGRESS.md).
Only code stays in the tags alone: `git show archive/pre-finalization-2026-12:web/src/...`.
