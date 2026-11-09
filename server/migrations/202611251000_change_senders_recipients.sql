-- Change Management C7 (docs/CHANGE_MANAGEMENT_PLAN.md §7): personal email senders, recipients and delivery tracking.
-- Rollback: DROP TABLE change_messages, user_mail_accounts, mail_oauth_states, mail_oauth_apps;
--           ALTER TABLE change_requests DROP COLUMN notify_to, DROP COLUMN notify_cc, DROP COLUMN mail_sender.

-- The OAuth app an admin registers once per provider (Google Cloud / Microsoft Entra). The client secret is sealed in
-- `secrets`. Without an app, users can't connect that provider; the organization sender keeps working.
CREATE TABLE mail_oauth_apps (
  provider TEXT PRIMARY KEY CHECK (provider IN ('gmail', 'm365')),
  client_id TEXT NOT NULL CHECK (length(client_id) BETWEEN 1 AND 200),
  -- Microsoft: tenant id or 'organizations' (work/school accounts only). Unused for Google.
  tenant TEXT CHECK (tenant IS NULL OR tenant ~ '^[A-Za-z0-9.-]{1,100}$'),
  secret_id UUID NOT NULL REFERENCES secrets(id),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- A user's own mailbox, connected by OAuth. Only its owner can send through it. The refresh token is sealed.
CREATE TABLE user_mail_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gmail', 'm365')),
  address TEXT NOT NULL,
  display_name TEXT,
  secret_id UUID NOT NULL REFERENCES secrets(id),
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'reconnect')),
  last_error TEXT,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX user_mail_accounts_one ON user_mail_accounts (user_id, provider, lower(address));

-- A sign-in in progress: the state is single-use, bound to the user, expires in 10 minutes; only its hash is stored.
CREATE TABLE mail_oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gmail', 'm365')),
  verifier_enc TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

-- Who hears about a request. Notification recipients only read it; approving stays with OpsX SOC leads and admins.
-- mail_sender: 'org:<connection id>' or 'account:<user_mail_accounts id>'; NULL = the organization default.
ALTER TABLE change_requests
  ADD COLUMN notify_to TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN notify_cc TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN mail_sender TEXT CHECK (mail_sender IS NULL OR mail_sender ~ '^(org|account):[0-9a-f-]{36}$');

-- Every email OpsX sent for a change, per message: who to, through which sender, and what the mail service answered.
-- "accepted" means the mail service took it; OpsX can't see the recipient's inbox.
CREATE TABLE change_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id UUID NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('approval', 'notification')),
  sender TEXT NOT NULL,
  from_address TEXT NOT NULL,
  to_addrs TEXT[] NOT NULL,
  cc_addrs TEXT[] NOT NULL DEFAULT '{}',
  approver_id UUID REFERENCES users(id) ON DELETE SET NULL,
  link_id UUID REFERENCES change_decision_links(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('accepted', 'failed')),
  result TEXT,
  error TEXT,
  sent_by UUID REFERENCES users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX change_messages_change_idx ON change_messages (change_id, sent_at DESC);
