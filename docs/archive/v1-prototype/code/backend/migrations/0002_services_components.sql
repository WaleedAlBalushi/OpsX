CREATE TABLE managed_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_managed_services_status
  ON managed_services(status);

CREATE TABLE service_environments (
  service_id UUID NOT NULL REFERENCES managed_services(id) ON DELETE CASCADE,
  environment_id UUID NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY(service_id, environment_id)
);

CREATE INDEX idx_service_environments_environment_id
  ON service_environments(environment_id);

CREATE TABLE responsibility_parties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  party_type TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_responsibility_parties_status
  ON responsibility_parties(status);

CREATE TABLE managed_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  component_type TEXT NOT NULL,
  pipeline_stage TEXT,
  responsibility_party_id UUID
    REFERENCES responsibility_parties(id),
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_managed_components_component_type
  ON managed_components(component_type);

CREATE INDEX idx_managed_components_pipeline_stage
  ON managed_components(pipeline_stage);

CREATE INDEX idx_managed_components_responsibility_party
  ON managed_components(responsibility_party_id);

CREATE INDEX idx_managed_components_status
  ON managed_components(status);
