# Runbook: change approvals and notifications by email

For Change Management C5 ([change requests](../automation/change-management.md)). The request always waits in OpsX (Pending approvals);
email only brings the approver to it. The approver must be an OpsX user (SOC lead or admin) and signs in with
username and password before deciding. A decision link is single-use, only for that approver, for that version of the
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

## 2a. Own mailbox with an app password (no admin step)
Each user: My account › Email accounts › **Add my email** › Gmail, Microsoft 365 or other SMTP › address + app
password › Check and add. OpsX signs in once to check it and keeps the password sealed.
- **Gmail**: Google account › Security › 2-Step Verification on › App passwords › create one, paste it (16 letters).
- **Microsoft 365**: works only if the tenant allows SMTP AUTH for the mailbox (Microsoft disables it by default for
  existing tenants at the end of December 2026; an admin can re-enable it). If refused (550 5.7.30), use OAuth (2b).
- **Other SMTP**: the provider's public SMTP server and port. Private / internal relays are refused here; an admin
  adds those as the organization sender (§2).

## 2a+. Sign in with Google / Microsoft without an admin
For services that refuse passwords (Microsoft 365 with SMTP AUTH off, Outlook.com, Workspace without app passwords):
My account › Add my email › **Sign in with Google / Microsoft**. If OpsX has no shared app (2b), the user adds their own
sign-in app there: client ID + secret (sealed, used only for that user), Microsoft tenant `common`, `organizations`,
`consumers` (Outlook.com) or a tenant id; redirect URI as shown. The user's own app wins over the shared one; removing it
makes their sign-ins use the shared app again (mailboxes connected through it must reconnect).

## 2b. Personal mailboxes by OAuth (optional, admin: Settings › Email sign-in)
Users can send from their own Gmail or Microsoft 365 mailbox (My account › Email accounts › Connect). Register one app
per provider; the redirect URI is `<OpsX address>/account/mail/callback` (shown on the page). Providers accept plain
http only for local addresses: use OpsX's https address.

**Google**: Google Cloud console › enable the Gmail API › OAuth consent screen › OAuth client "Web application".
Scope `https://www.googleapis.com/auth/gmail.send` (plus `openid`, `email`). `gmail.send` is a sensitive scope: an
External app in production needs Google's verification; an Internal app (Google Workspace, own domain) does not. A
Testing app works only for its listed test users and Google expires their permission after 7 days.

**Microsoft 365**: Entra admin center › App registrations › Web platform, redirect URI as above, client secret,
delegated permissions **Mail.Send** and **User.Read** (grant admin consent if users can't consent). Tenant: your tenant
id or domain, or `organizations`. Not yet tested against a real tenant or Google project: send a test request after
setup.

Disconnecting a Gmail mailbox revokes OpsX's permission at Google; for Microsoft, also remove the app in the user's
account (My Apps) if wanted.

## 3. Notifications (email only)
Slack was removed: email is the only notification channel. New alarms, alarms that get worse,
verified recoveries and backup failures are emailed through the organization sender to every active SOC lead and
admin with an address. Each attempt and its delivery status is listed in Settings › Connections › Notifications
(Recent notifications, table `notification_log`). "Send test email" sends one message to your own address. Slack
connections made before stay listed under Manage, unused; an admin may remove them. Nothing was deleted.

## 4. Using it
In the request form, section **7 · Approval & notifications**: the approver (OpsX SOC lead or admin), people to notify
(To / CC: they read, they can't approve), the sender, **Preview the emails**, then **Submit and send**. On a submitted
request the same section changes recipients, previews, sends again. Every email and the mail
service's answer are in **Delivery** on the request; sends and decisions (with their channel) are in the timeline.
