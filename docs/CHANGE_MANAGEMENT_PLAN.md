# Change Management: review and improvement plan (proposal, 2026-11-08)

Status: **built 2026-11-08 (C1–C6), C7 2026-11-09 (§7)**; notes in `docs/progress/2026-11-08-change-management-*.md`. Owner decisions:
alert muting only when chosen, scoped to checks and the window; approvers are OpsX users; attachments ≤ 10 MB; retention
365 / 90 days; email works once OpsX has a manager-reachable HTTPS address.

Original status: proposal. Owner request 2026-11-08: turn Change Approval into a Change Management
workspace engineers really use to get their manager's authorization, for a current problem, a past problem or planned
maintenance. Keep everything that works.

## 1. What exists today (keep)

Code: `server/src/assurance/changes.controller.ts`, `web/src/pages/Changes.tsx`, tables `change_requests` and
`maintenance_windows` (migrations `202610291200`, `202610291500`).

| Works today | Keep as is |
|---|---|
| Request with number `CHG-NNN`, title, reason, customer, optional linked issue | ✓ (all old rows stay readable) |
| One asset: a **Splunk connection** or a **customer**; change type from a fixed list of 8; risk low / medium / high; window start + minutes; chosen approver; steps; rollback | ✓, extended |
| **Evidence report written by OpsX** at request time (why / impact / during the window / proof) from the asset's open issues | ✓, becomes one kind of evidence |
| **Separation of duties**: the requester can't decide; decisions run in a transaction with a row lock, so two decisions can't both win | ✓, reused by every channel |
| Approve / Reject (note) / **Request changes** (note) → Resubmit | ✓ |
| **Approval opens a maintenance window**: alerts for the asset pause, evidence keeps being recorded | ✓ |
| Done (note); "verified" = done and the linked issue recovered (3 healthy checks) | ✓, generalised (§3 C4) |
| Every action audited; links from issues, investigations, playbooks, server pages, the allowance editor; Ctrl+K search | ✓ (old `/changes/new?issueId=…` links keep working) |

## 2. Gaps against the request

1. **Placement:** a tab under Issues & Investigations; the same page also holds baseline proposals (a different job).
2. **Targets:** only Splunk connections and customers, one at a time. No servers, hosts, indexes, AWS instances or
   catalog services, although OpsX already knows them (the Workflow Studio target registry, `servers`, AWS inventory,
   approved baselines, service catalog).
3. **Evidence:** only the asset's *open* issues at request time. No past issue, no time range, no attachments, no
   comments. A healthy server can't carry the proof of last week's outage.
4. **Proposal fields:** no "what will change", no engineer-written expected impact, no verification plan; window is
   start + minutes only.
5. **Lifecycle:** no Draft, Cancelled, Implemented vs Verified, Verification failed or Closed as separate states.
   "Verified" exists only when an issue is linked.
6. **Channels:** OpsX only. OpsX has **no email sender** yet (the `email` connection kind exists, nothing sends), and
   Slack is used only for situations.
7. **History:** a list of the last 200; no search, no filters, no retention setting.

## 3. Plan (each step shippable on its own, old data migrated, nothing rebuilt that works)

### C1 · Workspace and lifecycle
- New main navigation entry **Change Management** (`/changes`) with four sections: **New change request**,
  **Pending approvals**, **Approved & scheduled**, **Change history**. Old URLs keep working.
- Baseline proposals move to their own home, Setup › Technical Baselines (the Change page keeps a one-line link
  while any are pending).
- Lifecycle enforced on the server (a transition table, refused otherwise):
  `Draft → Submitted → Approved | Rejected | Returned for changes (→ Submitted)`;
  `Approved → Scheduled` (window in the future) `→ Implemented` (engineer records what was done)
  `→ Verified | Verification failed (→ Implemented again, or Closed)`; `→ Closed`. **Cancelled** from Draft,
  Submitted, Returned, Approved, Scheduled. Approval never executes anything (ADR-0009).
- Every transition, decision and comment is one row in `change_events` (who, when, from → to, note): the timeline.
- Old rows map without loss: `requested` → Submitted, `changes_requested` → Returned, `approved` → Approved /
  Scheduled, `rejected` → Rejected, `done` → Implemented, or Verified when its linked issue recovered.

### C2 · What and where (the request form)
- **Targets, several per request**, picked from what OpsX knows: customer → environment → resources (Splunk
  environments, servers, hosts, indexes, AWS instances, catalog services, customer). Each target is stored with a
  snapshot of its name and state when picked (`change_targets`), so later renames don't rewrite history.
- **Proposal**: type (list + "Other"), what will change, why it is needed, expected impact, risk, maintenance window
  (start and end), execution plan, verification plan, rollback (optional when not applicable). A guided form in a few
  sections with a preview of the email / approval view; save as Draft at any time.

### C3 · Evidence (optional, frozen when attached)
- Kinds: **an issue** (open or long closed: title, condition, explanation, opened / recovered, stored as it was),
  **a time range** for the chosen targets (what OpsX recorded then: conditions, gaps, first and last bad check,
  volume), **current state** (today's checks), **the OpsX report** (today's why / impact / during / proof),
  **comments**, **attachments** (files) and **links**.
- Each evidence item stores *when it was collected*, *the period it covers* and *the condition observed then*; it is
  never recalculated. History available: check results and issues are kept by OpsX (no pruning today); AWS metrics
  only 14 days; Splunk's own data per its retention.
- A request is valid with justification only, no evidence.

### C4 · Implementation and verification (no execution)
- After the work the engineer records what was done, when, the result, and any deviation from the plan.
- The verification plan picks conditions **OpsX can check**: the targets' checks healthy for N consecutive checks
  after the window, the linked issue recovered, the Connection Doctor passes, no new issue on the targets for X hours,
  a Workflow Studio run (diagnostic) completed OK. The worker evaluates them after Implemented → **Verified** or
  **Verification failed**, with the evidence it used.
- Conditions OpsX can't check are recorded as "confirmed by <person>", never shown as "Verified by OpsX". A change with
  no checkable condition can be Closed, not Verified.

### C5 · Approval channels (one central record)
- **In OpsX** always: Pending approvals for SOC leads and admins.
- **Slack** (when a Slack connection is configured): the request summary in a channel with a link to its decision page.
  No Slack buttons: interactive Slack needs OpsX reachable from the internet, which is out of scope.
- **Email** (new SMTP sender as an `email` connection: host, port, TLS, user, sealed password, from address): a
  professional HTML email (summary, targets, evidence highlights, impact, risk, window, plan) with **Approve**,
  **Request changes** and **Reject** buttons. Each button opens a focused decision page for that one request. The link
  carries a signed, single-use token bound to the request, its version and the approver, expiring (e.g. 72 h); **it
  grants nothing by itself**: the manager signs in to OpsX (password + MFA) as that approver, sees the request and
  confirms. The approver must be an OpsX user with the SOC lead or admin role; an address typed by hand must match one.
- All channels end in the same decision code (row lock, status check, request version): the second decision gets
  "already decided by X at T"; editing a request after sending makes old links invalid. Every send and decision is
  audited (channel included).

### C6 · History, search and retention
- Change history: search and filters (number, text, customer, target, type, status, requester, approver, date range),
  each change's full timeline, print / PDF and CSV export.
- Retention (admin setting): change requests, decisions, events and evidence **365 days** after closing (default);
  implementation notes, verification runs and send logs **90 days** (default, 60–365). Changes not closed are never
  removed. The audit log keeps its own retention.

**Order:** C1 + C2 together (the workspace and the form), then C3, C4, C6, and C5 last because email needs two
infrastructure decisions (§4). Slack can come with C1 if wanted.

## 4. Decisions for the owner

1. **Can managers reach OpsX?** Email decision links only work if the manager's device can open OpsX (HTTPS on a
   private address / VPN). Today OpsX is reached through an SSH tunnel. Without that, the email can carry the full
   request and a link that works only inside the network.
2. **SMTP account** to send from (company relay, Microsoft 365, other) and the sender address.
3. **Approvers must be OpsX users** (recommended: identity proven by password + MFA). The alternative, approval by
   any email address with a one-time code, proves only control of the mailbox.
4. **Attachments** stored inside OpsX (PostgreSQL, e.g. at most 10 MB per file; PDF, images, text, logs, CSV)?
5. **Retention defaults**: 365 days for change records, 90 days for execution logs: confirm or give the policy.
6. **Maintenance window**: keep "approval pauses alerts for the targets during the window" (today's behaviour)?

## 7. C7 · One process from request to history (built 2026-11-09)

Owner review 2026-11-09: evidence and email existed but only after a request was created and only for one approver.
Now one flow: **create → resources → evidence (now or past) → work and risk → recipients → preview → submit and
send → manager approves → implementation → verification → history.** Nothing was rebuilt; C3 evidence and C5 links
are reused.

- **Evidence in the form** (section 3). Evidence belongs to a saved request, so a new request is saved as a draft
  first ("Save as draft and add evidence"); the same evidence panel as on the request page.
  - Issues: search every issue OpsX recorded (title, host, index, customer, Splunk environment), this change's
    resources or everything, open / recovered / both, last 365 days. **Preview** shows what attaching freezes: opened,
    last seen, recovered, affected resources, check results while it was open (kept 30 days), cause, investigation
    (conclusion and steps), engineers' notes, situation. Attaching stores that snapshot with the time it was collected.
  - A past period: **Preview** first (nothing stored), then attach. Healthy today doesn't matter: the period's record is
    what is frozen.
- **Approval & notifications** (section 7; on the request page while it waits). Approver = an OpsX SOC lead or admin
  (unchanged rules). **Notify (To) and CC**: any addresses (at most 20 each, plain addresses only); they get the
  request to read with a link to it in OpsX (sign-in needed) and **no decision link and no rights**. **Send from**: the
  organization sender (default) or one of the user's own mailboxes. **Preview** renders the exact emails (approver and
  notified people) in a sandboxed frame. **Submit and send** submits, then sends: the approver's email with a fresh
  single-use link, one notification email (approver removed from To / CC). Recipients are not request content: saving
  them doesn't create a new version.
- **Delivery tracking**: every email is a row (`change_messages`): version, kind, sender, from, To, CC, result from the
  mail service or the error, sent by, and for approval emails whether the link was used or expired. "Accepted" = the
  mail service took it; OpsX can't see inboxes; bounces go to the sender's mailbox. Kept with the change record.
- **Personal mailboxes** (My account › Email accounts): Gmail or Microsoft 365 by OAuth 2.0 (code + PKCE, state
  single-use, bound to the user, 10 min). Scopes: Google `gmail.send` + `openid email`; Microsoft delegated
  `Mail.Send` + `User.Read` + `offline_access` (work / school accounts, tenant id or `organizations`). The refresh token
  is sealed; access tokens are never stored. A mailbox sends only for its owner. A refused refresh marks it
  "Reconnect". Admin › Email sign-in holds the OAuth app per provider (client id, sealed secret).
  The provider returns to the OpsX page `/account/mail/callback` (the session cookie is `SameSite=Strict`).
- **Own mailbox without an admin** (2026-11-09, owner: "no need to admin approve"): My account › **Add my email** with an
  app password: Gmail (`smtp.gmail.com:587`, needs 2-Step Verification and an app password), Microsoft 365
  (`smtp.office365.com:587`, only while the tenant allows SMTP AUTH; Microsoft turns it off by default at the end of
  December 2026, then OAuth) or another SMTP server (ports 587 / 465 / 25 / 2525). OpsX signs in once before saving (no
  email sent), seals the password, and connects only to public addresses it resolved and checked (no loopback,
  metadata or private address; an organization relay stays an admin connection). OAuth is offered too when an admin
  set up the sign-in app.
- **Sign-in without an admin** (2026-11-09): for services that only accept "Sign in with Google / Microsoft", a user
  adds their own sign-in app (client ID + sealed secret) in Add my email when OpsX has no shared one; a user's own app
  is used before the shared app, and each mailbox remembers which app it was connected through.
- **Email preview frame**: `/api/changes/:id/send/preview.html` is the only path with its own CSP (inline styles only,
  no scripts, sandboxed, framed only by OpsX); every other path keeps the strict policy.

Not verified: real Gmail and Microsoft 365 sign-in and sending (needs the owner's OAuth apps; the flow was checked up to
the provider's sign-in page, and sending through the organization SMTP sender end to end).
