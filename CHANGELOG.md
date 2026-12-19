# Changelog

Versions follow [Semantic Versioning](https://semver.org). What a user must do is marked **Do**.

## Unreleased

### Changed
- Everything in the archive tags, code included, is now also on `main` in `docs/archive/<tag>/` (documents) and `docs/archive/<tag>/code/` (everything else), byte for byte, so earlier work can be browsed without choosing a tag. Nothing builds or runs from there.

### Fixed
- `/api/health` and `opsxctl doctor` no longer call a running worker degraded during a long round (for example discovery right after a start). The worker's heartbeat runs every 30 s on its own timer; degraded now means no heartbeat for 90 s, so the worker is stopped or stuck.

## 3.2.0 — 14 December 2026

### New
- **Commands** are part of the connection. The script asks once; OpsX installs a program with a fixed list of read-only commands, checks it, and proposes eight rules a SOC lead approves. No shell ([ADR-0027](docs/decisions/ADR-0027-automatic-access-and-accountability.md)).
- **Enable management** of an AWS account with one command. Nothing is pasted back; OpsX finds the role, checks it with `DryRun` and asks for approval on every change.
- **Server status:** power, connection, applications, files and commands as separate answers with their evidence, on cards, lists and the server's page. A server that doesn't answer is never called stopped.
- **Change history records everything:** refused requests, sign-out, background jobs, and any configuration row changed in the database, with the person's id and role at that moment, the origin, values before and after, the approver, and one id that ties an action together. Changes made in Splunk itself appear where its change tracker can be searched. New filters, *What OpsX can and can't see*, and a [coverage list](docs/security/audit-coverage.md) that stops the build when something isn't decided.
- **Why a customer isn't healthy** stands on its card and page, check by check.

### Changed
- *Health & queues* is gone from the Splunk page. Queues and forwarders are in *Performance*, recovered problems in *Overview*. Old links still work.
- *Cloud › Resources*: every category stays visible, counts don't change with the category you choose, *All* is their sum, and a category OpsX couldn't read says so instead of 0. Type and Region filter all resources, not only the first 1,000.
- *Volume & Quality*: hours missed while OpsX was off are filled in from Splunk (8 days back). Zero events and "not measured" look different, and the reason for a gap is written out.

### Fixed
- The trust policy shown for a change role could name a sentence instead of a role, which AWS refuses.
- CloudTrail entries and AWS changes now name the customer of a registered server.

**Do** to update: `cli/opsxctl backup`, `git pull`, set `OPSX_VERSION='3.2.0'` in `deploy/.env`, `cli/opsxctl start`. Two migrations run by themselves and only add. Then **do** once: *Add connection* on each server for commands, *Enable management* for each AWS account you want to change.

## 3.1.0 — 13 December 2026

- **EC2 instances:** Start, Stop and Reboot stand under the instance's name and follow the state AWS reports at that moment. Approval, read-back and history are as before. When a button is off, the page says why, in one sentence.
- **One selected look** everywhere: a flat teal tint with its line. The whole highlight slides to the new tab, filter, time window or sidebar entry. Older pages use it too.
- **Logo:** the name OpsX with a drawn X, "SOC Engineering" under it, in the sidebar, at sign-in and on reports; the X is the browser icon.
- **Fixed:** operations use the same owner of a resource as its page. Before, an instance known only through its registered server had no customer there, so a policy limited to that customer didn't apply to it. **Do** check policies limited to a customer: they now also cover those instances.
- **Fixed:** OpsX also recognises its own server when the account is read through another role, and refuses to stop it.
- **Fixed:** a stopped instance is no longer called "Unknown"; the sidebar's highlight was cut off while it moved.
- New test: `deploy/test-ec2-operations.sh`.

**Do** to update: `cli/opsxctl backup`, `git pull`, set `OPSX_VERSION='3.1.0'` in `deploy/.env`, `cli/opsxctl start`. No database change.

## 3.0.0 — 13 December 2026

The first complete, documented release. It brings everything built since the first version (`main` until 22 November) into one branch.

### New since the first version

- A new web app: Home, one workspace per customer, server, Splunk and AWS account, light and dark, one navigation.
- Telemetry per host and log type; matrix, history, blind spots; delivery checks with signed proof.
- Splunk: service control, Search Studio with macros, configuration explorer, server files.
- AWS: discovery of some 60 resource types, exposure, cost with credits and allocation, maps, approved operations.
- **Add connection:** one signed command connects an AWS account or a server.
- **Recovery & Portability:** backups straight to S3 with Restic, schedules, verification, escrowed keys.
- **Change history:** every change recorded, hash-chained, sendable to a manager.
- **Reports** from any page as numbered, signed A4 documents, with a cleaned customer copy.
- Sign-in with a username; roles; accounts limited to some customers.

### Changed in the finalization

- Removed the earlier generation of pages (`/classic/*`, previous Home) and everything only they used: about 32,000 lines. Every current page was compared before and after and is unchanged.
- Removed two API routes whose pages were replaced long ago: `GET /control-tower`, `GET /console/changed`.
- Error messages that named a menu which no longer exists now say *Settings › Automation access*.
- `OPSX_SESSION_HOURS`, `OPSX_WORKER_INTERVAL_MS`, `OPSX_BACKUP_CONCURRENCY` and `OPSX_DISCOVERY_HOURS` in `deploy/.env` now reach the containers. Before, they had no effect.
- Dependencies: `react-router-dom` 7.18.7, `vitest` 5.1.2, `cmdk` removed. `npm audit` reports nothing.
- All documentation rewritten from the code, with generated references and 88 diagrams.

### Updating from an earlier state

1. **Do** `cli/opsxctl backup`.
2. **Do** `git fetch --tags && git checkout v3.0.0`, then `cli/opsxctl start`. New migrations run by themselves and only add.
3. **Do** change `OPSX_VERSION` in `deploy/.env` to `3.0.0`, otherwise the old version number is shown.
4. **Do** run the connection command once if a page says an agent is out of date.

### Known issues

See [limitations](docs/product/limitations.md).

## Before 3.0.0

Development without release numbers; milestones are in [docs/HISTORY.md](docs/HISTORY.md), the code in the archive tags
and, copied byte for byte, in [docs/archive](docs/archive/README.md).
