-- Change Management C1 + C2 (docs/CHANGE_MANAGEMENT_PLAN.md). Every old request stays, mapped onto the new lifecycle.

ALTER TABLE change_requests
  ADD COLUMN environment TEXT NOT NULL DEFAULT '' CHECK (length(environment) <= 60),
  ADD COLUMN what_changes TEXT CHECK (length(what_changes) <= 4000),
  ADD COLUMN impact TEXT CHECK (length(impact) <= 4000),
  ADD COLUMN verification_plan TEXT CHECK (length(verification_plan) <= 4000),
  ADD COLUMN window_end TIMESTAMPTZ,
  -- Alert muting is never implied by approval: only when the requester chose it, only for these checks, only in the window.
  ADD COLUMN suppress_alerts BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN suppress_items UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN result TEXT CHECK (result IN ('success', 'partial', 'failed')),
  ADD COLUMN deviation TEXT CHECK (length(deviation) <= 4000),
  ADD COLUMN implemented_start TIMESTAMPTZ,
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN submitted_at TIMESTAMPTZ,
  ADD COLUMN cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN cancelled_at TIMESTAMPTZ,
  ADD COLUMN cancel_note TEXT,
  ADD COLUMN closed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN closed_at TIMESTAMPTZ,
  ADD COLUMN close_note TEXT,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD CONSTRAINT change_window_order CHECK (window_end IS NULL OR window_start IS NULL OR window_end > window_start);

-- Old rows onto the new lifecycle, nothing lost.
UPDATE change_requests SET window_end = window_start + make_interval(mins => window_minutes)
  WHERE window_start IS NOT NULL AND window_minutes IS NOT NULL;
UPDATE change_requests SET submitted_at = requested_at, updated_at = COALESCE(done_at, decided_at, requested_at);
-- A done request was "verified" when its linked issue recovered (3 healthy checks): that was checked, so it stays verified.
UPDATE change_requests r SET status = CASE WHEN EXISTS (SELECT 1 FROM issues i WHERE i.id = r.issue_id AND i.closed_at IS NOT NULL)
  THEN 'verified'::change_status ELSE 'implemented'::change_status END WHERE status = 'done';
UPDATE change_requests SET status = 'scheduled' WHERE status = 'approved' AND window_start IS NOT NULL;
-- Old approvals paused alerts for the whole asset; that is recorded as an explicit choice.
UPDATE change_requests SET suppress_alerts = true WHERE maintenance_id IS NOT NULL;

-- What a change touches: any resource OpsX knows, several per request, with its name and state when picked.
CREATE TABLE change_targets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id UUID NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('customer', 'splunk_environment', 'host', 'index', 'aws_instance', 'server', 'service')),
  ref TEXT NOT NULL,
  name TEXT NOT NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT,
  state TEXT,              -- its condition when it was picked
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  picked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (change_id, kind, ref)
);
INSERT INTO change_targets (change_id, kind, ref, name, customer_id, customer_name, picked_at)
SELECT r.id, CASE r.asset_kind WHEN 'connection' THEN 'splunk_environment' ELSE 'customer' END, r.asset_id::text,
  COALESCE(r.asset_name, '—'), r.customer_id, c.name, r.requested_at
FROM change_requests r LEFT JOIN customers c ON c.id = r.customer_id WHERE r.asset_id IS NOT NULL;

-- The timeline: every status change, decision and comment, in order. Searchable history (C6) reads it.
CREATE TABLE change_events (
  id BIGSERIAL PRIMARY KEY,
  change_id UUID NOT NULL REFERENCES change_requests(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_label TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('status', 'comment', 'edit')),
  from_status TEXT,
  to_status TEXT,
  note TEXT CHECK (length(note) <= 4000),
  detail JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX change_events_change_idx ON change_events (change_id, at);
INSERT INTO change_events (change_id, at, actor_id, actor_label, kind, to_status, note, detail)
SELECT r.id, r.requested_at, r.requested_by, COALESCE(u.name, 'unknown'), 'status', 'requested', r.reason, '{"migrated": true}'
FROM change_requests r LEFT JOIN users u ON u.id = r.requested_by;
INSERT INTO change_events (change_id, at, actor_id, actor_label, kind, from_status, to_status, note, detail)
SELECT r.id, r.decided_at, r.decided_by, COALESCE(u.name, 'unknown'), 'status', 'requested',
  CASE WHEN r.status IN ('rejected', 'changes_requested') THEN r.status::text ELSE 'approved' END, r.decision_note, '{"migrated": true}'
FROM change_requests r LEFT JOIN users u ON u.id = r.decided_by WHERE r.decided_at IS NOT NULL;
INSERT INTO change_events (change_id, at, actor_id, actor_label, kind, from_status, to_status, note, detail)
SELECT r.id, r.done_at, r.done_by, COALESCE(u.name, 'unknown'), 'status', 'approved', 'implemented', r.done_note, '{"migrated": true}'
FROM change_requests r LEFT JOIN users u ON u.id = r.done_by WHERE r.done_at IS NOT NULL;

-- Maintenance windows can now cover exact checks. NULL = the whole customer / connection (old windows, unchanged).
ALTER TABLE maintenance_windows
  ADD COLUMN baseline_item_ids UUID[],
  ADD COLUMN change_id UUID REFERENCES change_requests(id) ON DELETE SET NULL;
