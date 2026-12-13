-- Complete accountability (docs/security/audit.md): every change of a configuration row is recorded by the database itself,
-- with who and what caused it, so it doesn't depend on a page, a route or a job remembering to write it down.
-- Rollback: DROP the record_change triggers, FUNCTION record_change(), TABLE record_changes, TABLE splunk_changes.

-- Who acted, in which role, from where, and the id that ties entries of one request and one operation together.
ALTER TABLE audit_log ADD COLUMN actor_role TEXT, ADD COLUMN origin TEXT, ADD COLUMN request_id TEXT, ADD COLUMN correlation_id TEXT;
CREATE INDEX audit_log_request_idx ON audit_log (request_id) WHERE request_id IS NOT NULL;

-- One changed configuration row: what differed before and after. Secrets are replaced before they are written here.
CREATE TABLE record_changes (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  table_name TEXT NOT NULL,
  row_key TEXT NOT NULL,
  label TEXT,                  -- the row's name, for people
  customer_id UUID,
  op TEXT NOT NULL CHECK (op IN ('created', 'updated', 'deleted')),
  before JSONB,
  after JSONB,
  request_id TEXT,             -- the request, job run or operation; NULL = nothing in OpsX claims it
  actor_user_id UUID,
  actor TEXT,
  actor_role TEXT,
  origin TEXT                  -- NULL = changed directly in the database
);
CREATE INDEX record_changes_request_idx ON record_changes (request_id) WHERE request_id IS NOT NULL;

CREATE FUNCTION record_change() RETURNS trigger AS $$
DECLARE
  -- Times, reads and counters say how something is doing, not what someone decided.
  noise CONSTANT TEXT := '(_at|^last_.*|^next_.*|_until)$';
  hidden CONSTANT TEXT := '(secret|password|token|ciphertext|sealed|_enc|private)';
  o JSONB := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n JSONB := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  r JSONB := COALESCE(n, o);
  skip TEXT[] := string_to_array(TG_ARGV[1], ',');
  b JSONB; a JSONB; k TEXT; key TEXT; ctx JSONB;
BEGIN
  -- A yes or no about a secret (include_secrets) is no secret.
  SELECT jsonb_object_agg(e.key, e.value) FILTER (WHERE TG_OP <> 'INSERT'), jsonb_object_agg(e.key, e.now) FILTER (WHERE TG_OP <> 'DELETE') INTO b, a
  FROM (SELECT x.key, CASE WHEN x.key ~ hidden AND jsonb_typeof(r->x.key) <> 'boolean' THEN CASE WHEN o->x.key IS NULL OR o->x.key = 'null' THEN 'null'::jsonb ELSE '"[hidden]"'::jsonb END ELSE o->x.key END AS value,
          CASE WHEN x.key ~ hidden AND jsonb_typeof(r->x.key) <> 'boolean' THEN CASE WHEN n->x.key IS NULL OR n->x.key = 'null' THEN 'null'::jsonb WHEN o IS NULL THEN '"[hidden]"'::jsonb ELSE '"[hidden, new]"'::jsonb END ELSE n->x.key END AS now
        FROM jsonb_object_keys(r) AS x(key)
        WHERE x.key !~ noise AND NOT (x.key = ANY (skip)) AND (TG_OP <> 'UPDATE' OR o->x.key IS DISTINCT FROM n->x.key)) e;
  IF TG_OP = 'UPDATE' AND b IS NULL THEN RETURN NULL; END IF;
  IF TG_ARGV[0] = '' THEN key := r->>'id';
  ELSE FOREACH k IN ARRAY string_to_array(TG_ARGV[0], ',') LOOP key := concat_ws('/', key, r->>k); END LOOP;
  END IF;
  ctx := NULLIF(current_setting('opsx.ctx', true), '')::jsonb;
  INSERT INTO record_changes (table_name, row_key, label, customer_id, op, before, after, request_id, actor_user_id, actor, actor_role, origin)
  VALUES (TG_TABLE_NAME, COALESCE(key, '?'), left(COALESCE(r->>'name', r->>'username', r->>'subject', r->>'address', r->>'title', r->>'index_name', r->>'path', r->>'pattern', r->>'purpose'), 200),
    CASE WHEN TG_TABLE_NAME = 'customers' THEN (r->>'id')::uuid ELSE (r->>'customer_id')::uuid END,
    CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'UPDATE' THEN 'updated' ELSE 'deleted' END,
    b, a, ctx->>'r', (ctx->>'u')::uuid, ctx->>'a', ctx->>'p', ctx->>'o');
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON aws_account_customers FOR EACH ROW EXECUTE FUNCTION record_change('account_id,customer_id', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON aws_accounts FOR EACH ROW EXECUTE FUNCTION record_change('', 'identity,enabled_regions,doctor');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON aws_billing FOR EACH ROW EXECUTE FUNCTION record_change('', 'identity,doctor,parts,last_refresh');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON aws_change_connections FOR EACH ROW EXECUTE FUNCTION record_change('', 'doctor');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON aws_customer_tag_rules FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON backup_policies FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON backup_repos FOR EACH ROW EXECUTE FUNCTION record_change('', 'stored_bytes,s3_bytes,s3_objects,check_ok,check_detail,measure_error,escrow_keys');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON backup_storage FOR EACH ROW EXECUTE FUNCTION record_change('', 'test_state,test_result,test_data');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON baseline_items FOR EACH ROW EXECUTE FUNCTION record_change('', 'fact_id');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON change_requests FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON change_settings FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON clone_plans FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON command_rules FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON connections FOR EACH ROW EXECUTE FUNCTION record_change('', 'status');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON customer_indexes FOR EACH ROW EXECUTE FUNCTION record_change('connection_id,index_name', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON customers FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON enrollments FOR EACH ROW EXECUTE FUNCTION record_change('', 'facts,state,input,server_id');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON execution_bindings FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON infra_templates FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON integration_packages FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON mail_oauth_apps FOR EACH ROW EXECUTE FUNCTION record_change('provider', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON maintenance_windows FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON operation_policies FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON operation_settings FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON recovery_agents FOR EACH ROW EXECUTE FUNCTION record_change('server_id', 'agent_info,discovery_state,discovery_started_by,discovery_error,summary,inventory,inventory_sha256,changes');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON recovery_custom_paths FOR EACH ROW EXECUTE FUNCTION record_change('server_id,path', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON recovery_keys FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON recovery_plans FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON recovery_schedules FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON recovery_signatures FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON recovery_stores FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON secrets FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON server_access_checks FOR EACH ROW EXECUTE FUNCTION record_change('server_id,connection_id', 'status,detail,offered_host_key');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON server_file_access FOR EACH ROW EXECUTE FUNCTION record_change('server_id', 'last_info');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON servers FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON spl_search_versions FOR EACH ROW EXECUTE FUNCTION record_change('search_id,version', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON spl_searches FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON splunk_config_access FOR EACH ROW EXECUTE FUNCTION record_change('splunk_connection_id', 'last_info');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON splunk_controls FOR EACH ROW EXECUTE FUNCTION record_change('splunk_connection_id', 'last_status');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON splunk_search_access FOR EACH ROW EXECUTE FUNCTION record_change('splunk_connection_id', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON topology_links FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON topology_nodes FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON user_customers FOR EACH ROW EXECUTE FUNCTION record_change('user_id,customer_id', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON user_mail_accounts FOR EACH ROW EXECUTE FUNCTION record_change('', 'status,last_error');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON user_oauth_apps FOR EACH ROW EXECUTE FUNCTION record_change('user_id,provider', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION record_change('', 'failed_attempts,mfa_last_step');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON workflow_settings FOR EACH ROW EXECUTE FUNCTION record_change('', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON workflow_versions FOR EACH ROW EXECUTE FUNCTION record_change('workflow_id,version', '');
CREATE TRIGGER record_change AFTER INSERT OR UPDATE OR DELETE ON workflows FOR EACH ROW EXECUTE FUNCTION record_change('', '');

-- Append-only, like the audit log and the activity log. Only the yearly retention may remove old rows.
CREATE FUNCTION record_changes_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('opsx.activity_retention', true) = 'on' AND OLD.at < NOW() - interval '365 days' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'record_changes is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER record_changes_append_only BEFORE UPDATE OR DELETE ON record_changes FOR EACH ROW EXECUTE FUNCTION record_changes_guard();
-- TRUNCATE passes row triggers by, so the three logs refuse it on their own.
CREATE FUNCTION log_no_truncate() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION log_no_truncate();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON activity_events FOR EACH STATEMENT EXECUTE FUNCTION log_no_truncate();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON record_changes FOR EACH STATEMENT EXECUTE FUNCTION log_no_truncate();

-- Configuration changed in Splunk itself, as Splunk's own change tracker (_configtracker, Splunk 9 and newer) reports it.
CREATE TABLE splunk_changes (
  id BIGSERIAL PRIMARY KEY,
  connection_id UUID NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  path TEXT NOT NULL,
  action TEXT NOT NULL,
  stanza TEXT,
  before JSONB,
  after JSONB,
  fingerprint TEXT NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, fingerprint)
);

ALTER TABLE activity_events DROP CONSTRAINT activity_events_source_check;
ALTER TABLE activity_events ADD CONSTRAINT activity_events_source_check CHECK (source IN ('opsx', 'aws_cloudtrail', 'aws_change', 'workflow', 'change_verify', 'record', 'splunk_change'));
ALTER TABLE activity_events DROP CONSTRAINT activity_events_platform_check;
ALTER TABLE activity_events ADD CONSTRAINT activity_events_platform_check CHECK (platform IN ('opsx', 'aws', 'splunk'));
CREATE INDEX activity_events_correlation_idx ON activity_events ((evidence->>'correlation_id'));
