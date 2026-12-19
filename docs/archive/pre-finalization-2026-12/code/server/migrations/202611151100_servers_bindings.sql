-- Workflow Studio U3: servers (a resource commands can run on), which execution connection reaches which servers
-- (bindings), and kind-specific connection settings. Nothing here runs a command; the adapters come in U4.

-- An SSH or SSM connection is a credential used for many servers, so it has no single host.
ALTER TABLE connections ALTER COLUMN host DROP NOT NULL;
ALTER TABLE connections ADD CONSTRAINT connections_host_needed
  CHECK (host IS NOT NULL OR kind IN ('ssh', 'aws_ssm'));
-- Non-secret settings per kind, e.g. SSM: Region, account, role to assume, document name.
ALTER TABLE connections ADD COLUMN settings JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  -- Hostname or IP for SSH. Empty for a server reached only through SSM.
  address TEXT CHECK (address IS NULL OR length(address) BETWEEN 1 AND 253),
  os TEXT NOT NULL DEFAULT 'linux' CHECK (os IN ('linux', 'windows')),
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  environment TEXT NOT NULL DEFAULT '' CHECK (length(environment) <= 60),
  tags JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Links to what OpsX already knows: the EC2 instance (the SSM target) and the host name as Splunk sees it.
  aws_instance_id TEXT CHECK (aws_instance_id IS NULL OR aws_instance_id ~ '^i-[0-9a-f]{8,17}$'),
  splunk_host TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'aws', 'splunk')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX servers_name_unique ON servers
  (COALESCE(customer_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name)) WHERE deleted_at IS NULL;

-- Which execution connection may reach which servers: one server, or a rule (customer, environment, tag, OS, name).
-- A binding only says how a server can be reached. What may run there is decided by actions, the allow-list and
-- roles (U4, U7).
CREATE TABLE execution_bindings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  server_id UUID REFERENCES servers(id) ON DELETE CASCADE,
  selector JSONB,
  CHECK ((server_id IS NULL) <> (selector IS NULL)),
  priority INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 1 AND 1000),
  enabled BOOLEAN NOT NULL DEFAULT true,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX execution_bindings_connection_idx ON execution_bindings (connection_id);
CREATE INDEX execution_bindings_server_idx ON execution_bindings (server_id);
