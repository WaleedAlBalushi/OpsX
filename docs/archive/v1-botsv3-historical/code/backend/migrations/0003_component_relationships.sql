CREATE TABLE service_components (
  service_id UUID NOT NULL
    REFERENCES managed_services(id) ON DELETE CASCADE,
  component_id UUID NOT NULL
    REFERENCES managed_components(id) ON DELETE CASCADE,
  role TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  PRIMARY KEY(service_id, component_id)
);

CREATE INDEX idx_service_components_component_id
  ON service_components(component_id);

CREATE TABLE component_dependencies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  dependent_component_id UUID NOT NULL
    REFERENCES managed_components(id),

  dependency_component_id UUID NOT NULL
    REFERENCES managed_components(id),

  relationship_type TEXT NOT NULL DEFAULT 'DEPENDS_ON',

  source_type TEXT,
  source_reference TEXT,

  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_component_dependency_no_self
    CHECK(dependent_component_id <> dependency_component_id),

  CONSTRAINT chk_component_dependency_dates
    CHECK(
      effective_to IS NULL
      OR effective_to > effective_from
    )
);

CREATE INDEX idx_component_dependencies_dependent
  ON component_dependencies(dependent_component_id);

CREATE INDEX idx_component_dependencies_dependency
  ON component_dependencies(dependency_component_id);

CREATE UNIQUE INDEX uq_component_dependency_active
  ON component_dependencies(
    dependent_component_id,
    dependency_component_id,
    relationship_type
  )
  WHERE effective_to IS NULL;
