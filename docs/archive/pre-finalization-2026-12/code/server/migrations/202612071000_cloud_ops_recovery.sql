-- Cloud Operations Phases 2b–5 (docs/CLOUD_OPERATIONS_PLAN.md): change tiers modify and build, restore tests (the
-- evidence for "recovery verified"), versioned infrastructure templates, clone plans, recovery plans and their drills.
-- Rollback: DROP TABLE recovery_drills, recovery_plans, clone_plans, infra_templates, restore_tests;
--           restore the tier check to ('routine').
ALTER TABLE aws_change_connections DROP CONSTRAINT aws_change_connections_tier_check;
ALTER TABLE aws_change_connections ADD CONSTRAINT aws_change_connections_tier_check
  CHECK (tier IN ('routine', 'modify', 'build'));

CREATE TABLE restore_tests (
  id BIGSERIAL PRIMARY KEY,
  operation_id UUID REFERENCES operations(id) ON DELETE SET NULL,
  account_ref UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'volume' CHECK (level IN ('volume')),
  ok BOOLEAN NOT NULL,
  available_after_s INTEGER,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX restore_tests_snapshot_idx ON restore_tests (account_ref, snapshot_id, at DESC);

-- One row per version; a new version never changes an old one.
CREATE TABLE infra_templates (
  id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  note TEXT CHECK (length(note) <= 1000),
  account_ref UUID REFERENCES aws_accounts(id) ON DELETE SET NULL,
  region TEXT NOT NULL,
  vpc_id TEXT NOT NULL,
  body JSONB NOT NULL,
  parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
  manual JSONB NOT NULL DEFAULT '[]'::jsonb,
  resources JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, version)
);

CREATE TABLE clone_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  template_id UUID NOT NULL,
  template_version INTEGER NOT NULL,
  target_account_ref UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  target_region TEXT NOT NULL,
  stack_name TEXT NOT NULL,
  steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (template_id, template_version) REFERENCES infra_templates(id, version)
);

CREATE TABLE recovery_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  account_ref UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  dr_region TEXT NOT NULL CHECK (dr_region <> region),
  rpo_minutes INTEGER NOT NULL CHECK (rpo_minutes > 0),
  rto_minutes INTEGER NOT NULL CHECK (rto_minutes > 0),
  template_id UUID,
  template_version INTEGER,
  instances TEXT[] NOT NULL DEFAULT '{}',
  volumes TEXT[] NOT NULL DEFAULT '{}',
  stack_name TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (template_id, template_version) REFERENCES infra_templates(id, version)
);

-- What a person recorded after a drill or a real failover: measured, never estimated.
CREATE TABLE recovery_drills (
  id BIGSERIAL PRIMARY KEY,
  plan_id UUID NOT NULL REFERENCES recovery_plans(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('drill', 'failover', 'failback')),
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL CHECK (finished_at >= started_at),
  result TEXT NOT NULL CHECK (result IN ('succeeded', 'partial', 'failed')),
  data_point TIMESTAMPTZ,              -- newest data present after recovery: the measured RPO
  notes TEXT CHECK (length(notes) <= 4000),
  operations UUID[] NOT NULL DEFAULT '{}',
  recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
