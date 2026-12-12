# Email

<!-- diagram: integrations/email -->
```mermaid
%% Purpose: which email OpsX sends, through which sender, and that an email never decides anything.
flowchart LR
  subgraph why["Reasons"]
    s1["Situation opened, worse, resolved"]
    s2["Change request to an approver"]
    s3["Send to manager"]
    s4["Backup failed"]
  end
  subgraph snd["Sender"]
    org["Organization: SMTP<br/>or Microsoft 365"]
    own["Person's own mailbox:<br/>Gmail or Microsoft 365, OAuth"]
  end
  who["SOC leads and admins,<br/>or the chosen person"]
  link["Link: single use, 72 h,<br/>one approver, one version"]
  page["OpsX page: sign in,<br/>then decide"]
  log[("notification_log<br/>change_messages")]
  s1 & s4 & s3 --> org --> who
  s2 --> org & own
  own --> who
  who --> link --> page
  snd --> log
```

<sub>Source: [email.mmd](../diagrams/integrations/email.mmd) · [SVG](../diagrams/integrations/email.svg)</sub>
<!-- /diagram -->

| Sender | Set up by | Permission | Used for |
|---|---|---|---|
| SMTP | Admin, *Connections* | User and password, sealed; TLS | Everything |
| Microsoft 365 | Admin, app registration | `Mail.Send` for one mailbox | Everything |
| Gmail or Microsoft 365, personal | Each person, OAuth with PKCE | Send only; OpsX can't read mail | Change requests as that person |

- **An email decides nothing.** A link opens OpsX; the approver signs in there. The link is single use, for one person and one version of the request, and ends after 72 hours.
- **Who is told about problems:** active SOC leads and admins with an address, for live customers and shared systems. Not for customers being onboarded, not in a maintenance window, not for *Late*.
- **How often:** once when a situation opens, again when it gets worse, once when it is resolved.
- **A refresh token** is sealed; the access token is fetched for each message and not stored. If it is refused, the mailbox shows *Reconnect*.
- Every notice is in `notification_log` with its result. There is no automatic second try.

Guide: [change-approval-email.md](../operations/change-approval-email.md). Code: [notify.ts](../../server/src/notify.ts), [change-mail.ts](../../server/src/assurance/change-mail.ts), [mail-oauth.ts](../../server/src/account/mail-oauth.ts).
