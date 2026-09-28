CREATE TABLE integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  provider_key TEXT NOT NULL,
  connector_key TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  secret_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_integrations_provider_key
  ON integrations(provider_key);

CREATE INDEX idx_integrations_connector_key
  ON integrations(connector_key);

CREATE INDEX idx_integrations_enabled
  ON integrations(enabled);

CREATE TABLE integration_capabilities (
  integration_id UUID NOT NULL
    REFERENCES integrations(id) ON DELETE CASCADE,
  capability_key TEXT NOT NULL,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY(integration_id, capability_key)
);

CREATE TABLE external_resource_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  integration_id UUID NOT NULL
    REFERENCES integrations(id),

  managed_component_id UUID NOT NULL
    REFERENCES managed_components(id),

  external_resource_type TEXT NOT NULL,
  external_resource_id TEXT NOT NULL,
  external_display_name TEXT,

  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_external_resource_identity
    UNIQUE(
      integration_id,
      external_resource_type,
      external_resource_id
    )
);

CREATE INDEX idx_external_resource_mappings_component
  ON external_resource_mappings(managed_component_id);

CREATE INDEX idx_external_resource_mappings_integration_component
  ON external_resource_mappings(
    integration_id,
    managed_component_id
  );
