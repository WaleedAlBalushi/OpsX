-- Service catalog (R4 Step A, 2026-11-05): Services → Packages → Customer Service Agreements.
-- A service is a managed service with several requirements, each with its own verification type. A package bundles
-- service versions. A customer agreement (versioned, approved, effective on a date) holds what the customer expects:
-- a base package, add-ons and custom requirements, with the customer's own values and scope.
-- Approval: operational requirements by a SOC Lead / Admin, contractual commitments by the agreement's named contract
-- owner (or an Admin); nobody approves their own change. The previous agreement stays active until the new one starts.
-- Existing data is kept: package free-text lines become "not automatically verifiable" requirements of a migrated
-- service, and package assignments become draft agreements (v1) that a person reviews and submits.
-- Rollback: DROP TABLE requirement_confirmations, agreement_requirements, service_agreements, package_services,
--           catalog_requirements, catalog_services; ALTER TABLE service_packages DROP COLUMN status, DROP COLUMN family_id;

CREATE TABLE catalog_services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id UUID NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  category TEXT CHECK (length(category) <= 60),
  description TEXT CHECK (length(description) <= 2000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (family_id, version)
);

CREATE TABLE catalog_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id UUID NOT NULL REFERENCES catalog_services(id) ON DELETE CASCADE,
  -- Stable across versions of the service, so agreements and confirmations follow it.
  key TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL CHECK (kind IN ('source_count', 'reporting_level', 'steady_logtype', 'event_logtype',
    'ingestion_allowance', 'retention', 'response_targets', 'infra_health', 'manual')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  params JSONB NOT NULL DEFAULT '{}',
  contractual BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (service_id, key)
);

ALTER TABLE service_packages
  ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft', 'active', 'retired')),
  ADD COLUMN family_id UUID;
UPDATE service_packages SET family_id = id WHERE family_id IS NULL;
ALTER TABLE service_packages ALTER COLUMN family_id SET NOT NULL, ALTER COLUMN family_id SET DEFAULT gen_random_uuid();

CREATE TABLE package_services (
  package_id UUID NOT NULL REFERENCES service_packages(id) ON DELETE CASCADE,
  service_id UUID NOT NULL REFERENCES catalog_services(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (package_id, service_id)
);

CREATE TABLE service_agreements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'submitted', 'approved', 'active', 'superseded', 'rejected', 'withdrawn')),
  package_id UUID REFERENCES service_packages(id) ON DELETE RESTRICT,
  contract_ref TEXT CHECK (length(contract_ref) <= 120),
  contract_owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  effective_from DATE,
  effective_to DATE,
  reason TEXT CHECK (length(reason) <= 1000),
  -- Which approvals this version needs (from its differences with the active one) and who gave them.
  needs_ops BOOLEAN NOT NULL DEFAULT FALSE,
  needs_contract BOOLEAN NOT NULL DEFAULT FALSE,
  ops_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ops_at TIMESTAMPTZ,
  contract_by UUID REFERENCES users(id) ON DELETE SET NULL,
  contract_at TIMESTAMPTZ,
  decision_note TEXT CHECK (length(decision_note) <= 1000),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  activated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (customer_id, version),
  CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);
CREATE UNIQUE INDEX service_agreements_one_active ON service_agreements (customer_id) WHERE status = 'active';
-- One version in progress at a time (draft, waiting for approval, or approved and waiting for its date).
CREATE UNIQUE INDEX service_agreements_one_pending ON service_agreements (customer_id)
  WHERE status IN ('draft', 'submitted', 'approved');

CREATE TABLE agreement_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id UUID NOT NULL REFERENCES service_agreements(id) ON DELETE CASCADE,
  -- Stable across agreement versions (confirmations and, in Step B, source mappings follow it).
  key TEXT NOT NULL,
  service_id UUID REFERENCES catalog_services(id) ON DELETE RESTRICT,
  service_name TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('package', 'addon', 'custom')),
  kind TEXT NOT NULL CHECK (kind IN ('source_count', 'reporting_level', 'steady_logtype', 'event_logtype',
    'ingestion_allowance', 'retention', 'response_targets', 'infra_health', 'manual')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  params JSONB NOT NULL DEFAULT '{}',
  contractual BOOLEAN NOT NULL DEFAULT FALSE,
  -- Which Splunk connections and indexes it applies to (dedicated, shared, several Regions); empty = the customer's own.
  scope JSONB NOT NULL DEFAULT '{}',
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE (agreement_id, key)
);

-- Manual confirmation of a requirement OpsX cannot verify: who, when, the supporting reference, next review.
CREATE TABLE requirement_confirmations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reference TEXT NOT NULL CHECK (length(reference) BETWEEN 3 AND 300),
  note TEXT CHECK (length(note) <= 1000),
  next_review DATE
);
CREATE INDEX requirement_confirmations_idx ON requirement_confirmations (customer_id, key, confirmed_at DESC);

-- Keep existing data: each package's free-text lines become one migrated service of "not automatically verifiable"
-- requirements, added to that package; each package assignment becomes a draft agreement (v1) to review.
DO $$
DECLARE
  p RECORD;
  e RECORD;
  c RECORD;
  svc UUID;
  agr UUID;
  n INTEGER;
BEGIN
  FOR p IN SELECT * FROM service_packages LOOP
    IF EXISTS (SELECT 1 FROM package_expectations WHERE package_id = p.id) THEN
      INSERT INTO catalog_services (family_id, name, category, description, status)
      VALUES (gen_random_uuid(), left(p.name || ' · listed commitments', 120), 'Migrated',
        'Kept from the package''s free-text lines (2026-11-05). Not automatically verifiable until a person turns them into measurable requirements.',
        'active')
      RETURNING id INTO svc;
      n := 0;
      FOR e IN SELECT * FROM package_expectations WHERE package_id = p.id ORDER BY area, name LOOP
        INSERT INTO catalog_requirements (service_id, key, position, kind, name, params, contractual)
        VALUES (svc, 'm-' || e.id::text, n, 'manual', left(e.name, 160),
          jsonb_build_object('text', coalesce(e.description, e.name), 'area', e.area::text), TRUE);
        n := n + 1;
      END LOOP;
      INSERT INTO package_services (package_id, service_id, position) VALUES (p.id, svc, 0);
    END IF;
  END LOOP;

  FOR c IN SELECT customer_id, array_agg(package_id ORDER BY assigned_at) AS packages
           FROM customer_packages GROUP BY customer_id LOOP
    INSERT INTO service_agreements (customer_id, version, status, package_id, reason)
    VALUES (c.customer_id, 1, 'draft', c.packages[1],
      'Migrated from the package assignment (2026-11-05). Review the requirements and values, then submit for approval.')
    RETURNING id INTO agr;
    INSERT INTO agreement_requirements (agreement_id, key, service_id, service_name, origin, kind, name, params,
      contractual, position)
    SELECT agr, r.key, s.id, s.name, CASE WHEN ps.package_id = c.packages[1] THEN 'package' ELSE 'addon' END,
      r.kind, r.name, r.params, r.contractual, row_number() OVER (ORDER BY ps.position, r.position)
    FROM unnest(c.packages) WITH ORDINALITY AS u(package_id, ord)
    JOIN package_services ps ON ps.package_id = u.package_id
    JOIN catalog_services s ON s.id = ps.service_id
    JOIN catalog_requirements r ON r.service_id = s.id;
  END LOOP;
END $$;
