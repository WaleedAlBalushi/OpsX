-- AWS Account Intelligence A1 (docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md): any resource type from a registered collector,
-- typed links with their evidence, OpsX-observed changes, coverage per account × Region × collector, refresh requests.
-- Read-only towards AWS: these tables hold OpsX's own records of what it read.

-- Resources: any type a collector owns (no fixed list). Existing EC2 / EBS rows keep their type names.
ALTER TABLE aws_resources DROP CONSTRAINT IF EXISTS aws_resources_type_check;
ALTER TABLE aws_resources
  ADD CONSTRAINT aws_resources_type_format CHECK (type ~ '^[a-z][a-z0-9_]{1,63}$'),
  ADD COLUMN collector TEXT,
  ADD COLUMN arn TEXT,
  ADD COLUMN service TEXT,
  ADD COLUMN category TEXT,
  -- Where the record came from: a service API (deep), AWS Config, or Resource Explorer (seen, not modelled).
  ADD COLUMN source TEXT NOT NULL DEFAULT 'api' CHECK (source IN ('api', 'config', 'resource_explorer')),
  -- AWS's own time for the record when it gives one (e.g. Resource Explorer LastReportedAt).
  ADD COLUMN source_time TIMESTAMPTZ,
  -- Hash of name, state, tags and configuration (volatile health values excluded): a difference is a change.
  ADD COLUMN config_hash TEXT;
UPDATE aws_resources SET collector = 'ec2.instances', service = 'ec2', category = 'compute' WHERE type = 'ec2_instance';
UPDATE aws_resources SET collector = 'ec2.volumes', service = 'ec2', category = 'storage' WHERE type = 'ebs_volume';
ALTER TABLE aws_resources ALTER COLUMN collector SET NOT NULL;
CREATE INDEX aws_resources_collector_idx ON aws_resources (account_id, collector, region);
CREATE INDEX aws_resources_category_idx ON aws_resources (account_id, category) WHERE gone_at IS NULL;

-- Typed relationships between resources, each with the evidence it was read from. Replaced on every successful read
-- of the collector that produced it. Layer: configured (read from AWS), measured (traffic evidence, e.g. VPC Flow
-- Logs, not collected without approval), inferred (a suggestion, never a working connection).
CREATE TABLE aws_resource_links (
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  collector TEXT NOT NULL,
  from_type TEXT NOT NULL,
  from_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  to_type TEXT NOT NULL,
  to_id TEXT NOT NULL,
  layer TEXT NOT NULL DEFAULT 'configured' CHECK (layer IN ('configured', 'measured', 'inferred')),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, collector, region, from_type, from_id, relation, to_type, to_id)
);
CREATE INDEX aws_resource_links_to_idx ON aws_resource_links (account_id, to_type, to_id);
CREATE INDEX aws_resource_links_from_idx ON aws_resource_links (account_id, from_type, from_id);

-- Changes OpsX observed between two reads (and, from A3, CloudTrail and Config). The first read of a collector is the
-- baseline and records no changes.
CREATE TABLE aws_resource_changes (
  id BIGSERIAL PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('created', 'changed', 'deleted')),
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source TEXT NOT NULL CHECK (source IN ('opsx_diff', 'cloudtrail', 'config')),
  fields TEXT[] NOT NULL DEFAULT '{}',
  before JSONB,
  after JSONB
);
CREATE INDEX aws_resource_changes_at_idx ON aws_resource_changes (account_id, at DESC);
CREATE INDEX aws_resource_changes_res_idx ON aws_resource_changes (account_id, type, resource_id, at DESC);

-- What OpsX can see: one row per account × Region × collector. A permission error is 'denied', never "0 resources".
CREATE TABLE aws_coverage (
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT NOT NULL,
  collector TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('complete', 'partial', 'denied', 'not_enabled', 'not_supported', 'failed', 'never')),
  count INT,
  last_attempt TIMESTAMPTZ,
  last_success TIMESTAMPTZ,
  duration_ms INT,
  error TEXT,
  missing_action TEXT,
  note TEXT,
  PRIMARY KEY (account_id, region, collector)
);

-- Region scope: 'all' = every Region enabled in the account (read with ec2:DescribeRegions, never enabled by OpsX)
-- minus the excluded ones; 'list' = only `regions`. Collectors an admin switched off are skipped and left out of the
-- generated IAM policy.
ALTER TABLE aws_accounts DROP CONSTRAINT IF EXISTS aws_accounts_regions_check;
ALTER TABLE aws_accounts
  ADD CONSTRAINT aws_accounts_regions_check CHECK (cardinality(regions) BETWEEN 1 AND 40),
  ADD COLUMN region_mode TEXT NOT NULL DEFAULT 'list' CHECK (region_mode IN ('all', 'list')),
  ADD COLUMN excluded_regions TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN enabled_regions TEXT[],
  ADD COLUMN enabled_regions_at TIMESTAMPTZ,
  ADD COLUMN collectors_off TEXT[] NOT NULL DEFAULT '{}';

-- "Read now" from a person, and (A3) targeted re-reads after a CloudTrail write event.
CREATE TABLE aws_refresh_requests (
  id BIGSERIAL PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES aws_accounts(id) ON DELETE CASCADE,
  region TEXT,
  collector TEXT,
  reason TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  done_at TIMESTAMPTZ
);
CREATE INDEX aws_refresh_requests_open_idx ON aws_refresh_requests (requested_at) WHERE done_at IS NULL;

-- The aws-collector process reports here, so pages can say "collector not running" instead of showing old data.
CREATE TABLE aws_collector_state (
  id TEXT PRIMARY KEY,
  heartbeat_at TIMESTAMPTZ NOT NULL,
  last_cycle JSONB
);
