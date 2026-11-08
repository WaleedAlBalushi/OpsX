# Runbook: change approvals by email and Slack

For Change Management C5 (`docs/CHANGE_MANAGEMENT_PLAN.md`). The request always waits in OpsX (Pending approvals);
email and Slack only bring the approver to it. The approver must be an OpsX user (SOC lead or admin) and signs in with
password and MFA before deciding. A decision link is single-use, only for that approver, for that version of the
request, and expires after 72 hours; OpsX stores only a hash of it.

## 1. OpsX's address for managers
Change Management › Change history › retention line › Change (admin): **OpsX address**, e.g.
`https://opsx.example.internal`. Emails link to `<address>/changes/decide/<token>`. Without an address, emails carry the
full request and say "open OpsX" instead of buttons. The links work only where managers can reach OpsX (HTTPS on a
private address or VPN); OpsX must not be exposed publicly.

## 2. The sender (admin: Setup › Connections › Add connection › Email sender)
**SMTP relay**: host, port, security (STARTTLS 587 or TLS 465; "none" only for a lab catcher), user and password of a
dedicated sending account (sealed), sender address. The Connection Doctor signs in without sending mail.

**Microsoft 365** (Microsoft Graph `sendMail`): in Entra ID, register an app, add the application permission
**Mail.Send**, grant admin consent, and limit it to the sending mailbox (Exchange Online application access policy or
RBAC for Applications) so the app can't send as anyone else. In OpsX: tenant ID or domain, app (client) ID, the client
secret in the secret field (sealed), sender address = the mailbox. The Doctor gets a Graph token. Not yet tested
against a real tenant (no account in the lab): check the first email after setup.

## 3. Slack (optional)
Any Slack connection (incoming webhook) can receive the request summary with a link to the request in OpsX. Deciding
always happens in OpsX; Slack buttons would need OpsX reachable from the internet.

## 4. Using it
On a submitted request: **Ask for approval** › choose the approver (or type an address that belongs to an OpsX SOC
lead or admin) › Send by email; or Post to Slack. The send, its result and the decision (with its channel) are in the
request's timeline, and deliveries in the execution log (kept 90 days by default).
