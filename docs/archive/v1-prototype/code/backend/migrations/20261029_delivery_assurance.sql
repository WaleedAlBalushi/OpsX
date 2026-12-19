CREATE TABLE IF NOT EXISTS lab_delivery_samples (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  integration_id UUID NOT NULL REFERENCES integrations(id),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sample_size INTEGER NOT NULL CHECK (sample_size >= 0),
  confirmed_count INTEGER NOT NULL CHECK (
    confirmed_count >= 0 AND confirmed_count <= sample_size
  ),
  unverifiable_count INTEGER NOT NULL DEFAULT 0
    CHECK (unverifiable_count >= 0),
  unmatched_ids JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_lab_delivery_samples_latest
ON lab_delivery_samples(integration_id, checked_at DESC);
