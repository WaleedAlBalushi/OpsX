-- Universal onboarding (Phase 8, ADR-0018). Additive only.
-- Rollback: ALTER TABLE connections DROP COLUMN enrollment_id; DROP TABLE enrollment_steps; DROP TABLE enrollments;
CREATE TABLE enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,                  -- the adapter: 'aws_account', 'linux_ssm' (onboarding/registry.ts)
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  environment TEXT NOT NULL CHECK (environment IN ('production', 'staging', 'test', 'lab')),
  -- The AWS account enrollment a server is reached through.
  parent_id UUID REFERENCES enrollments(id) ON DELETE SET NULL,
  server_id UUID REFERENCES servers(id) ON DELETE SET NULL,
  -- What this enrollment is for, so the same thing is never enrolled twice ("aws:251783195338", "ec2:i-0abc").
  target TEXT NOT NULL,
  capabilities TEXT[] NOT NULL CHECK (cardinality(capabilities) > 0),
  input JSONB NOT NULL DEFAULT '{}'::jsonb,   -- adapter settings, never secrets
  facts JSONB NOT NULL DEFAULT '{}'::jsonb,   -- what the steps found, never secrets
  state TEXT NOT NULL CHECK (state IN ('awaiting_approval', 'running', 'needs_you', 'active', 'failed', 'cancelled')),
  -- A one-time private key (sealed) that answers pasted back by a person are encrypted for.
  key_secret_id UUID REFERENCES secrets(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  -- One runner at a time; a crashed runner's lease runs out and the next one re-checks the step.
  lease_until TIMESTAMPTZ,
  next_run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX enrollments_target_unique ON enrollments (provider, target) WHERE state <> 'cancelled';
CREATE INDEX enrollments_due_idx ON enrollments (next_run_at) WHERE state IN ('running', 'needs_you');

CREATE TABLE enrollment_steps (
  id BIGSERIAL PRIMARY KEY,
  enrollment_id UUID NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  key TEXT NOT NULL,                       -- 'verify:files'
  stage TEXT NOT NULL CHECK (stage IN ('discover', 'identify', 'plan', 'authorize', 'install', 'configure', 'connect', 'verify', 'monitor')),
  title TEXT NOT NULL,
  position INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'running', 'done', 'unavailable', 'needs_you', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  detail TEXT,
  evidence JSONB,
  help JSONB,                              -- { why, where, command | instructions, paste }
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  UNIQUE (enrollment_id, key)              -- a repeated run updates the row, it never adds one
);

ALTER TABLE connections ADD COLUMN enrollment_id UUID REFERENCES enrollments(id) ON DELETE SET NULL;
CREATE INDEX connections_enrollment_idx ON connections (enrollment_id);
