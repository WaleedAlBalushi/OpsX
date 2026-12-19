-- Change Management C7b: a user adds their own mailbox with an app password (SMTP), no admin app needed.
-- OAuth mailboxes keep working. The password is sealed in `secrets` like the OAuth refresh token.
-- Rollback: DELETE FROM user_mail_accounts WHERE method = 'password'; then drop the added columns and restore the
-- provider check (gmail, m365).
ALTER TABLE user_mail_accounts DROP CONSTRAINT user_mail_accounts_provider_check;
ALTER TABLE user_mail_accounts ADD CONSTRAINT user_mail_accounts_provider_check CHECK (provider IN ('gmail', 'm365', 'smtp'));
ALTER TABLE user_mail_accounts
  ADD COLUMN method TEXT NOT NULL DEFAULT 'oauth' CHECK (method IN ('oauth', 'password')),
  ADD COLUMN smtp_host TEXT CHECK (smtp_host IS NULL OR smtp_host ~ '^[A-Za-z0-9.-]{1,253}$'),
  ADD COLUMN smtp_port INTEGER CHECK (smtp_port IS NULL OR smtp_port IN (25, 465, 587, 2525)),
  ADD COLUMN smtp_security TEXT CHECK (smtp_security IS NULL OR smtp_security IN ('starttls', 'tls')),
  ADD COLUMN smtp_user TEXT;
