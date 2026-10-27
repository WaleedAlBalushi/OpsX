CREATE TABLE service_baselines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  environment_id UUID NOT NULL
    REFERENCES environments(id),

  service_id UUID
    REFERENCES managed_services(id),

  version INTEGER NOT NULL,

  status TEXT NOT NULL,

  source_type TEXT,
  source_reference TEXT,

  effective_from TIMESTAMPTZ,
  effective_to TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_service_baseline_version
    CHECK(version > 0),

  CONSTRAINT chk_service_baseline_dates
    CHECK(
      effective_to IS NULL
      OR effective_from IS NULL
      OR effective_to > effective_from
    )
);

CREATE UNIQUE INDEX uq_baseline_environment_version
  ON service_baselines(
    environment_id,
    version
  )
  WHERE service_id IS NULL;

CREATE UNIQUE INDEX uq_baseline_environment_service_version
  ON service_baselines(
    environment_id,
    service_id,
    version
  )
  WHERE service_id IS NOT NULL;

CREATE INDEX idx_service_baselines_environment_status
  ON service_baselines(
    environment_id,
    status
  );

CREATE INDEX idx_service_baselines_service_status
  ON service_baselines(
    service_id,
    status
  );


CREATE TABLE baseline_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  baseline_id UUID NOT NULL
    REFERENCES service_baselines(id) ON DELETE CASCADE,

  item_type TEXT NOT NULL,

  component_id UUID
    REFERENCES managed_components(id),

  metric_key TEXT,

  required BOOLEAN NOT NULL DEFAULT TRUE,

  config JSONB NOT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_baseline_items_baseline
  ON baseline_items(baseline_id);

CREATE INDEX idx_baseline_items_type
  ON baseline_items(item_type);

CREATE INDEX idx_baseline_items_component
  ON baseline_items(component_id);

CREATE INDEX idx_baseline_items_metric
  ON baseline_items(metric_key);
