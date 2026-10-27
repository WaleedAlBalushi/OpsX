CREATE TABLE IF NOT EXISTS internal_assets (
    asset_key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    asset_type TEXT NOT NULL,
    platform TEXT NOT NULL,
    environment TEXT NOT NULL DEFAULT 'LAB',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO internal_assets
(asset_key, name, asset_type, platform)
VALUES
('opsx-api-1', 'OpsX API', 'APPLICATION', 'DOCKER'),
('opsx-worker-1', 'OpsX Worker', 'WORKER', 'DOCKER'),
('opsx-postgres-1', 'OpsX Database', 'DATABASE', 'DOCKER'),
('opsx-splunk', 'Splunk Enterprise', 'SIEM', 'DOCKER')
ON CONFLICT (asset_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS internal_asset_samples (
    id BIGSERIAL PRIMARY KEY,
    asset_key TEXT NOT NULL REFERENCES internal_assets(asset_key),
    observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    running BOOLEAN NOT NULL,
    health_status TEXT NOT NULL,
    cpu_pct NUMERIC(8,3),
    memory_used_bytes BIGINT,
    memory_limit_bytes BIGINT,
    container_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_internal_samples_latest
ON internal_asset_samples(asset_key, observed_at DESC, id DESC);
