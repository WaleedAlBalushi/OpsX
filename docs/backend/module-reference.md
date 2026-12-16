# Backend module reference

> Generated from the source by `node docs/tools/modules.mjs`. Don't edit by hand: change the comment in the file it describes.

Every source file of the server package, with its purpose, exports, database tables and tests. For how the modules work together read [the backend guide](README.md).

## Contents

| Folder | What it holds | Files |
|---|---|---|
| [`(root)`](#root) | Process entry points and the pieces every process shares: configuration, database, audit, validation, notifications. | 15 |
| [`account`](#account) | Personal mailboxes connected with OAuth, used to send change emails as the engineer. | 2 |
| [`activity`](#activity) | The hash-chained activity log and Change history (summary, sharing, evidence preview). | 4 |
| [`admin`](#admin) | Users, roles and the audit log. | 1 |
| [`assurance`](#assurance) | The core: baselines, checks, problems, situations, playbooks, telemetry views, reports, change requests. | 48 |
| [`auth`](#auth) | Sign-in, sessions, the global guard, roles and customer scope. | 5 |
| [`aws`](#aws) | AWS discovery, security, cost, topology and investigations (read-only). | 28 |
| [`aws/collectors`](#awscollectors) | One read-only collector per AWS service family. | 9 |
| [`cloud`](#cloud) | The provider and account selector. | 1 |
| [`connectors`](#connectors) | HTTP and the Splunk client: every search OpsX runs by itself. | 6 |
| [`execution`](#execution) | Servers, remote channels (SSH, SSM), allowed commands, HTTP integrations. | 14 |
| [`onboarding`](#onboarding) | Add connection: one command that connects an AWS account or a server. | 18 |
| [`operations`](#operations) | The operations engine: the only code that changes infrastructure. | 19 |
| [`recovery`](#recovery) | Recovery & Portability: discovery, backups to S3 with Restic, schedules, verification, upkeep. | 28 |
| [`search-studio`](#search-studio) | Search Studio: SPL library, parameters, macros, runs on many Splunks. | 5 |
| [`security`](#security) | Secret encryption, password hashing and proof signatures. | 3 |
| [`server-files`](#server-files) | The read-only file explorer for any registered server. | 4 |
| [`setup`](#setup) | Customers and technical connections, with the Connection Doctor. | 3 |
| [`siem`](#siem) | The SIEM adapter registry. | 2 |
| [`splunk-config`](#splunk-config) | Splunk configuration: files, effective settings, controlled changes, evidence. | 9 |
| [`workflows`](#workflows) | Workflow Studio: graph, engine, expressions, approvals. | 12 |
| [`workflows/nodes`](#workflowsnodes) | One file per family of workflow nodes. | 11 |

## (root)

Process entry points and the pieces every process shares: configuration, database, audit, validation, notifications.

### [audit.ts](../../server/src/audit.ts)

Writes the audit log: who did what to which target. Every write action calls it, or the change recorder does.

*50 lines · tables: `audit_log` · no unit test of its own*

- `clientIp(req)`
- `audit(actor, action, target, detail, ip)`: Never put secrets in `detail`. Returns the entry's id; inside a request, the change recorder learns it too (change-recorder.ts), so the request isn't recorded twice and the page can share exactly this entry.

### [aws-collector.ts](../../server/src/aws-collector.ts)

*75 lines · tables: `aws_collector_state` · no unit test of its own*


### [change-recorder.ts](../../server/src/change-recorder.ts)

One recorder for every change made through OpsX: "perform the work, automatically track it and share it with management when needed". It wraps every writing request (POST, PUT, PATCH, DELETE) of a signed-in user: - a handler that already writes its own audit entry (most do, with the right words and before/after values) is left alone; the recorder only remembers that entry's id; - a handler that changed something without an audit entry gets a generic one (who, what, where, the request with secrets removed, the result); - a request that fails gets a failure entry, unless its handler recorded the failure itself.

*186 lines · tables: `customers` · tests: [change-recorder.test.ts](../../server/src/change-recorder.test.ts)*

- `isChangeRequest(method, path)`
- `redact(v, depth, key)`
- `actionOf(method, route)`: "/api/recovery/schedules/:id/state" → "recovery.schedules.state"; the verb says what happened to it.
- `ChangeRecorder` (class)

### [config.ts](../../server/src/config.ts)

Settings from the environment. A missing required value is an error that names it.

*27 lines · no unit test of its own*

- `config`

### [db.ts](../../server/src/db.ts)

The one connection pool to PostgreSQL, with helpers for a query, one row and a transaction.

*47 lines · no unit test of its own*

- `pool`
- `query(sql, params)`
- `one(sql, params)`
- `tx(work)`

### [heartbeat.ts](../../server/src/heartbeat.ts)

The worker's sign of life on its own timer, apart from the round. A long round (discovery, a slow Splunk) used to delay the next beat past the 90 s /api/health allows, so a running worker was reported "degraded". A round that falls behind still shows in worker_cycles (Platform health) and in the worker's "slow round" log line.

*22 lines · tests: [heartbeat.test.ts](../../server/src/heartbeat.test.ts)*

- `keepBeating(beat, everyMs, log)`: Calls `beat` now and every `everyMs`, never two at once; a failed beat is logged and the next one tries again.

### [main.ts](../../server/src/main.ts)

The API process: registers the controllers, the global guard, the change recorder and the body limits.

*184 lines · no unit test of its own*


### [migrate.ts](../../server/src/migrate.ts)

Applies migrations/*.sql in name order, each in its own transaction. Applied files are never re-run.

*48 lines · no unit test of its own*


### [notify.ts](../../server/src/notify.ts)

Notifications go by email only (no chat channel). The organization's email sender (Settings › Connections, the one change emails use) writes to every active SOC lead and admin with an address. Only for live customers and shared (SOC-owned) servers — onboarding and shadow customers are never alerted. Each send is written to notification_log (delivery status) without the message body's secrets: the text never carries any.

*147 lines · tables: `connections`, `customers`, `issues`, `maintenance_windows`, `notification_log`, `situations`, `users` · tests: [known.test.ts](../../server/src/assurance/known.test.ts), [notify.test.ts](../../server/src/notify.test.ts)*

- `emailLeads(subject, text, kind, ref)`: Email `text` to the leads. Returns whether the sender accepted it; never throws.
- `formatSituation(event, s)`: One message per situation: the probable root cause, what follows from it, what it harms, what was ruled out.
- `notifyText(text)`: A plain notice to the leads by email (backup failures, for example). True when the sender took it.
- `notifySituation(situationId, event)`: Returns true when the email sender took the message. Onboarding and shadow customers are never alerted; maintenance on the customer or its server mutes it (evidence and situations are still recorded).

### [operator.ts](../../server/src/operator.ts)

*482 lines · tables: `aws_refresh_requests`, `aws_resources`, `operation_approvals`, `operations`, `restore_tests`, `users` · no unit test of its own*


### [platform.controller.ts](../../server/src/platform.controller.ts)

OpsX's own health: processes, queues, database, jobs, and the public health check.

*131 lines · tables: `assurance_results`, `baseline_items`, `change_requests`, `connections`, `customers`, `discovery_runs`, `issues`, `users`, `worker_cycles`, `worker_heartbeat` · no unit test of its own*

- `PlatformController` (class)

### [request-context.ts](../../server/src/request-context.ts)

Who is acting right now, for every database write. The change recorder opens a context per request, the worker one per job and the operator one per operation; db.ts hands it to PostgreSQL, where a trigger writes every change of a configuration row with it (migrations/202612311600_accountability.sql). So no write depends on its code remembering to record it, and a change made without OpsX shows up as exactly that: a change nobody in OpsX made.

*51 lines · tables: `users` · tests: [ingest.test.ts](../../server/src/activity/ingest.test.ts)*

- `setProcessOrigin(origin)`: What this process is, for writes outside any request or job.
- `context()`
- `runAs(origin, actor, work, request)`
- `runFor(origin, userId, id, work)`: The same for work a person started and a process carries out: an operation, a connection being set up, a workflow run.
- `dbContext()`: What PostgreSQL's trigger reads (setting opsx.ctx).
- `RECORDED_TABLES`: The configuration tables whose every change is recorded. The same list as the triggers; activity/ingest.test.ts compares them.
- `writesRecorded(sql)`
- Types: `ActionContext`

### [validate.ts](../../server/src/validate.ts)

Reads and checks request fields. A bad value becomes a 400 that names the field.

*90 lines · tests: [credentials.test.ts](../../server/src/auth/credentials.test.ts)*

- `text(body, key, opts)`
- `req(body, key, max)`
- `oneOf(body, key, allowed, fallback)`
- `int(body, key, min, max)`
- `bool(body, key, fallback)`
- `uuid(value)`
- `username(body, key)`: Sign-in name: stored in lower case, 3–32 characters. Same rule as the database (users_username_format).
- `optionalEmail(body, key)`: An email that may be left out (null).
- `email(body, key)`

### [worker.ts](../../server/src/worker.ts)

The worker process: one loop that runs the checks, then every background job in a fixed order.

*239 lines · tables: `assurance_results`, `connections`, `sessions`, `volume_hours`, `worker_cycles`, `worker_heartbeat` · no unit test of its own*


### [workflow-runner.ts](../../server/src/workflow-runner.ts)

*98 lines · tables: `workflow_runs` · no unit test of its own*



## account

Personal mailboxes connected with OAuth, used to send change emails as the engineer.

### [mail-accounts.controller.ts](../../server/src/account/mail-accounts.controller.ts)

My account › Email accounts: connect your own Gmail or Microsoft 365 mailbox to send change emails from it. Settings › Email sign-in: the OAuth app per provider (client id + sealed secret). The browser comes back from the provider to the OpsX page /account/mail/callback (the session cookie is SameSite=Strict, so the API isn't called by the provider's redirect); that page posts code + state here.

*490 lines · tables: `change_requests`, `mail_oauth_apps`, `secrets`, `user_mail_accounts`, `user_oauth_apps`, `users` · no unit test of its own*

- `MailAccountsController` (class)

### [mail-oauth.ts](../../server/src/account/mail-oauth.ts)

A user's own mailbox as an email sender: Gmail or Microsoft 365, connected by OAuth 2.0 (authorization code + PKCE, confidential client). OpsX asks only for permission to send: - Google: `gmail.send` (a "sensitive" scope: an External app in production needs Google's verification; an Internal Workspace app or a Testing app with listed test users does not), plus `openid email` for the address; - Microsoft: delegated `Mail.Send` + `User.Read` + `offline_access`, sent through Graph `POST /me/sendMail`. The refresh token is sealed; an access token is fetched for each send and never stored.

*507 lines · tables: `mail_oauth_apps`, `mail_oauth_states`, `secrets`, `user_mail_accounts`, `user_oauth_apps` · tests: [change-channels.test.ts](../../server/src/assurance/change-channels.test.ts)*

- `PROVIDERS`
- `oauthApp(p, ownerId)`: The shared app (ownerId null) or one user's own app.
- `appFor(p, userId)`: For a sign-in: the user's own app if they added one, else the shared app.
- `startSignIn(a, userId, redirectUri)`: Step 1: where to send the browser. The state is single-use, bound to this user, and expires in 10 minutes.
- `claimState(state, userId)`: Claim a state: it must exist, belong to this user and be unexpired; it is deleted either way.
- `finishSignIn(a, code, verifier, redirectUri)`: Step 2: exchange the code, find the mailbox address, keep only the sealed refresh token.
- `account(id)`
- `accessToken(acc)`: A fresh access token for one send. Microsoft rotates refresh tokens: the new one replaces the old. A refused refresh (revoked, password changed, consent removed) marks the account "reconnect".
- `PRESETS`: App-password mailboxes (no admin step) ----------------------------------------------------------------------- Gmail: 2-Step Verification on, then an app password (Google account › Security › App passwords). Microsoft 365.
- `smtpTransport(b)`: The server is resolved once and checked (never loopback, link-local / cloud metadata or a private address: a user's own mailbox is a public mail service), then OpsX connects to that address, with TLS checked against the host name.
- `smtpHint(provider, e)`: What a failed sign-in means, in words a user can act on.
- `boxOf(acc, password)`
- `rawMessage(from, m)`
- `sendFromAccount(acc, m)`
- Types: `Provider`, `PasswordProvider`, `OAuthApp`, `Account`, `Outgoing`, `SmtpBox`


## activity

The hash-chained activity log and Change history (summary, sharing, evidence preview).

### [activity.controller.ts](../../server/src/activity/activity.controller.ts)

Unified Activity Log API. Read-only. Sign-in and user-management activity and source IPs are shown to SOC leads and admins only (same rule as Settings › Audit log and CloudTrail IPs).

*451 lines · tables: `activity_cursor`, `activity_events`, `audit_log`, `aws_accounts`, `aws_coverage`, `aws_resources`, `aws_trail_cursor`, `change_requests`, `change_targets`, `connections` · tests: [ingest.test.ts](../../server/src/activity/ingest.test.ts)*

- `RETENTION_DAYS`
- `ROUTINE_ACTIONS`: Routine AWS calls: agents and services checking in, not someone changing something. On the lab, 98 of the last 100 AWS events were ssm:UpdateInstanceInformation. With ?routine=hide they are left out of the list and counted by GET /activity/routine.
- `filters(q, lead, only)`
- `csvCell(v)`: Quotes every cell; a leading = + - @ is neutralized so a spreadsheet never runs it as a formula.
- `ActivityController` (class)

### [change-history.controller.ts](../../server/src/activity/change-history.controller.ts)

Change History and "Send to manager". The list itself is the activity log filtered to changes (GET /activity?kind=changes); this controller adds what sits around it: - GET summary: what needs a manager or a second look (requests waiting, operations waiting, failures, shared with me and not opened yet); - GET managers: who an engineer can send to (SOC leads and admins, not themselves, not disabled); - GET evidence: exactly what OpsX would attach for one recorded change or one proposed action, secrets removed; - POST share: send it: always in OpsX (the manager's "Shared with me"), and by email when a sender is set up; - GET shared: what I received, or sent; - POST shared/:id/seen.

*370 lines · tables: `activity_events`, `audit_log`, `change_requests`, `change_settings`, `change_shares`, `customers`, `operations`, `situations`, `user_customers`, `users` · no unit test of its own*

- `collectEvidence(req, b)`: The evidence OpsX attaches: the recorded change (or the proposed action as described by the page), what is wrong for that customer now, and the last changes on the same resources. Secrets are removed again on the way out.
- `ChangeHistoryController` (class)

### [ingest.ts](../../server/src/activity/ingest.ts)

Unified Activity Log (ADR-0010). The worker copies every source that already records activity into one normalized, append-only, hash-chained table. Nothing is guessed: a missing actor stays NULL, a confirmed configuration change is never presented as an API call (and the other way round).

*769 lines · tables: `activity_cursor`, `activity_events`, `audit_log`, `aws_account_owners`, `aws_accounts`, `aws_cloudtrail_events`, `aws_customer_tag_rules`, `aws_resource_changes`, `aws_resources`, `change_events`, `change_requests`, `connections`, `customers`, `operations`, `record_changes`, `servers`, `splunk_changes`, `users`, `workflow_runs`, `workflows` · tests: [ingest.test.ts](../../server/src/activity/ingest.test.ts), [operations.test.ts](../../server/src/operations/operations.test.ts)*

- `canonical(v)`: Stable JSON: object keys sorted, so a value read back from JSONB hashes the same as the one written.
- `hashOf(prev, e)`
- `verifyChain(rows, head)`: Walks rows in id order. The first remaining row's prev_hash is the anchor (older rows may have been removed by retention); after that every row must point at the previous one and hash to its stored value.
- `categoryOfAudit(action)`
- `valuesOf(rows)`: Before and after of one request: the row itself when there is one, else one entry per row. Secrets are gone already; texts are shortened.
- `fromAudit(a)`
- `fromRecords(rows)`: Changes of configuration rows that no audit entry covers, one entry per request, table and kind of change: what a background job did, and what was changed in the database without OpsX. The actor is named only if OpsX knows it.
- `fromSplunkChange(c)`
- `fromTrail(e, owner)`
- `fromResourceChange(c, owner)`: A confirmed change says what differs, not who did it: the actor stays unknown here (the matching API call, when CloudTrail recorded one, appears as its own activity and is shown as related).
- `fromRun(r)`
- `fromChangeVerify(v)`
- `ingestActivity()`: One worker cycle: copy what's new from every source (at most 10 batches each, the rest next cycle).
- `applyActivityRetention()`
- `verifyAll()`: Checks the whole chain, oldest first (Activity page and `opsxctl activity-verify`).
- Types: `Source`, `Result`, `Res`, `ActivityIn`, `AuditRow`, `RecordRow`, `SplunkChangeRow`, `Owner`, `TrailRow`, `ChangeRow`, `RunRow`, `VerifyRow`

### [verify-cli.ts](../../server/src/activity/verify-cli.ts)

`opsxctl activity-verify`: checks the Activity Log hash chain from inside the api container. Read-only.

*18 lines · no unit test of its own*



## admin

Users, roles and the audit log.

### [users.controller.ts](../../server/src/admin/users.controller.ts)

User accounts, roles, customer scope and reading the audit log (admin).

*155 lines · tables: `audit_log`, `sessions`, `user_customers`, `users` · no unit test of its own*

- `UsersController` (class)
- `AuditController` (class)


## assurance

The core: baselines, checks, problems, situations, playbooks, telemetry views, reports, change requests.

### [assurance.controller.ts](../../server/src/assurance/assurance.controller.ts)

A latest result older than this means checks are not running, so it no longer counts as current.

*756 lines · tables: `assurance_results`, `baseline_items`, `connections`, `customers`, `discovered_facts`, `issues`, `users` · no unit test of its own*

- `AssuranceController` (class)

### [baseline.ts](../../server/src/assurance/baseline.ts)

Baseline kinds and the rules that turn discovered facts into proposals. Pure — no database.

*458 lines · tests: [baseline.test.ts](../../server/src/assurance/baseline.test.ts), [blindspots.test.ts](../../server/src/assurance/blindspots.test.ts), [logtypes.test.ts](../../server/src/assurance/logtypes.test.ts), [searches.test.ts](../../server/src/assurance/searches.test.ts)*

- `BASELINE_KINDS`
- `splitSource(subject)`: "index/value": index names cannot contain "/", so the first "/" separates them.
- `indexOfItem(kind, subject)`: The index a check is about (null for a forwarder check, which is about a whole Splunk server).
- `delayThresholdMinutes(p95Seconds)`: Indexing delay allowed: 3× the 95th percentile seen in 24 h, between 5 and 60 min.
- `SILENCE_KINDS`
- `isSilenceKind(kind)`
- `SENSITIVITY`
- `isSensitivity(v)`
- `sensitivityForTypes(types)`
- `fitSensitivity(start, maxGapSeconds)`: The level a source's pauses (with margin) would fit. Discovery (reportingProposal) uses it to name the exception a person may approve and to tell an outage from a rhythm; the proposed level itself is never lowered.
- `lateThresholdMinutes(typicalGapSeconds, maxMinutes)`: Late, needs check: twice the source's typical gap (95th percentile), at least 5 min. None when it would not come before the level's limit.
- `loweredWithoutDecision(approved, level)`: Before 2026-11-03 discovery lowered a level to fit the source's pauses, and Approve all approved that. Such a learned level, below what the device's log type asks for and never decided by a person (no manual level, no exception decision), is proposed once…
- `decide(kind, value, current, upgrade)`: What to do with a newly discovered value, given the current approved / proposed / last ignored item.
- `logtypeSubject(index, host, sourcetype)`: "index/host|sourcetype". Host and sourcetype values with "|" are not watched as pairs.
- `splitLogtype(subject)`
- `roleForType(sourcetype)`
- `LEARN_DAYS`
- `FIRST_PROPOSAL_DAYS`: A first, provisional proposal after 2 days: a person still approves it, and once the pair has 7 days a different limit is proposed again (discovery.ts). Fewer than 2 days stays learning.
- `classifyPair(h)`: What a pair's 14 days of history allow OpsX to propose. steady: events in at least 95% of hours → watched like any source (level limit, Late from its own rhythm). regular.
- `searchLateSeconds(intervalMinutes)`: Scheduled searches ------------------------------------------------------------------------ Late: the run started more than 5 min after its scheduled time, or more than half its interval for searches that run more often than every 10 min (agreed 2026-11-04).
- Types: `Area`, `BaselineKind`, `Sensitivity`, `Decision`, `LogRole`, `LogPattern`, `PairHistory`

### [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts)

Approval channels. The request always waits in OpsX; email only brings the approver to it. Email decision links are single-use, bound to one approver and one request version, expire after 72 h and grant nothing alone: the page needs a signed-in OpsX session as that approver, and the decision runs through the same transition as the screen (row lock, status, version), so it can't be decided twice.

*771 lines · tables: `change_decision_links`, `change_events`, `change_evidence`, `change_logs`, `change_messages`, `change_requests`, `change_settings`, `change_targets`, `connections`, `customers`, `user_mail_accounts`, `users` · tests: [change-channels.test.ts](../../server/src/assurance/change-channels.test.ts)*

- `resolveSender(key, userId)`: The sender to use: the one asked for, else the request's saved one, else the organization default. A personal mailbox sends only for its owner.
- `addresses(raw, what)`
- `approverProblem(a, requester)`
- `ChangeChannelsController` (class)

### [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts)

Evidence on a change request. Optional; a request is valid with a justification only. Every item is frozen when attached: collected_at, the period it covers, the condition observed then and a snapshot of what OpsX had. It is never recalculated, so a server healthy today can still carry the proof of last week's outage. Never "no data = healthy": a period without recorded checks is "no evidence".

*649 lines · tables: `assurance_results`, `baseline_items`, `change_events`, `change_evidence`, `change_files`, `change_requests`, `change_targets`, `connections`, `customers`, `issue_notes`, `issues`, `situations`, `users` · no unit test of its own*

- `ChangeEvidenceController` (class)

### [change-files.ts](../../server/src/assurance/change-files.ts)

Attachments for change requests: PDF, images, text, logs and CSV, at most 10 MB. A file is accepted only when its extension and its content agree (magic bytes for binary types, valid UTF-8 without NUL for text), so a renamed executable or HTML page is refused. Files are served only to signed-in users, as downloads.

*76 lines · tests: [change-files.test.ts](../../server/src/assurance/change-files.test.ts)*

- `MAX_FILE`
- `safeName(raw)`
- `detectFile(name, b)`

### [change-lifecycle.ts](../../server/src/assurance/change-lifecycle.ts)

Change Management lifecycle (docs/automation/change-management.md C1). Pure rules shared by the API, the worker and the tests: which action is allowed from which status, who may take it, and where a change is listed. Draft → Submitted → Approved | Rejected | Returned for changes (→ Submitted again) Approved → Scheduled (window) → Implemented (the person records what was done; OpsX executes nothing) Implemented → Verified | Verification failed (→ Implemented again) → Closed Cancelled from Draft, Submitted, Returned, Approved or Scheduled.

*186 lines · tests: [change-lifecycle.test.ts](../../server/src/assurance/change-lifecycle.test.ts)*

- `LABEL`
- `nextStatus(action, from, hasWindow)`
- `whoProblem(action, actor, requestedBy)`: Why this person may not take this action, or null. Separation of duties: nobody decides their own request.
- `NOTE_REQUIRED`: Notes required for decisions a reader must understand later.
- `noteRequired(action, from)`
- `sectionOf(s)`
- `legacyStage(s, windowStart, windowEnd, now)`: The stage word older screens and reports read (kept so nothing that uses GET /changes breaks).
- Types: `Status`, `Action`, `Actor`, `Section`

### [change-mail.ts](../../server/src/assurance/change-mail.ts)

Mail for change approvals. One sender, configured as an `email` connection: - SMTP (any relay; STARTTLS or TLS; user + password sealed), via nodemailer 10.2.1 (pinned); - Microsoft 365 through Microsoft Graph `sendMail` with an app registration (client credentials, permission Mail.Send limited to the sending mailbox by the tenant admin; client secret sealed). Nothing here decides anything: the email only carries links to OpsX's decision page.

*389 lines · tables: `change_settings`, `connections`, `secrets` · tests: [change-mail.test.ts](../../server/src/assurance/change-mail.test.ts)*

- `mailConnection(id)`
- `sendMail(c, m)`
- `mailDoctor(c)`: Connection Doctor for the sender: SMTP sign-in (no email sent), or a Microsoft 365 token.
- `approvalEmail(c, links, expires, notify)`
- Types: `MailConn`, `MailChange`

### [change-verify.ts](../../server/src/assurance/change-verify.ts)

Change verification. After a change is implemented, OpsX checks the conditions the request chose, from evidence it records anyway. Never "no data = healthy": a check without fresh results after the work is pending, and at the deadline it fails as "no evidence". All passed → Verified; one failed → Verification failed.

*386 lines · tables: `assurance_results`, `baseline_items`, `change_events`, `change_evidence`, `change_logs`, `change_requests`, `change_settings`, `discovered_facts`, `issues` · tests: [change-verify.test.ts](../../server/src/assurance/change-verify.test.ts)*

- `LABELS`
- `conditionProblem(c)`
- `decide(states, now, deadline)`: The decision from each condition's state (pure; tested).
- `healthyStretch(results, since, minutes, now)`: A check is healthy "for N minutes" when its results since the later of (work done, last problem) are all healthy, span at least N minutes, and the newest result is fresh (≤ 15 min old). Pure; tested.
- `verifyChanges(now)`: Worker job: evaluate every implemented change that has conditions.
- `applyChangeRetention()`: Retention (C6, worker, daily): logs after keep_log_days; ended changes with everything attached after keep_change_days.
- Types: `Condition`, `CondState`

### [changes.controller.ts](../../server/src/assurance/changes.controller.ts)

Change Management (docs/automation/change-management.md). An engineer describes the change, picks the affected resources from what OpsX knows and sends it; another person decides. Approval never executes anything and never mutes alerts by itself: muting is an explicit choice, limited to chosen checks and the approved window. The person who did the work records it; OpsX verifies only what it can check.

*1350 lines · tables: `assurance_results`, `aws_account_owners`, `aws_accounts`, `aws_resources`, `baseline_items`, `catalog_services`, `change_events`, `change_logs`, `change_requests`, `change_settings`, `change_targets`, `connections`, `customers`, `discovered_facts`, `issues`, `maintenance_windows`, `operations`, `servers`, `users` · no unit test of its own*

- `buildReport(kind, assetId, issueId, windowMinutes)`: The report OpsX writes from evidence it already has — nothing here is typed by the requester.
- `checksFor(targets)`: Checks (approved expectations) that belong to the chosen targets: what alert muting can be limited to.
- `ChangesController` (class)
- `transition(id, action, body, actor, ip, auditUser, channel)`: One transition, in one transaction with the row locked: status, version, who, notes, side effects, event, audit. Every channel (screen, email) ends here, so two decisions can never both win.

### [charts.controller.ts](../../server/src/assurance/charts.controller.ts)

Data for charts and diagrams. Everything comes from stored results or a live read-only Splunk search; a missing value stays null (drawn as a gap), never 0.

*1353 lines · tables: `assurance_results`, `audit_log`, `baseline_items`, `change_requests`, `connections`, `customers`, `delivery_checks`, `discovered_facts`, `discovery_runs`, `issues`, `situations` · no unit test of its own*

- `cached(key, ms, load)`
- `ChartsController` (class)

### [checks.ts](../../server/src/assurance/checks.ts)

Assurance checks: approved expectation + actual evidence → explainable result. Pure — no I/O.

*903 lines · tests: [blindspots.test.ts](../../server/src/assurance/blindspots.test.ts), [checks.test.ts](../../server/src/assurance/checks.test.ts), [customer-usage.test.ts](../../server/src/assurance/customer-usage.test.ts), [logtypes.test.ts](../../server/src/assurance/logtypes.test.ts), [searches.test.ts](../../server/src/assurance/searches.test.ts)*

- `dayStart(now, timeZone)`: Midnight that starts `now`'s day in an IANA time zone, and that day as YYYY-MM-DD.
- `ALLOWANCE`
- `evaluateAllowance(input)`
- `evaluateSilence(input)`
- `evaluateHealth(input)`
- `overall(conditions)`: Overall view: a real Broken is never hidden by Unknown parts.
- `VOLUME`
- `evaluateVolume(input)`: Last full hour against the median of the same hour on up to 7 previous days that had any data. Degraded below `minPercent` of normal, Broken below half of that.
- `evaluateQuality(input)`: Data quality of an index: how late data is indexed (95th percentile), events stamped far in the future or more than a day old, and Splunk's own parsing warnings (timestamps, event breaking) for its log types.
- `evaluateForwarder(input)`: A forwarder that held a connection to the customer's Splunk must keep doing so.
- `evaluateLogType(input)`
- `evaluateScheduledSearch(input)`
- `evaluateScheduler(input)`: The whole search scheduler of one Splunk, last 15 min. Splunk's own scheduler, so nothing to approve.
- Types: `Condition`, `Evidence`, `CheckResult`, `LogTypeExpectation`, `SearchState`, `SearchRunStats`

### [console.controller.ts](../../server/src/assurance/console.controller.ts)

The engineer's first screen: every customer's dedicated Splunk at a glance. Read from recorded results only. A missing or old value stays Unknown. Owner of the Overview page.

*392 lines · tables: `assurance_results`, `baseline_items`, `connections`, `customers`, `discovered_facts`, `issues` · tests: [states.test.ts](../../server/src/assurance/states.test.ts)*

- `resourcesOf(hosts)`: The numbers an environment card shows: the busiest host's CPU and memory, and its fullest partition.
- `infrastructureCondition(hosts, fresh)`: Server resources as Splunk records them. Unknown without a fresh reading, never Healthy.
- `ConsoleController` (class)

### [correlate.ts](../../server/src/assurance/correlate.ts)

Worker job, every cycle after the checks: puts every open issue into a situation, works out each situation's probable root cause and what it harms, closes situations whose issues all recovered, and notifies once per situation (again only when it gets worse, and when it is resolved). The rules live in situations.ts.

*410 lines · tables: `assurance_results`, `baseline_items`, `change_requests`, `connections`, `discovered_facts`, `issues`, `situations` · no unit test of its own*

- `SITUATION_LOCK`: Held for the whole grouping step, by this job and by a person's split or merge, so they never interleave.
- `CLOSED_BY`: How a situation with no open issue ended. Verified when every issue still watched at the end recovered with RECOVERY_CHECKS healthy results.
- `loadNodes(c)`: Open issues, plus those already notified one by one (before situations existed): a situation made only of these is not announced again when OpsX is upgraded.
- `correlate(now)`

### [cron.ts](../../server/src/assurance/cron.ts)

How often a cron schedule fires: the longest gap between two runs over one week. Pure — no I/O, tested. Standard 5 fields (minute hour day-of-month month day-of-week) with *, */n, a-b, a-b/n and lists. Splunk accepts the same form for saved searches. Anything else returns null (OpsX then does not guess an interval).

*55 lines · tests: [searches.test.ts](../../server/src/assurance/searches.test.ts)*

- `cronIntervalMinutes(cron)`

### [customer-ingestion.controller.ts](../../server/src/assurance/customer-ingestion.controller.ts)

Ingestion & licensing per customer (ADR-0025). Three limits that stay apart: the customer allowance (the contract's daily total over everything the customer owns), each Splunk's licence (what Splunk enforces), and optional index allowances (inside the customer allowance, never added to it). The allowance itself is saved with POST /customers/:id/baseline (kind customer_allowance, subject "customer"); this controller reads, and assigns indexes of a shared Splunk.

*269 lines · tables: `assurance_results`, `baseline_items`, `connections`, `customer_indexes`, `customers`, `discovered_facts`, `users` · tests: [customer-ingestion.test.ts](../../server/src/assurance/customer-ingestion.test.ts)*

- `splitUsage(rows, top)`: Licence-log rows → contributors by host, sourcetype and index: today, the same hours yesterday, and the average day of the 7 days before today. Rows Splunk squashed (no host or sourcetype) go to `unattributed`, never to a guessed name.
- `CustomerIngestionController` (class)
- Types: `Contributor`

### [customer-resources.ts](../../server/src/assurance/customer-resources.ts)

What a customer owns in Splunk (ADR-0025): its own Splunk connections, whole, plus the indexes assigned to it on a shared Splunk. An assignment on a Splunk that later became dedicated to someone is ignored, never counted twice.

*26 lines · tables: `connections`, `customer_indexes` · no unit test of its own*

- `customerResources(customerId)`
- `OWNS_INDEX(index, customer)`: SQL condition: connection k (with index $index) belongs to customer $customer — its own Splunk, or an index assigned to it on a shared one. Used wherever a check looks up "the customer's connection for this index".

### [customer-usage.ts](../../server/src/assurance/customer-usage.ts)

Customer allowance (ADR-0025): which Splunk data counts for a customer, and how its parts add up. Pure — no database. A dedicated Splunk (connection owned by the customer) counts whole; on a shared Splunk only the indexes a person assigned to this customer count. Nothing is guessed, and no data is counted twice.

*76 lines · tests: [customer-usage.test.ts](../../server/src/assurance/customer-usage.test.ts)*

- `resourcesOf(dedicated, assigned)`
- `sumParts(parts)`: Today's total for the customer. One part that can't be read makes the total unknown (a partial sum would look lower than it is); the oldest "newest log entry" decides freshness, so one Splunk whose log stopped can't hide behind another.
- `dailyTotals(hours, timeZone, now, days)`: Customer-local days from hourly rows: the last `days` days up to today. A day without any licence-log entry is a gap (null), never 0.
- Types: `Resource`, `ResourceRow`, `Part`

### [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts)

Telemetry · Delivery check. Primary question: "Did we receive X between T1 and T2, and what proves it?" Read-only searches on the customer's own Splunk; every answer is stored as proof with its fingerprint and audited.

*381 lines · tables: `assurance_results`, `baseline_items`, `connections`, `customers`, `delivery_checks`, `discovered_facts`, `issues`, `users` · no unit test of its own*

- `DeliveryController` (class)

### [delivery.ts](../../server/src/assurance/delivery.ts)

Log delivery verification: "did we receive X between T1 and T2?" Pure — no I/O, tested. Splunk answers events per time bucket; OpsX finds the gaps against the source's own rhythm, says honestly what is older than the index keeps, and fingerprints the answer (SHA-256) so the exported proof cannot change unseen.

*197 lines · tests: [delivery.test.ts](../../server/src/assurance/delivery.test.ts)*

- `MAX_WINDOW_DAYS`
- `bucketMinutes(fromMs, toMs)`: Finer buckets for short windows; the gap resolution is one bucket.
- `findGaps(input)`: A gap is a run of empty buckets at least as long as the source's Late threshold (2 × its usual gap, at least 5 min) and at least two buckets. Buckets before `dataFrom` (older than the index keeps) are not gaps: unknown.
- `latePeriods(input)`: Periods whose events Splunk indexed later than the source's Late threshold: the data exists, but detections were blind until it arrived. Delay of a bucket = its latest indexing time − the end of the bucket (so it never counts the bucket's own length).
- `keptFrom(input)`: What the index still keeps: the later of "now − retention" and its oldest event. Before that, the answer is "not available", never "no events".
- `canonical(v)`: Stable JSON (sorted keys) so the same answer always gives the same fingerprint.
- `fingerprint(v)`
- `verdict(input)`: The answer in plain sentences, as a customer would read it: what happened in the window, what Splunk received in it, what arrived late, and what is missing even now.
- Types: `Gap`, `LatePeriod`

### [discovery.ts](../../server/src/assurance/discovery.ts)

Discovery: read what a Splunk connection reports, keep it as facts, and turn facts into proposals. Proposals are candidates only — nothing becomes expected until a person approves it.

*1155 lines · tables: `baseline_items`, `connections`, `customers`, `discovered_facts`, `discovery_runs`, `secrets` · tests: [baseline.test.ts](../../server/src/assurance/baseline.test.ts), [logtypes.test.ts](../../server/src/assurance/logtypes.test.ts), [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `loadSplunkTarget(connectionId)`
- `saveFact(connectionId, kind, subject, value, source, sourceTime)`
- `runDiscovery(connectionId)`
- `settledLimit(c, approved)`: An approved provisional log-type limit whose final (7-day) limit differs is proposed again; a person decides.
- `reportingProposal(input)`: The reporting level a silence check is proposed with, and the words that explain it. The device's level is never lowered automatically: poor reporting must not weaken the customer's protection.
- `proposeAll()`
- `itemConnectionId(customerId, kind, subject)`: The customer's Splunk connection that serves a check: the one that reports its index, or for a forwarder check the one the forwarder connects to (any of the customer's Splunk connections as a fallback).
- Types: `ConnectionTarget`

### [host-profile.ts](../../server/src/assurance/host-profile.ts)

Host profile: what a discovered host is (operating system, version, address, type, role) and where its data goes. Pure. Every answer says where it comes from: - "reported": the host said so itself (its forwarder's connection, or its Windows host-monitoring event); - "inferred": read from the names of the log types it sends, or from its host name. A guess with its reason. Nothing known → the field is null and the page says Unknown. A log type name never upgrades to "reported".

*119 lines · tests: [host-profile.test.ts](../../server/src/assurance/host-profile.test.ts)*

- `profileHost(input)`
- Types: `Basis`, `ProfileFact`, `HostReportLite`, `HostProfile`

### [investigate.ts](../../server/src/assurance/investigate.ts)

"Why?" for ingestion: which sources make up today's usage and what changed since yesterday. Pure — no I/O.

*94 lines · tests: [investigate.test.ts](../../server/src/assurance/investigate.test.ts), [investigate.test.ts](../../server/src/aws/investigate.test.ts)*

- `explainUsage(rows, hours)`
- Types: `Contributor`, `UsageWhy`

### [known.ts](../../server/src/assurance/known.ts)

R3 Known Problem Matching: past situations, verified recovered with a confirmed cause, that look like the current one. Explicit rules only, same customer only (a shared Splunk: same Splunk). A match is a hint — "seen before, not proof it is the same cause". Pure — no I/O; correlate.ts loads the past cases once per cycle. Tested.

*182 lines · tests: [known.test.ts](../../server/src/assurance/known.test.ts)*

- `CAUSE_LIST`: Confirmed causes, by whose side they are. SOC engineering owns what reaches us and our side; the customer owns its devices, their configuration, its network and its planned work.
- `sideOf(cause)`
- `SIDE_LABEL`
- `KNOWN_DAYS`
- `subjectText(m)`: "opsx_lab/fw01|pan:traffic" → "fw01 · pan:traffic"; "search/Brute force" → "Brute force".
- `matchKnown(current, past, now, limit)`
- `knownLine(k)`: One line for notifications and summaries: "Seen before (2×): customer side — Customer configuration change … (12 Oct)".
- Types: `CauseSide`, `CaseMember`, `PastCase`, `Current`, `KnownMatch`

### [kpis.controller.ts](../../server/src/assurance/kpis.controller.ts)

Reports · KPIs. Primary question: "How fast do we detect, take and fix problems, and how much did customers lose visibility?" Owner API: GET /api/kpis?customerId=&month=YYYY-MM. From OpsX's own records only; a finished month is frozen as a snapshot (worker job "kpi-snapshots").

*298 lines · tables: `baseline_items`, `customers`, `discovered_facts`, `issues`, `kpi_snapshots`, `situations` · no unit test of its own*

- `kpisFor(customerId, from, to, now)`
- `recheckBlindPeriods(limit)`: Worker job, every 5 min: for reporting alarms that recovered at least 10 min ago, search Splunk again for the blind period, minute by minute: still without data (gaps longer than the source's rhythm) = lost; indexed later than its Late threshold = late.
- `snapshotLastMonth(now)`: Worker job, once a day: freeze last month's KPIs (all customers and each customer) if not done yet.
- `KpisController` (class)

### [kpis.ts](../../server/src/assurance/kpis.ts)

Assurance KPIs for one period (a month), from OpsX's own records only. Pure — no I/O, tested. MTTD: a reporting alarm's problem start (the source's last event) → the alarm opened. MTTA: a situation opened → a person acknowledged it. MTTR: a situation opened → verified recovery. Blind time: minutes a monitored source had no data (problem start → recovery, clipped to the period), counted once per source: a host is the unit; an index or log-type alarm counts only where no host check covers that index, and overlapping alarms of one source are merged. Split into missing (no data even now), delayed (it arrived later) and not checked yet (OpsX re-checks Splunk after recovery). Visibility.

*347 lines · tests: [kpis.test.ts](../../server/src/assurance/kpis.test.ts), [logtypes.test.ts](../../server/src/assurance/logtypes.test.ts)*

- `MTTA_TARGET_MIN`
- `stats(values)`
- `unitOf(kind, subject, hostIndexes)`: The monitored source an alarm or check belongs to, or null when a host check already covers its index.
- `computeKpis(input)`
- `monthRange(month)`: "2026-11" → the month's first instant and the next month's, in UTC.
- Types: `KpiAlarm`, `KpiSituation`, `KpiWatched`, `Kpis`

### [lab.ts](../../server/src/assurance/lab.ts)

Lab scenarios: a person causes a known failure on the lab by hand; OpsX proves whether it caught it. Proof = a matching issue OPENED after the run started (a state change), within the time the checks allow.

*668 lines · tests: [lab.test.ts](../../server/src/assurance/lab.test.ts), [labfixes.test.ts](../../server/src/assurance/labfixes.test.ts), [logtypes.test.ts](../../server/src/assurance/logtypes.test.ts), [searches.test.ts](../../server/src/assurance/searches.test.ts)*

- `SCENARIOS`
- `noiseFree(hit, telemetry)`: One source stopped: every telemetry alarm in the run is that host's own (same host, or a log type of its index in the same situation), never another host, another index or a whole index.
- `reactions(id, j, during)`: "OpsX should react like this" — each line checked against what actually happened during the run.
- `judgeRun(s, run, issues, now)`
- Types: `Scenario`, `RunIssue`, `Reaction`, `Judgement`

### [logs.controller.ts](../../server/src/assurance/logs.controller.ts)

Splunk logs (splunkd.log) per Splunk server: what went wrong inside Splunk, noise removed. Read through Splunk's own _internal index with the connection's read-only token — no shell access.

*171 lines · no unit test of its own*

- `LogsController` (class)

### [pipeline.ts](../../server/src/assurance/pipeline.ts)

Data pipeline analysis: walk the path data takes into Splunk (sender → forwarder → received → queues → indexed with the right time) and name the first point where it breaks. Read-only. Conclusions are pure.

*347 lines · tables: `discovered_facts` · tests: [blindspots.test.ts](../../server/src/assurance/blindspots.test.ts)*

- `concludePipeline(f)`: The first broken point on the path, or null when the pipeline shows no cause.
- `pipelineSteps(conn, index, filter, source)`: The pipeline hops for one source (or a whole index) — the steps and the findings behind the conclusion.
- `constantOffset(x)`: Late by the same amount every time (median close to the 95th percentile, at least 30 min): a clock or time-zone offset, not a slow or batched delivery.
- `dataPipeline(kind, subject, conn)`
- Types: `PipelineFindings`

### [playbooks.ts](../../server/src/assurance/playbooks.ts)

Playbooks: read-only investigations OpsX runs by itself when an issue opens (and again on request). Each one narrows down where the problem is and ends with a plain conclusion. Nothing is changed anywhere.

*1295 lines · tables: `baseline_items`, `connections`, `customers`, `discovered_facts`, `issues`, `secrets` · tests: [blindspots.test.ts](../../server/src/assurance/blindspots.test.ts), [lab.test.ts](../../server/src/assurance/lab.test.ts), [searches.test.ts](../../server/src/assurance/searches.test.ts)*

- `PLAYBOOKS`: Each step: what an engineer would do (guide) and the read-only tool OpsX uses for it, in the order the investigation returns its results.
- `STEP_LIBRARY`: Building blocks playbooks may use. Read-only; anything that changes a system is locked until it has an approved change and a security design.
- `DATA_PATH`: Parts of Splunk that can explain data not arriving; used first for a silent source.
- `choosePlaybook(i)`
- `concludeSilent(input)`
- `concludeHealth(input)`
- `nextChecks(id, conclusion)`: What the engineer should check next — the parts OpsX cannot see from Splunk. Pure.
- `runPlaybook(issueId, persist)`
- Types: `PlaybookId`, `Investigation`, `LogEvidence`

### [problems.ts](../../server/src/assurance/problems.ts)

One definition of "open problem" for every client. The web app applies the same rules to the rows it lists (web/src/app/problems.ts); this is the count for the API, opsxctl and integrations, so nobody counts alarms instead. - A problem is one open situation, or one open alarm that no listed situation holds. - Open = not verified recovered (active or recovering). Acknowledged is not recovered. - Shared problems (no single customer) are counted apart, never as one customer's. - AWS alarms are counted once, as AWS conditions (AWS command center), so they are left out here.

*76 lines · tables: `issues`, `situations` · tests: [problems.test.ts](../../server/src/assurance/problems.test.ts)*

- `PROBLEM_DEFINITION`
- `summarize(rows)`
- `problemSummary()`
- Types: `ProblemRow`, `ProblemSummary`

### [report-clean.ts](../../server/src/assurance/report-clean.ts)

What may be in a report document, and what a customer copy must not hold. Pure functions, so the rules are tested without a database. The page builds the document from what the engineer sees; this runs on the server for every document before it is shown as final, stored or sent, so isolation never depends on the page. - every copy: secrets are hidden. - customer copy: parts marked internal, searches and commands are left out; a row, line or block that names another customer is left out whole; OpsX's own servers, AWS identifiers, addresses, file paths and staff names are replaced by what they are.

*169 lines · tests: [report-clean.test.ts](../../server/src/assurance/report-clean.test.ts)*

- `MAX_BYTES`
- `checkDocument(v)`: Refuse anything that isn't a report document. An image may only be an embedded PNG or SVG, never an address.
- `cleanDocument(input, ctx)`
- Types: `Audience`, `CleanContext`

### [report-documents.controller.ts](../../server/src/assurance/report-documents.controller.ts)

Reports generated from any page. The page sends what the engineer sees as a document of text, tables and chart data; the server decides what may be in it (report-clean.ts), numbers, signs and keeps it. - POST documents/preview: the cleaned document, nothing stored (so a customer copy can be read before it is made); - POST documents: the same, stored, signed and written to the activity log; - GET documents[/:id]: the Reports workspace's list, and one document with its verification. A report without a customer can hold several customers' data: a limited account may not make or open one.

*146 lines · tables: `backup_storage`, `connections`, `customers`, `report_documents`, `servers`, `users` · no unit test of its own*

- `reportRef(r)`
- `readableReport(req, id)`: A stored report this user may open: their own, or any of their customers' for a SOC lead or admin.
- `ReportDocumentsController` (class)
- Types: `StoredReport`

### [reports.controller.ts](../../server/src/assurance/reports.controller.ts)

Reports: proof for customers, managers and auditors, generated only from stored evidence. A period without check results is "not verified" — never counted as delivered.

*486 lines · tables: `assurance_results`, `audit_log`, `aws_accounts`, `aws_billing`, `aws_cost_points`, `aws_coverage`, `aws_resource_changes`, `aws_resources`, `baseline_items`, `change_requests`, `connections`, `customers`, `issues`, `maintenance_windows`, `users` · no unit test of its own*

- `ReportsController` (class)

### [runner.ts](../../server/src/assurance/runner.ts)

Consecutive Healthy checks (5 min apart) before a recovery counts as verified.

*988 lines · tables: `assurance_results`, `baseline_items`, `connections`, `customers`, `discovered_facts`, `issues` · tests: [searches.test.ts](../../server/src/assurance/searches.test.ts), [studio.test.ts](../../server/src/search-studio/studio.test.ts)*

- `RECOVERY_CHECKS`
- `STABLE_RECOVERY_CHECKS`: A platform condition such as Splunk health can flip on and off for hours, whatever the customer's size. It stays one open problem until it has been stable for an hour (12 checks, every 5 min) instead of reopening each time.
- `RECOVERY_NEEDED_SQL`
- `recoveryChecksFor(key)`
- `skipReason(id, now)`
- `lateCount(r, interval)`: Late count at the largest measured threshold not above the search's own Late point.
- `trackIssue(key, ref, result, now, opts)`: Opens an issue on the first non-healthy result, keeps it current, and closes it when healthy again. A new issue (or one that gets worse) is investigated by its playbook.
- `runChecks(now, scope)`
- `runHealthChecks(now)`: Splunk's own health report for every tested Splunk connection, customer-owned or shared. Nothing is learned here: Splunk's own thresholds are the expectation, so no approval is needed.
- `titleLabel(kind, condition)`

### [search.controller.ts](../../server/src/assurance/search.controller.ts)

Global search (Ctrl+K): jump straight to a customer, Splunk server, open issue, change or watched source. Read-only; each group is capped so one broad word cannot return the whole database.

*189 lines · tables: `baseline_items`, `change_requests`, `connections`, `customers`, `discovered_facts`, `issues`, `topology_nodes` · no unit test of its own*

- `SearchController` (class)
- Types: `Hit`

### [service.controller.ts](../../server/src/assurance/service.controller.ts)

Monitoring coverage and onboarding → components (Packages), and what OpsX can verify right now per customer (Coverage). Condition and evidence are always two separate answers.

*569 lines · tables: `assurance_results`, `baseline_items`, `connections`, `customers`, `discovered_facts`, `discovery_runs` · no unit test of its own*

- `ServiceController` (class)

### [situations.controller.ts](../../server/src/assurance/situations.controller.ts)

Situations: open issues that share one probable root cause (grouped by the worker, correlate.ts), handled as one. Workflow: acknowledge, assign, notes, split / merge (a person's correction), and a confirmed cause after recovery. Acknowledged ≠ recovered. Maintenance windows mute notifications for a customer or server; evidence and issues are still recorded.

*675 lines · tables: `baseline_items`, `connections`, `customers`, `issue_notes`, `issues`, `maintenance_windows`, `operations`, `servers`, `situation_evidence`, `situations`, `spl_runs`, `splunk_config_access`, `splunk_controls`, `users` · no unit test of its own*

- `CAUSES`: Confirmed causes, by whose side they are. Values recorded before R3 stay as they were.
- `SituationsController` (class)

### [situations.ts](../../server/src/assurance/situations.ts)

Situations: which open issues share one probable root cause, which one is the cause, and what it harms. Pure — no I/O. Explicit rules only: two issues belong together when they started within 30 minutes of each other AND sit on the same path (the same Splunk, forwarder, host or index). The highest broken link on the path is the probable root cause; everything below it is an effect. Correlate.ts stores and notifies the result.

*909 lines · tests: [labfixes.test.ts](../../server/src/assurance/labfixes.test.ts), [logtypes.test.ts](../../server/src/assurance/logtypes.test.ts), [searches.test.ts](../../server/src/assurance/searches.test.ts), [situations.test.ts](../../server/src/assurance/situations.test.ts)*

- `WINDOW_MINUTES`
- `LEVELS`: Top of the path first: a problem higher up explains the problems below it.
- `LEVEL_LABEL`
- `nodeOf(m)`
- `serverOnDataPath(n)`
- `linkBetween(a, b)`: How two issues are linked, or null when nothing OpsX holds links them. The label says how OpsX knows.
- `rootOf(nodes)`: The highest link on the path; on the same level the broader one (a whole index before one of its hosts), then the one that started first.
- `placeIssues(nodes)`
- `worstOf(cs)`
- `explainCause(input)`: The probable cause in words, what supports it, and what OpsX cannot see from Splunk.
- `analyse(input)`
- `isLateOnly(members)`: Notify once when a situation opens, again only when it gets worse (Broken, or a cause higher up), and when it is resolved (correlate.ts, at closing). Every member is a reporting (silence) check that is only Late, not yet Not reporting.
- `eventFor(s)`
- `someOf(items, n)`: "a, b, c and 19 more": a list kept to one readable line. Up to `n` items are named; three or fewer are all named.
- Types: `Level`, `Member`, `Node`, `Placement`, `PathItem`, `Analysis`, `SituationEvent`

### [splunkd-patterns.ts](../../server/src/assurance/splunkd-patterns.ts)

Turns splunkd.log patterns into "worth a look" vs background, and says in plain words what each Splunk component does and what can break when it logs errors. General meaning only — not a diagnosis.

*261 lines · tests: [splunkd-patterns.test.ts](../../server/src/assurance/splunkd-patterns.test.ts)*

- `KNOWN_NOISE`: Messages Splunk logs routinely that are not a problem by themselves. Kept short and conservative; each one stays visible under "Known noise".
- `noiseReason(p)`
- `classify(p, rangeHours, now)`: new: first seen in the last 24 h of a longer range · rising: last 24 h ≥ 3× the daily average before · steady: seen on most days of the range · noise: known list.
- `worthALook(level, c)`: Errors are always worth a look (unless known noise); a warning only when it is new or rising.
- `rankPatterns(list)`
- `explain(component)`
- Types: `PatternClass`

### [states.ts](../../server/src/assurance/states.ts)

Monitoring states: the one place that says what state a monitored thing is in. Pure, tested. Discovery alone never makes something expected: a person decides. Unknown is never counted as healthy.

*37 lines · tests: [states.test.ts](../../server/src/assurance/states.test.ts)*

- `STALE_MINUTES`
- `STATE_ORDER`
- `monitoringState(item, now)`
- Types: `MonitoringState`

### [topology-model.ts](../../server/src/assurance/topology-model.ts)

The one topology model: typed nodes and links, and how a failure could spread. Pure, tested. Used by the Topology workspace, customer views and investigations, so there is only one set of diagrams.

*187 lines · tests: [topology-model.test.ts](../../server/src/assurance/topology-model.test.ts)*

- `RECORDED_KINDS`
- `RELATIONS`: How a relationship carries a failure. flow: data moves from → to. A failed stage puts the data passing through it at risk, upstream and downstream. depends: from needs to. If to fails, from may fail; never the other way round. none.
- `RECORDED_RELATIONS`: Links a person may add. The rest come only from discovery.
- `hasProblem(n)`
- `impactOf(graph, start)`: What a failure of `start` could reach, through the links that really carry impact. A reached node is: confirmed: its own evidence shows a problem. possible: no current evidence either way. clear: its own fresh check is healthy.
- `nodeForIssue(graph, issue)`: Where an issue sits on the graph: the resource whose check raised it, otherwise its Splunk.
- Types: `NodeKind`, `Relation`, `Evidence`, `NodeState`, `NodeCheck`, `TopologyNode`, `TopologyLink`, `Graph`, `ImpactClass`, `ImpactEntry`

### [topology.controller.ts](../../server/src/assurance/topology.controller.ts)

Topology & Dependencies. One graph for the workspace, customer views and investigations. Reading is open to every signed-in user. Changing what people recorded needs an engineer role and is audited. Nothing discovered can be edited.

*319 lines · tables: `customers`, `issues`, `topology_layouts`, `topology_links`, `topology_nodes` · no unit test of its own*

- `TopologyController` (class)

### [topology.ts](../../server/src/assurance/topology.ts)

Builds the one topology graph from what OpsX already holds: connections, discovery facts, approved checks, open issues and what people recorded. Nothing here reads Splunk. A resource that went silent stays on the graph through its approved check, because that is exactly when an engineer needs to see it.

*433 lines · tables: `assurance_results`, `baseline_items`, `connections`, `customers`, `discovered_facts`, `issues`, `topology_links`, `topology_nodes` · tests: [exposure.test.ts](../../server/src/aws/exposure.test.ts), [investigate.test.ts](../../server/src/aws/investigate.test.ts), [resource360.test.ts](../../server/src/aws/resource360.test.ts), [security-changes.test.ts](../../server/src/aws/security-changes.test.ts), [topology.test.ts](../../server/src/aws/topology.test.ts)*

- `buildGraph(opts)`

### [views.controller.ts](../../server/src/assurance/views.controller.ts)

Read-only views for the area pages. Each page answers one question from data OpsX already stores.

*244 lines · tables: `assurance_results`, `baseline_items`, `connections`, `customers`, `discovered_facts`, `issues`, `maintenance_windows` · no unit test of its own*

- `ViewsController` (class)

### [volume-hours.ts](../../server/src/assurance/volume-hours.ts)

Events per hour, kept. Every read of an index's volume returns the last eight days hour by hour; this stores all of it, so the hours when OpsX or its connection was off are filled in by the next read. What stays empty was never measured, and the reason is said; an hour Splunk answered for with no events is a real zero.

*94 lines · tables: `assurance_results`, `volume_hours`, `worker_cycles` · tests: [volume-hours.test.ts](../../server/src/assurance/volume-hours.test.ts)*

- `KEEP_DAYS`
- `measuredHours(rows, now)`: Pure: the whole span Splunk answered for. Hours it returned no row for are zero, but nothing is claimed before its first row.
- `storeHours(connectionId, index, rows, now)`
- `volumeSeries(f, span, now)`: Pure: one point per whole hour of the window, with its normal (the median of the same hour on the earlier days).
- `gapsOf(points)`: The gaps of a series in words: how many hours, and why.
- `volumeFacts(items, span)`: The stored facts of several checks at once. `items`: check id → its Splunk connection and index.
- Types: `VolumePoint`, `VolumeFacts`

### [work.controller.ts](../../server/src/assurance/work.controller.ts)

Playbooks, Change Approval and Lab & Scenarios. All read-only towards customer systems: playbooks only read, change requests are a decision record, lab runs are started by hand on the lab.

*238 lines · tables: `baseline_items`, `connections`, `customers`, `issues`, `lab_runs`, `situations`, `users` · no unit test of its own*

- `WorkController` (class)

### [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts)

Read models for the monitoring workspaces. All come from recorded results and facts, so opening a page adds no load on Splunk, and a missing value stays missing.

*612 lines · tables: `assurance_results`, `baseline_items`, `change_requests`, `connections`, `customers`, `discovered_facts`, `issues`, `topology_nodes`, `worker_cycles` · no unit test of its own*

- `WorkspacesController` (class)

### [workspaces.ts](../../server/src/assurance/workspaces.ts)

Rules behind the monitoring workspaces. Pure, tested. Every estimate says when it has too little data to speak.

*134 lines · tests: [workspaces.test.ts](../../server/src/assurance/workspaces.test.ts)*

- `ingestionSignal(finishedDays, projected)`: Compares a day's expected total with the median of finished days. The median keeps one huge day from moving "normal".
- `dayProjection(usedMib, hoursElapsed)`: Where a day ends at its current pace. Needs 4 hours of the day. Confidence stays low until most of the day is measured.
- `bucketMinutes(hours)`
- `matrixCell(c)`: One host and log type. Unknown never reads as reporting. An event-driven log type is judged by its own check, so a quiet one stays Reporting and is marked as allowed to be quiet. Without any expectation.
- `workerGaps(starts, from, to, minMinutes)`: Periods OpsX itself wasn't checking, from when its worker ran. Nothing was evaluated then, so nothing can be claimed.
- `RECOVERY_WINDOW_MINUTES`
- `interruptions(results, now)`: Runs of results that weren't healthy, in time order. A run still going has no end. Unknown runs stay apart from failures: they mean OpsX couldn't tell, not that the source stopped.
- Types: `Signal`, `CellState`


## auth

Sign-in, sessions, the global guard, roles and customer scope.

### [auth.controller.ts](../../server/src/auth/auth.controller.ts)

Used when the username is unknown so the response time does not reveal which accounts exist.

*253 lines · tables: `sessions`, `users` · no unit test of its own*

- `AuthController` (class)

### [credentials.ts](../../server/src/auth/credentials.ts)

Passwords are the only sign-in factor, so every check of one goes through here and counts towards the same lock: sign-in, changing the password, and confirming a critical approval.

*76 lines · tables: `users` · tests: [credentials.test.ts](../../server/src/auth/credentials.test.ts)*

- `MAX_FAILED`
- `LOCK_MINUTES`
- `LOCKED_TEXT`
- `checkPassword(user, password)`
- `setupAllowed(r)`: May this request create the first admin? (The caller also requires that no user exists yet.) Nothing to type when OpsX is reachable only from its own machine or an SSH/SSM tunnel.
- Types: `PasswordCheck`

### [customer-scope.ts](../../server/src/auth/customer-scope.ts)

Customer scope. A user is limited either to nothing (all customers) or to a list. The rule fails closed: a limited user is refused on every route that hasn't declared how it keeps customers apart, so a forgotten route can't leak another customer's data.

*30 lines · tests: [customer-scope.test.ts](../../server/src/auth/customer-scope.test.ts)*

- `CUSTOMER_SCOPE`
- `CustomerScope(rule)`
- `NOT_DECLARED`
- `NOT_YOURS`
- `scopeProblem(rule, allowed, params)`: Why a limited user may not call the route (null = allowed). `allowed` null = not limited.
- `allowedCustomers(auth)`: For `filtered` handlers: the SQL parameter of `($n::uuid[] IS NULL OR customer_id = ANY($n))`.
- Types: `ScopeRule`

### [guard.ts](../../server/src/auth/guard.ts)

The global guard: every route is denied unless the session, the role and the customer scope allow it.

*123 lines · tables: `user_customers` · no unit test of its own*

- `Public()`: Route needs no session (health, setup, login).
- `AnyStage()`: Route is allowed while the user still has a temporary password.
- `Roles(roles)`: Only these roles may call the route.
- `AuthGuard` (class): Global guard: everything is denied unless a route opts out with @Public().
- Types: `AuthContext`, `AuthedRequest`

### [session.ts](../../server/src/auth/session.ts)

Sessions: random tokens, stored only as a hash, with an end time.

*100 lines · tables: `sessions`, `users` · tests: [security.test.ts](../../server/src/security/security.test.ts)*

- `SESSION_COOKIE`
- `nextStage(user)`: A temporary password (set by an admin) only lets the user choose their own; nothing else works until then.
- `hashToken(token)`
- `createSession(userId, ip, userAgent)`
- `loadSession(token)`
- `parseCookies(header)`
- `publicUser(u)`
- Types: `Role`, `Stage`, `UserRow`, `SessionRow`


## aws

AWS discovery, security, cost, topology and investigations (read-only).

### [aws-checks.ts](../../server/src/aws/aws-checks.ts)

AWS conditions that become OpsX issues (Stage D, docs/integrations/aws.md). Same issue engine and verified-recovery rule as every other check (runner.trackIssue). Only conditions AWS itself reports: - an EC2 status check AWS reports as impaired (instance or system); - a CloudWatch alarm in ALARM (the owner's own threshold, read as AWS evaluated it); - an active HIGH or CRITICAL security finding (Security Hub, GuardDuty, Inspector, Access Analyzer); - a budget whose actual spend reached its limit; - OpsX can't read the account (collector failing or denied): "AWS evidence unavailable", never "resource down". Nothing is inferred: no reading, no issue.

*415 lines · tables: `aws_account_owners`, `aws_accounts`, `aws_billing_data`, `aws_coverage`, `aws_customer_tag_rules`, `aws_resources`, `connections`, `issues`, `servers` · tests: [aws-checks.test.ts](../../server/src/aws/aws-checks.test.ts), [tag-rules.test.ts](../../server/src/aws/tag-rules.test.ts)*

- `awsIssues(input)`
- `loadAwsCheckInput(now)`: Reads what the rules need from OpsX's own AWS records (no AWS call here; the collector keeps them current).
- `runAwsChecks(now)`: Worker job "aws-checks" (every 5 min): evaluate, keep issues current, and let issues whose AWS condition is no longer reported (alarm deleted, finding resolved, instance terminated) recover through the same verified-recovery rule.
- Types: `AwsIssue`, `AwsCheckInput`

### [aws.controller.ts](../../server/src/aws/aws.controller.ts)

Collectors whose reads make up the architecture diagram: its freshness is the oldest of their last reads.

*1037 lines · tables: `aws_account_customers`, `aws_accounts`, `aws_cloudtrail_events`, `aws_collector_state`, `aws_coverage`, `aws_metrics`, `aws_refresh_requests`, `aws_resource_changes`, `aws_resource_links`, `aws_resources`, `aws_topology_layouts`, `connections`, `customers`, `secrets` · no unit test of its own*

- `AwsController` (class)

### [billing.controller.ts](../../server/src/aws/billing.controller.ts)

Cost & Budgets (B1). A separate billing connection, read-only. The only writes are OpsX's own records. Role ARN and external ID are sealed and never returned. Refreshes run in the aws-collector, within the daily request budget.

*539 lines · tables: `aws_account_customers`, `aws_accounts`, `aws_billing`, `aws_billing_data`, `aws_cost_points`, `aws_customer_tag_rules`, `aws_resource_changes`, `aws_resources`, `connections`, `customers`, `secrets` · no unit test of its own*

- `AwsBillingController` (class)

### [billing.ts](../../server/src/aws/billing.ts)

B1 cost and budgets. Read-only billing APIs through a separate billing connection. Every amount shown is AWS's own number; OpsX only adds comparisons of those numbers and labels them. Cost Explorer charges per request (each page counts), so every Cost Explorer call first takes one unit of the connection's daily request budget.

*860 lines · tables: `aws_billing`, `aws_billing_data`, `aws_billing_usage`, `aws_cost_points`, `aws_customer_tag_rules`, `connections`, `secrets` · tests: [billing-refresh.test.ts](../../server/src/aws/billing-refresh.test.ts), [billing.test.ts](../../server/src/aws/billing.test.ts), [cost-analysis.test.ts](../../server/src/aws/cost-analysis.test.ts), [policy.test.ts](../../server/src/aws/policy.test.ts)*

- `BILLING_REGION`
- `BILLING_ACTIONS`
- `CREDITS_ACTIONS`: Optional and not in the generated policy: an AWS administrator adds this permission to the billing role by hand. The action name follows AWS's naming; confirm it in the Service Authorization Reference before adding it. Read only.
- `DAILY_PART_HOURS`: Closed months don't change, so the 13-month history (and the slow-moving parts) are read at most once in this many hours. Cost Explorer keeps 13 months of history (14 with multi-year data turned on).
- `HISTORY_MONTHS`
- `billings(id)`
- `billingAuth(b)`
- `ymd(d)`: Dates (UTC, as Cost Explorer uses)
- `monthStart(d, back)`
- `addDays(d, n)`
- `CapReached` (class): Request budget
- `takeRequest(billingId, cap)`: Takes one Cost Explorer request from today's budget, atomically; throws CapReached when none is left.
- `usedToday(billingId)`
- `COST_METRICS`: Cost types read in one request (the price is per request, not per metric).
- `pointsOf(results, metric)`
- `failure(e)`
- `billingClients(auth)`
- `refreshBilling(b, injected)`: One full refresh, part by part. A part that fails (or hits the request budget) is recorded and the rest go on.
- `summarize(days, now)`
- `billingDoctor(b, injected)`: Doctor ------------------------------------------------------------------------------------------------------------- Credentials → identity → account → one probe per billing API.
- `billingPolicy()`
- Types: `BillingRow`, `PartState`, `Point`, `DayRow`

### [client.ts](../../server/src/aws/client.ts)

Local shapes, so OpsX depends only on the three client packages.

*214 lines · tests: [aws.test.ts](../../server/src/aws/aws.test.ts)*

- `HTTP`: Every AWS call is bounded: it never holds up the worker or a page for long. throwOnRequestTimeout: without it this SDK version only logs a warning and the call keeps waiting.
- `ATTEMPTS`
- `assumeRole(auth, region, sessionName)`
- `sdkConfig(auth, region)`
- `clientsFor(auth, region)`: One set of clients per account and Region. `credentials` undefined = the SDK default chain.
- `destroy(c)`
- `classify(error)`
- `fixFor(kind, action)`: A readable fix for each failure kind. Nothing here suggests a change OpsX would make: the owner makes it.
- Types: `AwsAuth`, `AwsClients`, `AwsFailure`

### [cloudtrail.ts](../../server/src/aws/cloudtrail.ts)

A3 change detection: every 5 minutes, read the write (non read-only) management events of each Region and ask the collectors that own the touched resources for a targeted re-read. An accelerator only: AWS delivers events with a delay and may not record everything OpsX models, so the scheduled full reconciliation still runs and catches what this misses. Read-only (cloudtrail:LookupEvents), at most 2 requests per second per Region as AWS allows.

*299 lines · tables: `aws_cloudtrail_events`, `aws_coverage`, `aws_refresh_requests`, `aws_trail_cursor` · tests: [cloudtrail.test.ts](../../server/src/aws/cloudtrail.test.ts)*

- `normalizeEvent(e, region)`: Only the fields an investigation needs. User agent, request parameters and response elements are dropped.
- `collectorsFor(e)`
- `pollCloudTrail(account, region, client)`
- Types: `TrailEvent`

### [command-center.ts](../../server/src/aws/command-center.ts)

AWS Command Center. Pure: turns what OpsX read into a computed summary, clickable figures and an attention queue with ONE item per root cause. Grouping never hides anything: every affected resource and every piece of evidence stays listed inside the item. No AI; no invented history.

*706 lines · tests: [command-center.test.ts](../../server/src/aws/command-center.test.ts)*

- `portLabel(r)`
- `buildCommandCenter(i)`
- `pathOf(hit, sgs, rows, portsOf)`: The configured route from the internet to each affected instance: gateway → routed subnet → security group → instance. Only relationships AWS reports are used; a subnet without a route to an internet gateway is shown as not routed.
- Types: `CRow`, `Ref`, `Tone`, `QueueItem`, `Path`, `Next`, `Phrase`, `Figure`, `CheckRef`, `CCInput`

### [config-history.ts](../../server/src/aws/config-history.ts)

AWS Config history for one resource (plan Stage C), read on demand from Resource 360°: AWS's own record of each configuration and when it was captured, often older than OpsX's history. Read-only (config:GetResourceConfigHistory). Only exists when the account records with AWS Config; otherwise it says so.

*160 lines · tests: [tag-rules.test.ts](../../server/src/aws/tag-rules.test.ts)*

- `CONFIG_TYPE`: OpsX type → AWS Config resource type. Types not listed (or whose Config ID OpsX doesn't hold, like IAM role IDs) say "not supported here" instead of guessing.
- `historyDiffs(items)`: Top-level configuration fields that differ between two captured items (newest first in, oldest-to-newest diffs out).
- `configHistory(auth, region, type, resourceId, injected)`
- Types: `ConfigHistory`

### [cost-analysis.ts](../../server/src/aws/cost-analysis.ts)

Cost analysis over AWS's own billing numbers. Pure. OpsX never invents a price: every figure is AWS's, and every comparison or explanation is labelled as OpsX analysis with the numbers it used.

*455 lines · tests: [cost-analysis.test.ts](../../server/src/aws/cost-analysis.test.ts)*

- `CE_SERVICE`: Cost Explorer service names that bill each resource type. Used only to match what AWS returned.
- `typesBilledBy(service)`
- `budgetDefinition(b)`: What a budget counts, in words, from its AWS cost types.
- `reconcile(input)`
- `explainIncreases(input)`: Evidence near a cost increase: AWS's anomaly root causes for the service, its biggest usage types this month, and resources of the types it bills that OpsX saw created or changed in the same window. Possible explanations only.
- Types: `Figure`, `Difference`

### [credits.ts](../../server/src/aws/credits.ts)

AWS credits as AWS reports them. The AWS Billing API's GetCredits (API version 2023-09-07) returns each credit's initial and remaining amount, start, expiry and status. OpsX only reads it: it never redeems or changes a credit. Without the SDK package (@aws-sdk/client-billing) or the billing:GetCredits permission, OpsX says the remaining balance is unavailable and never estimates it.

*118 lines · tests: [finance.test.ts](../../server/src/aws/finance.test.ts)*

- `BillingSdkMissing` (class)
- `isoOf(v)`: AWS documents these as timestamps in epoch seconds; the SDK may hand back a Date. Both become an ISO date-time.
- `parseCredits(items)`
- `loadBillingSdk()`
- `readCredits(client, Command, accountId, from)`: Reads every credit active since `from` for the account, paged (at most 5 pages). The Billing API isn't Cost Explorer, so it doesn't use the Cost Explorer request budget.
- Types: `CreditMoney`, `Credit`

### [denial.ts](../../server/src/aws/denial.ts)

Why AWS refused a read, from AWS's own error wording. Pure. A cause is named only when the message states it; otherwise it is "unknown" and the original error is kept. Only a missing IAM allow is fixed by adding IAM permissions: a service control policy, an explicit deny, a boundary or a session policy is not, so OpsX never recommends it there.

*136 lines · tests: [denial.test.ts](../../server/src/aws/denial.test.ts)*

- `denialCause(error, state)`
- Types: `DenialCause`, `Denial`

### [discovery.ts](../../server/src/aws/discovery.ts)

The discovery engine (docs/integrations/aws.md). Runs one collector for one account and Region, then stores what it read: resources (upsert), links (replaced), changes (hash diff against the last read) and coverage. Rules: a failed read never marks anything gone or healthy; only a complete listing marks a resource gone; the first successful read of a collector is the baseline and records no changes.

*508 lines · tables: `aws_coverage`, `aws_resource_changes`, `aws_resource_links`, `aws_resources` · tests: [baseline.test.ts](../../server/src/assurance/baseline.test.ts), [logtypes.test.ts](../../server/src/assurance/logtypes.test.ts), [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `GLOBAL`
- `stable(v)`: Stable JSON (sorted keys) so the same configuration always hashes the same.
- `hashOf(r)`
- `diff(before, after)`: Which parts changed: name, state, tags, or a top-level configuration key. Only those parts are kept as before/after.
- `bounded(config)`: Keeps very large configurations bounded: the keys stay, the values are dropped with a note.
- `missingAction(message, fallback)`: "User: arn... is not authorized to perform: ec2:DescribeVpcs" → "ec2:DescribeVpcs".
- `makeCtx(account, region, apiRegion)`: A context whose clients are created once per run and destroyed after it.
- `runCollector(account, col, region, apiRegion)`: Runs one collector and stores the result. `region` is a real Region for regional collectors, GLOBAL otherwise (then `apiRegion` is the account's home Region).
- `failureOf(e, col)`
- `enabledRegions(auth, homeRegion)`: Regions enabled in the account (opt-in Regions only when the owner opted in). OpsX never enables a Region.
- `regionalCollectors(off)`
- `globalCollectors(off)`
- Types: `Account`, `CoverageState`, `RunOutcome`

### [doctor.ts](../../server/src/aws/doctor.ts)

AWS Connection Doctor. Same idea as the Splunk one: each step says what was tried, what happened and the fix. Read-only: EC2 permissions are tested with DryRun (AWS answers "would have succeeded" without returning data); CloudWatch has no DryRun, so the smallest possible read is used. No secret, key or token is ever in a step.

*328 lines · tests: [aws.test.ts](../../server/src/aws/aws.test.ts), [splunk.test.ts](../../server/src/connectors/splunk.test.ts), [tunnel.test.ts](../../server/src/execution/tunnel.test.ts), [security.test.ts](../../server/src/security/security.test.ts)*

- `identityText(arn)`: A role ARN names the role, not a secret. Show it without the session part (the instance ID after the role).
- `summarizeSteps(steps)`
- `runAwsDoctor(input)`
- `coverageSteps(auth, region, collectors, accountId)`: One step per collector: can OpsX read this service? DryRun where AWS supports it, otherwise the smallest read. A denied probe is a warning (that part of the account stays unknown), never a failed connection.
- Types: `AwsStep`, `AwsDoctorResult`

### [exposure.ts](../../server/src/aws/exposure.ts)

B2 exposure and hygiene indicators. Deterministic rules over what OpsX read from AWS. Each indicator cites the exact configuration it comes from and says what it does NOT prove. No indicator claims effective access, exploitation or traffic: "configured as reachable" needs public address + route + NACL + security group together, and still says nothing about the host itself.

*492 lines · tests: [exposure.test.ts](../../server/src/aws/exposure.test.ts)*

- `naclAllows(acl, port, protocol)`: Does the subnet's network ACL let inbound traffic from anywhere reach this port? First matching rule wins.
- `indicators(rows, now, unread)`
- Types: `Severity`, `Indicator`

### [finance.ts](../../server/src/aws/finance.ts)

Cloud Financial Intelligence (pure). Turns AWS's own billing numbers, as stored by the billing collector, into the figures the Cost page shows. Rules (docs/integrations/aws.md): - AWS cost, credits remaining, budget remaining and the estimated payable amount are different numbers, each with its own definition, source and read time. They are never added into one figure. - A forecast and anything built on it is an estimate and says so; a payable amount is a range with its assumptions. - Remaining credits come only from AWS (GetCredits). Without it they are "unavailable", never estimated. - Customer figures are AWS cost attributed by explicit rules, never a customer charge.

*519 lines · tests: [finance.test.ts](../../server/src/aws/finance.test.ts)*

- `history(input)`
- `budgetsView(budgets)`: Budgets: each budget on its own, with what is left (an OpsX subtraction of AWS's two numbers)
- `creditsView(input)`: Credits: as AWS reports them; OpsX adds only how long a balance lasts at last month's rate, labelled
- `thisMonth(input)`: This month: actual, forecast, expected total and the payable range
- `monthChange(input)`: Why it changed: the last two closed months, by service and by usage type -------------------------------------- AWS's own monthly figures before credits; OpsX only subtracts. The biggest movers first, both directions.
- `parseAllocationKey(key)`
- `allocate(input)`
- `PART_LABEL`: Freshness: every part with its read time and state, and AWS's own delays
- `freshness(parts, now)`
- `AWS_DELAYS`
- Types: `MonthPoint`, `DayPoint`, `PartInfo`, `BudgetData`, `ForecastData`, `AccountCustomers`, `Rule`, `HistoryMonth`, `AllocationRow`

### [finding-guide.ts](../../server/src/aws/finding-guide.ts)

What a security indicator means in plain words, how sure OpsX is, what to do, and which approved action (if any) can do it. Pure; OpsX never changes anything here. Classes (owner brief §6): - configuration: AWS settings say so (a fact about configuration, read from AWS). - exposure_path: settings allow traffic along a path OpsX followed (rule + address + route); never tested. - verified: OpsX tested it. OpsX doesn't test reachability, so nothing is in this class today. - unknown: the input wasn't read (set by the page from coverage, not here).

*77 lines · tests: [finding-guide.test.ts](../../server/src/aws/finding-guide.test.ts)*

- `guideFor(i)`
- Types: `FindingClass`, `Guide`

### [intel.controller.ts](../../server/src/aws/intel.controller.ts)

AWS intelligence views built on the discovered graph: the account Overview and Resource 360°. Read-only. Every figure is either read from AWS, OpsX analysis that names its rule, or "unknown" with the reason.

*1212 lines · tables: `audit_log`, `aws_account_customers`, `aws_account_owners`, `aws_accounts`, `aws_billing_data`, `aws_cloudtrail_events`, `aws_collector_state`, `aws_cost_points`, `aws_coverage`, `aws_customer_tag_rules`, `aws_resource_changes`, `aws_resource_links`, `aws_resources`, `connections`, `customers`, `discovered_facts`, `issues`, `recovery_agents`, `restore_tests`, `servers` · no unit test of its own*

- `unreadFrom(cov, off)`
- `loadOpsx(accountId)`: OpsX records an AWS resource can be linked to: server / Splunk connections (by host), the account's customers, and open issues. Shared by Resource 360° and Security & IAM.
- `AwsIntelController` (class)

### [inventory.ts](../../server/src/aws/inventory.ts)

AWS account rows and the 5-minute monitoring read (EC2 status checks, CloudWatch). Inventory itself is read by the collectors (aws/collectors, aws/discovery.ts) in the aws-collector process. Read-only. A failed read is recorded per Region and never turns stored resources into "gone" or "healthy".

*143 lines · tables: `aws_accounts`, `aws_metrics`, `aws_resources`, `connections`, `secrets` · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `scopeRegions(a)`: The Regions OpsX reads for an account: every enabled Region minus the excluded ones ("all"), or the given list. Until the enabled Regions are known, the registered list is used.
- `authOf(a)`
- `accounts(id)`
- `mark(accountId, region, part, ok, error)`
- `readStatusAndMetrics(a, region)`
- Types: `AccountRow`

### [investigate.ts](../../server/src/aws/investigate.ts)

AWS digital twin uses: what's different since a time, and the AWS evidence near an OpsX issue. Pure. Changes and events are AWS facts; correlation is time and relationship proximity only — "near this time", with both times shown, never "the cause".

*252 lines · tests: [investigate.test.ts](../../server/src/assurance/investigate.test.ts), [investigate.test.ts](../../server/src/aws/investigate.test.ts)*

- `compareSince(changes)`: Net effect of the changes OpsX observed after a time: added, removed, or modified (with every field that changed). OpsX's history starts at its first read of each collector (a silent baseline), so earlier differences aren't known.
- `correlateIssues(input)`: For each OpsX issue on a Splunk / server connection that points at an EC2 instance, the AWS evidence on that instance and what it depends on (volumes, subnet, security groups, …) from 2 hours before the issue to 15 minutes after, plus the instance's current…
- Types: `ChangeRow`, `Evidence`

### [policy.ts](../../server/src/aws/policy.ts)

Least-privilege, read-only IAM policy generated from the collectors that are switched on. Only the actions OpsX calls; no wildcards; no data reads. Regional reads are limited to the Regions in scope with aws:RequestedRegion; global reads (S3 bucket listing, Resource Explorer index lookup, enabled Regions) can't be.

*74 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts), [policy.test.ts](../../server/src/aws/policy.test.ts), [operations.test.ts](../../server/src/operations/operations.test.ts), [phases.test.ts](../../server/src/operations/phases.test.ts), [splunk-control.test.ts](../../server/src/operations/splunk-control.test.ts)*

- `policyLines(collectorsOff)`
- `policyDocument(collectorsOff, regions)`
- `FORBIDDEN`: Actions that read data or secrets. A collector must never declare one (checked by tests).
- Types: `PolicyLine`

### [reads.ts](../../server/src/aws/reads.ts)

Read-only AWS reads for Stage 4a: EC2 instances and their status, EBS volumes, CloudWatch CPU and network. Every list is bounded (pages × page size) so one large account can't stall the worker.

*310 lines · tests: [aws.test.ts](../../server/src/aws/aws.test.ts)*

- `normalizeInstance(i)`
- `normalizeVolume(v)`
- `normalizeStatus(s)`
- `listInstances(c)`
- `listVolumes(c)`
- `listStatus(c)`
- `METRICS`: CloudWatch EC2 metrics OpsX reads without an agent. Memory and filesystem need the CloudWatch Agent (not 4a).
- `queryId(metric, index)`: The query id encodes metric and instance, so results map back without guessing.
- `metricQueries(instanceIds)`
- `pointsFrom(instanceIds, results)`
- `readMetrics(c, instanceIds, from, to)`: One GetMetricData call per batch of instances (CloudWatch allows 500 queries per call; 4 metrics each).
- Types: `InstanceRow`, `VolumeRow`, `StatusRow`, `MetricKey`, `MetricPoint`

### [resource360.ts](../../server/src/aws/resource360.ts)

Resource 360°: everything OpsX knows about one AWS resource, assembled once from the discovered graph. Pure: the controller loads rows, links, coverage and OpsX records. Every fact says where it comes from: aws read from AWS (call and field) opsx OpsX analysis over AWS facts (the rule is named) inferred a suggestion, not proof unknown not read: the reason and the permission it needs Nothing is filled in when a read is missing.

*738 lines · tests: [resource360.test.ts](../../server/src/aws/resource360.test.ts)*

- `dependencyOf(l)`: Which way a dependency runs for each AWS relation: "dependent" needs "dependency" to work. Relations that don't carry a dependency (in VPC, member of, allows from, monitors, created from) are left out of blast radius.
- `splunkHostOf(r, conn, ctx)`: Memory and disk for an instance that is a Splunk server: CloudWatch has neither without an agent, Splunk reports both for its own host. The host is chosen only when it is unambiguous.
- `opsxMatches(r, rows, ctx)`: An OpsX connection points at this instance when its host is the instance's private IP or ID (ec2:DescribeInstances).
- `buildResource360(target, rows, links, opts)`
- Types: `Source`, `Unread`, `Ref`, `OpsxLink`, `OpsxContext`, `SplunkHost`

### [scheduler.ts](../../server/src/aws/scheduler.ts)

What the aws-collector process does each cycle: for every account whose doctor passed, run each collector that is due (its interval passed, or someone asked for a refresh) in every Region in scope, plus the 5-minute monitoring read, with a small concurrency limit. Each task has its own try: one failed Region or service never stops the others.

*305 lines · tables: `aws_accounts`, `aws_cloudtrail_events`, `aws_coverage`, `aws_metrics`, `aws_refresh_requests`, `aws_resource_changes`, `aws_resources` · tests: [billing.test.ts](../../server/src/aws/billing.test.ts), [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `isDue(lastAttempt, intervalMin, now, requested)`: Due when never tried, its interval passed since the last attempt, or a refresh was requested for it.
- `pool(items, limit, run)`: Small promise pool: at most `limit` tasks at once.
- `planCycle(now)`
- `runCycle(concurrency, budgetMs)`
- `retention()`: Daily housekeeping: bounded history.
- `billingDue(b, now)`: A billing refresh is due when asked for, never tried, or its interval passed (and at least an hour since the last attempt, so a used-up request budget or a failing API isn't retried every cycle).
- Types: `Task`, `CycleSummary`

### [security-changes.ts](../../server/src/aws/security-changes.ts)

Security configuration changes and their resource impact. Pure. A change is an AWS fact (OpsX saw the configuration differ between reads, or CloudTrail recorded the API call); its impact is OpsX analysis over discovered relationships: which resources use the changed control, and which OpsX services they back.

*361 lines · tests: [security-changes.test.ts](../../server/src/aws/security-changes.test.ts)*

- `SECURITY_TYPES`
- `SECURITY_EVENT`: CloudTrail write events that change access, identity, encryption or audit logging.
- `ruleDelta(before, after)`: What changed in a security group's rules, in words, from the before / after OpsX read.
- `affectedBy(type, id, rows, links)`: The resources a security control applies to, from discovered relationships and configuration.
- `securityChanges(input)`
- `networkAccess(rows, links)`: Network access: every security group with its rules, what uses it, and whether it opens anything to the internet.
- Types: `Affected`

### [selftest.ts](../../server/src/aws/selftest.ts)

Read-only AWS check from inside the OpsX container, without the database: proves that the container gets the instance role's temporary credentials and that each permission works. Prints the doctor steps, a small inventory count and what every collector would discover. Usage (on the OpsX server): cli/opsxctl aws-check eu-north-1 [expected-account-id]

*93 lines · no unit test of its own*


### [tag-rules.controller.ts](../../server/src/aws/tag-rules.controller.ts)

Customer tag rules: an admin approves "AWS tag key = value → OpsX customer". Read-only towards AWS. Owner page: Global Accounts & Regions › Accounts & access › Customer tag rules; used by AWS issues, Resource 360°, reports and the customer page.

*239 lines · tables: `aws_account_customers`, `aws_accounts`, `aws_customer_tag_rules`, `aws_resources`, `connections`, `customers`, `users` · no unit test of its own*

- `AwsTagRulesController` (class)

### [tag-rules.ts](../../server/src/aws/tag-rules.ts)

Customer tag rules (pure): which OpsX customer a discovered AWS resource belongs to. A rule an admin approved says "tag <key> = <value> → customer". Only the resource's own AWS tags count (no inheritance is guessed). When rules give one resource two customers, it's marked as a conflict and treated as shared, never assigned to either.

*134 lines · tests: [finance.test.ts](../../server/src/aws/finance.test.ts), [tag-rules.test.ts](../../server/src/aws/tag-rules.test.ts)*

- `matchRules(r, rules)`
- `allocationKey(rules)`: The one tag key cost is allocated by. Grouping cost by two keys would count the same cost twice, so OpsX uses the key most approved rules use (ties: alphabetical) and lists the others as not used for cost.
- `attribution(owner, ownerName, links)`: The customer of one resource: by tag rule when exactly one customer matches, else the account's only customer, else shared (null). `how` says which, for display. Which customer a resource belongs to, and how OpsX knows (owner decision D5, 1 Dec).
- `resourceOwner(owner, ownerName, links, server, accountKind)`
- `customerFor(r, rules, accountCustomers)`
- Types: `TagRule`, `Tagged`, `OwnerKind`, `RegisteredServer`

### [topology.ts](../../server/src/aws/topology.ts)

AWS architecture topology, built only from discovered resources and the links read from AWS. Pure: the controller loads rows, this arranges them as AWS diagrams do (account → Region → VPC → Availability Zone → subnet) and derives edges. Every node and edge keeps its evidence. Three layers stay apart: configured (read from AWS), measured (traffic evidence; not collected without approval) and inferred (a suggestion, never a working connection).

*1034 lines · tests: [exposure.test.ts](../../server/src/aws/exposure.test.ts), [investigate.test.ts](../../server/src/aws/investigate.test.ts), [resource360.test.ts](../../server/src/aws/resource360.test.ts), [security-changes.test.ts](../../server/src/aws/security-changes.test.ts), [topology.test.ts](../../server/src/aws/topology.test.ts)*

- `health(r)`
- `routeTableOf(subnet, tables)`: Which route table a subnet uses: its explicit association, otherwise the VPC's main table.
- `tierOf(rt)`: Public = a default route to an internet gateway; private = a default route elsewhere (NAT, transit, appliance); isolated = no default route. Decided from the route table, the way AWS defines a public subnet. Without the route table the tier is unknown.
- `buildTopology(real, links, unread)`
- `portText(r)`
- `markRecent(t, recent, window)`: Marks every drawn node OpsX saw change recently (A3), so a fresh change stands out on the diagram.
- Types: `Row`, `Link`, `Tone`, `TNode`, `TSubnet`, `TVpc`, `TRegion`, `TEdge`, `Topology`, `Unread`


## aws/collectors

One read-only collector per AWS service family.

### [apps.ts](../../server/src/aws/collectors/apps.ts)

Stage C services (docs/integrations/aws.md): containers, DynamoDB, EFS, Backup, Route 53, CloudFront and API Gateway. Metadata only: no table items, file contents, DNS records, API definitions or secrets are read. Links come only from fields AWS returns (subnets, security groups, target groups, VPCs); a CloudFront origin is linked to a bucket or load balancer only when its domain names that exact resource, and is marked "inferred".

*699 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `ecs`
- `eks`
- `dynamodb`
- `efs`
- `backup`
- `route53`
- `cloudfront`
- `apiGateway`

### [ec2.ts](../../server/src/aws/collectors/ec2.ts)

EC2 compute, storage and security-group collectors. Read-only Describe calls; public addresses are recorded only as "has one" (as in Stage 4a), never the address itself.

*626 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `instances`
- `volumes`
- `snapshots`
- `images`
- `networkInterfaces`
- `elasticIps`
- `rulesOf(perms)`: One security-group rule in OpsX's shape: what it allows, from or to where, nothing else.
- `securityGroups`
- `networkAcls`

### [index.ts](../../server/src/aws/collectors/index.ts)

The collector registry. A new AWS service adds its module here; the engine, coverage, doctor and IAM policy generator pick it up from this list.

*73 lines · no unit test of its own*

- `COLLECTORS`
- `collector(id)`
- `BASE_ACTIONS`: Reads that aren't inventory collectors but still need permission: enabled Regions, status checks, CloudWatch.

### [monitoring.ts](../../server/src/aws/collectors/monitoring.ts)

CloudWatch metric alarms: the owner's own definitions of "unhealthy" for each resource, and their current state as AWS evaluates it. Read-only (cloudwatch:DescribeAlarms). The alarm's dimensions say which resource it watches.

*194 lines · tests: [resource360.test.ts](../../server/src/aws/resource360.test.ts)*

- `alarmRow(a)`
- `alarms`
- `healthEvents`

### [network.ts](../../server/src/aws/collectors/network.ts)

VPC collectors: the network skeleton the architecture diagram is drawn from. Read-only Describe calls.

*783 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `vpcs`
- `subnets`
- `routeTarget(rt)`: The target of a route as [type, id], or null for local / unknown targets.
- `routeTables`
- `internetGateways`
- `natGateways`
- `vpcEndpoints`
- `peering`
- `transitGateways`
- `vpn`: Site-to-Site VPN. AWS returns the full customer gateway configuration (including tunnel pre-shared keys) in DescribeVpnConnections: OpsX never stores it. Only state, tunnel status and what connects to what are kept.

### [org.ts](../../server/src/aws/collectors/org.ts)

AWS Organizations: member accounts OpsX could also monitor. Suggestions only — OpsX never registers an account by itself; an admin does, with its own read-only role. Read-only (organizations:DescribeOrganization, organizations:ListAccounts). Account e-mail addresses are never stored. Only the management account (or a delegated administrator) may list accounts; from a member account OpsX shows "Not enabled" with that reason, not "no permission".

*85 lines · tests: [tag-rules.test.ts](../../server/src/aws/tag-rules.test.ts)*

- `orgAccounts`

### [security.ts](../../server/src/aws/collectors/security.ts)

B2 identity and security collectors. Metadata and findings only: no password, secret, key material, object or log content is read. Access key IDs are kept masked. Policy documents are stored as AWS returns them (they are configuration, not secrets) so a person can read them; OpsX never claims effective access from them.

*1004 lines · tests: [exposure.test.ts](../../server/src/aws/exposure.test.ts)*

- `iamAuthorization`
- `principalsOf(doc)`: Who a trust policy lets assume the role (Principal of Allow statements), as written. Conditions are not evaluated.
- `iamCredentials`
- `accessAnalyzer`
- `securityHub`
- `guardDuty`
- `inspector`
- `trails`
- `configRecorders`
- `kmsKeys`
- `wafAcls`
- `s3Security`: S3 bucket access settings: public access block, whether the bucket policy makes it public, default encryption. Settings only; no object is listed or read.

### [services.ts](../../server/src/aws/collectors/services.ts)

Load balancing, Auto Scaling, databases, Lambda, S3 and the Resource Explorer long tail. Metadata only: no object, item, environment-variable or secret values are read or stored.

*774 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `loadBalancers`
- `autoScaling`
- `rds`
- `lambdaFunctions`
- `s3Buckets`
- `resourceExplorer`

### [types.ts](../../server/src/aws/collectors/types.ts)

AWS collector registry types (docs/integrations/aws.md). One module per AWS service; the engine (aws/discovery.ts) does paging limits, coverage, storage, change detection and links for every collector, so a new service is one module plus its IAM actions. Collectors only call read-only Describe / List / Get-metadata APIs.

*133 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts), [exposure.test.ts](../../server/src/aws/exposure.test.ts)*

- `CATEGORY_LABEL`
- `AWS_RELATIONS`: Relations used by AWS links. `carries` follows the topology model: flow / depends / none.
- `NotEnabled` (class): Thrown when the service isn't turned on in the account (no Resource Explorer index, no default view...).
- `MAX_PAGES`: Shared helpers.
- `tagsOf(t)`
- `iso(d)`
- `paged(page, maxPages)`: Pages through any token-paged API with a hard page limit. Returns whether the listing finished.
- Types: `AwsCategory`, `ResourceRow`, `AwsRelation`, `LinkRow`, `CollectResult`, `CollectCtx`, `AwsCollector`


## cloud

The provider and account selector.

### [cloud.controller.ts](../../server/src/cloud/cloud.controller.ts)

Infrastructure › Cloud (ADR-0020): which cloud providers OpsX can manage, what each supports, and their accounts. AWS is the only one built. The page lists a provider once an account of it is connected, never an empty one (ADR-0021). A shared resource model waits for a second provider with real data.

*50 lines · tables: `aws_account_customers`, `aws_accounts`, `connections` · no unit test of its own*

- `PROVIDERS`
- `CloudController` (class)
- Types: `CloudCapability`, `CloudProvider`


## connectors

HTTP and the Splunk client: every search OpsX runs by itself.

### [blindspots.ts](../../server/src/connectors/blindspots.ts)

Blind spots: data that still arrives but too little, too late or with the wrong time, and the data path into Splunk (forwarder connections, receiving throughput, blocked queues). Read-only searches; every value placed in SPL is validated (index names, host/sourcetype values without quotes or backslashes).

*294 lines · tests: [blindspots.test.ts](../../server/src/assurance/blindspots.test.ts)*

- `hourlySpl(index, f)`
- `readHourly(t, index, f)`
- `delaySpl(index, minutes, f)`
- `parseDelay(r)`
- `readDelay(t, index, minutes, f)`
- `thruputSpl(group, series)`: Throughput Splunk received for one host, sourcetype or index in the last 15 min. Splunk only writes the busiest series per interval (maxseries, default 10), so "not listed" is not proof that nothing arrived.
- `readThruput(t, kind, series)`
- `BLOCKED_SPL`: Queues that reported "blocked" in the last 15 min (parsing, aggregation, typing, indexing, tcpout …).
- `readBlockedQueues(t)`
- `PARSING_SPL`: Parsing problems Splunk logged in the last hour, per log type: timestamps it could not read (DateParserVerbose) and lines it had to break or merge (LineBreakingProcessor, AggregatorMiningProcessor).
- `parseParsing(r)`
- `readParsing(t)`
- `dropSpl(index)`: Events per host and log type in the last full hour and the same hour yesterday: who dropped the most.
- `readDrops(t, index)`
- `lagBySourceSpl(index)`: Indexing delay per host and log type (last 60 min): which source is late or has a wrong clock.
- `readLagBySource(t, index)`
- Types: `SourceFilter`, `Delay`, `Parsing`, `Drop`

### [http.ts](../../server/src/connectors/http.ts)

Shared HTTP client for connectors: timeouts, retries, size limit, typed failures, certificate pinning.

*254 lines · tests: [http.test.ts](../../server/src/connectors/http.test.ts), [tunnel.test.ts](../../server/src/execution/tunnel.test.ts)*

- `DEFAULT_LIMITS`
- `isTrusted(presented, pinned, caAuthorized)`: A pinned fingerprint wins over CA trust: once an admin pins a certificate, only that certificate is accepted.
- `serverMessage(body)`: The server's own error text (e.g. Splunk's {"messages":[{"text":…}]}), shortened. Empty when there is none.
- `requestJson(ep, path, opts)`: Calls a JSON API. Retries only when the server could not be reached in time; never on auth or data errors.
- Types: `FailureKind`, `Result`, `Via`, `Endpoint`, `Limits`

### [splunk-changes.ts](../../server/src/connectors/splunk-changes.ts)

Configuration changed in Splunk itself, not through OpsX. Splunk 9 and newer writes every .conf change to its _configtracker index: which file, which setting, old and new value. It doesn't say who, so OpsX doesn't either.

*73 lines · tables: `connections`, `splunk_changes` · tests: [ingest.test.ts](../../server/src/activity/ingest.test.ts)*

- `parseChange(raw)`: One change per stanza of one event; null for a file Splunk writes by itself or an event of another shape. Pure.
- `collectSplunkChanges()`: Every Splunk OpsX reads, the last 30 minutes, every 10. A Splunk that can't be read is skipped; Activity › visibility says what OpsX can't see.
- Types: `SplunkChange`

### [splunk-reads.ts](../../server/src/connectors/splunk-reads.ts)

Read-only Splunk reads used by discovery and checks. Vendor field names stop here.

*1550 lines · tests: [customer-usage.test.ts](../../server/src/assurance/customer-usage.test.ts), [host-profile.test.ts](../../server/src/assurance/host-profile.test.ts), [searches.test.ts](../../server/src/assurance/searches.test.ts), [licence-capacity.test.ts](../../server/src/connectors/licence-capacity.test.ts), [splunk-reads.test.ts](../../server/src/connectors/splunk-reads.test.ts)*

- `isIndexName(name)`: Splunk index names: letters, digits, underscore, hyphen. Anything else never reaches a search string.
- `INDEX_ACTIVITY_SPL`
- `parseIndexActivity(rows)`
- `readIndexActivity(t)`
- `sourceActivitySpl(field)`
- `isSourceValue(v)`: Host and sourcetype values are free text: kept only when printable and short. They never reach a search string.
- `parseSourceActivity(rows, field)`
- `readSourceActivity(t, field)`
- `HOST_TYPES_SPL`: Which log types each host sends (24 h): a host's reporting level follows its most sensitive log type.
- `readHostTypes(t)`
- `PAIR_HISTORY_SPL`: 14 days of hourly counts per pair → pattern (steady, regular batch, event-driven).
- `PAIR_RHYTHM_SPL`: The last 24 h at 1-minute resolution per pair: the usual gap that sets Late for a steady log type.
- `readPairHistory(t)`
- `readPairRhythm(t)`
- `PAIR_VOLUME_SPL`: Licensed volume per host + log type over 24 h, from Splunk's licence log. Splunk leaves h and st empty ("squashing") when a pool has too many distinct values: those pairs get no volume, never a guessed one.
- `readPairVolume(t)`
- `FORWARDER_INFO_SPL`: What a host reports about itself, for its operating system and address: - its forwarder's connection to Splunk (metrics.log, group=tcpin_connections), last 24 h; - Windows host monitoring (sourcetype WinHostMon, Type=OperatingSystem.
- `WIN_OS_SPL`
- `parseHostReports(rows, hostField)`
- `readForwarderReports(t)`
- `readWindowsOs(t)`
- `readHostTypeSpans(t, index, host)`: Log types of one host in 24 h with their first and last event: a log type that first appeared after another one stopped may be the same data under a new name (an add-on update or a parsing change).
- `parseIndexConfigs(body)`
- `readIndexConfigs(t)`
- `MONITOR_SOURCE`
- `monitorSpl(customerIndex)`
- `parseMonitorRecords(rows)`
- `readMonitorRecords(t, customerIndex)`
- `licenceUsageSpl(index)`
- `readLicenceUsage(t, index, from, to)`
- `scopeUsageSpl(indexes)`: Bytes counted against the licence for the scope, plus the newest log entry for any index (as licenceUsageSpl).
- `readScopeUsage(t, indexes, from, to)`
- `readScopeHourly(t, indexes, from, to)`: MiB per hour and index for the scope. Hours without entries are absent (gaps, never 0). shortcut: one row per hour and index (30 days × 24 × indexes); fine for tens of indexes, aggregate in SPL past that.
- `readScopeBreakdown(t, indexes, todayStart, now)`
- `parseLatest(rows)`
- `readLatest(t, index)`
- `parseHealth(body)`
- `readHealth(t)`
- `usageBreakdownSpl(index, start, now)`
- `usageByHourSpl(index)`
- `parseUsageRows(rows)`
- `parseUsageHours(rows)`
- `readUsageBreakdown(t, index, dayStart, now)`
- `HOSTWIDE_SPL`
- `PARTITIONS_SPL`
- `parseHostMetrics(hostwide, partitions)`
- `readHostMetrics(t)`
- `readLicenceHourly(t, index, from, to)`: MiB per hour counted against the licence for one index. Hours without entries are absent (shown as gaps).
- `resourceHistorySpl(span)`: 10-minute points; hourly for windows over 2 days so 7 days stay a readable size.
- `diskHistorySpl(span)`
- `readResourceHistory(t, hours)`
- `whereOf(filter)`
- `readVolume(t, index, filter, hours)`: Events per 5 minutes for an index, optionally one host or sourcetype, for the "expected vs observed" chart. Values with quotes or backslashes are refused rather than escaped. Missing buckets are real zeros.
- `deliverySpl(index, filter, spanMinutes)`: Events per bucket by event time, with the latest time Splunk indexed any event of that bucket.
- `deliveryCountsSpl(index, filter, fromSec, toSec)`: Counts by indexing time (verified on Splunk 10: tstats honours _index_earliest/_index_latest): received = indexed inside the window (any event time in the 7 days before to 1 day after); after = happened inside the window but indexed after it ended.
- `readDeliveryCounts(t, index, filter, from, to)`
- `deliveryDelaySpl(index, filter)`
- `readDelivery(t, index, filter, from, to, spanMinutes)`
- `readDeliveryDelay(t, index, filter, from, to)`: Indexing delay of the newest events in the window (at most 5000), in seconds.
- `QUEUE_SPL`
- `FORWARDERS_SPL`
- `readPipelineStats(t)`
- `TOP_PROCESSES_SPL`: Top processes by CPU and memory over the last 10 min (splunkd, searches, python …), from _introspection.
- `readTopProcesses(t)`
- `searchSubject(app, name)`: App names cannot contain "/", so "app/name" splits at the first "/".
- `parseSavedSearches(body)`
- `readSavedSearches(t)`
- `schedulerRunsSpl()`: Per search over the window: runs, skipped, errored (ERROR search message), late at several thresholds (seconds after its scheduled time), the last successful run without an error, the last skip reason and last error.
- `LATE_STEPS`
- `parseSchedulerRuns(rows)`
- `readSchedulerRuns(t, minutes)`
- `parseLicenceCapacity(groups, stacks, pools)`
- `readLicenceCapacity(t)`
- Types: `IndexActivity`, `SourceField`, `SourceActivity`, `PairRow`, `HostReport`, `IndexConfig`, `MonitorRecord`, `LicenceUsage`, `UsageSplit`, `Latest`, `HealthFeature`, `UsageRow`, `HostMetrics`, `ResourcePoint`, `DiskPoint`, `SourceFilter`, `PipelineStats`, `SavedSearch`, `SearchRuns`, `LicenceCapacity`

### [splunk.ts](../../server/src/connectors/splunk.ts)

Splunk connector (REST, port 8089, token auth). Read-only: only GET and search requests. Required role setup: docs/operations/splunk-setup.md

*326 lines · tests: [customer-usage.test.ts](../../server/src/assurance/customer-usage.test.ts), [splunk-reads.test.ts](../../server/src/connectors/splunk-reads.test.ts), [splunk.test.ts](../../server/src/connectors/splunk.test.ts), [studio.test.ts](../../server/src/search-studio/studio.test.ts), [workflows.test.ts](../../server/src/workflows/workflows.test.ts)*

- `roleFixCommand(port)`: Run on the Splunk server by its admin: gives OpsX's own role (made by splunklink.py) the read-only capabilities above. The password is asked by curl itself, so it is never on the command line; Splunk replaces the role's list with these.
- `licenceDeniedCheck(detail)`: The health check's finding, added to the Doctor's last result (runner.ts) when Splunk refuses the licence read.
- `parseContext(body)`
- `parseResults(body)`
- `parseIndexActivity(rows)`
- `ago(date, now)`
- `search(t, spl, earliest, latest, limits, extra)`: Runs a blocking (oneshot) search. Times are Splunk time modifiers or epoch seconds.
- `splunkChecks(t, now)`: Connection Doctor steps 4–6 for Splunk: Login → Permission → Test query.
- Types: `SplunkTarget`, `SplunkContext`, `IndexActivity`

### [splunkd-log.ts](../../server/src/connectors/splunkd-log.ts)

splunkd.log, read through Splunk itself: Splunk indexes its own log into _internal (sourcetype=splunkd), so OpsX needs no shell access, sudo or file read on the server. Read-only searches only. Every value that reaches a search string is validated here; nothing user-typed is passed raw.

*226 lines · tests: [splunkd-patterns.test.ts](../../server/src/assurance/splunkd-patterns.test.ts)*

- `LEVELS`
- `parseRange(raw)`: "4h" or "1d" … "30d" (Splunk keeps _internal for 30 days by default).
- `spanFor(hours)`: Chart bucket: 10 min for 4 h, 1 h up to 3 days, 1 day beyond.
- `isComponent(v)`
- `isSigId(v)`
- `isFilterText(v)`: Free-text filter: letters, digits and a few separators only; used inside like() as a literal.
- `isLevel(v)`
- `patternsSpl()`
- `chartSpl(span)`
- `linesSpl(f)`
- `parsePatterns(rows)`
- `parseChart(rows)`
- `parseLines(rows)`
- `readPatterns(t, earliest, latest)`
- `readChart(t, earliest, span)`
- `readLines(t, earliest, f)`
- Types: `Level`, `LevelFilter`, `LineFilter`, `Pattern`, `ChartPoint`, `Line`


## execution

Servers, remote channels (SSH, SSM), allowed commands, HTTP integrations.

### [access.ts](../../server/src/execution/access.ts)

Execution access (Workflow Studio U3, docs/automation/workflow-studio.md–3.2). Pure rules: which execution connection can reach a server, and if none can, why. Monitoring connections never appear here: only the execution kinds (SSH, AWS SSM) can be bound to servers. Reaching a server is not permission to run anything on it; that is decided per command by the allow-list, actions and roles (U4, U7).

*212 lines · tests: [access.test.ts](../../server/src/execution/access.test.ts)*

- `EXEC_KINDS`
- `KIND_WORD`
- `selectorProblem(s)`: A rule needs at least one condition: "every server" is never a default.
- `selectorMatches(s, v)`
- `checkKey(serverId, connectionId)`
- `routesFor(v, bindings, conns, checks)`
- `execCapability(routes)`
- Types: `ExecKind`, `ServerRow`, `ExecConnection`, `Selector`, `Binding`, `Route`, `Capability`, `AccessCheck`

### [adapters.ts](../../server/src/execution/adapters.ts)

Execution adapters (Workflow Studio U4). One interface: run one already-checked command line on one server and return what it printed. The adapters never decide what may run (commands.ts and the allow-list do) and never use a monitoring credential: SSH uses the SSH connection's own key, SSM its own role.

*490 lines · tests: [tunnel.test.ts](../../server/src/execution/tunnel.test.ts), [splunk-control.test.ts](../../server/src/operations/splunk-control.test.ts), [siem.test.ts](../../server/src/siem/siem.test.ts)*

- `ExecError` (class)
- `fingerprint(key)`: OpenSSH's format: "SHA256:" + base64 of the SHA-256 of the raw host key, without padding.
- `keyProblem(privateKey)`
- `sshExec(t, line, o)`
- `SSM_DOCUMENT`
- `ssmExec(s, instanceId, line, o)`
- `ssmDoctor(s)`: Connection check for SSM (no server needed): identity, the OpsX document, and permission to see managed instances.
- `ssmInstances(s, ids)`: Is this instance managed by SSM and online, and Linux? /** Systems Manager's own view of several instances: their agent's state and when it was last heard. A missing one isn't managed.
- `ssmInstance(s, instanceId)`
- Types: `ExecOptions`, `ExecResult`, `ExecFailure`, `SshTarget`, `SsmSettings`

### [api.ts](../../server/src/execution/api.ts)

HTTP API connections and approved integration packages (Workflow Studio U6).

*164 lines · tables: `connections`, `integration_packages`, `secrets` · no unit test of its own*

- `apiConnection(id)`
- `apiDoctor(id)`: Connection check for an HTTP API: address allowed, certificate trusted, then one GET of the health path with the credentials. 401 / 403 mean the credentials are wrong or too weak; anything 2xx–3xx counts as reachable.
- `approvedPackages()`
- `approvedOperation(pkg, op)`
- Types: `ApiConn`, `PackageRow`

### [commands.ts](../../server/src/execution/commands.ts)

Allowed commands (Workflow Studio U4, docs/automation/workflow-studio.md). Pure rules. An engineer types a command ("df -h", "journalctl -u nginx -n 200"). OpsX splits it into arguments itself and refuses every character a shell would treat specially, so pipes, redirects, ";", "&&", "$()", globs, quotes and variables never reach a server. The arguments must then match an approved rule, written as a pattern: uptime literal words only systemctl status <unit> <name> one safe word (letters, digits, _ . @ .

*193 lines · tests: [commands.test.ts](../../server/src/execution/commands.test.ts), [splunk-control.test.ts](../../server/src/operations/splunk-control.test.ts)*

- `LIMITS`
- `tokenize(command)`
- `parsePattern(pattern)`
- `matchTokens(argv, tokens)`
- `findRule(command, rules, os)`: The first approved rule the command matches, or why none does (closest rule first: same program).
- `commandLine(argv)`: For a remote shell that will see the line anyway (SSH exec, SSM): every argument in single quotes. The arguments can't contain quotes (tokenize refuses them), so this can't be broken out of.
- Types: `Token`, `Rule`

### [http-api.ts](../../server/src/execution/http-api.ts)

HTTP API calls for Workflow Studio (U6). Guards that hold whatever a workflow says: - the host is the connection's own host: a workflow gives a path, never a URL, so it can't choose where to go; - the address is resolved once and checked before connecting, and that same address is used (no DNS rebinding); loopback, link-local (cloud metadata 169.254.169.254), unspecified and multicast are always refused; private ranges only when an admin allowed them on the connection (internal APIs); - the certificate is checked (pinned fingerprint or a trusted CA) before any credential is written; - redirects are never followed; time, response size and request body are limited.

*333 lines · tests: [integrations.test.ts](../../server/src/execution/integrations.test.ts)*

- `ApiError` (class)
- `addressProblem(ip, allowPrivate)`: Why an address may not be used, or null.
- `pathProblem(path)`: A path a workflow may ask for: relative, no scheme, no "..", no "//", no control characters.
- `headerProblem(name, value)`
- `fullPath(c, path, query)`
- `apiCall(c, r)`
- Types: `Auth`, `ApiConnection`, `ApiRequest`, `ApiResponse`

### [integrations.ts](../../server/src/execution/integrations.ts)

Integration packages (Workflow Studio U6, docs/automation/workflow-studio.md). A package describes a system's API as data: how to authenticate, and its operations (method, path, typed parameters, how to read the answer). An admin imports it, a SOC lead or admin who didn't import it approves it, and each operation becomes a node. No engine change per system. Operations that may change the system are refused (ADR-0009 class 3).

*239 lines · tests: [integrations.test.ts](../../server/src/execution/integrations.test.ts)*

- `opClass(o)`: Only POST can be declared read-only (a search API that takes its query in the body). PUT, PATCH and DELETE are never reads, whatever the package says.
- `validateManifest(raw)`
- `buildRequest(o, given)`: Builds the request from an operation and the values a workflow gave. Path values are one safe segment each.
- Types: `PackageParam`, `Operation`, `Manifest`

### [inventory.ts](../../server/src/execution/inventory.ts)

Reads servers, bindings and execution connections, and works out each server's access (access.ts).

*67 lines · tables: `connections`, `customers`, `execution_bindings`, `server_access_checks`, `servers` · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `execConnections()`
- `bindings()`
- `serversWithAccess(id)`
- Types: `ServerView`

### [packages.controller.ts](../../server/src/execution/packages.controller.ts)

Integration packages (Workflow Studio U6). An admin imports a package; a SOC lead or admin who didn't import it approves it (decision 2026-11-08). Approving a version replaces the version approved before. Every change is audited.

*196 lines · tables: `integration_packages`, `users` · no unit test of its own*

- `IntegrationPackagesController` (class)

### [rules.controller.ts](../../server/src/execution/rules.controller.ts)

Allowed commands (Workflow Studio U4). Anyone who builds workflows proposes a rule; a SOC lead or admin who did not write it approves it (decision 2026-11-08). Only approved rules let a command run. Every change is audited.

*164 lines · tables: `command_rules`, `users` · no unit test of its own*

- `CommandRulesController` (class)

### [run.ts](../../server/src/execution/run.ts)

Remote commands (Workflow Studio U4): the access check of one server, and running one allowed command on it. Order of checks for every command: remote commands switched on → the target is a registered server → a route works (binding, connection check, the server's own check) → the command matches an approved rule → one command per server at a time → the adapter runs it → an audit record with what ran, where and the output's hash.

*357 lines · tables: `command_rules`, `connections`, `secrets`, `server_access_checks` · tests: [operations.test.ts](../../server/src/operations/operations.test.ts)*

- `execConnection(id)`
- `execDoctor(id)`: Connection-level check (Setup › Connections › Test). SSH has no server here, so it checks the key and the user; every server is then checked on its own.
- `pinOf(serverId, connId)`
- `checkAccess(server, route)`: Checks one server through one connection. Never runs anything but `uname -s`.
- `trustHostKey(serverId, connId, fp, userId)`: An admin trusts the host key the server presented at its last check (it must be exactly that one).
- `approvedRules()`
- `runCommand(req)`
- Types: `RunRequest`

### [servers.controller.ts](../../server/src/execution/servers.controller.ts)

Servers & access (Workflow Studio U3). Servers are registered by a SOC lead or admin; which execution connection reaches them (bindings) is set by an admin, like connections themselves. Every change is audited.

*461 lines · tables: `aws_account_owners`, `aws_resources`, `baseline_items`, `connections`, `customers`, `enrollments`, `execution_bindings`, `server_capabilities`, `servers`, `users` · no unit test of its own*

- `ServersController` (class)
- `ExecutionBindingsController` (class)

### [ssm-documents.ts](../../server/src/execution/ssm-documents.ts)

OpsX's own SSM Command documents and how the Connection Doctor recognises them (pure). Each one runs exactly one fixed program with an anchored argument pattern; OpsX never uses AWS-RunShellScript. The Doctor checks the document the connection is configured with, and says which role it plays, so a reader connection never needs rights on the diagnostic document (or the other way round).

*150 lines · tests: [ssm-documents.test.ts](../../server/src/execution/ssm-documents.test.ts), [connect.test.ts](../../server/src/onboarding/connect.test.ts)*

- `KNOWN_DOCUMENTS`
- `DOCUMENT_NAMES`
- `knownDocument(name)`
- `repeatProblem(pattern)`: Repeat counts above 1,000 are rejected by AWS (the SSM agent validates with Go's regexp).
- `inspectDocument(name, content)`: What a document is and whether it's safe for its role. `name` is the configured document name.
- Types: `DocKind`, `KnownDocument`, `Inspection`

### [status.ts](../../server/src/execution/status.ts)

What OpsX knows about a server right now, as separate answers: is it powered on, can OpsX reach it, and when did that last work. Each comes from evidence (AWS's own state, Systems Manager's agent, a real SSH sign-in with the pinned key), with its time. An unreachable server is never called stopped: only AWS can say that it is.

*149 lines · tables: `aws_resources`, `connections`, `execution_bindings`, `recovery_agents`, `server_file_access`, `server_status`, `servers` · tests: [status.test.ts](../../server/src/execution/status.test.ts), [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `POWER_FRESH_MIN`: AWS is read every few minutes; an older answer is not today's power state.
- `REACH_FRESH_MIN`: Checked every 5 minutes; three missed rounds and the answer is Unknown.
- `statusOf(r, now)`: Pure: the two answers from what is stored.
- `serverStatuses()`
- `checkServers()`: One round over every server OpsX has a way into. Systems Manager is asked once per account and Region, about all of its servers; an SSH server gets a sign-in with its own key and `uname -s`, through one of OpsX's restricted users.
- Types: `Power`, `Reach`, `ServerStatus`, `StatusRow`

### [tunnel.ts](../../server/src/execution/tunnel.ts)

Reading a Splunk through the SSH route of its own server (ADR-0021), so port 8089 needn't be open on the network. The server's authorized_keys allows this key one forward: 127.0.0.1:<that port>. Splunk's pinned certificate is still checked inside the tunnel. One SSH connection per server is shared and closed after a minute without use.

*89 lines · tables: `servers` · tests: [tunnel.test.ts](../../server/src/execution/tunnel.test.ts)*

- `tunnelOf(settings)`
- `forward(key, target, port)`: A stream to 127.0.0.1:port on that server. `key` names the SSH connection that may be shared.
- `viaOf(settings, port)`: How to reach a Splunk whose connection says it's read through SSH. Undefined: directly.
- Types: `Tunnel`


## onboarding

Add connection: one command that connects an AWS account or a server.

### [aws-account.ts](../../server/src/onboarding/aws-account.ts)

Connecting an AWS account (ADR-0018). A connection session (session.ts) starts this when the script it gave out reports an account; from there OpsX connects, checks and starts reading by itself.

*211 lines · tables: `aws_account_customers`, `aws_accounts`, `aws_billing`, `aws_coverage`, `aws_refresh_requests`, `connections`, `secrets` · no unit test of its own*

- `accountOf(e)`
- `regionsOf(e)`
- `serversRole(account)`
- `ownRole(region)`: The IAM role OpsX runs as, or null when this machine has none.
- `assumable(account, role, region)`
- `ensureChannel(e, account, region, document)`: One SSM connection per document and Region, shared by every server of the account.
- `awsAccount`

### [aws-kit.ts](../../server/src/onboarding/aws-kit.ts)

The one connection command (ADR-0021), and the IAM roles its script creates in an AWS account (ADR-0018). Pure. OpsX never holds administrator rights: the script (deploy/connect/connect.py) runs with the person's own sign-in. Agents are installed by SSM documents whose content is fixed when the administrator creates them: OpsX may only start them, on instances tagged opsx-enroll=allowed, and has no right to change a document.

*310 lines · tests: [connect.test.ts](../../server/src/onboarding/connect.test.ts)*

- `instanceTag()`: The same for this OpsX on every run, so running the script again updates instead of duplicating.
- `externalId()`
- `ENROLL_TAG`
- `roleNames(tag)`
- `reportName(tag)`: Where the script writes its progress: names and states, never a secret.
- `SERVER_DOCS`: Per capability: the document OpsX talks to, and the one that installs what it needs.
- `READ_CAPS`: Read-only server capabilities; service control (status and logs, and start, stop and restart as approved operations), which the person running the script allows; and configuration changes (a separate yes there and in OpsX).
- `CHANGE_CAPS`
- `serverCaps(control, commands)`
- `parseInstall(stdout)`
- `TEMPLATE_TAG`: In the bundle the template carries these; the script fills in its own OpsX's values (deploy/connect/connect.py).
- `TEMPLATE_EXT`
- `iamTemplate(tag, ext)`: The IAM part as a CloudFormation template: reviewable, repeatable, removable. The same for every account.
- `MANAGED_TIERS`: The tiers OpsX sets up by itself. Building new infrastructure needs a deploy role too and stays a set-up by hand.
- `manageStack(tag)`
- `manageTemplate(tag, ext)`: The roles OpsX changes AWS with, apart from every reading role: one per tier, only in the given Regions, only for OpsX's own role with its external id. The same template for every account; the connection script and Cloud › Accounts use it.
- `manageCommand(c)`: The one command that gives OpsX its management roles in an account it reads already (AWS CloudShell, an administrator's own sign-in). It shows what it makes and asks; nothing that exists is replaced, and an earlier stack is updated in place.
- `COMMAND_LIMIT`: AWS CloudShell takes at most 65,412 characters as one command (AWS's quotas page).
- `COMMAND_HOURS`
- `KNOWN_SERVERS`
- `TOKEN_SECONDS`: Who may report for a session (ADR-0024): a code derived from the master key, the session and the time the command was copied. It is in the command only; OpsX keeps the time and derives the code again. The script must start within an hour.
- `enrollToken(session, iat)`
- `macOf(token, text)`
- `verified(text, mac, tokens)`: The text if one of these codes signed it (hex MAC of the text), else null.
- `offlineParts(c, iat)`: The whole bundle inside the commands, for places without internet. Too large for one paste, so two lines, each within CloudShell's limit.
- `offlineCommand(c, iat)`: Both parts, one per line (pasting this whole text in a terminal runs them in order).
- `releaseReady(r)`
- `shortCommand(c, iat, r)`: The short command (ADR-0024): downloads the bundle published for this OpsX version, checks its SHA-256 and its RSA signature (key pinned here by its SHA-256) before anything of it runs, then unpacks it like the offline command. Python's standard library only.
- `readReport(text)`: Reads the progress parameter. It comes from outside, so every field is checked; null = not a report of this script.
- Types: `ServerCapability`, `ManagedTier`, `CommandInput`, `KnownServer`, `Release`, `ReportServer`, `Report`

### [confirm.ts](../../server/src/onboarding/confirm.ts)

Sensitive onboarding steps ask for the person's password again. A wrong one is audited.

*13 lines · no unit test of its own*

- `confirm(req, b, what)`

### [connect-bundle.ts](../../server/src/onboarding/connect-bundle.ts)

GENERATED by deploy/connect/bundle.py (deploy/splunk-control/bundle.sh) from deploy/connect/connect.py and the agents. Do not edit. connect.test.ts fails when this copy and those files differ. xz, then Python's base85: no quotes in it.

*5 lines · no unit test of its own*

- `CONNECT_PAYLOAD`
- `CONNECT_CONTENT`: SHA-256 of the files in it: the published bundle must hold exactly these (connect-release.ts).

### [connect-release.ts](../../server/src/onboarding/connect-release.ts)

GENERATED by deploy/connect/publish.py when a bundle is published to the public opsx-connect repository. Do not edit. null: nothing published for this version yet, so OpsX offers the offline command only.

*9 lines · no unit test of its own*

- `CONNECT_RELEASE`

### [disconnect.ts](../../server/src/onboarding/disconnect.ts)

Disconnect an environment (ADR-0022): everything one connection made in OpsX, removed together. `planOf` says what goes, what stays and what stands in the way; `removePlanned` does exactly that, in one transaction. Nothing runs on a server, in Splunk or in AWS. Only what Add connection made itself is removed: never something made by hand, never something another server still uses. The audit log, the Activity Log, finished operations and closed issues always stay.

*231 lines · tables: `aws_accounts`, `aws_change_connections`, `connections`, `enrollments`, `execution_bindings`, `issues`, `operation_policies`, `operations`, `recovery_agents`, `recovery_plans`, `secrets`, `server_access_checks`, `server_capabilities`, `server_file_access`, `servers`, `splunk_config_access`, `splunk_controls`, `splunk_search_access` · no unit test of its own*

- `planHash(p)`: What the person saw. Anything that changed since gives another one, and nothing is removed.
- `planOf(c, start)`
- `disconnectNow(req, b, start, what)`: Disconnect: the password, then the same list as the person saw, then everything in one transaction. Used by Add connection and by Connections › Manage.
- `removePlanned(c, p)`: Removes exactly the plan. The caller checked the password, the plan's hash and that no step is running.
- `closeSessions(c)`: A session whose connections were all cancelled has nothing left to follow: it ends, and its key is deleted.
- Types: `Plan`, `Start`

### [environments.controller.ts](../../server/src/onboarding/environments.controller.ts)

Connections › Manage (ADR-0023): environments, their capabilities and owner, and Disconnect for any registered server, also one set up by hand. Adding rights to change Splunk stays with Add connection (password, second person in production).

*153 lines · tables: `connections`, `enrollment_steps`, `enrollments`, `execution_bindings`, `operations`, `recovery_agents`, `server_capabilities`, `server_file_access`, `servers`, `splunk_config_access` · no unit test of its own*

- `EnvironmentsController` (class)

### [environments.ts](../../server/src/onboarding/environments.ts)

Connections › Manage (ADR-0023): every technical connection under the server or account it belongs to. `group` is pure: it only sorts what the tables already say, so nothing is stored twice. A connection is in "unused" only when nothing at all points at it; that is where an orphan shows up, with a Delete.

*132 lines · tables: `aws_accounts`, `aws_billing`, `aws_change_connections`, `connections`, `customers`, `enrollments`, `execution_bindings`, `operation_policies`, `recovery_agents`, `server_capabilities`, `server_file_access`, `servers`, `splunk_config_access`, `splunk_controls` · tests: [environments.test.ts](../../server/src/onboarding/environments.test.ts)*

- `CAP_LABEL`
- `group(r)`
- `loadRows(allowed)`
- Types: `ConnRow`, `ServerRow`, `CapRow`, `EnrollRow`, `Rows`, `Capability`, `Environment`

### [onboarding.controller.ts](../../server/src/onboarding/onboarding.controller.ts)

Add connection (ADR-0021). Home: /connect. One button, one command. Engineers, SOC leads and admins see progress; admins start and answer. Letting OpsX change Splunk asks for the admin's password, and in production for a second person. Nothing here holds AWS administrator rights or a Splunk admin password.

*294 lines · tables: `aws_accounts`, `connections`, `customers`, `enrollment_steps`, `enrollments`, `secrets`, `users` · no unit test of its own*

- `OnboardingController` (class)

### [owner.ts](../../server/src/onboarding/owner.ts)

Who an environment belongs to (ADR-0023): an existing customer, a new one, or shared. One place for the onboarding step and for Connections › Manage, so the server, its Splunk and its enrollment never disagree.

*52 lines · tables: `connections`, `customers`, `enrollments`, `server_capabilities`, `servers` · no unit test of its own*

- `resolveOwner(c, b)`: { shared: true } | { customerId } | { newCustomer: "Aster" }. A new customer starts in "onboarding": no alerts until go-live.
- `setOwner(c, serverId, customer)`: Gives a server, the SIEM connections that belong to it and its enrollments to one customer. Returns what moved.
- Types: `OwnerInput`, `Owner`

### [registry.ts](../../server/src/onboarding/registry.ts)

Environment adapters (ADR-0021). People never choose one: the connection script finds out where it runs and a session starts the fitting ones. Azure, Google Cloud, Splunk Cloud and Microsoft Sentinel aren't built; the script and the page say so instead of listing empty entries.

*10 lines · tests: [onboarding.test.ts](../../server/src/onboarding/onboarding.test.ts), [workflows.test.ts](../../server/src/workflows/workflows.test.ts)*

- `ADAPTERS`
- `adapterOf(id)`

### [runner.ts](../../server/src/onboarding/runner.ts)

Runs enrollments (ADR-0018) inside the operator process. One runner holds an enrollment at a time (a lease in the database). If OpsX stops in the middle, the lease runs out and the step is started again: every step looks before it acts, so that never creates anything twice.

*93 lines · tables: `enrollment_steps`, `enrollments` · tests: [searches.test.ts](../../server/src/assurance/searches.test.ts), [studio.test.ts](../../server/src/search-studio/studio.test.ts)*

- `enrollmentOf(id)`
- `onboardingTick()`: Called by the operator on every tick. Never throws; a paused OpsX starts nothing.
- Types: `StoredStep`

### [servers.ts](../../server/src/onboarding/servers.ts)

Enrolling one Linux server (ADR-0018, ADR-0021), by one of two routes: - linux_ssm: a server of a connected AWS account. No command on it: OpsX starts the installer documents the account's administrator created. - linux_ssh: any other server. The connection script installed the agents and an SSH route that can only run them. The checks, the Splunk link and monitoring are the same. Started by a connection session (session.ts).

*607 lines · tables: `aws_resources`, `baseline_items`, `command_rules`, `connections`, `customers`, `enrollments`, `execution_bindings`, `operation_policies`, `recovery_agents`, `secrets`, `server_access_checks`, `server_file_access`, `servers`, `splunk_config_access`, `splunk_controls` · no unit test of its own*

- `keysOf(e)`
- `commandKeys(e)`: A session's keys for its command. An unreadable SSH key (see newSshKey) is replaced here: no command was ever made with it, so nothing outside OpsX knows it. The other key, the session and everything else stay. Returns whether it was replaced.
- `linkedInstances()`: EC2 instances whose Splunk OpsX holds a connection for (made by Add connection).
- `keyFp(publicLine)`: First 16 characters of an SSH public key's SHA-256 fingerprint (base64), as the script reads it from authorized_keys.
- `knownServers()`: The servers OpsX connected, for the connection command: a run of the script on one of them updates and repairs instead of asking again (connect.py update_server). Newest first.
- `addRequestRule(splunkId, name, by)`: Start, stop and restart of this one Splunk may be requested by engineers and up; another person approves each one.
- `linuxSsm`
- `linuxSsh`

### [session.ts](../../server/src/onboarding/session.ts)

One connection session (ADR-0021): the person clicks Add connection, copies one command and runs it. The session waits for what the script reports, starts an enrollment for everything it found (the AWS account, each server, its Splunk) and follows them. It decides nothing about health and connects nothing itself. How OpsX hears from the script: in AWS it reads one SSM parameter through the role the script created, so nothing has to reach OpsX from outside. Elsewhere the person pastes one line.

*247 lines · tables: `enrollment_steps`, `enrollments` · tests: [security.test.ts](../../server/src/security/security.test.ts)*

- `childrenOf(ids)`
- `tokensOf(e, started)`: The enrollment codes of the commands copied for this session (ADR-0024). Before the script was first heard from, only codes younger than an hour count (plus 10 minutes for slow clocks); after that, the session's lifetime decides.
- `session`
- Types: `Child`

### [splunk-link.ts](../../server/src/onboarding/splunk-link.ts)

A session's keys, and reading what the connection script leaves for OpsX (ADR-0018, ADR-0021). Splunk's admin password never reaches OpsX: deploy/splunk-control/splunklink.py uses it on the Splunk server and keeps the read-only user's token there, encrypted for this session's key only. Pure.

*140 lines · tests: [tunnel.test.ts](../../server/src/execution/tunnel.test.ts), [connect.test.ts](../../server/src/onboarding/connect.test.ts), [onboarding.test.ts](../../server/src/onboarding/onboarding.test.ts)*

- `LINK_MARK`
- `HOST_MARK`
- `sshKeyOk(privateKey)`: Whether the SSH library can read this private key back and use it.
- `newSshKey(make)`: ssh2 1.17.0 drops leading zero bytes of the ed25519 public key when it writes the key, so about 1 in 256 can't be read back ("Malformed OpenSSH private key"). Only a key that was read back and signed with is used.
- `newSessionKeys()`
- `publicOf(privatePem)`
- `sshPublicOf(privateKey)`
- `linkCommand(publicPem, session)`: The command for the Splunk sign-in, on a server that has OpsX's Splunk tools.
- `readLink(line, privatePem, session)`: Reads the encrypted answer. Throws a plain reason for anything that isn't this session's.
- `readAnswer(line, session, tokens)`
- Types: `SessionKeys`, `SplunkLink`, `HostAnswer`, `Answer`

### [state.ts](../../server/src/onboarding/state.ts)

Universal onboarding, the pure part: the stages, what a step may answer, and how an enrollment's state follows from its steps. The runner (runner.ts) only stores what these functions decide.

*74 lines · tests: [onboarding.test.ts](../../server/src/onboarding/onboarding.test.ts)*

- `STAGES`
- `MAX_ATTEMPTS`
- `CHECK_MS`: How often a step waiting for a person is checked again.
- `retryMs(attempt)`: Back-off between automatic attempts: 5 s, 15 s, 45 s, 2 min.
- `afterStep(row, r)`: The step's next row state. A retry past the limit is a failure with its last reason, never a success.
- `nextStep(steps)`: The first step still to do, in order. Nothing after a step that waits or failed runs.
- `enrollmentState(steps)`: What the whole enrollment is, from its steps. `active` needs at least one step that really worked.
- `summaryOf(steps)`: "4 of 5 capabilities": an enrollment is never a plain green tick when a part isn't available.
- `childPast(child, stages)`: A child's part of a session's stage is over: every such step is settled, or the child itself has ended.
- Types: `Stage`, `StepState`, `EnrollmentState`, `Help`, `StepResult`, `StepRow`

### [steps.ts](../../server/src/onboarding/steps.ts)

Creates missing step rows and leaves existing ones alone, so a repeated run continues where it was.

*14 lines · tables: `enrollment_steps` · no unit test of its own*

- `ensureSteps(e)`

### [types.ts](../../server/src/onboarding/types.ts)

*50 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts), [exposure.test.ts](../../server/src/aws/exposure.test.ts)*

- Types: `Enrollment`, `CapabilitySpec`, `StepSpec`, `OnboardingAdapter`


## operations

The operations engine: the only code that changes infrastructure.

### [actions-modify.ts](../../server/src/operations/actions-modify.ts)

The "modify" tier: change the shape of existing resources. Nothing here creates or deletes a resource.

*524 lines · no unit test of its own*

- `isWorld(cidr)`
- `ruleOf(input)`
- `sameRule(a, b)`
- `MODIFY_ACTIONS`

### [actions-recovery.ts](../../server/src/operations/actions-recovery.ts)

Machine images, restore tests, copies to another Region and sharing with another account. A backup that completed is not a recovery that was verified: the restore test is what proves a snapshot can be used.

*395 lines · no unit test of its own*

- `RECOVERY_ACTIONS`

### [actions-stack.ts](../../server/src/operations/actions-stack.ts)

Templates, cloning and recovery deploy through CloudFormation, in two operations: a change set (AWS lists exactly what would be created or changed; nothing changes) and its execution (approved separately). Stack names start with opsx- so the change role can be limited to them. CloudFormation acts with a separate deploy role (iam:PassRole).

*239 lines · no unit test of its own*

- `STACK_NAME`
- `PURPOSES`
- `STACK_ACTIONS`

### [aws-port.ts](../../server/src/operations/aws-port.ts)

The real port: reads with the account's read-only monitoring credentials, writes with the change role (assumed with its external ID, session opsx-op-<number>, so CloudTrail links each call to its operation). Writes are sent once: retries are decided per action by the operator.

*514 lines · no unit test of its own*

- `flatRules(perms)`: Each IP permission flattened to one rule per range, so a rule is compared exactly.
- `ec2Port(readAuth, region, change, sessionName)`
- Types: `ChangeRole`

### [catalog.ts](../../server/src/operations/catalog.ts)

Operation catalog (ADR-0010 rule 2). Every supported action is one typed entry: inputs, preconditions, risk, the IAM actions its change role needs, how its result is read back, and a cost note. There is no generic API call. Reads go through the read-only monitoring credentials; only `execute` uses the change role.

*437 lines · tests: [operations.test.ts](../../server/src/operations/operations.test.ts), [phases.test.ts](../../server/src/operations/phases.test.ts)*

- `ACTIONS`
- `ACTION`
- `tierActions(tier)`: IAM actions a change role of this tier needs (generated, like the read-only policy).
- `environmentOf(tags)`: Environment from the resource's own tags (Environment / Env, any case).
- `riskFor(a, tags, input)`: Production resources are one risk level higher than the action's own risk.
- `tierPolicy(tier, regions, account)`: The change role's permissions policy for one tier: generated from the catalog, limited to the account's Regions. Deletion is allowed only on test volumes OpsX tagged; CloudFormation only on opsx-* stacks, acting through a separate deploy role.
- `DEPLOY_ROLE`: The role CloudFormation itself uses to build what OpsX templates contain (VPC, subnets, routes, security groups, instances, volumes), including what a rollback needs to delete. Nothing else: no IAM, no other services.
- `deployRolePolicies(account)`

### [cloud.controller.ts](../../server/src/operations/cloud.controller.ts)

Templates & Migration and Backup & Recovery (Cloud Operations Phases 3–5). Everything here reads or plans; every step that changes AWS is an operation (/api/aws/operations) with its own preview, policy, approval and audit.

*383 lines · tables: `aws_accounts`, `aws_resources`, `clone_plans`, `infra_templates`, `operations`, `users` · no unit test of its own*

- `TemplatesController` (class)

### [manage.ts](../../server/src/operations/manage.ts)

Management roles of an AWS account (ADR-0027): from read-only to approved changes without pasting anything. The roles are made by the administrator's own sign-in (one command, or the connection script); OpsX knows their names and its external id, so it finds them by itself, proves what they allow with DryRun calls, and lets changes be requested, never run unasked.

*128 lines · tables: `aws_accounts`, `aws_change_connections`, `aws_resources`, `connections`, `operation_policies`, `secrets` · no unit test of its own*

- `testChangeRole(id)`: Signs in with a change role and asks AWS (DryRun: nothing happens) whether it may do each routine action. Stores the answer.
- `addChangeRole(accountRef, account, tier, role, by)`: Registers a change role; the role ARN and external id are stored sealed. Throws 23505 when the account has this tier.
- `enableManagement(accountRef, by)`: Looks for OpsX's management roles in an account and puts the ones that answer to use. Safe to repeat; asks AWS, changes nothing there.
- Types: `RoleCheck`, `RoleTest`, `ManageResult`

### [operations.controller.ts](../../server/src/operations/operations.controller.ts)

AWS Control Center API (ADR-0010). Every operation goes through here — the web UI, opsxctl and later workflow nodes — with the same catalog, policy, approval and audit. Nothing here calls a write API: the operator process executes queued operations.

*858 lines · tables: `aws_accounts`, `aws_change_connections`, `connections`, `customers`, `infra_templates`, `operation_approvals`, `operation_policies`, `operation_settings`, `operations`, `secrets`, `users` · no unit test of its own*

- `OperationsController` (class)

### [override.ts](../../server/src/operations/override.ts)

Admin Override (ADR-0013): an admin authorizes their OWN operation, only in permitted non-production environments, never for critical risk, recorded as an override (not an approval). The database trigger checks the same rules.

*72 lines · tables: `operation_settings` · tests: [override.test.ts](../../server/src/operations/override.test.ts)*

- `OVERRIDABLE`: Environments an admin may ever permit. Production is not one of them.
- `overrideEnvironments()`
- `normalizeEnv(e)`: One spelling per environment: prod/prd → production; unknown/empty → null.
- `operationEnvironment(o)`: The target's environment as OpsX knows it now (AWS tag, Splunk control set-up, Search studio access).
- `overrideProblem(c)`: Why an Admin Override isn't possible here (null = it is).
- `MIN_REASON`
- Types: `OverrideTarget`, `OverrideCase`

### [planning.ts](../../server/src/operations/planning.ts)

Pure planning logic for cloning, disaster recovery readiness and portability. Nothing here acts: every executable step is an operation that goes through the catalog, policy and approval.

*284 lines · tests: [phases.test.ts](../../server/src/operations/phases.test.ts)*

- `clonePlan(o)`
- `PROVIDERS`
- `assess(rows, to)`
- Types: `CloneStep`, `Provider`, `Portability`

### [policy.ts](../../server/src/operations/policy.ts)

Operation policy (ADR-0010 rule 3): authorization and approval are separate answers. No matching rule = denied; deny beats approve beats allow. Whatever the rules say, high risk needs one approver and critical two.

*143 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts), [policy.test.ts](../../server/src/aws/policy.test.ts), [operations.test.ts](../../server/src/operations/operations.test.ts), [phases.test.ts](../../server/src/operations/phases.test.ts), [splunk-control.test.ts](../../server/src/operations/splunk-control.test.ts)*

- `matches(r, c)`
- `ALWAYS_APPROVE`: Actions that always need an approver, whatever the rules say (owner's decisions, 26 Nov 2026, OPEN_ISSUES Q7, Q8). Tags decide which customer a resource belongs to and which operation policies apply.
- `decide(rules, c)`
- `SELF_REFUSED`: OpsX never stops, reboots or resizes the instance it runs on.
- `SELF_REASON`
- `unavailable(a, c)`: Why an action can't be requested now, in the words every page shows, or null. What a person can't change here comes first (OpsX's own server, paused, no connection, policy), the resource's state last.
- Types: `PolicyRule`, `PolicyContext`, `Decision`

### [run.ts](../../server/src/operations/run.ts)

One operation, from precheck to verified result (ADR-0010 rule 4). The API accepting a request is never success: success is the read-back showing the expected state. When it can't be known whether AWS acted, the result is "unknown", never a guess.

*208 lines · tests: [operations.test.ts](../../server/src/operations/operations.test.ts)*

- `refused(e)`: A 4xx answer means AWS refused the request: nothing happened. No answer or a 5xx: AWS may or may not have acted.
- `errText(e)`
- `runOperation(op, d)`
- `verifyOperation(op, d, result, sinceMs)`: Also used to resume after an operator restart.
- Types: `OpRow`, `Final`, `Outcome`, `Deps`

### [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts)

Splunk Control Center API. Home: the Splunk environment page (/infrastructure/:id › Control). Reading the last known state: everyone signed in. Reading live (status, logs): engineers and up, audited, because it runs the wrapper on the server. Start, stop, restart: requested here as operations, decided in the same approval queue as AWS operations (POST /api/aws/operations/:id/approve), executed only by the operator process. Set-up (which server and control connection): admins.

*323 lines · tables: `change_requests`, `connections`, `operation_approvals`, `operations`, `servers`, `situations`, `splunk_controls`, `users` · no unit test of its own*

- `SplunkControlController` (class)

### [splunk-control.ts](../../server/src/operations/splunk-control.ts)

Splunk Control Center. Start, stop and restart of a self-hosted Splunk instance are operations like AWS ones (same table, policy, approvals, operator, audit); this file is what is Splunk-specific: the fixed wrapper requests, reading the service state, the precondition and plan, and deciding from what OpsX observes whether it worked. OpsX sends the wrapper one word; how Splunk runs (Docker, systemd, CLI) is the server's own setting.

*465 lines · tables: `aws_accounts`, `connections`, `customers`, `servers`, `splunk_controls` · tests: [operations.test.ts](../../server/src/operations/operations.test.ts), [splunk-control.test.ts](../../server/src/operations/splunk-control.test.ts)*

- `SPLUNK_ACTIONS`
- `SPLUNK_ACTION`
- `SPLUNK_RESOURCE`
- `ENVIRONMENTS`
- `splunkRisk(a, env)`: Production is one risk level higher (restart and stop become critical: two approvers).
- `isCloud(host)`: Splunk Cloud has no service control: the provider runs the service.
- `parseStatus(stdout)`: The wrapper's `status` answer, or null when the output isn't the wrapper's (wrong document, wrong user, old copy).
- `parseLogs(stdout, max)`: splunkd.log lines, newest last, with the level splunkd wrote (FATAL/ERROR, WARN, INFO).
- `requestFor(verb, lines)`: The wrapper's request words for an action: one fixed word, quoted by commandLine().
- `preconditionOf(a, s, f)`: Why the action can't be requested now, or null.
- `planOf(a, s, f)`
- `verdictOf(a, before, after, rest, sentAtMs)`: Did it work, from what OpsX observed (never from the command's own answer)? A restart needs evidence that the service really restarted: a start time after the request, or a new process id.
- `timeoutOutcome(a, last, note, minutes)`: When the wait ends without the expected state: failed when it clearly didn't happen, unknown otherwise.
- `changeProblem(a, env, change)`: Production stop and restart need an approved or scheduled change request.
- `confirmProblem(a, server, typed)`: The requester types the server's name for a stop or restart (wrong-target protection).
- `serviceHash(s)`
- `pinnedTarget(c)`: What an approval covers: this server, through this channel, in this environment.
- `targetMoved(input, c)`: Why the operator must not run: the admin set-up changed after the request (another server, channel or environment).
- `controlOf(splunkId)`
- `isSelf(c)`: Is this server the machine OpsX runs on (its instance role identity ends with the instance id, or a loopback)?
- `factsOf(c)`
- `runWrapper(c, argv, timeoutMs, maxBytes)`: Runs one wrapper request through the control connection (one command per server at a time, like every command).
- `readRest(splunkId)`: Splunk's own answer over REST (read-only connector): health and version.
- `readService(c)`
- `readLive(c)`: Service state + REST answer, both at once; stored as the last known status.
- `runSplunkOperation(op, d)`
- `verifySplunkOperation(op, d, result, sentAtMs, before)`: Also used to resume after an operator restart (then `before` is what was stored).
- Types: `ServiceState`, `ServiceStatus`, `RestStatus`, `SplunkActionId`, `SplunkActionDef`, `LogLine`, `ControlFacts`, `Verdict`, `Control`, `SplunkDeps`, `SplunkOpRow`

### [splunkctl-bundle.ts](../../server/src/operations/splunkctl-bundle.ts)

GENERATED by deploy/splunk-control/bundle.sh from deploy/splunk-control/{opsx-splunkctl,install.sh} and deploy/splunk-config/{opsx-splunkconf,splunkconf.py,opsx-splunkconf-apply}. Do not edit. splunkctl-bundle.test.ts fails when this copy and those files differ.

*17 lines · tests: [splunkctl-bundle.test.ts](../../server/src/operations/splunkctl-bundle.test.ts), [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts)*

- `WRAPPER`
- `INSTALLER`
- `CONF_READER`
- `CONF_HELPER`
- `CONF_APPLY`
- `FS_READER`: Server file reader (ADR-0015): deploy/server-files/{opsx-fsread,fsread.py,install.sh}.
- `FS_HELPER`
- `FS_INSTALLER`
- `REC_AGENT`: Recovery agent (ADR-0016): deploy/recovery/{opsx-recover,recover.py,install.sh}.
- `REC_HELPER`
- `REC_INSTALLER`
- `REC_RESTORE`

### [splunkctl-install.ts](../../server/src/operations/splunkctl-install.ts)

The one command an admin pastes on a Splunk server to set up OpsX service control (ADR-0011) and, optionally, the read-only configuration reader (ADR-0014). Plain text, not encoded, so whoever pastes it can read every line: it writes the files to /root/opsx-setup (root only), checks their SHA-256, then runs the installer, which detects how Splunk runs, writes the settings and checks each program. It never starts, stops or restarts Splunk.

*83 lines · tests: [splunkctl-bundle.test.ts](../../server/src/operations/splunkctl-bundle.test.ts)*

- `installProblem(o)`: What's wrong with the options (null = fine); each value ends up as one single-quoted argument.
- `wrapperSha256()`
- `installCommand(o)`
- Types: `InstallOptions`

### [store.ts](../../server/src/operations/store.ts)

Database reads shared by the API and the operator process.

*182 lines · tables: `aws_account_owners`, `aws_accounts`, `aws_change_connections`, `aws_customer_tag_rules`, `aws_resource_links`, `aws_resources`, `connections`, `customers`, `operation_policies`, `operation_settings`, `secrets`, `servers` · tests: [operations.test.ts](../../server/src/operations/operations.test.ts)*

- `targetRow(rowId)`: The resource and whose it is, by the same rule as its page: a policy for a customer covers what the page says is theirs.
- `changeConnections(accountRef)`
- `changeRole(accountRef, tier)`: The role ARN and external ID, decrypted only where an AWS call is made.
- `policies()`
- `paused()`
- `portFor(accountRef, region, change, sessionName)`: Read-only port (preview) or read + change role (operator).
- `ownInstances(identity, noted)`: The instance OpsX itself runs on, from two independent sources: the session name of the account's identity when OpsX reads the account with its instance role (.../i-0123…), and what opsxctl noted from the instance's own metadata.
- `isOwnInstance(t)`
- `impactOf(t)`
- Types: `TargetRow`, `ChangeConn`, `Impact`

### [templates.ts](../../server/src/operations/templates.ts)

Infrastructure templates: a CloudFormation template generated from what OpsX discovered in one VPC. Pure. Templates recreate infrastructure; backups preserve data; cloning combines both. What can't be expressed safely is listed as a manual step, never guessed. No secret values: no user data, passwords or keys are read.

*377 lines · tests: [phases.test.ts](../../server/src/operations/phases.test.ts)*

- `MAX_TEMPLATE_BYTES`
- `buildTemplate(vpcId, all, sourceRegion)`
- `diffTemplates(a, b)`: What differs between two versions, resource by resource.
- Types: `Row`, `Manual`, `Built`

### [types.ts](../../server/src/operations/types.ts)

Types shared by every catalog action (catalog.ts assembles them). See ADR-0010 rule 2.

*241 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts), [exposure.test.ts](../../server/src/aws/exposure.test.ts)*

- `TIERS`
- `stateHash(live)`
- `MINUTE`
- `onlyKeys(input, keys)`: Input checking helpers: every key must be known, every value typed.
- `REGION`
- `ACCOUNT`
- `gone(what)`
- Types: `Risk`, `Tier`, `Target`, `InstanceLive`, `VolumeLive`, `SnapshotLive`, `ImageLive`, `SgRule`, `StackLive`, `ChangeSetLive`, `Ec2Port`, `Change`, `Plan`, `Verify`, `Live`, `Input`, `Field`, `ActionDef`


## recovery

Recovery & Portability: discovery, backups to S3 with Restic, schedules, verification, upkeep.

### [backup.ts](../../server/src/recovery/backup.ts)

Backups in S3 (ADR-0016 amendment 4, ADR-0026): one Restic repository per target (or OpsX itself). OpsX makes it (maintainer role), keeps its password sealed and escrows it in the bucket for the recovery keys (escrow/<customer>/<server>/<app>.age), hands the agent a one-hour writer session for one backup, and does the upkeep itself: statistics, checks, forget and prune. Backup data never passes through OpsX; reads for verification and downloads come from S3 on request.

*497 lines · tables: `backup_repos`, `backup_storage`, `backup_storage_samples`, `opsx_installation`, `recovery_jobs`, `recovery_keys`, `recovery_packages`, `servers` · tests: [backup.test.ts](../../server/src/recovery/backup.test.ts), [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `NO_CUSTOMER`
- `PRICE_GB_MONTH`: S3 Standard, first 50 TB per month (eu-north-1 and us-east-1; check AWS's price page for another Region).
- `appSlug(key)`: A stable folder name for an application key ("splunk:/opt/splunk" → "splunk-opt-splunk-1a2b3c4d").
- `scopeOf(r)`: The S3 folder of a repository: a server's (its id) or OpsX's own (its installation id).
- `installationId()`: This OpsX installation's id (the folder of its own backups).
- `selfRepo(st)`: OpsX's own repository (database, deployment, manifests), made on first use.
- `explainRestic(text)`: Restic's errors in plain words, with what to do (ADR-0026 §10). The raw lines stay with it.
- `backupStorage()`: The backup bucket once its real test passed (else null: S3 backups wait for a working storage).
- `repoFor(serverId, appKey, st)`: The repository of one application on one server, made on first use (customer from the server, fixed from then on).
- `upkeepFor(r, st)`: An upkeep session for one repository only (and its escrowed password): never the whole bucket.
- `ensureRepo(r, st)`: Makes the repository (once) and keeps its escrowed password current with the recovery keys.
- `escrowText(st, key, text)`: Any secret text, encrypted to the active recovery keys and put under escrow/ (OpsX's master key, for example).
- `measureRepo(r, st, m)`: The real size of a repository in S3, what is billed: every version of its objects (with versioning on, a replaced or deleted object is kept 30 days as an older version), not an estimate.
- `writerSession(r, st)`: A one-hour writer session for this application only (the agent gets it sealed to its own key; renewed while it runs).
- `repoPassword(r)`
- `repoOf(id)`
- `resticFor(arch)`: The pinned Restic release for a server's architecture (the agent checks the SHA-256 before using it).
- `readerOf(r, st)`
- `forgetBackup(repoId, jobId)`: Forgets every snapshot of one backup (by its job tag); the data goes at the next prune. Maintainer only.
- `verifyBackup(pkgId)`: Checks a backup in S3 with a retrieval (read-only) session: database dumps and documents up to 1 GiB are read back and their SHA-256 compared.
- `verifyInBackground(pkgId, by)`
- `dumpFile(pkgId, name)`: One file of a backup, streamed from S3 (a download): the response gets restic's stdout.
- `retrievalScript(pkgId, os)`: A command that fetches one backup onto another machine straight from S3 (Linux or Windows): pinned Restic, a one-hour read-only session for this application, then each file restored and its SHA-256 checked. Installs nothing else.
- `retrievalText(os, name, indexFiles, env, expiration)`: The retrieval command's text (pure, so it can be tested): pinned Restic, the session, each file restored and checked.
- `busyRepo(id)`: A backup is writing to this repository now (upkeep waits: a check or prune then would only see half-written data).
- `maintainOne()`: Upkeep, one repository per call (the worker calls it): S3 size and a structure check daily, a prune after a forget. Repositories with a backup running are skipped until it ends.
- `forgetOrphans(r, url, pw, m, region)`: Snapshots no backup needs: what a failed or cancelled run had already sent (it never became a backup, and a retry makes its own), and what is left of a deleted backup. Forgotten so the next prune frees their data.
- `maintainRepo(repo, st)`: Prune (when something was forgotten), check, S3 size and Restic statistics for one repository, now.
- `usage()`: Storage use. Measured: the bytes S3 holds for the repositories (object sizes, what is billed). Estimated: the monthly storage price for those bytes (S3 Standard; requests and data transfer not included).
- Types: `RepoRow`

### [channel.ts](../../server/src/recovery/channel.ts)

Recovery agent (ADR-0016): reaching /usr/local/bin/opsx-recover on a registered Linux server through its own connection (SSM document OpsX-RecoveryExport, or SSH user opsx-recover). One request per server at a time. Only metadata and status travel here; package data never does.

*86 lines · tables: `connections`, `recovery_agents`, `servers` · tests: [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts), [change.test.ts](../../server/src/splunk-config/change.test.ts), [protocol.test.ts](../../server/src/splunk-config/protocol.test.ts)*

- `REC_DOCUMENT`
- `REC_USER`
- `agentOf(serverId)`
- `agentConnectionProblem(c)`: Why this connection can't be the recovery channel (null = fine): only its own document or user.
- `runAgent(a, verb, args, timeoutMs)`
- Types: `RecoveryAgent`

### [discovery.ts](../../server/src/recovery/discovery.ts)

Discovery (ADR-0016, ADR-0026 §1): the agent lists and measures; OpsX fetches the inventory in pages and checks its SHA-256. It runs when someone asks and on its own (continuous discovery): every server with an agent is discovered again after OPSX_DISCOVERY_HOURS (default 24), one at a time. What appeared or disappeared since the last discovery is recorded; policies with a wider scope take new eligible targets at their next run.

*78 lines · tables: `recovery_agents`, `servers` · tests: [baseline.test.ts](../../server/src/assurance/baseline.test.ts), [logtypes.test.ts](../../server/src/assurance/logtypes.test.ts), [discovery.test.ts](../../server/src/aws/discovery.test.ts)*

- `targetChanges(before, after)`: Target keys added and removed between two inventories (for the change log and "new since last discovery").
- `runDiscovery(a, actor, ip)`
- `claimDiscovery(serverId, by)`: Claims a server's discovery (false when one runs already).
- `discoverDue()`: The worker: the server whose discovery is oldest (or never ran), when due. One at a time.

### [environment.controller.ts](../../server/src/recovery/environment.controller.ts)

Recovery support routes (ADR-0026): discover everything now, OpsX's own backup now, and the program signatures an admin adds so OpsX recognises what it finds. The workspace itself is workspace.controller.ts. Every change is audited.

*91 lines · tables: `recovery_signatures` · no unit test of its own*

- `RecoveryEnvironmentController` (class)

### [exports.controller.ts](../../server/src/recovery/exports.controller.ts)

Application backups to S3 (ADR-0016 amendment 4): backups, history, keys and backup policies. Home: Infrastructure › Recovery. One backup = one application, straight from its server to S3 with Restic. Backups are started in workspace.controller.ts (ADR-0026 amendment 1, decision 3): an engineer's "Back up now" and saved schedules start at once, secrets need a SOC lead or admin with their password, and a backup that needs downtime is not started. This controller lists jobs and keeps approve/reject for a job that still waits for a decision (a SOC lead or admin other than the requester; Admin Override only for an admin's own low or medium backup in a permitted non-production environment).

*523 lines · tables: `backup_policies`, `recovery_agents`, `recovery_jobs`, `recovery_keys`, `recovery_packages`, `recovery_stores`, `recovery_tests`, `servers`, `users` · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `partsThatCount(cs)`: The parts that decide a backup's status: the system settings next to an application are extra; a backup of the system settings alone is decided by them.
- `packageStatus(p)`: Verified = the agent's completeness checks all passed and OpsX re-read every file against the signed index (L1). A package in a server folder can't be re-read by OpsX: complete at most. Older packages have no completeness record.
- `SCOPE(col, n)`: Customer isolation: a user limited to some customers sees only their servers' jobs and backups (never OpsX's own).
- `scopeParam(req)`
- `jobList(customers, o)`: Backup requests, newest first: every open one, then finished ones (`recentOnly`: of the last two days).
- `resultsOf(p)`: The six results of a backup (ADR-0026 §5), each on its own: the run finished; the data is stored (in S3); it is complete (every part the plan named, with the reason for each missing one); its integrity is verified (read back, SHA-256).
- `passwordOk(req, b)`
- `planFor(serverId, options, role)`: What a backup of one target would do on a server (the plan) and what blocks it, for "Back up now" and schedules.
- `RecoveryExportsController` (class)
- `RecoveryTransferController` (class): Downloads by a one-use link (10 minutes): a file of a backup in S3, or an older package in OpsX's volume.

### [install.ts](../../server/src/recovery/install.ts)

The one command an admin pastes on a Linux server to set up the OpsX recovery agent (ADR-0016). Plain text, so it can be read before pasting: it writes the three files to /root/opsx-recover-setup, checks their SHA-256 and runs the installer, which installs the agent, writes /etc/opsx/recovery.conf and checks that the agent refuses everything else.

*58 lines · tests: [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts)*

- `recInstallProblem(o)`
- `recInstallCommand(o)`
- Types: `RecInstallOptions`

### [jobs.ts](../../server/src/recovery/jobs.ts)

Backup jobs (ADR-0016 amendment 4): after an approval, OpsX signs a plan, hands it to the agent in chunks and starts it; the worker then polls the agent every 15 s, renews its S3 session before it ends, and records the result. The plan's secrets (a one-hour writer session for one application, the repository's password) are encrypted to the server's own key, so the command channel and its history hold ciphertext only. Every state change is audited.

*283 lines · tables: `backup_policies`, `recovery_agents`, `recovery_jobs`, `recovery_keys`, `recovery_packages`, `recovery_stores` · no unit test of its own*

- `jobOf(id)`
- `setJob(id, fields)`
- `planChunks(job, plan)`: Splits a signed plan into the agent's prepare calls (each argument stays under the channel's 6,000 characters).
- `sealKeyOf(a)`: The server's own public key (agent 0.4.1+), asked again once when OpsX's copy has none.
- `recipients()`: Active recovery keys (public only). At least one primary is required: each repository's password is escrowed to them.
- `startExport(jobId)`: Called once a backup job is approved (Back up now, a schedule, or a decision): repository → sealed plan → agent → start.
- `renewSession(j, a)`: A new one-hour session for a running or resumed backup, sealed to the server's key and signed by OpsX.
- `continueJob(j, a)`: Resumes an interrupted backup: a fresh session, then the agent goes on (parts already in S3 aren't sent again).
- `pollJob(jobId)`: One look at a running job on its agent (the worker calls this every 15 s).
- `notifyProblem(text)`: Failure notices: the audit log always, email to leads and admins when a sender is set up (never with secrets).
- `applyPolicyRetention(policyId, serverId, targetKey)`: A policy keeps its newest `keep_last` usable backups (complete and verified); older ones in S3 are forgotten (their data goes at the next prune). The last usable backup is never removed, whatever newer runs did. Held ones never.
- `expirePackages()`: Older temporary packages in OpsX's volume (simple exports before S3) are deleted once they expire. Held ones never.
- `recheckIntegrity(limit)`: Older packages in OpsX's volume: their files still match the index (every 24 h).
- Types: `JobRow`

### [manifest.ts](../../server/src/recovery/manifest.ts)

Environment manifest (ADR-0026 §9): everything a move to another provider needs, in one document. It references the backups that hold each part by repository and snapshot (no data is copied again), describes servers, disks, network and cloud resources as reference, lists what isn't included and why, and gives per-part restore steps. Pure: the caller passes the facts. OpsX prepares; engineers move and restore.

*148 lines · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `buildManifest(m)`
- Types: `ManifestInput`, `ManifestBody`

### [obsolete.ts](../../server/src/recovery/obsolete.ts)

Repositories no longer used (ADR-0026 amendment 3): their item isn't in the server's newest discovery any more (a folder now inside another saved folder, an application removed). They are listed with the item that holds their files now. An admin may retire one, and only after OpsX has proved, from Restic's own listings, that every file of its newest backup is in a newer complete, checked backup of that item. Then its snapshots are forgotten and pruned; the repository row stays as history. Nothing here runs by itself.

*107 lines · tables: `backup_repos`, `recovery_agents`, `recovery_custom_paths`, `recovery_packages`, `servers` · no unit test of its own*

- `obsoleteRepos()`
- `retireRepo(id, by)`: Retires an obsolete repository once its files are proven to be in a newer backup of the item holding them.
- Types: `Obsolete`

### [pick.ts](../../server/src/recovery/pick.ts)

Which backup of each selected item Retrieve fetches (ADR-0026): the newest usable one (complete and checked), else the newest; what has none, may not be read by this role, or was left out of its backups (secrets) is named with the reason.

*51 lines · tables: `recovery_agents`, `recovery_jobs`, `recovery_packages` · no unit test of its own*

- `pickPackages(sel, who)`
- Types: `IndexFile`, `Picked`, `NotSaved`

### [planner.ts](../../server/src/recovery/planner.ts)

Recovery planner (ADR-0016, pure): a server's discovered inventory + the engineer's choices → what an export will do. Deterministic and unit-tested; the agent runs exactly the components listed here. No AI anywhere in the decision.

*327 lines · tests: [backup.test.ts](../../server/src/recovery/backup.test.ts), [environment.test.ts](../../server/src/recovery/environment.test.ts), [planner.test.ts](../../server/src/recovery/planner.test.ts)*

- `BACKUP_TYPES`
- `LINUX_PATHS`
- `appKey(a)`: One stable key per application in an inventory: "splunk:/opt/splunk", "postgresql:/var/lib/postgresql/16/main", "opsx:deploy".
- `appsOf(inv)`: The applications a server can back up one by one: each discovered application (one in a container is part of the Docker application) plus Docker itself when it is reachable. Same keys as appKey, so planExport({apps:[key]}) fits.
- `bindsOf(containers)`
- `OPSX_AGENT`: The recovery agent's own home, state and settings: OpsX's plumbing, never offered as data to back up.
- `targetsOf(inv, custom)`: Everything on one server that can be backed up on its own (a backup target): recognised applications, Docker as a whole, each compose project, each container outside a project, and folders (discovery's candidates, custom services' folders, unrecognised…
- `planExport(inv, o)`
- `outOfScope(p, scope)`: Paths in a plan that fall outside the agent's own scope (recovery.conf ROOTS/DENY as last reported by `info`).
- Types: `SplunkMode`, `BackupType`, `ExportOptions`, `ComponentPlan`, `Preview`, `AppSummary`

### [policies.ts](../../server/src/recovery/policies.ts)

Backup policies (ADR-0026 §4, §6): when a policy runs (time zones, days, intervals), what its scope covers in the newest discoveries, and which old backups retention may remove. Pure and unit-tested; the worker does the rest.

*229 lines · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `groupOf(s)`: The server's group in the tree: its customer, else what its tags say (internal, shared), else unassigned.
- `eligibleTargets(inv, custom)`: Targets a whole server contributes when it is ticked: everything that can be saved, folders included. A database in a container goes with its project; OpsX's own install is OpsX itself; "all of Docker" is its projects one by one.
- `expandSelection(sel, servers)`: What a selection covers now.
- `parseSchedule(v)`: A schedule from user input, or a plain reason why not.
- `zonedTime(y, m, d, h, mi, tz)`: The instant a wall-clock time in a time zone happens (DST: a skipped time runs an hour later, a repeated one once).
- `everyHoursOf(s)`: Hours between runs, for "is the newest backup too old?" (daily = 24, weekly = 168 / days, monthly ≈ 744 / days).
- `nextRun(s, after, lastRun)`: The first run strictly after `after`. Interval schedules count from the last run (or now).
- `expandScope(scope, servers)`: What a policy covers now: its scope against the newest discoveries. Levels above "target" take every recognised application, each compose project and stand-alone container and the system settings (folders only if asked).
- `retentionVictims(pkgs, keepLast)`: Which backups retention may remove (newest first in, ids out). Only complete and verified backups count as usable; a backup is removed only when `keepLast` usable ones newer than it exist, so the last usable backup is never removed, whatever happened to newer…
- Types: `ScheduleKind`, `Schedule`, `ScopeLevel`, `PolicyScope`, `Selection`, `ScopeServer`, `ScopeTarget`

### [policy-run.ts](../../server/src/recovery/policy-run.ts)

Running backup policies (ADR-0026 §4): each run expands the policy's scope against the newest discoveries and queues one job per target under the schedule, approved by the person who saved it. Secrets go in only when a SOC lead or admin authorised them for that schedule; a target that needs downtime is skipped, never queued. The queue starts jobs one per server and at most OPSX_BACKUP_CONCURRENCY at once. Failed runs are retried (an interrupted one resumes) up to the policy's limit; then a notice goes out. Retention keeps the last usable backup.

*168 lines · tables: `backup_policies`, `recovery_agents`, `recovery_custom_paths`, `recovery_jobs`, `recovery_packages`, `servers` · no unit test of its own*

- `CONCURRENCY`
- `scopeServers(customers)`: Servers a policy may reach (agents set up, not deleted), with their newest discovery.
- `runPolicy(p, by)`: One run of a policy now: queue its targets. by = the user who asked, or "schedule".
- `runDuePolicies()`: Due policies (the worker, every cycle).
- `startQueued()`: Starts queued (approved) jobs: one per server, at most CONCURRENCY at once, oldest first.
- `retryOrNotify()`: Retries a policy's failed run (or resumes an interrupted one) up to its limit, then notifies once.
- `retentionSweep()`: Retention for every policy's targets (hourly): after verification has had time to finish.
- Types: `PolicyRow`

### [protocol.ts](../../server/src/recovery/protocol.ts)

Recovery agent (ADR-0016), the pure part: how OpsX talks to /usr/local/bin/opsx-recover on a server (one verb + one base64url JSON argument; one compressed JSON answer), how the paged full inventory is put back together and checked, and the short view of a discovery that lists show.

*117 lines · tests: [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts), [change.test.ts](../../server/src/splunk-config/change.test.ts), [protocol.test.ts](../../server/src/splunk-config/protocol.test.ts)*

- `RC_VERBS`
- `RC_MARK`
- `MAX_INVENTORY_PAGES`
- `RecoveryError` (class)
- `rcRequestArgv(verb, args)`
- `decodeAgent(r)`: The agent's answer, or a RecoveryError that says plainly what went wrong.
- `assembleInventory(pages, sha256)`: Joins the inventory pages in order, checks the SHA-256 the discovery reported and returns the full inventory.
- `briefOf(summary)`: The short view a list shows: what the server is, what runs on it, how big, and what discovery couldn't see.
- Types: `RcVerb`, `RcErrorCode`, `InventoryPage`

### [recovery.controller.ts](../../server/src/recovery/recovery.controller.ts)

Environment Recovery API (ADR-0016). Home: Infrastructure › Recovery & Portability (/recovery). P6.2: the recovery agent's set-up and discovery (what is on a server, where, how big, what couldn't be read). Read-only towards the server: discovery lists and measures; nothing is exported yet. Set-up (which connection, who may view): admins. Viewing and running a discovery: the roles an admin allowed per server (engineer, SOC lead, admin; never viewers). Every set-up change, check and discovery is audited.

*217 lines · tables: `connections`, `customers`, `recovery_agents`, `servers` · no unit test of its own*

- `EnvironmentRecoveryController` (class)

### [resources.ts](../../server/src/recovery/resources.ts)

Environment resources (ADR-0026 §1): every server's discovered inventory turned into one flat list of resources, each with what it is, where it runs, what it depends on, where its data and settings are, its size, how it can be backed up, whether it is protected (from real backups only) and what a move needs. Pure and unit-tested; no AI. Anything not recognised is still listed, with its limits. "Protected" needs a complete, verified backup under an active policy.

*345 lines · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `protectionOf(st, now, check)`: Protection from real results only. A target with no backup is unprotected; failed or incomplete ones say so; one complete and verified backup without an active policy is "at risk" (nothing keeps it fresh); too old is "at risk".
- `resourcesOf(srv, inv, sigs, status, now)`: All resources of one server. `status(key)` gives a target's backup record; `sigs` is the signature catalog.
- Types: `ResourceKind`, `Protection`, `Resource`, `TargetStatus`, `ServerFacts`

### [retire-exports.ts](../../server/src/recovery/retire-exports.ts)

Export to S3 was removed (ADR-0026 amendment 3): Retrieve is the portability path. Once after the update, the worker removes what exports left in the bucket: unfinished uploads under exports/ are aborted and every object there deleted, with OpsX's upkeep role narrowed to exports/ only (repos/ and escrow/ are out of its reach in that session). If the role no longer reaches exports/ (the connection command already updated the bucket), the bucket's own lifecycle rule removes exports/ within a day. Done once; recorded in opsx_installation.exports_retired_at.

*71 lines · tables: `opsx_installation` · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `exportsCleanupPolicy(st)`: A session that can only list and remove what is under exports/.
- `retireExports()`

### [retrieval.ts](../../server/src/recovery/retrieval.ts)

Retrieval of saved content (ADR-0026 amendment 1): one command for another machine that fetches any selection (an item, an application, a server, a customer, everything) straight from S3. It downloads the pinned Restic (SHA-256 checked), uses a one-hour read-only session per saved item, restores each item into its own folder (dumps checked by SHA-256, folders with restic's own --verify) and writes RETRIEVAL.md: what was saved, when, what is incomplete or not saved and why, and where each server's description (SERVER.md) is. Run again to continue an interrupted retrieval.

*98 lines · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `retrievalDoc(items, notSaved, at, bucket)`: RETRIEVAL.md: plain facts from what OpsX recorded; nothing guessed.
- `retrievalScript(os, items, doc, expires)`
- Types: `RetrievalFile`, `RetrievalItem`, `NotSaved`

### [s3.ts](../../server/src/recovery/s3.ts)

Backup storage on S3 (ADR-0016 amendment 4). OpsX never holds permanent keys: its own role (the default chain, on EC2 the instance role) assumes one of three roles that the connection command makes (stack OpsX-Backup-Storage, deploy/aws/backup-storage.yaml), for at most one hour (role chaining). Writer and reader sessions carry customer + server tags (the role allows only that folder) and a session policy that narrows them to one application. The maintainer is OpsX's own upkeep: init, prune, check, usage.

*169 lines · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts), [s3.test.ts](../../server/src/recovery/s3.test.ts)*

- `RESTIC_VERSION`
- `RESTIC_SHA256`: SHA-256 of the official release files (github.com/restic/restic/releases, SHA256SUMS of v0.19.1).
- `RESTIC`
- `BUCKET`
- `REGION`
- `roleArn(st, r)`
- `stsClient(region, credentials)`
- `s3Client(region, credentials, followRegionRedirects)`
- `repoPrefix(s)`
- `repoUrl(st, s)`: Restic's address of one application's repository.
- `sealFor(spkiB64, value)`: A secret for one agent only: JSON encrypted to the server's own RSA key (the agent made it and reported its public half in `info`), RSA-OAEP with SHA-256, in chunks the key can hold. The command channel (SSM history) sees ciphertext only.
- `sessionPolicy(st, role, s)`: Narrows a writer or reader session to one application's repository.
- `maintainerPolicy(st, prefixes)`: Narrows an upkeep (maintainer) session to the folders one task needs: a repository and its escrowed password. A leaked session can't reach any other repository; permanent deletion of object versions is refused by the bucket policy.
- `whoAmI(region)`: OpsX's own AWS identity (default chain).
- `assume(st, role, tags, policy)`: One short session in a backup role. tags: the customer + server it may reach (writer and reader need them). policy: a session policy that narrows it further (null = the role's own limits).
- `resticStream(args, repo, password, creds, region)`: restic with its stdout as a stream (dump to a hash or a download).
- `restic(args, repo, password, creds, region, timeoutMs)`: Runs restic and collects its output (capped).
- `backupSummary(out)`: restic backup --json: the summary line (data_added = new bytes stored before packing).
- `isDenied(text)`: True when a failure was S3 or STS saying no (and not, say, a network error).
- Types: `BackupRole`, `Storage`, `Scope`, `Creds`, `ResticRun`

### [self.ts](../../server/src/recovery/self.ts)

OpsX protects itself (ADR-0026 §8) without an agent: the worker dumps OpsX's own database (pg_dump, consistent) and a description of the deployment straight into OpsX's own Restic repository (repos/<nil customer>/<installation id>/ opsx-self/), and escrows the master key for the recovery keys (escrow/<nil>/<installation id>/opsx-master-key.age). With the bucket and a recovery key alone, a new OpsX can be rebuilt (docs/operations/recovery.md › Rebuild OpsX).

*203 lines · tables: `aws_resources`, `backup_policies`, `backup_repos`, `backup_storage`, `customers`, `recovery_jobs`, `recovery_keys`, `recovery_packages`, `servers` · no unit test of its own*

- `runSelfBackup(policyId, by)`: One OpsX self-backup now (the worker or "Run now"). Returns the backup's id.

### [signatures.ts](../../server/src/recovery/signatures.ts)

Signature catalog (ADR-0026 §2): how OpsX recognises a program it finds running, and what a safe backup of it is. Recognition is data: these built-in entries plus the ones an admin adds (recovery_signatures). Applications with their own capture in the agent (Splunk, PostgreSQL, MySQL/MariaDB, Wazuh, OpsX, Docker) are recognised by the agent itself.

*88 lines · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `BUILTIN_SIGNATURES`
- `customSignature(row)`: A signature as stored (admin-added), with regexes checked so one bad entry can't break discovery.
- `validRegex(s)`
- `recognise(sigs, what)`: The first signature that matches (admin-added ones first, so they can refine a built-in one).
- Types: `SignatureMethod`, `SignatureCategory`, `Signature`

### [status.ts](../../server/src/recovery/status.ts)

What OpsX knows about each saved item (ADR-0026 amendment 1): its newest backup, its newest usable one, its newest failure, whether it is being saved now, and the schedules that cover it. Read once per page load.

*107 lines · tables: `recovery_jobs`, `recovery_packages`, `recovery_signatures` · tests: [status.test.ts](../../server/src/execution/status.test.ts), [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `OPSX_SERVER`
- `tkey(serverId, key)`
- `signatures()`: Built-in plus admin-added signatures (bad ones are skipped, never fatal).
- `itemStatuses(policies, servers)`: Each item's record, keyed "<server>|<key>" ("opsx|opsx:self" for OpsX itself).
- `simpleStatus(st, now)`: One plain status per item, for the tree. The details stay available underneath.
- Types: `ItemStatus`, `Simple`

### [storage-test.ts](../../server/src/recovery/storage-test.ts)

The real test of the backup storage: every check runs against AWS, and a check is "ok" only when AWS answered as expected. "Denied" checks pass only on an AccessDenied answer, never on any other error. Test data lives under two fixed test ids (never a real customer); the first repository stays for the owner's check without OpsX, until removed.

*264 lines · tests: [s3.test.ts](../../server/src/recovery/s3.test.ts)*

- `TEST_A`
- `TEST_B`
- `deletePrefix(st, c, prefix)`: Deletes every object under a prefix (maintainer only). Returns how many.
- `removeTestData(st)`: Removes everything the test made: both test customers' folders and the probe/ folder.
- `runStorageTest(st)`: Runs every check; an unexpected error ends the test but keeps the checks done so far.
- `BUNZIP(from, to)`: Unpacks restic's .bz2 with bunzip2, or with Python's own bz2 where bunzip2 isn't installed.
- `recoveryCommand(repo, password)`: The owner's check without OpsX: in CloudShell, with their own AWS sign-in, read the test repository.
- Types: `Check`, `TestResult`

### [storage.controller.ts](../../server/src/recovery/storage.controller.ts)

Backup storage (ADR-0016 amendment 4): the S3 bucket, found roles, and its real test. Home: Recovery › Advanced. An admin sets it once (bucket name only; account and region are found) and tests it; everyone else reads the result.

*278 lines · tables: `backup_policies`, `backup_repos`, `backup_storage`, `backup_storage_samples`, `customers`, `recovery_packages`, `servers` · no unit test of its own*

- `storageParam()`: The bucket OpsX uses, for the connection command (it then doesn't ask again).
- `registerStorage(bucket, region, by)`: The connection command set up a backup bucket (ADR-0016 amendment 4): OpsX registers it and tests it. Only a bucket in OpsX's own account (its roles live there). Nothing happens when that bucket is registered already and its test passed or runs.
- `BackupStorageController` (class)

### [store.ts](../../server/src/recovery/store.ts)

Stores (ADR-0016). Backups go to S3 (amendment 4): OpsX makes that store itself (builtin 's3') and tells every agent the one bucket it may send to. Packages made before S3 may still sit in OpsX's own volume (kind "opsx"): they stay listed, downloadable and checked until they expire or are deleted; nothing new is written there.

*70 lines · tables: `backup_storage`, `recovery_stores` · tests: [operations.test.ts](../../server/src/operations/operations.test.ts)*

- `STORE_DIR`
- `isPackageName(n)`
- `isPackageFile(n)`
- `packagePath(pkg, name)`
- `fileHash(path)`
- `checkIntegrity(pkg, index)`: An older package in OpsX's volume: every file of its index present with its size and SHA-256.
- `removePackage(pkg)`
- `signingKeySpki()`: OpsX's public signing key as the agent's recovery.conf wants it (base64 of the SPKI DER).
- `ensureS3Store(bucket)`: The S3 store of the backup bucket, made by OpsX itself (one row, builtin 's3', renamed when the bucket changes).
- `storeSpecs()`: Where every agent may send backups (recovery.conf STORES): the backup bucket, once OpsX has one.

### [tick.ts](../../server/src/recovery/tick.ts)

The worker's part of recovery (ADR-0016, ADR-0026): follow running jobs, run due backup policies, start queued jobs (one per server, a few at once), retry failed policy runs, keep retention, re-check older packages, upkeep in S3.

*41 lines · tables: `recovery_jobs` · no unit test of its own*

- `recoveryTick()`

### [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts)

The Recovery workspace (ADR-0026 amendment 1). Home: Infrastructure › Recovery & Portability. Discover → Select → Save → Schedule → Monitor → Retrieve: the environment as a tree, "Back up now" and "Save schedule" on what is ticked, progress and status per item, and retrieval of any selection. Routine backups within an engineer's authorised scope need no separate approval; secrets need a SOC lead or admin once (with their password); downtime is never scheduled; retrieval and deletion need a SOC lead or admin and the password again. Every action is audited.

*327 lines · tables: `backup_policies`, `backup_repos`, `backup_storage`, `customers`, `recovery_agents`, `recovery_custom_paths`, `recovery_jobs`, `recovery_keys`, `servers`, `users` · no unit test of its own*

- `LATEST_AGENT`
- `parseSelection(v)`: A selection from the page, checked: ids are UUIDs, keys are short, groups are known names.
- `RecoveryWorkspaceController` (class)

### [workspace.ts](../../server/src/recovery/workspace.ts)

The Recovery workspace (ADR-0026 amendment 1), pure: the environment as a tree an engineer ticks. Groups (each customer, internal, shared, unassigned) → servers → categories (applications, databases, configurations, containers and volumes, files and directories) → items. An item is something saved on its own (a backup target); each has one plain status, with details underneath. What can't be saved as files, and secrets, are listed too, with the reason. Nothing is hidden.

*122 lines · tests: [environment.test.ts](../../server/src/recovery/environment.test.ts)*

- `CATEGORIES`
- `categoryOf(key, adapter)`
- `groupLabel(g, customers)`
- `buildWorkspace(i)`
- `opsxItem(st, stored, now)`: OpsX itself, as an item of the internal group.
- Types: `Category`, `WsItem`, `WsOther`, `WsServer`, `WsInput`


## search-studio

Search Studio: SPL library, parameters, macros, runs on many Splunks.

### [runner.ts](../../server/src/search-studio/runner.ts)

Runs one search on one Splunk (ADR-0012): expand macros with this Splunk's own definitions → Splunk parser + allow-list → role limits → async job → poll → results. Every outcome is written to the run row; "done" only when Splunk said so.

*135 lines · tests: [searches.test.ts](../../server/src/assurance/searches.test.ts), [studio.test.ts](../../server/src/search-studio/studio.test.ts)*

- `runOne(row, conn, role, d)`
- Types: `RunRow`, `RunPatch`, `RunnerDeps`

### [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts)

Splunk Search Studio API. Home: Search (/splunk/search). Viewing the library: everyone signed in. Running: engineers and up, and only on a Splunk whose access lets your role (splunk_search_access.run_roles, empty by default). Approving a library version: SOC leads and admins, never the author of that version. Macro changes: operations (same approval queue as AWS and Splunk service actions).

*711 lines · tables: `change_requests`, `connections`, `customers`, `operations`, `secrets`, `situations`, `spl_runs`, `spl_search_versions`, `spl_searches`, `splunk_search_access`, `users` · no unit test of its own*

- `SearchStudioController` (class)
- `macroCtx(a, role, m)`

### [splunk-jobs.ts](../../server/src/search-studio/splunk-jobs.ts)

Splunk REST calls for Search Studio (ADR-0012, endpoints verified against the Splunk 9.4 REST reference). All with the connection's read-only token except the macro writes, which only the operator makes (splunk-macro.ts). Writes and job creation never retry: a retry after a timeout could run the same search or change twice.

*121 lines · tests: [studio.test.ts](../../server/src/search-studio/studio.test.ts)*

- `readMacros(t)`
- `readMacro(t, owner, app, stanza)`: One macro stanza in its own namespace, or null when it doesn't exist (404).
- `createJob(t, spl, earliest, latest, maxRows, maxSeconds)`: Starts an asynchronous search job (exec_mode=normal); Splunk enforces max_time and max_count itself.
- `parseJob(body)`
- `jobStatus(t, sid)`
- `jobResults(t, sid, count)`: The job's results: the v2 endpoint, or v1 on Splunk older than 9.0.1 (404).
- `cancelJob(t, sid)`: Stops the job and deletes its results on Splunk (control action=cancel).
- `writeMacro(t, owner, app, stanza, fields, create)`: Creates or updates a macro stanza with the macro-change token (operator only).
- Types: `JobStatus`

### [splunk-macro.ts](../../server/src/search-studio/splunk-macro.ts)

Native Splunk macro changes as operations (ADR-0012): same table, policy, approvals, operator and audit as AWS and Splunk service actions. Preview pins the stanza's state; the operator re-reads it with the macro-change token, refuses if it moved, writes, then reads it back with the read-only token. Only a read-back that matches is "succeeded".

*266 lines · tables: `secrets`, `splunk_search_access` · tests: [operations.test.ts](../../server/src/operations/operations.test.ts), [studio.test.ts](../../server/src/search-studio/studio.test.ts)*

- `MACRO_ACTIONS`
- `MACRO_ACTION`
- `MACRO_RESOURCE`
- `isMacroAction(a)`
- `macroRisk(a, env)`
- `macroChangeOf(a, b)`: Reads and checks the request body; returns the change or a sentence saying what's wrong.
- `macroStateHash(m)`: The current state an approval covers: the stanza's hash, or "absent" for a create.
- `macroPrecondition(a, current, change)`: Why this change can't be requested against what Splunk has now (null = fine).
- `desiredFields(a, c)`: The keys OpsX writes to the stanza.
- `macroDiff(a, current, c)`: What changes, field by field, for the preview and the approvers.
- `matches(a, m, c)`: Does what Splunk shows now match what was asked?
- `macroAccessOf(connectionId)`
- `changeOfInput(input)`
- `runMacroOperation(op, d)`
- `verifyMacroOperation(op, d)`: After a crash while verifying: read back only, never write again.
- Types: `MacroActionId`, `MacroActionDef`, `MacroChange`, `MacroAccess`, `MacroOpRow`, `MacroDeps`

### [studio.ts](../../server/src/search-studio/studio.ts)

Splunk Search Studio: the pure rules. Parameters and their safe substitution, Splunk macro parsing and expansion (OpsX expands macros itself, per target, so what runs is exactly what was checked), and the role limits. No I/O here: everything is tested in studio.test.ts.

*386 lines · tests: [studio.test.ts](../../server/src/search-studio/studio.test.ts)*

- `StudioError` (class)
- `parseParams(raw)`: Validates parameter definitions from the editor; throws StudioError with a sentence the user can act on.
- `placeholders(spl)`: Every {{name}} used in the SPL, in order of first use.
- `templateProblems(spl, params)`: What's wrong with a template: placeholders that aren't declared (blocking) and declared ones never used (warning).
- `valueProblem(p, v)`
- `quoteSpl(v)`: A text value as one quoted SPL string: it can't close the quote or start a new command.
- `render(spl, params, raw)`: The SPL with every parameter replaced by its checked value. Throws StudioError on a missing or bad value.
- `splitArgs(v)`
- `stanzaParts(stanza)`
- `macroHash(m)`: The fields that make a macro what it is, hashed: same hash = same behaviour.
- `parseMacros(body)`: `GET /servicesNS/-/-/configs/conf-macros?output_mode=json` → macros, or null when the answer isn't that shape.
- `macroCalls(spl)`: Backtick macro calls outside double quotes (Splunk doesn't expand inside quoted values).
- `parseCall(inner)`: `name` or `name(a, "b, c", k=v)`: the name and its arguments, split on commas outside quotes and brackets.
- `expandMacros(spl, macros)`: Expands every macro (recursively, cycles and depth refused). Returns the SPL to run and the macros it used.
- `HEAVY_COMMANDS`: Read-only but expensive: allowed for SOC leads and admins, not engineers (role policy on top of the allow-list).
- `isLead(role)`
- `heavyProblem(commands, role)`
- `maxWindowHours(role)`
- `LIMITS`
- `fitRows(rows, maxRows, maxBytes)`: Keeps the first rows that fit in the byte budget.
- `fieldsOf(rows, given)`: The columns to show: Splunk's own field list when it sent one, else the keys seen; internal fields hidden but _time.
- Types: `ParamType`, `ParamDef`, `MacroDef`, `UsedMacro`


## security

Secret encryption, password hashing and proof signatures.

### [password.ts](../../server/src/security/password.ts)

Password hashing with scrypt, the password rules and temporary passwords.

*51 lines · tests: [security.test.ts](../../server/src/security/security.test.ts)*

- `MIN_PASSWORD_LENGTH`
- `hashPassword(password)`: Format: scrypt$N$r$p$salt$hash (base64)
- `verifyPassword(password, stored)`
- `passwordProblem(password)`
- `temporaryPassword()`

### [proof-signing.ts](../../server/src/security/proof-signing.ts)

Ed25519 signatures for evidence (delivery proofs). The private key is derived from the master key (deploy/.env, outside the database) with HKDF, so someone who can only change the database cannot re-sign an altered proof. Anyone with the public key can verify a proof with standard tools (OpenSSL 3: pkeyutl -verify -rawin).

*83 lines · tests: [proof-signing.test.ts](../../server/src/security/proof-signing.test.ts)*

- `signProof(payload, rawKey)`
- `verifyProof(payload, signature, rawKey)`
- `proofPublicKey(rawKey)`

### [secretbox.ts](../../server/src/security/secretbox.ts)

AES-256-GCM. Format: v1:<iv>:<tag>:<ciphertext> (base64 parts).

*38 lines · tests: [security.test.ts](../../server/src/security/security.test.ts)*

- `seal(plaintext, rawKey)`
- `open(sealed, rawKey)`


## server-files

The read-only file explorer for any registered server.

### [channel.ts](../../server/src/server-files/channel.ts)

Server File Explorer (ADR-0015): reaching the read-only file reader on any registered Linux server through its own connection (SSM document OpsX-FileRead or SSH user opsx-fsread). At most two reads per server at a time.

*87 lines · tables: `connections`, `server_file_access`, `servers` · tests: [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts), [change.test.ts](../../server/src/splunk-config/change.test.ts), [protocol.test.ts](../../server/src/splunk-config/protocol.test.ts)*

- `FS_DOCUMENT`
- `FS_USER`
- `fileAccessOf(serverId)`
- `fsConnectionProblem(c)`: Why this connection can't be the file channel (null = fine): only its own document or user.
- `runFs(a, verb, args, timeoutMs)`
- Types: `FileAccess`

### [install.ts](../../server/src/server-files/install.ts)

The one command an admin pastes on any Linux server to set up the OpsX file reader (ADR-0015). Plain text, so it can be read before pasting: it writes the three files to /root/opsx-fsread-setup, checks their SHA-256, and runs the installer, which creates the unprivileged user opsx-fsread, writes the scope and checks the reader.

*60 lines · tests: [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts)*

- `fsInstallProblem(o)`
- `fsInstallCommand(o)`
- Types: `FsInstallOptions`

### [protocol.ts](../../server/src/server-files/protocol.ts)

Server File Explorer (ADR-0015), the pure part: how OpsX talks to the read-only file reader on a server (one verb + one base64url JSON argument; one compressed JSON answer), and the path rules OpsX checks before sending (the reader on the server enforces them too, plus the OS permissions of its unprivileged user).

*69 lines · tests: [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts), [change.test.ts](../../server/src/splunk-config/change.test.ts), [protocol.test.ts](../../server/src/splunk-config/protocol.test.ts)*

- `FS_VERBS`
- `FS_MARK`
- `FsError` (class)
- `cleanFsPath(p)`: A request path relative to "/" ("" = the root). Throws for traversal, control characters, excluded or never-shown paths.
- `fsRequestArgv(verb, args)`
- `decodeFs(r)`: The reader's answer, or an FsError that says plainly what went wrong.
- Types: `FsVerb`, `FsErrorCode`

### [server-files.controller.ts](../../server/src/server-files/server-files.controller.ts)

Server File Explorer API (ADR-0015). Home: a server's workspace › Files. Read-only, for any registered Linux server. Set-up (which file reader connection, who may view): admins. Viewing: the roles an admin allowed per server (engineer, SOC lead, admin; never viewers). Every file read, search and check is audited. The same routes (list, file, find, check) as the Splunk Configuration Explorer, so the web explorer is shared.

*254 lines · tables: `connections`, `customers`, `server_file_access`, `servers` · no unit test of its own*

- `mustViewFiles(req, id)`
- `ServerFilesController` (class)


## setup

Customers and technical connections, with the Connection Doctor.

### [catalog.controller.ts](../../server/src/setup/catalog.controller.ts)

Customers: list, read, create and edit.

*142 lines · tables: `connections`, `customers` · no unit test of its own*

- `CustomersController` (class)

### [connections.controller.ts](../../server/src/setup/connections.controller.ts)

Technical connections to Splunk, AWS and other systems: create, edit, test, remove. Secrets go in, never out.

*579 lines · tables: `connections`, `customers`, `discovered_facts`, `discovery_runs`, `notification_log`, `operation_policies`, `secrets`, `server_capabilities`, `servers`, `users` · tests: [ssm-documents.test.ts](../../server/src/execution/ssm-documents.test.ts)*

- `usageProblem(uses, next)`: Why this edit would break a place that relies on the connection (null = fine): Splunk control needs its own document/user, the configuration reader and apply step theirs. Pure, so it is tested without a database.
- `ConnectionsController` (class)

### [doctor.ts](../../server/src/setup/doctor.ts)

The Connection Doctor: checks a connection step by step and names the first step that fails, with a fix.

*242 lines · tests: [aws.test.ts](../../server/src/aws/aws.test.ts), [splunk.test.ts](../../server/src/connectors/splunk.test.ts), [tunnel.test.ts](../../server/src/execution/tunnel.test.ts), [security.test.ts](../../server/src/security/security.test.ts)*

- `summarize(checks)`
- `daysUntil(date, now)`
- `peerCertificate(host, port, via)`
- `runDoctor(target)`: Steps 1–3 run for real. Steps 4–6 run through the vendor connector; kinds without one are reported as skipped — never as passed.
- Types: `CheckState`, `Check`, `DoctorTarget`


## siem

The SIEM adapter registry.

### [adapters.ts](../../server/src/siem/adapters.ts)

SIEM adapters (ADR-0019). Every SIEM says what it supports and what really works on this connection; the platform asks here instead of assuming Splunk. First slice: the interface, Splunk Enterprise, and the two loops that decide which connections are watched. Splunk Cloud and Sentinel are described, not built: they claim nothing. Splunk-only tools (Search Studio, configuration, service control, macros) stay Splunk code on purpose.

*89 lines · tables: `connections`, `customers`, `server_capabilities` · tests: [tunnel.test.ts](../../server/src/execution/tunnel.test.ts), [splunk-control.test.ts](../../server/src/operations/splunk-control.test.ts), [siem.test.ts](../../server/src/siem/siem.test.ts)*

- `SIEM_CAPABILITIES`
- `splunkEnterprise`
- `SIEMS`
- `siemKinds()`: The connection kinds that are SIEMs OpsX watches. The worker and the health loop ask here.
- `siemConnections(allowed)`
- Types: `SiemCapability`, `CapabilityState`, `SiemFacts`, `SiemAdapter`

### [siem.controller.ts](../../server/src/siem/siem.controller.ts)

What each connected SIEM can do, from what OpsX last verified (ADR-0019). Shown on Add connection.

*16 lines · no unit test of its own*

- `SiemController` (class)


## splunk-config

Splunk configuration: files, effective settings, controlled changes, evidence.

### [change.ts](../../server/src/splunk-config/change.ts)

Splunk configuration changes as operations: same table, policy, approvals, Admin Override rules, operator and audit as every other operation. The approval covers one file's exact content (its SHA-256 before and the new content's SHA-256). The operator re-reads the file, refuses if it moved, sends the content in chunks through the separate apply channel, and calls it done only when the reader reads back the approved content. Rollback is a second operation that puts the server-side backup back.

*344 lines · tests: [operations.test.ts](../../server/src/operations/operations.test.ts), [change.test.ts](../../server/src/splunk-config/change.test.ts)*

- `CONFIG_ACTIONS`
- `CONFIG_ACTION`
- `CONFIG_RESOURCE`
- `isConfigAction(a)`
- `configRisk(a, env)`
- `MAX_CONTENT`
- `CHUNK`
- `sha256(s)`
- `isEditablePath(p)`
- `editProblem(path, win)`: Why this file can't be edited in OpsX (null = it can). `win` is what the reader returned for the whole file.
- `secretLines(text)`: Lines that would put a secret into OpsX (its database, the operation, the approvers' diff).
- `lint(text)`: What OpsX can tell about a draft without Splunk: hard errors block a request, warnings are shown.
- `diffLines(a, b, maxD)`: Line diff (Myers), the same algorithm the viewer uses. null when too different or too large to show.
- `diffSummary(before, after)`: For approvers: counts and the changed lines with 3 lines of context (at most 400 lines kept).
- `chunksOf(text)`: The new content as the apply step expects it: zlib-compressed, base64, in chunks of at most CHUNK characters.
- `newCheckLines(before, after)`: Lines `btool check` reported after the change that it didn't report before (line numbers may shift: compared without them).
- `setupMoved(input, a)`: Why the operator must not act: the set-up moved after the request (another server, channel or environment).
- `runConfigOperation(op, d)`
- `verifyConfigOperation(op, d, ctx)`: Reads the file back; also used after an operator restart (then it never writes again).
- Types: `ConfigActionId`, `ConfigActionDef`, `Lint`, `DiffOp`, `ConfigOpRow`, `ConfigDeps`

### [channel.ts](../../server/src/splunk-config/channel.ts)

Splunk Configuration Explorer (ADR-0014): reaching the read-only reader, and for approved changes the separate apply step, on the Splunk server through their own connections (never the control or diagnostic one). At most two calls per server at a time.

*131 lines · tables: `connections`, `customers`, `servers`, `splunk_config_access` · tests: [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts), [change.test.ts](../../server/src/splunk-config/change.test.ts), [protocol.test.ts](../../server/src/splunk-config/protocol.test.ts)*

- `READER_DOCUMENT`
- `READER_USER`
- `APPLIER_DOCUMENT`
- `APPLIER_USER`
- `configAccessOf(splunkId)`
- `readerConnectionProblem(c)`: Why this connection can't be the reader channel (null = fine): only the dedicated document or user.
- `applierConnectionProblem(c)`: Why this connection can't be the apply channel (null = fine): only its own document or user, never the reader's.
- `runReader(a, verb, args, timeoutMs)`: Runs one reader request and returns its decoded answer (throws ConfigError with a plain reason).
- `runApplier(a, verb, args, timeoutMs)`: Runs one apply-step request (operator only, for an approved operation).
- Types: `ConfigAccess`

### [config-change.controller.ts](../../server/src/splunk-config/config-change.controller.ts)

Splunk configuration changes API. Drafts are OpsX-only (saving never touches the server). Requesting turns a draft into an operation: always approved by someone else (or an Admin Override where ADR-0013 permits), executed only by the operator through the separate apply channel, read back, audited. Rollback is a second operation that puts the server-side backup back.

*422 lines · tables: `change_requests`, `operation_approvals`, `operations`, `splunk_config_drafts`, `users` · no unit test of its own*

- `configCtx(a, role, d)`
- `SplunkConfigChangeController` (class)

### [config.controller.ts](../../server/src/splunk-config/config.controller.ts)

Splunk Configuration Explorer API. Home: a Splunk's workspace › Configuration. Read-only. Set-up (server, reader channel, environment, who may view): admins. Viewing: the roles an admin allowed per Splunk (engineer, SOC lead, admin; never viewers). Every file read, search, check and effective view is audited. OpsX has no per-user customer scope yet: access is per Splunk per role.

*477 lines · tables: `connections`, `customers`, `operations`, `servers`, `splunk_config_access`, `splunk_config_drafts`, `splunk_controls` · no unit test of its own*

- `canView(role, a)`
- `canEdit(role, a)`: May this role propose changes here (an edit role and an apply channel)? Approval is still always needed.
- `fail(e)`
- `mustView(req, id)`
- `SplunkConfigController` (class)

### [evidence.controller.ts](../../server/src/splunk-config/evidence.controller.ts)

Save as evidence: attach a file excerpt, an effective view or a log excerpt to an investigation. OpsX re-reads it on the server itself (never trusts text from the browser), records where and when, the file's SHA-256 and change time, the customer and the server, and keeps the excerpt unchanged. Engineers, SOC leads and admins who may view that Splunk or server.

*180 lines · tables: `situation_evidence`, `situations` · no unit test of its own*

- `ConfigEvidenceController` (class)

### [evidence.ts](../../server/src/splunk-config/evidence.ts)

Evidence excerpts (pure): the lines kept from a file window, and a readable text form of an effective view.

*37 lines · tests: [spec-evidence.test.ts](../../server/src/splunk-config/spec-evidence.test.ts)*

- `MAX_EVIDENCE`
- `MAX_LINES`
- `sha(s)`
- `excerpt(text, from, to)`: Lines from..to (1-based, inclusive) of a window's text; the whole window when no range. Bounded.
- `effectiveText(b)`: btool's merged result as text: each stanza, each setting with the file it came from.

### [log-components.ts](../../server/src/splunk-config/log-components.ts)

splunkd.log components that write about each kind of configuration (Splunk's component name in the log line). The same list as web/src/app/conf-text.ts (LOG_COMPONENTS): the web filters what it shows, the server filters what it saves as a log excerpt (evidence is always re-read and filtered by OpsX on the server, never sent by a browser). Keep the two in step when one changes.

*39 lines · no unit test of its own*

- `LOG_COMPONENTS`
- `filterLog(text, conf, max)`: Lines of a log window that come from the components acting on one .conf (all lines when no conf is given).
- `isLogPath(path)`: Is this path a log (an excerpt of it is saved as kind "log")? Paths are relative to SPLUNK_HOME or to "/".

### [protocol.ts](../../server/src/splunk-config/protocol.ts)

Splunk Configuration Explorer: the pure part. How OpsX talks to the read-only reader on the Splunk server (one verb + one base64url JSON argument; one compressed JSON answer), the same path rules the reader enforces (checked here first, as defence in depth), and how btool's answer becomes layers OpsX can explain.

*201 lines · tests: [recovery.test.ts](../../server/src/recovery/recovery.test.ts), [server-files.test.ts](../../server/src/server-files/server-files.test.ts), [change.test.ts](../../server/src/splunk-config/change.test.ts), [protocol.test.ts](../../server/src/splunk-config/protocol.test.ts)*

- `VERBS`
- `WRITE_VERBS`: Only through the separate apply channel.
- `MARK`
- `CONFIG_ROOTS`
- `LOG_ROOTS`
- `FILES`
- `CONF_NAME`
- `APP_NAME`
- `STANZA`
- `ConfigError` (class)
- `cleanPath(p)`: A request path: relative to SPLUNK_HOME, plain segments, inside the allowed locations. Throws when not.
- `encodeArg(o, max)`
- `requestArgv(verb, args)`: The request words (each single-quoted by commandLine()). Write verbs allow longer arguments (content chunks).
- `decodeAnswer(r)`: The reader's answer, or a ConfigError that says plainly what went wrong.
- `layerOf(rel)`: Where a configuration file sits in Splunk's directory layout (describes, never decides precedence: btool does).
- `effectiveOf(b)`: btool's merged answer as stanzas with, per setting, the file it came from (btool's own --debug attribution).
- `compareReported(settings, reported)`: Compares btool's merged values with what Splunk's REST conf endpoint reports for the same stanza.
- `restSettings(content)`: REST values that are Splunk's own metadata, not settings.
- `changedSinceStart(files, startupSec)`: Files changed after splunkd's last start: their settings may not be loaded yet (until a reload or restart).
- `restartMessages(v)`: Splunk's own "restart required" messages from /services/messages.
- Types: `Verb`, `WriteVerb`, `ConfigErrorCode`, `Layer`, `BtoolAnswer`, `EffectiveSetting`, `EffectiveStanza`, `FileFact`

### [spec.ts](../../server/src/splunk-config/spec.ts)

Setting explanations. The only source is Splunk's own .spec file for that .conf on that server (etc/system/README/<conf>.conf.spec): the version of Splunk that runs there says what the setting means. OpsX doesn't write or guess explanations; when the spec has no entry, it says so.

*93 lines · tests: [spec-evidence.test.ts](../../server/src/splunk-config/spec-evidence.test.ts)*

- `parseSpec(text)`: Reads a .spec file into its setting entries (stanza headers, "key = <type>", then "* description" lines).
- `explain(entries, key, stanza)`: The spec entries for one setting: an exact key wins over a pattern (TRANSFORMS-<class>); one listed under a matching stanza wins over one listed elsewhere. Returns the best matches first (at most 3).
- Types: `SpecEntry`


## workflows

Workflow Studio: graph, engine, expressions, approvals.

### [approvals.controller.ts](../../server/src/workflows/approvals.controller.ts)

Approvals and the execution log (Workflow Studio U7). A SOC lead or admin who didn't start the run decides; the run resumes when nothing of it is pending any more. Every decision is audited.

*187 lines · tables: `audit_log`, `users`, `workflow_approvals`, `workflow_runs`, `workflow_steps`, `workflows` · no unit test of its own*

- `WorkflowApprovalsController` (class)
- `WorkflowActivityController` (class): What workflows did outside OpsX: every remote command and API call, with the run, workflow and who started it.
- `setPolicy(table, id, body, req)`: Policy of an allowed command or an integration package: lowest role of the run's starter, approval for each use.

### [approvals.ts](../../server/src/workflows/approvals.ts)

Approvals (Workflow Studio U7). A step that needs a person asks here: approved → it runs; rejected or expired → it fails with the reason; otherwise a pending request is recorded and the step waits. The run then pauses (status "waiting") and is queued again when nothing is pending any more; it resumes from its checkpoints, so finished steps never run twice. The person who started the run can't approve it (database check too).

*93 lines · tables: `users`, `workflow_approvals`, `workflow_runs` · no unit test of its own*

- `WaitForApproval` (class)
- `ROLE_RANK`
- `ROLE_WORD`
- `requireApproval(k, reason, request)`
- `requeueDecided(runIds)`: Runs whose approvals are all decided go back to the queue (decision, expiry).
- `expireApprovals()`
- Types: `ApprovalKey`

### [code.ts](../../server/src/workflows/code.ts)

The Code node's sandbox. Each run gets a fresh QuickJS engine (WebAssembly; quickjs-emscripten-core 0.32.0, pinned) inside a fresh worker thread: - QuickJS has no Node: no require, process, files, network, timers; the code sees only `input` and `log()`; - time: QuickJS interrupts the code at the deadline; the worker is terminated shortly after if it doesn't stop; - memory: QuickJS memory limit, plus the worker's own heap limit; stack limit; - a crash of the engine (e.g. very deep recursion) ends only that worker, never the runner; - input and result are JSON, both size-limited.

*160 lines · tests: [code.test.ts](../../server/src/workflows/code.test.ts)*

- `CODE_LIMITS`
- `codeProblem(code)`
- `runCode(code, input, ms)`
- Types: `CodeResult`

### [engine.ts](../../server/src/workflows/engine.ts)

The execution engine: walks the graph once per target (each target is an independent branch), passes outputs along active edges, enforces timeouts and retries, and checkpoints every step so a restarted runner resumes. It knows nothing about any specific node type.

*780 lines · tables: `users`, `workflow_runs`, `workflow_settings`, `workflow_steps` · no unit test of its own*

- `loadSettings()`
- `executeRun(runId, signal)`: Runs a whole run: every target branch with limited parallelism. One failed target never discards the others.

### [expressions.ts](../../server/src/workflows/expressions.ts)

Workflow expressions: plain references, and computed ones that run in JSONata with a time and depth limit.

*250 lines · tests: [data.test.ts](../../server/src/workflows/data.test.ts), [workflows.test.ts](../../server/src/workflows/workflows.test.ts)*

- `refsIn(value)`
- `readPath(scope, path)`
- `resolve(value, scope)`
- `OPS`
- `compare(left, op, right)`
- `CALC_LIMITS`
- `calcsIn(value)`
- `checkCalc(src)`: Syntax check without running anything; returns the problem or null.
- `evaluate(src, scope, limits)`
- `resolveAll(value, scope)`: resolve() plus computed expressions. References are filled in after the expressions are evaluated.
- Types: `Op`

### [graph.ts](../../server/src/workflows/graph.ts)

Validates a workflow definition before it is saved as a version or run. Errors name the node they belong to.

*259 lines · tests: [data.test.ts](../../server/src/workflows/data.test.ts), [workflows.test.ts](../../server/src/workflows/workflows.test.ts)*

- `emptyDefinition()`
- `normalize(raw)`: Accepts unknown JSON and returns a Definition with known fields only (anything extra is dropped).
- `validate(d)`
- `loopBody(d, id)`: A For each's body: every node reachable from it until its Collect node (not included), in run order.
- `loops(d)`: Every For each with its body and Collect node. The engine and validation use the same map.
- `order(d)`: Topological order, or null if there is a cycle.
- Types: `Problem`

### [parse.ts](../../server/src/workflows/parse.ts)

Text parsing for the Parse text node (U2). It runs in a short-lived worker thread with a memory limit and is stopped after a timeout, so a pattern that backtracks without end (e.g. "^(a+)+$") can never block the runner. The worker code is fixed; only the text and the pattern are data.

*128 lines · tests: [data.test.ts](../../server/src/workflows/data.test.ts)*

- `PARSE_MODES`
- `PARSE_LIMITS`
- `patternProblem(pattern)`
- `parseText(input)`
- Types: `ParseMode`

### [registry.ts](../../server/src/workflows/registry.ts)

The node library. Node modules register themselves here; the engine and the editor read only this registry. ADR-0009: class "change" is refused until ADR-0010 is accepted and this switch is changed with it.

*44 lines · tests: [onboarding.test.ts](../../server/src/onboarding/onboarding.test.ts), [workflows.test.ts](../../server/src/workflows/workflows.test.ts)*

- `keyOf(type, version)`
- `register(n)`
- `nodeType(key)`
- `allNodeTypes()`
- `catalog()`: What the editor needs to draw palettes and forms (never the execute functions).

### [spl.ts](../../server/src/workflows/spl.ts)

Safe execution of custom Splunk searches (docs/automation/workflow-studio.md). Text checks are never trusted on their own: Splunk parses the search, OpsX checks the commands Splunk saw against an allow-list, at every subsearch level. The read-only role and Splunk-side quotas remain the hard boundary; OpsX adds window, count and time limits.

*275 lines · tests: [workflows.test.ts](../../server/src/workflows/workflows.test.ts)*

- `ALLOWED_COMMANDS`: Read commands only. Anything not listed is refused, so a new or unknown command is refused by default.
- `subsearches(raw)`: Top-level "[ … ]" groups outside quotes in a command's raw arguments (the subsearches Splunk doesn't list).
- `hasMacro(spl)`: A backtick outside quotes is a macro: it expands at run time into SPL nobody checked.
- `normalizeSpl(spl)`
- `checkSpl(t, spl, parser)`
- `windowHours(earliest, latest)`: Time window check: relative modifiers only ("-15m", "-24h", "-7d@d", "now"), within the configured maximum.
- `withSlot(key, max, signal, fn)`
- Types: `SplCheck`

### [targets.ts](../../server/src/workflows/targets.ts)

Target & capability registry: a read model over what OpsX already knows. No second inventory. Each target says what OpsX can do with it right now and why not, from the connection's real state.

*277 lines · tables: `assurance_results`, `aws_account_customers`, `aws_accounts`, `aws_resources`, `baseline_items`, `connections`, `customers` · no unit test of its own*

- `TARGET_TYPES`
- `listTargets(type)`
- `resolveTargets(spec, max)`: Resolves a spec to the concrete targets for one run. Scope: today every signed-in user sees every customer; when per-customer scoping exists, it is applied here so nobody resolves a target they may not touch.
- Types: `TargetType`, `Capability`, `Target`

### [types.ts](../../server/src/workflows/types.ts)

Workflow Studio core types (docs/automation/workflow-studio.md). The engine depends only on these; every node type is a module that implements NodeType, so new integrations never change the engine.

*188 lines · tests: [discovery.test.ts](../../server/src/aws/discovery.test.ts), [exposure.test.ts](../../server/src/aws/exposure.test.ts)*

- `DEFAULT_LIMITS`
- Types: `NodeClass`, `FieldKind`, `Field`, `TargetRef`, `RunMode`, `NodeContext`, `NodeResult`, `NodeType`, `WfNode`, `WfEdge`, `TargetSpec`, `TargetFilter`, `Param`, `Definition`, `Limits`

### [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts)

Workflow Studio API. Engineers create, edit and test; SOC leads and admins publish, enable and disable; admins set the kill switch and limits. Runs are only queued here: the separate workflow runner executes them.

*644 lines · tables: `connections`, `users`, `workflow_approvals`, `workflow_findings`, `workflow_runs`, `workflow_settings`, `workflow_steps`, `workflow_versions`, `workflows` · no unit test of its own*

- `WorkflowsController` (class)
- `WorkflowRunsController` (class)


## workflows/nodes

One file per family of workflow nodes.

### [approval.ts](../../server/src/workflows/nodes/approval.ts)

Wait for approval (Workflow Studio U7, internal). The run pauses here until a SOC lead or admin who didn't start the run approves (the run continues) or rejects (this step fails with the reason). Undecided requests expire.

*40 lines · no unit test of its own*

- `approvalNode`
- `APPROVAL_NODES`

### [aws.ts](../../server/src/workflows/nodes/aws.ts)

AWS nodes (class 1, diagnostic). They reuse the AWS account connection (instance role or assumed role), read-only.

*316 lines · tables: `aws_accounts`, `aws_cloudtrail_events`, `aws_resource_changes`, `aws_resources`, `connections` · no unit test of its own*

- `cloudwatchNode`
- `statusNode`
- `resourcesNode`: What OpsX discovered in AWS (its stored inventory, not a new AWS call): filter by type, Region, tag or name.
- `changesNode`: What changed in AWS: configuration differences OpsX saw between reads, and CloudTrail write events.
- `AWS_NODES`

### [code.ts](../../server/src/workflows/nodes/code.ts)

Code (logic): a small JavaScript function body in a sandbox (code.ts). It gets `input` (any value, default the previous step's output) and returns the step's output. Pure: it can't reach servers, APIs, files or OpsX.

*65 lines · tests: [code.test.ts](../../server/src/workflows/code.test.ts)*

- `codeNode`
- `CODE_NODES`

### [core.ts](../../server/src/workflows/nodes/core.ts)

Trigger, logic and data nodes: pure, no effect outside the run.

*237 lines · no unit test of its own*

- `manualTrigger`
- `ifNode`
- `setNode`
- `filterNode`
- `mergeNode`
- `resultNode`
- `CORE`

### [data.ts](../../server/src/workflows/nodes/data.ts)

Data nodes (U2): reshape and parse what earlier steps returned. Pure: no effect outside the run.

*163 lines · no unit test of its own*

- `transformNode`
- `parseNode`
- `DATA_NODES`

### [exec.ts](../../server/src/workflows/nodes/exec.ts)

Remote command (Workflow Studio U4, class 1 diagnostic). Runs one allowed command on the target server through its execution connection (SSH or AWS SSM). What may run is decided by the approved allow-list, not by this node; the node never receives a shell.

*121 lines · no unit test of its own*

- `remoteCommand`
- `EXEC_NODES`

### [http.ts](../../server/src/workflows/nodes/http.ts)

HTTP request and Integration action (Workflow Studio U6, class 1 diagnostic). Both call only the connection's own host (http-api.ts guards). The HTTP request node reads (GET / HEAD); everything else goes through an approved integration package, whose operations were checked to be reads when it was approved.

*338 lines · tests: [http.test.ts](../../server/src/connectors/http.test.ts), [tunnel.test.ts](../../server/src/execution/tunnel.test.ts)*

- `httpRequest`
- `integrationAction`
- `HTTP_NODES`

### [index.ts](../../server/src/workflows/nodes/index.ts)

The node library (trigger first, then targets & loops, so the palette keeps that order). A new integration adds its module here; nothing else in the engine changes.

*33 lines · no unit test of its own*

- `registerAll()`

### [loops.ts](../../server/src/workflows/nodes/loops.ts)

Targets & loops (docs/automation/workflow-studio.md, U1). Select targets reads OpsX's own inventory; For each and Collect are run by the engine itself (engine.ts), these definitions give the editor its palette and forms.

*258 lines · no unit test of its own*

- `selectTargets`
- `forEach`
- `collect`
- `LOOP_NODES`

### [opsx.ts](../../server/src/workflows/nodes/opsx.ts)

OpsX nodes: read OpsX's own records (internal) and act inside OpsX (findings, notifications on configured channels). Class 2 (internal) per ADR-0009. Effects are skipped in Test runs and Dry runs.

*240 lines · tables: `assurance_results`, `baseline_items`, `issues`, `users`, `workflow_findings` · no unit test of its own*

- `sourcesNode`
- `issuesNode`
- `findingNode`
- `emailNode`: Email is the only channel. Recipients must be active OpsX users, so a workflow can't mail data outside the organization; the organization's email sender (Settings › Connections) sends it.
- `OPSX_NODES`

### [splunk.ts](../../server/src/workflows/nodes/splunk.ts)

Splunk nodes (class 1, diagnostic). They reuse the customer's existing Splunk connection (read-only token, pinned certificate). Custom searches go through the layered checks in spl.ts before anything runs.

*222 lines · tables: `connections` · tests: [customer-usage.test.ts](../../server/src/assurance/customer-usage.test.ts), [splunk-reads.test.ts](../../server/src/connectors/splunk-reads.test.ts), [splunk.test.ts](../../server/src/connectors/splunk.test.ts), [studio.test.ts](../../server/src/search-studio/studio.test.ts), [workflows.test.ts](../../server/src/workflows/workflows.test.ts)*

- `searchNode`
- `healthNode`
- `SPLUNK_NODES`
