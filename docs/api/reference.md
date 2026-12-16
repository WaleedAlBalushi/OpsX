# API reference

> Generated from the controllers by `node docs/tools/api.mjs`. Don't edit by hand: change the code or the comment above the handler.

433 routes in 58 controllers. The same routes as an OpenAPI 3.1 file: [openapi.json](openapi.json). Conventions, sign-in, errors and examples: [the API guide](README.md).

How to read an entry:

- **Who**: the roles that may call it, checked by the global guard before the handler runs. **Scope**: how it treats an account that is limited to some customers.
- **Body**: the fields the handler reads, with the check it applies (`req` = required text, `text` = text, `int`, `bool`, `oneOf`, `uuid`; see [validate.ts](../../server/src/validate.ts)). A field without a check is validated further inside.
- **Returns**: the shape the TypeScript compiler infers. Every route can also answer 401 (no session), 403 (role, scope, or a write without the `X-OpsX-Request: 1` header) and 500.
- **Used by**: the page or script that calls it; *API only* means nothing in this repository does.

## Contents

| Area | Routes |
|---|---|
| [Account mailboxes](#account-mailboxes) | 10 |
| [Change history and activity](#change-history-and-activity) | 13 |
| [Users and audit](#users-and-audit) | 5 |
| [Assurance, telemetry, problems, changes, reports](#assurance-telemetry-problems-changes-reports) | 129 |
| [Sign-in](#sign-in) | 6 |
| [AWS](#aws) | 41 |
| [Cloud selector](#cloud-selector) | 2 |
| [Servers, commands, integrations](#servers-commands-integrations) | 26 |
| [Add connection](#add-connection) | 19 |
| [Operations](#operations) | 43 |
| [Platform](#platform) | 3 |
| [Recovery & Portability](#recovery--portability) | 50 |
| [Search Studio](#search-studio) | 19 |
| [Server files](#server-files) | 9 |
| [Customers and connections](#customers-and-connections) | 13 |
| [SIEM adapters](#siem-adapters) | 1 |
| [Splunk configuration](#splunk-configuration) | 21 |
| [Workflow Studio](#workflow-studio) | 23 |

## Account mailboxes

| Route | Purpose | Who |
|---|---|---|
| [`GET /account/mail`](#get-accountmail) | Your own connected mailboxes and, per provider, whether a sign-in app is available. Never a token. | any signed-in user |
| [`PUT /account/mail-apps/:provider`](#put-accountmail-appsprovider) | Save your own OAuth app (client id and sealed secret) for one provider. | admin, soc_lead, engineer |
| [`POST /account/mail-apps/:provider/remove`](#post-accountmail-appsproviderremove) | Remove your own OAuth app and its secret. | any signed-in user |
| [`POST /account/mail/:id/remove`](#post-accountmailidremove) | Disconnect a mailbox: its sealed refresh token or app password is deleted. | any signed-in user |
| [`POST /account/mail/:provider/start`](#post-accountmailproviderstart) | Start connecting a mailbox: returns the provider's sign-in address with a single-use state and PKCE challenge. | admin, soc_lead, engineer |
| [`POST /account/mail/finish`](#post-accountmailfinish) | Finish the sign-in: claims the state, exchanges the code and keeps only the sealed refresh token. | admin, soc_lead, engineer |
| [`POST /account/mail/password`](#post-accountmailpassword) | Add (or update) your own mailbox with an app password. OpsX signs in to the mail server first (no email is sent) and… | admin, soc_lead, engineer |
| [`GET /admin/mail-apps`](#get-adminmail-apps) | The organization's OAuth apps per provider, without secrets. | admin |
| [`PUT /admin/mail-apps/:provider`](#put-adminmail-appsprovider) | Save the organization's OAuth app for one provider; the secret is sealed. | admin |
| [`POST /admin/mail-apps/:provider/remove`](#post-adminmail-appsproviderremove) | Removing an app stops new sign-ins and sends through mailboxes of that provider (they show "reconnect"). | admin |

### GET /account/mail

Your own connected mailboxes and, per provider, whether a sign-in app is available. Never a token.

- **Handler:** [`MailAccountsController.mine`](../../server/src/account/mail-accounts.controller.ts#L59)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { available, ownApps: [object], accounts: [object] }
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### PUT /account/mail-apps/:provider

Save your own OAuth app (client id and sealed secret) for one provider.

- **Handler:** [`MailAccountsController.saveOwnApp`](../../server/src/account/mail-accounts.controller.ts#L323)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `provider`
- **Body:** `clientId` (reqText 200), `clientSecret` (text { optional: true, max: 500 }), `tenant` (text { optional: true, max: 100 })
- **Returns:** 200 { ok }
- **Errors:** 400 “Enter the client secret.”, “Tenant: a tenant id or domain, organizations, consumers (Outlook.com) or common.”
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### POST /account/mail-apps/:provider/remove

Remove your own OAuth app and its secret.

- **Handler:** [`MailAccountsController.removeOwnApp`](../../server/src/account/mail-accounts.controller.ts#L379)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `provider`
- **Returns:** 201 { ok }
- **Errors:** 404
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### POST /account/mail/:id/remove

Disconnect a mailbox: its sealed refresh token or app password is deleted.

- **Handler:** [`MailAccountsController.remove`](../../server/src/account/mail-accounts.controller.ts#L278)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### POST /account/mail/:provider/start

Start connecting a mailbox: returns the provider's sign-in address with a single-use state and PKCE challenge.

- **Handler:** [`MailAccountsController.start`](../../server/src/account/mail-accounts.controller.ts#L83)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `provider`
- **Returns:** 201 { url, redirectUri }
- **Errors:** 400 “OpsX has no shared … sign-in app: add your own sign-in app (client ID and secret) first.”, “The browser didn't send its origin.”
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### POST /account/mail/finish

Finish the sign-in: claims the state, exchanges the code and keeps only the sealed refresh token.

- **Handler:** [`MailAccountsController.finish`](../../server/src/account/mail-accounts.controller.ts#L99)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `code` (reqText 4000), `state` (reqText 200)
- **Returns:** 201 { id, provider, address }
- **Errors:** 400 “The sign-in app was removed.”, “… sign-in failed: …”
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### POST /account/mail/password

Add (or update) your own mailbox with an app password. OpsX signs in to the mail server first (no email is sent) and keeps the password only if that works. No admin step.

- **Handler:** [`MailAccountsController.password`](../../server/src/account/mail-accounts.controller.ts#L173)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `provider`, `address` (reqText 254), `password` (reqText 500), `host` (reqText 253), `port`, `security`, `username` (text { optional: true, max: 254 })
- **Returns:** 201 { id, provider, address }
- **Errors:** 400 “Choose Gmail, Microsoft 365 or another SMTP server.”, “Enter the mailbox's email address.”, “Port: 587 (STARTTLS), 465 (TLS), 25 or 2525.”, “Server: a host name such as smtp.example.com.”, “Sign-in failed: …”
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### GET /admin/mail-apps

The organization's OAuth apps per provider, without secrets.

- **Handler:** [`MailAccountsController.apps`](../../server/src/account/mail-accounts.controller.ts#L402)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### PUT /admin/mail-apps/:provider

Save the organization's OAuth app for one provider; the secret is sealed.

- **Handler:** [`MailAccountsController.saveApp`](../../server/src/account/mail-accounts.controller.ts#L411)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `provider`
- **Body:** `clientId` (reqText 200), `clientSecret` (text { optional: true, max: 500 }), `tenant` (text { optional: true, max: 100 })
- **Returns:** 200 [object]
- **Errors:** 400 “Enter the client secret.”, “Tenant: a tenant id, a domain, or organizations.”, “Use your tenant id or organizations: OpsX sends from work or school Microsoft 365 mailboxes.”
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

### POST /admin/mail-apps/:provider/remove

Removing an app stops new sign-ins and sends through mailboxes of that provider (they show "reconnect").

- **Handler:** [`MailAccountsController.removeApp`](../../server/src/account/mail-accounts.controller.ts#L473)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `provider`
- **Returns:** 201 { ok }
- **Errors:** 404
- **Used by:** [MailAccounts.tsx](../../web/src/pages/MailAccounts.tsx)

## Change history and activity

| Route | Purpose | Who |
|---|---|---|
| [`GET /activity`](#get-activity) | The activity log, newest first, with filters (kind, category, result, customer, actor, time). | engineer, soc_lead, admin |
| [`GET /activity/:id`](#get-activityid) | One activity entry with its before/after detail and related entries. | engineer, soc_lead, admin |
| [`GET /activity/export`](#get-activityexport) | The filtered activity log as CSV; cells that a spreadsheet would run as formulas are neutralised. | engineer, soc_lead, admin |
| [`GET /activity/facets`](#get-activityfacets) | The filter values that exist in the log, with counts. | engineer, soc_lead, admin |
| [`GET /activity/routine`](#get-activityroutine) | Routine calls for the same filters, as one count per call (what the list hides with ?routine=hide). | engineer, soc_lead, admin |
| [`GET /activity/verify`](#get-activityverify) | Walk the whole hash chain and say whether any entry was edited or removed. | soc_lead, admin |
| [`GET /activity/visibility`](#get-activityvisibility) | What the log can and can't see. A Region whose CloudTrail read is denied or never ran is a gap, not "no activity". | engineer, soc_lead, admin |
| [`POST /change-history/evidence/preview`](#post-change-historyevidencepreview) | What would be attached, for the dialog to show before anything is sent (POST: the context can be long). | engineer, soc_lead, admin |
| [`GET /change-history/managers`](#get-change-historymanagers) | Who a change can be sent to: active SOC leads and admins, not yourself. | engineer, soc_lead, admin |
| [`POST /change-history/share`](#post-change-historyshare) | Send one recorded or proposed change, or a report, to a manager: in OpsX always, by email when a sender is set up. | engineer, soc_lead, admin |
| [`GET /change-history/shared`](#get-change-historyshared) | What was shared with you, or by you, with its read state. | engineer, soc_lead, admin |
| [`POST /change-history/shared/:id/seen`](#post-change-historysharedidseen) | Mark one item shared with you as opened. | engineer, soc_lead, admin |
| [`GET /change-history/summary`](#get-change-historysummary) | What needs a second look: requests and operations waiting, failed changes, unopened shares. | engineer, soc_lead, admin |

### GET /activity

The activity log, newest first, with filters (kind, category, result, customer, actor, time). Sign-ins and source IPs only for SOC leads and admins.

- **Handler:** [`ActivityController.list`](../../server/src/activity/activity.controller.ts#L231)
- **Who:** engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Query:** `before`
- **Returns:** 200 { rows: [{ id, occurred_at, evidence }], next }
- **Errors:** 400 “Invalid audit id.”, “Invalid cursor.”, “Invalid id.”, “Invalid ….”, “Unknown approval filter.”, …
- **Used by:** [resource-parts.tsx](../../web/src/app/aws/resource-parts.tsx), [nav.ts](../../web/src/app/nav.ts), [Admin.tsx](../../web/src/app/pages/Admin.tsx), [Aws.tsx](../../web/src/app/pages/Aws.tsx) · covered by the smoke test

### GET /activity/:id

One activity entry with its before/after detail and related entries.

- **Handler:** [`ActivityController.detail`](../../server/src/activity/activity.controller.ts#L419)
- **Who:** engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Path:** `id`
- **Returns:** 200 { related: [{ evidence }], id, category, occurred_at, aws_account_ref, resources: [{ id }], evidence }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [Operations.tsx](../../web/src/app/pages/Operations.tsx), [Activity.tsx](../../web/src/pages/Activity.tsx) · covered by the smoke test

### GET /activity/export

The filtered activity log as CSV; cells that a spreadsheet would run as formulas are neutralised.

- **Handler:** [`ActivityController.export`](../../server/src/activity/activity.controller.ts#L371)
- **Who:** engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Query:** `format`
- **Returns:** 200 written by the handler (a file or a redirect)
- **Errors:** 400 “Invalid audit id.”, “Invalid id.”, “Invalid ….”, “Unknown approval filter.”, “Unknown ….”, …
- **Used by:** [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [Operations.tsx](../../web/src/app/pages/Operations.tsx) · covered by the smoke test

### GET /activity/facets

The filter values that exist in the log, with counts.

- **Handler:** [`ActivityController.facets`](../../server/src/activity/activity.controller.ts#L278)
- **Who:** engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Returns:** 200 { actors: [string], accounts: [string], regions: [string], customers: [{ id, name }] }
- **Used by:** [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [Operations.tsx](../../web/src/app/pages/Operations.tsx) · covered by the smoke test

### GET /activity/routine

Routine calls for the same filters, as one count per call (what the list hides with ?routine=hide).

- **Handler:** [`ActivityController.routine`](../../server/src/activity/activity.controller.ts#L261)
- **Who:** engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Returns:** 200 { total, calls: [{ what, action, n, last, resources }] }
- **Errors:** 400 “Invalid audit id.”, “Invalid id.”, “Invalid ….”, “Unknown approval filter.”, “Unknown ….”, …
- **Used by:** [Operations.tsx](../../web/src/app/pages/Operations.tsx)

### GET /activity/verify

Walk the whole hash chain and say whether any entry was edited or removed.

- **Handler:** [`ActivityController.verify`](../../server/src/activity/activity.controller.ts#L356)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { ok, checked, bad_id, head }
- **Used by:** [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [Activity.tsx](../../web/src/pages/Activity.tsx) · covered by the smoke test

### GET /activity/visibility

What the log can and can't see. A Region whose CloudTrail read is denied or never ran is a gap, not "no activity".

- **Handler:** [`ActivityController.visibility`](../../server/src/activity/activity.controller.ts#L310)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { opsx_since, retention_days, copied: [{ source, updated_at }], aws: [{ account, name, region, state, missing_action, error, last_success, checked_to }], limits: [string] }
- **Used by:** [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [Operations.tsx](../../web/src/app/pages/Operations.tsx) · covered by the smoke test

### POST /change-history/evidence/preview

What would be attached, for the dialog to show before anything is sent (POST: the context can be long).

- **Handler:** [`ChangeHistoryController.preview`](../../server/src/activity/change-history.controller.ts#L264)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 201 { title, kind, report: { id, ref, audience }, action, result, when, actor, customer_id, customer, resources: [{ type, id, name }], before, requested, after, detail, context, open_problems: [{ title, condition, since }], recent_changes: [{ action, result, actor, at }], audit_id, activity_id }
- **Errors:** 403 “That customer isn't one of yours.” · 404
- **Used by:** [send-to-manager.tsx](../../web/src/app/send-to-manager.tsx)

### GET /change-history/managers

Who a change can be sent to: active SOC leads and admins, not yourself.

- **Handler:** [`ChangeHistoryController.managers`](../../server/src/activity/change-history.controller.ts#L254)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ id, name, role, email }]
- **Used by:** [send-to-manager.tsx](../../web/src/app/send-to-manager.tsx) · covered by the smoke test

### POST /change-history/share

Send one recorded or proposed change, or a report, to a manager: in OpsX always, by email when a sender is set up.

- **Handler:** [`ChangeHistoryController.share`](../../server/src/activity/change-history.controller.ts#L271)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `to`, `reason`, `page`, `email`
- **Returns:** 201 { id, delivery: [{ channel, ok, detail }] }
- **Errors:** 400 “Choose a SOC lead or admin to send it to.”, “Choose someone other than yourself.”, “Invalid id.”, “Say why this change is needed.”, “…'s account doesn't include this report's customer.” · 403 “That customer isn't one of yours.” · 404
- **Used by:** [send-to-manager.tsx](../../web/src/app/send-to-manager.tsx) · covered by the smoke test

### GET /change-history/shared

What was shared with you, or by you, with its read state.

- **Handler:** [`ChangeHistoryController.shared`](../../server/src/activity/change-history.controller.ts#L350)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `box`
- **Returns:** 200 [object]
- **Used by:** [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx) · covered by the smoke test

### POST /change-history/shared/:id/seen

Mark one item shared with you as opened.

- **Handler:** [`ChangeHistoryController.seen`](../../server/src/activity/change-history.controller.ts#L362)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx)

### GET /change-history/summary

What needs a second look: requests and operations waiting, failed changes, unopened shares.

- **Handler:** [`ChangeHistoryController.summary`](../../server/src/activity/change-history.controller.ts#L240)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { requests, operations, failed, inbox } \\| null
- **Used by:** [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx) · covered by the smoke test

## Users and audit

| Route | Purpose | Who |
|---|---|---|
| [`GET /audit`](#get-audit) | The audit log, newest first (paged, filtered by action, actor and target). | admin, soc_lead |
| [`GET /users`](#get-users) | Every account with its role, state and customer scope. Never a password hash. | admin |
| [`POST /users`](#post-users) | Returns a temporary password once; the user must change it at first sign-in. | admin |
| [`PATCH /users/:id`](#patch-usersid) | Change an account's role, name, username, email, customers or disabled state. | admin |
| [`POST /users/:id/reset-password`](#post-usersidreset-password) | Set a temporary password (shown once) and end the person's sessions; they must choose their own at the next sign-in. | admin |

### GET /audit

The audit log, newest first (paged, filtered by action, actor and target).

- **Handler:** [`AuditController.list`](../../server/src/admin/users.controller.ts#L150)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Admin.tsx](../../web/src/app/pages/Admin.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### GET /users

Every account with its role, state and customer scope. Never a password hash.

- **Handler:** [`UsersController.list`](../../server/src/admin/users.controller.ts#L37)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Admin.tsx](../../web/src/app/pages/Admin.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### POST /users

Returns a temporary password once; the user must change it at first sign-in.

- **Handler:** [`UsersController.create`](../../server/src/admin/users.controller.ts#L43)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `name` (reqText 120), `role` (oneOf ROLES)
- **Returns:** 201 { id, temporaryPassword }
- **Errors:** 400 “A user with this email already exists.”, “This username is already taken.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Admin.tsx](../../web/src/app/pages/Admin.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### PATCH /users/:id

Change an account's role, name, username, email, customers or disabled state. Nobody changes their own role or disables themselves.

- **Handler:** [`UsersController.update`](../../server/src/admin/users.controller.ts#L74)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `role` (oneOf ROLES), `disabled` (bool current.disabled), `username`, `email`, `name` (reqText 120), `customers`
- **Returns:** 200 { ok }
- **Errors:** 400 “A user with this email already exists.”, “An admin sees every customer. Choose another role to limit this user.”, “Invalid id.”, “This username is already taken.”, “You cannot change your own role or disable yourself.” · 404
- **Used by:** [Admin.tsx](../../web/src/app/pages/Admin.tsx) · covered by the smoke test

### POST /users/:id/reset-password

Set a temporary password (shown once) and end the person's sessions; they must choose their own at the next sign-in.

- **Handler:** [`UsersController.resetPassword`](../../server/src/admin/users.controller.ts#L124)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { temporaryPassword }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Admin.tsx](../../web/src/app/pages/Admin.tsx)

## Assurance, telemetry, problems, changes, reports

| Route | Purpose | Who |
|---|---|---|
| [`POST /baseline/:id/approve`](#post-baselineidapprove) | Approve a proposed expectation: it becomes the baseline, the earlier version is kept as superseded. | admin, soc_lead |
| [`POST /baseline/:id/exception`](#post-baselineidexception) | A reporting proposal whose normal pauses do not fit its device level. | admin, soc_lead, engineer |
| [`GET /baseline/:id/history`](#get-baselineidhistory) | Every version of one check (who, when, why, value, level), newest first. | any signed-in user |
| [`POST /baseline/:id/ignore`](#post-baselineidignore) | Ignore a proposed expectation. It isn't proposed again unless its value changes. | admin, soc_lead |
| [`POST /baseline/:id/level`](#post-baselineidlevel) | A source's reporting level, changed by an engineer: a new approved version with the reason, the old one kept as… | admin, soc_lead, engineer |
| [`GET /baseline/changed`](#get-baselinechanged) | Telemetry checks (reporting levels, volume, data quality, forwarders) waiting for approval — all customers or one. | any signed-in user |
| [`POST /baseline/exceptions`](#post-baselineexceptions) | Several exceptions with one decision and one reason (e.g. a lab replay). | admin, soc_lead, engineer |
| [`GET /baseline/visibility`](#get-baselinevisibility) | Proposed checks that would close a visibility gap (log types, volume, quality, forwarders), by customer. | any signed-in user |
| [`POST /baseline/visibility/approve`](#post-baselinevisibilityapprove) | Approves every waiting visibility check in one go; each one is approved, versioned and audited exactly like a single… | admin, soc_lead |
| [`GET /changes`](#get-changes) | Change requests by section (waiting, scheduled, decided), with counts. | any signed-in user |
| [`POST /changes`](#post-changes) | Create: a draft (saved as is) or submitted at once (checked first). The old form's body still works. | admin, soc_lead, engineer |
| [`GET /changes/:id`](#get-changesid) | One change request with its targets, versions, events, checks and what you may do next. | any signed-in user |
| [`PUT /changes/:id`](#put-changesid) | Edit a draft or a request returned for changes (only its author). Each edit is a new version. | admin, soc_lead, engineer |
| [`POST /changes/:id/:action`](#post-changesidaction) | Every lifecycle action. Old endpoint names stay as aliases (request-changes → return, done → implement). | admin, soc_lead, engineer |
| [`POST /changes/:id/comment`](#post-changesidcomment) | Add a comment to a change request's timeline. | admin, soc_lead, engineer |
| [`GET /changes/:id/evidence`](#get-changesidevidence) | The evidence attached to a change request, each item frozen at the moment it was attached. | any signed-in user |
| [`POST /changes/:id/evidence/:eid/remove`](#post-changesidevidenceeidremove) | Removing evidence keeps its record: who removed it, when and why (the file stays for the audit trail). | admin, soc_lead, engineer |
| [`GET /changes/:id/evidence/candidates`](#get-changesidevidencecandidates) | Issues to attach, searchable: by default those of the change's customer and resources. | any signed-in user |
| [`POST /changes/:id/evidence/file`](#post-changesidevidencefile) | Upload: the raw file as the body (application/octet-stream), its name in X-File-Name (URL-encoded). | admin, soc_lead, engineer |
| [`POST /changes/:id/evidence/issue`](#post-changesidevidenceissue) | Attach an alarm as evidence: its condition, explanation and recorded results as they were. | admin, soc_lead, engineer |
| [`GET /changes/:id/evidence/issue/:issueId`](#get-changesidevidenceissueissueid) | What attaching an issue would store, shown before attaching. | any signed-in user |
| [`POST /changes/:id/evidence/link`](#post-changesidevidencelink) | Attach a link with a title and a note; OpsX never opens it. | admin, soc_lead, engineer |
| [`POST /changes/:id/evidence/range`](#post-changesidevidencerange) | What OpsX recorded for the change's resources in a past period. | admin, soc_lead, engineer |
| [`POST /changes/:id/evidence/report`](#post-changesidevidencereport) | Attach an OpsX report of the chosen period as evidence. | admin, soc_lead, engineer |
| [`POST /changes/:id/evidence/state`](#post-changesidevidencestate) | Attach the recorded state of the change's targets now. | admin, soc_lead, engineer |
| [`GET /changes/:id/files/:fileId`](#get-changesidfilesfileid) | Files are served only to signed-in users, as downloads (images can be shown inline). | any signed-in user |
| [`GET /changes/:id/logs`](#get-changesidlogs) | Execution log of one change: each verification evaluation that changed something (and C5 deliveries). | any signed-in user |
| [`GET /changes/:id/messages`](#get-changesidmessages) | Delivery log of a change: every email, its recipients and what the mail service answered. | any signed-in user |
| [`PUT /changes/:id/recipients`](#put-changesidrecipients) | Recipients of a request (C7). Not part of the request's content, so saving them doesn't make a new version. | admin, soc_lead, engineer |
| [`POST /changes/:id/send/email`](#post-changesidsendemail) | Email the request to one approver (kept from C5): an OpsX SOC lead or admin, not the requester. | admin, soc_lead, engineer |
| [`POST /changes/:id/send/now`](#post-changesidsendnow) | Send a submitted request with its saved recipients: the approver's email (with a decision link) and one notification… | admin, soc_lead, engineer |
| [`POST /changes/:id/send/preview`](#post-changesidsendpreview) | Exactly what would be sent, without sending: the approver's email and the notification email. | admin, soc_lead, engineer |
| [`GET /changes/:id/send/preview.html`](#get-changesidsendpreviewhtml) | The preview email as its own document, for the page's preview frame (nginx gives this path a CSP that allows the… | any signed-in user |
| [`GET /changes/assets`](#get-changesassets) | Old form's assets (kept), plus the target kinds and approvers the new form uses. | any signed-in user |
| [`GET /changes/channels/senders`](#get-changeschannelssenders) | Who can send for the signed-in user: organization senders and their own mailboxes. | any signed-in user |
| [`GET /changes/channels/status`](#get-changeschannelsstatus) | What can be used to ask for approval right now. | any signed-in user |
| [`POST /changes/checks`](#post-changeschecks) | The approved checks that belong to the chosen targets: what alert muting can be limited to. | admin, soc_lead, engineer |
| [`GET /changes/decide/:token`](#get-changesdecidetoken) | Open a decision link. The guard already requires a full sign-in; here. | any signed-in user |
| [`POST /changes/decide/:token/confirm`](#post-changesdecidetokenconfirm) | Decide a change from an email link. The link alone is never enough. | admin, soc_lead |
| [`GET /changes/export.csv`](#get-changesexportcsv) | The history as CSV with the same filters as the list (C6). | any signed-in user |
| [`POST /changes/preview`](#post-changespreview) | OpsX's own report for an asset (old form) or the first customer / Splunk target (new form). | admin, soc_lead, engineer |
| [`GET /changes/settings`](#get-changessettings) | Retention (C6): change records after the change ended, execution logs. Everyone sees it; admins change it. | any signed-in user |
| [`PUT /changes/settings`](#put-changessettings) | Save change settings: retention, the address used in links, the sending mailbox. | admin |
| [`GET /changes/targets`](#get-changestargets) | What a change can be about: customers, Splunk servers, hosts, indexes, services, AWS resources that OpsX knows. | any signed-in user |
| [`POST /connections/:id/discover`](#post-connectionsiddiscover) | Run discovery on one Splunk connection now (it also runs every 6 hours). | admin, soc_lead, engineer |
| [`GET /console/blindspots`](#get-consoleblindspots) | Telemetry · Blind spots: what OpsX expects but can't see, and when it wasn't able to look. | any signed-in user |
| [`GET /console/overview`](#get-consoleoverview) | Every customer's dedicated Splunk at a glance, from recorded results only. | any signed-in user |
| [`GET /console/volume-quality`](#get-consolevolume-quality) | Volume & Quality: "Are logs arriving in normal amounts, on time and usable?" From recorded check results. | any signed-in user |
| [`GET /coverage`](#get-coverage) | What OpsX can verify per customer: every expected item with its monitoring state and evidence. | any signed-in user |
| [`GET /customers/:id/allowances`](#get-customersidallowances) | Licence allowances of one customer: the current limit per index, every earlier version (who, when, why) and the… | any signed-in user |
| [`GET /customers/:id/baseline`](#get-customersidbaseline) | A customer's baseline: approved, proposed and ignored expectations with their latest result. | any signed-in user |
| [`POST /customers/:id/baseline`](#post-customersidbaseline) | For values that cannot be discovered: entered by a person, with where the value comes from. | admin, soc_lead |
| [`GET /customers/:id/evidence`](#get-customersidevidence) | IA restructure S3: every piece of evidence collected in one customer's investigations, newest first, for the customer… | any signed-in user |
| [`GET /customers/:id/ingestion`](#get-customersidingestion) | A customer's usage today against its allowance, its parts by index, host and log type, and the last days. | any signed-in user |
| [`GET /customers/:id/ingestion-scope`](#get-customersidingestion-scope) | Shared Splunks and their indexes, for assigning: which are this customer's, free, or another customer's. | any signed-in user |
| [`POST /customers/:id/ingestion-scope`](#post-customersidingestion-scope) | Assign an index of a shared Splunk to this customer, or take it back. | admin, soc_lead |
| [`GET /customers/:id/ingestion/breakdown`](#get-customersidingestionbreakdown) | what drives a customer's ingestion. Measured from each Splunk's licence usage log over what counts for the customer… | any signed-in user |
| [`GET /customers/:id/profile`](#get-customersidprofile) | Customers · Assurance profile: "Is this customer getting what they were promised, area by area?" | any signed-in user |
| [`GET /delivery`](#get-delivery) | The delivery checks made so far, newest first. | any signed-in user |
| [`POST /delivery`](#post-delivery) | Ask the customer's Splunk whether a source's events arrived in a time window. | admin, soc_lead, engineer |
| [`GET /delivery/:id`](#get-deliveryid) | A stored proof, with its fingerprint and signature checked again: "intact" is false if the stored answer changed. | any signed-in user |
| [`GET /delivery/public-key`](#get-deliverypublic-key) | The public key that verifies OpsX's signed proofs (give it to a customer or auditor once). | any signed-in user |
| [`GET /delivery/sources`](#get-deliverysources) | What can be checked for a customer: the indexes, hosts and log types its own Splunk reported to discovery. | any signed-in user |
| [`GET /infrastructure`](#get-infrastructure) | Infrastructure: "Are the servers behind the service healthy?" | any signed-in user |
| [`GET /infrastructure/:id`](#get-infrastructureid) | Infrastructure · Server why?: 24 h of CPU, memory and disk, Splunk's health report and a conclusion. | any signed-in user |
| [`GET /ingestion/fleet`](#get-ingestionfleet) | Ingestion & Licensing: every customer's day against their approved allowance, plus each Splunk's licensed capacity. | any signed-in user |
| [`GET /issues`](#get-issues) | Primary question of the Issues page: what is not Healthy right now, and why? | any signed-in user |
| [`GET /issues/:id`](#get-issuesid) | Issues · Why?: one issue with its evidence history, investigation and timeline. | any signed-in user |
| [`POST /issues/:id/cause`](#post-issuesidcause) | Only after recovery: the confirmed cause is a fact about what happened, not a guess. | admin, soc_lead, engineer |
| [`GET /issues/:id/evidence`](#get-issuesidevidence) | Investigation: aligned evidence around a problem, and the same check before and after it. | any signed-in user |
| [`POST /issues/:id/investigate`](#post-issuesidinvestigate) | Run the matching playbook on an alarm again, now. | admin, soc_lead, engineer |
| [`GET /issues/:id/volume`](#get-issuesidvolume) | Issues · Why?: events per 5 min for the last 3 h against the typical range of the 24 h before. | any signed-in user |
| [`GET /kpis`](#get-kpis) | Detection, acknowledgement and recovery times, blind time and visibility for one month. | any signed-in user |
| [`GET /lab`](#get-lab) | The lab scenarios and their runs with what OpsX did. | any signed-in user |
| [`POST /lab/runs`](#post-labruns) | Record that a lab scenario starts now. OpsX changes nothing; a person causes the failure by hand. | admin, soc_lead, engineer |
| [`POST /lab/runs/:id/finish`](#post-labrunsidfinish) | End a lab run and judge whether OpsX caught the failure in time. | admin, soc_lead, engineer |
| [`GET /logs/splunkd/:id`](#get-logssplunkdid) | One Splunk's splunkd.log as patterns: new, rising, steady and known noise. | any signed-in user |
| [`GET /logs/splunkd/:id/lines`](#get-logssplunkdidlines) | The real lines: all of them in the range, or one pattern, level, component or text. | any signed-in user |
| [`POST /maintenance`](#post-maintenance) | Start a maintenance window for a customer or a Splunk: notifications are muted, evidence is still recorded. | admin, soc_lead |
| [`POST /maintenance/:id/end`](#post-maintenanceidend) | End a maintenance window now. | admin, soc_lead |
| [`GET /monitoring-states`](#get-monitoring-states) | "What is monitored, and what can't be judged yet?" The same answer for Overview and Monitoring coverage. | any signed-in user |
| [`GET /onboarding/:customerId`](#get-onboardingcustomerid) | Onboarding: the steps a new customer goes through before alerts start, each proven from stored facts. | any signed-in user |
| [`GET /people`](#get-people) | People who can own an issue (engineers and above), for the Assign list. | any signed-in user |
| [`GET /playbooks`](#get-playbooks) | The automatic investigations, their steps and recent results. | any signed-in user |
| [`POST /playbooks/:id/dry-run`](#post-playbooksiddry-run) | Dry run: replay a playbook on a real issue now and show every step's result, without saving it. | admin, soc_lead, engineer |
| [`GET /portfolio`](#get-portfolio) | Customers · portfolio: one card per customer so engineers can go through them quickly — the three areas, today's… | any signed-in user |
| [`GET /problems/summary`](#get-problemssummary) | The open-problem count every client uses: web, opsxctl and integrations read the same number. | any signed-in user |
| [`GET /reports/aws`](#get-reportsaws) | AWS accounts over a period (Stage D): coverage, inventory, monthly cost by record type, active findings, configuration… | any signed-in user |
| [`GET /reports/daily`](#get-reportsdaily) | Reports: "What did we deliver to this customer on this day, and what proves it?" | any signed-in user |
| [`GET /reports/documents`](#get-reportsdocuments) | Generated reports you may open, newest first. | any signed-in user |
| [`POST /reports/documents`](#post-reportsdocuments) | Store a report made from a page: cleaned, numbered, fingerprinted and signed. | any signed-in user |
| [`GET /reports/documents/:id`](#get-reportsdocumentsid) | One stored report with its verification (fingerprint and signature). | any signed-in user |
| [`POST /reports/documents/preview`](#post-reportsdocumentspreview) | The cleaned report without storing it, so a customer copy can be read first. | any signed-in user |
| [`GET /reports/evidence/:changeId`](#get-reportsevidencechangeid) | Evidence pack for one change request: the request, OpsX's report, the decision trail and the proof. | any signed-in user |
| [`GET /reports/gaps`](#get-reportsgaps) | "Which sources stopped, when, for how long, and is recovery proven?" From recorded issues, never rebuilt by hand. | any signed-in user |
| [`GET /reports/hosts`](#get-reportshosts) | Daily host report, all customers: which hosts report, which are Late (needs a check), which stopped, and which a… | any signed-in user |
| [`GET /reports/operations`](#get-reportsoperations) | Splunk and infrastructure problems, unknown periods and verified recoveries in a period, from recorded issues. | any signed-in user |
| [`GET /reports/service`](#get-reportsservice) | Service report for one customer over a period (default: this month in the customer's time zone). | any signed-in user |
| [`GET /search`](#get-search) | Global search: customers, Splunk servers, hosts, open problems, changes. Each group is capped. | any signed-in user |
| [`GET /situations`](#get-situations) | Open and recently resolved situations with their cause, effects and owner. | any signed-in user |
| [`GET /situations/:id`](#get-situationsid) | One situation: the causal chain, affected sources, impact, ruled-out causes, changes, members and workflow. | any signed-in user |
| [`POST /situations/:id/acknowledge`](#post-situationsidacknowledge) | Acknowledge a situation: someone has it. It isn't recovery. | admin, soc_lead, engineer |
| [`POST /situations/:id/assign`](#post-situationsidassign) | Assign a situation to an engineer, or to nobody. | admin, soc_lead, engineer |
| [`POST /situations/:id/cause`](#post-situationsidcause) | After verified recovery: the confirmed cause, recorded on every issue of the situation. | admin, soc_lead, engineer |
| [`POST /situations/:id/merge`](#post-situationsidmerge) | A person's correction: this other situation is the same problem. Only within one customer. | admin, soc_lead, engineer |
| [`POST /situations/:id/notes`](#post-situationsidnotes) | Add a note to a situation. | admin, soc_lead, engineer |
| [`GET /situations/:id/related`](#get-situationsidrelated) | IA restructure S4 (docs/frontend/navigation.md): what is related to an investigation, for its Related panel. | any signed-in user |
| [`POST /situations/:id/split`](#post-situationsidsplit) | A person's correction: these issues are a different problem. They move to a new situation and stay there. | admin, soc_lead, engineer |
| [`GET /splunk/forwarders`](#get-splunkforwarders) | Splunk Operations · Forwarders: what Splunk reports about its forwarders. A missing report is not a lost forwarder. | any signed-in user |
| [`GET /telemetry`](#get-telemetry) | Telemetry: "Is every customer's data arriving, and within its allowance?" | any signed-in user |
| [`GET /telemetry/fleet`](#get-telemetryfleet) | Telemetry · Fleet. One row per customer from recorded results only. | any signed-in user |
| [`GET /telemetry/history`](#get-telemetryhistory) | Telemetry · History: when each source was fine, late, silent or unverifiable. | any signed-in user |
| [`GET /telemetry/licence`](#get-telemetrylicence) | Telemetry · Ingestion & licence: MiB per customer day for 30 days, from Splunk's licence usage log. | any signed-in user |
| [`GET /telemetry/log-types`](#get-telemetrylog-types) | Every host + log type pair discovery learned on customers' own Splunks, approved or not. | any signed-in user |
| [`GET /telemetry/matrix`](#get-telemetrymatrix) | Telemetry · Matrix: hosts by log type, for one customer. | any signed-in user |
| [`GET /telemetry/scheduled-searches`](#get-telemetryscheduled-searches) | SIEM health · Scheduled searches: the scheduler of every Splunk, the approved searches with their latest result, what… | any signed-in user |
| [`GET /telemetry/source/:itemId`](#get-telemetrysourceitemid) | One monitored source: its recorded results, past gaps and measured events, for the source detail panel. | any signed-in user |
| [`GET /telemetry/sources/:customerId/:type/:name`](#get-telemetrysourcescustomeridtypename) | One monitored source as an engineer thinks of it: a host, an index or a sourcetype of one customer, with every… | any signed-in user |
| [`GET /topology/customers/:id`](#get-topologycustomersid) | One customer's graph: sources, forwarders, indexes, Splunk and recorded resources. | any signed-in user |
| [`GET /topology/customers/:id/impact`](#get-topologycustomersidimpact) | What a failure here could reach. With no failure on the resource this is a "what if", and the page says so. | any signed-in user |
| [`GET /topology/fleet`](#get-topologyfleet) | All customers: OpsX, each Splunk environment, indexes and verified shared components. | any signed-in user |
| [`DELETE /topology/layout/:view`](#delete-topologylayoutview) | Forget the saved positions of a diagram. | admin, soc_lead, engineer |
| [`PUT /topology/layout/:view`](#put-topologylayoutview) | Saves where boxes sit in one diagram. Only positions, so it never touches evidence. | admin, soc_lead, engineer |
| [`POST /topology/links`](#post-topologylinks) | Record a relationship OpsX can't discover. | admin, soc_lead, engineer |
| [`DELETE /topology/links/:id`](#delete-topologylinksid) | Remove a recorded relationship. Discovered ones can't be removed. | admin, soc_lead, engineer |
| [`POST /topology/nodes`](#post-topologynodes) | Record a resource OpsX can't discover. | admin, soc_lead, engineer |
| [`DELETE /topology/nodes/:id`](#delete-topologynodesid) | Remove a recorded resource and its recorded links. | admin, soc_lead, engineer |
| [`PATCH /topology/nodes/:id`](#patch-topologynodesid) | Edit a recorded resource. | admin, soc_lead, engineer |
| [`GET /topology/vocabulary`](#get-topologyvocabulary) | The kinds and relations a person may record, with their meaning. | any signed-in user |

### POST /baseline/:id/approve

Approve a proposed expectation: it becomes the baseline, the earlier version is kept as superseded.

- **Handler:** [`AssuranceController.approve`](../../server/src/assurance/assurance.controller.ts#L522)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “Only a proposed item can be approved or ignored.”
- **Used by:** [Baselines.tsx](../../web/src/app/pages/Baselines.tsx), [SplunkOps.tsx](../../web/src/app/pages/SplunkOps.tsx), [TelemetrySources.tsx](../../web/src/app/pages/TelemetrySources.tsx) · covered by the smoke test

### POST /baseline/:id/exception

A reporting proposal whose normal pauses do not fit its device level: keep the level (the device must meet it), or approve the documented exception (the level its rhythm fits). A reason is required either way.

- **Handler:** [`AssuranceController.decideException`](../../server/src/assurance/assurance.controller.ts#L315)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `decision` (oneOf ["keep", "exception"] as const), `reason` (reqText 500)
- **Returns:** 201 { ok, level }
- **Errors:** 400 “Invalid id.”, “Say why (at least 5 characters).”, “This proposal does not need an exception.” · 409 “Only a waiting proposal can be decided. Reload: one was already decided or changed.”
- **Used by:** API only · covered by the smoke test

### GET /baseline/:id/history

Every version of one check (who, when, why, value, level), newest first.

- **Handler:** [`AssuranceController.history`](../../server/src/assurance/assurance.controller.ts#L499)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [LevelSheet.tsx](../../web/src/app/pages/LevelSheet.tsx) · covered by the smoke test

### POST /baseline/:id/ignore

Ignore a proposed expectation. It isn't proposed again unless its value changes.

- **Handler:** [`AssuranceController.ignore`](../../server/src/assurance/assurance.controller.ts#L529)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “Only a proposed item can be approved or ignored.”
- **Used by:** API only

### POST /baseline/:id/level

A source's reporting level, changed by an engineer: a new approved version with the reason, the old one kept as history, an open issue carried to the new version. "not_watched" keeps it on screen but stops the check.

- **Handler:** [`AssuranceController.setLevel`](../../server/src/assurance/assurance.controller.ts#L359)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `level`, `reason` (reqText 500), `role`
- **Returns:** 201 { ok, id }
- **Errors:** 400 “A role applies to expected log types only.”, “Invalid id.”, “It is already ….”, “Levels apply to reporting checks (index, host, sourcetype).”, “Say why the level changes (at least 5 characters).”, … · 404 “No approved check with this id.”
- **Used by:** [LevelSheet.tsx](../../web/src/app/pages/LevelSheet.tsx) · covered by the smoke test

### GET /baseline/changed

Telemetry checks (reporting levels, volume, data quality, forwarders) waiting for approval — all customers or one. Approved expectations whose configured value changed (e.g. an allowance): the approved value stays until someone decides. Moved here from Change Approval: it is a baseline decision, not a change request.

- **Handler:** [`AssuranceController.changedExpectations`](../../server/src/assurance/assurance.controller.ts#L250)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [Baselines.tsx](../../web/src/app/pages/Baselines.tsx)

### POST /baseline/exceptions

Several exceptions with one decision and one reason (e.g. a lab replay): all or none, each one versioned and audited on its own, each keeping or taking its own levels.

- **Handler:** [`AssuranceController.decideExceptions`](../../server/src/assurance/assurance.controller.ts#L332)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `decision` (oneOf ["keep", "exception"] as const), `reason` (reqText 500), `ids`
- **Returns:** 201 { ok, decided }
- **Errors:** 400 “Pick between 1 and 500 proposals.”, “Say why (at least 5 characters).”, “This proposal does not need an exception.” · 409 “Only a waiting proposal can be decided. Reload: one was already decided or changed.”
- **Used by:** [TelemetrySources.tsx](../../web/src/app/pages/TelemetrySources.tsx) · covered by the smoke test

### GET /baseline/visibility

Proposed checks that would close a visibility gap (log types, volume, quality, forwarders), by customer.

- **Handler:** [`AssuranceController.visibilityProposals`](../../server/src/assurance/assurance.controller.ts#L264)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [TelemetrySources.tsx](../../web/src/app/pages/TelemetrySources.tsx) · covered by the smoke test

### POST /baseline/visibility/approve

Approves every waiting visibility check in one go; each one is approved, versioned and audited exactly like a single approval.

- **Handler:** [`AssuranceController.approveVisibility`](../../server/src/assurance/assurance.controller.ts#L279)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Body:** `customerId`
- **Returns:** 201 { approved, exceptionsWaiting }
- **Errors:** 400 “Invalid id.” · 404 · 409 “Only a proposed item can be approved or ignored.”
- **Used by:** [TelemetrySources.tsx](../../web/src/app/pages/TelemetrySources.tsx) · covered by the smoke test

### GET /changes

Change requests by section (waiting, scheduled, decided), with counts.

- **Handler:** [`ChangesController.list`](../../server/src/assurance/changes.controller.ts#L720)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `status`, `q`, `from`, `to`
- **Returns:** 200 { requests: [{ label, section, stage, verified, id, number, status, title, reason, requested_by, customer_id, window_start, window_end, suppress_alerts, suppress_items: [string], maintenance_id, version, what_changes, change_type, risk, full_form }] }
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx), [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx) · covered by the smoke test

### POST /changes

Create: a draft (saved as is) or submitted at once (checked first). The old form's body still works.

- **Handler:** [`ChangesController.request`](../../server/src/assurance/changes.controller.ts#L839)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `windowStart` (dateIn), `windowEnd` (dateIn), `windowMinutes` (int 5, 4320), `suppressItems`, `approverId` (text { optional: true, max: 36 }), `customerId` (text { optional: true, max: 36 }), `title` (text { optional: true, max: 200 }), `reason` (text { optional: true, max: 4000 }), `whatChanges` (text { optional: true, max: 4000 }), `impact` (text { optional: true, max: 4000 }), `verificationPlan` (text { optional: true, max: 4000, }), `steps` (text { optional: true, max: 4000 }), `rollback` (text { optional: true, max: 4000 }), `environment` (text { optional: true, max: 60 }), `changeType` (oneOf TYPES), `risk` (oneOf RISKS), `suppressAlerts`, `issueId` (reqText 36), `verification`, `verifyHours` (int 1, 168), `assetKind` (oneOf ["connection", "customer"] as const), `assetId` (reqText 36), `targets`, `draft`
- **Returns:** 201 { id, number }
- **Errors:** 400 “A maintenance window is at most 14 days.”, “Before it can be submitted, add ….”, “Invalid id.”, “The window must end after it starts.”, “reason is required.”, … · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx), [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx) · covered by the smoke test

### GET /changes/:id

One change request with its targets, versions, events, checks and what you may do next.

- **Handler:** [`ChangesController.get`](../../server/src/assurance/changes.controller.ts#L757)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { label, section, stage, targets: [object], events: [object], suppressChecks: [object], operations: [object], allowed: ["approve" \\| "reject" \\| "edit" \\| "submit" \\| "return" \\| "resubmit" \\| "schedule" \\| "implement" \\| "verify_ok" \\| "verify_failed" \\| "reimplement" \\| "cancel" \\| "close"], id, number, status, title, reason, requested_by, customer_id, window_start, window_end, suppress_alerts, suppress_items: [string], maintenance_id, version, what_changes, … }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Automation.tsx](../../web/src/app/pages/Automation.tsx), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [CustomerAllowance.tsx](../../web/src/app/pages/CustomerAllowance.tsx) · covered by the smoke test

### PUT /changes/:id

Edit a draft or a request returned for changes (only its author). Each edit is a new version.

- **Handler:** [`ChangesController.edit`](../../server/src/assurance/changes.controller.ts#L979)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `windowStart` (dateIn), `windowEnd` (dateIn), `windowMinutes` (int 5, 4320), `suppressItems`, `approverId` (text { optional: true, max: 36 }), `customerId` (text { optional: true, max: 36 }), `title` (text { optional: true, max: 200 }), `reason` (text { optional: true, max: 4000 }), `whatChanges` (text { optional: true, max: 4000 }), `impact` (text { optional: true, max: 4000 }), `verificationPlan` (text { optional: true, max: 4000, }), `steps` (text { optional: true, max: 4000 }), `rollback` (text { optional: true, max: 4000 }), `environment` (text { optional: true, max: 60 }), `changeType` (oneOf TYPES), `risk` (oneOf RISKS), `suppressAlerts`, `issueId` (reqText 36), `verification`, `verifyHours` (int 1, 168), `targets`
- **Returns:** 200 { ok }
- **Errors:** 400 “A maintenance window is at most 14 days.”, “Invalid id.”, “The window must end after it starts.”, “targets: a list of at most 50 resources.”, “targets[…] needs ref and name.”, … · 403 · 404 · 409 “A … request can't be edited.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Automation.tsx](../../web/src/app/pages/Automation.tsx), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [CustomerAllowance.tsx](../../web/src/app/pages/CustomerAllowance.tsx) · covered by the smoke test

### POST /changes/:id/:action

Every lifecycle action. Old endpoint names stay as aliases (request-changes → return, done → implement).

- **Handler:** [`ChangesController.act`](../../server/src/assurance/changes.controller.ts#L1102)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `action`
- **Returns:** 201 { ok, status, label }
- **Errors:** 400 “Before it can be submitted, add ….”, “Give the window's start and end.”, “Invalid id.”, “The window must end after it starts.”, “… must be a date and time.” · 403 · 404 · 409 “The approved window starts …; reschedule it first.”, “This request changed since you opened it; look at the new version first.”
- **Used by:** [Operations.tsx](../../web/src/app/pages/Operations.tsx), [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx), [ChangeDecide.tsx](../../web/src/pages/ChangeDecide.tsx), [ChangeDetail.tsx](../../web/src/pages/ChangeDetail.tsx) · covered by the smoke test

### POST /changes/:id/comment

Add a comment to a change request's timeline.

- **Handler:** [`ChangesController.comment`](../../server/src/assurance/changes.controller.ts#L1077)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `note` (reqText 4000)
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ChangeDetail.tsx](../../web/src/pages/ChangeDetail.tsx)

### GET /changes/:id/evidence

The evidence attached to a change request, each item frozen at the moment it was attached.

- **Handler:** [`ChangeEvidenceController.list`](../../server/src/assurance/change-evidence.controller.ts#L228)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”, “The change is …; its evidence can't change any more.” · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### POST /changes/:id/evidence/:eid/remove

Removing evidence keeps its record: who removed it, when and why (the file stays for the audit trail).

- **Handler:** [`ChangeEvidenceController.remove`](../../server/src/assurance/change-evidence.controller.ts#L606)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `eid`
- **Body:** `note` (reqText 1000)
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.”, “The change is …; its evidence can't change any more.” · 403 “Only the person who added it, a SOC lead or an admin can remove it.” · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### GET /changes/:id/evidence/candidates

Issues to attach, searchable: by default those of the change's customer and resources; scope=all searches every issue OpsX recorded. state = open | recovered | any. Newest first.

- **Handler:** [`ChangeEvidenceController.candidates`](../../server/src/assurance/change-evidence.controller.ts#L243)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `scope`, `state`, `q`, `days`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”, “The change is …; its evidence can't change any more.” · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### POST /changes/:id/evidence/file

Upload: the raw file as the body (application/octet-stream), its name in X-File-Name (URL-encoded).

- **Handler:** [`ChangeEvidenceController.file`](../../server/src/assurance/change-evidence.controller.ts#L530)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `length`
- **Returns:** 201 { id }
- **Errors:** 400 “Invalid id.”, “Send the file as application/octet-stream.”, “The change is …; its evidence can't change any more.”, “X-File-Name isn't valid.” · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### POST /changes/:id/evidence/issue

Attach an alarm as evidence: its condition, explanation and recorded results as they were.

- **Handler:** [`ChangeEvidenceController.issue`](../../server/src/assurance/change-evidence.controller.ts#L294)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `issueId` (reqText 36)
- **Returns:** 201 { id }
- **Errors:** 400 “Invalid id.”, “The change is …; its evidence can't change any more.” · 404 “Unknown issue.”
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### GET /changes/:id/evidence/issue/:issueId

What attaching an issue would store, shown before attaching.

- **Handler:** [`ChangeEvidenceController.issuePreview`](../../server/src/assurance/change-evidence.controller.ts#L283)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `issueId`
- **Returns:** 200 { kind, title, summary, condition, from, to, snapshot: { resources: [string], notes: [{ … }], results: { … } \\| null, id, title, condition, explanation, opened_at, last_seen_at, closed_at, baseline_item_id, check_subject, connection, customer }, issueId }
- **Errors:** 400 “Invalid id.”, “The change is …; its evidence can't change any more.” · 404 “Unknown issue.”
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### POST /changes/:id/evidence/link

Attach a link with a title and a note; OpsX never opens it.

- **Handler:** [`ChangeEvidenceController.link`](../../server/src/assurance/change-evidence.controller.ts#L502)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `url` (reqText 2000), `title` (text { optional: true, max: 200 }), `note` (text { optional: true, max: 1000 })
- **Returns:** 201 { id }
- **Errors:** 400 “Invalid id.”, “Only http and https links.”, “The change is …; its evidence can't change any more.”, “The link isn't a valid URL.” · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### POST /changes/:id/evidence/range

What OpsX recorded for the change's resources in a past period: per check, how often each condition was seen, the first and last problem, and the issues of that period.

- **Handler:** [`ChangeEvidenceController.range`](../../server/src/assurance/change-evidence.controller.ts#L311)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `from` (reqText 40), `to` (reqText 40), `title` (text { optional: true, max: 200 }), `preview`
- **Returns:** 201 { id } or { kind, title, summary, condition, from, to, snapshot: { checks: [{ … }], issues: [{ … }], targets: [string] } }
- **Errors:** 400 “A period is at most 31 days.”, “Evidence covers the past: the period can't end in the future.”, “Invalid id.”, “The change is …; its evidence can't change any more.”, “The period must end after it starts.”, … · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### POST /changes/:id/evidence/report

Attach an OpsX report of the chosen period as evidence.

- **Handler:** [`ChangeEvidenceController.report`](../../server/src/assurance/change-evidence.controller.ts#L470)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { id }
- **Errors:** 400 “Invalid id.”, “OpsX writes a report for a customer or a Splunk environment; this change has neither.”, “The change is …; its evidence can't change any more.” · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### POST /changes/:id/evidence/state

Attach the recorded state of the change's targets now.

- **Handler:** [`ChangeEvidenceController.state`](../../server/src/assurance/change-evidence.controller.ts#L428)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { id }
- **Errors:** 400 “Invalid id.”, “The change is …; its evidence can't change any more.” · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### GET /changes/:id/files/:fileId

Files are served only to signed-in users, as downloads (images can be shown inline).

- **Handler:** [`ChangeEvidenceController.download`](../../server/src/assurance/change-evidence.controller.ts#L566)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `fileId`
- **Query:** `inline`
- **Returns:** 200 written by the handler (a file or a redirect)
- **Errors:** 400 “Invalid id.”, “The change is …; its evidence can't change any more.” · 404
- **Used by:** [ChangeEvidence.tsx](../../web/src/pages/ChangeEvidence.tsx)

### GET /changes/:id/logs

Execution log of one change: each verification evaluation that changed something (and C5 deliveries).

- **Handler:** [`ChangesController.logs`](../../server/src/assurance/changes.controller.ts#L829)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** API only

### GET /changes/:id/messages

Delivery log of a change: every email, its recipients and what the mail service answered.

- **Handler:** [`ChangeChannelsController.messages`](../../server/src/assurance/change-channels.controller.ts#L624)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [ChangeNotify.tsx](../../web/src/pages/ChangeNotify.tsx)

### PUT /changes/:id/recipients

Recipients of a request (C7). Not part of the request's content, so saving them doesn't make a new version.

- **Handler:** [`ChangeChannelsController.recipients`](../../server/src/assurance/change-channels.controller.ts#L521)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `notifyTo`, `notifyCc`, `mailSender`
- **Returns:** 200 { notifyTo: [string], notifyCc: [string], mailSender }
- **Errors:** 400 “Invalid id.”, “The change is ….”, “The sender isn't valid.”, “…: "…" isn't an email address.”, “…: at most … addresses.” · 403 “Only the requester, a SOC lead or an admin can send it.” · 404
- **Used by:** [ChangeForm.tsx](../../web/src/pages/ChangeForm.tsx), [ChangeNotify.tsx](../../web/src/pages/ChangeNotify.tsx)

### POST /changes/:id/send/email

Email the request to one approver (kept from C5): an OpsX SOC lead or admin, not the requester. An address typed by hand must belong to such a user; OpsX never sends a decision link to anyone else.

- **Handler:** [`ChangeChannelsController.email`](../../server/src/assurance/change-channels.controller.ts#L638)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `approverId`, `address` (emailIn), `mailSender`
- **Returns:** 201 { ok, to, links }
- **Errors:** 400 “Invalid id.”, “Only a submitted request waiting for a decision can be sent.”, “That mailbox isn't yours.”, “That sender no longer exists.”, “The email wasn't sent: …”, … · 403 “Only the requester, a SOC lead or an admin can send it.” · 404
- **Used by:** API only

### POST /changes/:id/send/now

Send a submitted request with its saved recipients: the approver's email (with a decision link) and one notification email to To + CC. Each message is recorded with what the mail service answered.

- **Handler:** [`ChangeChannelsController.send`](../../server/src/assurance/change-channels.controller.ts#L583)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { from, results: [{ kind, to: [string], ok, result, links } or { kind, to: [string], ok, error } or { kind, to: [string], cc: [string], ok, result } or { kind, to: [string], cc: [string], ok, error }] }
- **Errors:** 400 “Invalid id.”, “Nobody to send to: choose an approver or add recipients.”, “Only a submitted request waiting for a decision can be sent.”, “That mailbox isn't yours.”, “That sender no longer exists.”, … · 403 “Only the requester, a SOC lead or an admin can send it.” · 404
- **Used by:** [ChangeForm.tsx](../../web/src/pages/ChangeForm.tsx), [ChangeNotify.tsx](../../web/src/pages/ChangeNotify.tsx)

### POST /changes/:id/send/preview

Exactly what would be sent, without sending: the approver's email and the notification email.

- **Handler:** [`ChangeChannelsController.preview`](../../server/src/assurance/change-channels.controller.ts#L544)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `notifyTo`, `notifyCc`, `mailSender`, `approverId`
- **Returns:** 201 { from, approval: { subject, html, text, to: [string] } \\| null, notification: { subject, html, text, to: [string], cc: [string] } \\| null, problems: [string] }
- **Errors:** 400 “Invalid id.”, “That mailbox isn't yours.”, “That sender no longer exists.”, “The sender isn't valid.”, “…: "…" isn't an email address.”, … · 404
- **Used by:** [ChangeForm.tsx](../../web/src/pages/ChangeForm.tsx), [ChangeNotify.tsx](../../web/src/pages/ChangeNotify.tsx)

### GET /changes/:id/send/preview.html

The preview email as its own document, for the page's preview frame (nginx gives this path a CSP that allows the email's inline styles and nothing else: no scripts, sandboxed, framed only by OpsX). Uses the saved recipients.

- **Handler:** [`ChangeChannelsController.previewHtml`](../../server/src/assurance/change-channels.controller.ts#L557)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `kind`
- **Returns:** 200 written by the handler (a file or a redirect)
- **Errors:** 400 “Invalid id.”, “That mailbox isn't yours.”, “That sender no longer exists.”, “The sender isn't valid.”, “…: "…" isn't an email address.”, … · 404 “Nothing to preview for this email.”
- **Used by:** [ChangeNotify.tsx](../../web/src/pages/ChangeNotify.tsx)

### GET /changes/assets

Old form's assets (kept), plus the target kinds and approvers the new form uses.

- **Handler:** [`ChangesController.assets`](../../server/src/assurance/changes.controller.ts#L500)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { assets: [object], types: ["Planned maintenance"], risks: ["low"], approvers: [object], targetKinds: [{ kind, label }] }
- **Used by:** [ChangeForm.tsx](../../web/src/pages/ChangeForm.tsx), [ChangeNotify.tsx](../../web/src/pages/ChangeNotify.tsx) · covered by the smoke test

### GET /changes/channels/senders

Who can send for the signed-in user: organization senders and their own mailboxes.

- **Handler:** [`ChangeChannelsController.senderList`](../../server/src/assurance/change-channels.controller.ts#L514)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ key, kind, label, from, ready, problem, isDefault } or { key, kind, label, from, ready, problem, isDefault }]
- **Used by:** [ChangeNotify.tsx](../../web/src/pages/ChangeNotify.tsx)

### GET /changes/channels/status

What can be used to ask for approval right now.

- **Handler:** [`ChangeChannelsController.status`](../../server/src/assurance/change-channels.controller.ts#L495)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { publicUrl, mail: { id, name, provider, from, status } \\| null }
- **Used by:** API only

### POST /changes/checks

The approved checks that belong to the chosen targets: what alert muting can be limited to.

- **Handler:** [`ChangesController.checks`](../../server/src/assurance/changes.controller.ts#L680)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `targets`
- **Returns:** 201 [{ id, customer_id, customer, kind, subject, condition }]
- **Errors:** 400 “Invalid id.”, “targets: a list of at most 50 resources.”, “targets[…] needs ref and name.”, “targets[…].kind isn't valid.”
- **Used by:** [ChangeForm.tsx](../../web/src/pages/ChangeForm.tsx)

### GET /changes/decide/:token

Open a decision link. The guard already requires a full sign-in; here: it must be the approver the link was sent to, the link unused and unexpired, and the request still the version that was sent.

- **Handler:** [`ChangeChannelsController.open`](../../server/src/assurance/change-channels.controller.ts#L678)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `token`
- **Returns:** 200 { change: { number, title, change_type, risk, customer_name, environment, window_start, window_end, requested_by_name, what_changes, reason, impact, steps, verification_plan, rollback, suppress_alerts, targets: [{ … }], evidence: [{ … }], id, status, requested_by, version, … } \\| null, linkFor, expires }
- **Errors:** 400 “The request changed after this email was sent; open it in OpsX to see the new version.”, “This link expired. Open the request in OpsX to decide.”, “This link was already used.”, “This request is no longer waiting for a decision.” · 403 “This link was sent to …. Sign in as …, or decide from Pending approvals.” · 404 “This link isn't valid.”
- **Used by:** [ChangeDecide.tsx](../../web/src/pages/ChangeDecide.tsx)

### POST /changes/decide/:token/confirm

Decide a change from an email link. The link alone is never enough: the signed-in person must be the approver it was sent to.

- **Handler:** [`ChangeChannelsController.confirm`](../../server/src/assurance/change-channels.controller.ts#L688)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `token`
- **Body:** `decision` (oneOf [ "approve", "return", "reject", ] as const), `note` (text { optional: true, max: 4000 })
- **Returns:** 201 { ok, status, label }
- **Errors:** 400 “The request changed after this email was sent; open it in OpsX to see the new version.”, “This link expired. Open the request in OpsX to decide.”, “This link was already used.”, “This request is no longer waiting for a decision.” · 403 “This link was sent to …. Sign in as …, or decide from Pending approvals.” · 404 “This link isn't valid.”
- **Used by:** [ChangeDecide.tsx](../../web/src/pages/ChangeDecide.tsx)

### GET /changes/export.csv

The history as CSV with the same filters as the list (C6).

- **Handler:** [`ChangesController.exportCsv`](../../server/src/assurance/changes.controller.ts#L603)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 written by the handler (a file or a redirect)
- **Used by:** [Operations.tsx](../../web/src/app/pages/Operations.tsx)

### POST /changes/preview

OpsX's own report for an asset (old form) or the first customer / Splunk target (new form).

- **Handler:** [`ChangesController.preview`](../../server/src/assurance/changes.controller.ts#L687)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `issueId` (text { optional: true, max: 36 }), `windowMinutes`, `assetKind` (oneOf ["connection", "customer"] as const), `assetId` (reqText 36), `targets`
- **Returns:** 201 { why: [string], impact: [string], during: [string], proof: [string] } \\| null
- **Errors:** 400 “Invalid id.”, “targets: a list of at most 50 resources.”, “targets[…] needs ref and name.”, “targets[…].kind isn't valid.” · 404
- **Used by:** [ChangeForm.tsx](../../web/src/pages/ChangeForm.tsx) · covered by the smoke test

### GET /changes/settings

Retention (C6): change records after the change ended, execution logs. Everyone sees it; admins change it.

- **Handler:** [`ChangesController.settings`](../../server/src/assurance/changes.controller.ts#L546)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 object \\| null
- **Used by:** [ChangeManagement.tsx](../../web/src/pages/ChangeManagement.tsx)

### PUT /changes/settings

Save change settings: retention, the address used in links, the sending mailbox.

- **Handler:** [`ChangesController.saveSettings`](../../server/src/assurance/changes.controller.ts#L555)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `keepChangeDays` (int 90, 3650), `keepLogDays` (int 30, 365), `publicUrl` (text { optional: true, max: 200 }), `mailConnectionId`
- **Returns:** 200 object \\| null
- **Errors:** 400 “Invalid id.”, “publicUrl looks like https://opsx.example.internal”
- **Used by:** [ChangeManagement.tsx](../../web/src/pages/ChangeManagement.tsx)

### GET /changes/targets

What a change can be about: customers, Splunk servers, hosts, indexes, services, AWS resources that OpsX knows.

- **Handler:** [`ChangesController.targets`](../../server/src/assurance/changes.controller.ts#L538)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `kind`
- **Returns:** 200 [{ kind, ref, name, customerId, customerName, state, detail }]
- **Errors:** 400 “kind isn't valid.”
- **Used by:** [ChangeForm.tsx](../../web/src/pages/ChangeForm.tsx)

### POST /connections/:id/discover

Run discovery on one Splunk connection now (it also runs every 6 hours).

- **Handler:** [`AssuranceController.discover`](../../server/src/assurance/assurance.controller.ts#L158)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { id, status, steps: [{ name, state, detail, fix, command, query, fingerprint, offPath }] }
- **Errors:** 400 “Discovery is available for Splunk connections only.”, “Invalid id.” · 404
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### GET /console/blindspots

Telemetry · Blind spots: what OpsX expects but can't see, and when it wasn't able to look.

- **Handler:** [`WorkspacesController.blindspots`](../../server/src/assurance/workspaces.controller.ts#L372)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 { noCheck: [{ id, customerId, customer, kind, subject, evidence, evaluatedAt, explanation }], cannotEvaluate: [{ id, customerId, customer, kind, subject, evidence, evaluatedAt, explanation }], waiting: [{ id, customerId, customer, kind, subject, evidence, evaluatedAt, explanation }], metrics: [{ what, why, connectionId, connection, customerId, customer }], recorded: [{ id, name, kind, customer_id, customer }], workerGaps: [{ from, to, minutes }], integrationFailed: [{ customer, at, items }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [Telemetry.tsx](../../web/src/app/pages/Telemetry.tsx) · covered by the smoke test

### GET /console/overview

Every customer's dedicated Splunk at a glance, from recorded results only.

- **Handler:** [`ConsoleController.overview`](../../server/src/assurance/console.controller.ts#L92)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`, `hours`
- **Returns:** 200 { hours, summary: { customers, attention, situations, splunkProblems, environments, sourcesAffected, unverifiable }, lastCheck, matrix: [{ id, name, status, splunk, telemetry, siem, ingestion, infrastructure, active }], environments: [{ id, name, customerId, reachable, health, healthNote, lastRead, metricsAt, infrastructure: { … }, resources: { … } \\| null }], activity: [{ key, at, kind, title, condition, customer, to }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [AppShell.tsx](../../web/src/app/AppShell.tsx), [ds.tsx](../../web/src/app/ds.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx), [Home.tsx](../../web/src/app/pages/Home.tsx)

### GET /console/volume-quality

Volume & Quality: "Are logs arriving in normal amounts, on time and usable?" From recorded check results.

- **Handler:** [`ConsoleController.volumeQuality`](../../server/src/assurance/console.controller.ts#L322)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`, `hours`
- **Returns:** 200 { hours, items: [{ stale, history: [object], gaps: [object], id, kind, subject, customer_id, customer, expected_value, condition, actual, explanation, evaluated_at }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [Telemetry.tsx](../../web/src/app/pages/Telemetry.tsx)

### GET /coverage

What OpsX can verify per customer: every expected item with its monitoring state and evidence.

- **Handler:** [`ServiceController.coverage`](../../server/src/assurance/service.controller.ts#L106)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { customers: [{ id, name, status }], rows: [{ key, label, area, cells }], totals: { cells, fresh, notConfigured, failed } }
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [nav.ts](../../web/src/app/nav.ts), [AwsDiscovery.tsx](../../web/src/pages/AwsDiscovery.tsx), [Coverage.tsx](../../web/src/pages/Coverage.tsx) · covered by the smoke test

### GET /customers/:id/allowances

Licence allowances of one customer: the current limit per index, every earlier version (who, when, why) and the customer's indexes that have no allowance yet. Editing goes through POST customers/:id/baseline.

- **Handler:** [`AssuranceController.allowances`](../../server/src/assurance/assurance.controller.ts#L607)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { customer: { id, name, timezone }, current: [{ id, index, value, status, version, provenance, note, decided_at, decided_by }], proposed: [{ id, index, value, status, version, provenance, note, decided_at, decided_by }], history: [{ id, index, value, status, version, provenance, note, decided_at, decided_by }], indexes: [string] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** API only · covered by the smoke test

### GET /customers/:id/baseline

A customer's baseline: approved, proposed and ignored expectations with their latest result.

- **Handler:** [`AssuranceController.baseline`](../../server/src/assurance/assurance.controller.ts#L181)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { customerStatus, kinds: {  }, items: [object], results: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Baselines.tsx](../../web/src/app/pages/Baselines.tsx), [CustomerAllowance.tsx](../../web/src/app/pages/CustomerAllowance.tsx) · covered by the smoke test

### POST /customers/:id/baseline

For values that cannot be discovered: entered by a person, with where the value comes from.

- **Handler:** [`AssuranceController.addManual`](../../server/src/assurance/assurance.controller.ts#L648)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `kind` (oneOf Object.keys(BASELINE_KINDS) as BaselineKind[]), `subject` (reqText 281), `value`, `note` (reqText 500), `role`
- **Returns:** 201 { id }
- **Errors:** 400 “Invalid id.”, “value must be a positive number.” · 404
- **Used by:** [Baselines.tsx](../../web/src/app/pages/Baselines.tsx), [CustomerAllowance.tsx](../../web/src/app/pages/CustomerAllowance.tsx) · covered by the smoke test

### GET /customers/:id/evidence

IA restructure S3: every piece of evidence collected in one customer's investigations, newest first, for the customer workspace's Evidence section. Same access as an investigation's own page; read only (evidence is immutable). The content itself stays on the investigation page; this lists what, where, when, who and the hashes.

- **Handler:** [`SituationsController.customerEvidence`](../../server/src/assurance/situations.controller.ts#L411)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [Customers.tsx](../../web/src/app/pages/Customers.tsx)

### GET /customers/:id/ingestion

A customer's usage today against its allowance, its parts by index, host and log type, and the last days.

- **Handler:** [`CustomerIngestionController.ingestion`](../../server/src/assurance/customer-ingestion.controller.ts#L90)
- **Who:** any signed-in user · **Scope:** checks the customer in `:id`
- **Path:** `id`
- **Returns:** 200 { customer: { id, name, timezone, status }, allowance: { id, mib, version, note, decidedAt, decidedBy } \\| null, history: [{ mib, version, status, note, decidedAt, decidedBy }], check: { condition, stale, evidence, explanation, detail, evaluated_at } \\| null, resources: [{ connectionId, name, shared, indexes: [string] \\| null }], today: { day, usedMib, percent, hoursElapsed, projection: { … } \\| null, byIndex: [{ … }] }, days: [{ day, mib }], errors: [string], violations: [{ day, used, allowed }], licences: [{ id, name, shared, quotaBytes, usedBytes, error, observedAt }], indexAllowances: [{ index, allowed }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [CustomerAllowance.tsx](../../web/src/app/pages/CustomerAllowance.tsx), [IngestionAnalysis.tsx](../../web/src/app/pages/IngestionAnalysis.tsx) · covered by the smoke test

### GET /customers/:id/ingestion-scope

Shared Splunks and their indexes, for assigning: which are this customer's, free, or another customer's.

- **Handler:** [`CustomerIngestionController.scope`](../../server/src/assurance/customer-ingestion.controller.ts#L214)
- **Who:** any signed-in user · **Scope:** checks the customer in `:id`
- **Path:** `id`
- **Returns:** 200 { shared: [{ connectionId, name, indexes: [object], taken }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [CustomerAllowance.tsx](../../web/src/app/pages/CustomerAllowance.tsx) · covered by the smoke test

### POST /customers/:id/ingestion-scope

Assign an index of a shared Splunk to this customer, or take it back.

- **Handler:** [`CustomerIngestionController.assign`](../../server/src/assurance/customer-ingestion.controller.ts#L239)
- **Who:** admin, soc_lead · **Scope:** checks the customer in `:id`
- **Path:** `id`
- **Body:** `connectionId`, `index`, `assigned`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.”, “This Splunk belongs to one customer as a whole; only a shared Splunk's indexes are assigned.”, “assigned must be true or false.”, “index must be a customer index name.” · 404 · 409 “This index is already assigned to another customer. Remove it there first.”
- **Used by:** [CustomerAllowance.tsx](../../web/src/app/pages/CustomerAllowance.tsx) · covered by the smoke test

### GET /customers/:id/ingestion/breakdown

what drives a customer's ingestion. Measured from each Splunk's licence usage log over what counts for the customer (its own Splunk, or its indexes on a shared one), cached 5 minutes. A Splunk that can't be read is listed in `errors` and the totals are marked incomplete; nothing is estimated in its place.

- **Handler:** [`CustomerIngestionController.breakdown`](../../server/src/assurance/customer-ingestion.controller.ts#L63)
- **Who:** any signed-in user · **Scope:** checks the customer in `:id`
- **Path:** `id`
- **Returns:** 200 { totals: { today, yesterday, weekAvg }, unattributed: { host: { … }, sourcetype: { … } }, hosts: [{ name, today, yesterday, weekAvg }], sourcetypes: [{ name, today, yesterday, weekAvg }], indexes: [{ name, today, yesterday, weekAvg }], day, timezone, complete, errors: [string] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [IngestionAnalysis.tsx](../../web/src/app/pages/IngestionAnalysis.tsx) · covered by the smoke test

### GET /customers/:id/profile

Customers · Assurance profile: "Is this customer getting what they were promised, area by area?"

- **Handler:** [`ChartsController.profile`](../../server/src/assurance/charts.controller.ts#L1182)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { customer: { id, name, status, timezone, owner_team }, areas: { service: { … }, telemetry: { … }, infrastructure: { … } }, steps: [{ name, state, detail }], items: [{ label, state, id, area, kind, subject, value, unit, connection_name, condition, evidence, actual, explanation, evaluated_at, stale, issue_id }], connections: [{ id, name, kind, status, health, health_explanation, last_discovery }], openIssues, areaDays: [{ area, day, healthy, total }], verifiedRecoveries }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Customers.tsx](../../web/src/app/pages/Customers.tsx) · covered by the smoke test

### GET /delivery

The delivery checks made so far, newest first.

- **Handler:** [`DeliveryController.list`](../../server/src/assurance/delivery.controller.ts#L107)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Delivery.tsx](../../web/src/app/pages/Delivery.tsx), [SourceDetail.tsx](../../web/src/app/pages/SourceDetail.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### POST /delivery

Ask the customer's Splunk whether a source's events arrived in a time window. The answer is fingerprinted, signed and kept.

- **Handler:** [`DeliveryController.check`](../../server/src/assurance/delivery.controller.ts#L156)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `customerId` (reqText 36), `kind` (oneOf KINDS as unknown as Kind[]), `subject` (reqText 281), `from`, `to`
- **Returns:** 201 { id, number, fingerprint, intact, payload, signature, key_id, signatureValid, result: { request: { … }, server, queries: [string], ranAt, ranBy, verdict, events, firstEvent, lastEvent, stepMinutes, buckets: [{ … }], received, arrivedAfter, countsError, late: [{ … }], gaps: [{ … }], gapMinutes, minGapMinutes, notKeptBefore, delay, opsx: { … } } }
- **Errors:** 400 “A check covers at most … days.”, “Choose a source from the list (one this customer's Splunk reported).”, “Could not search … (…): …”, “Invalid id.”, “The customer's Splunk connection is not usable.”, … · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Delivery.tsx](../../web/src/app/pages/Delivery.tsx), [SourceDetail.tsx](../../web/src/app/pages/SourceDetail.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### GET /delivery/:id

A stored proof, with its fingerprint and signature checked again: "intact" is false if the stored answer changed; "signatureValid" is false if the answer or its fingerprint was changed by someone without the signing key.

- **Handler:** [`DeliveryController.proof`](../../server/src/assurance/delivery.controller.ts#L126)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { payload, intact, signatureValid, id, number, result, fingerprint, created_at, created_by, signature, key_id }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Delivery.tsx](../../web/src/app/pages/Delivery.tsx) · covered by the smoke test

### GET /delivery/public-key

The public key that verifies OpsX's signed proofs (give it to a customer or auditor once).

- **Handler:** [`DeliveryController.publicKey`](../../server/src/assurance/delivery.controller.ts#L119)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { pem, keyId }
- **Used by:** [Delivery.tsx](../../web/src/app/pages/Delivery.tsx) · covered by the smoke test

### GET /delivery/sources

What can be checked for a customer: the indexes, hosts and log types its own Splunk reported to discovery.

- **Handler:** [`DeliveryController.sources`](../../server/src/assurance/delivery.controller.ts#L80)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 { customer: { id, name, timezone }, sources: [{ kind, subject, connection }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Delivery.tsx](../../web/src/app/pages/Delivery.tsx) · covered by the smoke test

### GET /infrastructure

Infrastructure: "Are the servers behind the service healthy?"

- **Handler:** [`ViewsController.infrastructure`](../../server/src/assurance/views.controller.ts#L170)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Investigations.tsx](../../web/src/app/pages/Investigations.tsx), [Lab.tsx](../../web/src/app/pages/Lab.tsx), [Splunk.tsx](../../web/src/app/pages/Splunk.tsx) · covered by the smoke test

### GET /infrastructure/:id

Infrastructure · Server why?: 24 h of CPU, memory and disk, Splunk's health report and a conclusion.

- **Handler:** [`ChartsController.server`](../../server/src/assurance/charts.controller.ts#L1086)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `hours`
- **Returns:** 200 { id, name, hours, host, customerId, health: { kind, value, observed_at } \\| null, metrics: { kind, value, observed_at } \\| null, history: { resources: [{ … }], disks: [{ … }] } \\| null, historyError, processes: [{ process, cpuPercent, memMb }] \\| null, processesError, indexes: [{ subject, size_mb, max_mb, observed_at }], conclusion, issues: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Ingestion.tsx](../../web/src/app/pages/Ingestion.tsx), [Splunk.tsx](../../web/src/app/pages/Splunk.tsx) · covered by the smoke test

### GET /ingestion/fleet

Ingestion & Licensing: every customer's day against their approved allowance, plus each Splunk's licensed capacity.

- **Handler:** [`WorkspacesController.ingestionFleet`](../../server/src/assurance/workspaces.controller.ts#L263)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 { allowances: [{ days: [object], signal, normal, needDays, id, scope, customerId, customer, timezone, index, allowedMib, usedMib, percent, condition, explanation, evaluatedAt, hoursElapsed, projection: { … } \\| null }], capacity: [{ id, name, customer, customerId, quotaBytes, usedBytes, error, observedAt }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [Customers.tsx](../../web/src/app/pages/Customers.tsx), [Home.tsx](../../web/src/app/pages/Home.tsx), [Ingestion.tsx](../../web/src/app/pages/Ingestion.tsx), [Reports.tsx](../../web/src/pages/Reports.tsx) · covered by the smoke test

### GET /issues

Primary question of the Issues page: what is not Healthy right now, and why?

- **Handler:** [`AssuranceController.issues`](../../server/src/assurance/assurance.controller.ts#L220)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { open: [object], closed: [object], watching: { checks, health } \\| null }
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Baselines.tsx](../../web/src/app/pages/Baselines.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx) · covered by the smoke test

### GET /issues/:id

Issues · Why?: one issue with its evidence history, investigation and timeline.

- **Handler:** [`ChartsController.issue`](../../server/src/assurance/charts.controller.ts#L829)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `hours`
- **Returns:** 200 { lastEvent, firstFailed, impact: [{ who, effect, note }], map: { cause: [{ … }], server: { … } \\| null, carries: [{ … }], harmed: [{ … }] }, connectionId, issue: { baseline_item_id, connection_id, customer_id, condition, explanation, opened_at }, label, history: [object], hours, situation: { id, title, condition, root_issue_id, summary, cause, members, closed_at, seen_before } \\| null, sameCause, changes: [object], events: [object], health }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [resource-boxes.tsx](../../web/src/app/aws/resource-boxes.tsx), [investigation-parts.tsx](../../web/src/app/investigation-parts.tsx), [nav.ts](../../web/src/app/nav.ts), [Automation.tsx](../../web/src/app/pages/Automation.tsx) · covered by the smoke test

### POST /issues/:id/cause

Only after recovery: the confirmed cause is a fact about what happened, not a guess.

- **Handler:** [`SituationsController.cause`](../../server/src/assurance/situations.controller.ts#L593)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `cause` (reqText 200), `side`, `note` (text { optional: true, max: 300 })
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.”, “cause must be one of: ….”, “side must be customer, ours or undetermined.” · 409 “A cause is recorded only after verified recovery (resolved issue).”
- **Used by:** API only · covered by the smoke test

### GET /issues/:id/evidence

Investigation: aligned evidence around a problem, and the same check before and after it.

- **Handler:** [`WorkspacesController.issueEvidence`](../../server/src/assurance/workspaces.controller.ts#L484)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { from, to, minutes, started, ended, lanes: { reach: [{ … }], own: [{ … }], related: [{ … }] }, lastGoodRead, events: [{ at, what, to }], before: { total, healthy, actual } \\| null, after: { total, healthy, actual } \\| null, afterMinutes, verifiedBy: [{ at, condition }], awsConnected }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [investigation-parts.tsx](../../web/src/app/investigation-parts.tsx)

### POST /issues/:id/investigate

Run the matching playbook on an alarm again, now.

- **Handler:** [`WorkController.investigate`](../../server/src/assurance/work.controller.ts#L113)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { playbook, title, steps: [{ name, state, detail, fix, command, query, fingerprint, offPath }], conclusion, next: [string], ranAt, log: { connectionId, connection, from, to, errorLines, top: [{ … }] } }
- **Errors:** 400 “Invalid id.”, “No playbook covers this issue.” · 404
- **Used by:** [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx)

### GET /issues/:id/volume

Issues · Why?: events per 5 min for the last 3 h against the typical range of the 24 h before.

- **Handler:** [`ChartsController.volume`](../../server/src/assurance/charts.controller.ts#L314)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `hours`
- **Returns:** 200 { points } or { points, error } or { hours, points: [{ start, count }], band: { low, high }, source }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [investigation-parts.tsx](../../web/src/app/investigation-parts.tsx), [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx)

### GET /kpis

Detection, acknowledgement and recovery times, blind time and visibility for one month.

- **Handler:** [`KpisController.kpis`](../../server/src/assurance/kpis.controller.ts#L238)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`, `month`
- **Returns:** 200 { trend: [{ month, mttd, mttr, visibility, blind }], causes: { verified, with_cause, customer, ours, undetermined, repeats, repeats_ours, repeats_customer } \\| null, month, snapshotAt, kpis: { period: { … }, mttd: { … }, mtta: { … }, mttr: { … }, blind: { … }, partial: { … }, visibility: { … }, closings: { … } } } or { trend: [{ month, mttd, mttr, visibility, blind }], causes: { verified, with_cause, customer, ours, undetermined, repeats, repeats_ours, repeats_customer } \\| null, month, snapshotAt, kpis: { period: { … }, mttd: { … }, mtta: { … }, mttr: { … }, blind: { … }, partial: { … }, visibility: { … }, closings: { … } } }
- **Errors:** 400 “Invalid id.”, “month must be YYYY-MM, not in the future.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [report-docs.tsx](../../web/src/app/report-docs.tsx), [response-times.tsx](../../web/src/app/response-times.tsx), [Kpis.tsx](../../web/src/pages/Kpis.tsx) · covered by the smoke test

### GET /lab

The lab scenarios and their runs with what OpsX did.

- **Handler:** [`WorkController.lab`](../../server/src/assurance/work.controller.ts#L133)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { scenarios, expected, runs: [{ judgement, reactions: [object], id, scenario, customer_id, customer_name, note, started_by_name, started_at, finished_at }] }
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Lab.tsx](../../web/src/app/pages/Lab.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### POST /lab/runs

Record that a lab scenario starts now. OpsX changes nothing; a person causes the failure by hand.

- **Handler:** [`WorkController.start`](../../server/src/assurance/work.controller.ts#L193)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `scenario` (reqText 60), `customerId` (text { optional: true, max: 36 }), `note` (text { optional: true, max: 500 })
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Invalid id.”, “Unknown scenario.”
- **Used by:** [Lab.tsx](../../web/src/app/pages/Lab.tsx) · covered by the smoke test

### POST /lab/runs/:id/finish

End a lab run and judge whether OpsX caught the failure in time.

- **Handler:** [`WorkController.finish`](../../server/src/assurance/work.controller.ts#L223)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 409 “Run not found or already finished.”
- **Used by:** [Lab.tsx](../../web/src/app/pages/Lab.tsx)

### GET /logs/splunkd/:id

One Splunk's splunkd.log as patterns: new, rising, steady and known noise.

- **Handler:** [`LogsController.summary`](../../server/src/assurance/logs.controller.ts#L56)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `range`
- **Returns:** 200 { error, errorKind, connection: { id, name }, range, span, readAt, source, spl } or { error, totals: { errors, warnings, patterns, worth, fresh, hidden }, capped, chart: [{ start }] \\| null, levels: ["FATAL"], patterns: [{ area, harm, worth, noise, class, id, level, component, pattern, example, count, last24h, days, first, last, hosts: [string] }], connection: { id, name }, range, span, readAt, source, spl }
- **Errors:** 400 “Invalid id.”, “Range must be 4h or 1d to 30d.” · 404
- **Used by:** [Splunk.tsx](../../web/src/app/pages/Splunk.tsx), [SplunkOps.tsx](../../web/src/app/pages/SplunkOps.tsx) · covered by the smoke test

### GET /logs/splunkd/:id/lines

The real lines: all of them in the range, or one pattern, level, component or text.

- **Handler:** [`LogsController.lines`](../../server/src/assurance/logs.controller.ts#L124)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `range`, `level`, `component`, `pattern`, `q`, `offset`
- **Returns:** 200 { error, lines: [object], more } or { error, lines: [{ time, host, level, component, message, raw }], more, offset }
- **Errors:** 400 “Invalid component.”, “Invalid id.”, “Invalid pattern id.”, “Range must be 4h or 1d to 30d.”, “Search text: letters, digits, space and . : / = - only (max 60).”, … · 404
- **Used by:** [SplunkOps.tsx](../../web/src/app/pages/SplunkOps.tsx) · covered by the smoke test

### POST /maintenance

Start a maintenance window for a customer or a Splunk: notifications are muted, evidence is still recorded.

- **Handler:** [`SituationsController.startMaintenance`](../../server/src/assurance/situations.controller.ts#L621)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Body:** `customerId` (text { optional: true, max: 36 }), `connectionId` (text { optional: true, max: 36, }), `hours`, `reason` (reqText 300)
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Choose a customer or a server.”, “Invalid id.”, “hours must be between 0 and 72.”
- **Used by:** [Investigations.tsx](../../web/src/app/pages/Investigations.tsx) · covered by the smoke test

### POST /maintenance/:id/end

End a maintenance window now.

- **Handler:** [`SituationsController.endMaintenance`](../../server/src/assurance/situations.controller.ts#L660)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 409 “Window not found or already ended.”
- **Used by:** [Investigations.tsx](../../web/src/app/pages/Investigations.tsx)

### GET /monitoring-states

"What is monitored, and what can't be judged yet?" The same answer for Overview and Monitoring coverage.

- **Handler:** [`ViewsController.monitoringStates`](../../server/src/assurance/views.controller.ts#L37)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 { counts: {  }, notScheduled, undecided: { learning, eventDriven, searches, patterned } }
- **Errors:** 400 “Invalid id.”
- **Used by:** [Baselines.tsx](../../web/src/app/pages/Baselines.tsx), [Visibility.tsx](../../web/src/console/Visibility.tsx) · covered by the smoke test

### GET /onboarding/:customerId

Onboarding: the steps a new customer goes through before alerts start, each proven from stored facts.

- **Handler:** [`ServiceController.onboarding`](../../server/src/assurance/service.controller.ts#L428)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `customerId`
- **Returns:** 200 { customer: { id, name, status, updated_at, owner_team }, steps: [{ name, state, detail } or { name, state, detail, action }], ready, connections: [{ id, name, kind, status }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### GET /people

People who can own an issue (engineers and above), for the Assign list.

- **Handler:** [`SituationsController.people`](../../server/src/assurance/situations.controller.ts#L506)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx)

### GET /playbooks

The automatic investigations, their steps and recent results.

- **Handler:** [`WorkController.playbooks`](../../server/src/assurance/work.controller.ts#L28)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { playbooks: { source_silent: { … }, ingestion_over: { … }, splunk_unhealthy: { … }, data_pipeline: { … }, search_not_running: { … }, cannot_read: { … } }, library: [{ name, locked }], runs: [{ playbook, open, last_run }], recent: [object], cases: [{ id, title, playbook, customer_id, customer_name, closed_at }], total: [{ playbook, n }] }
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Automation.tsx](../../web/src/app/pages/Automation.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### POST /playbooks/:id/dry-run

Dry run: replay a playbook on a real issue now and show every step's result, without saving it.

- **Handler:** [`WorkController.dryRun`](../../server/src/assurance/work.controller.ts#L77)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `issueId` (text { optional: true, max: 36 })
- **Returns:** 201 { issueId, result: { playbook, title, steps: [{ … }], conclusion, next: [string], ranAt, log: { … } } }
- **Errors:** 400 “Invalid id.”, “No issue to test this playbook on yet.”, “That issue is handled by a different playbook.” · 404
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx) · covered by the smoke test

### GET /portfolio

Customers · portfolio: one card per customer so engineers can go through them quickly — the three areas, today's licence use, open issues, 14 days of results and what setup step is missing.

- **Handler:** [`ChartsController.portfolio`](../../server/src/assurance/charts.controller.ts#L655)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ id, name, code, status, timezone, ownerTeam, connections, overall, areas: { telemetry, service, infrastructure }, why: { total, checks, reasons: [object] } \\| null, checks: { total, healthy, unknown }, licence: { scope, index, approvedMib, usedMib, percent, condition, evaluatedAt } \\| null, problems: { open, broken }, issues: { open, broken, worst: { … } \\| null }, days: [{ day, value }], lastEvidence, next: { text, to } \\| null }]
- **Used by:** [Palette.tsx](../../web/src/Palette.tsx), [AppShell.tsx](../../web/src/app/AppShell.tsx), [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [ds.tsx](../../web/src/app/ds.tsx) · covered by the smoke test

### GET /problems/summary

The open-problem count every client uses: web, opsxctl and integrations read the same number.

- **Handler:** [`SituationsController.problemsSummary`](../../server/src/assurance/situations.controller.ts#L192)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { checkedAt, open, shared, awsAlarms, byCustomer, definition }
- **Used by:** API only

### GET /reports/aws

AWS accounts over a period (Stage D): coverage, inventory, monthly cost by record type, active findings, configuration changes and AWS issues. Every figure is an AWS read or an OpsX count of AWS reads, said as such.

- **Handler:** [`ReportsController.aws`](../../server/src/assurance/reports.controller.ts#L355)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `days`
- **Returns:** 200 { kind, title, days, accounts: [{ id, name, accountId, regions: [string], coverage: [object], inventory: [object], findings: [object], changes: [object], issues: [object] }], cost: [{ billing, period, key, amount, unit, estimated }], budgetIssues: [{ title, condition, opened_at, closed_at }] }
- **Used by:** [Reports.tsx](../../web/src/pages/Reports.tsx)

### GET /reports/daily

Reports: "What did we deliver to this customer on this day, and what proves it?"

- **Handler:** [`ViewsController.daily`](../../server/src/assurance/views.controller.ts#L187)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`, `day`
- **Returns:** 200 { customer: { id, name, status, timezone }, day, from, to, expectedChecksPerItem, kinds: {  }, items: [object], issues: [object] }
- **Errors:** 400 “Invalid id.”, “Unsupported day for this time zone.”, “day must be YYYY-MM-DD.” · 404
- **Used by:** [Reports.tsx](../../web/src/pages/Reports.tsx) · covered by the smoke test

### GET /reports/documents

Generated reports you may open, newest first.

- **Handler:** [`ReportDocumentsController.list`](../../server/src/assurance/report-documents.controller.ts#L115)
- **Who:** any signed-in user · **Scope:** returns only the user's customers
- **Query:** `customerId`
- **Returns:** 200 [{ id, ref, at, by, audience, title, customer, customerId }]
- **Errors:** 400 “Invalid id.”
- **Used by:** [Reports.tsx](../../web/src/app/pages/Reports.tsx), [generate.tsx](../../web/src/app/report/generate.tsx) · covered by the smoke test

### POST /reports/documents

Store a report made from a page: cleaned, numbered, fingerprinted and signed.

- **Handler:** [`ReportDocumentsController.create`](../../server/src/assurance/report-documents.controller.ts#L89)
- **Who:** any signed-in user · **Scope:** returns only the user's customers
- **Body:** `audience`, `customerId`, `doc`, `page`
- **Returns:** 201 { id, ref, fingerprint, keyId, doc: { customer, generatedAt, generatedBy }, removed, masked }
- **Errors:** 400 “A customer copy needs one customer.”, “Invalid id.”, “This report is too large. Filter the page, or export the table as CSV.” · 403 “Your account doesn't include this customer.” · 404
- **Used by:** [Reports.tsx](../../web/src/app/pages/Reports.tsx), [generate.tsx](../../web/src/app/report/generate.tsx) · covered by the smoke test

### GET /reports/documents/:id

One stored report with its verification (fingerprint and signature).

- **Handler:** [`ReportDocumentsController.read`](../../server/src/assurance/report-documents.controller.ts#L130)
- **Who:** any signed-in user · **Scope:** returns only the user's customers
- **Path:** `id`
- **Returns:** 200 { id, ref, customerId, fingerprint, keyId, intact, signatureValid, doc, signed: { payload, signature, publicKey } }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [generate.tsx](../../web/src/app/report/generate.tsx) · covered by the smoke test

### POST /reports/documents/preview

The cleaned report without storing it, so a customer copy can be read first.

- **Handler:** [`ReportDocumentsController.preview`](../../server/src/assurance/report-documents.controller.ts#L81)
- **Who:** any signed-in user · **Scope:** returns only the user's customers
- **Body:** `audience`, `customerId`, `doc`, `page`
- **Returns:** 201 { doc, removed, masked }
- **Errors:** 400 “A customer copy needs one customer.”, “Invalid id.”, “This report is too large. Filter the page, or export the table as CSV.” · 403 “Your account doesn't include this customer.” · 404
- **Used by:** [generate.tsx](../../web/src/app/report/generate.tsx) · covered by the smoke test

### GET /reports/evidence/:changeId

Evidence pack for one change request: the request, OpsX's report, the decision trail and the proof.

- **Handler:** [`ReportsController.evidence`](../../server/src/assurance/reports.controller.ts#L455)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `changeId`
- **Returns:** 200 { kind, title, audience, request: { issue_id, number }, trail: [object], history: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Reports.tsx](../../web/src/pages/Reports.tsx)

### GET /reports/gaps

"Which sources stopped, when, for how long, and is recovery proven?" From recorded issues, never rebuilt by hand.

- **Handler:** [`ReportsController.gaps`](../../server/src/assurance/reports.controller.ts#L251)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`, `days`
- **Returns:** 200 { kind, title, audience, timeZone, days, sources, minutes, open, verified, unknown, rows: [{ kind, subject, condition, evidence, started_at, ended_at, minutes, verified, cause_side, cause_note }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [report-docs.tsx](../../web/src/app/report-docs.tsx) · covered by the smoke test

### GET /reports/hosts

Daily host report, all customers: which hosts report, which are Late (needs a check), which stopped, and which a customer asked us not to watch — each with its level, limit and last event.

- **Handler:** [`ReportsController.hosts`](../../server/src/assurance/reports.controller.ts#L190)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { kind, title, audience, at, customers: [{ name, total, reporting, late: [string], silent: [string], unknown, notWatched: [string] }], rows: [{ customer, subject, sensitivity, limit_minutes, late_minutes, condition, actual, evaluated_at, stale }] }
- **Used by:** [Reports.tsx](../../web/src/pages/Reports.tsx) · covered by the smoke test

### GET /reports/operations

Splunk and infrastructure problems, unknown periods and verified recoveries in a period, from recorded issues.

- **Handler:** [`ReportsController.operations`](../../server/src/assurance/reports.controller.ts#L311)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`, `days`
- **Returns:** 200 { kind, title, days, problems, unknown, verified, open, rows: [{ title, condition, evidence, opened_at, closed_at, minutes, verified }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [report-docs.tsx](../../web/src/app/report-docs.tsx)

### GET /reports/service

Service report for one customer over a period (default: this month in the customer's time zone).

- **Handler:** [`ReportsController.service`](../../server/src/assurance/reports.controller.ts#L27)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`, `month`
- **Returns:** 200 { kind, title, audience, period: { from, to, month, timeZone }, kpis: { delivered, notVerified, notDelivered, issues, verifiedRecovered }, delivered: [string], wrong: [{ at, text, state, cause, id }], planned: [string], rows: [{ expectation, subject, expected, healthy, problem, unknown }] }
- **Errors:** 400 “Invalid id.”, “month must be YYYY-MM.” · 404
- **Used by:** [report-docs.tsx](../../web/src/app/report-docs.tsx) · covered by the smoke test

### GET /search

Global search: customers, Splunk servers, hosts, open problems, changes. Each group is capped.

- **Handler:** [`SearchController.search`](../../server/src/assurance/search.controller.ts#L28)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `q`
- **Returns:** 200 { hits: [{ type, id, title, sub, to, condition }] }
- **Used by:** [Palette.tsx](../../web/src/Palette.tsx), [nav.ts](../../web/src/app/nav.ts), [Automation.tsx](../../web/src/app/pages/Automation.tsx), [Baselines.tsx](../../web/src/app/pages/Baselines.tsx) · covered by the smoke test

### GET /situations

Open and recently resolved situations with their cause, effects and owner.

- **Handler:** [`SituationsController.situations`](../../server/src/assurance/situations.controller.ts#L198)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { situations: [{ acknowledged_at, acknowledged_by_name, assigned_to, assigned_to_name, cause, cause_side, cause_note, cause_by_name, cause_at, members: [object], open, notes: [object], id, title, condition, customer_id, customer_name, connection_id, connection_name, opened_at, closed_at, root_issue_id, … }], resolved: [{ acknowledged_at, acknowledged_by_name, assigned_to, assigned_to_name, cause, cause_side, cause_note, cause_by_name, cause_at, members: [object], open, notes: [object], id, title, condition, customer_id, customer_name, connection_id, connection_name, opened_at, closed_at, root_issue_id, … }], windows: [object], waiting, causes: [{ cause, side }] }
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Home.tsx](../../web/src/app/pages/Home.tsx), [Investigations.tsx](../../web/src/app/pages/Investigations.tsx), [Reports.tsx](../../web/src/app/pages/Reports.tsx) · covered by the smoke test

### GET /situations/:id

One situation: the causal chain, affected sources, impact, ruled-out causes, changes, members and workflow.

- **Handler:** [`SituationsController.situation`](../../server/src/assurance/situations.controller.ts#L228)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { merged_into, others: [{ id, title }], causes: [{ cause, side }], actions: [object], searches: [object], evidence: [object], acknowledged_at, acknowledged_by_name, assigned_to, assigned_to_name, cause, cause_side, cause_note, cause_by_name, cause_at, members: [{ id, title, condition, opened_at, closed_at, pinned }], open, notes: [{ issue_id, text, created_at, author }], id, title, condition, customer_id, … }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [investigation-parts.tsx](../../web/src/app/investigation-parts.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx), [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx), [Investigations.tsx](../../web/src/app/pages/Investigations.tsx) · covered by the smoke test

### POST /situations/:id/acknowledge

Acknowledge a situation: someone has it. It isn't recovery.

- **Handler:** [`SituationsController.acknowledge`](../../server/src/assurance/situations.controller.ts#L515)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok, issues }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx) · covered by the smoke test

### POST /situations/:id/assign

Assign a situation to an engineer, or to nobody.

- **Handler:** [`SituationsController.assign`](../../server/src/assurance/situations.controller.ts#L534)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `userId` (text { optional: true, max: 36 })
- **Returns:** 201 { ok }
- **Errors:** 400 “Choose an active engineer, SOC lead or admin.”, “Invalid id.” · 404
- **Used by:** [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx) · covered by the smoke test

### POST /situations/:id/cause

After verified recovery: the confirmed cause, recorded on every issue of the situation.

- **Handler:** [`SituationsController.situationCause`](../../server/src/assurance/situations.controller.ts#L382)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `cause` (reqText 200), `side`, `note` (text { optional: true, max: 300 })
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.”, “cause must be one of: ….”, “side must be customer, ours or undetermined.” · 409 “A cause is recorded only after verified recovery (resolved situation).”
- **Used by:** [investigation-parts.tsx](../../web/src/app/investigation-parts.tsx), [Investigations.tsx](../../web/src/app/pages/Investigations.tsx) · covered by the smoke test

### POST /situations/:id/merge

A person's correction: this other situation is the same problem. Only within one customer.

- **Handler:** [`SituationsController.merge`](../../server/src/assurance/situations.controller.ts#L335)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `otherId` (reqText 36)
- **Returns:** 201 { ok }
- **Errors:** 400 “Choose another situation.”, “Invalid id.” · 409 “Both situations must exist and be open.”, “Situations of different customers are never merged.”
- **Used by:** [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx) · covered by the smoke test

### POST /situations/:id/notes

Add a note to a situation.

- **Handler:** [`SituationsController.note`](../../server/src/assurance/situations.controller.ts#L568)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `text` (reqText 2000)
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx) · covered by the smoke test

### GET /situations/:id/related

IA restructure S4 (docs/frontend/navigation.md): what is related to an investigation, for its Related panel. The server its Splunk runs on, the sending host's server for host and log-type problems, the Splunk service as Splunk Control last read it, and operations on that Splunk in the last 14 days. Leads to look at, never a cause. Read only.

- **Handler:** [`SituationsController.related`](../../server/src/assurance/situations.controller.ts#L431)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { kind, subject, splunk: { id, name } \\| null, splunkServer: { id, name, customer_id, customer_name } \\| null, hostServer: { id, name, customer_id, customer_name } \\| null, control: { state, pid, since, readAt, environment, enabled } \\| null, changes: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx)

### POST /situations/:id/split

A person's correction: these issues are a different problem. They move to a new situation and stay there.

- **Handler:** [`SituationsController.split`](../../server/src/assurance/situations.controller.ts#L269)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `issueIds`
- **Returns:** 201 { ok, id }
- **Errors:** 400 “Every issue must be open in this situation.”, “Invalid id.”, “Leave at least one issue in this situation.”, “issueIds must list 1 to 200 issues.” · 409 “Situation not found or already closed.”
- **Used by:** [InvestigationDetail.tsx](../../web/src/app/pages/InvestigationDetail.tsx) · covered by the smoke test

### GET /splunk/forwarders

Splunk Operations · Forwarders: what Splunk reports about its forwarders. A missing report is not a lost forwarder.

- **Handler:** [`WorkspacesController.forwarders`](../../server/src/assurance/workspaces.controller.ts#L599)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Splunk.tsx](../../web/src/app/pages/Splunk.tsx), [SplunkOps.tsx](../../web/src/app/pages/SplunkOps.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### GET /telemetry

Telemetry: "Is every customer's data arriving, and within its allowance?"

- **Handler:** [`ViewsController.telemetry`](../../server/src/assurance/views.controller.ts#L104)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Baselines.tsx](../../web/src/app/pages/Baselines.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx), [Ingestion.tsx](../../web/src/app/pages/Ingestion.tsx) · covered by the smoke test

### GET /telemetry/fleet

Telemetry · Fleet. One row per customer from recorded results only: approved hosts and log types by their latest result (reporting / missing or lost / can't evaluate, a stale or absent result counts as can't evaluate, never as fine), what waits for approval, the first few missing names, and when the last result arrived. Customers needing attention sort first.

- **Handler:** [`WorkspacesController.fleet`](../../server/src/assurance/workspaces.controller.ts#L148)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ hosts_blind, types_blind, missing_hosts: [string], missing_types: [string], id, name, status, hosts, hosts_ok, hosts_bad, types, types_ok, types_bad, proposed, last_at }]
- **Used by:** [Telemetry.tsx](../../web/src/app/pages/Telemetry.tsx) · covered by the smoke test

### GET /telemetry/history

Telemetry · History: when each source was fine, late, silent or unverifiable.

- **Handler:** [`WorkspacesController.history`](../../server/src/assurance/workspaces.controller.ts#L192)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`, `hours`
- **Returns:** 200 { hours, minutes, buckets: [string], total, rows: [{ id, kind, subject, pattern, cells, bad }], episodes: [{ id, subject, kind, state, from, to, minutes, worst }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Telemetry.tsx](../../web/src/app/pages/Telemetry.tsx), [TelemetrySources.tsx](../../web/src/app/pages/TelemetrySources.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### GET /telemetry/licence

Telemetry · Ingestion & licence: MiB per customer day for 30 days, from Splunk's licence usage log.

- **Handler:** [`ChartsController.licence`](../../server/src/assurance/charts.controller.ts#L980)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 { customer: { id, name, timezone }, allowances: [{ itemId, index, hours: [object], why: { … } \\| null, whyError, approvedMib, timeZone, connection, error, days: [object], latest: { … } \\| null }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Ingestion.tsx](../../web/src/app/pages/Ingestion.tsx) · covered by the smoke test

### GET /telemetry/log-types

Every host + log type pair discovery learned on customers' own Splunks, approved or not: the Sources page shows event-driven and still-learning log types next to the watched ones, so nothing is silently left out.

- **Handler:** [`ViewsController.logTypes`](../../server/src/assurance/views.controller.ts#L127)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [TelemetrySources.tsx](../../web/src/app/pages/TelemetrySources.tsx)

### GET /telemetry/matrix

Telemetry · Matrix: hosts by log type, for one customer.

- **Handler:** [`WorkspacesController.matrix`](../../server/src/assurance/workspaces.controller.ts#L33)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `customerId`
- **Returns:** 200 { totalHosts, totalTypes, hosts: [string], types: [string], cells: [{ index, host, type, state, pattern, provisional, role, actual, itemId }], profiles, hostStates: [{ host, state }], hostSummary: { known, reporting, missing, unknown, notWatched }, monitoring: { approved, proposed, learning, hostCheck, provisional } }
- **Errors:** 400 “Invalid id.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Telemetry.tsx](../../web/src/app/pages/Telemetry.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

### GET /telemetry/scheduled-searches

SIEM health · Scheduled searches: the scheduler of every Splunk, the approved searches with their latest result, what waits for approval, and every scheduled search OpsX can read (watched or not). Execution only.

- **Handler:** [`ViewsController.scheduledSearches`](../../server/src/assurance/views.controller.ts#L140)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { servers: [object], items: [object], known: [object] }
- **Used by:** [Splunk.tsx](../../web/src/app/pages/Splunk.tsx), [SplunkOps.tsx](../../web/src/app/pages/SplunkOps.tsx)

### GET /telemetry/source/:itemId

One monitored source: its recorded results, past gaps and measured events, for the source detail panel.

- **Handler:** [`ChartsController.source`](../../server/src/assurance/charts.controller.ts#L331)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `itemId`
- **Query:** `hours`
- **Returns:** 200 { points, item: { id, customer_id, kind, subject, expected_value, unit, late_minutes, log_role, log_pattern, sensitivity }, history: [{ at, condition, silent_minutes }], gaps: [object] } or { points, error, item: { id, customer_id, kind, subject, expected_value, unit, late_minutes, log_role, log_pattern, sensitivity }, history: [{ at, condition, silent_minutes }], gaps: [object] } or { hours, points: [{ start, count }], band: { low, high }, source, item: { id, customer_id, kind, subject, expected_value, unit, late_minutes, log_role, log_pattern, sensitivity }, history: [{ at, condition, silent_minutes }], gaps: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [TelemetrySources.tsx](../../web/src/app/pages/TelemetrySources.tsx), [SourceTable.tsx](../../web/src/console/SourceTable.tsx)

### GET /telemetry/sources/:customerId/:type/:name

One monitored source as an engineer thinks of it: a host, an index or a sourcetype of one customer, with every expectation OpsX has about it (a host has its host check plus one per expected log type), their latest results, hourly history, problems, delivery verifications and related sources. Stored results only, plus one bounded, cached, read-only volume search for the source itself.

- **Handler:** [`ChartsController.sourceDetail`](../../server/src/assurance/charts.controller.ts#L383)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `customerId`, `type`, `name`
- **Query:** `hours`
- **Returns:** 200 { customer: { id, name, timezone }, type, name, hours, connections: [{ id, name }], items: [{ id, kind, subject, status, sensitivity, log_role, log_pattern, value, unit, late_minutes, condition, evidence, actual, explanation, source_time, evaluated_at, stale, issue_id }], history: [{ id, at, condition }], issues: [object], proofs: [object], deliverable: [string], seen: [{ subject, pattern }], profile: { value, observed_at, connection } \\| null, logTypes: [{ subject, value, observed_at, connection }], related: [{ kind, subject, condition }], volume }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [SourceDetail.tsx](../../web/src/app/pages/SourceDetail.tsx)

### GET /topology/customers/:id

One customer's graph: sources, forwarders, indexes, Splunk and recorded resources.

- **Handler:** [`TopologyController.customer`](../../server/src/assurance/topology.controller.ts#L67)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { layout: [{ node_key, x, y }], nodes: [{ key, kind, name, evidence, state, sub, customerId, lastEvidence, checks: [object], issues: [object], facts: [[…]], to, recordId, site, address, note }], links: [{ key, from, to, relation, evidence, note, recordId }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ProblemPanel.tsx](../../web/src/app/pages/ProblemPanel.tsx), [Topology.tsx](../../web/src/app/pages/Topology.tsx) · covered by the smoke test

### GET /topology/customers/:id/impact

What a failure here could reach. With no failure on the resource this is a "what if", and the page says so.

- **Handler:** [`TopologyController.impact`](../../server/src/assurance/topology.controller.ts#L76)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `node`, `issue`
- **Returns:** 200 { start, entries: [object] } or { start, entries: [{ key, class, via: [string] }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ProblemPanel.tsx](../../web/src/app/pages/ProblemPanel.tsx), [Topology.tsx](../../web/src/app/pages/Topology.tsx) · covered by the smoke test

### GET /topology/fleet

All customers: OpsX, each Splunk environment, indexes and verified shared components.

- **Handler:** [`TopologyController.fleet`](../../server/src/assurance/topology.controller.ts#L60)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { layout: [{ node_key, x, y }], nodes: [{ key, kind, name, evidence, state, sub, customerId, lastEvidence, checks: [object], issues: [object], facts: [[…]], to, recordId, site, address, note }], links: [{ key, from, to, relation, evidence, note, recordId }] }
- **Used by:** [Topology.tsx](../../web/src/app/pages/Topology.tsx) · covered by the smoke test

### DELETE /topology/layout/:view

Forget the saved positions of a diagram.

- **Handler:** [`TopologyController.resetLayout`](../../server/src/assurance/topology.controller.ts#L307)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `view`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.”
- **Used by:** [Topology.tsx](../../web/src/pages/Topology.tsx) · covered by the smoke test

### PUT /topology/layout/:view

Saves where boxes sit in one diagram. Only positions, so it never touches evidence.

- **Handler:** [`TopologyController.saveLayout`](../../server/src/assurance/topology.controller.ts#L267)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `view`
- **Body:** `positions`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.”, “Invalid positions.”
- **Used by:** [Topology.tsx](../../web/src/pages/Topology.tsx) · covered by the smoke test

### POST /topology/links

Record a relationship OpsX can't discover.

- **Handler:** [`TopologyController.addLink`](../../server/src/assurance/topology.controller.ts#L201)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `customerId`, `from` (reqText 800), `to` (reqText 800), `relation` (oneOf RECORDED_RELATIONS), `note` (text { optional: true, max: 500 })
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “A resource can't link to itself.”, “Both ends must be known resources.”, “Invalid id.” · 409 “This link is already recorded.”
- **Used by:** [Topology.tsx](../../web/src/app/pages/Topology.tsx) · covered by the smoke test

### DELETE /topology/links/:id

Remove a recorded relationship. Discovered ones can't be removed.

- **Handler:** [`TopologyController.removeLink`](../../server/src/assurance/topology.controller.ts#L248)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [topology-panel.tsx](../../web/src/app/topology-panel.tsx)

### POST /topology/nodes

Record a resource OpsX can't discover.

- **Handler:** [`TopologyController.addNode`](../../server/src/assurance/topology.controller.ts#L102)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `customerId`, `kind` (oneOf RECORDED_KINDS), `name` (reqText 120), `site` (text { optional: true, max: 120 }), `address` (text { optional: true, max: 200 }), `note` (text { optional: true, max: 500 })
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [topology-panel.tsx](../../web/src/app/topology-panel.tsx) · covered by the smoke test

### DELETE /topology/nodes/:id

Remove a recorded resource and its recorded links.

- **Handler:** [`TopologyController.removeNode`](../../server/src/assurance/topology.controller.ts#L173)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [topology-panel.tsx](../../web/src/app/topology-panel.tsx) · covered by the smoke test

### PATCH /topology/nodes/:id

Edit a recorded resource.

- **Handler:** [`TopologyController.editNode`](../../server/src/assurance/topology.controller.ts#L138)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `kind` (oneOf RECORDED_KINDS), `name` (reqText 120), `site` (text { optional: true, max: 120 }), `address` (text { optional: true, max: 200 }), `note` (text { optional: true, max: 500 })
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [topology-panel.tsx](../../web/src/app/topology-panel.tsx) · covered by the smoke test

### GET /topology/vocabulary

The kinds and relations a person may record, with their meaning.

- **Handler:** [`TopologyController.vocabulary`](../../server/src/assurance/topology.controller.ts#L45)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { kinds: ["site"], relations: [{ key, label }], labels }
- **Used by:** [model.ts](../../web/src/topology/model.ts)

## Sign-in

| Route | Purpose | Who |
|---|---|---|
| [`POST /auth/login`](#post-authlogin) | Sign in with username and password. Five wrong passwords lock the account for 15 minutes. | nobody needs to sign in |
| [`POST /auth/logout`](#post-authlogout) | End this session. | nobody needs to sign in |
| [`GET /auth/me`](#get-authme) | Who is signed in, the role, the stage (a temporary password must be changed first) and whether the account is limited… | any signed-in user |
| [`POST /auth/password`](#post-authpassword) | Change your own password. Every other session of the account ends. | any signed-in user |
| [`GET /auth/setup`](#get-authsetup) | Whether the first admin still has to be created, and whether this address needs the one-time link. | nobody needs to sign in |
| [`POST /auth/setup`](#post-authsetup) | Creates the first admin: on this machine or through a tunnel, or with the installer's one-time link. | nobody needs to sign in |

### POST /auth/login

Sign in with username and password. Five wrong passwords lock the account for 15 minutes; an unknown username gets the same answer.

- **Handler:** [`AuthController.login`](../../server/src/auth/auth.controller.ts#L116)
- **Who:** nobody needs to sign in
- **Body:** `username`, `password`
- **Returns:** 200 { stage }
- **Errors:** 401 “Username or password is wrong.”
- **Used by:** [Auth.tsx](../../web/src/app/pages/Auth.tsx) · covered by the smoke test

### POST /auth/logout

End this session.

- **Handler:** [`AuthController.logout`](../../server/src/auth/auth.controller.ts#L245)
- **Who:** nobody needs to sign in
- **Returns:** 200 { ok }
- **Used by:** [auth.tsx](../../web/src/auth.tsx)

### GET /auth/me

Who is signed in, the role, the stage (a temporary password must be changed first) and whether the account is limited to some customers.

- **Handler:** [`AuthController.me`](../../server/src/auth/auth.controller.ts#L192)
- **Who:** any signed-in user (also while a temporary password is still set) · **Scope:** holds no customer data
- **Returns:** 200 { user: { id, username, email, name, role }, stage, limited }
- **Used by:** [auth.tsx](../../web/src/auth.tsx) · covered by the smoke test

### POST /auth/password

Change your own password. Every other session of the account ends.

- **Handler:** [`AuthController.changePassword`](../../server/src/auth/auth.controller.ts#L200)
- **Who:** any signed-in user (also while a temporary password is still set) · **Scope:** holds no customer data
- **Body:** `current`, `next`
- **Returns:** 200 { stage }
- **Errors:** 400 “Choose a new password.”
- **Used by:** [Auth.tsx](../../web/src/app/pages/Auth.tsx) · covered by the smoke test

### GET /auth/setup

Whether the first admin still has to be created, and whether this address needs the one-time link.

- **Handler:** [`AuthController.setupStatus`](../../server/src/auth/auth.controller.ts#L66)
- **Who:** nobody needs to sign in
- **Returns:** 200 { needsSetup, linkNeeded }
- **Used by:** [Auth.tsx](../../web/src/app/pages/Auth.tsx), [auth.tsx](../../web/src/auth.tsx), [opsxctl](../../cli/opsxctl) · covered by the smoke test

### POST /auth/setup

Creates the first admin: on this machine or through a tunnel, or with the installer's one-time link. Refused for good once any user exists (checked under a table lock, so two requests can't both win).

- **Handler:** [`AuthController.setup`](../../server/src/auth/auth.controller.ts#L77)
- **Who:** nobody needs to sign in
- **Body:** `setupToken`, `password`, `name` (reqText 120)
- **Returns:** 201 { ok }
- **Errors:** 400 · 403 “Open the setup link that `opsxctl setup-link` prints on the OpsX server, or open OpsX through localhost.”, “Setup is already complete.”
- **Used by:** [Auth.tsx](../../web/src/app/pages/Auth.tsx), [auth.tsx](../../web/src/auth.tsx), [opsxctl](../../cli/opsxctl) · covered by the smoke test

## AWS

| Route | Purpose | Who |
|---|---|---|
| [`GET /aws/accounts`](#get-awsaccounts) | The AWS accounts with identity, Regions, collector state, ownership and what couldn't be read. | any signed-in user |
| [`POST /aws/accounts`](#post-awsaccounts) | Register an AWS account read-only. Nothing is read until its doctor has passed. | admin |
| [`DELETE /aws/accounts/:id`](#delete-awsaccountsid) | Remove an AWS account from OpsX with what OpsX stored about it. Nothing changes in AWS. | admin |
| [`GET /aws/accounts/:id/coverage`](#get-awsaccountsidcoverage) | What OpsX can see in one account: every Region in scope × collector, including ones never tried. | any signed-in user |
| [`POST /aws/accounts/:id/doctor`](#post-awsaccountsiddoctor) | Test the account: credentials, identity, the expected account id and every collector's permission. | admin, soc_lead, engineer |
| [`PATCH /aws/accounts/:id/ownership`](#patch-awsaccountsidownership) | Region scope and collectors switched off. Admin only; never enables anything in AWS. | admin |
| [`GET /aws/accounts/:id/policy`](#get-awsaccountsidpolicy) | The read-only IAM policy for exactly the collectors switched on and the Regions in scope. | any signed-in user |
| [`POST /aws/accounts/:id/refresh`](#post-awsaccountsidrefresh) | Read now: asks the aws-collector to run every collector (or one) on its next cycle. Same read-only calls. | admin, soc_lead, engineer |
| [`PATCH /aws/accounts/:id/scope`](#patch-awsaccountsidscope) | Choose the Regions and collectors OpsX reads for an account. | admin |
| [`GET /aws/billing`](#get-awsbilling) | The billing connections with their request budget and last refresh. | any signed-in user |
| [`POST /aws/billing`](#post-awsbilling) | Add a billing connection with its daily Cost Explorer request limit (default 20, at most 500). | admin |
| [`DELETE /aws/billing/:id`](#delete-awsbillingid) | Remove a billing connection and the cost data OpsX stored for it. | admin |
| [`PATCH /aws/billing/:id`](#patch-awsbillingid) | Change a billing connection's request limit or refresh interval. | admin |
| [`GET /aws/billing/:id/cost`](#get-awsbillingidcost) | Everything the Cost & Budgets page shows for one billing connection: AWS's numbers and OpsX's labelled comparisons. | any signed-in user |
| [`POST /aws/billing/:id/doctor`](#post-awsbillingiddoctor) | Test each billing API the connection needs. | admin, soc_lead, engineer |
| [`GET /aws/billing/:id/finance`](#get-awsbillingidfinance) | The financial view of one billing connection, from what the collector stored (no AWS call is made here). | any signed-in user |
| [`POST /aws/billing/:id/refresh`](#post-awsbillingidrefresh) | Read now: the aws-collector refreshes on its next cycle, within today's request budget. | admin, soc_lead, engineer |
| [`GET /aws/billing/policy`](#get-awsbillingpolicy) | The read-only IAM policy for the billing role, with the reason for each action. | any signed-in user |
| [`GET /aws/changes`](#get-awschanges) | Changes & History: configuration changes OpsX observed between reads, and CloudTrail write events, side by side. | any signed-in user |
| [`GET /aws/collectors`](#get-awscollectors) | The collector catalog: what OpsX can read, per category, and the IAM actions each needs. | any signed-in user |
| [`GET /aws/command-center`](#get-awscommand-center) | Command Center: the overview's facts, regrouped by root cause, with a computed summary, clickable figures, the daily… | any signed-in user |
| [`GET /aws/compare`](#get-awscompare) | What's different since a time: resources added, removed and modified, from the changes OpsX observed. | any signed-in user |
| [`GET /aws/correlations`](#get-awscorrelations) | OpsX issues (open, or opened in the last 7 days) on connections that point at an EC2 instance, with the AWS evidence… | any signed-in user |
| [`GET /aws/customers/:customerId/resources`](#get-awscustomerscustomeridresources) | A customer's AWS resources: by tag rule, plus the accounts assigned to the customer as a whole. | any signed-in user |
| [`GET /aws/customers/:id/owned-resources`](#get-awscustomersidowned-resources) | Global Accounts & Regions: per Region, three separate facts — enabled for the account (ec2:DescribeRegions), monitored… | any signed-in user |
| [`GET /aws/inventory`](#get-awsinventory) | Resource Explorer: every discovered resource, filtered. Records Resource Explorer saw for a type OpsX models are hidden… | any signed-in user |
| [`GET /aws/inventory/:rowId`](#get-awsinventoryrowid) | One resource with its configuration, links (both directions, with the evidence of each) and recent changes. | any signed-in user |
| [`GET /aws/metrics/:accountId/:region/:resourceId`](#get-awsmetricsaccountidregionresourceid) | Stored CloudWatch points of one instance. | any signed-in user |
| [`GET /aws/overview`](#get-awsoverview) | Overview: is this account OK, what does it cost, what needs attention? Built from the last reads. | any signed-in user |
| [`GET /aws/regions`](#get-awsregions) | Resources, problems and read state per AWS Region. | any signed-in user |
| [`GET /aws/resource360/:rowId`](#get-awsresource360rowid) | Resource 360°: one resource with everything OpsX knows about it, each part labelled by its source. | any signed-in user |
| [`GET /aws/resource360/:rowId/config-history`](#get-awsresource360rowidconfig-history) | AWS Config history of one resource, on demand (one read-only call, cached 10 minutes). | any signed-in user |
| [`GET /aws/resources`](#get-awsresources) | Every discovered resource with what was last read about it. `fresh` = read in the last 20 min. | any signed-in user |
| [`GET /aws/security`](#get-awssecurity) | Security & IAM: exposure and hygiene indicators (each with its AWS evidence and its limits), findings from AWS security… | any signed-in user |
| [`GET /aws/tag-rules`](#get-awstag-rules) | Every rule with how many discovered resources it matches, and resources two rules give to different customers. | any signed-in user |
| [`POST /aws/tag-rules`](#post-awstag-rules) | Add a rule: resources with this tag belong to this customer. An admin decides it, so it counts at once. | admin |
| [`DELETE /aws/tag-rules/:id`](#delete-awstag-rulesid) | Remove a tag rule. | admin |
| [`POST /aws/tag-rules/preview`](#post-awstag-rulespreview) | What a rule would match, before an admin saves it. | any signed-in user |
| [`GET /aws/tags`](#get-awstags) | Tag keys and values seen on discovered resources, to choose a rule from what AWS actually has. | any signed-in user |
| [`GET /aws/topology`](#get-awstopology) | The architecture diagram: drawn only from discovered resources and the links read from AWS, with how fresh each part is… | any signed-in user |
| [`POST /aws/topology/layout`](#post-awstopologylayout) | A person's own arrangement of a diagram view. Positions only: discovery still decides what is drawn. | admin, soc_lead, engineer |

### GET /aws/accounts

The AWS accounts with identity, Regions, collector state, ownership and what couldn't be read.

- **Handler:** [`AwsController.list`](../../server/src/aws/aws.controller.ts#L76)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [instance-power.tsx](../../web/src/app/aws/instance-power.tsx), [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [Aws.tsx](../../web/src/app/pages/Aws.tsx)

### POST /aws/accounts

Register an AWS account read-only. Nothing is read until its doctor has passed.

- **Handler:** [`AwsController.create`](../../server/src/aws/aws.controller.ts#L95)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `name` (reqText 120), `authMode` (oneOf [ "default_chain", "assume_role", ] as const), `regions`, `regionMode`, `expectedAccountId` (text { optional: true, max: 12, }), `roleArn` (reqText 2048), `externalId` (text { optional: true, max: 1224, }), `customerIds`
- **Returns:** 201 { id }
- **Errors:** 400 “A connection with this name already exists.”, “Give 1 to 10 Regions, such as eu-north-1. The first one is the home Region.”, “Invalid id.”, “Role ARN looks like arn:aws:iam::123456789012:role/OpsXReadOnly.”, “The account ID has 12 digits.”
- **Used by:** [instance-power.tsx](../../web/src/app/aws/instance-power.tsx), [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [Aws.tsx](../../web/src/app/pages/Aws.tsx)

### DELETE /aws/accounts/:id

Remove an AWS account from OpsX with what OpsX stored about it. Nothing changes in AWS.

- **Handler:** [`AwsController.remove`](../../server/src/aws/aws.controller.ts#L187)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsOperations.tsx](../../web/src/pages/AwsOperations.tsx)

### GET /aws/accounts/:id/coverage

What OpsX can see in one account: every Region in scope × collector, including ones never tried.

- **Handler:** [`AwsController.coverage`](../../server/src/aws/aws.controller.ts#L380)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { regions: [string], regionMode, enabledRegions: [string] \\| null, excludedRegions: [string], collectorsOff: [string], identity, rows: [{ denial: { … } \\| null, state, error }], collector: { heartbeat_at, last_cycle } \\| null, global }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsDiscovery.tsx](../../web/src/pages/AwsDiscovery.tsx)

### POST /aws/accounts/:id/doctor

Test the account: credentials, identity, the expected account id and every collector's permission.

- **Handler:** [`AwsController.doctor`](../../server/src/aws/aws.controller.ts#L208)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { status, accountId, identity, steps: [{ name, state, detail, fix }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsOperations.tsx](../../web/src/pages/AwsOperations.tsx)

### PATCH /aws/accounts/:id/ownership

Region scope and collectors switched off. Admin only; never enables anything in AWS. what this account is to OpsX's customers. `customers` are the customers it serves; `ownership` says whether the account itself is one customer's (dedicated: exactly one customer), shared, or the provider's own (internal). Only a dedicated account attributes its resources by account (view aws_account_owners); the others use evidence.

- **Handler:** [`AwsController.ownership`](../../server/src/aws/aws.controller.ts#L281)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `ownership` (oneOf ["dedicated", "shared", "internal"]), `customers`
- **Returns:** 200 { ownership, customers: [string] }
- **Errors:** 400 “A dedicated account belongs to exactly one customer. Choose one, or call it shared.”, “An internal account is the provider's own: it serves no customer directly.”, “At most 500 customers.”, “Invalid id.”, “One of the customers doesn't exist.”, … · 404
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx) · covered by the smoke test

### GET /aws/accounts/:id/policy

The read-only IAM policy for exactly the collectors switched on and the Regions in scope.

- **Handler:** [`AwsController.policy`](../../server/src/aws/aws.controller.ts#L419)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { document: { Version, Statement: [{ … }] }, lines: [{ action, scope, usedBy: [string] }], regions: [string] \\| null }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsDiscovery.tsx](../../web/src/pages/AwsDiscovery.tsx)

### POST /aws/accounts/:id/refresh

Read now: asks the aws-collector to run every collector (or one) on its next cycle. Same read-only calls; refused until the doctor has passed once.

- **Handler:** [`AwsController.refresh`](../../server/src/aws/aws.controller.ts#L251)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `collector`
- **Returns:** 201 { queued }
- **Errors:** 400 “Invalid id.”, “Run the Connection Doctor first.” · 404
- **Used by:** [AwsOperations.tsx](../../web/src/pages/AwsOperations.tsx)

### PATCH /aws/accounts/:id/scope

Choose the Regions and collectors OpsX reads for an account.

- **Handler:** [`AwsController.scope`](../../server/src/aws/aws.controller.ts#L318)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `regionMode`, `regions`, `excludedRegions`, `collectorsOff`
- **Returns:** 200 { ok }
- **Errors:** 400 “Excluded Regions look like eu-north-1.”, “Give 1 to 40 Regions; the first is the home Region.”, “Invalid id.”, “Unknown collector.” · 404
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsDiscovery.tsx](../../web/src/pages/AwsDiscovery.tsx) · covered by the smoke test

### GET /aws/billing

The billing connections with their request budget and last refresh.

- **Handler:** [`AwsBillingController.list`](../../server/src/aws/billing.controller.ts#L56)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ id, name, auth_mode, expected_account_id, account_id, daily_request_cap, refresh_hours, last_refresh, refresh_requested_at, status, parts, used_today, doctor: { doctor, doctor_at } \\| null }]
- **Used by:** [AwsCost.tsx](../../web/src/app/pages/AwsCost.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx), [AwsCost.tsx](../../web/src/pages/AwsCost.tsx) · covered by the smoke test

### POST /aws/billing

Add a billing connection with its daily Cost Explorer request limit (default 20, at most 500).

- **Handler:** [`AwsBillingController.create`](../../server/src/aws/billing.controller.ts#L95)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `name` (reqText 120), `authMode` (oneOf [ "default_chain", "assume_role", ] as const), `expectedAccountId` (text { optional: true, max: 12, }), `dailyRequestCap`, `refreshHours`, `roleArn` (reqText 2048), `externalId` (text { optional: true, max: 1224, })
- **Returns:** 201 { id }
- **Errors:** 400 “A connection with this name already exists.”, “Daily request limit is 0 to 500.”, “Refresh every 6 to 168 hours.”, “Role ARN looks like arn:aws:iam::123456789012:role/OpsXBilling.”, “The account ID has 12 digits.”
- **Used by:** [AwsCost.tsx](../../web/src/app/pages/AwsCost.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx), [AwsCost.tsx](../../web/src/pages/AwsCost.tsx) · covered by the smoke test

### DELETE /aws/billing/:id

Remove a billing connection and the cost data OpsX stored for it.

- **Handler:** [`AwsBillingController.remove`](../../server/src/aws/billing.controller.ts#L210)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [cost-parts.tsx](../../web/src/app/aws/cost-parts.tsx), [AwsCost.tsx](../../web/src/pages/AwsCost.tsx) · covered by the smoke test

### PATCH /aws/billing/:id

Change a billing connection's request limit or refresh interval.

- **Handler:** [`AwsBillingController.update`](../../server/src/aws/billing.controller.ts#L174)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `dailyRequestCap`, `refreshHours`
- **Returns:** 200 { ok }
- **Errors:** 400 “Daily request limit is 0 to 500.”, “Invalid id.”, “Refresh every 6 to 168 hours.” · 404
- **Used by:** [cost-parts.tsx](../../web/src/app/aws/cost-parts.tsx), [AwsCost.tsx](../../web/src/pages/AwsCost.tsx) · covered by the smoke test

### GET /aws/billing/:id/cost

Everything the Cost & Budgets page shows for one billing connection: AWS's numbers and OpsX's labelled comparisons.

- **Handler:** [`AwsBillingController.cost`](../../server/src/aws/billing.controller.ts#L387)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { reconcile: { figures: [{ … }], differences: [{ … }], components: { … } }, usage: [{ period, amount, quantity, quantityUnit, key, unit, estimated, costs, quantity_unit }], explanations: [{ awsAnomalies: [object], topUsage: [object], changesNear: [object], verdict, service, last7, prev7 }], billing: { id, name, account_id, last_refresh, parts, cap, used_today, refresh_hours }, summary: { unit, mtd, prevSame, prevMonth, daily: [{ … }], services: [{ … }], increases: [{ … }], window: { … } }, months: [{ period, amount, dimension, key, unit, estimated }], data, idle: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsCost.tsx](../../web/src/app/pages/AwsCost.tsx)

### POST /aws/billing/:id/doctor

Test each billing API the connection needs.

- **Handler:** [`AwsBillingController.doctor`](../../server/src/aws/billing.controller.ts#L227)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { status, accountId, identity, steps: [{ name, state, detail, fix }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** API only

### GET /aws/billing/:id/finance

The financial view of one billing connection, from what the collector stored (no AWS call is made here). ?month=YYYY-MM picks the month for customer allocation (default: this month).

- **Handler:** [`AwsBillingController.finance`](../../server/src/aws/billing.controller.ts#L273)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `month`
- **Returns:** 200 { billing: { id, name, account_id, last_refresh, cap, used_today, refresh_hours, status }, unit, thisMonth: { month, unit, notRead: { … } \\| null, gross, credits, refunds, afterCredits, estimatedDays: [string], forecast: { … } \\| null, expected: { … } \\| null, payable: { … } \\| null }, history: { unit, months: [{ … }], services: [{ … }] }, change: { from, to, total: { … }, services: [{ … }], usageTypes: [{ … }], usageTypesRead, definition }, budgets: [{ name, period, timeUnit, unit, limit, actual, forecast, remaining, used, overNow, overByForecast, counts, updated, definition }], credits: { state, reason, readAt, credits: [{ … }], remainingByCurrency, appliedLastClosedMonth: { … } \\| null, definition }, allocation: { periods: [string], rules, period, unit, total, estimated, key, unusedKeys: [string], customers: [{ … }], shared: { … }, unattributed: { … }, tagCoverage, checks, defini
- **Errors:** 400 “Invalid id.”, “Month looks like 2026-11.” · 404
- **Used by:** [AwsCost.tsx](../../web/src/app/pages/AwsCost.tsx)

### POST /aws/billing/:id/refresh

Read now: the aws-collector refreshes on its next cycle, within today's request budget.

- **Handler:** [`AwsBillingController.refresh`](../../server/src/aws/billing.controller.ts#L252)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { queued, usedToday, cap }
- **Errors:** 400 “Invalid id.”, “Run the billing doctor first.” · 404
- **Used by:** API only

### GET /aws/billing/policy

The read-only IAM policy for the billing role, with the reason for each action.

- **Handler:** [`AwsBillingController.policy`](../../server/src/aws/billing.controller.ts#L83)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { document: { Version, Statement: [{ … }] }, lines: [{ action, why }], optional: [{ action, why }] }
- **Used by:** [cost-parts.tsx](../../web/src/app/aws/cost-parts.tsx) · covered by the smoke test

### GET /aws/changes

Changes & History: configuration changes OpsX observed between reads, and CloudTrail write events, side by side. A change is linked to the CloudTrail events on the same resource shortly before OpsX saw it: "who called what", never "this caused an outage". Source IPs are shown to admins and SOC leads only.

- **Handler:** [`AwsController.changes`](../../server/src/aws/aws.controller.ts#L595)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`, `hours`, `source`, `q`
- **Returns:** 200 { hours, changes: [object], events: [{ source_ip, ipHidden }], trail: [{ region, state, last_success, missing_action }], limit }
- **Errors:** 400 “Invalid id.”
- **Used by:** API only · covered by the smoke test

### GET /aws/collectors

The collector catalog: what OpsX can read, per category, and the IAM actions each needs.

- **Handler:** [`AwsController.collectors`](../../server/src/aws/aws.controller.ts#L364)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ id, title, service, category, categoryLabel, types: [string], scope, actions: [string], intervalMin }]
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsDiscovery.tsx](../../web/src/pages/AwsDiscovery.tsx) · covered by the smoke test

### GET /aws/command-center

Command Center: the overview's facts, regrouped by root cause, with a computed summary, clickable figures, the daily cost series and a merged change timeline. Read-only; nothing invented.

- **Handler:** [`AwsIntelController.commandCenter`](../../server/src/aws/intel.controller.ts#L1024)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`, `hours`, `customerId`
- **Returns:** 200 { account: { id, name, awsAccount, identity, regions: [string], regionMode }, notAttributed, scope: { customerId, owners: [{ … }], shared }, freshness: { lastSuccess, collectorAlive } } or { account: { id, name, awsAccount, identity, regions: [string], regionMode }, freshness: { lastSuccess, collectorAlive }, summary: [{ text, link, tone }], figures: [{ key, label, value, of, sub, tone, link }], queue: [{ id, tone, kind, title, why, certainty, source, affected: [object], causes: [object], evidence: [object], limits, action: { … }, verify, path: { … }, next: [object] }], instances: [{ row, name, state, checks, type, zone }], backup: { readable, volumes, none, untested, verified }, alarms: { readable, total, inAlarm: [{ … }], insufficient }, cost: { days: [{ … }], budget: { … } \\| null, unit, mtd, prevSame, forecast, budgets: [{ … }], top: [{ … }], increases: [{ … }], lastRefresh, window:
- **Errors:** 400 “Invalid id.”, “accountId is required.” · 404
- **Used by:** [Aws.tsx](../../web/src/app/pages/Aws.tsx), [AwsResource.tsx](../../web/src/app/pages/AwsResource.tsx), [Home.tsx](../../web/src/app/pages/Home.tsx) · covered by the smoke test

### GET /aws/compare

What's different since a time: resources added, removed and modified, from the changes OpsX observed.

- **Handler:** [`AwsIntelController.compare`](../../server/src/aws/intel.controller.ts#L590)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`, `hours`
- **Returns:** 200 { added: [{ type, resource_id, name, kind, at, region, fields: [string] \\| null, before, after, row_id, changes }], removed: [{ type, resource_id, name, kind, at, region, fields: [string] \\| null, before, after, row_id, changes }], modified: [{ type, resource_id, name, kind, at, region, fields: [string] \\| null, before, after, row_id, changes, allFields: [string], first, last }], hours, since, historyFrom }
- **Errors:** 400 “Invalid id.”, “accountId is required.” · 404
- **Used by:** API only

### GET /aws/correlations

OpsX issues (open, or opened in the last 7 days) on connections that point at an EC2 instance, with the AWS evidence near the time each opened. Correlation by relationship and time only.

- **Handler:** [`AwsIntelController.correlations`](../../server/src/aws/intel.controller.ts#L623)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`
- **Returns:** 200 { items: [{ issue: { … }, connection: { … }, instance: { … }, matched, scope, evidence: [object], verdict }], window: { beforeMinutes, afterMinutes } }
- **Errors:** 400 “Invalid id.”, “accountId is required.” · 404
- **Used by:** API only

### GET /aws/customers/:customerId/resources

A customer's AWS resources: by tag rule, plus the accounts assigned to the customer as a whole.

- **Handler:** [`AwsTagRulesController.forCustomer`](../../server/src/aws/tag-rules.controller.ts#L190)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `customerId`
- **Returns:** 200 { accounts: [{ id, name, shared }], byTag: [{ row, type, id, name, region, rule }], rules: [{ id, tag, account }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** API only · covered by the smoke test

### GET /aws/customers/:id/owned-resources

Global Accounts & Regions: per Region, three separate facts — enabled for the account (ec2:DescribeRegions), monitored by OpsX (scope), and affected by an AWS Health event — plus what OpsX read there. A customer's AWS resources: the same attribution as Resource 360° (tag rule, then the account's one customer unless an OpsX connection on the instance belongs to someone else), plus the resources of shared accounts this customer uses, marked shared. Each opens the one Resource 360° page. Read-only; no AWS call.

- **Handler:** [`AwsIntelController.customerResources`](../../server/src/aws/intel.controller.ts#L383)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { resources: [{ id, type, resourceId, name, state, region, account, how, shared, observedAt }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [Customers.tsx](../../web/src/app/pages/Customers.tsx) · covered by the smoke test

### GET /aws/inventory

Resource Explorer: every discovered resource, filtered. Records Resource Explorer saw for a type OpsX models are hidden when the modelled record exists, so nothing is counted twice.

- **Handler:** [`AwsController.inventory`](../../server/src/aws/aws.controller.ts#L882)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`, `category`, `type`, `region`, `q`, `gone`
- **Returns:** 200 { rows: [object], facets: [{ category, type, region, n }], limit, gaps: [{ title, category, account, region, collector, state, missing_action }] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx), [Aws.tsx](../../web/src/app/pages/Aws.tsx), [AwsInventory.tsx](../../web/src/app/pages/AwsInventory.tsx) · covered by the smoke test

### GET /aws/inventory/:rowId

One resource with its configuration, links (both directions, with the evidence of each) and recent changes.

- **Handler:** [`AwsController.item`](../../server/src/aws/aws.controller.ts#L952)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `rowId`
- **Returns:** 200 { resource: { account_id, type, resource_id, region }, links: [object], changes: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsDiscovery.tsx](../../web/src/pages/AwsDiscovery.tsx)

### GET /aws/metrics/:accountId/:region/:resourceId

Stored CloudWatch points of one instance.

- **Handler:** [`AwsController.metrics`](../../server/src/aws/aws.controller.ts#L1014)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `accountId`, `region`, `resourceId`
- **Query:** `hours`
- **Returns:** 200 { hours, period, source, rows: [{ metric, at, value }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsOperations.tsx](../../web/src/pages/AwsOperations.tsx), [AwsResourceWorkspace.tsx](../../web/src/pages/AwsResourceWorkspace.tsx)

### GET /aws/overview

Overview: is this account OK, what does it cost, what needs attention? Built from the last reads; every count states whether the reads behind it are complete.

- **Handler:** [`AwsIntelController.overview`](../../server/src/aws/intel.controller.ts#L715)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`
- **Returns:** 200 { account: { id, name, awsAccount, identity, regions: [string], regionMode }, coverage: { counts, total, lastSuccess, collectorAlive }, inventory: [{ category, label, count, complete, readable, reads, missing: [string] }], health: { instances: { … }, alarms: { … }, volumesLoose }, security: { indicators: { … }, findings: { … } }, changes: { trailReadable, changes, events, failed, recent: [object] }, cost: { unit, mtd, prevSame, forecast, budgets: [{ … }], top: [{ … }], increases: [{ … }], lastRefresh, window: { … } } \\| null, attention: [{ tone, title, detail, source, link, linkLabel }], byRegion: [{ region, inScope, resources, instances }] }
- **Errors:** 400 “Invalid id.”, “accountId is required.” · 404
- **Used by:** API only · covered by the smoke test

### GET /aws/regions

Resources, problems and read state per AWS Region.

- **Handler:** [`AwsIntelController.regions`](../../server/src/aws/intel.controller.ts#L429)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { accounts: [{ id, name, awsAccount, regionMode, enabledKnown, enabledAt, regions: [object] }], cost: { unit, byRegion: [{ … }], source, lastRefresh } \\| null, health: { readable, state, note, events: [{ … }] } }
- **Used by:** [AwsRegions.tsx](../../web/src/app/pages/AwsRegions.tsx) · covered by the smoke test

### GET /aws/resource360/:rowId

Resource 360°: one resource with everything OpsX knows about it, each part labelled by its source.

- **Handler:** [`AwsIntelController.resource360`](../../server/src/aws/intel.controller.ts#L155)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `rowId`
- **Returns:** 200 { backup: { readable, volumes: [{ … }] } \\| null, filesystems: { server, at, mounts: [{ … }], source: { … } } \\| null, account: { id, name, awsAccount, identity }, arn, category, categoryLabel, firstSeen, goneAt, collector: { id, title, source }, activity: { changes: [object], events: [{ … }], trailGap }, cost: { unit, services: [{ … }], window: { … }, lastRefresh, recommendations: [{ … }], resourceLevel: { … }, serviceSource: { … } } \\| null, costConnected, customer: { id, name, how, rules: [string], note, kind }, resource: { region, tags, config, status, observedAt, row, type, id, name, state, tone, health }, health: { source, tone, word }, network, storage, iam, monitoring: { alarms: [{ … }], alarmsSource, metrics: { … } \\| null }, security: { indicators: [{ … }], findings: [{ … }], encryption: { … } \\| null }, relations: { direct: [{ … }], dependsOn: [{ … }], impacted: [{ … }],
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsResource.tsx](../../web/src/app/pages/AwsResource.tsx) · covered by the smoke test

### GET /aws/resource360/:rowId/config-history

AWS Config history of one resource, on demand (one read-only call, cached 10 minutes).

- **Handler:** [`AwsIntelController.resourceConfigHistory`](../../server/src/aws/intel.controller.ts#L687)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `rowId`
- **Returns:** 200 { state, why, items: [{ at, status, config, events: [string], changed: [string] }] } or { state, why, items: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [resource-parts.tsx](../../web/src/app/aws/resource-parts.tsx) · covered by the smoke test

### GET /aws/resources

Every discovered resource with what was last read about it. `fresh` = read in the last 20 min.

- **Handler:** [`AwsController.resources`](../../server/src/aws/aws.controller.ts#L986)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `type`, `customerId`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [Aws.tsx](../../web/src/app/pages/Aws.tsx), [ServerWorkspace.tsx](../../web/src/app/pages/ServerWorkspace.tsx), [AwsTopology.tsx](../../web/src/pages/AwsTopology.tsx)

### GET /aws/security

Security & IAM: exposure and hygiene indicators (each with its AWS evidence and its limits), findings from AWS security services, identities and their policies, logging and encryption posture, and which sources were readable.

- **Handler:** [`AwsController.security`](../../server/src/aws/aws.controller.ts#L670)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`
- **Returns:** 200 { indicators: [{ id, severity, title, resource: { … } \\| null, evidence: [object], limits, guide: { … } }], findings: [{ row, type, region, title, source, severity, resources, firstSeen, lastSeen }], changes: [{ key, at, source, sourceLabel, title, type, resource: { … }, region, what: [string], risk, actor, outcome, affected: [object], reaches: [object] } or { key, at, source, sourceLabel, title, type, resource: { … } \\| null, region, what: [string], risk, actor, outcome, affected: [object], reaches: [object] }], networkAccess: [{ row, id, name, region, vpcId, ingress: [object], egress, open: [string], members: [object], unused }], identity: { account, users: [{ … }], roles: [{ … }], groups: [{ … }], policies: [{ … }] }, logging: { trails: [{ … }], recorders: [{ … }], keys: [{ … }], waf: [{ … }], buckets: [{ … }], encryption: { … } }, coverage: [{ title, region, collector, state, missi
- **Errors:** 400 “Invalid id.”, “accountId is required.” · 404
- **Used by:** [resource-boxes.tsx](../../web/src/app/aws/resource-boxes.tsx), [nav.ts](../../web/src/app/nav.ts), [Aws.tsx](../../web/src/app/pages/Aws.tsx), [AwsRegions.tsx](../../web/src/app/pages/AwsRegions.tsx) · covered by the smoke test

### GET /aws/tag-rules

Every rule with how many discovered resources it matches, and resources two rules give to different customers.

- **Handler:** [`AwsTagRulesController.list`](../../server/src/aws/tag-rules.controller.ts#L69)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { rules: [{ matches, id, account_id, tag_key, tag_value, customer_id, customer, account, approved_at, approved_by }], conflicts: [{ row, name, type, customers: [string] }] }
- **Used by:** [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx) · covered by the smoke test

### POST /aws/tag-rules

Add a rule: resources with this tag belong to this customer. An admin decides it, so it counts at once.

- **Handler:** [`AwsTagRulesController.create`](../../server/src/aws/tag-rules.controller.ts#L139)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `tagKey` (text { max: 128 }), `tagValue`, `accountId`, `customerId` (text { max: 64 })
- **Returns:** 201 { id }
- **Errors:** 400 “A rule for this tag already exists.”, “Invalid id.”, “Unknown AWS account.”, “Unknown customer.”, “tagValue must be text (up to 256 characters).”
- **Used by:** [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx) · covered by the smoke test

### DELETE /aws/tag-rules/:id

Remove a tag rule.

- **Handler:** [`AwsTagRulesController.remove`](../../server/src/aws/tag-rules.controller.ts#L172)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx) · covered by the smoke test

### POST /aws/tag-rules/preview

What a rule would match, before an admin saves it.

- **Handler:** [`AwsTagRulesController.preview`](../../server/src/aws/tag-rules.controller.ts#L110)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Body:** `tagKey` (text { max: 128 }), `tagValue`, `accountId`
- **Returns:** 201 { matches, sample: [{ row, type, id, name, region }] }
- **Errors:** 400 “Invalid id.”, “tagValue must be text (up to 256 characters).”
- **Used by:** [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx) · covered by the smoke test

### GET /aws/tags

Tag keys and values seen on discovered resources, to choose a rule from what AWS actually has.

- **Handler:** [`AwsTagRulesController.tags`](../../server/src/aws/tag-rules.controller.ts#L99)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`
- **Returns:** 200 [{ key, value, n }]
- **Errors:** 400 “Invalid id.”
- **Used by:** [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx)

### GET /aws/topology

The architecture diagram: drawn only from discovered resources and the links read from AWS, with how fresh each part is and which reads are missing (a missing read means the diagram may be incomplete, never that nothing exists).

- **Handler:** [`AwsController.topology`](../../server/src/aws/aws.controller.ts#L436)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `accountId`, `region`, `changed`
- **Returns:** 200 { regionsInScope: [string], freshness: [{ region, oldest, newest, gaps: [object] }], collectorAlive, measured: { available, why }, layouts, regions: [{ region, vpcs: [object], connectivity: [object], services: [object], internet, other: { … } }], edges: [{ id, from, to, relation, kind, layer, label, evidence: [object] }], counts }
- **Errors:** 400 “Invalid id.”, “accountId is required.” · 404
- **Used by:** [AwsTopology.tsx](../../web/src/pages/AwsTopology.tsx) · covered by the smoke test

### POST /aws/topology/layout

A person's own arrangement of a diagram view. Positions only: discovery still decides what is drawn.

- **Handler:** [`AwsController.saveLayout`](../../server/src/aws/aws.controller.ts#L553)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `accountId`, `view`, `positions`
- **Returns:** 201 { ok, saved }
- **Errors:** 400 “Bad view name.”, “Invalid id.” · 404
- **Used by:** [AwsTopology.tsx](../../web/src/pages/AwsTopology.tsx) · covered by the smoke test

## Cloud selector

| Route | Purpose | Who |
|---|---|---|
| [`GET /cloud/accounts`](#get-cloudaccounts) | The cloud accounts to choose from, with their provider. | viewer, engineer, soc_lead, admin |
| [`GET /cloud/providers`](#get-cloudproviders) | The cloud providers OpsX knows, and which ones are supported. | viewer, engineer, soc_lead, admin |

### GET /cloud/accounts

The cloud accounts to choose from, with their provider.

- **Handler:** [`CloudController.list`](../../server/src/cloud/cloud.controller.ts#L38)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { accounts: [{ id, provider, name, externalId, customerIds: [string], state }] }
- **Used by:** [cloud.tsx](../../web/src/app/cloud.tsx) · covered by the smoke test

### GET /cloud/providers

The cloud providers OpsX knows, and which ones are supported.

- **Handler:** [`CloudController.providers`](../../server/src/cloud/cloud.controller.ts#L31)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { providers: [{ id, label, available, home, capabilities: { … } }] }
- **Used by:** [cloud.tsx](../../web/src/app/cloud.tsx) · covered by the smoke test

## Servers, commands, integrations

| Route | Purpose | Who |
|---|---|---|
| [`GET /command-rules`](#get-command-rules) | The allow-list of diagnostic commands with their state. | any signed-in user |
| [`POST /command-rules`](#post-command-rules) | Propose a command pattern for the allow-list; another person approves it. | admin, soc_lead, engineer |
| [`DELETE /command-rules/:id`](#delete-command-rulesid) | Only a draft can be deleted; an approved rule is disabled instead, so the record of what was allowed stays. | admin, soc_lead, engineer |
| [`POST /command-rules/:id/approve`](#post-command-rulesidapprove) | Approve a proposed command pattern. Nobody approves their own. | admin, soc_lead |
| [`POST /command-rules/:id/disable`](#post-command-rulesiddisable) | Switch off a command pattern. | admin, soc_lead |
| [`POST /command-rules/:id/policy`](#post-command-rulesidpolicy) | Set who may run a command pattern and whether each run needs an approval. | admin, soc_lead |
| [`POST /command-rules/try`](#post-command-rulestry) | Which approved rule a command matches, or why none does (the editor's "Try a command"). | any signed-in user |
| [`GET /execution-bindings`](#get-execution-bindings) | Which connection reaches which server, with the result of its last access check. | any signed-in user |
| [`POST /execution-bindings`](#post-execution-bindings) | Bind an SSH or SSM connection to a server or to servers matching a selector. | admin |
| [`DELETE /execution-bindings/:id`](#delete-execution-bindingsid) | Remove a binding. | admin |
| [`POST /execution-bindings/:id/enabled`](#post-execution-bindingsidenabled) | Switch a binding on or off. | admin |
| [`GET /integration-packages`](#get-integration-packages) | The API integration packages (allowed HTTP operations) with their state. | any signed-in user |
| [`POST /integration-packages`](#post-integration-packages) | Import an integration package from its manifest; it waits for approval. | admin |
| [`DELETE /integration-packages/:id`](#delete-integration-packagesid) | Remove a package that isn't approved. | admin |
| [`POST /integration-packages/:id/approve`](#post-integration-packagesidapprove) | Approve a package. Nobody approves their own. | admin, soc_lead |
| [`POST /integration-packages/:id/disable`](#post-integration-packagesiddisable) | Switch off a package. | admin, soc_lead |
| [`POST /integration-packages/:id/policy`](#post-integration-packagesidpolicy) | Set who may use a package and whether each run needs an approval. | admin, soc_lead |
| [`POST /integration-packages/check`](#post-integration-packagescheck) | Checks a package without saving it (the import screen's "Check"). | admin |
| [`GET /servers`](#get-servers) | Every registered server with its customer, channels and capabilities. | any signed-in user |
| [`POST /servers`](#post-servers) | Register a server by address, or by EC2 instance id. | admin, soc_lead |
| [`DELETE /servers/:id`](#delete-serversid) | Remove a server registered by hand, with its bindings and agent set-ups. | admin, soc_lead |
| [`GET /servers/:id`](#get-serversid) | One server with its bindings, capabilities and recent runs. | any signed-in user |
| [`PUT /servers/:id`](#put-serversid) | Change a server's details, customer, environment or linked Splunk. | admin, soc_lead |
| [`POST /servers/:id/check`](#post-serversidcheck) | Checks one server through one of its routes: SSH host key + sign-in, or SSM agent online; then `uname -s`. | admin, soc_lead |
| [`POST /servers/:id/trust-host-key`](#post-serversidtrust-host-key) | An admin trusts the SSH host key the server presented at its last check, then OpsX checks again with it pinned. | admin |
| [`GET /servers/candidates`](#get-serverscandidates) | AWS instances and Splunk hosts OpsX already knows that aren't registered yet, to add them in one step. | any signed-in user |

### GET /command-rules

The allow-list of diagnostic commands with their state.

- **Handler:** [`CommandRulesController.list`](../../server/src/execution/rules.controller.ts#L32)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /command-rules

Propose a command pattern for the allow-list; another person approves it.

- **Handler:** [`CommandRulesController.create`](../../server/src/execution/rules.controller.ts#L55)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `pattern` (reqText 1000), `os` (oneOf ["linux", "windows"] as const, "linux"), `name` (reqText 120), `description` (text { optional: true, max: 1000 })
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “This pattern already exists.”
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### DELETE /command-rules/:id

Only a draft can be deleted; an approved rule is disabled instead, so the record of what was allowed stays.

- **Handler:** [`CommandRulesController.remove`](../../server/src/execution/rules.controller.ts#L146)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.”, “Only a draft can be deleted; disable an approved rule instead.”
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /command-rules/:id/approve

Approve a proposed command pattern. Nobody approves their own.

- **Handler:** [`CommandRulesController.approve`](../../server/src/execution/rules.controller.ts#L89)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 403 “The author of a rule can't approve it; another SOC lead or admin does.” · 404
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /command-rules/:id/disable

Switch off a command pattern.

- **Handler:** [`CommandRulesController.disable`](../../server/src/execution/rules.controller.ts#L127)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /command-rules/:id/policy

Set who may run a command pattern and whether each run needs an approval.

- **Handler:** [`CommandRulesController.policy`](../../server/src/execution/rules.controller.ts#L120)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /command-rules/try

Which approved rule a command matches, or why none does (the editor's "Try a command").

- **Handler:** [`CommandRulesController.try`](../../server/src/execution/rules.controller.ts#L43)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Body:** `command` (reqText 1000), `os` (oneOf ["linux", "windows"] as const, "linux")
- **Returns:** 201 { ok, rule: { id, name, pattern, os, min_role, needs_approval }, argv: [string], params } or { ok, why }
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### GET /execution-bindings

Which connection reaches which server, with the result of its last access check.

- **Handler:** [`ExecutionBindingsController.list`](../../server/src/execution/servers.controller.ts#L365)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { bindings: [object], connections: [{ id, name, kind, status, customer_id }] }
- **Used by:** [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx)

### POST /execution-bindings

Bind an SSH or SSM connection to a server or to servers matching a selector.

- **Handler:** [`ExecutionBindingsController.create`](../../server/src/execution/servers.controller.ts#L379)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `connectionId` (reqText 36), `serverId` (text { optional: true, max: 36 }), `selector`, `priority` (int 1, 1000), `note` (text { optional: true, max: 300 })
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Invalid id.”, “Only an SSH or AWS SSM connection can reach servers.”, “Unknown server.”, “selector.os is linux or windows.”, “selector.tag needs a key and a value.”, …
- **Used by:** [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx)

### DELETE /execution-bindings/:id

Remove a binding.

- **Handler:** [`ExecutionBindingsController.remove`](../../server/src/execution/servers.controller.ts#L446)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx)

### POST /execution-bindings/:id/enabled

Switch a binding on or off.

- **Handler:** [`ExecutionBindingsController.setEnabled`](../../server/src/execution/servers.controller.ts#L422)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `enabled` (bool false)
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx)

### GET /integration-packages

The API integration packages (allowed HTTP operations) with their state.

- **Handler:** [`IntegrationPackagesController.list`](../../server/src/execution/packages.controller.ts#L29)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /integration-packages

Import an integration package from its manifest; it waits for approval.

- **Handler:** [`IntegrationPackagesController.create`](../../server/src/execution/packages.controller.ts#L60)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `manifest`
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “The package is larger than 512 KB.”, “The package isn't valid JSON: …”, “… … is already imported; raise the version.”
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### DELETE /integration-packages/:id

Remove a package that isn't approved.

- **Handler:** [`IntegrationPackagesController.remove`](../../server/src/execution/packages.controller.ts#L163)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.”, “Only a draft can be deleted; disable an approved package instead.”
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /integration-packages/:id/approve

Approve a package. Nobody approves their own.

- **Handler:** [`IntegrationPackagesController.approve`](../../server/src/execution/packages.controller.ts#L92)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 403 “The person who imported a package can't approve it; another SOC lead or admin does.” · 404
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /integration-packages/:id/disable

Switch off a package.

- **Handler:** [`IntegrationPackagesController.disable`](../../server/src/execution/packages.controller.ts#L144)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /integration-packages/:id/policy

Set who may use a package and whether each run needs an approval.

- **Handler:** [`IntegrationPackagesController.policy`](../../server/src/execution/packages.controller.ts#L133)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /integration-packages/check

Checks a package without saving it (the import screen's "Check").

- **Handler:** [`IntegrationPackagesController.check`](../../server/src/execution/packages.controller.ts#L41)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `manifest`
- **Returns:** 201 { ok, problems: [string] } or { ok, operations: [{ key, title, method, path, class }] }
- **Errors:** 400 “The package is larger than 512 KB.”, “The package isn't valid JSON: …”
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### GET /servers

Every registered server with its customer, channels and capabilities.

- **Handler:** [`ServersController.list`](../../server/src/execution/servers.controller.ts#L102)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ customer_name, splunk_host, source, created_at, updated_at, routes: [{ bindingId, connectionId, connectionName, kind, explicit, usable, why, checkable, check }], capability: { key, available, why }, status: { power, power_why, power_at, reach, reach_why, reach_at, last_ok_at }, id, name, address, os, customer_id, environment, tags, aws_instance_id }]
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx) · covered by the smoke test

### POST /servers

Register a server by address, or by EC2 instance id.

- **Handler:** [`ServersController.create`](../../server/src/execution/servers.controller.ts#L152)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Body:** `address` (text { optional: true, max: 253 }), `awsInstanceId` (text { optional: true, max: 30 }), `customerId` (text { optional: true, max: 36 }), `name` (reqText 120), `os` (oneOf ["linux", "windows"] as const, "linux"), `environment` (text { optional: true, max: 60 }), `tags`, `splunkHost` (text { optional: true, max: 253 }), `source` (oneOf ["manual", "aws", "splunk"] as const, "manual")
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Address must be a hostname or IP address (no URL, no port).”, “At most 20 tags.”, “EC2 instance ID looks like i-0123456789abcdef0.”, “Give an address (for SSH) or an EC2 instance ID (for SSM), or both.”, “Invalid id.”, …
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx) · covered by the smoke test

### DELETE /servers/:id

Remove a server registered by hand, with its bindings and agent set-ups. One made by Add connection is disconnected there.

- **Handler:** [`ServersController.remove`](../../server/src/execution/servers.controller.ts#L279)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This server was connected with Add connection. Use Disconnect there (Settings › Add connection): it also removes its connections and agent set-ups.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx) · covered by the smoke test

### GET /servers/:id

One server with its bindings, capabilities and recent runs.

- **Handler:** [`ServersController.get`](../../server/src/execution/servers.controller.ts#L143)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { customer_name, splunk_host, source, created_at, updated_at, routes: [{ bindingId, connectionId, connectionName, kind, explicit, usable, why, checkable, check: { … } \\| null }], capability: { key, available, why }, status: { power, power_why, power_at, reach, reach_why, reach_at, last_ok_at }, id, name, address, os, customer_id, environment, tags, aws_instance_id }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx) · covered by the smoke test

### PUT /servers/:id

Change a server's details, customer, environment or linked Splunk.

- **Handler:** [`ServersController.update`](../../server/src/execution/servers.controller.ts#L183)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `address` (text { optional: true, max: 253 }), `awsInstanceId` (text { optional: true, max: 30 }), `customerId` (text { optional: true, max: 36 }), `name` (reqText 120), `os` (oneOf ["linux", "windows"] as const, "linux"), `environment` (text { optional: true, max: 60 }), `tags`, `splunkHost` (text { optional: true, max: 253 }), `source` (oneOf ["manual", "aws", "splunk"] as const, "manual")
- **Returns:** 200 { ok }
- **Errors:** 400 “Address must be a hostname or IP address (no URL, no port).”, “At most 20 tags.”, “EC2 instance ID looks like i-0123456789abcdef0.”, “Give an address (for SSH) or an EC2 instance ID (for SSM), or both.”, “Invalid id.”, … · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx) · covered by the smoke test

### POST /servers/:id/check

Checks one server through one of its routes: SSH host key + sign-in, or SSM agent online; then `uname -s`.

- **Handler:** [`ServersController.check`](../../server/src/execution/servers.controller.ts#L219)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `connectionId` (reqText 36)
- **Returns:** 201 { status, detail, offeredHostKey }
- **Errors:** 400 “Invalid id.”, “No binding lets this connection reach this server.” · 404
- **Used by:** [Recovery.tsx](../../web/src/app/pages/Recovery.tsx), [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx)

### POST /servers/:id/trust-host-key

An admin trusts the SSH host key the server presented at its last check, then OpsX checks again with it pinned.

- **Handler:** [`ServersController.trust`](../../server/src/execution/servers.controller.ts#L247)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `connectionId` (reqText 36), `fingerprint` (reqText 80)
- **Returns:** 201 { status, detail, offeredHostKey }
- **Errors:** 400 “Invalid id.”, “That isn't the key the server presented at its last check. Check access again.”, “fingerprint looks like SHA256:… (43 characters).” · 404
- **Used by:** [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx)

### GET /servers/candidates

AWS instances and Splunk hosts OpsX already knows that aren't registered yet, to add them in one step.

- **Handler:** [`ServersController.candidates`](../../server/src/execution/servers.controller.ts#L108)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { aws: [{ instance_id, name, region, state, customer_id, customer }], splunk: [{ host, customer_id, customer }] }
- **Used by:** [ServersAccess.tsx](../../web/src/app/pages/ServersAccess.tsx)

## Add connection

| Route | Purpose | Who |
|---|---|---|
| [`GET /enrollments`](#get-enrollments) | Connections, newest first. Open sessions are listed until they end; what they connected is listed itself. | engineer, soc_lead, admin |
| [`GET /enrollments/:id`](#get-enrollmentsid) | One connection being made: its steps, what it found, and what it needs from a person. | engineer, soc_lead, admin |
| [`POST /enrollments/:id/allow-changes`](#post-enrollmentsidallow-changes) | Lets OpsX change this server's Splunk: the admin's password, and in production another person's. | admin |
| [`POST /enrollments/:id/answer`](#post-enrollmentsidanswer) | The line the script prints where OpsX can't look by itself. | admin |
| [`POST /enrollments/:id/approve`](#post-enrollmentsidapprove) | Production: someone else decides, with their password. What is connected keeps working meanwhile. | admin, soc_lead |
| [`POST /enrollments/:id/cancel`](#post-enrollmentsidcancel) | Stops it, and removes nothing: servers, connections, agents, Splunk's user and token stay. | admin |
| [`POST /enrollments/:id/check`](#post-enrollmentsidcheck) | Check every step of a finished connection again. | admin |
| [`POST /enrollments/:id/command`](#post-enrollmentsidcommand) | The command, made on request. It holds no secret: an external id that only works for OpsX's own role, and public keys. | admin |
| [`POST /enrollments/:id/decline`](#post-enrollmentsiddecline) | No to the Splunk changes, by anyone who may decide or by the person who asked. The connection goes on as it was. | admin, soc_lead |
| [`GET /enrollments/:id/disconnect`](#get-enrollmentsiddisconnect) | What Disconnect would remove, what stays and why. Changes nothing. | admin |
| [`POST /enrollments/:id/disconnect`](#post-enrollmentsiddisconnect) | Disconnect environment (ADR-0022): removes everything this connection made in OpsX, in one transaction, after the admin… | admin |
| [`POST /enrollments/:id/owner`](#post-enrollmentsidowner) | Who this server belongs to: an existing customer, a new one, or shared. | admin |
| [`POST /enrollments/:id/retry`](#post-enrollmentsidretry) | Runs again from the first step that isn't done. `all` re-checks every step (after changing something by hand). | admin |
| [`POST /enrollments/start`](#post-enrollmentsstart) | The one button. An unused command of yours is reused, so clicking twice makes no second connection. | admin |
| [`GET /environments`](#get-environments) | What is connected: one entry per server or AWS account with its capabilities. | viewer, engineer, soc_lead, admin |
| [`POST /environments/servers/:id/capabilities/:cap`](#post-environmentsserversidcapabilitiescap) | check: asks the agent now (engineers). on / off: whether OpsX may use it at all (admins). Nothing is uninstalled. | engineer, soc_lead, admin |
| [`GET /environments/servers/:id/disconnect`](#get-environmentsserversiddisconnect) | What disconnecting this server would remove from OpsX, what stays, and what must be settled first. | admin |
| [`POST /environments/servers/:id/disconnect`](#post-environmentsserversiddisconnect) | Disconnect a server from OpsX after the admin's password, if nothing changed since the plan. | admin |
| [`POST /environments/servers/:id/owner`](#post-environmentsserversidowner) | Moves a server, with its SIEM connections, to a customer, a new customer, or shared. | admin |

### GET /enrollments

Connections, newest first. Open sessions are listed until they end; what they connected is listed itself.

- **Handler:** [`OnboardingController.list`](../../server/src/onboarding/onboarding.controller.ts#L55)
- **Who:** engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Returns:** 200 { enrollments: [{ label, summary: { … }, id, provider, name, customer_id, environment, parent_id, server_id, target, capabilities: [string], input, facts, state, key_secret_id, created_by, steps: [object] }] }
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx)

### GET /enrollments/:id

One connection being made: its steps, what it found, and what it needs from a person.

- **Handler:** [`OnboardingController.get`](../../server/src/onboarding/onboarding.controller.ts#L72)
- **Who:** engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Path:** `id`
- **Returns:** 200 { open, children: [{ open, label, summary: { … }, splunk: { … } \\| null, canChange, steps: [object], id, provider, name, customer_id, environment, parent_id, server_id, target, capabilities: [string], state, key_secret_id, created_by, approver, customer, creator }], landing, label, summary: { verified, total }, splunk: { name, version } \\| null, canChange, steps: [{ key, state, attempts, enrollment_id, stage, title, detail, help }], id, provider, name, customer_id, environment, parent_id, server_id, target, capabilities: [string], state, key_secret_id, created_by, approver, customer, … }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [add-connection.tsx](../../web/src/app/add-connection.tsx), [Connect.tsx](../../web/src/app/pages/Connect.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### POST /enrollments/:id/allow-changes

Lets OpsX change this server's Splunk: the admin's password, and in production another person's.

- **Handler:** [`OnboardingController.allowChanges`](../../server/src/onboarding/onboarding.controller.ts#L186)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok, waits }
- **Errors:** 400 “Invalid id.”, “The AWS administrator hasn't allowed Splunk changes for this server. Run the connection command again and answer yes to that question.” · 404 · 409 “It's switched on already.”, “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx) · covered by the smoke test

### POST /enrollments/:id/answer

The line the script prints where OpsX can't look by itself.

- **Handler:** [`OnboardingController.answer`](../../server/src/onboarding/onboarding.controller.ts#L149)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `line`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This connection isn't waiting for a line. Click Add connection for a new one.”, “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx) · covered by the smoke test

### POST /enrollments/:id/approve

Production: someone else decides, with their password. What is connected keeps working meanwhile.

- **Handler:** [`OnboardingController.approve`](../../server/src/onboarding/onboarding.controller.ts#L211)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 403 “Nobody approves their own request.” · 404 · 409 “Someone else decided meanwhile.”, “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx) · covered by the smoke test

### POST /enrollments/:id/cancel

Stops it, and removes nothing: servers, connections, agents, Splunk's user and token stay. Running the command again finds and reuses them. Connections and agents are removed where they live, on purpose.

- **Handler:** [`OnboardingController.cancel`](../../server/src/onboarding/onboarding.controller.ts#L258)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx) · covered by the smoke test

### POST /enrollments/:id/check

Check every step of a finished connection again.

- **Handler:** [`OnboardingController.check`](../../server/src/onboarding/onboarding.controller.ts#L234)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx)

### POST /enrollments/:id/command

The command, made on request. It holds no secret: an external id that only works for OpsX's own role, and public keys.

- **Handler:** [`OnboardingController.command`](../../server/src/onboarding/onboarding.controller.ts#L122)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { command, offline, offlineParts: [string], fitsCloudShell }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This connection has no command. Click Add connection.”, “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx) · covered by the smoke test

### POST /enrollments/:id/decline

No to the Splunk changes, by anyone who may decide or by the person who asked. The connection goes on as it was.

- **Handler:** [`OnboardingController.decline`](../../server/src/onboarding/onboarding.controller.ts#L201)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx) · covered by the smoke test

### GET /enrollments/:id/disconnect

What Disconnect would remove, what stays and why. Changes nothing.

- **Handler:** [`OnboardingController.disconnectPlan`](../../server/src/onboarding/onboarding.controller.ts#L271)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { seen, name, enrollments: [{ id, name, provider }], servers: [{ id, name }], setUps: [{ kind, label, key, name }], connections: [{ id, name, kind }], kept: [{ name, why }], also: [{ what, count }], blockers: [string], outside: { servers: [string], splunk: [string], aws: [string] } }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This isn't possible while the connection is ….”
- **Used by:** [disconnect.tsx](../../web/src/app/disconnect.tsx) · covered by the smoke test

### POST /enrollments/:id/disconnect

Disconnect environment (ADR-0022): removes everything this connection made in OpsX, in one transaction, after the admin saw the list and gave their password. Works in every state, also after a failed or cancelled one, and again afterwards.

- **Handler:** [`OnboardingController.disconnect`](../../server/src/onboarding/onboarding.controller.ts#L283)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok, outside: { servers: [string], splunk: [string], aws: [string] }, removed: { servers, connections, setUps } }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This isn't possible while the connection is ….”
- **Used by:** [disconnect.tsx](../../web/src/app/disconnect.tsx) · covered by the smoke test

### POST /enrollments/:id/owner

Who this server belongs to: an existing customer, a new one, or shared. With `allowRequests`, a rule is made that lets start, stop and restart of this one Splunk be requested, each with another person's approval. The pipeline goes on.

- **Handler:** [`OnboardingController.owner`](../../server/src/onboarding/onboarding.controller.ts#L169)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `allowRequests`
- **Returns:** 201 { ok, customer }
- **Errors:** 400 “Invalid id.” · 404 · 409 “The server isn't registered yet. Wait a moment.”, “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx)

### POST /enrollments/:id/retry

Runs again from the first step that isn't done. `all` re-checks every step (after changing something by hand).

- **Handler:** [`OnboardingController.retry`](../../server/src/onboarding/onboarding.controller.ts#L243)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `all`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This isn't possible while the connection is ….”
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx)

### POST /enrollments/start

The one button. An unused command of yours is reused, so clicking twice makes no second connection.

- **Handler:** [`OnboardingController.start`](../../server/src/onboarding/onboarding.controller.ts#L99)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `customerId`
- **Returns:** 201 { id }
- **Errors:** 400 “Invalid id.”
- **Used by:** [add-connection.tsx](../../web/src/app/add-connection.tsx) · covered by the smoke test

### GET /environments

What is connected: one entry per server or AWS account with its capabilities.

- **Handler:** [`EnvironmentsController.list`](../../server/src/onboarding/environments.controller.ts#L31)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Returns:** 200 { environments: [{ key, type, id, name, customer: { … } \\| null, environment, identity: [string], via, integrations: [string], capabilities: [object], connections: [object], enrollment: { … } \\| null, status, why }], platform: [string], unused: [string] }
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### POST /environments/servers/:id/capabilities/:cap

check: asks the agent now (engineers). on / off: whether OpsX may use it at all (admins). Nothing is uninstalled.

- **Handler:** [`EnvironmentsController.capability`](../../server/src/onboarding/environments.controller.ts#L38)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `cap`
- **Body:** `action`
- **Returns:** 201 { ok, detail }
- **Errors:** 400 “Configuration changes are switched on from Add connection: your password, and a second person in production.”, “Invalid id.”, “Only service control has requests.”, “action is check, on, off or allow-requests.” · 403 “An admin switches capabilities on or off.” · 404 “That server isn't registered any more.”, “This capability isn't set up on that server.” · 409 “An operation on this Splunk is still open. Finish or cancel it first.”
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### GET /environments/servers/:id/disconnect

What disconnecting this server would remove from OpsX, what stays, and what must be settled first.

- **Handler:** [`EnvironmentsController.plan`](../../server/src/onboarding/environments.controller.ts#L126)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { seen, name, enrollments: [{ id, name, provider }], servers: [{ id, name }], setUps: [{ kind, label, key, name }], connections: [{ id, name, kind }], kept: [{ name, why }], also: [{ what, count }], blockers: [string], outside: { servers: [string], splunk: [string], aws: [string] } }
- **Errors:** 400 “Invalid id.” · 404 “That server isn't registered any more.”
- **Used by:** [disconnect.tsx](../../web/src/app/disconnect.tsx)

### POST /environments/servers/:id/disconnect

Disconnect a server from OpsX after the admin's password, if nothing changed since the plan. Nothing changes on the server.

- **Handler:** [`EnvironmentsController.disconnect`](../../server/src/onboarding/environments.controller.ts#L137)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok, outside: { servers: [string], splunk: [string], aws: [string] }, removed: { servers, connections, setUps } }
- **Errors:** 400 “Invalid id.” · 404 “That server isn't registered any more.”
- **Used by:** [disconnect.tsx](../../web/src/app/disconnect.tsx)

### POST /environments/servers/:id/owner

Moves a server, with its SIEM connections, to a customer, a new customer, or shared.

- **Handler:** [`EnvironmentsController.owner`](../../server/src/onboarding/environments.controller.ts#L112)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok, customer }
- **Errors:** 400 “Invalid id.” · 404 “That server isn't registered any more.”
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

## Operations

| Route | Purpose | Who |
|---|---|---|
| [`GET /aws/operations`](#get-awsoperations) | Operations (AWS and Splunk) with their state, newest first. | engineer, soc_lead, admin |
| [`POST /aws/operations`](#post-awsoperations) | Request an operation from its preview. It runs only after the policy's approvals, and only if the target hasn't changed… | engineer, soc_lead, admin |
| [`GET /aws/operations/:id`](#get-awsoperationsid) | One operation: request, risk, approvals, steps, result and what was read back. | engineer, soc_lead, admin |
| [`POST /aws/operations/:id/approve`](#post-awsoperationsidapprove) | Approve an operation. Nobody approves their own; a critical one needs two people, each with their password. | soc_lead, admin |
| [`POST /aws/operations/:id/cancel`](#post-awsoperationsidcancel) | Cancel an operation that hasn't started. | engineer, soc_lead, admin |
| [`POST /aws/operations/:id/override`](#post-awsoperationsidoverride) | An admin authorizes their own operation (permitted environments only). Recorded as an override, not an approval. | admin |
| [`POST /aws/operations/:id/reject`](#post-awsoperationsidreject) | Reject a waiting operation with a reason. | soc_lead, admin |
| [`GET /aws/operations/catalog`](#get-awsoperationscatalog) | Which actions this person may run on one resource now, and why not. | engineer, soc_lead, admin |
| [`GET /aws/operations/connections`](#get-awsoperationsconnections) | The AWS change roles per account and tier, without their ARNs. | engineer, soc_lead, admin |
| [`POST /aws/operations/connections`](#post-awsoperationsconnections) | Register a change role for an account and tier. | admin |
| [`DELETE /aws/operations/connections/:id`](#delete-awsoperationsconnectionsid) | Remove a change role from OpsX. | admin |
| [`POST /aws/operations/connections/:id/enabled`](#post-awsoperationsconnectionsidenabled) | Switch a change role on or off. | admin |
| [`POST /aws/operations/connections/:id/test`](#post-awsoperationsconnectionsidtest) | Test: assume the role, confirm the account, and ask AWS (DryRun: nothing happens) whether each action is allowed. | admin |
| [`GET /aws/operations/iam`](#get-awsoperationsiam) | The IAM policies to create a change role with: generated from the catalog, limited to the account's Regions. | admin |
| [`GET /aws/operations/manage/:accountRef`](#get-awsoperationsmanageaccountref) | Management of an account OpsX reads: the one command that creates its roles there, and what works already. | admin |
| [`POST /aws/operations/manage/:accountRef/check`](#post-awsoperationsmanageaccountrefcheck) | Look for the roles the command made and put them to use: checks with DryRun, registers, lets changes be requested. | admin |
| [`GET /aws/operations/policies`](#get-awsoperationspolicies) | Who may request which action, where. Without a policy everything is denied. | engineer, soc_lead, admin |
| [`POST /aws/operations/policies`](#post-awsoperationspolicies) | Add an operation policy (allow or deny). | admin |
| [`DELETE /aws/operations/policies/:id`](#delete-awsoperationspoliciesid) | Remove an operation policy. | admin |
| [`POST /aws/operations/preview`](#post-awsoperationspreview) | What an operation would do: current state, changes, impact, risk and approvals. Nothing is changed. | engineer, soc_lead, admin |
| [`GET /aws/operations/settings`](#get-awsoperationssettings) | Whether operations are paused, and by whom. | engineer, soc_lead, admin |
| [`POST /aws/operations/settings`](#post-awsoperationssettings) | Pause or resume all operations (the kill switch; connections being made pause too). | admin |
| [`POST /aws/operations/settings/override`](#post-awsoperationssettingsoverride) | Where an admin may authorize their own operations (ADR-0013). Production can't be listed. | admin |
| [`GET /aws/templates`](#get-awstemplates) | The infrastructure templates made from discovered VPCs. | engineer, soc_lead, admin |
| [`POST /aws/templates`](#post-awstemplates) | Generate a template (or its next version) from what OpsX discovered now. | engineer, soc_lead, admin |
| [`GET /aws/templates/:id`](#get-awstemplatesid) | A template's versions. | engineer, soc_lead, admin |
| [`GET /aws/templates/:id/:version`](#get-awstemplatesidversion) | One version of a template, with what it can't recreate. | engineer, soc_lead, admin |
| [`GET /aws/templates/:id/:version/download`](#get-awstemplatesidversiondownload) | A template version as a CloudFormation file. | engineer, soc_lead, admin |
| [`GET /aws/templates/clone-plans`](#get-awstemplatesclone-plans) | The plans to copy an environment to another Region or account. | engineer, soc_lead, admin |
| [`POST /aws/templates/clone-plans`](#post-awstemplatesclone-plans) | Make a clone plan: operations, checks and manual steps in order. | engineer, soc_lead, admin |
| [`GET /aws/templates/clone-plans/:id`](#get-awstemplatesclone-plansid) | One clone plan with the state of each step. | engineer, soc_lead, admin |
| [`POST /aws/templates/clone-plans/:id/steps/:n`](#post-awstemplatesclone-plansidstepsn) | Record which operation carried out a step (the plan never runs anything by itself). | engineer, soc_lead, admin |
| [`GET /aws/templates/portability`](#get-awstemplatesportability) | How each resource type could move to another Region or provider. An assessment, not a migration. | engineer, soc_lead, admin |
| [`GET /aws/templates/resolve`](#get-awstemplatesresolve) | The current values a template's parameters need in a Region. | engineer, soc_lead, admin |
| [`GET /aws/templates/vpcs`](#get-awstemplatesvpcs) | The discovered VPCs a template can be made from. | engineer, soc_lead, admin |
| [`GET /splunk/control/:id`](#get-splunkcontrolid) | Everything the Control view needs without touching the server. | viewer, engineer, soc_lead, admin |
| [`POST /splunk/control/:id/logs`](#post-splunkcontrolidlogs) | The last N lines of splunkd.log, read by the wrapper. Engineers only, audited (the lines are not stored). | engineer, soc_lead, admin |
| [`POST /splunk/control/:id/operations`](#post-splunkcontrolidoperations) | Request the action. It waits for approval or goes to the queue; only the operator process runs it. | engineer, soc_lead, admin |
| [`POST /splunk/control/:id/preview`](#post-splunkcontrolidpreview) | Preview: the live state, what will happen, risk, what the policy says, and whether it can be requested now. | engineer, soc_lead, admin |
| [`DELETE /splunk/control/:id/setup`](#delete-splunkcontrolidsetup) | Remove a Splunk's service-control set-up from OpsX. | admin |
| [`PUT /splunk/control/:id/setup`](#put-splunkcontrolidsetup) | Set up service control for a Splunk: its server, control connection and environment. | admin |
| [`POST /splunk/control/:id/status`](#post-splunkcontrolidstatus) | Live service state (through the wrapper) and Splunk's REST answer. Runs a fixed read on the server: engineers only. | engineer, soc_lead, admin |
| [`POST /splunk/control/install-command`](#post-splunkcontrolinstall-command) | The one command to paste on the Splunk server (wrapper + installer, readable). Nothing runs from OpsX. | admin |

### GET /aws/operations

Operations (AWS and Splunk) with their state, newest first.

- **Handler:** [`OperationsController.list`](../../server/src/operations/operations.controller.ts#L337)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `status`, `resourceRow`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Aws.tsx](../../web/src/app/pages/Aws.tsx), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx) · covered by the smoke test

### POST /aws/operations

Request an operation from its preview. It runs only after the policy's approvals, and only if the target hasn't changed since.

- **Handler:** [`OperationsController.create`](../../server/src/operations/operations.controller.ts#L233)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `idempotencyKey`, `stack`, `resourceRow`, `note` (text { optional: true, max: 1000 }), `changeRef`, `action`, `input`, `stateHash`
- **Returns:** 201 { decisions: [object], override: { allowed, reason, environment } \\| null, target_kind, action, resource_id, resource_row, requested_by, status, risk }
- **Errors:** 400 “AWS no longer has this resource.”, “Give a Region like eu-west-1.”, “Invalid id.”, “No enabled change connection for this account. An admin sets one up in Cloud › Accounts › Change role and policies.”, “Operations are paused by an admin. Nothing new can be requested.”, … · 403 · 404 · 409 “The resource changed since your preview. Preview it again.”, “This request key is already used.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Aws.tsx](../../web/src/app/pages/Aws.tsx), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx), [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx) · covered by the smoke test

### GET /aws/operations/:id

One operation: request, risk, approvals, steps, result and what was read back.

- **Handler:** [`OperationsController.detail`](../../server/src/operations/operations.controller.ts#L675)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { decisions: [object], override: { allowed, reason, environment } \\| null, target_kind, action, resource_id, resource_row, requested_by, status, risk }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [instance-power.tsx](../../web/src/app/aws/instance-power.tsx), [AwsControl.tsx](../../web/src/pages/AwsControl.tsx), [AwsResourceWorkspace.tsx](../../web/src/pages/AwsResourceWorkspace.tsx) · covered by the smoke test

### POST /aws/operations/:id/approve

Approve an operation. Nobody approves their own; a critical one needs two people, each with their password.

- **Handler:** [`OperationsController.approve`](../../server/src/operations/operations.controller.ts#L727)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `note` (text { optional: true, max: 1000 }), `password`
- **Returns:** 201 { decisions: [object], override: { allowed, reason, environment } \\| null, target_kind, action, resource_id, resource_row, requested_by, status, risk }
- **Errors:** 400 “Invalid id.”, “This operation isn't waiting for a decision.” · 403 “This is a critical operation: enter your current password to approve it.” · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### POST /aws/operations/:id/cancel

Cancel an operation that hasn't started.

- **Handler:** [`OperationsController.cancel`](../../server/src/operations/operations.controller.ts#L828)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { decisions: [object], override: { allowed, reason, environment } \\| null, target_kind, action, resource_id, resource_row, requested_by, status, risk }
- **Errors:** 400 “Invalid id.”, “It has already started or ended; a running operation can't be cancelled halfway.” · 403 “Only the requester or a SOC lead can cancel.” · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### POST /aws/operations/:id/override

An admin authorizes their own operation (permitted environments only). Recorded as an override, not an approval.

- **Handler:** [`OperationsController.adminOverride`](../../server/src/operations/operations.controller.ts#L698)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `confirm`, `reason` (text { max: 1000 })
- **Returns:** 201 { decisions: [object], override: { allowed, reason, environment } \\| null, target_kind, action, resource_id, resource_row, requested_by, status, risk }
- **Errors:** 400 “Confirm that you are authorizing your own operation with an Admin Override.”, “Give a reason (at least … characters).”, “Invalid id.”, “This operation isn't waiting for a decision any more.” · 403 · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx)

### POST /aws/operations/:id/reject

Reject a waiting operation with a reason.

- **Handler:** [`OperationsController.reject`](../../server/src/operations/operations.controller.ts#L734)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `note` (text { optional: true, max: 1000 }), `password`
- **Returns:** 201 { decisions: [object], override: { allowed, reason, environment } \\| null, target_kind, action, resource_id, resource_row, requested_by, status, risk }
- **Errors:** 400 “Invalid id.”, “This operation isn't waiting for a decision.” · 403 “This is a critical operation: enter your current password to approve it.” · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx)

### GET /aws/operations/catalog

Which actions this person may run on one resource now, and why not. With live=1 an instance's state is read from AWS first (read-only); if that fails, the stored state is used and the answer says so.

- **Handler:** [`OperationsController.catalog`](../../server/src/operations/operations.controller.ts#L167)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `resourceRow`, `live`
- **Returns:** 200 { paused, busy: { id, number, status, action } \\| null, self, state: { value, live, error }, actions: [{ id, label, tier, fields: [object], risk, connection, policy: { … }, unavailable }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [instance-power.tsx](../../web/src/app/aws/instance-power.tsx), [AwsControl.tsx](../../web/src/pages/AwsControl.tsx), [AwsResourceWorkspace.tsx](../../web/src/pages/AwsResourceWorkspace.tsx) · covered by the smoke test

### GET /aws/operations/connections

The AWS change roles per account and tier, without their ARNs.

- **Handler:** [`OperationsController.connections`](../../server/src/operations/operations.controller.ts#L483)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ id, connection_id, name, account_ref, tier, enabled, doctor, doctor_at }]
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### POST /aws/operations/connections

Register a change role for an account and tier.

- **Handler:** [`OperationsController.addConnection`](../../server/src/operations/operations.controller.ts#L550)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `accountRef`, `roleArn` (text { max: 2048 }), `tier`, `externalId` (text { max: 1224 })
- **Returns:** 201 { id }
- **Errors:** 400 “Invalid id.”, “Role ARN looks like arn:aws:iam::123456789012:role/OpsX-Operator-Routine.”, “The role must be in account ….”, “This account already has a change connection of this tier.”, “Tier is routine, modify or build.”, …
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### DELETE /aws/operations/connections/:id

Remove a change role from OpsX.

- **Handler:** [`OperationsController.removeConnection`](../../server/src/operations/operations.controller.ts#L637)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “An operation is running on this account; remove the connection after it ends.”, “Invalid id.” · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### POST /aws/operations/connections/:id/enabled

Switch a change role on or off.

- **Handler:** [`OperationsController.enableConnection`](../../server/src/operations/operations.controller.ts#L612)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `enabled`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.”, “enabled is true or false.” · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx)

### POST /aws/operations/connections/:id/test

Test: assume the role, confirm the account, and ask AWS (DryRun: nothing happens) whether each action is allowed.

- **Handler:** [`OperationsController.testConnection`](../../server/src/operations/operations.controller.ts#L595)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { status, checks: [{ name, state, detail }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx)

### GET /aws/operations/iam

The IAM policies to create a change role with: generated from the catalog, limited to the account's Regions. The principal is the role AWS itself says OpsX runs as; without one there is no policy to show (a guess would be refused).

- **Handler:** [`OperationsController.iam`](../../server/src/operations/operations.controller.ts#L491)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Query:** `accountRef`, `tier`
- **Returns:** 200 { tier, role_name, external_id, permissions: { Version, Statement: [{ … } or { … } or { … }] }, trust: { Version, Statement: [{ … }] }, deploy_role: { trust: { … }, permissions: { … }, name } \\| null, note }
- **Errors:** 400 “Invalid id.”, “Tier is routine, modify or build.” · 404 · 409 “OpsX doesn't know this account's number yet. Test its read connection first.”
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### GET /aws/operations/manage/:accountRef

Management of an account OpsX reads: the one command that creates its roles there, and what works already.

- **Handler:** [`OperationsController.manage`](../../server/src/operations/operations.controller.ts#L521)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `accountRef`
- **Query:** `modify`
- **Returns:** 200 { account, regions: [string], tiers: [{ tier, enabled, doctor, doctor_at }], blocked, command, other_account: { account, role, resource } \\| null, actions: [{ id, title, tier }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [enable-management.tsx](../../web/src/app/aws/enable-management.tsx)

### POST /aws/operations/manage/:accountRef/check

Look for the roles the command made and put them to use: checks with DryRun, registers, lets changes be requested.

- **Handler:** [`OperationsController.manageCheck`](../../server/src/operations/operations.controller.ts#L540)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `accountRef`
- **Returns:** 201 { ready: ["routine" \\| "modify"], detail }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [enable-management.tsx](../../web/src/app/aws/enable-management.tsx)

### GET /aws/operations/policies

Who may request which action, where. Without a policy everything is denied.

- **Handler:** [`OperationsController.policies`](../../server/src/operations/operations.controller.ts#L398)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### POST /aws/operations/policies

Add an operation policy (allow or deny).

- **Handler:** [`OperationsController.addPolicy`](../../server/src/operations/operations.controller.ts#L409)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `effect`, `roles`, `actions`, `accountRef`, `customerId`, `note` (text { max: 500 })
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Effect is allow, approve or deny.”, “Invalid id.”, “Pick at least one role: engineer, soc_lead, admin.”, “Unknown action.”
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### DELETE /aws/operations/policies/:id

Remove an operation policy.

- **Handler:** [`OperationsController.removePolicy`](../../server/src/operations/operations.controller.ts#L463)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### POST /aws/operations/preview

What an operation would do: current state, changes, impact, risk and approvals. Nothing is changed.

- **Handler:** [`OperationsController.preview`](../../server/src/operations/operations.controller.ts#L219)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `stack`, `resourceRow`, `action`, `input`
- **Returns:** 201 { policy: { decision, approvals, rule, reason }, changes: [{ field, from, to }], warnings: [string], cost, impact: { dependents: [{ … }], uses: [{ … }], monitored: [{ … }], customer, self, selfLinked, unknown: [string] } \\| null, action, label, risk, tier, input, live, state_hash, precondition }
- **Errors:** 400 “AWS no longer has this resource.”, “Give a Region like eu-west-1.”, “Invalid id.”, “OpsX couldn't read the resource from AWS: …”, “Stack names start with opsx- (letters, digits, -).”, … · 404
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### GET /aws/operations/settings

Whether operations are paused, and by whom.

- **Handler:** [`OperationsController.settings`](../../server/src/operations/operations.controller.ts#L356)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 object \\| null
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### POST /aws/operations/settings

Pause or resume all operations (the kill switch; connections being made pause too).

- **Handler:** [`OperationsController.setSettings`](../../server/src/operations/operations.controller.ts#L378)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `paused`, `note` (text { optional: true, max: 500 })
- **Returns:** 201 object \\| null
- **Errors:** 400 “paused is true or false.”
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### POST /aws/operations/settings/override

Where an admin may authorize their own operations (ADR-0013). Production can't be listed.

- **Handler:** [`OperationsController.setOverride`](../../server/src/operations/operations.controller.ts#L365)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `environments`
- **Returns:** 201 object \\| null
- **Errors:** 400 “Environments are any of …. Production can never allow Admin Override.”
- **Used by:** [AwsControl.tsx](../../web/src/pages/AwsControl.tsx)

### GET /aws/templates

The infrastructure templates made from discovered VPCs.

- **Handler:** [`TemplatesController.list`](../../server/src/operations/cloud.controller.ts#L41)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### POST /aws/templates

Generate a template (or its next version) from what OpsX discovered now.

- **Handler:** [`TemplatesController.create`](../../server/src/operations/cloud.controller.ts#L58)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `accountRef`, `vpcId` (text { max: 32 }), `name` (text { max: 120 }), `note` (text { optional: true, max: 1000 }), `templateId`
- **Returns:** 201 { id, version, manual: [{ resource, why }], resources, bytes }
- **Errors:** 400 “Give a VPC ID like vpc-0123456789abcdef0.”, “Invalid id.”, “OpsX hasn't discovered that VPC in this account.”, “The template is … bytes, over CloudFormation's …-byte inline limit. Split the VPC's resources.” · 404
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### GET /aws/templates/:id

A template's versions.

- **Handler:** [`TemplatesController.versions`](../../server/src/operations/cloud.controller.ts#L359)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### GET /aws/templates/:id/:version

One version of a template, with what it can't recreate.

- **Handler:** [`TemplatesController.version`](../../server/src/operations/cloud.controller.ts#L371)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `version`
- **Returns:** 200 { diff: [{ logical, change }] \\| null, body }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### GET /aws/templates/:id/:version/download

A template version as a CloudFormation file.

- **Handler:** [`TemplatesController.download`](../../server/src/operations/cloud.controller.ts#L338)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `version`
- **Returns:** 200 written by the handler (a file or a redirect)
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### GET /aws/templates/clone-plans

The plans to copy an environment to another Region or account.

- **Handler:** [`TemplatesController.clonePlans`](../../server/src/operations/cloud.controller.ts#L181)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### POST /aws/templates/clone-plans

Make a clone plan: operations, checks and manual steps in order.

- **Handler:** [`TemplatesController.createClonePlan`](../../server/src/operations/cloud.controller.ts#L192)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `templateId`, `version`, `targetAccountRef`, `targetRegion`, `stackName`, `name` (text { max: 120 })
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Both accounts need their account ID (run the Connection Doctor).”, “Give a Region like eu-west-1.”, “Invalid id.”, “Stack names start with opsx- (letters, digits, -).” · 404
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### GET /aws/templates/clone-plans/:id

One clone plan with the state of each step.

- **Handler:** [`TemplatesController.clonePlanDetail`](../../server/src/operations/cloud.controller.ts#L268)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { steps: [{ operation: { … } \\| null, n, kind, title, action, account, target: { … }, input, detail, operation_id }], template_id, template_version, target_account_ref, account_ref, region }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### POST /aws/templates/clone-plans/:id/steps/:n

Record which operation carried out a step (the plan never runs anything by itself).

- **Handler:** [`TemplatesController.linkStep`](../../server/src/operations/cloud.controller.ts#L303)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `n`
- **Body:** `operationId`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.”, “That operation isn't this step's action.” · 404
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx)

### GET /aws/templates/portability

How each resource type could move to another Region or provider. An assessment, not a migration.

- **Handler:** [`TemplatesController.portability`](../../server/src/operations/cloud.controller.ts#L149)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `accountRef`, `vpcId`, `to`
- **Returns:** 200 { to, items: [{ resource, type, method, automation, how, notes: [string] }], summary: { automated, partial, manual }, note }
- **Errors:** 400 “Destination is one of ….”, “Invalid id.” · 404
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx) · covered by the smoke test

### GET /aws/templates/resolve

The current values a template's parameters need in a Region.

- **Handler:** [`TemplatesController.resolve`](../../server/src/operations/cloud.controller.ts#L131)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `accountRef`, `type`, `resourceId`
- **Returns:** 200 { row }
- **Errors:** 400 “Invalid id.”
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx)

### GET /aws/templates/vpcs

The discovered VPCs a template can be made from.

- **Handler:** [`TemplatesController.vpcs`](../../server/src/operations/cloud.controller.ts#L47)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `accountRef`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [AwsRecovery.tsx](../../web/src/pages/AwsRecovery.tsx)

### GET /splunk/control/:id

Everything the Control view needs without touching the server: set-up, last known state, what each role may request, the open operation and the history of actions on this instance.

- **Handler:** [`SplunkControlController.summary`](../../server/src/operations/splunk-control.controller.ts#L80)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { configured, cloud, splunk: { id, name }, history: [object] } or { configured, cloud, paused, splunk: { id, name, customer, shared }, target: { server: { … }, connection: { … }, environment, enabled, self }, lastStatus: { state, mode, since, pid, version, detail, rest: { … } \\| null } \\| null, lastStatusAt, busy, actions: [{ id, label, verb, risk, from: ["unknown" \\| "running" \\| "stopped" \\| "starting"], policy: { … }, needsChange, confirm }], history: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ServerWorkspace.tsx](../../web/src/app/pages/ServerWorkspace.tsx), [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx), [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

### POST /splunk/control/:id/logs

The last N lines of splunkd.log, read by the wrapper. Engineers only, audited (the lines are not stored).

- **Handler:** [`SplunkControlController.logs`](../../server/src/operations/splunk-control.controller.ts#L146)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `lines` (int 1, 500)
- **Returns:** 201 { readAt, server, source, lines: [{ n, text, level }], error, truncated }
- **Errors:** 400 “Control of this Splunk instance is switched off.”, “Invalid id.” · 404 “Control isn't set up for this Splunk instance.”
- **Used by:** [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

### POST /splunk/control/:id/operations

Request the action. It waits for approval or goes to the queue; only the operator process runs it.

- **Handler:** [`SplunkControlController.request`](../../server/src/operations/splunk-control.controller.ts#L199)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `idempotencyKey`, `action`, `confirm`, `changeRef`, `situationRef`, `note` (text { optional: true, max: 1000 }), `stateHash`
- **Returns:** 201 { id } or { id, number, status }
- **Errors:** 400 “Control of this Splunk instance is switched off.”, “Invalid id.”, “Operations are paused by an admin. Nothing new can be requested.”, “The linked change request doesn't exist.”, “The linked situation doesn't exist.”, … · 403 · 404 “Control isn't set up for this Splunk instance.” · 409 “Operation … on this Splunk instance is still open; wait for it or cancel it.”, “The service state changed since your preview. Preview it again.”, “This request key is already used.”
- **Used by:** [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

### POST /splunk/control/:id/preview

Preview: the live state, what will happen, risk, what the policy says, and whether it can be requested now.

- **Handler:** [`SplunkControlController.preview`](../../server/src/operations/splunk-control.controller.ts#L168)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `action`
- **Returns:** 201 { policy: { decision, approvals, rule, reason }, needsChange, confirm, changes: [{ field, from, to }], warnings: [string], cost, action, label, verb, risk, target: { splunk, server, address, instanceId, environment, customer, via }, live: { service: { … } \\| null, serviceError, rest: { … }, readAt }, state_hash, precondition }
- **Errors:** 400 “Control of this Splunk instance is switched off.”, “Invalid id.”, “Unknown Splunk action.” · 404 “Control isn't set up for this Splunk instance.”
- **Used by:** [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

### DELETE /splunk/control/:id/setup

Remove a Splunk's service-control set-up from OpsX.

- **Handler:** [`SplunkControlController.remove`](../../server/src/operations/splunk-control.controller.ts#L315)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { removed }
- **Errors:** 400 “Invalid id.” · 404 “Control isn't set up for this Splunk instance.” · 409 “An operation on this instance is still open; wait for it or cancel it first.”
- **Used by:** [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

### PUT /splunk/control/:id/setup

Set up service control for a Splunk: its server, control connection and environment.

- **Handler:** [`SplunkControlController.setup`](../../server/src/operations/splunk-control.controller.ts#L279)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `serverId`, `connectionId`, `environment` (oneOf ENVIRONMENTS), `enabled`
- **Returns:** 200 { configured, cloud, splunk: { id, name }, history: [object] } or { configured, cloud, paused, splunk: { id, name, customer, shared }, target: { server: { … }, connection: { … }, environment, enabled, self }, lastStatus: { state, mode, since, pid, version, detail, rest: { … } \\| null } \\| null, lastStatusAt, busy, actions: [{ id, label, verb, risk, from: ["unknown" \\| "running" \\| "stopped" \\| "starting"], policy: { … }, needsChange, confirm }], history: [object] }
- **Errors:** 400 “Invalid id.”, “Pick a registered server (Settings › Automation access).”, “Pick an SSH or AWS SSM connection.”, “Splunk Cloud has no service control.”, “Splunk control works on Linux servers only.”, … · 404
- **Used by:** [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

### POST /splunk/control/:id/status

Live service state (through the wrapper) and Splunk's REST answer. Runs a fixed read on the server: engineers only.

- **Handler:** [`SplunkControlController.status`](../../server/src/operations/splunk-control.controller.ts#L134)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { service: { state, mode, since, pid, version, detail } \\| null, serviceError, rest: { ok, health, version, startedAt, detail }, readAt }
- **Errors:** 400 “Control of this Splunk instance is switched off.”, “Invalid id.” · 404 “Control isn't set up for this Splunk instance.”
- **Used by:** [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

### POST /splunk/control/install-command

The one command to paste on the Splunk server (wrapper + installer, readable). Nothing runs from OpsX.

- **Handler:** [`SplunkControlController.installCommand`](../../server/src/operations/splunk-control.controller.ts#L261)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `mode`, `name`, `sshKey`, `config`, `configSshKey`, `apply`, `applySshKey`
- **Returns:** 201 { command, wrapperSha256 }
- **Errors:** 400
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx), [SplunkControl.tsx](../../web/src/app/pages/SplunkControl.tsx)

## Platform

| Route | Purpose | Who |
|---|---|---|
| [`GET /health`](#get-health) | Minimal public health for load balancers and opsxctl doctor. No details leak here. | nobody needs to sign in |
| [`GET /overview`](#get-overview) | Counts and the overall condition across customers. Unknown without evidence. | any signed-in user |
| [`GET /platform`](#get-platform) | OpsX's own health: database, worker, check rounds, connections. | admin, soc_lead |

### GET /health

Minimal public health for load balancers and opsxctl doctor. No details leak here.

- **Handler:** [`PlatformController.health`](../../server/src/platform.controller.ts#L28)
- **Who:** nobody needs to sign in
- **Returns:** 200 { status, db, worker }
- **Errors:** 503
- **Used by:** [opsxctl](../../cli/opsxctl) · covered by the smoke test

### GET /overview

Counts and the overall condition across customers. Unknown without evidence.

- **Handler:** [`PlatformController.overview`](../../server/src/platform.controller.ts#L44)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { counts: { open_problems }, assurance: { evaluated, condition, tally, reason } }
- **Used by:** [AppShell.tsx](../../web/src/app/AppShell.tsx), [ds.tsx](../../web/src/app/ds.tsx), [Customers.tsx](../../web/src/app/pages/Customers.tsx), [Home.tsx](../../web/src/app/pages/Home.tsx) · covered by the smoke test

### GET /platform

OpsX's own health: database, worker, check rounds, connections.

- **Handler:** [`PlatformController.platform`](../../server/src/platform.controller.ts#L98)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { version, now, intervalMs, cycles: [{ bucket, avg_s, max_s, n, failed }], parts, worker: { beat: { … } \\| null, ok }, migrations: [{ filename, applied_at }], database: { version, size } \\| null }
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Admin.tsx](../../web/src/app/pages/Admin.tsx), [Telemetry.tsx](../../web/src/app/pages/Telemetry.tsx), [main.tsx](../../web/src/main.tsx) · covered by the smoke test

## Recovery & Portability

| Route | Purpose | Who |
|---|---|---|
| [`POST /recovery/backup`](#post-recoverybackup) | Back up what is ticked, now. Routine items start at once (one per server at a time, a few in all). | engineer, soc_lead, admin |
| [`GET /recovery/downloads/:token`](#get-recoverydownloadstoken) | The package as one tar file (its encrypted parts, index, README and the restore tool). | nobody needs to sign in |
| [`POST /recovery/environment/discover`](#post-recoveryenvironmentdiscover) | Discover every server again now (each one in turn). | engineer, soc_lead, admin |
| [`POST /recovery/install-command`](#post-recoveryinstall-command) | The one command to paste on a server (agent + installer, readable). Nothing runs from OpsX. | admin |
| [`GET /recovery/jobs`](#get-recoveryjobs) | Backup jobs, newest first, with their progress. | engineer, soc_lead, admin |
| [`GET /recovery/jobs/:id`](#get-recoveryjobsid) | One backup job with its steps. | engineer, soc_lead, admin |
| [`POST /recovery/jobs/:id/approve`](#post-recoveryjobsidapprove) | A SOC lead or admin other than the requester approves; high risk needs the password again. | soc_lead, admin |
| [`POST /recovery/jobs/:id/cancel`](#post-recoveryjobsidcancel) | Stop a backup job: the agent is told to stop, then its temporary files on the server are removed. | engineer, soc_lead, admin |
| [`POST /recovery/jobs/:id/continue`](#post-recoveryjobsidcontinue) | Resumes an interrupted backup with a fresh S3 session: what reached S3 already isn't sent again. | engineer, soc_lead, admin |
| [`POST /recovery/jobs/:id/reject`](#post-recoveryjobsidreject) | Reject a backup that waits for approval. | soc_lead, admin |
| [`POST /recovery/keys`](#post-recoverykeys) | Add a recovery public key (age). OpsX never sees the private key. | admin |
| [`DELETE /recovery/keys/:id`](#delete-recoverykeysid) | Retire a recovery key: nothing new is sealed to it. Older backups still need its private part. | admin |
| [`POST /recovery/opsx/backup`](#post-recoveryopsxbackup) | OpsX's own backup now (database, settings, history, schedules; the master key escrowed for the recovery keys). | engineer, soc_lead, admin |
| [`GET /recovery/packages`](#get-recoverypackages) | The backups, newest first, with their verification. | engineer, soc_lead, admin |
| [`GET /recovery/packages/:id`](#get-recoverypackagesid) | One backup with its contents, checks and verification. | engineer, soc_lead, admin |
| [`POST /recovery/packages/:id/delete`](#post-recoverypackagesiddelete) | Delete one backup after the admin's password. A held backup is refused until it is released. | admin |
| [`POST /recovery/packages/:id/download`](#post-recoverypackagesiddownload) | A download link valid for 10 minutes, after the password again (SOC lead or admin, and the server's download roles). | soc_lead, admin |
| [`GET /recovery/packages/:id/files`](#get-recoverypackagesidfiles) | The files of a backup in S3 (each one Restic snapshot), for downloads one by one. | engineer, soc_lead, admin |
| [`POST /recovery/packages/:id/hold`](#post-recoverypackagesidhold) | Hold a backup so nothing removes it, or release it. | soc_lead, admin |
| [`POST /recovery/packages/:id/restore-tests`](#post-recoverypackagesidrestore-tests) | Records a restore test an engineer did on a separate machine (OpsX restores nothing itself). | engineer, soc_lead, admin |
| [`POST /recovery/packages/:id/retrieve`](#post-recoverypackagesidretrieve) | A command that fetches the backup onto another machine straight from S3 (one-hour read-only session), after the… | soc_lead, admin |
| [`POST /recovery/packages/:id/verify`](#post-recoverypackagesidverify) | Read every file of a backup back from S3 and compare it with the recorded SHA-256. | engineer, soc_lead, admin |
| [`POST /recovery/retrieve`](#post-recoveryretrieve) | A command that fetches the newest saved copy of every ticked item onto another machine, with RETRIEVAL.md. | soc_lead, admin |
| [`POST /recovery/schedules`](#post-recoveryschedules) | Add a backup schedule for what is ticked. | engineer, soc_lead, admin |
| [`DELETE /recovery/schedules/:id`](#delete-recoveryschedulesid) | Remove a schedule. Its backups stay. | engineer, soc_lead, admin |
| [`PUT /recovery/schedules/:id`](#put-recoveryschedulesid) | Change a schedule. | engineer, soc_lead, admin |
| [`POST /recovery/schedules/:id/run`](#post-recoveryschedulesidrun) | Run a schedule now. | engineer, soc_lead, admin |
| [`POST /recovery/schedules/:id/state`](#post-recoveryschedulesidstate) | Pause or resume a schedule. | engineer, soc_lead, admin |
| [`GET /recovery/servers`](#get-recoveryservers) | Every registered server with its recovery agent state and, where your role may see it, a short view of its last… | engineer, soc_lead, admin |
| [`GET /recovery/servers/:id`](#get-recoveryserversid) | One server: set-up, discovery state and the discovery summary (the long lists are in /inventory). | engineer, soc_lead, admin |
| [`DELETE /recovery/servers/:id/agent`](#delete-recoveryserversidagent) | Stop using a server's recovery agent. Nothing is uninstalled. | admin |
| [`PUT /recovery/servers/:id/agent`](#put-recoveryserversidagent) | Choose the connection OpsX uses for a server's recovery agent. | admin |
| [`POST /recovery/servers/:id/check`](#post-recoveryserversidcheck) | Asks the agent what it is (version, root, OS, scope). Proves the channel works. | engineer, soc_lead, admin |
| [`POST /recovery/servers/:id/discover`](#post-recoveryserversiddiscover) | Starts a discovery and returns at once; the page polls GET servers/:id. | engineer, soc_lead, admin |
| [`GET /recovery/servers/:id/inventory`](#get-recoveryserversidinventory) | The full inventory of the last discovery (packages, services, users, every measured folder). | engineer, soc_lead, admin |
| [`DELETE /recovery/servers/:id/paths`](#delete-recoveryserversidpaths) | Stop backing up a custom path. | engineer, soc_lead, admin |
| [`POST /recovery/servers/:id/paths`](#post-recoveryserversidpaths) | Add a custom path to what can be backed up on a server. | engineer, soc_lead, admin |
| [`GET /recovery/setup`](#get-recoverysetup) | What backups need and whether it is ready: storage, keys, agents. | engineer, soc_lead, admin |
| [`GET /recovery/signatures`](#get-recoverysignatures) | How OpsX recognises applications: built-in and added rules. | engineer, soc_lead, admin |
| [`POST /recovery/signatures`](#post-recoverysignatures) | Teach OpsX an application: how to recognise it, and its data and configuration paths. | admin |
| [`DELETE /recovery/signatures/:id`](#delete-recoverysignaturesid) | Remove an added recognition rule. | admin |
| [`GET /recovery/storage`](#get-recoverystorage) | The backup bucket: its set-up, last test, size, cost and upkeep. | viewer, engineer, soc_lead, admin |
| [`PUT /recovery/storage`](#put-recoverystorage) | Save the bucket (account and region are found), then test it. | admin |
| [`GET /recovery/storage/breakdown`](#get-recoverystoragebreakdown) | Where the S3 storage goes: every repository with what OpsX measured in S3 (all object versions. | viewer, engineer, soc_lead, admin |
| [`POST /recovery/storage/maintain`](#post-recoverystoragemaintain) | Upkeep of every repository now (prune what was forgotten, check, statistics), in the background. Admins. | admin |
| [`POST /recovery/storage/repositories/:id/retire`](#post-recoverystoragerepositoriesidretire) | Retires a repository no longer used, once OpsX has proved its files are in a newer backup of the item holding them… | admin |
| [`POST /recovery/storage/test`](#post-recoverystoragetest) | Test the bucket for real: write, read back, and prove that the writer can't delete. | admin |
| [`DELETE /recovery/storage/test-data`](#delete-recoverystoragetest-data) | Removes the test's repositories and probe objects (OpsX's upkeep role; real customers' folders are never touched). | admin |
| [`GET /recovery/tool`](#get-recoverytool) | The standalone restore tool, for packages made before backups moved to S3 (format opsx-recovery/1). | engineer, soc_lead, admin |
| [`GET /recovery/workspace`](#get-recoveryworkspace) | The whole workspace: set-up state, the tree (groups, servers, items with status), schedules, storage, activity. | engineer, soc_lead, admin |

### POST /recovery/backup

Back up what is ticked, now. Routine items start at once (one per server at a time, a few in all); secrets only with a SOC lead or admin and their password. Items already saving aren't queued twice.

- **Handler:** [`RecoveryWorkspaceController.backupNow`](../../server/src/recovery/workspace.controller.ts#L104)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `selection`, `backupType`, `includeSecrets`
- **Returns:** 201 { queued, skipped: [{ server, item, why }] }
- **Errors:** 400 “A selected item has no key.”, “Connect and test the backup storage first (Settings).”, “Invalid id.”, “Tick what to back up.”, “Unknown group ….” · 403 “Including secrets needs a SOC lead or admin.”
- **Used by:** [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx) · covered by the smoke test

### GET /recovery/downloads/:token

The package as one tar file (its encrypted parts, index, README and the restore tool).

- **Handler:** [`RecoveryTransferController.downloadFile`](../../server/src/recovery/exports.controller.ts#L493)
- **Who:** nobody needs to sign in
- **Path:** `token`
- **Returns:** 200 written by the handler (a file or a redirect)
- **Errors:** 404 “The backup or its storage is gone.”, “This download link expired: ask for a new one in OpsX.”
- **Used by:** API only

### POST /recovery/environment/discover

Discover every server again now (each one in turn).

- **Handler:** [`RecoveryEnvironmentController.discoverAll`](../../server/src/recovery/environment.controller.ts#L25)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 201 { started }
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### POST /recovery/install-command

The one command to paste on a server (agent + installer, readable). Nothing runs from OpsX.

- **Handler:** [`EnvironmentRecoveryController.installCommand`](../../server/src/recovery/recovery.controller.ts#L113)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `sshKey`
- **Returns:** 201 { command }
- **Errors:** 400
- **Used by:** [Recovery.tsx](../../web/src/app/pages/Recovery.tsx)

### GET /recovery/jobs

Backup jobs, newest first, with their progress.

- **Handler:** [`RecoveryExportsController.jobs`](../../server/src/recovery/exports.controller.ts#L224)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `serverId`, `policyId`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### GET /recovery/jobs/:id

One backup job with its steps.

- **Handler:** [`RecoveryExportsController.job`](../../server/src/recovery/exports.controller.ts#L231)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 object
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** API only

### POST /recovery/jobs/:id/approve

A SOC lead or admin other than the requester approves; high risk needs the password again.

- **Handler:** [`RecoveryExportsController.approve`](../../server/src/recovery/exports.controller.ts#L245)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `password`, `note`
- **Returns:** 201 { approved, override }
- **Errors:** 400 “Invalid id.” · 401 “Enter your password to confirm.” · 403 · 404 · 409 “OpsX no longer restores: restore from the package itself (its README and APPLICATION.md).”, “Someone decided meanwhile.”, “This request isn't waiting for a decision.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### POST /recovery/jobs/:id/cancel

Stop a backup job: the agent is told to stop, then its temporary files on the server are removed.

- **Handler:** [`RecoveryExportsController.cancel`](../../server/src/recovery/exports.controller.ts#L287)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { cancelled }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This job has already ended.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx), [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx)

### POST /recovery/jobs/:id/continue

Resumes an interrupted backup with a fresh S3 session: what reached S3 already isn't sent again.

- **Handler:** [`RecoveryExportsController.continueJob`](../../server/src/recovery/exports.controller.ts#L308)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { continued }
- **Errors:** 400 “Invalid id.” · 409 “Not continued: …”, “Only an interrupted backup continues; back up again after a failure.”, “The recovery agent isn't set up any more.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx), [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx)

### POST /recovery/jobs/:id/reject

Reject a backup that waits for approval.

- **Handler:** [`RecoveryExportsController.reject`](../../server/src/recovery/exports.controller.ts#L274)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `note`
- **Returns:** 201 { rejected }
- **Errors:** 400 “Invalid id.” · 409 “This request isn't waiting for a decision.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### POST /recovery/keys

Add a recovery public key (age). OpsX never sees the private key.

- **Handler:** [`RecoveryExportsController.addKey`](../../server/src/recovery/exports.controller.ts#L196)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `name`, `publicKey`, `role`
- **Returns:** 201 { id }
- **Errors:** 400 “Give the key a name (who holds it, where it is kept).”, “Paste an age public key: it starts with age1 and has 62 characters (age-keygen prints it).”, “That is a PRIVATE key: never paste it into OpsX. Paste the public key (age1…) only, and keep the private one offline.” · 409 “This key is registered already.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx), [settings.tsx](../../web/src/app/recovery/settings.tsx)

### DELETE /recovery/keys/:id

Retire a recovery key: nothing new is sealed to it. Older backups still need its private part.

- **Handler:** [`RecoveryExportsController.retireKey`](../../server/src/recovery/exports.controller.ts#L212)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { retired }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### POST /recovery/opsx/backup

OpsX's own backup now (database, settings, history, schedules; the master key escrowed for the recovery keys).

- **Handler:** [`RecoveryEnvironmentController.selfBackup`](../../server/src/recovery/environment.controller.ts#L43)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 201 { started, id }
- **Errors:** 400 “OpsX's own backup isn't available to accounts limited to some customers.” · 409 “The backup storage isn't tested yet.”
- **Used by:** API only · covered by the smoke test

### GET /recovery/packages

The backups, newest first, with their verification.

- **Handler:** [`RecoveryExportsController.packages`](../../server/src/recovery/exports.controller.ts#L323)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `serverId`
- **Returns:** 200 [{ status, results: {  }, state, integrity_ok, components: [{ adapter, complete }], level, job_state }]
- **Errors:** 400 “Invalid id.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx), [history.tsx](../../web/src/app/recovery/history.tsx)

### GET /recovery/packages/:id

One backup with its contents, checks and verification.

- **Handler:** [`RecoveryExportsController.pkg`](../../server/src/recovery/exports.controller.ts#L342)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { tests: [object], results: {  }, signingKey: { pem, keyId }, state, integrity_ok, components: [{ adapter, complete }], level, job_state }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** API only

### POST /recovery/packages/:id/delete

Delete one backup after the admin's password. A held backup is refused until it is released.

- **Handler:** [`RecoveryExportsController.deletePkg`](../../server/src/recovery/exports.controller.ts#L463)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `password`
- **Returns:** 201 { deleted }
- **Errors:** 400 “Invalid id.” · 401 “Enter your password to confirm.” · 404 · 409 “Not deleted: …”, “This package is on hold (kept for a test or an incident): release it first.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### POST /recovery/packages/:id/download

A download link valid for 10 minutes, after the password again (SOC lead or admin, and the server's download roles).

- **Handler:** [`RecoveryExportsController.download`](../../server/src/recovery/exports.controller.ts#L436)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `password`, `file`
- **Returns:** 201 { url, expiresInSeconds, file }
- **Errors:** 400 “Choose a file of this backup.”, “Invalid id.”, “This part is larger than 2 GiB: use the retrieval command, which fetches it straight from S3 to the machine that needs it.” · 401 “Enter your password to confirm.” · 403 “Your role may not download this server's packages.” · 404 · 409 “This package is in a folder on its server, not in OpsX: copy it from there.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### GET /recovery/packages/:id/files

The files of a backup in S3 (each one Restic snapshot), for downloads one by one.

- **Handler:** [`RecoveryExportsController.files`](../../server/src/recovery/exports.controller.ts#L377)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 [{ name, bytes, sha256, snapshot, folder, files, paths: [string] \\| null, downloadable }]
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### POST /recovery/packages/:id/hold

Hold a backup so nothing removes it, or release it.

- **Handler:** [`RecoveryExportsController.hold`](../../server/src/recovery/exports.controller.ts#L425)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `held`
- **Returns:** 201 { held }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### POST /recovery/packages/:id/restore-tests

Records a restore test an engineer did on a separate machine (OpsX restores nothing itself): the "restore tested" result.

- **Handler:** [`RecoveryExportsController.restoreTest`](../../server/src/recovery/exports.controller.ts#L358)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `summary`, `destination`, `evidence`, `checks`
- **Returns:** 201 { id, level }
- **Errors:** 400 “Invalid id.”, “Say the result, where you restored (a separate test machine) and what you checked (at least 10 characters).” · 404
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### POST /recovery/packages/:id/retrieve

A command that fetches the backup onto another machine straight from S3 (one-hour read-only session), after the password.

- **Handler:** [`RecoveryExportsController.retrieve`](../../server/src/recovery/exports.controller.ts#L388)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `password`, `os`
- **Returns:** 201 { script, expires, os }
- **Errors:** 400 “Invalid id.” · 401 “Enter your password to confirm.” · 403 “Your role may not retrieve this server's backups.” · 404 · 409 “Only a backup in S3 has a retrieval command; download this package instead.”, “The backup storage or this backup's repository isn't available.”
- **Used by:** API only

### POST /recovery/packages/:id/verify

Read every file of a backup back from S3 and compare it with the recorded SHA-256.

- **Handler:** [`RecoveryExportsController.verifyPkg`](../../server/src/recovery/exports.controller.ts#L405)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok, detail } or { ok, started, detail }
- **Errors:** 400 “Invalid id.” · 404 · 409 “This package is in a folder on the server: check it there with opsx-restore verify.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### POST /recovery/retrieve

A command that fetches the newest saved copy of every ticked item onto another machine, with RETRIEVAL.md.

- **Handler:** [`RecoveryWorkspaceController.retrieve`](../../server/src/recovery/workspace.controller.ts#L296)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `selection`, `os`
- **Returns:** 201 { script, expires, os, items, notSaved: [{ server, item, why }] }
- **Errors:** 400 “A selected item has no key.”, “Invalid id.”, “The backup storage isn't connected.”, “Tick what to retrieve.”, “Unknown group ….”
- **Used by:** API only

### POST /recovery/schedules

Add a backup schedule for what is ticked.

- **Handler:** [`RecoveryWorkspaceController.addSchedule`](../../server/src/recovery/workspace.controller.ts#L171)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `selection`, `schedule`, `keepLast`, `backupType`, `includeSecrets`, `name`
- **Returns:** 201 { id, nextRunAt }
- **Errors:** 400 “A selected item has no key.”, “Invalid id.”, “Keep 1 to 365 copies.”, “Tick what the schedule saves.”, “Unknown group ….” · 403 “Including secrets needs a SOC lead or admin.”, “Schedules aren't available to accounts limited to some customers.”
- **Used by:** [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx), [schedules.tsx](../../web/src/app/recovery/schedules.tsx) · covered by the smoke test

### DELETE /recovery/schedules/:id

Remove a schedule. Its backups stay.

- **Handler:** [`RecoveryWorkspaceController.removeSchedule`](../../server/src/recovery/workspace.controller.ts#L230)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { removed }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [schedules.tsx](../../web/src/app/recovery/schedules.tsx)

### PUT /recovery/schedules/:id

Change a schedule.

- **Handler:** [`RecoveryWorkspaceController.editSchedule`](../../server/src/recovery/workspace.controller.ts#L185)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `selection`, `schedule`, `keepLast`, `backupType`, `includeSecrets`, `name`
- **Returns:** 200 { changed, nextRunAt }
- **Errors:** 400 “A selected item has no key.”, “Invalid id.”, “Keep 1 to 365 copies.”, “Tick what the schedule saves.”, “Unknown group ….” · 403 “Including secrets needs a SOC lead or admin.”, “Schedules aren't available to accounts limited to some customers.” · 404
- **Used by:** [schedules.tsx](../../web/src/app/recovery/schedules.tsx)

### POST /recovery/schedules/:id/run

Run a schedule now.

- **Handler:** [`RecoveryWorkspaceController.runSchedule`](../../server/src/recovery/workspace.controller.ts#L217)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { queued, waiting, skipped: [{ server, key, why }] }
- **Errors:** 400 “Invalid id.” · 403 “Schedules aren't available to accounts limited to some customers.” · 404
- **Used by:** [schedules.tsx](../../web/src/app/recovery/schedules.tsx)

### POST /recovery/schedules/:id/state

Pause or resume a schedule.

- **Handler:** [`RecoveryWorkspaceController.scheduleState`](../../server/src/recovery/workspace.controller.ts#L201)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `state`
- **Returns:** 201 { state, nextRunAt }
- **Errors:** 400 “Invalid id.”, “state is active or paused.” · 404
- **Used by:** [schedules.tsx](../../web/src/app/recovery/schedules.tsx)

### GET /recovery/servers

Every registered server with its recovery agent state and, where your role may see it, a short view of its last discovery.

- **Handler:** [`EnvironmentRecoveryController.servers`](../../server/src/recovery/recovery.controller.ts#L85)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { servers: [{ id, name, os, customer, configured, enabled, canView, connection, connectionKind, viewRoles: [string], downloadRoles: [string], agent, agentAt, discovery: { … }, brief: { … } \\| null }] }
- **Used by:** API only

### GET /recovery/servers/:id

One server: set-up, discovery state and the discovery summary (the long lists are in /inventory).

- **Handler:** [`EnvironmentRecoveryController.server`](../../server/src/recovery/recovery.controller.ts#L93)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { summary, id, name, os, customer, configured, enabled, canView, connection, connectionKind, viewRoles: [string], downloadRoles: [string], agent, agentAt, discovery: { state, startedAt, error, at }, brief: { hostname, os, family, arch, provider, apps: [{ … }], appBytes, sizePartial, unreadable, secrets, notPortable, candidates, warnings, agentVersion, at } \\| null }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Recovery.tsx](../../web/src/app/pages/Recovery.tsx)

### DELETE /recovery/servers/:id/agent

Stop using a server's recovery agent. Nothing is uninstalled.

- **Handler:** [`EnvironmentRecoveryController.removeAgent`](../../server/src/recovery/recovery.controller.ts#L164)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { removed }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Recovery.tsx](../../web/src/app/pages/Recovery.tsx)

### PUT /recovery/servers/:id/agent

Choose the connection OpsX uses for a server's recovery agent.

- **Handler:** [`EnvironmentRecoveryController.setAgent`](../../server/src/recovery/recovery.controller.ts#L124)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `connectionId`, `enabled`
- **Returns:** 200 { summary, id, name, os, customer, configured, enabled, canView, connection, connectionKind, viewRoles: [string], downloadRoles: [string], agent, agentAt, discovery: { state, startedAt, error, at }, brief: { hostname, os, family, arch, provider, apps: [{ … }], appBytes, sizePartial, unreadable, secrets, notPortable, candidates, warnings, agentVersion, at } \\| null }
- **Errors:** 400 “Invalid id.”, “Pick the recovery agent's connection.”, “The recovery agent works on Linux servers only.”, “… has no EC2 instance id; SSM needs one.”, “… has no address; SSH needs one.” · 404
- **Used by:** [Recovery.tsx](../../web/src/app/pages/Recovery.tsx)

### POST /recovery/servers/:id/check

Asks the agent what it is (version, root, OS, scope). Proves the channel works.

- **Handler:** [`EnvironmentRecoveryController.check`](../../server/src/recovery/recovery.controller.ts#L175)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { info, infoAt }
- **Errors:** 400 “Invalid id.” · 403 · 404 “The recovery agent isn't set up for this server.” · 409 · 502 “The agent isn't running as root, so it would miss data. Reinstall it, or check the SSH route's sudo rule.”, “The channel answered, but not as the OpsX recovery agent.”
- **Used by:** [Recovery.tsx](../../web/src/app/pages/Recovery.tsx)

### POST /recovery/servers/:id/discover

Starts a discovery and returns at once; the page polls GET servers/:id. The agent lists and measures (up to about four minutes on a large server), then OpsX fetches the full inventory in pages and checks its SHA-256.

- **Handler:** [`EnvironmentRecoveryController.discover`](../../server/src/recovery/recovery.controller.ts#L199)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { started }
- **Errors:** 400 “Invalid id.” · 403 “Your role can't see recovery details of …. An admin allows roles in the server's Set-up.” · 404 “The recovery agent isn't set up for this server.” · 409 “A discovery is already running on this server.”, “The recovery agent on this server is switched off by an admin.”
- **Used by:** [Recovery.tsx](../../web/src/app/pages/Recovery.tsx)

### GET /recovery/servers/:id/inventory

The full inventory of the last discovery (packages, services, users, every measured folder).

- **Handler:** [`EnvironmentRecoveryController.inventory`](../../server/src/recovery/recovery.controller.ts#L103)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { inventory, at, sha256 }
- **Errors:** 400 “Invalid id.” · 403 “Your role can't see recovery details of …. An admin allows roles in the server's Set-up.” · 404 “The recovery agent isn't set up for this server.” · 409 “The recovery agent on this server is switched off by an admin.”
- **Used by:** [Recovery.tsx](../../web/src/app/pages/Recovery.tsx)

### DELETE /recovery/servers/:id/paths

Stop backing up a custom path.

- **Handler:** [`RecoveryWorkspaceController.removePath`](../../server/src/recovery/workspace.controller.ts#L284)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `path`
- **Returns:** 200 { removed }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx)

### POST /recovery/servers/:id/paths

Add a custom path to what can be backed up on a server.

- **Handler:** [`RecoveryWorkspaceController.addPath`](../../server/src/recovery/workspace.controller.ts#L265)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `path`
- **Returns:** 201 { key }
- **Errors:** 400 “Give an absolute path of a folder or file, not / itself.”, “Invalid id.”, “That path is OpsX's own or the system's, not data.”, “This server's recovery.conf doesn't allow that path.” · 403 “Your role can't see ….” · 404 “The recovery agent isn't set up for this server.”
- **Used by:** [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx)

### GET /recovery/setup

What backups need and whether it is ready: storage, keys, agents.

- **Handler:** [`RecoveryExportsController.setup`](../../server/src/recovery/exports.controller.ts#L178)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { keys: [object], signingKey: { pem, keyId }, s3: { s3Bytes, measuredRepositories, unmeasuredRepositories, measureErrors, oldestMeasurement, resticBytes, logicalBytes, repositories, backups, priceGbMonth, estimatedMonthlyCost, storedBytes, monthlyCost } \\| null }
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### GET /recovery/signatures

How OpsX recognises applications: built-in and added rules.

- **Handler:** [`RecoveryEnvironmentController.listSignatures`](../../server/src/recovery/environment.controller.ts#L58)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [{ id, name, match: { exe, image, unit }, category, method, dataPaths: [string], configPaths: [string], notes, builtin }]
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx) · covered by the smoke test

### POST /recovery/signatures

Teach OpsX an application: how to recognise it, and its data and configuration paths.

- **Handler:** [`RecoveryEnvironmentController.addSignature`](../../server/src/recovery/environment.controller.ts#L65)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `name`, `match`, `category`, `method`, `dataPaths`, `configPaths`, `notes`
- **Returns:** 201 { id }
- **Errors:** 400 “Give at least one valid pattern: program path, container image or systemd unit (up to 200 characters).”, “Method: files (a live copy is safe), maintenance (only stopped) or none (keeps nothing).”, “Name it (2 to 80 characters).”
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx) · covered by the smoke test

### DELETE /recovery/signatures/:id

Remove an added recognition rule.

- **Handler:** [`RecoveryEnvironmentController.removeSignature`](../../server/src/recovery/environment.controller.ts#L85)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { removed }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### GET /recovery/storage

The backup bucket: its set-up, last test, size, cost and upkeep.

- **Handler:** [`BackupStorageController.get`](../../server/src/recovery/storage.controller.ts#L89)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { configured } or { configured, bucket, region, accountId, testState, testResult: { checks: [{ … }], recovery: { … } } \\| null, testedAt, testData, stale, usage: { s3Bytes, measuredRepositories, unmeasuredRepositories, measureErrors, oldestMeasurement, resticBytes, logicalBytes, repositories, backups, priceGbMonth, estimatedMonthlyCost, storedBytes, monthlyCost } \\| null, obsolete: [{ id, serverId, serverName, key, lastBackupAt, s3Bytes, coveredBy }] }
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### PUT /recovery/storage

Save the bucket (account and region are found), then test it.

- **Handler:** [`BackupStorageController.save`](../../server/src/recovery/storage.controller.ts#L232)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `bucket`
- **Returns:** 200 { bucket, region, accountId, testState }
- **Errors:** 400 “Enter the bucket's name (3–63 lower-case letters, digits, dots or dashes).”, “OpsX could not reach the bucket as OpsXBackupMaintainer: …. Run OpsX's connection command (Add connection) in CloudShell and choose this bucket.”, “Unexpected region ….” · 409 “A test is running already.”, “A test is running; wait for it.”
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### GET /recovery/storage/breakdown

Where the S3 storage goes: every repository with what OpsX measured in S3 (all object versions: the physical size, deduplicated and compressed by Restic, so nothing is counted twice), the original size of its newest complete backup, how many backups it holds, the newest complete one; totals by customer; and the daily measurements (growth). A person limited to some customers sees only theirs. Nothing is estimated except the monthly cost (S3 Standard price per GB-month).

- **Handler:** [`BackupStorageController.breakdown`](../../server/src/recovery/storage.controller.ts#L107)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { total: { s3Bytes, estimatedMonthlyCost, priceGbMonth, repositories, unmeasured, oldestMeasurement, lastGoodAt, backups }, owners: [{ servers, estimatedMonthlyCost, id, label, s3Bytes, repositories, unmeasured, backups, originalBytes, lastGoodAt }], repositories: [{ id, serverId, server, appKey, owner: { … }, s3Bytes, s3Objects, resticBytes, originalBytes, backups, lastGoodAt, firstAt, measuredAt, measureError, retired }], growth: [{ day, owner, bytes }], retention: { policies: [{ … }], olderVersionsDays, orphansAfterDays } }
- **Used by:** [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx), [types.ts](../../web/src/app/recovery/types.ts)

### POST /recovery/storage/maintain

Upkeep of every repository now (prune what was forgotten, check, statistics), in the background. Admins.

- **Handler:** [`BackupStorageController.maintain`](../../server/src/recovery/storage.controller.ts#L218)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 201 { repositories, note }
- **Errors:** 409 “The backup storage isn't tested yet.”
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### POST /recovery/storage/repositories/:id/retire

Retires a repository no longer used, once OpsX has proved its files are in a newer backup of the item holding them (nothing is removed otherwise). Admins, with the password.

- **Handler:** [`BackupStorageController.retire`](../../server/src/recovery/storage.controller.ts#L208)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { retired, detail, missing: [string] }
- **Errors:** 400 “Invalid id.”
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx) · covered by the smoke test

### POST /recovery/storage/test

Test the bucket for real: write, read back, and prove that the writer can't delete.

- **Handler:** [`BackupStorageController.test`](../../server/src/recovery/storage.controller.ts#L260)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 201 { testState }
- **Errors:** 404 “Save the bucket first.” · 409 “A test is running already.”
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### DELETE /recovery/storage/test-data

Removes the test's repositories and probe objects (OpsX's upkeep role; real customers' folders are never touched).

- **Handler:** [`BackupStorageController.removeTest`](../../server/src/recovery/storage.controller.ts#L269)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { removed }
- **Errors:** 404 · 409 “A test is running; wait for it.”
- **Used by:** [settings.tsx](../../web/src/app/recovery/settings.tsx)

### GET /recovery/tool

The standalone restore tool, for packages made before backups moved to S3 (format opsx-recovery/1).

- **Handler:** [`RecoveryExportsController.tool`](../../server/src/recovery/exports.controller.ts#L187)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 written by the handler (a file or a redirect)
- **Used by:** [RecoveryExport.tsx](../../web/src/app/pages/RecoveryExport.tsx)

### GET /recovery/workspace

The whole workspace: set-up state, the tree (groups, servers, items with status), schedules, storage, activity.

- **Handler:** [`RecoveryWorkspaceController.workspace`](../../server/src/recovery/workspace.controller.ts#L58)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { setup: { storage: { … } \\| null, primaryKey, breakGlassKey, ready }, categories: [{ id, label }], groups: [{ id, label }], servers: [{ id, name, group, customer, environment, os, arch, provider, agentVersion, discoveredAt, discovery, discoveryError, ready, problems: [string] }], items: [{ serverId, key, name, category, size, custom, method, consistent, notes: [string], contains: [string], status: { … }, lastAt, lastGoodAt, nextRunAt, storedBytes, packageId, missing: [object], job: { … } \\| null, schedules: [string] }], other: [{ serverId, name, kind, state, why }], notConnected: [{ id, name }], schedules: [{ id, name, selection: { … }, schedule: { … }, backupType, keepLast, includeSecrets, state, approvedBy, nextRunAt, lastRunAt, lastState, covers, skipped: [object] }], storage: { s3Bytes, measuredRepositories, unmeasuredRepositories, measureErrors, oldestMeasurement, resticBytes, lo
- **Used by:** [Customers.tsx](../../web/src/app/pages/Customers.tsx), [Home.tsx](../../web/src/app/pages/Home.tsx), [RecoveryWorkspace.tsx](../../web/src/app/pages/RecoveryWorkspace.tsx), [types.ts](../../web/src/app/recovery/types.ts) · covered by the smoke test

## Search Studio

| Route | Purpose | Who |
|---|---|---|
| [`PUT /splunk/search/access/:id`](#put-splunksearchaccessid) | Choose which roles may run searches on a Splunk, and its environment. | admin |
| [`DELETE /splunk/search/access/:id/macro-token`](#delete-splunksearchaccessidmacro-token) | Forget the token that may write macros; macros become read-only. | admin |
| [`PUT /splunk/search/access/:id/macro-token`](#put-splunksearchaccessidmacro-token) | Stores the separate macro-change token (encrypted; never returned, never logged). | admin |
| [`POST /splunk/search/access/:id/macro-token/check`](#post-splunksearchaccessidmacro-tokencheck) | Who the macro-change token is in Splunk and whether it has what a create needs (admin_all_objects). | admin |
| [`POST /splunk/search/check`](#post-splunksearchcheck) | A dry check on one Splunk: parameters, macro expansion with that Splunk's macros, parser, allow-list, role limits. | engineer, soc_lead, admin |
| [`GET /splunk/search/library`](#get-splunksearchlibrary) | The saved searches with their versions and approval state. | viewer, engineer, soc_lead, admin |
| [`POST /splunk/search/library`](#post-splunksearchlibrary) | Save a search as a draft in the library. | engineer, soc_lead, admin |
| [`GET /splunk/search/library/:id`](#get-splunksearchlibraryid) | One saved search with its versions. | viewer, engineer, soc_lead, admin |
| [`POST /splunk/search/library/:id/approve`](#post-splunksearchlibraryidapprove) | Approves one version for running on several Splunks. Never the author of that version. | soc_lead, admin |
| [`POST /splunk/search/library/:id/archive`](#post-splunksearchlibraryidarchive) | Archive a saved search. | engineer, soc_lead, admin |
| [`POST /splunk/search/library/:id/versions`](#post-splunksearchlibraryidversions) | A new version (versions never change). Name and description may change with it. Approval stays on the old version. | engineer, soc_lead, admin |
| [`GET /splunk/search/macros/:id`](#get-splunksearchmacrosid) | The macros of one Splunk, read live. | engineer, soc_lead, admin |
| [`POST /splunk/search/macros/:id/operations`](#post-splunksearchmacrosidoperations) | Requests a macro change as an operation: approval, then the operator writes it and reads it back. | engineer, soc_lead, admin |
| [`POST /splunk/search/macros/:id/preview`](#post-splunksearchmacrosidpreview) | Preview a macro change; it runs as an operation after approval. | engineer, soc_lead, admin |
| [`GET /splunk/search/runs`](#get-splunksearchruns) | Search runs, newest first. Results are kept for 7 days. | engineer, soc_lead, admin |
| [`POST /splunk/search/runs`](#post-splunksearchruns) | Starts a batch: one run per Splunk, each separate. Returns at once; the runs are read back by batch id. | engineer, soc_lead, admin |
| [`GET /splunk/search/runs/batch/:batchId`](#get-splunksearchrunsbatchbatchid) | One batch with each Splunk's result, shown only to who may run there (or who asked). | engineer, soc_lead, admin |
| [`POST /splunk/search/runs/batch/:batchId/cancel`](#post-splunksearchrunsbatchbatchidcancel) | Cancel a batch of runs, on OpsX and on each Splunk. | engineer, soc_lead, admin |
| [`GET /splunk/search/targets`](#get-splunksearchtargets) | Every Splunk, with whether your role may run searches there. | viewer, engineer, soc_lead, admin |

### PUT /splunk/search/access/:id

Choose which roles may run searches on a Splunk, and its environment.

- **Handler:** [`SearchStudioController.setAccess`](../../server/src/search-studio/search-studio.controller.ts#L197)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `runRoles`, `environment`
- **Returns:** 200 { id, name, customer_id, customer, status, run_roles: [string], environment, macro_write, macro_username, configured }
- **Errors:** 400 “Environment is production, staging, test or lab.”, “Invalid id.”, “Roles are engineer, soc_lead, admin.” · 404 “No such Splunk connection.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### DELETE /splunk/search/access/:id/macro-token

Forget the token that may write macros; macros become read-only.

- **Handler:** [`SearchStudioController.removeMacroToken`](../../server/src/search-studio/search-studio.controller.ts#L237)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { id, name, customer_id, customer, status, run_roles: [string], environment, macro_write, macro_username, configured }
- **Errors:** 400 “Invalid id.” · 404 “No such Splunk connection.” · 409 “A macro change on this Splunk is still open; wait for it or cancel it first.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### PUT /splunk/search/access/:id/macro-token

Stores the separate macro-change token (encrypted; never returned, never logged).

- **Handler:** [`SearchStudioController.setMacroToken`](../../server/src/search-studio/search-studio.controller.ts#L216)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `token`, `username` (text { optional: true, max: 120 })
- **Returns:** 200 { id, name, customer_id, customer, status, run_roles: [string], environment, macro_write, macro_username, configured }
- **Errors:** 400 “Invalid id.”, “Paste the Splunk authentication token (one line, no spaces).” · 404 “No such Splunk connection.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/access/:id/macro-token/check

Who the macro-change token is in Splunk and whether it has what a create needs (admin_all_objects).

- **Handler:** [`SearchStudioController.checkMacroToken`](../../server/src/search-studio/search-studio.controller.ts#L251)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok, error } or { ok, username, roles: [string], adminAllObjects }
- **Errors:** 400 “Invalid id.”, “No macro-change token is stored for this Splunk.” · 404 “No such Splunk connection.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/check

A dry check on one Splunk: parameters, macro expansion with that Splunk's macros, parser, allow-list, role limits.

- **Handler:** [`SearchStudioController.check`](../../server/src/search-studio/search-studio.controller.ts#L460)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `connectionId`, `searchId`, `version` (int 1, s.current_version), `spl` (text { max: 20_000 }), `params`, `earliest` (text { optional: true, max: 20 }), `latest` (text { optional: true, max: 20 }), `maxRows` (int 1, LIMITS.maxRows)
- **Returns:** 201 { ok, rendered, reason, layer } or { ok, rendered, expanded, macros: [any], warnings: [string], commands: [string], reason, layer, earliest, latest, search: { id, name, version } \\| null }
- **Errors:** 400 “Ad-hoc SPL runs on one Splunk at a time. Save it and have it approved to run it on several.”, “From / To must be relative times like -15m, -24h, -7d@d and now.”, “Invalid id.”, “The time range is … h; your role's limit is … h.”, “This search is archived.” · 403 “Your role can't run searches on …. An admin allows roles per Splunk in Search studio › Access.” · 404 “No such Splunk connection.”, “No such search.”, “No such version.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### GET /splunk/search/library

The saved searches with their versions and approval state.

- **Handler:** [`SearchStudioController.library`](../../server/src/search-studio/search-studio.controller.ts#L266)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `archived`
- **Returns:** 200 [object]
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/library

Save a search as a draft in the library.

- **Handler:** [`SearchStudioController.create`](../../server/src/search-studio/search-studio.controller.ts#L316)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `kind`, `name` (text { max: 120 }), `description` (text { optional: true, max: 1000 }), `spl` (text { max: 20_000 }), `params`, `earliest` (text { optional: true, max: 20 }), `latest` (text { optional: true, max: 20 }), `note` (text { optional: true, max: 500 })
- **Returns:** 201 { id, version, warnings: [string] }
- **Errors:** 400 “From / To must be relative times like -1h and now.” · 409 “A … called "…" already exists.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### GET /splunk/search/library/:id

One saved search with its versions.

- **Handler:** [`SearchStudioController.search`](../../server/src/search-studio/search-studio.controller.ts#L282)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { versions: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/library/:id/approve

Approves one version for running on several Splunks. Never the author of that version.

- **Handler:** [`SearchStudioController.approve`](../../server/src/search-studio/search-studio.controller.ts#L366)
- **Who:** soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `version` (int 1, s.current_version), `override`, `reason` (text { max: 1000 })
- **Returns:** 201 { versions: [object] }
- **Errors:** 400 “Give a reason (at least … characters).”, “Invalid id.”, “Shortcuts aren't approved; they're only text for the editor.”, “This search is archived.” · 403 “Nobody approves their own version. Another SOC lead or admin approves it.”, “This is your own version: approve it with Admin Override (confirm and give a reason), or ask another SOC lead or admin.” · 404 “No such version.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/library/:id/archive

Archive a saved search.

- **Handler:** [`SearchStudioController.archive`](../../server/src/search-studio/search-studio.controller.ts#L395)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { archived }
- **Errors:** 400 “Invalid id.” · 403 “Only its author, a SOC lead or an admin archives it.” · 404
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/library/:id/versions

A new version (versions never change). Name and description may change with it. Approval stays on the old version.

- **Handler:** [`SearchStudioController.newVersion`](../../server/src/search-studio/search-studio.controller.ts#L338)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `spl` (text { max: 20_000 }), `params`, `earliest` (text { optional: true, max: 20 }), `latest` (text { optional: true, max: 20 }), `note` (text { optional: true, max: 500 }), `name` (text { optional: true, max: 120 }), `description` (text { optional: true, max: 1000 })
- **Returns:** 201 { id, version, warnings: [string] }
- **Errors:** 400 “From / To must be relative times like -1h and now.”, “Invalid id.”, “This one is archived.” · 404 · 409 “"…" is already used.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### GET /splunk/search/macros/:id

The macros of one Splunk, read live.

- **Handler:** [`SearchStudioController.macros`](../../server/src/search-studio/search-studio.controller.ts#L600)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { splunk: { id, name, environment }, readAt, error, macros: [{ stanza, name, arity, app, owner, sharing, args: [string], definition, iseval, disabled, validation, errormsg, description, readPerms: [string], writePerms: [string], canWrite, updated, hash }], changes: { enabled, actions: [{ … }] } }
- **Errors:** 400 “Invalid id.” · 403 “Your role can't read …'s macros. An admin allows roles in Search studio › Access.” · 404 “No such Splunk connection.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/macros/:id/operations

Requests a macro change as an operation: approval, then the operator writes it and reads it back.

- **Handler:** [`SearchStudioController.requestMacro`](../../server/src/search-studio/search-studio.controller.ts#L654)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `idempotencyKey`, `action`, `stateHash`, `changeRef`, `note` (text { optional: true, max: 1000 })
- **Returns:** 201 { id } or { id, number, status }
- **Errors:** 400 “Invalid id.”, “Nothing would change.”, “Operations are paused by an admin. Nothing new can be requested.”, “OpsX couldn't read that macro: … — …”, “The linked change request doesn't exist.”, … · 403 “Your role can't run searches on …. An admin allows roles per Splunk in Search studio › Access.” · 404 “No such Splunk connection.” · 409 “Operation … on this Splunk is still open; wait for it or cancel it.”, “The macro changed since your preview. Preview it again.”, “This request key is already used.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/macros/:id/preview

Preview a macro change; it runs as an operation after approval.

- **Handler:** [`SearchStudioController.previewMacro`](../../server/src/search-studio/search-studio.controller.ts#L644)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `action`
- **Returns:** 201 { action, label, risk, target: { splunk, environment, app, owner, stanza, customer }, current: { stanza, name, arity, app, owner, sharing, args: [string], definition, iseval, disabled, validation, errormsg, description, readPerms: [string], writePerms: [string], canWrite, updated, hash } \\| null, state_hash, precondition, diff: [{ field, before, after }], change: { owner, app, stanza, definition, args: [string], description, validation, errormsg }, policy: { decision, approvals, rule, reason } }
- **Errors:** 400 “Invalid id.”, “OpsX couldn't read that macro: … — …”, “Unknown macro action.” · 403 “Your role can't run searches on …. An admin allows roles per Splunk in Search studio › Access.” · 404 “No such Splunk connection.”
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### GET /splunk/search/runs

Search runs, newest first. Results are kept for 7 days.

- **Handler:** [`SearchStudioController.runs`](../../server/src/search-studio/search-studio.controller.ts#L546)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Query:** `connection`, `search`, `situation`, `mine`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/runs

Starts a batch: one run per Splunk, each separate. Returns at once; the runs are read back by batch id.

- **Handler:** [`SearchStudioController.run`](../../server/src/search-studio/search-studio.controller.ts#L502)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Body:** `targets`, `searchId`, `version` (int 1, s.current_version), `spl` (text { max: 20_000 }), `params`, `earliest` (text { optional: true, max: 20 }), `latest` (text { optional: true, max: 20 }), `maxRows` (int 1, LIMITS.maxRows), `situationRef`
- **Returns:** 201 { batchId, runs: [string] }
- **Errors:** 400 “Ad-hoc SPL runs on one Splunk at a time. Save it and have it approved to run it on several.”, “At most … Splunks at once.”, “From / To must be relative times like -15m, -24h, -7d@d and now.”, “Invalid id.”, “Pick at least one Splunk.”, … · 403 “This version was approved by an Admin Override, so it runs on several Splunks only in …. … is …`).join("; ")}. Ask a SOC lead or another admin to approve it.”, “Your role can't run searches on ….” · 404 “No such Splunk connection.”, “No such search.”, “No such version.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### GET /splunk/search/runs/batch/:batchId

One batch with each Splunk's result, shown only to who may run there (or who asked).

- **Handler:** [`SearchStudioController.batch`](../../server/src/search-studio/search-studio.controller.ts#L568)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `batchId`
- **Returns:** 200 [{ resultsHidden, connection_id, requested_by } or { fields, results, resultsHidden, connection_id, requested_by }]
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### POST /splunk/search/runs/batch/:batchId/cancel

Cancel a batch of runs, on OpsX and on each Splunk.

- **Handler:** [`SearchStudioController.cancel`](../../server/src/search-studio/search-studio.controller.ts#L586)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `batchId`
- **Returns:** 201 { cancelling }
- **Errors:** 400 “Invalid id.” · 403 “Only who started it, a SOC lead or an admin cancels it.” · 404
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

### GET /splunk/search/targets

Every Splunk, with whether your role may run searches there.

- **Handler:** [`SearchStudioController.targets`](../../server/src/search-studio/search-studio.controller.ts#L186)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { limits: { maxWindowHours, concurrencyPerSplunk, maxTargets, maxOpenPerUser, maxSeconds, maxRows, maxResultBytes, retentionDays, pollMs, staleSeconds }, targets: [{ canRun, id, name, customer_id, customer, status, run_roles: [string], environment, macro_write, macro_username, configured }] }
- **Used by:** [SearchStudio.tsx](../../web/src/app/pages/SearchStudio.tsx)

## Server files

| Route | Purpose | Who |
|---|---|---|
| [`GET /server-files/:id`](#get-server-filesid) | One server's file access: its reader, scope, roles and last check. | viewer, engineer, soc_lead, admin |
| [`DELETE /server-files/:id/access`](#delete-server-filesidaccess) | Remove file access to a server from OpsX. | admin |
| [`PUT /server-files/:id/access`](#put-server-filesidaccess) | Choose the reader connection and the roles that may read a server's files. | admin |
| [`POST /server-files/:id/check`](#post-server-filesidcheck) | Asks the reader what it is and sees (host, OS, the user it reads as and its groups, scope). | engineer, soc_lead, admin |
| [`GET /server-files/:id/file`](#get-server-filesidfile) | A window of one file (secrets already hidden on the server); binary files return metadata and their type only. | engineer, soc_lead, admin |
| [`GET /server-files/:id/find`](#get-server-filesidfind) | Files and folders whose name contains the text, under one folder (bounded: 300 hits, 20 s on the server). | engineer, soc_lead, admin |
| [`GET /server-files/:id/list`](#get-server-filesidlist) | List a folder on the server, as the unprivileged reader sees it. | engineer, soc_lead, admin |
| [`POST /server-files/install-command`](#post-server-filesinstall-command) | The one command to paste on a server (reader + installer, readable). Nothing runs from OpsX. | admin |
| [`GET /server-files/targets`](#get-server-filestargets) | Every registered server, with whether file access is set up and whether your role may view it. | viewer, engineer, soc_lead, admin |

### GET /server-files/:id

One server's file access: its reader, scope, roles and last check.

- **Handler:** [`ServerFilesController.summary`](../../server/src/server-files/server-files.controller.ts#L102)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { configured, server: { id, name, os } } or { configured, canView, server: { id, name, os } } or { configured, canView, server: { id, name, os, address, instanceId }, connection: { id, name, kind, document }, viewRoles: [string], enabled, info, infoAt }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx), [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx), [ServerWorkspace.tsx](../../web/src/app/pages/ServerWorkspace.tsx)

### DELETE /server-files/:id/access

Remove file access to a server from OpsX.

- **Handler:** [`ServerFilesController.removeAccess`](../../server/src/server-files/server-files.controller.ts#L165)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { removed }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx) · covered by the smoke test

### PUT /server-files/:id/access

Choose the reader connection and the roles that may read a server's files.

- **Handler:** [`ServerFilesController.setAccess`](../../server/src/server-files/server-files.controller.ts#L130)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `connectionId`, `viewRoles`, `enabled`
- **Returns:** 200 { configured, server: { id, name, os } } or { configured, canView, server: { id, name, os } } or { configured, canView, server: { id, name, os, address, instanceId }, connection: { id, name, kind, document }, viewRoles: [string], enabled, info, infoAt }
- **Errors:** 400 “Invalid id.”, “Pick the file reader connection.”, “The file reader works on Linux servers only.”, “View roles are engineer, soc_lead, admin (viewers never see server files).”, “… has no EC2 instance id; SSM needs one.”, … · 404
- **Used by:** [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx) · covered by the smoke test

### POST /server-files/:id/check

Asks the reader what it is and sees (host, OS, the user it reads as and its groups, scope).

- **Handler:** [`ServerFilesController.check`](../../server/src/server-files/server-files.controller.ts#L177)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { info, infoAt }
- **Errors:** 400 “Invalid id.” · 403 · 404 “File access isn't set up for this server.” · 409 · 502 “The channel answered, but not as the OpsX file reader.”, “The reader answered as root. OpsX won't use it: reinstall it so it runs as opsx-fsread.”
- **Used by:** [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx)

### GET /server-files/:id/file

A window of one file (secrets already hidden on the server); binary files return metadata and their type only.

- **Handler:** [`ServerFilesController.file`](../../server/src/server-files/server-files.controller.ts#L218)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `path`, `offset`, `from`
- **Returns:** 200 object
- **Errors:** 400 “Bad offset.”, “Invalid id.”, “Pick a file.” · 403 “Your role can't view files on …. An admin allows roles in Server files › Access.” · 404 “File access isn't set up for this server.” · 409 “File access to this server is switched off by an admin.” · 502
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /server-files/:id/find

Files and folders whose name contains the text, under one folder (bounded: 300 hits, 20 s on the server).

- **Handler:** [`ServerFilesController.find`](../../server/src/server-files/server-files.controller.ts#L240)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `q`, `under`
- **Returns:** 200 object
- **Errors:** 400 “Invalid id.”, “Search needs 2–100 characters.” · 403 “Your role can't view files on …. An admin allows roles in Server files › Access.” · 404 “File access isn't set up for this server.” · 409 “File access to this server is switched off by an admin.” · 502
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /server-files/:id/list

List a folder on the server, as the unprivileged reader sees it.

- **Handler:** [`ServerFilesController.list`](../../server/src/server-files/server-files.controller.ts#L198)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `path`, `fresh`
- **Returns:** 200 { cachedAt } or { cachedAt }
- **Errors:** 400 “Invalid id.” · 403 “Your role can't view files on …. An admin allows roles in Server files › Access.” · 404 “File access isn't set up for this server.” · 409 “File access to this server is switched off by an admin.” · 502
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### POST /server-files/install-command

The one command to paste on a server (reader + installer, readable). Nothing runs from OpsX.

- **Handler:** [`ServerFilesController.installCommand`](../../server/src/server-files/server-files.controller.ts#L119)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `hidden`, `sshKey`
- **Returns:** 201 { command }
- **Errors:** 400
- **Used by:** [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx)

### GET /server-files/targets

Every registered server, with whether file access is set up and whether your role may view it.

- **Handler:** [`ServerFilesController.targets`](../../server/src/server-files/server-files.controller.ts#L72)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { targets: [{ id, name, os, address, instanceId, customer, configured, connection, enabled, viewRoles: [string], host, osName, via, canView }] }
- **Used by:** [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx), [ServerFiles.tsx](../../web/src/app/pages/ServerFiles.tsx), [ServerWorkspace.tsx](../../web/src/app/pages/ServerWorkspace.tsx)

## Customers and connections

| Route | Purpose | Who |
|---|---|---|
| [`GET /connections`](#get-connections) | Every technical connection with its last test. Never a secret. | any signed-in user |
| [`POST /connections`](#post-connections) | The secret is encrypted before it is stored and is never returned by any endpoint. | admin |
| [`DELETE /connections/:id`](#delete-connectionsid) | Delete a connection nothing uses, with its secret. | admin |
| [`PUT /connections/:id`](#put-connectionsid) | Edits a connection in place: same id, so server bindings, host-key pins and every set-up that points at it stay. | admin |
| [`POST /connections/:id/notify-test`](#post-connectionsidnotify-test) | Email only (Slack removed, 11 Dec): send one test email through this sender to the signed-in person's own address. | admin, soc_lead |
| [`POST /connections/:id/test`](#post-connectionsidtest) | Run the Connection Doctor: address, network, TLS, sign-in, permissions and a real request. | admin, soc_lead, engineer |
| [`DELETE /connections/:id/trust-certificate`](#delete-connectionsidtrust-certificate) | Forget a pinned certificate (a renewed one must be trusted again). | admin |
| [`POST /connections/:id/trust-certificate`](#post-connectionsidtrust-certificate) | Pins the certificate the admin saw in the Doctor. It must still be the one the server presents now. | admin |
| [`GET /connections/notifications/log`](#get-connectionsnotificationslog) | Notification history: every alarm, backup notice and test email OpsX tried to send, newest first. | engineer, soc_lead, admin |
| [`GET /customers`](#get-customers) | The customers this account may see. | any signed-in user |
| [`POST /customers`](#post-customers) | Create a customer. It starts in onboarding: nobody is alerted until it goes live. | admin, soc_lead |
| [`GET /customers/:id`](#get-customersid) | One customer. | any signed-in user |
| [`PATCH /customers/:id`](#patch-customersid) | Change a customer's name, status, owner team, time zone or notes. | admin, soc_lead |

### GET /connections

Every technical connection with its last test. Never a secret.

- **Handler:** [`ConnectionsController.list`](../../server/src/setup/connections.controller.ts#L228)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [nav.ts](../../web/src/app/nav.ts), [Connect.tsx](../../web/src/app/pages/Connect.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### POST /connections

The secret is encrypted before it is stored and is never returned by any endpoint.

- **Handler:** [`ConnectionsController.create`](../../server/src/setup/connections.controller.ts#L237)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `kind` (oneOf KINDS), `host` (reqText 253), `customerId` (text { optional: true, max: 36 }), `secret`, `name` (reqText 120), `port` (int 1, 65535), `useTls` (bool true), `username` (text { optional: true, max: 200 }), `settings`
- **Returns:** 201 { id }
- **Errors:** 400 “A connection with this name already exists.”, “An SSM connection has no secret: it uses OpsX's instance role or a role to assume.”, “Host must be a hostname or IP address (no URL).”, “Invalid id.”, “Secret is too long.”, …
- **Used by:** [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [nav.ts](../../web/src/app/nav.ts), [Connect.tsx](../../web/src/app/pages/Connect.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### DELETE /connections/:id

Delete a connection nothing uses, with its secret.

- **Handler:** [`ConnectionsController.remove`](../../server/src/setup/connections.controller.ts#L433)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404 · 409 “… is in use: … of …`).join(", ")}. Remove … first.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [Baselines.tsx](../../web/src/app/pages/Baselines.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### PUT /connections/:id

Edits a connection in place: same id, so server bindings, host-key pins and every set-up that points at it stay. The type can't change. An empty secret keeps the stored one (it is never returned); a new one replaces it. Anything that changes how OpsX connects resets the Doctor result, and a new host forgets a pinned certificate.

- **Handler:** [`ConnectionsController.update`](../../server/src/setup/connections.controller.ts#L312)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `kind`, `name` (reqText 120), `host` (reqText 253), `port` (int 1, 65535), `useTls` (bool true), `username` (text { optional: true, max: 200 }), `customerId`, `settings`, `secret`
- **Returns:** 200 { ok, changed: [string] }
- **Errors:** 400 “A connection with this name already exists.”, “A connection's type can't change; add a new connection instead.”, “An SSM connection has no secret: it uses OpsX's instance role or a role to assume.”, “Host must be a hostname or IP address (no URL).”, “Invalid id.”, … · 404 · 409
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [Baselines.tsx](../../web/src/app/pages/Baselines.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### POST /connections/:id/notify-test

Email only (Slack removed, 11 Dec): send one test email through this sender to the signed-in person's own address. The secret is never returned or logged; the attempt is written to the notification log.

- **Handler:** [`ConnectionsController.notifyTest`](../../server/src/setup/connections.controller.ts#L392)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok, to }
- **Errors:** 400 “Invalid id.”, “Only an email sender can send a test message.”, “The email wasn't sent: …”, “Your account has no email address: add one in My account first.” · 404
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### POST /connections/:id/test

Run the Connection Doctor: address, network, TLS, sign-in, permissions and a real request.

- **Handler:** [`ConnectionsController.test`](../../server/src/setup/connections.controller.ts#L464)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { status, checks: [{ name, state, detail, fix, command, query, fingerprint, offPath }] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx), [AwsControl.tsx](../../web/src/pages/AwsControl.tsx) · covered by the smoke test

### DELETE /connections/:id/trust-certificate

Forget a pinned certificate (a renewed one must be trusted again).

- **Handler:** [`ConnectionsController.forget`](../../server/src/setup/connections.controller.ts#L564)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### POST /connections/:id/trust-certificate

Pins the certificate the admin saw in the Doctor. It must still be the one the server presents now.

- **Handler:** [`ConnectionsController.trust`](../../server/src/setup/connections.controller.ts#L514)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `fingerprint` (reqText 100)
- **Returns:** 201 { ok }
- **Errors:** 400 “Could not read the server certificate. Run the Connection Doctor.”, “Invalid id.”, “This connection does not use TLS.”, “This connection has no certificate to trust.”, “fingerprint must be a SHA-256 fingerprint (AB:CD:…).” · 404 · 409 “The server now presents a different certificate. Run the Connection Doctor again.”
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### GET /connections/notifications/log

Notification history: every alarm, backup notice and test email OpsX tried to send, newest first.

- **Handler:** [`ConnectionsController.notificationLog`](../../server/src/setup/connections.controller.ts#L424)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### GET /customers

The customers this account may see.

- **Handler:** [`CustomersController.list`](../../server/src/setup/catalog.controller.ts#L41)
- **Who:** any signed-in user · **Scope:** returns only the user's customers
- **Returns:** 200 [object]
- **Used by:** [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx), [nav.ts](../../web/src/app/nav.ts), [owner.tsx](../../web/src/app/owner.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### POST /customers

Create a customer. It starts in onboarding: nobody is alerted until it goes live.

- **Handler:** [`CustomersController.create`](../../server/src/setup/catalog.controller.ts#L66)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Body:** `code` (reqText 32), `name` (reqText 120), `status` (oneOf STATUSES, "onboarding"), `ownerTeam` (text { optional: true, max: 120 }), `notes` (text { optional: true, max: 2000 })
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Code may use letters, numbers and dashes.”
- **Used by:** [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx), [nav.ts](../../web/src/app/nav.ts), [owner.tsx](../../web/src/app/owner.tsx), [Connections.tsx](../../web/src/app/pages/Connections.tsx) · covered by the smoke test

### GET /customers/:id

One customer.

- **Handler:** [`CustomersController.get`](../../server/src/setup/catalog.controller.ts#L51)
- **Who:** any signed-in user · **Scope:** checks the customer in `:id`
- **Path:** `id`
- **Returns:** 200 { connections: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Palette.tsx](../../web/src/Palette.tsx), [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx), [resource-boxes.tsx](../../web/src/app/aws/resource-boxes.tsx) · covered by the smoke test

### PATCH /customers/:id

Change a customer's name, status, owner team, time zone or notes.

- **Handler:** [`CustomersController.update`](../../server/src/setup/catalog.controller.ts#L102)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `status` (oneOf STATUSES), `name` (reqText 120), `notes` (text { optional: true, max: 2000 }), `timezone` (reqText 64)
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.”, “timezone must be an IANA zone, e.g. Asia/Bahrain.” · 404
- **Used by:** [Palette.tsx](../../web/src/Palette.tsx), [account-workspace.tsx](../../web/src/app/aws/account-workspace.tsx), [admin-parts.tsx](../../web/src/app/aws/admin-parts.tsx), [resource-boxes.tsx](../../web/src/app/aws/resource-boxes.tsx) · covered by the smoke test

## SIEM adapters

| Route | Purpose | Who |
|---|---|---|
| [`GET /siem/connections`](#get-siemconnections) | The SIEM connections with what each one can do (capabilities with their reason). | viewer, engineer, soc_lead, admin |

### GET /siem/connections

The SIEM connections with what each one can do (capabilities with their reason).

- **Handler:** [`SiemController.connections`](../../server/src/siem/siem.controller.ts#L13)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** returns only the user's customers
- **Returns:** 200 { connections: [{ id, name, siem, customer, status, capabilities: { … } }] }
- **Used by:** [Connect.tsx](../../web/src/app/pages/Connect.tsx)

## Splunk configuration

| Route | Purpose | Who |
|---|---|---|
| [`POST /server-files/:id/evidence`](#post-server-filesidevidence) | Save an excerpt of a server file as evidence on a situation. OpsX reads the file again itself. | engineer, soc_lead, admin |
| [`GET /splunk/config/:id`](#get-splunkconfigid) | One Splunk's configuration access: its reader, scope, roles and last check. | viewer, engineer, soc_lead, admin |
| [`DELETE /splunk/config/:id/access`](#delete-splunkconfigidaccess) | Remove configuration access to a Splunk from OpsX. | admin |
| [`PUT /splunk/config/:id/access`](#put-splunkconfigidaccess) | Choose the reader and apply connections and the roles that may read or edit. | admin |
| [`GET /splunk/config/:id/changes`](#get-splunkconfigidchanges) | Configuration changes on this Splunk (newest first), with whether each can be rolled back now. | engineer, soc_lead, admin |
| [`POST /splunk/config/:id/changes/:opId/rollback`](#post-splunkconfigidchangesopidrollback) | Requests putting the backup of one applied change back (only if the file still has what OpsX wrote). | engineer, soc_lead, admin |
| [`POST /splunk/config/:id/check`](#post-splunkconfigidcheck) | Asks the reader what it sees (SPLUNK_HOME, version, which locations exist). Admins, or roles that may view. | engineer, soc_lead, admin |
| [`GET /splunk/config/:id/drafts`](#get-splunkconfigiddrafts) | The drafts of configuration changes for one Splunk. | engineer, soc_lead, admin |
| [`POST /splunk/config/:id/drafts`](#post-splunkconfigiddrafts) | Starts a draft from what the server has now (OpsX reads it itself; the browser's copy is never trusted). | engineer, soc_lead, admin |
| [`DELETE /splunk/config/:id/drafts/:draftId`](#delete-splunkconfigiddraftsdraftid) | Discard a draft. | engineer, soc_lead, admin |
| [`GET /splunk/config/:id/drafts/:draftId`](#get-splunkconfigiddraftsdraftid) | One draft with the file it is based on. | engineer, soc_lead, admin |
| [`PUT /splunk/config/:id/drafts/:draftId`](#put-splunkconfigiddraftsdraftid) | Save a draft. A draft that holds a secret is refused. | engineer, soc_lead, admin |
| [`POST /splunk/config/:id/drafts/:draftId/request`](#post-splunkconfigiddraftsdraftidrequest) | Turns a draft into an operation (approval → operator → read back). | engineer, soc_lead, admin |
| [`POST /splunk/config/:id/drafts/:draftId/validate`](#post-splunkconfigiddraftsdraftidvalidate) | Everything an engineer needs before requesting: lint, whether the file moved, btool check today, the diff, the policy. | engineer, soc_lead, admin |
| [`GET /splunk/config/:id/effective`](#get-splunkconfigideffective) | The four layers for one .conf name (optionally one stanza, one app context). | engineer, soc_lead, admin |
| [`POST /splunk/config/:id/evidence`](#post-splunkconfigidevidence) | Save a configuration excerpt, an effective view or log lines as evidence. OpsX reads them again itself. | engineer, soc_lead, admin |
| [`GET /splunk/config/:id/explain`](#get-splunkconfigidexplain) | What a setting means, from that server's own Splunk spec file (etc/system/README/&lt;conf>.conf.spec). | engineer, soc_lead, admin |
| [`GET /splunk/config/:id/file`](#get-splunkconfigidfile) | A window of one readable file (secrets already hidden on the server). Logs default to their end. | engineer, soc_lead, admin |
| [`GET /splunk/config/:id/find`](#get-splunkconfigidfind) | Files and folders whose path contains the text (bounded: 300 hits, 20 s on the server). | engineer, soc_lead, admin |
| [`GET /splunk/config/:id/list`](#get-splunkconfigidlist) | One folder's entries (names, sizes, times, permissions, whether OpsX may open each). Cached 30 s. | engineer, soc_lead, admin |
| [`GET /splunk/config/targets`](#get-splunkconfigtargets) | Every Splunk, with whether configuration access is set up and whether your role may view it. | viewer, engineer, soc_lead, admin |

### POST /server-files/:id/evidence

Save an excerpt of a server file as evidence on a situation. OpsX reads the file again itself.

- **Handler:** [`ConfigEvidenceController.server`](../../server/src/splunk-config/evidence.controller.ts#L129)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `situationId`, `note` (text { optional: true, max: 1000 }), `path`
- **Returns:** 201 { id, capturedAt, situation: { id, title } }
- **Errors:** 400 “Binary files can't be saved as evidence.”, “Invalid id.”, “Pick a file.”, “Those lines aren't in the file (as read now).” · 404 “No such investigation.”
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /splunk/config/:id

One Splunk's configuration access: its reader, scope, roles and last check.

- **Handler:** [`SplunkConfigController.summary`](../../server/src/splunk-config/config.controller.ts#L126)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { configured, splunk: { id, name, customer, shared }, server: { id, name, address, instanceId }, connection: { id, name, kind, document }, environment, viewRoles: [string], editRoles: [string], applier: { id, name, kind, document } \\| null, enabled, canView, canEdit, info, infoAt } or { configured, cloud, splunk: { id, name } } or { configured, canView, splunk: { id, name, customer, shared }, environment }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [config-hints.ts](../../web/src/app/config-hints.ts), [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx)

### DELETE /splunk/config/:id/access

Remove configuration access to a Splunk from OpsX.

- **Handler:** [`SplunkConfigController.removeAccess`](../../server/src/splunk-config/config.controller.ts#L211)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { removed }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### PUT /splunk/config/:id/access

Choose the reader and apply connections and the roles that may read or edit.

- **Handler:** [`SplunkConfigController.setAccess`](../../server/src/splunk-config/config.controller.ts#L141)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `serverId`, `connectionId`, `environment` (oneOf ENVIRONMENTS), `viewRoles`, `editRoles`, `applierConnectionId`, `enabled`
- **Returns:** 200 { configured, splunk: { id, name, customer, shared }, server: { id, name, address, instanceId }, connection: { id, name, kind, document }, environment, viewRoles: [string], editRoles: [string], applier: { id, name, kind, document } \\| null, enabled, canView, canEdit, info, infoAt } or { configured, cloud, splunk: { id, name } } or { configured, canView, splunk: { id, name, customer, shared }, environment }
- **Errors:** 400 “A role that may propose changes must also be allowed to view.”, “Edit roles are engineer, soc_lead, admin.”, “Invalid id.”, “Pick a registered server (Settings › Automation access).”, “Pick the apply connection.”, … · 404 · 409 “A configuration change on this Splunk is still open; wait for it or cancel it before moving the server, apply channel or environment.”
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /splunk/config/:id/changes

Configuration changes on this Splunk (newest first), with whether each can be rolled back now.

- **Handler:** [`SplunkConfigChangeController.changes`](../../server/src/splunk-config/config-change.controller.ts#L297)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { canEdit, changes: [{ note, btoolNew: [any], canRollback, id, number, action, status, risk, requested_at, finished_at, error, requester, requested_by, path, approvals, approvals_needed, overridden, rolled_back_by }] }
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### POST /splunk/config/:id/changes/:opId/rollback

Requests putting the backup of one applied change back (only if the file still has what OpsX wrote).

- **Handler:** [`SplunkConfigChangeController.rollback`](../../server/src/splunk-config/config-change.controller.ts#L330)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `opId`
- **Body:** `idempotencyKey`, `changeRef`, `note` (text { optional: true, max: 1000 })
- **Returns:** 201 { id, number, status }
- **Errors:** 400 “Invalid id.”, “Only a change that succeeded can be rolled back.”, “Operations are paused by an admin. Nothing new can be requested.”, “This change has no recorded before/after state to roll back to.” · 403 “Your role can't propose changes on …. An admin allows roles in Configuration › Access.” · 404 “No such configuration change on this Splunk.” · 409 “A rollback of this change was already requested.”, “Editing isn't set up for this Splunk: an admin picks an apply channel in Configuration › Access.”, “Operation … on this Splunk is still open; wait for it or cancel it.”, “The file changed after this change was applied, so OpsX won't put the old version back over it. Edit it as a new change instead.”, “This request key is already used.”
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### POST /splunk/config/:id/check

Asks the reader what it sees (SPLUNK_HOME, version, which locations exist). Admins, or roles that may view.

- **Handler:** [`SplunkConfigController.check`](../../server/src/splunk-config/config.controller.ts#L223)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { info, infoAt }
- **Errors:** 400 “Invalid id.” · 403 · 404 “Configuration access isn't set up for this Splunk.” · 409 · 502 “The channel answered, but not as the OpsX configuration reader.”
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /splunk/config/:id/drafts

The drafts of configuration changes for one Splunk.

- **Handler:** [`SplunkConfigChangeController.drafts`](../../server/src/splunk-config/config-change.controller.ts#L118)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { canEdit, drafts: [{ mine, added, removed, id, splunk_connection_id, path, base_sha, note, status, operation_id, created_by, author, created_at, updated_at, op_status, op_number }] }
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### POST /splunk/config/:id/drafts

Starts a draft from what the server has now (OpsX reads it itself; the browser's copy is never trusted).

- **Handler:** [`SplunkConfigChangeController.start`](../../server/src/splunk-config/config-change.controller.ts#L139)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `path`
- **Returns:** 201 { mine, canEdit, id, splunk_connection_id, path, base_sha, base_text, content, note, status, operation_id, created_by, author, created_at, updated_at, op_status, op_number }
- **Errors:** 400 “Invalid id.” · 403 “Your role can't propose changes on …. An admin allows roles in Configuration › Access.” · 404 “No such draft.” · 409 “Editing isn't set up for this Splunk: an admin picks an apply channel in Configuration › Access.”
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### DELETE /splunk/config/:id/drafts/:draftId

Discard a draft.

- **Handler:** [`SplunkConfigChangeController.discard`](../../server/src/splunk-config/config-change.controller.ts#L182)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `draftId`
- **Returns:** 200 { discarded }
- **Errors:** 400 “Invalid id.” · 403 “Only the author (or a SOC lead or admin) discards a draft.” · 404 “No such draft.” · 409 “Only an open draft can be discarded; a requested change is cancelled in its operation.”
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### GET /splunk/config/:id/drafts/:draftId

One draft with the file it is based on.

- **Handler:** [`SplunkConfigChangeController.draft`](../../server/src/splunk-config/config-change.controller.ts#L130)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `draftId`
- **Returns:** 200 { mine, canEdit, id, splunk_connection_id, path, base_sha, base_text, content, note, status, operation_id, created_by, author, created_at, updated_at, op_status, op_number }
- **Errors:** 400 “Invalid id.” · 404 “No such draft.”
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### PUT /splunk/config/:id/drafts/:draftId

Save a draft. A draft that holds a secret is refused.

- **Handler:** [`SplunkConfigChangeController.save`](../../server/src/splunk-config/config-change.controller.ts#L164)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `draftId`
- **Body:** `content`, `note` (text { optional: true, max: 1000 })
- **Returns:** 200 { added, removed, saved, updated_at }
- **Errors:** 400 “Invalid id.”, “Line …: passwords, keys and tokens can't be saved in OpsX. Remove the value and set it on the server.”, “The file is larger than 512 KB.” · 403 “Only the author edits a draft.”, “Your role can't propose changes on …. An admin allows roles in Configuration › Access.” · 404 “No such draft.” · 409 “Editing isn't set up for this Splunk: an admin picks an apply channel in Configuration › Access.”, “This draft was already requested or discarded.”
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### POST /splunk/config/:id/drafts/:draftId/request

Turns a draft into an operation (approval → operator → read back).

- **Handler:** [`SplunkConfigChangeController.request`](../../server/src/splunk-config/config-change.controller.ts#L245)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `draftId`
- **Body:** `idempotencyKey`, `changeRef`, `note` (text { optional: true, max: 1000 })
- **Returns:** 201 { id, number, status }
- **Errors:** 400 “Invalid id.”, “Operations are paused by an admin. Nothing new can be requested.”, “The linked change request doesn't exist.” · 403 “Only the author requests a draft.”, “Your role can't propose changes on …. An admin allows roles in Configuration › Access.” · 404 “No such draft.” · 409 “Editing isn't set up for this Splunk: an admin picks an apply channel in Configuration › Access.”, “Operation … on this Splunk is still open; wait for it or cancel it.”, “This draft was already requested or discarded.”, “This request key is already used.”
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### POST /splunk/config/:id/drafts/:draftId/validate

Everything an engineer needs before requesting: lint, whether the file moved, btool check today, the diff, the policy.

- **Handler:** [`SplunkConfigChangeController.validate`](../../server/src/splunk-config/config-change.controller.ts#L196)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `draftId`
- **Returns:** 201 { path, newFile, stale, currentSha, lint: { errors: [string], warnings: [{ … }] }, check, diff, risk, environment, needsChange, policy: { decision, approvals, rule, reason }, problems: [string], restartNote }
- **Errors:** 400 “Invalid id.” · 404 “No such draft.”
- **Used by:** [SplunkConfigEdit.tsx](../../web/src/app/pages/SplunkConfigEdit.tsx)

### GET /splunk/config/:id/effective

The four layers for one .conf name (optionally one stanza, one app context): Effective (btool --debug, each setting with its source file), On disk facts (each source file's change time), Splunk reports (REST, for one stanza) and Pending (files changed after splunkd's last start; Splunk's own restart messages).

- **Handler:** [`SplunkConfigController.effective`](../../server/src/splunk-config/config.controller.ts#L363)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `conf`, `stanza`, `app`
- **Returns:** 200 { conf, stanza, app, partial, hidden, btool: { exit, stderr }, stanzas: [{ name, file, layer: { … }, settings: [object], count }], files: [{ path, mtime, size, error }], filesError, splunkStartedAt, restOk, splunkVersion, splunkHealth, service, changedSinceStart: [string], restartMessages: [string], messagesError, reported: { context, error } \\| null }
- **Errors:** 400 “Give a .conf name like inputs or props.”, “Invalid id.”, “Not a valid app name.”, “Not a valid stanza name.” · 403 “Your role can't view …'s configuration. An admin allows roles in Configuration › Access.” · 404 “Configuration access isn't set up for this Splunk.” · 409 “Configuration access to this Splunk is switched off by an admin.” · 502
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### POST /splunk/config/:id/evidence

Save a configuration excerpt, an effective view or log lines as evidence. OpsX reads them again itself.

- **Handler:** [`ConfigEvidenceController.splunk`](../../server/src/splunk-config/evidence.controller.ts#L56)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `situationId`, `note` (text { optional: true, max: 1000 }), `effective`, `log`, `path`
- **Returns:** 201 { id, capturedAt, situation: { id, title } }
- **Errors:** 400 “Binary files can't be saved as evidence.”, “Give a .conf name.”, “Invalid id.”, “No recent line in … from the components that act on ….conf` : "it"}; nothing to save.”, “Not a valid app name.”, … · 404 “No such investigation.”
- **Used by:** [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx), [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /splunk/config/:id/explain

What a setting means, from that server's own Splunk spec file (etc/system/README/<conf>.conf.spec). Read once per Splunk and .conf (in windows that fit the channel) and kept for 6 hours. No spec entry = "no explanation", never a guess.

- **Handler:** [`SplunkConfigController.explainSetting`](../../server/src/splunk-config/config.controller.ts#L328)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `conf`, `key`, `stanza`
- **Returns:** 200 { conf, key, stanza, entries: [object], source, note } or { conf, key, stanza, entries: [{ stanza, key, type, text, default }], source, note }
- **Errors:** 400 “Give a .conf name like inputs or props.”, “Give one setting name.”, “Invalid id.” · 403 “Your role can't view …'s configuration. An admin allows roles in Configuration › Access.” · 404 “Configuration access isn't set up for this Splunk.” · 409 “Configuration access to this Splunk is switched off by an admin.” · 502
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /splunk/config/:id/file

A window of one readable file (secrets already hidden on the server). Logs default to their end.

- **Handler:** [`SplunkConfigController.file`](../../server/src/splunk-config/config.controller.ts#L270)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `path`, `offset`, `from`
- **Returns:** 200 { edit: { editable, why, canEdit, draft: { … } \\| null } }
- **Errors:** 400 “Bad offset.”, “Invalid id.”, “Pick a file.” · 403 “Your role can't view …'s configuration. An admin allows roles in Configuration › Access.” · 404 “Configuration access isn't set up for this Splunk.” · 409 “Configuration access to this Splunk is switched off by an admin.” · 502
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /splunk/config/:id/find

Files and folders whose path contains the text (bounded: 300 hits, 20 s on the server).

- **Handler:** [`SplunkConfigController.find`](../../server/src/splunk-config/config.controller.ts#L307)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `q`
- **Returns:** 200 object
- **Errors:** 400 “Invalid id.”, “Search needs 2–100 characters.” · 403 “Your role can't view …'s configuration. An admin allows roles in Configuration › Access.” · 404 “Configuration access isn't set up for this Splunk.” · 409 “Configuration access to this Splunk is switched off by an admin.” · 502
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /splunk/config/:id/list

One folder's entries (names, sizes, times, permissions, whether OpsX may open each). Cached 30 s.

- **Handler:** [`SplunkConfigController.list`](../../server/src/splunk-config/config.controller.ts#L245)
- **Who:** engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Query:** `path`, `fresh`
- **Returns:** 200 { cachedAt } or { cachedAt }
- **Errors:** 400 “Invalid id.” · 403 “Your role can't view …'s configuration. An admin allows roles in Configuration › Access.” · 404 “Configuration access isn't set up for this Splunk.” · 409 “Configuration access to this Splunk is switched off by an admin.” · 502
- **Used by:** [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

### GET /splunk/config/targets

Every Splunk, with whether configuration access is set up and whether your role may view it.

- **Handler:** [`SplunkConfigController.targets`](../../server/src/splunk-config/config.controller.ts#L97)
- **Who:** viewer, engineer, soc_lead, admin · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { targets: [{ id, name, customer, status, cloud, configured, environment, server, version, serverId, instanceId, enabled, viewRoles: [string], canView }] }
- **Used by:** [ConfigLinks.tsx](../../web/src/app/pages/ConfigLinks.tsx), [ServerWorkspace.tsx](../../web/src/app/pages/ServerWorkspace.tsx), [Splunk.tsx](../../web/src/app/pages/Splunk.tsx), [SplunkConfig.tsx](../../web/src/app/pages/SplunkConfig.tsx)

## Workflow Studio

| Route | Purpose | Who |
|---|---|---|
| [`GET /workflow-activity`](#get-workflow-activity) | Workflow runs, newest first. | admin, soc_lead, engineer |
| [`GET /workflow-approvals`](#get-workflow-approvals) | Approvals that workflows wait for, and the decided ones. | any signed-in user |
| [`POST /workflow-approvals/:id/decide`](#post-workflow-approvalsiddecide) | Approve or reject a waiting workflow step. Nobody approves a run they started. | admin, soc_lead |
| [`POST /workflow-approvals/run/:runId/decide`](#post-workflow-approvalsrunruniddecide) | Every pending request of one run at once (a For each over many servers asks once per server). | admin, soc_lead |
| [`GET /workflow-runs/:id`](#get-workflow-runsid) | One run with every step's input, output and timing. | any signed-in user |
| [`POST /workflow-runs/:id/cancel`](#post-workflow-runsidcancel) | Stop a run. | admin, soc_lead, engineer |
| [`GET /workflows`](#get-workflows) | The workflows with their status and last run. | any signed-in user |
| [`POST /workflows`](#post-workflows) | Create a workflow as a draft. | admin, soc_lead, engineer |
| [`DELETE /workflows/:id`](#delete-workflowsid) | Delete a workflow and stop its runs. Its history stays. | admin, soc_lead |
| [`GET /workflows/:id`](#get-workflowsid) | One workflow with its draft and published version. | any signed-in user |
| [`PUT /workflows/:id`](#put-workflowsid) | Saves the draft. Problems are returned, not refused: a draft may be unfinished. Publishing refuses them. | admin, soc_lead, engineer |
| [`POST /workflows/:id/duplicate`](#post-workflowsidduplicate) | Copy a workflow as a new draft. | admin, soc_lead, engineer |
| [`POST /workflows/:id/publish`](#post-workflowsidpublish) | A new immutable version from the current draft. Existing runs keep their own copy, so nothing they show changes. | admin, soc_lead |
| [`POST /workflows/:id/restore/:version`](#post-workflowsidrestoreversion) | Put an earlier version back as the draft. | admin, soc_lead |
| [`GET /workflows/:id/runs`](#get-workflowsidruns) | One workflow's runs. | any signed-in user |
| [`POST /workflows/:id/runs`](#post-workflowsidruns) | Queues a run. dry_run: checks everything, reads nothing. test. | admin, soc_lead, engineer |
| [`POST /workflows/:id/status`](#post-workflowsidstatus) | Switch a published workflow on or off. Off also stops its runs. | admin, soc_lead |
| [`GET /workflows/:id/versions/:version`](#get-workflowsidversionsversion) | One published version of a workflow. | any signed-in user |
| [`GET /workflows/catalog`](#get-workflowscatalog) | The node types with their inputs, outputs, class and role. | any signed-in user |
| [`GET /workflows/settings`](#get-workflowssettings) | The limits and switches of Workflow Studio. Set through the API; no page shows them. | any signed-in user |
| [`PUT /workflows/settings`](#put-workflowssettings) | Change the limits, or switch off workflows, remote commands or code nodes. | admin |
| [`GET /workflows/targets`](#get-workflowstargets) | The resources a workflow can run on. | any signed-in user |
| [`POST /workflows/targets/preview`](#post-workflowstargetspreview) | Which resources a target rule selects now. | any signed-in user |

### GET /workflow-activity

Workflow runs, newest first.

- **Handler:** [`WorkflowActivityController.list`](../../server/src/workflows/approvals.controller.ts#L142)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Query:** `kind`, `days`
- **Returns:** 200 [object]
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### GET /workflow-approvals

Approvals that workflows wait for, and the decided ones.

- **Handler:** [`WorkflowApprovalsController.list`](../../server/src/workflows/approvals.controller.ts#L28)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `status`
- **Returns:** 200 [object]
- **Used by:** [AppShell.tsx](../../web/src/app/AppShell.tsx), [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /workflow-approvals/:id/decide

Approve or reject a waiting workflow step. Nobody approves a run they started.

- **Handler:** [`WorkflowApprovalsController.decide`](../../server/src/workflows/approvals.controller.ts#L49)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `decision` (oneOf ["approve", "reject"] as const), `note` (text { optional: true, max: 1000 })
- **Returns:** 201 { ok, resumed }
- **Errors:** 400 “Already ….”, “Invalid id.”, “Say why you reject it (note).” · 403 “You started this run; another SOC lead or admin decides.” · 404
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### POST /workflow-approvals/run/:runId/decide

Every pending request of one run at once (a For each over many servers asks once per server).

- **Handler:** [`WorkflowApprovalsController.decideRun`](../../server/src/workflows/approvals.controller.ts#L97)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `runId`
- **Body:** `decision` (oneOf ["approve", "reject"] as const), `note` (text { optional: true, max: 1000 })
- **Returns:** 201 { ok, decided, resumed }
- **Errors:** 400 “Invalid id.”, “Say why you reject it (note).” · 403 “You started this run; another SOC lead or admin decides.” · 404
- **Used by:** [Automation.tsx](../../web/src/app/pages/Automation.tsx)

### GET /workflow-runs/:id

One run with every step's input, output and timing.

- **Handler:** [`WorkflowRunsController.get`](../../server/src/workflows/workflows.controller.ts#L596)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { steps: [object], findings: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [WorkflowParts.tsx](../../web/src/pages/WorkflowParts.tsx), [WorkflowStudio.tsx](../../web/src/pages/WorkflowStudio.tsx)

### POST /workflow-runs/:id/cancel

Stop a run.

- **Handler:** [`WorkflowRunsController.cancel`](../../server/src/workflows/workflows.controller.ts#L617)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.”
- **Used by:** [WorkflowParts.tsx](../../web/src/pages/WorkflowParts.tsx)

### GET /workflows

The workflows with their status and last run.

- **Handler:** [`WorkflowsController.list`](../../server/src/workflows/workflows.controller.ts#L220)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 [object]
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Workflows.tsx](../../web/src/app/pages/Workflows.tsx), [main.tsx](../../web/src/main.tsx)

### POST /workflows

Create a workflow as a draft.

- **Handler:** [`WorkflowsController.create`](../../server/src/workflows/workflows.controller.ts#L235)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Body:** `name` (text { max: 120 }), `definition`, `description` (text { optional: true, max: 2000 }), `folder` (text { optional: true, max: 60 })
- **Returns:** 201 { id } \\| null
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [Workflows.tsx](../../web/src/app/pages/Workflows.tsx), [main.tsx](../../web/src/main.tsx)

### DELETE /workflows/:id

Delete a workflow and stop its runs. Its history stays.

- **Handler:** [`WorkflowsController.remove`](../../server/src/workflows/workflows.controller.ts#L362)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { ok }
- **Errors:** 400 “Invalid id.”
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [Automation.tsx](../../web/src/app/pages/Automation.tsx), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx) · covered by the smoke test

### GET /workflows/:id

One workflow with its draft and published version.

- **Handler:** [`WorkflowsController.get`](../../server/src/workflows/workflows.controller.ts#L271)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 { problems: [{ node, message }], versions: [object] }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [Automation.tsx](../../web/src/app/pages/Automation.tsx), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx) · covered by the smoke test

### PUT /workflows/:id

Saves the draft. Problems are returned, not refused: a draft may be unfinished. Publishing refuses them.

- **Handler:** [`WorkflowsController.save`](../../server/src/workflows/workflows.controller.ts#L302)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `definition`, `name` (text { optional: true, max: 120 }), `description` (text { optional: true, max: 2000 }), `folder` (text { optional: true, max: 60 })
- **Returns:** 200 { ok, problems: [{ node, message }] }
- **Errors:** 400 “Choose at least one target.”, “Choose exactly one target.”, “Invalid id.”, “Unknown target mode.”, “Unknown target type.” · 404
- **Used by:** [nav.ts](../../web/src/app/nav.ts), [AccessHub.tsx](../../web/src/app/pages/AccessHub.tsx), [Automation.tsx](../../web/src/app/pages/Automation.tsx), [ChangeHistory.tsx](../../web/src/app/pages/ChangeHistory.tsx) · covered by the smoke test

### POST /workflows/:id/duplicate

Copy a workflow as a new draft.

- **Handler:** [`WorkflowsController.duplicate`](../../server/src/workflows/workflows.controller.ts#L328)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 201 { id } \\| null
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [Workflows.tsx](../../web/src/app/pages/Workflows.tsx)

### POST /workflows/:id/publish

A new immutable version from the current draft. Existing runs keep their own copy, so nothing they show changes.

- **Handler:** [`WorkflowsController.publish`](../../server/src/workflows/workflows.controller.ts#L384)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `note` (text { optional: true, max: 500 })
- **Returns:** 201 { version }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [WorkflowStudio.tsx](../../web/src/pages/WorkflowStudio.tsx)

### POST /workflows/:id/restore/:version

Put an earlier version back as the draft.

- **Handler:** [`WorkflowsController.restore`](../../server/src/workflows/workflows.controller.ts#L437)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `version`
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** [WorkflowStudio.tsx](../../web/src/pages/WorkflowStudio.tsx)

### GET /workflows/:id/runs

One workflow's runs.

- **Handler:** [`WorkflowsController.runs`](../../server/src/workflows/workflows.controller.ts#L582)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Returns:** 200 [object]
- **Errors:** 400 “Invalid id.”
- **Used by:** [WorkflowParts.tsx](../../web/src/pages/WorkflowParts.tsx)

### POST /workflows/:id/runs

Queues a run. dry_run: checks everything, reads nothing. test: runs the draft, reads real data, skips internal effects (findings, messages). run: the published version, everything. Target and parameter overrides apply to this run only and are stored on the run, never on the workflow.

- **Handler:** [`WorkflowsController.run`](../../server/src/workflows/workflows.controller.ts#L501)
- **Who:** admin, soc_lead, engineer · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `mode` (oneOf ["dry_run", "test", "run"] as const), `version`, `targets`, `params`
- **Returns:** 201 { id, number } \\| null
- **Errors:** 400 “Choose at least one target.”, “Choose exactly one target.”, “Custom workflows are switched off by an admin.”, “Invalid id.”, “No target matches. Nothing to run.”, … · 404
- **Used by:** [WorkflowParts.tsx](../../web/src/pages/WorkflowParts.tsx)

### POST /workflows/:id/status

Switch a published workflow on or off. Off also stops its runs.

- **Handler:** [`WorkflowsController.setStatus`](../../server/src/workflows/workflows.controller.ts#L464)
- **Who:** admin, soc_lead · **Scope:** refused to accounts limited to some customers
- **Path:** `id`
- **Body:** `status` (oneOf ["active", "disabled"] as const)
- **Returns:** 201 { ok }
- **Errors:** 400 “Invalid id.”, “Publish a version first.” · 404
- **Used by:** [WorkflowStudio.tsx](../../web/src/pages/WorkflowStudio.tsx)

### GET /workflows/:id/versions/:version

One published version of a workflow.

- **Handler:** [`WorkflowsController.version`](../../server/src/workflows/workflows.controller.ts#L290)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Path:** `id`, `version`
- **Returns:** 200 object
- **Errors:** 400 “Invalid id.” · 404
- **Used by:** API only

### GET /workflows/catalog

The node types with their inputs, outputs, class and role.

- **Handler:** [`WorkflowsController.catalog`](../../server/src/workflows/workflows.controller.ts#L93)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { nodes: [{ key, type, version, title, category, class, description, fields: [object], ports: [string], targets: [string], retrySafe } or { key, type, version, title, category, class, description, fields: [object], ports: [string], targets: [object], retrySafe, preset: { … } }], targetTypes: [{ type, label }], connections: [object], enabled, remoteCommands, limits: { maxRuns, maxParallelTargets, maxTargets, maxOutputBytes, nodeTimeoutSec, runTimeoutSec, splunkConcurrency, splunkMaxResults, splunkMaxSeconds, splunkMaxWindowHours, retentionDays, execTimeoutSec, execMaxOutputBytes, execConcurrency, approvalHours } }
- **Used by:** [Workflows.tsx](../../web/src/app/pages/Workflows.tsx) · covered by the smoke test

### GET /workflows/settings

The limits and switches of Workflow Studio. Set through the API; no page shows them.

- **Handler:** [`WorkflowsController.settings`](../../server/src/workflows/workflows.controller.ts#L157)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Returns:** 200 { enabled, remoteCommands, codeNodes, limits: { maxRuns, maxParallelTargets, maxTargets, maxOutputBytes, nodeTimeoutSec, runTimeoutSec, splunkConcurrency, splunkMaxResults, splunkMaxSeconds, splunkMaxWindowHours, retentionDays, execTimeoutSec, execMaxOutputBytes, execConcurrency, approvalHours } }
- **Used by:** API only

### PUT /workflows/settings

Change the limits, or switch off workflows, remote commands or code nodes.

- **Handler:** [`WorkflowsController.saveSettings`](../../server/src/workflows/workflows.controller.ts#L164)
- **Who:** admin · **Scope:** refused to accounts limited to some customers
- **Body:** `limits`, `enabled`, `remoteCommands`, `codeNodes`
- **Returns:** 200 { enabled, remoteCommands, codeNodes, limits: { maxRuns, maxParallelTargets, maxTargets, maxOutputBytes, nodeTimeoutSec, runTimeoutSec, splunkConcurrency, splunkMaxResults, splunkMaxSeconds, splunkMaxWindowHours, retentionDays, execTimeoutSec, execMaxOutputBytes, execConcurrency, approvalHours } }
- **Errors:** 400 “… must be … to ….”
- **Used by:** API only

### GET /workflows/targets

The resources a workflow can run on.

- **Handler:** [`WorkflowsController.targets`](../../server/src/workflows/workflows.controller.ts#L142)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Query:** `type`
- **Returns:** 200 [{ capabilities: [{ key, available, why }], key, type, name, customerId, customerName, attrs }]
- **Errors:** 400 “Unknown target type.”
- **Used by:** [WorkflowParts.tsx](../../web/src/pages/WorkflowParts.tsx)

### POST /workflows/targets/preview

Which resources a target rule selects now.

- **Handler:** [`WorkflowsController.preview`](../../server/src/workflows/workflows.controller.ts#L150)
- **Who:** any signed-in user · **Scope:** refused to accounts limited to some customers
- **Body:** `spec`
- **Returns:** 201 { targets: [{ capabilities: [object], key, type, name, customerId, customerName, attrs }], note }
- **Errors:** 400 “Choose at least one target.”, “Choose exactly one target.”, “Invalid id.”, “Unknown target mode.”, “Unknown target type.”
- **Used by:** [WorkflowParts.tsx](../../web/src/pages/WorkflowParts.tsx)