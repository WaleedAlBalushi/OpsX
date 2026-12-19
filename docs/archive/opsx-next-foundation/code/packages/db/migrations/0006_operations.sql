-- OpsX Next · 0006 Operations (Phase 3a). Every change to AWS is a request: preview → (approvals) → precheck →
-- execute → read-back → evidence (docs/02-architecture.md §3.2, D9). Nothing here runs a change by itself: the
-- OperationWorkflow does, through an Operator role the customer's administrator deployed.

-- Kill switch: one per organization. While on, no operation sends anything to AWS.
ALTER TABLE organizations
  ADD COLUMN operations_paused        boolean NOT NULL DEFAULT false,
  ADD COLUMN operations_paused_at     timestamptz,
  ADD COLUMN operations_paused_by     uuid REFERENCES users(id),
  ADD COLUMN operations_pause_reason  text CHECK (length(operations_pause_reason) <= 500);

-- Which Operator tiers the customer deployed for this connection (none by default: OpsX can't change anything).
ALTER TABLE aws_connections
  ADD COLUMN operator_tiers       text[] NOT NULL DEFAULT '{}' CHECK (operator_tiers <@ ARRAY['routine', 'modify']::text[]),
  ADD COLUMN operator_checked_at  timestamptz,
  ADD COLUMN operator_check       jsonb;

-- Who may request what (deny > approve > allow; no rule = denied). The D9 approval matrix applies on top, as a floor.
CREATE TABLE operation_policies (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES organizations(id),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  effect         text NOT NULL CHECK (effect IN ('allow', 'approve', 'deny')),
  roles          text[] NOT NULL CHECK (cardinality(roles) > 0 AND roles <@ ARRAY['viewer', 'engineer', 'approver', 'security_admin', 'tenant_admin', 'platform_admin']::text[]),
  actions        text[] NOT NULL DEFAULT '{}',
  connection_id  uuid REFERENCES aws_connections(id) ON DELETE CASCADE,
  region         text CHECK (region ~ '^[a-z]{2}(-gov)?-[a-z]+-\d$'),
  resource_type  text CHECK (length(resource_type) <= 60),
  environment    text CHECK (environment IN ('production', 'non_production')),
  note           text NOT NULL CHECK (length(note) BETWEEN 1 AND 300),
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX operation_policies_tenant ON operation_policies (tenant_id);

-- A preview: what OpsX read just now, through the read-only role. A request must point at one (15 min), so risk,
-- environment and the state hash come from OpsX's own read, never from the browser.
CREATE TABLE operation_previews (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES organizations(id),
  tenant_id           uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  connection_id       uuid NOT NULL REFERENCES aws_connections(id) ON DELETE CASCADE,
  region              text NOT NULL,
  resource_type       text NOT NULL,
  resource_id         text NOT NULL,
  resource_name       text,
  action              text NOT NULL,
  input               jsonb NOT NULL DEFAULT '{}'::jsonb,
  live                jsonb NOT NULL,
  state_hash          text NOT NULL,
  plan                jsonb NOT NULL,
  risk                text NOT NULL CHECK (risk IN ('low', 'medium', 'high', 'critical')),
  environment         text NOT NULL CHECK (environment IN ('production', 'non_production')),
  environment_reason  text NOT NULL,
  previewed_by        uuid NOT NULL REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);

CREATE SEQUENCE operation_number_seq;

CREATE TABLE operations (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number                   bigint NOT NULL UNIQUE DEFAULT nextval('operation_number_seq'),
  org_id                   uuid NOT NULL REFERENCES organizations(id),
  tenant_id                uuid NOT NULL REFERENCES tenants(id),
  connection_id            uuid NOT NULL REFERENCES aws_connections(id),
  region                   text NOT NULL,
  resource_type            text NOT NULL,
  resource_id              text NOT NULL,
  resource_name            text,
  action                   text NOT NULL,
  tier                     text NOT NULL CHECK (tier IN ('routine', 'modify')),
  input                    jsonb NOT NULL DEFAULT '{}'::jsonb,
  risk                     text NOT NULL CHECK (risk IN ('low', 'medium', 'high', 'critical')),
  environment              text NOT NULL CHECK (environment IN ('production', 'non_production')),
  environment_reason       text NOT NULL,
  state_hash               text NOT NULL,
  plan                     jsonb NOT NULL,
  decision                 jsonb NOT NULL,
  approvals_required       smallint NOT NULL CHECK (approvals_required BETWEEN 0 AND 2),
  security_admin_required  boolean NOT NULL DEFAULT false,
  requested_by             uuid NOT NULL REFERENCES users(id),
  idempotency_key          text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 100),
  status                   text NOT NULL CHECK (status IN (
                             'awaiting_approval', 'ready', 'paused', 'executing', 'verifying',
                             'succeeded', 'failed', 'unknown', 'rejected', 'expired', 'cancelled')),
  before_state             jsonb,
  after_state              jsonb,
  result                   jsonb NOT NULL DEFAULT '{}'::jsonb,
  error                    text,
  workflow_id              text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  approved_at              timestamptz,
  sent_at                  timestamptz,
  finished_at              timestamptz,
  expires_at               timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  UNIQUE (tenant_id, requested_by, idempotency_key)
);
CREATE INDEX operations_tenant ON operations (tenant_id, created_at DESC);
CREATE INDEX operations_open ON operations (org_id, status) WHERE status IN ('awaiting_approval', 'ready', 'paused', 'executing', 'verifying');
CREATE INDEX operations_resource ON operations (connection_id, resource_id, created_at DESC);

-- Approvals and rejections. Requester ≠ approver is enforced here (D9 §2), not only in the API.
CREATE TABLE operation_approvals (
  operation_id  uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  org_id        uuid NOT NULL REFERENCES organizations(id),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  user_id       uuid NOT NULL REFERENCES users(id),
  requested_by  uuid NOT NULL REFERENCES users(id),
  decision      text NOT NULL CHECK (decision IN ('approve', 'reject')),
  roles         text[] NOT NULL DEFAULT '{}',
  note          text CHECK (length(note) <= 500),
  decided_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (operation_id, user_id),
  CHECK (user_id <> requested_by)
);

CREATE FUNCTION opsx_approval_matches_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM operations o WHERE o.id = NEW.operation_id AND o.requested_by = NEW.requested_by
                   AND o.tenant_id = NEW.tenant_id AND o.org_id = NEW.org_id) THEN
    RAISE EXCEPTION 'approval does not match its operation' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER operation_approvals_match BEFORE INSERT ON operation_approvals
  FOR EACH ROW EXECUTE FUNCTION opsx_approval_matches_request();

-- What happened, step by step (shown live in Operations Studio).
CREATE TABLE operation_steps (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operation_id  uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  org_id        uuid NOT NULL REFERENCES organizations(id),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  at            timestamptz NOT NULL DEFAULT now(),
  name          text NOT NULL CHECK (name ~ '^[a-z][a-z_]*$'),
  detail        text CHECK (length(detail) <= 2000)
);
CREATE INDEX operation_steps_op ON operation_steps (operation_id, id);

-- One operation at a time per resource (the concurrent-lock case in D12).
CREATE TABLE resource_locks (
  connection_id  uuid NOT NULL REFERENCES aws_connections(id) ON DELETE CASCADE,
  region         text NOT NULL,
  resource_id    text NOT NULL,
  org_id         uuid NOT NULL REFERENCES organizations(id),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  operation_id   uuid NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  acquired_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_id, region, resource_id)
);

-- Approvals and steps are append-only, like the activity log.
CREATE FUNCTION opsx_append_only_ops() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% refused)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER operation_approvals_append_only BEFORE UPDATE OR DELETE ON operation_approvals
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION opsx_append_only_ops();
CREATE TRIGGER operation_steps_append_only BEFORE UPDATE OR DELETE ON operation_steps
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION opsx_append_only_ops();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['operation_policies', 'operation_previews', 'operations', 'operation_approvals', 'operation_steps', 'resource_locks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_scope ON %I USING (org_id = opsx_org() AND tenant_id = ANY (opsx_tenants()))', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON operation_policies, operation_previews, operations, resource_locks TO opsx_app;
GRANT SELECT, INSERT ON operation_approvals, operation_steps TO opsx_app;
GRANT USAGE ON SEQUENCE operation_number_seq TO opsx_app;
