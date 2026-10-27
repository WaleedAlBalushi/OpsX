CREATE TABLE IF NOT EXISTS monitored_servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_key TEXT NOT NULL UNIQUE,
  hostname TEXT NOT NULL,
  display_name TEXT NOT NULL,
  platform TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'LAB'
    CHECK (scope IN ('LAB', 'CUSTOMER')),
  customer_id UUID REFERENCES customers(id),
  environment_id UUID REFERENCES environments(id),
  service_id UUID REFERENCES managed_services(id),
  collector_type TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,

  cpu_warning NUMERIC NOT NULL DEFAULT 75,
  cpu_critical NUMERIC NOT NULL DEFAULT 90,
  memory_warning NUMERIC NOT NULL DEFAULT 80,
  memory_critical NUMERIC NOT NULL DEFAULT 90,
  disk_warning NUMERIC NOT NULL DEFAULT 80,
  disk_critical NUMERIC NOT NULL DEFAULT 90,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CHECK (cpu_warning < cpu_critical),
  CHECK (memory_warning < memory_critical),
  CHECK (disk_warning < disk_critical),
  CHECK (cpu_warning BETWEEN 0 AND 100),
  CHECK (cpu_critical BETWEEN 0 AND 100),
  CHECK (memory_warning BETWEEN 0 AND 100),
  CHECK (memory_critical BETWEEN 0 AND 100),
  CHECK (disk_warning BETWEEN 0 AND 100),
  CHECK (disk_critical BETWEEN 0 AND 100)
);

CREATE TABLE IF NOT EXISTS monitored_server_samples (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  server_id UUID NOT NULL REFERENCES monitored_servers(id),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  cpu_pct NUMERIC NOT NULL CHECK (cpu_pct BETWEEN 0 AND 100),
  memory_pct NUMERIC NOT NULL CHECK (memory_pct BETWEEN 0 AND 100),
  disk_pct NUMERIC NOT NULL CHECK (disk_pct BETWEEN 0 AND 100),
  uptime_seconds BIGINT NOT NULL CHECK (uptime_seconds >= 0),

  evidence_source TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_monitored_server_samples
ON monitored_server_samples(server_id, observed_at DESC);
