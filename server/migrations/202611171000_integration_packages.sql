-- Workflow Studio U6 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.5): integration packages. A package describes an
-- API as data; its operations become workflow nodes once a SOC lead or admin who didn't import it approves it.
-- Only one version of a package is approved at a time; older versions stay for the record.
CREATE TABLE integration_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL,
  version TEXT NOT NULL,
  name TEXT NOT NULL,
  manifest JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'disabled')),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (key, version),
  CHECK (approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by)
);
CREATE UNIQUE INDEX integration_packages_one_approved ON integration_packages (key) WHERE status = 'approved';
