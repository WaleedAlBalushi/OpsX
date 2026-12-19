CREATE TABLE assurance_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_key TEXT NOT NULL,
  rule_type TEXT NOT NULL,
  version INTEGER NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  config JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE(rule_key, version),
  CHECK(version > 0)
);

CREATE INDEX idx_assurance_rules_type
  ON assurance_rules(rule_type);

CREATE INDEX idx_assurance_rules_enabled
  ON assurance_rules(enabled);


CREATE TABLE assurance_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  customer_id UUID REFERENCES customers(id),
  environment_id UUID REFERENCES environments(id),
  service_id UUID REFERENCES managed_services(id),
  managed_component_id UUID REFERENCES managed_components(id),

  rule_id UUID NOT NULL REFERENCES assurance_rules(id),

  check_type TEXT NOT NULL,
  pipeline_stage TEXT,

  status TEXT NOT NULL,
  data_confidence TEXT NOT NULL,

  expected_snapshot JSONB,
  actual_snapshot JSONB,

  reason TEXT NOT NULL,

  observed_at TIMESTAMPTZ,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CHECK(status IN (
    'HEALTHY',
    'WARNING',
    'CRITICAL',
    'UNKNOWN'
  )),

  CHECK(data_confidence IN (
    'COMPLETE',
    'PARTIAL',
    'STALE',
    'UNAVAILABLE'
  )),

  CHECK(
    customer_id IS NOT NULL OR
    environment_id IS NOT NULL OR
    service_id IS NOT NULL OR
    managed_component_id IS NOT NULL
  )
);

CREATE INDEX idx_assurance_results_customer_time
  ON assurance_results(customer_id, evaluated_at DESC);

CREATE INDEX idx_assurance_results_environment_time
  ON assurance_results(environment_id, evaluated_at DESC);

CREATE INDEX idx_assurance_results_service_time
  ON assurance_results(service_id, evaluated_at DESC);

CREATE INDEX idx_assurance_results_component_time
  ON assurance_results(managed_component_id, evaluated_at DESC);

CREATE INDEX idx_assurance_results_status_time
  ON assurance_results(status, evaluated_at DESC);


CREATE TABLE assurance_result_observations (
  assurance_result_id UUID NOT NULL
    REFERENCES assurance_results(id) ON DELETE CASCADE,

  observation_id UUID NOT NULL
    REFERENCES observations(id),

  PRIMARY KEY(assurance_result_id, observation_id)
);

CREATE INDEX idx_assurance_result_observations_observation
  ON assurance_result_observations(observation_id);


CREATE TABLE assurance_result_events (
  assurance_result_id UUID NOT NULL
    REFERENCES assurance_results(id) ON DELETE CASCADE,

  operational_event_id UUID NOT NULL
    REFERENCES operational_events(id),

  PRIMARY KEY(assurance_result_id, operational_event_id)
);

CREATE INDEX idx_assurance_result_events_event
  ON assurance_result_events(operational_event_id);


CREATE TABLE integration_health (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  integration_id UUID NOT NULL
    REFERENCES integrations(id),

  capability_key TEXT,

  status TEXT NOT NULL,

  attempted_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  succeeded_at TIMESTAMPTZ,

  error_code TEXT,
  error_message TEXT,

  freshness_seconds INTEGER,

  details JSONB NOT NULL DEFAULT '{}'::jsonb,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CHECK(completed_at IS NULL OR completed_at >= attempted_at),
  CHECK(succeeded_at IS NULL OR succeeded_at >= attempted_at),
  CHECK(freshness_seconds IS NULL OR freshness_seconds >= 0)
);

CREATE INDEX idx_integration_health_integration_time
  ON integration_health(integration_id, attempted_at DESC);

CREATE INDEX idx_integration_health_status_time
  ON integration_health(status, attempted_at DESC);


CREATE TABLE troubleshooting_guides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  finding_key TEXT NOT NULL,
  version INTEGER NOT NULL,

  title TEXT NOT NULL,
  description TEXT,

  enabled BOOLEAN NOT NULL DEFAULT TRUE,

  external_reference TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE(finding_key, version),

  CHECK(version > 0)
);


CREATE TABLE troubleshooting_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  guide_id UUID NOT NULL
    REFERENCES troubleshooting_guides(id) ON DELETE CASCADE,

  step_order INTEGER NOT NULL,

  instruction TEXT NOT NULL,
  reference TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE(guide_id, step_order),

  CHECK(step_order > 0)
);
