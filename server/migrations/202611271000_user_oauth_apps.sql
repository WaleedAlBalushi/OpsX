-- Change Management C7c: a user signs in with Google / Microsoft through their own sign-in app when OpsX has no shared
-- one (owner 2026-11-09: no admin step). The app is the user's alone; its secret is sealed in `secrets`.
-- Rollback: DROP TABLE user_oauth_apps; ALTER TABLE mail_oauth_states DROP COLUMN app_user_id;
--           ALTER TABLE user_mail_accounts DROP COLUMN app_user_id.
CREATE TABLE user_oauth_apps (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gmail', 'm365')),
  client_id TEXT NOT NULL CHECK (length(client_id) BETWEEN 1 AND 200),
  -- Microsoft: tenant id, a domain, organizations, consumers (Outlook.com) or common.
  tenant TEXT CHECK (tenant IS NULL OR tenant ~ '^[A-Za-z0-9.-]{1,100}$'),
  secret_id UUID NOT NULL REFERENCES secrets(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, provider)
);

-- Which app a sign-in and a mailbox use: NULL = the shared app (Admin › Email sign-in), else that user's own app.
ALTER TABLE mail_oauth_states ADD COLUMN app_user_id UUID REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE user_mail_accounts ADD COLUMN app_user_id UUID REFERENCES users(id) ON DELETE CASCADE;
