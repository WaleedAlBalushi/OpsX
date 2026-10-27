-- =========================================================
-- OpsX Provider-Side Resource Inventory
--
-- Stores resources discovered from external integrations
-- before they are necessarily mapped to managed_components.
--
-- Examples:
--   Splunk host
--   AWS EC2 instance
--   Azure identity
--   SaaS workload
--   filesystem
--   database
--   firewall
-- =========================================================


CREATE TABLE discovered_resources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  integration_id UUID NOT NULL
    REFERENCES integrations(id)
    ON DELETE CASCADE,

  external_resource_type TEXT NOT NULL,

  external_resource_id TEXT NOT NULL,

  display_name TEXT,

  resource_kind TEXT,

  attributes JSONB NOT NULL DEFAULT '{}'::jsonb,

  first_seen_at TIMESTAMPTZ NOT NULL,

  last_seen_at TIMESTAMPTZ NOT NULL,

  last_discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  active BOOLEAN NOT NULL DEFAULT TRUE,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_discovered_resource_identity
    UNIQUE (
      integration_id,
      external_resource_type,
      external_resource_id
    ),

  CONSTRAINT chk_discovered_resource_seen_order
    CHECK (
      last_seen_at >= first_seen_at
    )
);


CREATE INDEX idx_discovered_resources_integration
  ON discovered_resources(integration_id);


CREATE INDEX idx_discovered_resources_kind
  ON discovered_resources(resource_kind);


CREATE INDEX idx_discovered_resources_active
  ON discovered_resources(active);


CREATE INDEX idx_discovered_resources_last_seen
  ON discovered_resources(last_seen_at DESC);


CREATE INDEX idx_discovered_resources_identity
  ON discovered_resources(
    integration_id,
    external_resource_type,
    external_resource_id
  );
