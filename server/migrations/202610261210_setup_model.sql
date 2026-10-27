-- Setup model: customers, service packages with approved expectations, connections.

CREATE TYPE customer_status AS ENUM ('onboarding', 'shadow', 'live', 'paused');
CREATE TYPE assurance_area AS ENUM ('service', 'telemetry', 'infrastructure');
CREATE TYPE connection_kind AS ENUM ('splunk', 'aws', 'slack', 'email', 'http');
CREATE TYPE connection_status AS ENUM ('not_tested', 'ok', 'partial', 'failed');

CREATE TABLE customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  status customer_status NOT NULL DEFAULT 'onboarding',
  owner_team TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX customers_code_unique ON customers (lower(code));

CREATE TABLE service_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX service_packages_name_version ON service_packages (lower(name), version);

CREATE TABLE package_expectations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id UUID NOT NULL REFERENCES service_packages(id) ON DELETE CASCADE,
  area assurance_area NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX package_expectations_package_idx ON package_expectations (package_id);

CREATE TABLE customer_packages (
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  package_id UUID NOT NULL REFERENCES service_packages(id) ON DELETE RESTRICT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (customer_id, package_id)
);

CREATE TABLE connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  kind connection_kind NOT NULL,
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
  use_tls BOOLEAN NOT NULL DEFAULT TRUE,
  username TEXT,
  secret_id UUID REFERENCES secrets(id) ON DELETE SET NULL,
  status connection_status NOT NULL DEFAULT 'not_tested',
  last_test_at TIMESTAMPTZ,
  last_test_result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX connections_name_unique ON connections (lower(name));
