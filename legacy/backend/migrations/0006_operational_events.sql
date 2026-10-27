CREATE TABLE operational_event_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  rule_key TEXT NOT NULL,
  version INTEGER NOT NULL,

  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  priority INTEGER NOT NULL DEFAULT 100,

  match_config JSONB NOT NULL,

  classification TEXT NOT NULL,

  reason_template TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_operational_event_rule_version
    UNIQUE(rule_key, version),

  CONSTRAINT chk_operational_event_rule_version
    CHECK(version > 0),

  CONSTRAINT chk_operational_event_rule_classification
    CHECK(
      classification IN (
        'IGNORE',
        'INFO',
        'WARNING',
        'CRITICAL'
      )
    )
);

CREATE INDEX idx_operational_event_rules_enabled_priority
  ON operational_event_rules(enabled, priority);


CREATE TABLE operational_events (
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

  event_type TEXT NOT NULL,

  external_code TEXT,

  message TEXT NOT NULL,

  classification TEXT NOT NULL,

  matched_event_rule_id UUID
    REFERENCES operational_event_rules(id),

  classification_reason TEXT,

  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

  observed_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_operational_event_classification
    CHECK(
      classification IN (
        'IGNORE',
        'INFO',
        'WARNING',
        'CRITICAL'
      )
    )
);

CREATE INDEX idx_operational_events_integration_time
  ON operational_events(
    integration_id,
    observed_at DESC
  );

CREATE INDEX idx_operational_events_component_time
  ON operational_events(
    managed_component_id,
    observed_at DESC
  );

CREATE INDEX idx_operational_events_environment_time
  ON operational_events(
    environment_id,
    observed_at DESC
  );

CREATE INDEX idx_operational_events_classification_time
  ON operational_events(
    classification,
    observed_at DESC
  );

CREATE INDEX idx_operational_events_type_time
  ON operational_events(
    event_type,
    observed_at DESC
  );

CREATE INDEX idx_operational_events_external_code_time
  ON operational_events(
    external_code,
    observed_at DESC
  );
