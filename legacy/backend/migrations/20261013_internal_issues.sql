CREATE TABLE IF NOT EXISTS internal_issues (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    asset_key TEXT NOT NULL REFERENCES internal_assets(asset_key),
    check_type TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('OPEN', 'RESOLVED')),
    severity TEXT NOT NULL CHECK (severity IN ('WARNING', 'CRITICAL')),
    reason TEXT NOT NULL,
    episode INTEGER NOT NULL DEFAULT 1,
    opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    UNIQUE (asset_key, check_type)
);

CREATE TABLE IF NOT EXISTS internal_issue_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    issue_id BIGINT NOT NULL REFERENCES internal_issues(id),
    episode INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    previous_state TEXT,
    new_state TEXT,
    previous_severity TEXT,
    new_severity TEXT,
    reason TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_internal_issue_events
ON internal_issue_events (issue_id, created_at DESC, id DESC);
