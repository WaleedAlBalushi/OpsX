CREATE TABLE IF NOT EXISTS internal_assurance_results (
    asset_key TEXT NOT NULL REFERENCES internal_assets(asset_key),
    check_type TEXT NOT NULL,
    status TEXT NOT NULL CHECK (
        status IN ('HEALTHY', 'WARNING', 'CRITICAL', 'UNKNOWN')
    ),
    reason TEXT NOT NULL,
    actual_value NUMERIC,
    unit TEXT,
    observed_at TIMESTAMPTZ,
    evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status_since TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (asset_key, check_type)
);
