# 2026-11-08 · Change Management C5: approvals by email and Slack

Plan: `docs/CHANGE_MANAGEMENT_PLAN.md` C5; setup in `docs/runbooks/change-approval-email.md`.

## What changed
- Migration `202611241000_change_approval_channels.sql`: `change_decision_links` (token hash, request version,
  approver, expiry, used), `change_settings.public_url` and `mail_connection_id`, timeline events of kind `sent`.
- Email sender as an `email` connection: SMTP (nodemailer 10.2.1, pinned; the newest release was too new to adopt) or
  Microsoft 365 (Graph `sendMail` with client credentials), with a Connection Doctor (`change-mail.ts`).
- `change-channels.controller.ts`: send by email (approver must be an active OpsX SOC lead or admin and not the
  requester; a typed address must belong to such a user), post to Slack, open a decision link (signed-in session as
  that approver; unused, unexpired, current version, still waiting), confirm (claims the link, then the same
  transition as the screen; a failed decision frees the link again).
- Professional HTML email (summary, proposal, evidence with the condition observed, Approve / Request changes /
  Reject, the security note) and a plain-text version; everything escaped.
- Web: Ask for approval panel on a submitted request, the decision page `/changes/decide/:token`, email sender
  fields in Connections, OpsX address next to retention. A link opened before signing in is reopened after sign-in
  and MFA (in-app paths only).

## Verified (throwaway stack + throwaway mail catcher Mailpit v1.27.0; test data only)
- Sender Doctor (partial: no encryption, expected for the catcher); invalid sender refused.
- Refused: an address with no OpsX account, the requester as approver.
- Email to Lea received with 3 decision links and a plain-text copy; Ada opening Lea's link refused ("sent to Lea");
  no session → sign-in required; reject without a note refused and the link stayed usable; approve from the email
  recorded with channel "email"; the link reused → "already used"; a screen decision afterwards → "already decided".
- A link sent before the request was returned, edited and resubmitted → "the request changed after this email".
- Only SHA-256 hashes of tokens stored; deliveries in the execution log.
- Return after sign-in: the decision link remembered and reopened; a planted `//evil.example` path ignored.
- Unit tests: email escaping, buttons, no invented links without an address.

## Not verified
- Microsoft 365 against a real tenant (no account): built from Graph's documented `sendMail`; check the first email.
