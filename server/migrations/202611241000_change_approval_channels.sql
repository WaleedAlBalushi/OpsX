-- Change Management C5 (docs/CHANGE_MANAGEMENT_PLAN.md): approval requests by email and Slack. Every channel ends in
-- the same decision code (row lock, status and version check), so a request is decided once.
-- A decision link is single-use, bound to one request version and one approver, and expires; only a hash of its token
-- is stored. Opening it still needs a signed-in OpsX session (password + MFA) as that approver: the link alone grants
-- nothing.
CREATE TABLE change_decision_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id UUID NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  approver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX change_decision_links_change_idx ON change_decision_links (change_id);

-- Where emails link to (OpsX's address as managers reach it, e.g. https://opsx.example.internal) and which email
-- connection sends. Empty address: emails still carry the full request; their buttons say to open OpsX.
ALTER TABLE change_settings
  ADD COLUMN public_url TEXT CHECK (public_url IS NULL OR (length(public_url) <= 200 AND public_url ~ '^https?://[^/\s]+(/[^\s]*)?$')),
  ADD COLUMN mail_connection_id UUID REFERENCES connections(id) ON DELETE SET NULL;

ALTER TABLE change_events DROP CONSTRAINT change_events_kind_check;
ALTER TABLE change_events ADD CONSTRAINT change_events_kind_check CHECK (kind IN ('status', 'comment', 'edit', 'evidence', 'sent'));
