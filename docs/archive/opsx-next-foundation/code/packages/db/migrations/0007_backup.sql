-- OpsX Next · 0007 Backup & Recovery (Phase 4a). Backed up, restore-tested and verified are separate facts here
-- (AGENTS invariant): a recovery point that was written is not one that was proven restorable.

-- The organization's manifest signing keys (Ed25519). The private key is sealed with the keyring.
CREATE TABLE signing_keys (
  kid                 text PRIMARY KEY,
  org_id              uuid NOT NULL REFERENCES organizations(id),
  public_key          text NOT NULL,
  private_key_sealed  text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  retired_at          timestamptz
);
CREATE UNIQUE INDEX signing_keys_current ON signing_keys (org_id) WHERE retired_at IS NULL;

-- Where a copy of a recovery point can be sent (owner direction: download it or send it where we want).
CREATE TABLE backup_destinations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind        text NOT NULL CHECK (kind IN ('folder', 's3')),
  -- folder: {"folder": "<name under the exports volume>"}; s3: {"bucket", "prefix", "region", "connectionId"}
  config      jsonb NOT NULL,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

-- What is protected: a server (an AWS resource) and what to take from it.
CREATE TABLE workloads (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations(id),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id  uuid REFERENCES aws_connections(id) ON DELETE SET NULL,
  region         text,
  resource_id    text,
  name           text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  adapter        text NOT NULL CHECK (adapter IN ('files', 'splunk-enterprise')),
  paths          text[] NOT NULL DEFAULT '{}',
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE recovery_points (
  id                 uuid PRIMARY KEY,
  org_id             uuid NOT NULL REFERENCES organizations(id),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  workload_id        uuid REFERENCES workloads(id) ON DELETE SET NULL,
  label              text NOT NULL CHECK (length(label) BETWEEN 1 AND 200),
  status             text NOT NULL CHECK (status IN ('running', 'complete', 'incomplete', 'failed')),
  provenance         text NOT NULL CHECK (provenance IN ('real', 'lab', 'fixture')),
  store              text NOT NULL,
  manifest           jsonb,
  files              integer,
  bytes              bigint,
  chunks             integer,
  error              text,
  created_by         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  completed_at       timestamptz,
  -- Integrity: the last check of the stored chunks and signature (not a restore).
  integrity_at       timestamptz,
  integrity          jsonb,
  -- Restore-tested and verified are set only by a restore rehearsal (Phase 4c).
  restore_tested_at  timestamptz,
  restore_test       jsonb,
  verified_at        timestamptz
);
CREATE INDEX recovery_points_tenant ON recovery_points (tenant_id, created_at DESC);

CREATE TABLE backup_copies (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES organizations(id),
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  recovery_point_id  uuid NOT NULL REFERENCES recovery_points(id) ON DELETE CASCADE,
  destination_id     uuid NOT NULL REFERENCES backup_destinations(id) ON DELETE CASCADE,
  status             text NOT NULL CHECK (status IN ('copying', 'verified', 'failed')),
  report             jsonb,
  error              text,
  requested_by       uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  finished_at        timestamptz
);

ALTER TABLE signing_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE signing_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY org_scope ON signing_keys USING (org_id = opsx_org());
GRANT SELECT, INSERT, UPDATE ON signing_keys TO opsx_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['backup_destinations', 'workloads', 'recovery_points', 'backup_copies'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_scope ON %I USING (org_id = opsx_org() AND tenant_id = ANY (opsx_tenants()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO opsx_app', t);
  END LOOP;
END $$;
