CREATE TABLE observations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  integration_id UUID NOT NULL
    REFERENCES integrations(id),

  managed_component_id UUID
    REFERENCES managed_components(id),

  customer_id UUID
    REFERENCES customers(id),

  environment_id UUID
    REFERENCES environments(id),

  service_id UUID
    REFERENCES managed_services(id),

  external_mapping_id UUID
    REFERENCES external_resource_mappings(id),

  metric_key TEXT NOT NULL,

  value_type TEXT NOT NULL,

  value_number NUMERIC,
  value_text TEXT,
  value_boolean BOOLEAN,
  value_timestamp TIMESTAMPTZ,
  value_json JSONB,

  unit TEXT,

  observed_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,

  provider_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_observation_value_type
    CHECK (
      value_type IN (
        'NUMBER',
        'TEXT',
        'BOOLEAN',
        'TIMESTAMP',
        'JSON'
      )
    ),

  CONSTRAINT chk_observation_one_value
    CHECK (
      (CASE WHEN value_number IS NOT NULL THEN 1 ELSE 0 END) +
      (CASE WHEN value_text IS NOT NULL THEN 1 ELSE 0 END) +
      (CASE WHEN value_boolean IS NOT NULL THEN 1 ELSE 0 END) +
      (CASE WHEN value_timestamp IS NOT NULL THEN 1 ELSE 0 END) +
      (CASE WHEN value_json IS NOT NULL THEN 1 ELSE 0 END)
      = 1
    ),

  CONSTRAINT chk_observation_type_matches_value
    CHECK (
      (value_type = 'NUMBER' AND value_number IS NOT NULL)
      OR
      (value_type = 'TEXT' AND value_text IS NOT NULL)
      OR
      (value_type = 'BOOLEAN' AND value_boolean IS NOT NULL)
      OR
      (value_type = 'TIMESTAMP' AND value_timestamp IS NOT NULL)
      OR
      (value_type = 'JSON' AND value_json IS NOT NULL)
    )
);

CREATE INDEX idx_observations_component_metric_time
  ON observations(
    managed_component_id,
    metric_key,
    observed_at DESC
  );

CREATE INDEX idx_observations_environment_metric_time
  ON observations(
    environment_id,
    metric_key,
    observed_at DESC
  );

CREATE INDEX idx_observations_service_metric_time
  ON observations(
    service_id,
    metric_key,
    observed_at DESC
  );

CREATE INDEX idx_observations_integration_time
  ON observations(
    integration_id,
    observed_at DESC
  );

CREATE INDEX idx_observations_metric_time
  ON observations(
    metric_key,
    observed_at DESC
  );

CREATE INDEX idx_observations_received_at
  ON observations(received_at DESC);
