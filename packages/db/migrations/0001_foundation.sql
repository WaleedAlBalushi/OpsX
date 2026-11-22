-- OpsX Next · 0001 foundation: organizations, tenants, users, role bindings, sessions, environments,
-- evidence chain, verification runs. Tenant isolation is enforced here with row-level security
-- (docs/02-architecture.md §4.2). The application connects as `opsx_app` (no BYPASSRLS, not the owner);
-- every table that holds org or tenant data has RLS enabled AND forced.

-- ── Request context ────────────────────────────────────────────────────────────────────────────────
-- Set per transaction by the API and workers (SET LOCAL through set_config(..., true)).
CREATE FUNCTION opsx_org() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('opsx.org_id', true), '')::uuid $$;

CREATE FUNCTION opsx_tenants() RETURNS uuid[] LANGUAGE sql STABLE AS
$$ SELECT coalesce(nullif(current_setting('opsx.tenant_ids', true), '')::uuid[], '{}'::uuid[]) $$;

CREATE FUNCTION opsx_org_wide() RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT coalesce(current_setting('opsx.org_wide', true), '') = 'on' $$;

-- ── Tables ─────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id),
  slug        text NOT NULL CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, slug)
);

CREATE TABLE users (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES organizations(id),
  email                 text NOT NULL UNIQUE CHECK (email = lower(email)),
  name                  text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  password_hash         text NOT NULL,
  must_change_password  boolean NOT NULL DEFAULT false,
  totp_secret_sealed    text,
  totp_enrolled_at      timestamptz,
  totp_last_step        bigint NOT NULL DEFAULT 0,
  status                text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  failed_logins         integer NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  last_login_at         timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE role_bindings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('viewer', 'engineer', 'approver', 'security_admin', 'tenant_admin', 'platform_admin')),
  tenant_id   uuid REFERENCES tenants(id) ON DELETE CASCADE,  -- NULL = org-wide
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (user_id, role, tenant_id)
);

CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES organizations(id),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    text NOT NULL UNIQUE,
  mfa_passed    boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  ip            text,
  user_agent    text
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE environments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind            text NOT NULL CHECK (kind IN ('aws_account', 'azure_subscription', 'onprem_site', 'shared_platform')),
  classification  text NOT NULL CHECK (classification IN ('production', 'non_production', 'lab')),
  external_ref    text CHECK (length(external_ref) <= 200),
  created_by      uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE INDEX environments_tenant ON environments (tenant_id);

-- Evidence: one hash chain per tenant plus one org-level chain (tenant_id NULL).
CREATE TABLE chain_heads (
  org_id      uuid NOT NULL REFERENCES organizations(id),
  tenant_id   uuid REFERENCES tenants(id),
  seq         bigint NOT NULL DEFAULT 0,
  head        text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (org_id, tenant_id)
);

CREATE TABLE activity_events (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id       uuid NOT NULL REFERENCES organizations(id),
  tenant_id    uuid REFERENCES tenants(id),
  seq          bigint NOT NULL,
  occurred_at  timestamptz NOT NULL,
  actor_type   text NOT NULL CHECK (actor_type IN ('user', 'system', 'workflow')),
  actor_id     uuid,
  actor_label  text NOT NULL,
  action       text NOT NULL CHECK (action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  target_type  text,
  target_id    text,
  outcome      text NOT NULL CHECK (outcome IN ('succeeded', 'failed', 'denied')),
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash    text,
  hash         text NOT NULL,
  UNIQUE NULLS NOT DISTINCT (org_id, tenant_id, seq)
);
CREATE INDEX activity_events_time ON activity_events (org_id, occurred_at DESC);
CREATE INDEX activity_events_tenant ON activity_events (tenant_id, occurred_at DESC);

-- Append-only: no update or delete, whoever asks (retention gets its own audited function later).
CREATE FUNCTION opsx_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'activity_events is append-only (% refused)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER activity_events_append_only BEFORE UPDATE OR DELETE ON activity_events
  FOR EACH ROW EXECUTE FUNCTION opsx_append_only();
CREATE TRIGGER activity_events_no_truncate BEFORE TRUNCATE ON activity_events
  FOR EACH STATEMENT EXECUTE FUNCTION opsx_append_only();

-- Durable chain verification runs (Temporal workflow ChainVerification records progress here).
CREATE TABLE verification_runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id),
  workflow_id     text NOT NULL UNIQUE,
  status          text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  requested_by    uuid REFERENCES users(id),
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  chains          integer NOT NULL DEFAULT 0,
  events_checked  bigint NOT NULL DEFAULT 0,
  broken_chains   integer NOT NULL DEFAULT 0,
  result          jsonb NOT NULL DEFAULT '[]'::jsonb
);

-- Platform-level (no org or tenant data): process liveness only.
CREATE TABLE worker_heartbeats (
  worker_id   text PRIMARY KEY,
  task_queue  text NOT NULL,
  version     text NOT NULL,
  last_beat   timestamptz NOT NULL DEFAULT now()
);

-- ── Row-level security ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE organizations     ENABLE ROW LEVEL SECURITY; ALTER TABLE organizations     FORCE ROW LEVEL SECURITY;
ALTER TABLE tenants           ENABLE ROW LEVEL SECURITY; ALTER TABLE tenants           FORCE ROW LEVEL SECURITY;
ALTER TABLE users             ENABLE ROW LEVEL SECURITY; ALTER TABLE users             FORCE ROW LEVEL SECURITY;
ALTER TABLE role_bindings     ENABLE ROW LEVEL SECURITY; ALTER TABLE role_bindings     FORCE ROW LEVEL SECURITY;
ALTER TABLE sessions          ENABLE ROW LEVEL SECURITY; ALTER TABLE sessions          FORCE ROW LEVEL SECURITY;
ALTER TABLE environments      ENABLE ROW LEVEL SECURITY; ALTER TABLE environments      FORCE ROW LEVEL SECURITY;
ALTER TABLE chain_heads       ENABLE ROW LEVEL SECURITY; ALTER TABLE chain_heads       FORCE ROW LEVEL SECURITY;
ALTER TABLE activity_events   ENABLE ROW LEVEL SECURITY; ALTER TABLE activity_events   FORCE ROW LEVEL SECURITY;
ALTER TABLE verification_runs ENABLE ROW LEVEL SECURITY; ALTER TABLE verification_runs FORCE ROW LEVEL SECURITY;

CREATE POLICY org_scope ON organizations USING (id = opsx_org());

-- A tenant is visible only when it is in the request's tenant set; creating one needs an org-wide context.
CREATE POLICY tenant_scope ON tenants
  USING (org_id = opsx_org() AND id = ANY (opsx_tenants()))
  WITH CHECK (org_id = opsx_org() AND (id = ANY (opsx_tenants()) OR opsx_org_wide()));

CREATE POLICY org_scope ON users USING (org_id = opsx_org());
CREATE POLICY org_scope ON sessions USING (org_id = opsx_org());

-- A user always sees their own bindings (needed to build their tenant set at sign-in).
CREATE FUNCTION opsx_user() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('opsx.user_id', true), '')::uuid $$;

CREATE POLICY binding_scope ON role_bindings
  USING (org_id = opsx_org() AND (tenant_id IS NULL OR tenant_id = ANY (opsx_tenants()) OR user_id = opsx_user()));

CREATE POLICY tenant_scope ON environments
  USING (org_id = opsx_org() AND tenant_id = ANY (opsx_tenants()));

CREATE POLICY chain_scope ON chain_heads
  USING (org_id = opsx_org() AND ((tenant_id IS NULL AND opsx_org_wide()) OR tenant_id = ANY (opsx_tenants())));
CREATE POLICY chain_scope ON activity_events
  USING (org_id = opsx_org() AND ((tenant_id IS NULL AND opsx_org_wide()) OR tenant_id = ANY (opsx_tenants())));

CREATE POLICY org_wide_scope ON verification_runs USING (org_id = opsx_org() AND opsx_org_wide());

-- ── Pre-session functions (sign-in, first setup) ───────────────────────────────────────────────────
-- They run before a request has an org context. Owned by `opsx_auth` (NOLOGIN, BYPASSRLS) and return only
-- what the sign-in flow needs. search_path is pinned.

CREATE FUNCTION opsx_setup_needed() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT NOT EXISTS (SELECT 1 FROM users) $$;

CREATE FUNCTION opsx_setup_create(p_org text, p_name text, p_email text, p_password_hash text)
RETURNS TABLE (org_id uuid, user_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE o uuid; u uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('opsx_setup'));  -- two setup requests can't both pass the check
  IF EXISTS (SELECT 1 FROM users) THEN
    RAISE EXCEPTION 'setup already done' USING ERRCODE = 'unique_violation';
  END IF;
  INSERT INTO organizations (name) VALUES (p_org) RETURNING id INTO o;
  INSERT INTO users (org_id, email, name, password_hash) VALUES (o, lower(p_email), p_name, p_password_hash)
    RETURNING id INTO u;
  INSERT INTO role_bindings (org_id, user_id, role, tenant_id, created_by) VALUES (o, u, 'platform_admin', NULL, u);
  RETURN QUERY SELECT o, u;
END $$;

CREATE FUNCTION opsx_auth_find_user(p_email text)
RETURNS TABLE (id uuid, org_id uuid, password_hash text, status text, locked_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT id, org_id, password_hash, status, locked_until FROM users WHERE email = lower(p_email) $$;

CREATE FUNCTION opsx_auth_find_session(p_token_hash text)
RETURNS TABLE (session_id uuid, user_id uuid, org_id uuid, mfa_passed boolean, expires_at timestamptz,
               last_seen_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT s.id, s.user_id, s.org_id, s.mfa_passed, s.expires_at, s.last_seen_at
   FROM sessions s JOIN users u ON u.id = s.user_id
   WHERE s.token_hash = p_token_hash AND s.expires_at > now() AND u.status = 'active' $$;

-- Tenant ids of the caller's own organization (ids only): an org-wide binding sees every tenant, and the
-- tenant policy can't list rows that aren't in the context yet. Refuses any other organization.
CREATE FUNCTION opsx_org_tenant_ids(p_org uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT id FROM tenants WHERE org_id = p_org AND p_org = opsx_org() ORDER BY created_at $$;

-- Organizations for the worker's scheduled jobs (ids only).
CREATE FUNCTION opsx_list_orgs() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
$$ SELECT id FROM organizations ORDER BY created_at $$;

ALTER FUNCTION opsx_setup_needed() OWNER TO opsx_auth;
ALTER FUNCTION opsx_setup_create(text, text, text, text) OWNER TO opsx_auth;
ALTER FUNCTION opsx_auth_find_user(text) OWNER TO opsx_auth;
ALTER FUNCTION opsx_auth_find_session(text) OWNER TO opsx_auth;
ALTER FUNCTION opsx_list_orgs() OWNER TO opsx_auth;
ALTER FUNCTION opsx_org_tenant_ids(uuid) OWNER TO opsx_auth;

GRANT SELECT ON users, organizations, sessions, tenants TO opsx_auth;
GRANT INSERT ON organizations, users, role_bindings TO opsx_auth;

-- ── Application grants ─────────────────────────────────────────────────────────────────────────────
GRANT SELECT, INSERT, UPDATE, DELETE ON organizations, tenants, users, role_bindings, sessions, environments,
  chain_heads, verification_runs, worker_heartbeats TO opsx_app;
GRANT SELECT, INSERT ON activity_events TO opsx_app;
REVOKE ALL ON FUNCTION opsx_setup_needed(), opsx_setup_create(text, text, text, text), opsx_auth_find_user(text),
  opsx_auth_find_session(text), opsx_list_orgs(), opsx_org_tenant_ids(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION opsx_setup_needed(), opsx_setup_create(text, text, text, text), opsx_auth_find_user(text),
  opsx_auth_find_session(text), opsx_list_orgs(), opsx_org_tenant_ids(uuid) TO opsx_app;
