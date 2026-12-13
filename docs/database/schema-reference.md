# Database schema reference

> Generated from a database built by the migrations, with `node docs/tools/database.mjs <container>`. Don't edit by hand: a table's purpose is the comment above its `CREATE TABLE`, or a note in `docs/tools/database-areas.mjs`.

PostgreSQL 17 · 122 tables · 2 views · 252 foreign keys · 82 migrations. How data flows through them, retention and isolation: [the database guide](README.md).

## Contents

| Area | Tables and views |
|---|---|
| [Identity and audit](#identity-and-audit) | [`audit_log`](#audit_log), [`mail_oauth_apps`](#mail_oauth_apps), [`mail_oauth_states`](#mail_oauth_states), [`opsx_installation`](#opsx_installation), [`schema_migrations`](#schema_migrations), [`secrets`](#secrets), [`sessions`](#sessions), [`user_customers`](#user_customers), [`user_mail_accounts`](#user_mail_accounts), [`user_oauth_apps`](#user_oauth_apps), [`users`](#users) |
| [Customers and connections](#customers-and-connections) | [`connections`](#connections), [`customer_indexes`](#customer_indexes), [`customers`](#customers) |
| [Assurance: facts, baselines, results](#assurance-facts-baselines-results) | [`assurance_results`](#assurance_results), [`baseline_items`](#baseline_items), [`delivery_checks`](#delivery_checks), [`discovered_facts`](#discovered_facts), [`discovery_runs`](#discovery_runs), [`kpi_snapshots`](#kpi_snapshots), [`lab_runs`](#lab_runs), [`volume_hours`](#volume_hours), [`worker_cycles`](#worker_cycles), [`worker_heartbeat`](#worker_heartbeat) |
| [Problems and situations](#problems-and-situations) | [`issue_notes`](#issue_notes), [`issues`](#issues), [`maintenance_windows`](#maintenance_windows), [`notification_log`](#notification_log), [`situation_evidence`](#situation_evidence), [`situations`](#situations) |
| [Topology](#topology) | [`topology_layouts`](#topology_layouts), [`topology_links`](#topology_links), [`topology_nodes`](#topology_nodes) |
| [Changes, sharing and reports](#changes-sharing-and-reports) | [`activity_cursor`](#activity_cursor), [`activity_events`](#activity_events), [`change_decision_links`](#change_decision_links), [`change_events`](#change_events), [`change_evidence`](#change_evidence), [`change_files`](#change_files), [`change_logs`](#change_logs), [`change_messages`](#change_messages), [`change_requests`](#change_requests), [`change_settings`](#change_settings), [`change_shares`](#change_shares), [`change_targets`](#change_targets), [`record_changes`](#record_changes), [`report_documents`](#report_documents), [`splunk_changes`](#splunk_changes) |
| [Operations](#operations) | [`aws_change_connections`](#aws_change_connections), [`clone_plans`](#clone_plans), [`infra_templates`](#infra_templates), [`operation_approvals`](#operation_approvals), [`operation_policies`](#operation_policies), [`operation_settings`](#operation_settings), [`operations`](#operations), [`restore_tests`](#restore_tests), [`splunk_controls`](#splunk_controls) |
| [Servers and agents](#servers-and-agents) | [`command_rules`](#command_rules), [`execution_bindings`](#execution_bindings), [`integration_packages`](#integration_packages), [`server_access_checks`](#server_access_checks), [`server_capabilities`](#server_capabilities), [`server_file_access`](#server_file_access), [`server_status`](#server_status), [`servers`](#servers), [`splunk_config_access`](#splunk_config_access), [`splunk_config_drafts`](#splunk_config_drafts) |
| [Search Studio](#search-studio) | [`spl_runs`](#spl_runs), [`spl_search_versions`](#spl_search_versions), [`spl_searches`](#spl_searches), [`splunk_search_access`](#splunk_search_access) |
| [Workflow Studio](#workflow-studio) | [`workflow_approvals`](#workflow_approvals), [`workflow_findings`](#workflow_findings), [`workflow_runs`](#workflow_runs), [`workflow_settings`](#workflow_settings), [`workflow_steps`](#workflow_steps), [`workflow_versions`](#workflow_versions), [`workflows`](#workflows) |
| [AWS](#aws) | [`aws_account_customers`](#aws_account_customers), [`aws_account_owners`](#aws_account_owners), [`aws_accounts`](#aws_accounts), [`aws_billing`](#aws_billing), [`aws_billing_data`](#aws_billing_data), [`aws_billing_usage`](#aws_billing_usage), [`aws_cloudtrail_events`](#aws_cloudtrail_events), [`aws_collector_state`](#aws_collector_state), [`aws_cost_points`](#aws_cost_points), [`aws_coverage`](#aws_coverage), [`aws_customer_tag_rules`](#aws_customer_tag_rules), [`aws_metrics`](#aws_metrics), [`aws_refresh_requests`](#aws_refresh_requests), [`aws_resource_changes`](#aws_resource_changes), [`aws_resource_links`](#aws_resource_links), [`aws_resources`](#aws_resources), [`aws_topology_layouts`](#aws_topology_layouts), [`aws_trail_cursor`](#aws_trail_cursor) |
| [Add connection](#add-connection) | [`enrollment_steps`](#enrollment_steps), [`enrollments`](#enrollments) |
| [Recovery & Portability](#recovery--portability) | [`backup_policies`](#backup_policies), [`backup_repos`](#backup_repos), [`backup_storage`](#backup_storage), [`backup_storage_samples`](#backup_storage_samples), [`environment_manifests`](#environment_manifests), [`recovery_agents`](#recovery_agents), [`recovery_custom_paths`](#recovery_custom_paths), [`recovery_drills`](#recovery_drills), [`recovery_jobs`](#recovery_jobs), [`recovery_keys`](#recovery_keys), [`recovery_packages`](#recovery_packages), [`recovery_plans`](#recovery_plans), [`recovery_schedules`](#recovery_schedules), [`recovery_signatures`](#recovery_signatures), [`recovery_stores`](#recovery_stores), [`recovery_tests`](#recovery_tests) |
| [Kept from earlier versions](#kept-from-earlier-versions) | [`agreement_requirements`](#agreement_requirements), [`catalog_requirements`](#catalog_requirements), [`catalog_services`](#catalog_services), [`customer_packages`](#customer_packages), [`package_expectations`](#package_expectations), [`package_services`](#package_services), [`recorded_dependencies`](#recorded_dependencies), [`requirement_confirmations`](#requirement_confirmations), [`service_agreements`](#service_agreements), [`service_packages`](#service_packages) |

## Identity and audit

Who may sign in, what they may see, every recorded action, and the sealed secrets that other tables point at.

Entity diagram: [identity.mmd](../diagrams/database/identity.mmd) · [SVG](../diagrams/database/identity.svg)

### audit_log

Every recorded action with actor, target and detail. Append-only: a trigger refuses updates and deletes.

*table · created by [202610261200_foundation.sql](../../server/migrations/202610261200_foundation.sql) · changed by [202612311600_accountability.sql](../../server/migrations/202612311600_accountability.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('audit_log_id_seq'::regclass)` | PK |
| `at` | timestamptz | no | `now()` |  |
| `actor_user_id` | uuid | yes |  |  |
| `actor_label` | text | no |  |  |
| `action` | text | no |  |  |
| `target_type` | text | yes |  |  |
| `target_id` | text | yes |  |  |
| `detail` | jsonb | no | `'{}'::jsonb` |  |
| `ip` | text | yes |  |  |
| `actor_role` | text | yes |  |  |
| `origin` | text | yes |  |  |
| `request_id` | text | yes |  |  |
| `correlation_id` | text | yes |  |  |

**Indexes:** `audit_log_at_idx` (at DESC) · `audit_log_request_idx` (request_id) WHERE (request_id IS NOT NULL)

**Triggers:** `audit_log_no_update` runs [`audit_log_append_only()`](#functions-and-triggers) · `no_truncate` runs [`log_no_truncate()`](#functions-and-triggers)

**Written by:** [audit.ts](../../server/src/audit.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts), [change-history.controller.ts](../../server/src/activity/change-history.controller.ts), [ingest.ts](../../server/src/activity/ingest.ts), [users.controller.ts](../../server/src/admin/users.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [approvals.controller.ts](../../server/src/workflows/approvals.controller.ts)

### mail_oauth_apps

The OAuth app an admin registers once per provider (Google Cloud / Microsoft Entra). The client secret is sealed in `secrets`. Without an app, users can't connect that provider; the organization sender keeps working.

*table · created by [202611251000_change_senders_recipients.sql](../../server/migrations/202611251000_change_senders_recipients.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `provider` | text | no |  | PK |
| `client_id` | text | no |  |  |
| `tenant` | text | yes |  |  |
| `secret_id` | uuid | no |  | → [`secrets`](#secrets) |
| `updated_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((length(client_id) >= 1) AND (length(client_id) &lt;= 200)))` · `CHECK ((provider = ANY (ARRAY['gmail'::text, 'm365'::text])))` · `CHECK (((tenant IS NULL) OR (tenant ~ '^[A-Za-z0-9.-]{1,100}$'::text)))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [mail-accounts.controller.ts](../../server/src/account/mail-accounts.controller.ts) · **read by:** [mail-oauth.ts](../../server/src/account/mail-oauth.ts)

### mail_oauth_states

A sign-in in progress: the state is single-use, bound to the user, expires in 10 minutes; only its hash is stored.

*table · created by [202611251000_change_senders_recipients.sql](../../server/migrations/202611251000_change_senders_recipients.sql) · changed by [202611271000_user_oauth_apps.sql](../../server/migrations/202611271000_user_oauth_apps.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `state_hash` | text | no |  | PK |
| `user_id` | uuid | no |  | → [`users`](#users) (on delete cascade) |
| `provider` | text | no |  |  |
| `verifier_enc` | text | no |  |  |
| `redirect_uri` | text | no |  |  |
| `expires_at` | timestamptz | no |  |  |
| `app_user_id` | uuid | yes |  | → [`users`](#users) (on delete cascade) |

**Rules:** `CHECK ((provider = ANY (ARRAY['gmail'::text, 'm365'::text])))`

**Written by:** [mail-oauth.ts](../../server/src/account/mail-oauth.ts)

### opsx_installation

This OpsX installation's own id: the folder name of its own backups (repos/<nil customer>/<id>/opsx-self/).

*table · created by [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql) · changed by [202612311000_recovery_phase6_close.sql](../../server/migrations/202612311000_recovery_phase6_close.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | boolean | no | `true` | PK |
| `installation_id` | uuid | no | `gen_random_uuid()` |  |
| `created_at` | timestamptz | no | `now()` |  |
| `exports_retired_at` | timestamptz | yes |  |  |

**Rules:** `CHECK (id)`

**Written by:** [retire-exports.ts](../../server/src/recovery/retire-exports.ts) · **read by:** [backup.ts](../../server/src/recovery/backup.ts)

### schema_migrations

Which migration files were applied, and when.

*table*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `filename` | text | no |  | PK |
| `applied_at` | timestamptz | no | `now()` |  |

**Written by:** [migrate.ts](../../server/src/migrate.ts) · **read by:** [platform.controller.ts](../../server/src/platform.controller.ts), [self.ts](../../server/src/recovery/self.ts)

### secrets

Secrets sealed with AES-256-GCM under the master key, which is not in the database. Other tables hold only the id.

*table · created by [202610261200_foundation.sql](../../server/migrations/202610261200_foundation.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `purpose` | text | no |  |  |
| `ciphertext` | text | no |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `rotated_at` | timestamptz | yes |  |  |

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [mail-accounts.controller.ts](../../server/src/account/mail-accounts.controller.ts), [mail-oauth.ts](../../server/src/account/mail-oauth.ts), [aws.controller.ts](../../server/src/aws/aws.controller.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [aws-account.ts](../../server/src/onboarding/aws-account.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [onboarding.controller.ts](../../server/src/onboarding/onboarding.controller.ts), [servers.ts](../../server/src/onboarding/servers.ts), [manage.ts](../../server/src/operations/manage.ts), [operations.controller.ts](../../server/src/operations/operations.controller.ts), [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts) · **read by:** [change-mail.ts](../../server/src/assurance/change-mail.ts), [discovery.ts](../../server/src/assurance/discovery.ts), [playbooks.ts](../../server/src/assurance/playbooks.ts), [billing.ts](../../server/src/aws/billing.ts), [inventory.ts](../../server/src/aws/inventory.ts), [api.ts](../../server/src/execution/api.ts), [run.ts](../../server/src/execution/run.ts), [store.ts](../../server/src/operations/store.ts), [splunk-macro.ts](../../server/src/search-studio/splunk-macro.ts)

### sessions

Signed-in sessions. Only the SHA-256 of the token is stored; the token itself is in the browser's HttpOnly cookie.

*table · created by [202610261200_foundation.sql](../../server/migrations/202610261200_foundation.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `token_hash` | text | no |  | unique |
| `user_id` | uuid | no |  | → [`users`](#users) (on delete cascade) |
| `mfa_passed` | boolean | no | `false` |  |
| `ip` | text | yes |  |  |
| `user_agent` | text | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `expires_at` | timestamptz | no |  |  |

**Indexes:** `sessions_user_idx` (user_id)

**Written by:** [users.controller.ts](../../server/src/admin/users.controller.ts), [auth.controller.ts](../../server/src/auth/auth.controller.ts), [session.ts](../../server/src/auth/session.ts), [worker.ts](../../server/src/worker.ts)

### user_customers

The customers a limited account may see. Only used when `users.customer_scope` is `list`.

*table · created by [202612191100_user_customer_scope.sql](../../server/migrations/202612191100_user_customer_scope.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `user_id` | uuid | no |  | PK, → [`users`](#users) (on delete cascade) |
| `customer_id` | uuid | no |  | PK, → [`customers`](#customers) (on delete cascade) |

**Indexes:** `user_customers_customer_idx` (customer_id)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [users.controller.ts](../../server/src/admin/users.controller.ts) · **read by:** [change-history.controller.ts](../../server/src/activity/change-history.controller.ts), [guard.ts](../../server/src/auth/guard.ts)

### user_mail_accounts

A user's own mailbox, connected by OAuth. Only its owner can send through it. The refresh token is sealed.

*table · created by [202611251000_change_senders_recipients.sql](../../server/migrations/202611251000_change_senders_recipients.sql) · changed by [202611261000_user_mail_password.sql](../../server/migrations/202611261000_user_mail_password.sql), [202611271000_user_oauth_apps.sql](../../server/migrations/202611271000_user_oauth_apps.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `user_id` | uuid | no |  | → [`users`](#users) (on delete cascade) |
| `provider` | text | no |  |  |
| `address` | text | no |  |  |
| `display_name` | text | yes |  |  |
| `secret_id` | uuid | no |  | → [`secrets`](#secrets) |
| `status` | text | no | `'ok'::text` |  |
| `last_error` | text | yes |  |  |
| `last_used_at` | timestamptz | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `method` | text | no | `'oauth'::text` |  |
| `smtp_host` | text | yes |  |  |
| `smtp_port` | integer | yes |  |  |
| `smtp_security` | text | yes |  |  |
| `smtp_user` | text | yes |  |  |
| `app_user_id` | uuid | yes |  | → [`users`](#users) (on delete cascade) |

**Rules:** `CHECK ((method = ANY (ARRAY['oauth'::text, 'password'::text])))` · `CHECK ((provider = ANY (ARRAY['gmail'::text, 'm365'::text, 'smtp'::text])))` · `CHECK (((smtp_host IS NULL) OR (smtp_host ~ '^[A-Za-z0-9.-]{1,253}$'::text)))` · `CHECK (((smtp_port IS NULL) OR (smtp_port = ANY (ARRAY[25, 465, 587, 2525]))))` · `CHECK (((smtp_security IS NULL) OR (smtp_security = ANY (ARRAY['starttls'::text, 'tls'::text]))))` · `CHECK ((status = ANY (ARRAY['ok'::text, 'reconnect'::text])))`

**Indexes:** `user_mail_accounts_one` (user_id, provider, lower(address)) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [mail-accounts.controller.ts](../../server/src/account/mail-accounts.controller.ts), [mail-oauth.ts](../../server/src/account/mail-oauth.ts) · **read by:** [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts)

### user_oauth_apps

Change Management C7c: a user signs in with Google / Microsoft through their own sign-in app when OpsX has no shared one (owner 2026-11-09: no admin step). The app is the user's alone; its secret is sealed in `secrets`. Rollback: DROP TABLE user_oauth_apps; ALTER TABLE mail_oauth_states DROP COLUMN app_user_id; ALTER TABLE user_mail_accounts DROP COLUMN app_user_id.

*table · created by [202611271000_user_oauth_apps.sql](../../server/migrations/202611271000_user_oauth_apps.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `user_id` | uuid | no |  | PK, → [`users`](#users) (on delete cascade) |
| `provider` | text | no |  | PK |
| `client_id` | text | no |  |  |
| `tenant` | text | yes |  |  |
| `secret_id` | uuid | no |  | → [`secrets`](#secrets) |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((length(client_id) >= 1) AND (length(client_id) &lt;= 200)))` · `CHECK ((provider = ANY (ARRAY['gmail'::text, 'm365'::text])))` · `CHECK (((tenant IS NULL) OR (tenant ~ '^[A-Za-z0-9.-]{1,100}$'::text)))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [mail-accounts.controller.ts](../../server/src/account/mail-accounts.controller.ts) · **read by:** [mail-oauth.ts](../../server/src/account/mail-oauth.ts)

### users

Accounts: username, role, scrypt password hash, lock state, and whether the account sees all customers or a list (`customer_scope`).

*table · created by [202610261200_foundation.sql](../../server/migrations/202610261200_foundation.sql) · changed by [202612181000_usernames.sql](../../server/migrations/202612181000_usernames.sql), [202612191100_user_customer_scope.sql](../../server/migrations/202612191100_user_customer_scope.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `email` | text | yes |  |  |
| `name` | text | no |  |  |
| `role` | user_role | no |  |  |
| `password_hash` | text | no |  |  |
| `must_change_password` | boolean | no | `false` |  |
| `mfa_secret_enc` | text | yes |  |  |
| `mfa_pending_enc` | text | yes |  |  |
| `mfa_enabled` | boolean | no | `false` |  |
| `mfa_last_step` | bigint | no | `0` |  |
| `failed_attempts` | integer | no | `0` |  |
| `locked_until` | timestamptz | yes |  |  |
| `disabled` | boolean | no | `false` |  |
| `last_login_at` | timestamptz | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `username` | text | no |  |  |
| `customer_scope` | text | no | `'all'::text` |  |

**Rules:** `CHECK (((role &lt;> 'admin'::user_role) OR (customer_scope = 'all'::text)))` · `CHECK ((customer_scope = ANY (ARRAY['all'::text, 'list'::text])))` · `CHECK ((username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'::text))`

**Indexes:** `users_email_unique` (lower(email)) (unique) · `users_username_unique` (username) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [users.controller.ts](../../server/src/admin/users.controller.ts), [auth.controller.ts](../../server/src/auth/auth.controller.ts), [credentials.ts](../../server/src/auth/credentials.ts) · **read by:** [mail-accounts.controller.ts](../../server/src/account/mail-accounts.controller.ts), [change-history.controller.ts](../../server/src/activity/change-history.controller.ts), [ingest.ts](../../server/src/activity/ingest.ts), [assurance.controller.ts](../../server/src/assurance/assurance.controller.ts), [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts), [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [customer-ingestion.controller.ts](../../server/src/assurance/customer-ingestion.controller.ts), [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts), [report-documents.controller.ts](../../server/src/assurance/report-documents.controller.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [work.controller.ts](../../server/src/assurance/work.controller.ts), [session.ts](../../server/src/auth/session.ts), [tag-rules.controller.ts](../../server/src/aws/tag-rules.controller.ts), [packages.controller.ts](../../server/src/execution/packages.controller.ts), [rules.controller.ts](../../server/src/execution/rules.controller.ts), [servers.controller.ts](../../server/src/execution/servers.controller.ts), [notify.ts](../../server/src/notify.ts), [onboarding.controller.ts](../../server/src/onboarding/onboarding.controller.ts), [cloud.controller.ts](../../server/src/operations/cloud.controller.ts), [operations.controller.ts](../../server/src/operations/operations.controller.ts), [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts), [operator.ts](../../server/src/operator.ts), [platform.controller.ts](../../server/src/platform.controller.ts), [exports.controller.ts](../../server/src/recovery/exports.controller.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts), [request-context.ts](../../server/src/request-context.ts), [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts), [config-change.controller.ts](../../server/src/splunk-config/config-change.controller.ts), [approvals.controller.ts](../../server/src/workflows/approvals.controller.ts), [approvals.ts](../../server/src/workflows/approvals.ts), [engine.ts](../../server/src/workflows/engine.ts), [opsx.ts](../../server/src/workflows/nodes/opsx.ts), [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts)

## Customers and connections

The customers, and the technical connections OpsX reads them through. Almost every other table belongs to one of these two.

Entity diagram: [customers.mmd](../diagrams/database/customers.mmd) · [SVG](../diagrams/database/customers.svg)

### connections

Technical connections: Splunk, AWS, billing, SSH, SSM, HTTP, email. Holds the address and settings; the secret is in `secrets`.

*table · created by [202610261210_setup_model.sql](../../server/migrations/202610261210_setup_model.sql) · changed by [202610271000_connection_tls_pin.sql](../../server/migrations/202610271000_connection_tls_pin.sql), [202611151100_servers_bindings.sql](../../server/migrations/202611151100_servers_bindings.sql), [202612201000_enrollments.sql](../../server/migrations/202612201000_enrollments.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `kind` | connection_kind | no |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `host` | text | yes |  |  |
| `port` | integer | no |  |  |
| `use_tls` | boolean | no | `true` |  |
| `username` | text | yes |  |  |
| `secret_id` | uuid | yes |  | → [`secrets`](#secrets) (on delete set null) |
| `status` | connection_status | no | `'not_tested'::connection_status` |  |
| `last_test_at` | timestamptz | yes |  |  |
| `last_test_result` | jsonb | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `tls_fingerprint` | text | yes |  |  |
| `settings` | jsonb | no | `'{}'::jsonb` |  |
| `enrollment_id` | uuid | yes |  | → [`enrollments`](#enrollments) (on delete set null) |

**Rules:** `CHECK (((host IS NOT NULL) OR (kind = ANY (ARRAY['ssh'::connection_kind, 'aws_ssm'::connection_kind]))))` · `CHECK (((port >= 1) AND (port &lt;= 65535)))`

**Indexes:** `connections_enrollment_idx` (enrollment_id) · `connections_name_unique` (lower(name)) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [runner.ts](../../server/src/assurance/runner.ts), [aws.controller.ts](../../server/src/aws/aws.controller.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [aws-account.ts](../../server/src/onboarding/aws-account.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [owner.ts](../../server/src/onboarding/owner.ts), [servers.ts](../../server/src/onboarding/servers.ts), [manage.ts](../../server/src/operations/manage.ts), [operations.controller.ts](../../server/src/operations/operations.controller.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts), [ingest.ts](../../server/src/activity/ingest.ts), [assurance.controller.ts](../../server/src/assurance/assurance.controller.ts), [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts), [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [change-mail.ts](../../server/src/assurance/change-mail.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [console.controller.ts](../../server/src/assurance/console.controller.ts), [correlate.ts](../../server/src/assurance/correlate.ts), [customer-ingestion.controller.ts](../../server/src/assurance/customer-ingestion.controller.ts), [customer-resources.ts](../../server/src/assurance/customer-resources.ts), [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts), [discovery.ts](../../server/src/assurance/discovery.ts), [playbooks.ts](../../server/src/assurance/playbooks.ts), [report-documents.controller.ts](../../server/src/assurance/report-documents.controller.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [search.controller.ts](../../server/src/assurance/search.controller.ts), [service.controller.ts](../../server/src/assurance/service.controller.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [topology.ts](../../server/src/assurance/topology.ts), [views.controller.ts](../../server/src/assurance/views.controller.ts), [work.controller.ts](../../server/src/assurance/work.controller.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts), [aws-checks.ts](../../server/src/aws/aws-checks.ts), [billing.ts](../../server/src/aws/billing.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [inventory.ts](../../server/src/aws/inventory.ts), [tag-rules.controller.ts](../../server/src/aws/tag-rules.controller.ts), [cloud.controller.ts](../../server/src/cloud/cloud.controller.ts), [splunk-changes.ts](../../server/src/connectors/splunk-changes.ts), [api.ts](../../server/src/execution/api.ts), [inventory.ts](../../server/src/execution/inventory.ts), [run.ts](../../server/src/execution/run.ts), [servers.controller.ts](../../server/src/execution/servers.controller.ts), [status.ts](../../server/src/execution/status.ts), [notify.ts](../../server/src/notify.ts), [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [environments.ts](../../server/src/onboarding/environments.ts), [onboarding.controller.ts](../../server/src/onboarding/onboarding.controller.ts), [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts), [splunk-control.ts](../../server/src/operations/splunk-control.ts), [store.ts](../../server/src/operations/store.ts), [platform.controller.ts](../../server/src/platform.controller.ts), [channel.ts](../../server/src/recovery/channel.ts), [recovery.controller.ts](../../server/src/recovery/recovery.controller.ts), [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts), [channel.ts](../../server/src/server-files/channel.ts), [server-files.controller.ts](../../server/src/server-files/server-files.controller.ts), [catalog.controller.ts](../../server/src/setup/catalog.controller.ts), [adapters.ts](../../server/src/siem/adapters.ts), [channel.ts](../../server/src/splunk-config/channel.ts), [config.controller.ts](../../server/src/splunk-config/config.controller.ts), [worker.ts](../../server/src/worker.ts), [aws.ts](../../server/src/workflows/nodes/aws.ts), [splunk.ts](../../server/src/workflows/nodes/splunk.ts), [targets.ts](../../server/src/workflows/targets.ts), [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts)

### customer_indexes

Indexes on a shared Splunk that a person assigned to one customer (ADR-0025). A dedicated Splunk (connections.customer_id set) needs no rows: all of it is that customer's. One customer per index on one Splunk, so nothing is counted twice. Rollback: DROP TABLE customer_indexes;

*table · created by [202612221000_customer_indexes.sql](../../server/migrations/202612221000_customer_indexes.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `connection_id` | uuid | no |  | PK, → [`connections`](#connections) (on delete cascade) |
| `index_name` | text | no |  | PK |
| `customer_id` | uuid | no |  | → [`customers`](#customers) (on delete cascade) |
| `assigned_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((index_name ~ '^[A-Za-z0-9_][A-Za-z0-9_-]{0,79}$'::text))`

**Indexes:** `customer_indexes_customer_idx` (customer_id)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [customer-ingestion.controller.ts](../../server/src/assurance/customer-ingestion.controller.ts) · **read by:** [customer-resources.ts](../../server/src/assurance/customer-resources.ts)

### customers

The customers: name, code, status (onboarding, shadow, live, paused), owner team and time zone. The time zone decides when a customer's day starts.

*table · created by [202610261210_setup_model.sql](../../server/migrations/202610261210_setup_model.sql) · changed by [202610291000_sources_health_issues.sql](../../server/migrations/202610291000_sources_health_issues.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `code` | text | no |  |  |
| `status` | customer_status | no | `'onboarding'::customer_status` |  |
| `owner_team` | text | yes |  |  |
| `notes` | text | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `timezone` | text | no | `'UTC'::text` |  |

**Indexes:** `customers_code_unique` (lower(code)) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [owner.ts](../../server/src/onboarding/owner.ts), [catalog.controller.ts](../../server/src/setup/catalog.controller.ts) · **read by:** [change-history.controller.ts](../../server/src/activity/change-history.controller.ts), [ingest.ts](../../server/src/activity/ingest.ts), [assurance.controller.ts](../../server/src/assurance/assurance.controller.ts), [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts), [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [console.controller.ts](../../server/src/assurance/console.controller.ts), [customer-ingestion.controller.ts](../../server/src/assurance/customer-ingestion.controller.ts), [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts), [discovery.ts](../../server/src/assurance/discovery.ts), [kpis.controller.ts](../../server/src/assurance/kpis.controller.ts), [playbooks.ts](../../server/src/assurance/playbooks.ts), [report-documents.controller.ts](../../server/src/assurance/report-documents.controller.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [runner.ts](../../server/src/assurance/runner.ts), [search.controller.ts](../../server/src/assurance/search.controller.ts), [service.controller.ts](../../server/src/assurance/service.controller.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [topology.controller.ts](../../server/src/assurance/topology.controller.ts), [topology.ts](../../server/src/assurance/topology.ts), [views.controller.ts](../../server/src/assurance/views.controller.ts), [work.controller.ts](../../server/src/assurance/work.controller.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts), [aws.controller.ts](../../server/src/aws/aws.controller.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [tag-rules.controller.ts](../../server/src/aws/tag-rules.controller.ts), [change-recorder.ts](../../server/src/change-recorder.ts), [inventory.ts](../../server/src/execution/inventory.ts), [servers.controller.ts](../../server/src/execution/servers.controller.ts), [notify.ts](../../server/src/notify.ts), [environments.ts](../../server/src/onboarding/environments.ts), [onboarding.controller.ts](../../server/src/onboarding/onboarding.controller.ts), [servers.ts](../../server/src/onboarding/servers.ts), [operations.controller.ts](../../server/src/operations/operations.controller.ts), [splunk-control.ts](../../server/src/operations/splunk-control.ts), [store.ts](../../server/src/operations/store.ts), [platform.controller.ts](../../server/src/platform.controller.ts), [recovery.controller.ts](../../server/src/recovery/recovery.controller.ts), [self.ts](../../server/src/recovery/self.ts), [storage.controller.ts](../../server/src/recovery/storage.controller.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts), [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts), [server-files.controller.ts](../../server/src/server-files/server-files.controller.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts), [adapters.ts](../../server/src/siem/adapters.ts), [channel.ts](../../server/src/splunk-config/channel.ts), [config.controller.ts](../../server/src/splunk-config/config.controller.ts), [targets.ts](../../server/src/workflows/targets.ts)

## Assurance: facts, baselines, results

What discovery found, what a person approved as expected, what each check answered, and the proofs built on it.

Entity diagram: [assurance.mmd](../diagrams/database/assurance.mmd) · [SVG](../diagrams/database/assurance.svg)

### assurance_results

The answer of one check at one moment: condition, evidence quality, expected, actual and a one-sentence explanation. Kept 30 days.

*table · created by [202610281000_discovery_baselines.sql](../../server/migrations/202610281000_discovery_baselines.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `baseline_item_id` | uuid | no |  | → [`baseline_items`](#baseline_items) (on delete cascade) |
| `customer_id` | uuid | no |  | → [`customers`](#customers) (on delete cascade) |
| `condition` | check_condition | no |  |  |
| `evidence` | evidence_state | no |  |  |
| `expected` | text | no |  |  |
| `actual` | text | yes |  |  |
| `explanation` | text | no |  |  |
| `detail` | jsonb | no | `'{}'::jsonb` |  |
| `source_time` | timestamptz | yes |  |  |
| `evaluated_at` | timestamptz | no | `now()` |  |

**Indexes:** `assurance_results_customer_idx` (customer_id, evaluated_at DESC) · `assurance_results_item_idx` (baseline_item_id, evaluated_at DESC)

**Written by:** [runner.ts](../../server/src/assurance/runner.ts), [worker.ts](../../server/src/worker.ts) · **read by:** [assurance.controller.ts](../../server/src/assurance/assurance.controller.ts), [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [console.controller.ts](../../server/src/assurance/console.controller.ts), [correlate.ts](../../server/src/assurance/correlate.ts), [customer-ingestion.controller.ts](../../server/src/assurance/customer-ingestion.controller.ts), [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [service.controller.ts](../../server/src/assurance/service.controller.ts), [topology.ts](../../server/src/assurance/topology.ts), [views.controller.ts](../../server/src/assurance/views.controller.ts), [volume-hours.ts](../../server/src/assurance/volume-hours.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts), [platform.controller.ts](../../server/src/platform.controller.ts), [opsx.ts](../../server/src/workflows/nodes/opsx.ts), [targets.ts](../../server/src/workflows/targets.ts)

### baseline_items

Expected values per customer. A change never edits an approved row: it adds a new proposed version.

*table · created by [202610281000_discovery_baselines.sql](../../server/migrations/202610281000_discovery_baselines.sql) · changed by [202611031000_reporting_levels.sql](../../server/migrations/202611031000_reporting_levels.sql), [202611061000_review_fixes.sql](../../server/migrations/202611061000_review_fixes.sql), [202611071000_log_types.sql](../../server/migrations/202611071000_log_types.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | no |  | → [`customers`](#customers) (on delete cascade) |
| `area` | assurance_area | no |  |  |
| `kind` | text | no |  |  |
| `subject` | text | no |  |  |
| `expected_value` | numeric | no |  |  |
| `unit` | text | no |  |  |
| `provenance` | baseline_provenance | no |  |  |
| `provenance_note` | text | no |  |  |
| `fact_id` | uuid | yes |  | → [`discovered_facts`](#discovered_facts) (on delete set null) |
| `status` | baseline_status | no | `'proposed'::baseline_status` |  |
| `version` | integer | no | `1` |  |
| `decided_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `decided_at` | timestamptz | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `sensitivity` | text | yes |  |  |
| `late_minutes` | numeric | yes |  |  |
| `exception_level` | text | yes |  |  |
| `log_role` | text | yes |  |  |
| `log_pattern` | text | yes |  |  |

**Rules:** `CHECK ((exception_level = ANY (ARRAY['critical'::text, 'high'::text, 'standard'::text, 'low'::text])))` · `CHECK ((late_minutes > (0)::numeric))` · `CHECK ((log_pattern = ANY (ARRAY['steady'::text, 'regular'::text, 'manual'::text])))` · `CHECK ((log_role = ANY (ARRAY['security'::text, 'health'::text])))` · `CHECK ((sensitivity = ANY (ARRAY['critical'::text, 'high'::text, 'standard'::text, 'low'::text, 'not_watched'::text])))`

**Indexes:** `baseline_items_customer_idx` (customer_id, status) · `baseline_items_one_approved` (customer_id, kind, subject) WHERE (status = 'approved'::baseline_status) (unique) · `baseline_items_one_proposed` (customer_id, kind, subject) WHERE (status = 'proposed'::baseline_status) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [assurance.controller.ts](../../server/src/assurance/assurance.controller.ts), [discovery.ts](../../server/src/assurance/discovery.ts) · **read by:** [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [console.controller.ts](../../server/src/assurance/console.controller.ts), [correlate.ts](../../server/src/assurance/correlate.ts), [customer-ingestion.controller.ts](../../server/src/assurance/customer-ingestion.controller.ts), [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts), [kpis.controller.ts](../../server/src/assurance/kpis.controller.ts), [playbooks.ts](../../server/src/assurance/playbooks.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [runner.ts](../../server/src/assurance/runner.ts), [search.controller.ts](../../server/src/assurance/search.controller.ts), [service.controller.ts](../../server/src/assurance/service.controller.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [topology.ts](../../server/src/assurance/topology.ts), [views.controller.ts](../../server/src/assurance/views.controller.ts), [work.controller.ts](../../server/src/assurance/work.controller.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts), [servers.controller.ts](../../server/src/execution/servers.controller.ts), [servers.ts](../../server/src/onboarding/servers.ts), [platform.controller.ts](../../server/src/platform.controller.ts), [opsx.ts](../../server/src/workflows/nodes/opsx.ts), [targets.ts](../../server/src/workflows/targets.ts)

### delivery_checks

Delivery proofs: the question (source and window), the full answer with the searches that produced it, its SHA-256 fingerprint and its Ed25519 signature.

*table · created by [202611041000_delivery_checks.sql](../../server/migrations/202611041000_delivery_checks.sql) · changed by [202611061000_review_fixes.sql](../../server/migrations/202611061000_review_fixes.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `number` | integer | no |  |  |
| `customer_id` | uuid | no |  | → [`customers`](#customers) (on delete cascade) |
| `connection_id` | uuid | yes |  | → [`connections`](#connections) (on delete set null) |
| `kind` | text | no |  |  |
| `subject` | text | no |  |  |
| `window_from` | timestamptz | no |  |  |
| `window_to` | timestamptz | no |  |  |
| `result` | jsonb | no |  |  |
| `fingerprint` | text | no |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `signature` | text | yes |  |  |
| `key_id` | text | yes |  |  |

**Rules:** `CHECK ((window_to > window_from))` · `CHECK ((kind = ANY (ARRAY['index'::text, 'host'::text, 'sourcetype'::text])))`

**Indexes:** `delivery_checks_customer_idx` (customer_id, created_at DESC)

**Written by:** [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts) · **read by:** [charts.controller.ts](../../server/src/assurance/charts.controller.ts)

### discovered_facts

Latest value of each fact a connection reports (one row per connection, kind, subject).

*table · created by [202610281000_discovery_baselines.sql](../../server/migrations/202610281000_discovery_baselines.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade), unique |
| `kind` | text | no |  | unique |
| `subject` | text | no |  | unique |
| `value` | jsonb | no |  |  |
| `source` | text | no |  |  |
| `source_time` | timestamptz | yes |  |  |
| `observed_at` | timestamptz | no | `now()` |  |
| `first_seen` | timestamptz | no | `now()` |  |

**Rules:** `UNIQUE (connection_id, kind, subject)`

**Written by:** [discovery.ts](../../server/src/assurance/discovery.ts) · **read by:** [assurance.controller.ts](../../server/src/assurance/assurance.controller.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [console.controller.ts](../../server/src/assurance/console.controller.ts), [correlate.ts](../../server/src/assurance/correlate.ts), [customer-ingestion.controller.ts](../../server/src/assurance/customer-ingestion.controller.ts), [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts), [kpis.controller.ts](../../server/src/assurance/kpis.controller.ts), [pipeline.ts](../../server/src/assurance/pipeline.ts), [playbooks.ts](../../server/src/assurance/playbooks.ts), [runner.ts](../../server/src/assurance/runner.ts), [search.controller.ts](../../server/src/assurance/search.controller.ts), [service.controller.ts](../../server/src/assurance/service.controller.ts), [topology.ts](../../server/src/assurance/topology.ts), [views.controller.ts](../../server/src/assurance/views.controller.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts)

### discovery_runs

Each discovery of a connection with the result of every step.

*table · created by [202610281000_discovery_baselines.sql](../../server/migrations/202610281000_discovery_baselines.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade) |
| `started_at` | timestamptz | no | `now()` |  |
| `finished_at` | timestamptz | yes |  |  |
| `status` | text | no | `'running'::text` |  |
| `steps` | jsonb | no | `'[]'::jsonb` |  |

**Rules:** `CHECK ((status = ANY (ARRAY['running'::text, 'ok'::text, 'partial'::text, 'failed'::text])))`

**Indexes:** `discovery_runs_connection_idx` (connection_id, started_at DESC)

**Written by:** [discovery.ts](../../server/src/assurance/discovery.ts) · **read by:** [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [service.controller.ts](../../server/src/assurance/service.controller.ts), [platform.controller.ts](../../server/src/platform.controller.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts)

### kpi_snapshots

The monthly figures frozen once a month is over, per customer and for all customers.

*table · created by [202611051000_assurance_kpis.sql](../../server/migrations/202611051000_assurance_kpis.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `month` | date | no |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete cascade) |
| `data` | jsonb | no |  |  |
| `created_at` | timestamptz | no | `now()` |  |

**Indexes:** `kpi_snapshots_month_customer` (month, COALESCE(customer_id, '00000000-0000-0000-0000-000000000000'::uuid)) (unique)

**Written by:** [kpis.controller.ts](../../server/src/assurance/kpis.controller.ts)

### lab_runs

A lab scenario someone started by hand on the lab. Detection is computed from issues opened after started_at.

*table · created by [202610291200_playbooks_changes_lab.sql](../../server/migrations/202610291200_playbooks_changes_lab.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `scenario` | text | no |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `note` | text | yes |  |  |
| `started_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `started_at` | timestamptz | no | `now()` |  |
| `finished_at` | timestamptz | yes |  |  |

**Indexes:** `lab_runs_started_idx` (started_at DESC)

**Written by:** [work.controller.ts](../../server/src/assurance/work.controller.ts)

### volume_hours

Events per index and whole hour, as Splunk reported them (assurance/volume-hours.ts). No row = not measured, never zero.

*table · created by [202612311700_server_status_volume_hours.sql](../../server/migrations/202612311700_server_status_volume_hours.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `connection_id` | uuid | no |  | PK, → [`connections`](#connections) (on delete cascade) |
| `index_name` | text | no |  | PK |
| `hour` | timestamptz | no |  | PK |
| `events` | bigint | no |  |  |
| `measured_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((events >= 0))`

**Written by:** [volume-hours.ts](../../server/src/assurance/volume-hours.ts), [worker.ts](../../server/src/worker.ts)

### worker_cycles

OpsX watches itself: one row per worker cycle (duration and how many checks ran). Kept 7 days. Rollback: DROP TABLE worker_cycles;

*table · created by [202610291600_worker_cycles.sql](../../server/migrations/202610291600_worker_cycles.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('worker_cycles_id_seq'::regclass)` | PK |
| `worker_id` | text | no |  |  |
| `started_at` | timestamptz | no |  |  |
| `duration_ms` | integer | no |  |  |
| `failed_jobs` | integer | no | `0` |  |

**Indexes:** `worker_cycles_started_idx` (started_at DESC)

**Written by:** [worker.ts](../../server/src/worker.ts) · **read by:** [volume-hours.ts](../../server/src/assurance/volume-hours.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts), [platform.controller.ts](../../server/src/platform.controller.ts)

### worker_heartbeat

The last sign of life of each worker process. `/api/health` reads it.

*table · created by [202610261200_foundation.sql](../../server/migrations/202610261200_foundation.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `worker_id` | text | no |  | PK |
| `version` | text | no |  |  |
| `last_beat` | timestamptz | no |  |  |

**Written by:** [worker.ts](../../server/src/worker.ts) · **read by:** [platform.controller.ts](../../server/src/platform.controller.ts)

## Problems and situations

Alarms, the situations that group them by probable cause, the work on them, and who was notified.

Entity diagram: [problems.mmd](../diagrams/database/problems.mmd) · [SVG](../diagrams/database/problems.svg)

### issue_notes

Notes engineers write on a problem.

*table · created by [202610291300_situations_maintenance.sql](../../server/migrations/202610291300_situations_maintenance.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `issue_id` | uuid | no |  | → [`issues`](#issues) (on delete cascade) |
| `author_id` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `text` | text | no |  |  |
| `created_at` | timestamptz | no | `now()` |  |

**Indexes:** `issue_notes_issue_idx` (issue_id, created_at)

**Written by:** [situations.controller.ts](../../server/src/assurance/situations.controller.ts) · **read by:** [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts)

### issues

Something that is not Healthy: opened on the first non-healthy result, closed when it is healthy again. key: 'item:<baseline item id>' or 'health:<connection id>'. One open issue per key.

*table · created by [202610291000_sources_health_issues.sql](../../server/migrations/202610291000_sources_health_issues.sql) · changed by [202610291100_issue_detail.sql](../../server/migrations/202610291100_issue_detail.sql), [202610291200_playbooks_changes_lab.sql](../../server/migrations/202610291200_playbooks_changes_lab.sql), [202610291300_situations_maintenance.sql](../../server/migrations/202610291300_situations_maintenance.sql), [202610291400_verified_recovery.sql](../../server/migrations/202610291400_verified_recovery.sql), [202611021000_situations.sql](../../server/migrations/202611021000_situations.sql), [202611051000_assurance_kpis.sql](../../server/migrations/202611051000_assurance_kpis.sql), [202611061000_review_fixes.sql](../../server/migrations/202611061000_review_fixes.sql), [202611081000_known_problems.sql](../../server/migrations/202611081000_known_problems.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `key` | text | no |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete cascade) |
| `baseline_item_id` | uuid | yes |  | → [`baseline_items`](#baseline_items) (on delete cascade) |
| `connection_id` | uuid | yes |  | → [`connections`](#connections) (on delete cascade) |
| `title` | text | no |  |  |
| `condition` | check_condition | no |  |  |
| `evidence` | evidence_state | no |  |  |
| `explanation` | text | no |  |  |
| `opened_at` | timestamptz | no | `now()` |  |
| `last_seen_at` | timestamptz | no | `now()` |  |
| `closed_at` | timestamptz | yes |  |  |
| `detail` | jsonb | no | `'{}'::jsonb` |  |
| `investigation` | jsonb | yes |  |  |
| `notified_at` | timestamptz | yes |  |  |
| `acknowledged_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `acknowledged_at` | timestamptz | yes |  |  |
| `assigned_to` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `cause` | text | yes |  |  |
| `healthy_streak` | integer | no | `0` |  |
| `situation_id` | uuid | yes |  | → [`situations`](#situations) (on delete set null) |
| `situation_pinned` | boolean | no | `false` |  |
| `problem_started_at` | timestamptz | yes |  |  |
| `blind_missing_minutes` | numeric | yes |  |  |
| `blind_late_minutes` | numeric | yes |  |  |
| `blind_checked_at` | timestamptz | yes |  |  |
| `cause_side` | text | yes |  |  |
| `cause_note` | text | yes |  |  |
| `cause_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `cause_at` | timestamptz | yes |  |  |

**Rules:** `CHECK ((blind_late_minutes >= (0)::numeric))` · `CHECK ((blind_missing_minutes >= (0)::numeric))` · `CHECK ((length(cause_note) &lt;= 300))` · `CHECK ((cause_side = ANY (ARRAY['customer'::text, 'ours'::text, 'undetermined'::text])))`

**Indexes:** `issues_one_open` (key) WHERE (closed_at IS NULL) (unique) · `issues_recent_idx` (closed_at DESC, opened_at DESC) · `issues_situation_idx` (situation_id)

**Written by:** [assurance.controller.ts](../../server/src/assurance/assurance.controller.ts), [correlate.ts](../../server/src/assurance/correlate.ts), [kpis.controller.ts](../../server/src/assurance/kpis.controller.ts), [playbooks.ts](../../server/src/assurance/playbooks.ts), [runner.ts](../../server/src/assurance/runner.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts) · **read by:** [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [console.controller.ts](../../server/src/assurance/console.controller.ts), [delivery.controller.ts](../../server/src/assurance/delivery.controller.ts), [problems.ts](../../server/src/assurance/problems.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [search.controller.ts](../../server/src/assurance/search.controller.ts), [topology.controller.ts](../../server/src/assurance/topology.controller.ts), [topology.ts](../../server/src/assurance/topology.ts), [views.controller.ts](../../server/src/assurance/views.controller.ts), [work.controller.ts](../../server/src/assurance/work.controller.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts), [aws-checks.ts](../../server/src/aws/aws-checks.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [notify.ts](../../server/src/notify.ts), [platform.controller.ts](../../server/src/platform.controller.ts), [opsx.ts](../../server/src/workflows/nodes/opsx.ts)

### maintenance_windows

Planned work: notifications are muted for the scope, evidence and issues are still recorded.

*table · created by [202610291300_situations_maintenance.sql](../../server/migrations/202610291300_situations_maintenance.sql) · changed by [202611201100_change_management.sql](../../server/migrations/202611201100_change_management.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete cascade) |
| `connection_id` | uuid | yes |  | → [`connections`](#connections) (on delete cascade) |
| `reason` | text | no |  |  |
| `starts_at` | timestamptz | no | `now()` |  |
| `ends_at` | timestamptz | no |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `baseline_item_ids` | uuid[] | yes |  |  |
| `change_id` | uuid | yes |  | → [`change_requests`](#change_requests) (on delete set null) |

**Rules:** `CHECK ((ends_at > starts_at))` · `CHECK (((customer_id IS NOT NULL) OR (connection_id IS NOT NULL)))`

**Indexes:** `maintenance_windows_active_idx` (ends_at)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts) · **read by:** [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [views.controller.ts](../../server/src/assurance/views.controller.ts), [notify.ts](../../server/src/notify.ts)

### notification_log

Final improvements part 2 (owner, 11 Dec): email is the only notification channel (Slack removed). Every alarm and backup notice OpsX emails is written here with its delivery status, so "was anyone told?" has an answer. Change request emails keep their own record in the change's history; shared changes keep theirs in change_shares. Existing Slack connections and their secrets are left as they are (nothing is deleted); OpsX no longer sends to them.

*table · created by [202612311300_notification_log.sql](../../server/migrations/202612311300_notification_log.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('notification_log_id_seq'::regclass)` | PK |
| `at` | timestamptz | no | `now()` |  |
| `kind` | text | no |  |  |
| `ref` | text | yes |  |  |
| `subject` | text | no |  |  |
| `recipients` | integer | no | `0` |  |
| `ok` | boolean | no |  |  |
| `detail` | text | no | `''::text` |  |

**Indexes:** `notification_log_at` (at DESC)

**Written by:** [notify.ts](../../server/src/notify.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts)

### situation_evidence

An excerpt OpsX itself read from a server (never text sent by a browser): which file or effective view, where, its SHA-256 and change time at capture, the exact content kept (secrets were already hidden on the server), who and when. Immutable: there is no update; it is evidence of what the file said at that moment.

*table · created by [202612141000_situation_evidence.sql](../../server/migrations/202612141000_situation_evidence.sql) · changed by [202612161000_evidence_customer_server.sql](../../server/migrations/202612161000_evidence_customer_server.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `situation_id` | uuid | no |  | → [`situations`](#situations) (on delete cascade) |
| `kind` | text | no |  |  |
| `source` | text | no |  |  |
| `target_id` | uuid | no |  |  |
| `target_name` | text | no |  |  |
| `path` | text | yes |  |  |
| `conf` | text | yes |  |  |
| `stanza` | text | yes |  |  |
| `app` | text | yes |  |  |
| `lines` | text | yes |  |  |
| `file_mtime` | timestamptz | yes |  |  |
| `file_sha256` | text | yes |  |  |
| `content` | text | no |  |  |
| `content_sha256` | text | no |  |  |
| `hidden` | integer | no | `0` |  |
| `note` | text | no | `''::text` |  |
| `captured_by` | uuid | no |  | → [`users`](#users) |
| `captured_at` | timestamptz | no | `now()` |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `server_id` | uuid | yes |  | → [`servers`](#servers) (on delete set null) |

**Rules:** `CHECK ((length(content) &lt;= 65536))` · `CHECK ((kind = ANY (ARRAY['file'::text, 'effective'::text, 'log'::text])))` · `CHECK ((length(note) &lt;= 1000))` · `CHECK ((source = ANY (ARRAY['splunk_config'::text, 'server_files'::text])))`

**Indexes:** `situation_evidence_customer_idx` (customer_id, captured_at DESC) · `situation_evidence_server_idx` (server_id, captured_at DESC) · `situation_evidence_situation_idx` (situation_id, captured_at DESC)

**Written by:** [evidence.controller.ts](../../server/src/splunk-config/evidence.controller.ts) · **read by:** [situations.controller.ts](../../server/src/assurance/situations.controller.ts)

### situations

Problems with one probable cause, handled as one: the root problem, the analysis, and when somebody was last notified.

*table · created by [202611021000_situations.sql](../../server/migrations/202611021000_situations.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete cascade) |
| `connection_id` | uuid | yes |  | → [`connections`](#connections) (on delete set null) |
| `root_issue_id` | uuid | yes |  |  |
| `root_level` | text | yes |  |  |
| `title` | text | no |  |  |
| `condition` | check_condition | no |  |  |
| `analysis` | jsonb | no | `'{}'::jsonb` |  |
| `opened_at` | timestamptz | no |  |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `closed_at` | timestamptz | yes |  |  |
| `merged_into` | uuid | yes |  | → [`situations`](#situations) (on delete set null) |
| `notified_at` | timestamptz | yes |  |  |
| `notified_level` | text | yes |  |  |
| `notified_condition` | text | yes |  |  |

**Indexes:** `situations_open_idx` (closed_at DESC, opened_at DESC)

**Written by:** [correlate.ts](../../server/src/assurance/correlate.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts) · **read by:** [change-history.controller.ts](../../server/src/activity/change-history.controller.ts), [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [kpis.controller.ts](../../server/src/assurance/kpis.controller.ts), [problems.ts](../../server/src/assurance/problems.ts), [work.controller.ts](../../server/src/assurance/work.controller.ts), [notify.ts](../../server/src/notify.ts), [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts), [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts), [evidence.controller.ts](../../server/src/splunk-config/evidence.controller.ts)

## Topology

Resources and relationships a person recorded, and saved diagram positions. Everything else on a map is computed from other tables.

Entity diagram: [topology.mmd](../diagrams/database/topology.mmd) · [SVG](../diagrams/database/topology.svg)

### topology_layouts

view is 'fleet' or a customer id. Positions are per view, so one diagram never moves another.

*table · created by [202611111000_topology_model.sql](../../server/migrations/202611111000_topology_model.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `view` | text | no |  | PK |
| `node_key` | text | no |  | PK |
| `x` | double precision | no |  |  |
| `y` | double precision | no |  |  |
| `updated_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `updated_at` | timestamptz | no | `now()` |  |

**Written by:** [topology.controller.ts](../../server/src/assurance/topology.controller.ts)

### topology_links

Relationships a person recorded between two nodes of a map.

*table · created by [202611111000_topology_model.sql](../../server/migrations/202611111000_topology_model.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete cascade) |
| `from_key` | text | no |  |  |
| `to_key` | text | no |  |  |
| `relation` | text | no |  |  |
| `note` | text | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((from_key &lt;> to_key))` · `CHECK ((length(note) &lt;= 500))`

**Indexes:** `topology_links_customer_idx` (customer_id) · `topology_links_unique` (from_key, to_key, relation) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [topology.controller.ts](../../server/src/assurance/topology.controller.ts) · **read by:** [topology.ts](../../server/src/assurance/topology.ts)

### topology_nodes

One topology model (2026-11-06): components and relationships a person records, and saved diagram positions. Discovered resources stay in discovered_facts and are never copied here. A person-recorded item has no health evidence. customer_id NULL means a shared component. recorded_dependencies is copied here and retired, to be dropped later. Rollback: DROP TABLE topology_layouts, topology_links, topology_nodes;

*table · created by [202611111000_topology_model.sql](../../server/migrations/202611111000_topology_model.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete cascade) |
| `kind` | text | no |  |  |
| `name` | text | no |  |  |
| `site` | text | yes |  |  |
| `address` | text | yes |  |  |
| `note` | text | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((length(address) &lt;= 200))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((length(note) &lt;= 500))` · `CHECK ((length(site) &lt;= 120))`

**Indexes:** `topology_nodes_customer_idx` (customer_id)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [topology.controller.ts](../../server/src/assurance/topology.controller.ts) · **read by:** [search.controller.ts](../../server/src/assurance/search.controller.ts), [topology.ts](../../server/src/assurance/topology.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts)

## Changes, sharing and reports

Change requests with their whole history, the hash-chained activity log, what was sent to a manager, and generated reports.

Entity diagram: [changes.mmd](../diagrams/database/changes.mmd) · [SVG](../diagrams/database/changes.svg)

### activity_cursor

How far each source has been copied.

*table · created by [202612051000_activity_log.sql](../../server/migrations/202612051000_activity_log.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `source` | text | no |  | PK |
| `position` | text | no |  |  |
| `updated_at` | timestamptz | no | `now()` |  |

**Written by:** [ingest.ts](../../server/src/activity/ingest.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts)

### activity_events

Cloud Operations Phase 1 (docs/CLOUD_OPERATIONS_PLAN.md, ADR-0010): the unified Activity Log. One normalized, append-only, hash-chained record per activity, copied by the worker from the sources that already exist (audit_log, CloudTrail write events, confirmed AWS resource changes, workflow run results, OpsX change verification). No foreign keys on purpose: removing an account, user or customer must never rewrite or block the history. Rollback: DROP TABLE activity_events, activity_cursor; DROP FUNCTION activity_events_guard();

*table · created by [202612051000_activity_log.sql](../../server/migrations/202612051000_activity_log.sql) · changed by [202612061000_operations.sql](../../server/migrations/202612061000_operations.sql), [202612311600_accountability.sql](../../server/migrations/202612311600_accountability.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('activity_events_id_seq'::regclass)` | PK |
| `occurred_at` | timestamptz | no |  |  |
| `observed_at` | timestamptz | no | `now()` |  |
| `source` | text | no |  | unique |
| `source_event_id` | text | no |  | unique |
| `platform` | text | no |  |  |
| `category` | text | no |  |  |
| `actor` | text | yes |  |  |
| `actor_user_id` | uuid | yes |  |  |
| `actor_type` | text | yes |  |  |
| `aws_account` | text | yes |  |  |
| `aws_account_ref` | uuid | yes |  |  |
| `region` | text | yes |  |  |
| `customer_id` | uuid | yes |  |  |
| `customer` | text | yes |  |  |
| `resources` | jsonb | no | `'[]'::jsonb` |  |
| `action` | text | no |  |  |
| `result` | text | no |  |  |
| `before` | jsonb | yes |  |  |
| `requested` | jsonb | yes |  |  |
| `after` | jsonb | yes |  |  |
| `approval_ref` | text | yes |  |  |
| `run_id` | text | yes |  |  |
| `evidence` | jsonb | no | `'{}'::jsonb` |  |
| `prev_hash` | text | yes |  |  |
| `hash` | text | no |  |  |

**Rules:** `CHECK ((category = ANY (ARRAY['access'::text, 'view'::text, 'opsx'::text, 'workflow'::text, 'change'::text, 'aws_call'::text, 'aws_config'::text, 'operation'::text])))` · `CHECK ((platform = ANY (ARRAY['opsx'::text, 'aws'::text, 'splunk'::text])))` · `CHECK ((result = ANY (ARRAY['succeeded'::text, 'failed'::text, 'partial'::text, 'cancelled'::text, 'pending'::text, 'unknown'::text])))` · `CHECK ((source = ANY (ARRAY['opsx'::text, 'aws_cloudtrail'::text, 'aws_change'::text, 'workflow'::text, 'change_verify'::text, 'record'::text, 'splunk_change'::text])))` · `UNIQUE (source, source_event_id)`

**Indexes:** `activity_events_actor_idx` (actor) · `activity_events_correlation_idx` (((evidence ->> 'correlation_id'::text))) · `activity_events_res_idx` (resources jsonb_path_ops) · `activity_events_time_idx` (occurred_at DESC, id DESC)

**Triggers:** `activity_events_append_only` runs [`activity_events_guard()`](#functions-and-triggers) · `no_truncate` runs [`log_no_truncate()`](#functions-and-triggers)

**Written by:** [ingest.ts](../../server/src/activity/ingest.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts), [change-history.controller.ts](../../server/src/activity/change-history.controller.ts)

### change_decision_links

Change Management C5 (docs/CHANGE_MANAGEMENT_PLAN.md): approval requests by email and Slack. Every channel ends in the same decision code (row lock, status and version check), so a request is decided once. A decision link is single-use, bound to one request version and one approver, and expires; only a hash of its token is stored. Opening it still needs a signed-in OpsX session (password + MFA) as that approver: the link alone grants nothing.

*table · created by [202611241000_change_approval_channels.sql](../../server/migrations/202611241000_change_approval_channels.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `change_id` | uuid | no |  | → [`change_requests`](#change_requests) (on delete cascade) |
| `version` | integer | no |  |  |
| `approver_id` | uuid | no |  | → [`users`](#users) (on delete cascade) |
| `channel` | text | no |  |  |
| `token_hash` | text | no |  | unique |
| `expires_at` | timestamptz | no |  |  |
| `used_at` | timestamptz | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((channel = 'email'::text))`

**Indexes:** `change_decision_links_change_idx` (change_id)

**Written by:** [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts)

### change_events

The timeline: every status change, decision and comment, in order. Searchable history (C6) reads it.

*table · created by [202611201100_change_management.sql](../../server/migrations/202611201100_change_management.sql) · changed by [202611211000_change_evidence.sql](../../server/migrations/202611211000_change_evidence.sql), [202611241000_change_approval_channels.sql](../../server/migrations/202611241000_change_approval_channels.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('change_events_id_seq'::regclass)` | PK |
| `change_id` | uuid | no |  | → [`change_requests`](#change_requests) (on delete cascade) |
| `at` | timestamptz | no | `now()` |  |
| `actor_id` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `actor_label` | text | no |  |  |
| `kind` | text | no |  |  |
| `from_status` | text | yes |  |  |
| `to_status` | text | yes |  |  |
| `note` | text | yes |  |  |
| `detail` | jsonb | no | `'{}'::jsonb` |  |

**Rules:** `CHECK ((kind = ANY (ARRAY['status'::text, 'comment'::text, 'edit'::text, 'evidence'::text, 'sent'::text])))` · `CHECK ((length(note) &lt;= 4000))`

**Indexes:** `change_events_change_idx` (change_id, at)

**Written by:** [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts), [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts)

### change_evidence

Evidence attached to a change request. Each item is a frozen snapshot with the period it covers.

*table · created by [202611211000_change_evidence.sql](../../server/migrations/202611211000_change_evidence.sql) · changed by [202611221000_change_verification.sql](../../server/migrations/202611221000_change_verification.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `change_id` | uuid | no |  | → [`change_requests`](#change_requests) (on delete cascade) |
| `kind` | text | no |  |  |
| `title` | text | no |  |  |
| `summary` | text | no | `''::text` |  |
| `condition` | text | yes |  |  |
| `period_from` | timestamptz | yes |  |  |
| `period_to` | timestamptz | yes |  |  |
| `collected_at` | timestamptz | no | `now()` |  |
| `snapshot` | jsonb | no | `'{}'::jsonb` |  |
| `issue_id` | uuid | yes |  | → [`issues`](#issues) (on delete set null) |
| `file_id` | uuid | yes |  | → [`change_files`](#change_files) (on delete set null) |
| `url` | text | yes |  |  |
| `added_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `added_at` | timestamptz | no | `now()` |  |
| `removed_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `removed_at` | timestamptz | yes |  |  |
| `remove_note` | text | yes |  |  |

**Rules:** `CHECK ((condition = ANY (ARRAY['healthy'::text, 'degraded'::text, 'broken'::text, 'unknown'::text, 'no_evidence'::text])))` · `CHECK ((kind = ANY (ARRAY['issue'::text, 'range'::text, 'state'::text, 'report'::text, 'file'::text, 'link'::text, 'verification'::text])))` · `CHECK ((length(summary) &lt;= 2000))` · `CHECK (((length(title) >= 1) AND (length(title) &lt;= 300)))` · `CHECK (((url IS NULL) OR ((length(url) &lt;= 2000) AND (url ~ '^https?://'::text))))`

**Indexes:** `change_evidence_change_idx` (change_id, added_at)

**Written by:** [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts) · **read by:** [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts)

### change_files

Attachments of change requests (at most 10 MB, type checked by content), with their SHA-256.

*table · created by [202611211000_change_evidence.sql](../../server/migrations/202611211000_change_evidence.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `change_id` | uuid | no |  | → [`change_requests`](#change_requests) (on delete cascade) |
| `name` | text | no |  |  |
| `mime` | text | no |  |  |
| `size` | integer | no |  |  |
| `sha256` | text | no |  |  |
| `data` | bytea | no |  |  |
| `uploaded_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `uploaded_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((mime = ANY (ARRAY['application/pdf'::text, 'image/png'::text, 'image/jpeg'::text, 'image/gif'::text, 'image/webp'::text, 'text/plain'::text, 'text/csv'::text])))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 200)))` · `CHECK (((size >= 1) AND (size &lt;= 10485760)))`

**Indexes:** `change_files_change_idx` (change_id)

**Written by:** [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts)

### change_logs

What OpsX did for a change: messages sent, verification steps.

*table · created by [202611231000_change_history_retention.sql](../../server/migrations/202611231000_change_history_retention.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('change_logs_id_seq'::regclass)` | PK |
| `change_id` | uuid | yes |  | → [`change_requests`](#change_requests) (on delete cascade) |
| `at` | timestamptz | no | `now()` |  |
| `kind` | text | no |  |  |
| `detail` | jsonb | no | `'{}'::jsonb` |  |

**Rules:** `CHECK ((kind = ANY (ARRAY['verification'::text, 'delivery'::text])))`

**Indexes:** `change_logs_at_idx` (at) · `change_logs_change_idx` (change_id, at DESC)

**Written by:** [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts) · **read by:** [changes.controller.ts](../../server/src/assurance/changes.controller.ts)

### change_messages

Every email OpsX sent for a change, per message: who to, through which sender, and what the mail service answered. "accepted" means the mail service took it; OpsX can't see the recipient's inbox.

*table · created by [202611251000_change_senders_recipients.sql](../../server/migrations/202611251000_change_senders_recipients.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `change_id` | uuid | no |  | → [`change_requests`](#change_requests) (on delete cascade) |
| `version` | integer | no |  |  |
| `kind` | text | no |  |  |
| `sender` | text | no |  |  |
| `from_address` | text | no |  |  |
| `to_addrs` | text[] | no |  |  |
| `cc_addrs` | text[] | no | `'{}'::text[]` |  |
| `approver_id` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `link_id` | uuid | yes |  | → [`change_decision_links`](#change_decision_links) (on delete set null) |
| `subject` | text | no |  |  |
| `status` | text | no |  |  |
| `result` | text | yes |  |  |
| `error` | text | yes |  |  |
| `sent_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `sent_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((kind = ANY (ARRAY['approval'::text, 'notification'::text])))` · `CHECK ((status = ANY (ARRAY['accepted'::text, 'failed'::text])))`

**Indexes:** `change_messages_change_idx` (change_id, sent_at DESC)

**Written by:** [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts)

### change_requests

A person asks for a change, another person decides, the requester records that it was done. OpsX only records the decision trail; it does not carry out the change.

*table · created by [202610291200_playbooks_changes_lab.sql](../../server/migrations/202610291200_playbooks_changes_lab.sql) · changed by [202610291500_change_requests_v2.sql](../../server/migrations/202610291500_change_requests_v2.sql), [202611201100_change_management.sql](../../server/migrations/202611201100_change_management.sql), [202611201200_change_full_form.sql](../../server/migrations/202611201200_change_full_form.sql), [202611221000_change_verification.sql](../../server/migrations/202611221000_change_verification.sql), [202611251000_change_senders_recipients.sql](../../server/migrations/202611251000_change_senders_recipients.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `issue_id` | uuid | yes |  | → [`issues`](#issues) (on delete set null) |
| `title` | text | no |  |  |
| `reason` | text | no |  |  |
| `status` | change_status | no | `'requested'::change_status` |  |
| `requested_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `requested_at` | timestamptz | no | `now()` |  |
| `decided_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `decided_at` | timestamptz | yes |  |  |
| `decision_note` | text | yes |  |  |
| `done_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `done_at` | timestamptz | yes |  |  |
| `done_note` | text | yes |  |  |
| `number` | integer | no |  |  |
| `asset_kind` | text | yes |  |  |
| `asset_id` | uuid | yes |  |  |
| `asset_name` | text | yes |  |  |
| `change_type` | text | yes |  |  |
| `risk` | text | yes |  |  |
| `window_start` | timestamptz | yes |  |  |
| `window_minutes` | integer | yes |  |  |
| `approver_id` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `steps` | text | yes |  |  |
| `rollback` | text | yes |  |  |
| `report` | jsonb | yes |  |  |
| `maintenance_id` | uuid | yes |  | → [`maintenance_windows`](#maintenance_windows) (on delete set null) |
| `environment` | text | no | `''::text` |  |
| `what_changes` | text | yes |  |  |
| `impact` | text | yes |  |  |
| `verification_plan` | text | yes |  |  |
| `window_end` | timestamptz | yes |  |  |
| `suppress_alerts` | boolean | no | `false` |  |
| `suppress_items` | uuid[] | no | `'{}'::uuid[]` |  |
| `result` | text | yes |  |  |
| `deviation` | text | yes |  |  |
| `implemented_start` | timestamptz | yes |  |  |
| `version` | integer | no | `1` |  |
| `submitted_at` | timestamptz | yes |  |  |
| `cancelled_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `cancelled_at` | timestamptz | yes |  |  |
| `cancel_note` | text | yes |  |  |
| `closed_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `closed_at` | timestamptz | yes |  |  |
| `close_note` | text | yes |  |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `full_form` | boolean | no | `false` |  |
| `verification` | jsonb | no | `'[]'::jsonb` |  |
| `verify_hours` | integer | no | `24` |  |
| `verification_result` | jsonb | yes |  |  |
| `verified_at` | timestamptz | yes |  |  |
| `notify_to` | text[] | no | `'{}'::text[]` |  |
| `notify_cc` | text[] | no | `'{}'::text[]` |  |
| `mail_sender` | text | yes |  |  |

**Rules:** `CHECK ((asset_kind = ANY (ARRAY['connection'::text, 'customer'::text])))` · `CHECK ((length(deviation) &lt;= 4000))` · `CHECK ((length(environment) &lt;= 60))` · `CHECK ((length(impact) &lt;= 4000))` · `CHECK (((mail_sender IS NULL) OR (mail_sender ~ '^(org\|account):[0-9a-f-]{36}$'::text)))` · `CHECK ((result = ANY (ARRAY['success'::text, 'partial'::text, 'failed'::text])))` · `CHECK ((risk = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text])))` · `CHECK ((length(verification_plan) &lt;= 4000))` · `CHECK (((verify_hours >= 1) AND (verify_hours &lt;= 168)))` · `CHECK ((length(what_changes) &lt;= 4000))` · `CHECK (((window_minutes >= 5) AND (window_minutes &lt;= 4320)))` · `CHECK (((window_end IS NULL) OR (window_start IS NULL) OR (window_end > window_start)))`

**Indexes:** `change_requests_ended_idx` (status, COALESCE(closed_at, cancelled_at, decided_at)) · `change_requests_status_idx` (status, requested_at DESC)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [mail-accounts.controller.ts](../../server/src/account/mail-accounts.controller.ts), [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts), [change-history.controller.ts](../../server/src/activity/change-history.controller.ts), [ingest.ts](../../server/src/activity/ingest.ts), [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts), [charts.controller.ts](../../server/src/assurance/charts.controller.ts), [correlate.ts](../../server/src/assurance/correlate.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [search.controller.ts](../../server/src/assurance/search.controller.ts), [workspaces.controller.ts](../../server/src/assurance/workspaces.controller.ts), [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts), [platform.controller.ts](../../server/src/platform.controller.ts), [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts), [config-change.controller.ts](../../server/src/splunk-config/config-change.controller.ts)

### change_settings

Change Management C6 (docs/CHANGE_MANAGEMENT_PLAN.md): retention and execution logs. Change records (request, timeline, evidence, files) are kept keep_change_days after the change ended (closed, rejected, cancelled); execution logs (verification runs, email / Slack deliveries) keep_log_days. Open changes are never removed. Admins change both.

*table · created by [202611231000_change_history_retention.sql](../../server/migrations/202611231000_change_history_retention.sql) · changed by [202611241000_change_approval_channels.sql](../../server/migrations/202611241000_change_approval_channels.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | integer | no | `1` | PK |
| `keep_change_days` | integer | no | `365` |  |
| `keep_log_days` | integer | no | `90` |  |
| `updated_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `updated_at` | timestamptz | no | `now()` |  |
| `public_url` | text | yes |  |  |
| `mail_connection_id` | uuid | yes |  | → [`connections`](#connections) (on delete set null) |

**Rules:** `CHECK ((id = 1))` · `CHECK (((keep_change_days >= 90) AND (keep_change_days &lt;= 3650)))` · `CHECK (((keep_log_days >= 30) AND (keep_log_days &lt;= 365)))` · `CHECK (((public_url IS NULL) OR ((length(public_url) &lt;= 200) AND (public_url ~ '^https?://[^/\s]+(/[^\s]*)?$'::text))))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [changes.controller.ts](../../server/src/assurance/changes.controller.ts) · **read by:** [change-history.controller.ts](../../server/src/activity/change-history.controller.ts), [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts), [change-mail.ts](../../server/src/assurance/change-mail.ts), [change-verify.ts](../../server/src/assurance/change-verify.ts)

### change_shares

Final improvements part 1 (owner, 11 Dec): Change History and "Send to manager". Every change is already recorded (audit_log → activity_events, now for every writing request through the change recorder); this table keeps what an engineer sent to a manager: a change that was done (with its result) or one proposed (with its evidence). No foreign keys on purpose, as in activity_events: removing a user or customer never rewrites what was sent. Evidence is stored with secrets removed (change-recorder.ts redact()). Rollback: DROP TABLE change_shares;

*table · created by [202612311100_change_history_share.sql](../../server/migrations/202612311100_change_history_share.sql) · changed by [202612311500_report_documents.sql](../../server/migrations/202612311500_report_documents.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `created_at` | timestamptz | no | `now()` |  |
| `from_user_id` | uuid | yes |  |  |
| `from_label` | text | no |  |  |
| `to_user_id` | uuid | no |  |  |
| `to_label` | text | no |  |  |
| `kind` | text | no |  |  |
| `title` | text | no |  |  |
| `reason` | text | yes |  |  |
| `customer_id` | uuid | yes |  |  |
| `customer` | text | yes |  |  |
| `resource` | jsonb | yes |  |  |
| `evidence` | jsonb | no | `'{}'::jsonb` |  |
| `audit_id` | bigint | yes |  |  |
| `activity_id` | bigint | yes |  |  |
| `page` | text | yes |  |  |
| `delivery` | jsonb | no | `'[]'::jsonb` |  |
| `seen_at` | timestamptz | yes |  |  |
| `report_id` | uuid | yes |  | → [`report_documents`](#report_documents) (on delete set null) |

**Rules:** `CHECK ((kind = ANY (ARRAY['proposed'::text, 'done'::text, 'report'::text])))`

**Indexes:** `change_shares_from_idx` (from_user_id, created_at DESC) · `change_shares_to_idx` (to_user_id, created_at DESC)

**Written by:** [change-history.controller.ts](../../server/src/activity/change-history.controller.ts)

### change_targets

What a change touches: any resource OpsX knows, several per request, with its name and state when picked.

*table · created by [202611201100_change_management.sql](../../server/migrations/202611201100_change_management.sql) · changed by [202612031000_change_targets_aws.sql](../../server/migrations/202612031000_change_targets_aws.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `change_id` | uuid | no |  | → [`change_requests`](#change_requests) (on delete cascade), unique |
| `kind` | text | no |  | unique |
| `ref` | text | no |  | unique |
| `name` | text | no |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `customer_name` | text | yes |  |  |
| `state` | text | yes |  |  |
| `detail` | jsonb | no | `'{}'::jsonb` |  |
| `picked_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((kind = ANY (ARRAY['customer'::text, 'splunk_environment'::text, 'host'::text, 'index'::text, 'aws_instance'::text, 'aws_resource'::text, 'server'::text, 'service'::text])))` · `UNIQUE (change_id, kind, ref)`

**Written by:** [changes.controller.ts](../../server/src/assurance/changes.controller.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts), [change-channels.controller.ts](../../server/src/assurance/change-channels.controller.ts), [change-evidence.controller.ts](../../server/src/assurance/change-evidence.controller.ts)

### record_changes

One changed configuration row: what differed before and after. Secrets are replaced before they are written here.

*table · created by [202612311600_accountability.sql](../../server/migrations/202612311600_accountability.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('record_changes_id_seq'::regclass)` | PK |
| `at` | timestamptz | no | `clock_timestamp()` |  |
| `table_name` | text | no |  |  |
| `row_key` | text | no |  |  |
| `label` | text | yes |  |  |
| `customer_id` | uuid | yes |  |  |
| `op` | text | no |  |  |
| `before` | jsonb | yes |  |  |
| `after` | jsonb | yes |  |  |
| `request_id` | text | yes |  |  |
| `actor_user_id` | uuid | yes |  |  |
| `actor` | text | yes |  |  |
| `actor_role` | text | yes |  |  |
| `origin` | text | yes |  |  |

**Rules:** `CHECK ((op = ANY (ARRAY['created'::text, 'updated'::text, 'deleted'::text])))`

**Indexes:** `record_changes_request_idx` (request_id) WHERE (request_id IS NOT NULL)

**Triggers:** `no_truncate` runs [`log_no_truncate()`](#functions-and-triggers) · `record_changes_append_only` runs [`record_changes_guard()`](#functions-and-triggers)

**Written by:** [ingest.ts](../../server/src/activity/ingest.ts)

### report_documents

Final improvements part 6: the reports engineers generate from any page. A row is one document as it left OpsX: its text, tables and chart data (no page markup), who made it, for whom, and the fingerprint and signature that show it was not changed afterwards (same Ed25519 key as delivery proofs, derived outside the database). A customer copy is stored exactly as it was cleaned; what was removed is only counted. Rollback: DROP TABLE report_documents; and restore the old CHECK (delete shares of kind 'report' first).

*table · created by [202612311500_report_documents.sql](../../server/migrations/202612311500_report_documents.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `number` | integer | no |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `created_by` | uuid | yes |  |  |
| `created_label` | text | no |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete cascade) |
| `audience` | text | no |  |  |
| `title` | text | no |  |  |
| `page` | text | yes |  |  |
| `payload` | text | no |  |  |
| `fingerprint` | text | no |  |  |
| `signature` | text | no |  |  |
| `key_id` | text | no |  |  |

**Rules:** `CHECK ((audience = ANY (ARRAY['internal'::text, 'customer'::text])))` · `CHECK (((audience = 'internal'::text) OR (customer_id IS NOT NULL)))`

**Indexes:** `report_documents_customer_idx` (customer_id, created_at DESC) · `report_documents_recent_idx` (created_at DESC)

**Written by:** [report-documents.controller.ts](../../server/src/assurance/report-documents.controller.ts)

### splunk_changes

Configuration changed in Splunk itself, as Splunk's own change tracker (_configtracker, Splunk 9 and newer) reports it.

*table · created by [202612311600_accountability.sql](../../server/migrations/202612311600_accountability.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('splunk_changes_id_seq'::regclass)` | PK |
| `connection_id` | uuid | no |  | unique |
| `at` | timestamptz | no |  |  |
| `path` | text | no |  |  |
| `action` | text | no |  |  |
| `stanza` | text | yes |  |  |
| `before` | jsonb | yes |  |  |
| `after` | jsonb | yes |  |  |
| `fingerprint` | text | no |  | unique |
| `seen_at` | timestamptz | no | `now()` |  |

**Rules:** `UNIQUE (connection_id, fingerprint)`

**Written by:** [splunk-changes.ts](../../server/src/connectors/splunk-changes.ts) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts)

## Operations

Everything that can change infrastructure: the request, its approvals, its steps and what was read back.

Entity diagram: [operations.mmd](../diagrams/database/operations.mmd) · [SVG](../diagrams/database/operations.svg)

### aws_change_connections

Change roles per AWS account and tier. Only the operator process uses them; the ARN and external id are sealed.

*table · created by [202612061000_operations.sql](../../server/migrations/202612061000_operations.sql) · changed by [202612071000_cloud_ops_recovery.sql](../../server/migrations/202612071000_cloud_ops_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade), unique |
| `account_ref` | uuid | no |  | → [`aws_accounts`](#aws_accounts) (on delete cascade), unique |
| `tier` | text | no |  | unique |
| `enabled` | boolean | no | `true` |  |
| `doctor` | jsonb | yes |  |  |
| `doctor_at` | timestamptz | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((tier = ANY (ARRAY['routine'::text, 'modify'::text, 'build'::text])))` · `UNIQUE (account_ref, tier)`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [manage.ts](../../server/src/operations/manage.ts), [operations.controller.ts](../../server/src/operations/operations.controller.ts) · **read by:** [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.ts](../../server/src/onboarding/environments.ts), [store.ts](../../server/src/operations/store.ts)

### clone_plans

Plans to copy an environment to another Region or account: ordered operations, checks and manual steps.

*table · created by [202612071000_cloud_ops_recovery.sql](../../server/migrations/202612071000_cloud_ops_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `template_id` | uuid | no |  | → [`infra_templates`](#infra_templates) |
| `template_version` | integer | no |  | → [`infra_templates`](#infra_templates) |
| `target_account_ref` | uuid | no |  | → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `target_region` | text | no |  |  |
| `stack_name` | text | no |  |  |
| `steps` | jsonb | no | `'[]'::jsonb` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [cloud.controller.ts](../../server/src/operations/cloud.controller.ts)

### infra_templates

One row per version; a new version never changes an old one.

*table · created by [202612071000_cloud_ops_recovery.sql](../../server/migrations/202612071000_cloud_ops_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no |  | PK |
| `version` | integer | no |  | PK |
| `name` | text | no |  |  |
| `note` | text | yes |  |  |
| `account_ref` | uuid | yes |  | → [`aws_accounts`](#aws_accounts) (on delete set null) |
| `region` | text | no |  |  |
| `vpc_id` | text | no |  |  |
| `body` | jsonb | no |  |  |
| `parameters` | jsonb | no | `'{}'::jsonb` |  |
| `manual` | jsonb | no | `'[]'::jsonb` |  |
| `resources` | jsonb | no | `'[]'::jsonb` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((length(note) &lt;= 1000))` · `CHECK ((version > 0))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [cloud.controller.ts](../../server/src/operations/cloud.controller.ts) · **read by:** [operations.controller.ts](../../server/src/operations/operations.controller.ts)

### operation_approvals

Who approved, rejected or overrode an operation. A trigger refuses a decision by the requester, except an Admin Override where it is allowed.

*table · created by [202612061000_operations.sql](../../server/migrations/202612061000_operations.sql) · changed by [202612101000_admin_override.sql](../../server/migrations/202612101000_admin_override.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `operation_id` | uuid | no |  | PK, → [`operations`](#operations) (on delete cascade) |
| `user_id` | uuid | no |  | PK, → [`users`](#users) |
| `decision` | text | no |  |  |
| `note` | text | yes |  |  |
| `at` | timestamptz | no | `now()` |  |
| `environment` | text | yes |  |  |

**Rules:** `CHECK ((decision = ANY (ARRAY['approve'::text, 'reject'::text, 'override'::text])))` · `CHECK ((length(note) &lt;= 1000))`

**Triggers:** `operation_approvals_not_requester` runs [`operation_approvals_guard()`](#functions-and-triggers)

**Written by:** [operations.controller.ts](../../server/src/operations/operations.controller.ts) · **read by:** [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts), [operator.ts](../../server/src/operator.ts), [config-change.controller.ts](../../server/src/splunk-config/config-change.controller.ts)

### operation_policies

No rule = denied. Deny beats approve beats allow. Empty actions = every action; NULL scope = any.

*table · created by [202612061000_operations.sql](../../server/migrations/202612061000_operations.sql) · changed by [202612211100_policy_resource.sql](../../server/migrations/202612211100_policy_resource.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `effect` | text | no |  |  |
| `roles` | text[] | no |  |  |
| `actions` | text[] | no | `'{}'::text[]` |  |
| `account_ref` | uuid | yes |  | → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `region` | text | yes |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete cascade) |
| `resource_type` | text | yes |  |  |
| `environment` | text | yes |  |  |
| `note` | text | no |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `resource_id` | text | yes |  |  |

**Rules:** `CHECK ((effect = ANY (ARRAY['allow'::text, 'approve'::text, 'deny'::text])))` · `CHECK (((length(note) >= 1) AND (length(note) &lt;= 500)))` · `CHECK (((length(resource_id) >= 1) AND (length(resource_id) &lt;= 200)))` · `CHECK (((cardinality(roles) > 0) AND (roles &lt;@ ARRAY['engineer'::text, 'soc_lead'::text, 'admin'::text])))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [disconnect.ts](../../server/src/onboarding/disconnect.ts), [servers.ts](../../server/src/onboarding/servers.ts), [manage.ts](../../server/src/operations/manage.ts), [operations.controller.ts](../../server/src/operations/operations.controller.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts) · **read by:** [environments.ts](../../server/src/onboarding/environments.ts), [store.ts](../../server/src/operations/store.ts)

### operation_settings

The kill switch: one row.

*table · created by [202612061000_operations.sql](../../server/migrations/202612061000_operations.sql) · changed by [202612101000_admin_override.sql](../../server/migrations/202612101000_admin_override.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | boolean | no | `true` | PK |
| `paused` | boolean | no | `false` |  |
| `paused_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `paused_at` | timestamptz | yes |  |  |
| `note` | text | yes |  |  |
| `override_environments` | text[] | no | `'{lab}'::text[]` |  |

**Rules:** `CHECK (id)` · `CHECK ((override_environments &lt;@ ARRAY['staging'::text, 'test'::text, 'lab'::text]))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [operations.controller.ts](../../server/src/operations/operations.controller.ts) · **read by:** [override.ts](../../server/src/operations/override.ts), [store.ts](../../server/src/operations/store.ts)

### operations

Every request to change infrastructure: input, preview, hash of the state it was based on, risk, approvals, steps, result and what was read back.

*table · created by [202612061000_operations.sql](../../server/migrations/202612061000_operations.sql) · changed by [202612081000_splunk_control.sql](../../server/migrations/202612081000_splunk_control.sql), [202612211000_disconnect_keeps_history.sql](../../server/migrations/202612211000_disconnect_keeps_history.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `number` | integer | no |  | unique |
| `action` | text | no |  |  |
| `tier` | text | no |  |  |
| `risk` | text | no |  |  |
| `account_ref` | uuid | yes |  | → [`aws_accounts`](#aws_accounts) (on delete set null) |
| `aws_account` | text | yes |  |  |
| `region` | text | no |  |  |
| `resource_row` | uuid | yes |  |  |
| `resource_type` | text | no |  |  |
| `resource_id` | text | no |  |  |
| `resource_name` | text | yes |  |  |
| `customer_id` | uuid | yes |  |  |
| `customer` | text | yes |  |  |
| `input` | jsonb | no | `'{}'::jsonb` |  |
| `preview` | jsonb | no |  |  |
| `state_hash` | text | no |  |  |
| `decision` | text | no |  |  |
| `approvals_needed` | integer | no | `0` |  |
| `policy_ref` | uuid | yes |  |  |
| `status` | text | no |  |  |
| `requested_by` | uuid | no |  | → [`users`](#users) |
| `requested_at` | timestamptz | no | `now()` |  |
| `note` | text | yes |  |  |
| `change_ref` | uuid | yes |  | → [`change_requests`](#change_requests) (on delete set null) |
| `idempotency_key` | text | no |  | unique |
| `expires_at` | timestamptz | yes |  |  |
| `started_at` | timestamptz | yes |  |  |
| `finished_at` | timestamptz | yes |  |  |
| `runner_id` | text | yes |  |  |
| `heartbeat_at` | timestamptz | yes |  |  |
| `result` | jsonb | no | `'{}'::jsonb` |  |
| `error` | text | yes |  |  |
| `steps` | jsonb | no | `'[]'::jsonb` |  |
| `target_kind` | text | no | `'aws'::text` |  |
| `situation_ref` | uuid | yes |  | → [`situations`](#situations) (on delete set null) |

**Rules:** `CHECK (((approvals_needed >= 0) AND (approvals_needed &lt;= 2)))` · `CHECK ((decision = ANY (ARRAY['allow'::text, 'approve'::text])))` · `CHECK ((length(note) &lt;= 1000))` · `CHECK ((risk = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'critical'::text])))` · `CHECK ((status = ANY (ARRAY['pending_approval'::text, 'queued'::text, 'prechecking'::text, 'executing'::text, 'verifying'::text, 'succeeded'::text, 'failed'::text, 'partial'::text, 'unknown'::text, 'rejected'::text, 'cancelled'::text, 'expired'::text])))` · `CHECK (((target_kind = 'aws'::text) OR (account_ref IS NULL)))` · `CHECK ((target_kind = ANY (ARRAY['aws'::text, 'splunk'::text])))`

**Indexes:** `operations_one_active` (account_ref, resource_id) WHERE (status = ANY (ARRAY['prechecking'::text, 'executing'::text, 'verifying'::text])) (unique) · `operations_one_active_splunk` (resource_id) WHERE ((target_kind = 'splunk'::text) AND (status = ANY (ARRAY['prechecking'::text, 'executing'::text, 'verifying'::text]))) (unique) · `operations_resource_idx` (account_ref, resource_id, requested_at DESC) · `operations_situation_idx` (situation_ref) WHERE (situation_ref IS NOT NULL) · `operations_status_idx` (status, requested_at)

**Written by:** [operations.controller.ts](../../server/src/operations/operations.controller.ts), [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts), [operator.ts](../../server/src/operator.ts), [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts), [config-change.controller.ts](../../server/src/splunk-config/config-change.controller.ts) · **read by:** [change-history.controller.ts](../../server/src/activity/change-history.controller.ts), [ingest.ts](../../server/src/activity/ingest.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [cloud.controller.ts](../../server/src/operations/cloud.controller.ts), [config.controller.ts](../../server/src/splunk-config/config.controller.ts)

### restore_tests

Restore tests of snapshots: how far each got and how long the data took to become available.

*table · created by [202612071000_cloud_ops_recovery.sql](../../server/migrations/202612071000_cloud_ops_recovery.sql) · changed by [202612211000_disconnect_keeps_history.sql](../../server/migrations/202612211000_disconnect_keeps_history.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('restore_tests_id_seq'::regclass)` | PK |
| `operation_id` | uuid | yes |  | → [`operations`](#operations) (on delete set null) |
| `account_ref` | uuid | yes |  | → [`aws_accounts`](#aws_accounts) (on delete set null) |
| `region` | text | no |  |  |
| `snapshot_id` | text | no |  |  |
| `level` | text | no | `'volume'::text` |  |
| `ok` | boolean | no |  |  |
| `available_after_s` | integer | yes |  |  |
| `detail` | jsonb | no | `'{}'::jsonb` |  |
| `at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((level = 'volume'::text))`

**Indexes:** `restore_tests_snapshot_idx` (account_ref, snapshot_id, at DESC)

**Written by:** [operator.ts](../../server/src/operator.ts) · **read by:** [intel.controller.ts](../../server/src/aws/intel.controller.ts)

### splunk_controls

Service control of a Splunk: its server, control connection, environment and last status.

*table · created by [202612081000_splunk_control.sql](../../server/migrations/202612081000_splunk_control.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `splunk_connection_id` | uuid | no |  | PK, → [`connections`](#connections) (on delete cascade) |
| `server_id` | uuid | no |  | → [`servers`](#servers) (on delete cascade) |
| `control_connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade) |
| `environment` | text | no |  |  |
| `enabled` | boolean | no | `true` |  |
| `last_status` | jsonb | yes |  |  |
| `last_status_at` | timestamptz | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((environment = ANY (ARRAY['production'::text, 'staging'::text, 'test'::text, 'lab'::text])))`

**Indexes:** `splunk_controls_server_idx` (server_id)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [servers.ts](../../server/src/onboarding/servers.ts), [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts), [splunk-control.ts](../../server/src/operations/splunk-control.ts) · **read by:** [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.ts](../../server/src/onboarding/environments.ts), [config.controller.ts](../../server/src/splunk-config/config.controller.ts)

## Servers and agents

Registered servers, which channel reaches each one, and the fixed programs OpsX may call on them.

Entity diagram: [servers.mmd](../diagrams/database/servers.mmd) · [SVG](../diagrams/database/servers.svg)

### command_rules

A rule is a pattern ("journalctl -u <unit> -n <lines:1-500>"). Anyone who builds workflows may propose one; a SOC lead or admin who did not write it approves it. Only approved rules let a command run.

*table · created by [202611161000_remote_commands.sql](../../server/migrations/202611161000_remote_commands.sql) · changed by [202611181000_workflow_governance.sql](../../server/migrations/202611181000_workflow_governance.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `pattern` | text | no |  |  |
| `description` | text | no | `''::text` |  |
| `os` | text | no | `'linux'::text` |  |
| `status` | text | no | `'draft'::text` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `approved_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `approved_at` | timestamptz | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `min_role` | text | no | `'engineer'::text` |  |
| `needs_approval` | boolean | no | `false` |  |

**Rules:** `CHECK (((approved_by IS NULL) OR (created_by IS NULL) OR (approved_by &lt;> created_by)))` · `CHECK ((length(description) &lt;= 1000))` · `CHECK ((min_role = ANY (ARRAY['engineer'::text, 'soc_lead'::text, 'admin'::text])))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((os = ANY (ARRAY['linux'::text, 'windows'::text])))` · `CHECK (((length(pattern) >= 1) AND (length(pattern) &lt;= 1000)))` · `CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'disabled'::text])))`

**Indexes:** `command_rules_pattern_unique` (os, pattern) WHERE (status &lt;> 'disabled'::text) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [rules.controller.ts](../../server/src/execution/rules.controller.ts), [servers.ts](../../server/src/onboarding/servers.ts) · **read by:** [run.ts](../../server/src/execution/run.ts)

### execution_bindings

Which execution connection may reach which servers: one server, or a rule (customer, environment, tag, OS, name). A binding only says how a server can be reached. What may run there is decided by actions, the allow-list and roles (U4, U7).

*table · created by [202611151100_servers_bindings.sql](../../server/migrations/202611151100_servers_bindings.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade) |
| `server_id` | uuid | yes |  | → [`servers`](#servers) (on delete cascade) |
| `selector` | jsonb | yes |  |  |
| `priority` | integer | no | `100` |  |
| `enabled` | boolean | no | `true` |  |
| `note` | text | no | `''::text` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((server_id IS NULL) &lt;> (selector IS NULL)))` · `CHECK ((length(note) &lt;= 300))` · `CHECK (((priority >= 1) AND (priority &lt;= 1000)))`

**Indexes:** `execution_bindings_connection_idx` (connection_id) · `execution_bindings_server_idx` (server_id)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [servers.controller.ts](../../server/src/execution/servers.controller.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [servers.ts](../../server/src/onboarding/servers.ts) · **read by:** [inventory.ts](../../server/src/execution/inventory.ts), [status.ts](../../server/src/execution/status.ts), [environments.ts](../../server/src/onboarding/environments.ts)

### integration_packages

Workflow Studio U6 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.5): integration packages. A package describes an API as data; its operations become workflow nodes once a SOC lead or admin who didn't import it approves it. Only one version of a package is approved at a time; older versions stay for the record.

*table · created by [202611171000_integration_packages.sql](../../server/migrations/202611171000_integration_packages.sql) · changed by [202611181000_workflow_governance.sql](../../server/migrations/202611181000_workflow_governance.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `key` | text | no |  | unique |
| `version` | text | no |  | unique |
| `name` | text | no |  |  |
| `manifest` | jsonb | no |  |  |
| `status` | text | no | `'draft'::text` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `approved_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `approved_at` | timestamptz | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `min_role` | text | no | `'engineer'::text` |  |
| `needs_approval` | boolean | no | `false` |  |

**Rules:** `CHECK (((approved_by IS NULL) OR (created_by IS NULL) OR (approved_by &lt;> created_by)))` · `CHECK ((min_role = ANY (ARRAY['engineer'::text, 'soc_lead'::text, 'admin'::text])))` · `CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'disabled'::text])))` · `UNIQUE (key, version)`

**Indexes:** `integration_packages_one_approved` (key) WHERE (status = 'approved'::text) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [packages.controller.ts](../../server/src/execution/packages.controller.ts) · **read by:** [api.ts](../../server/src/execution/api.ts)

### server_access_checks

A server is reachable through a connection only after this check passed for that pair: sign-in (SSH host key pinned by an admin) or SSM agent online, then one fixed harmless command (uname -s).

*table · created by [202611161000_remote_commands.sql](../../server/migrations/202611161000_remote_commands.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `server_id` | uuid | no |  | PK, → [`servers`](#servers) (on delete cascade) |
| `connection_id` | uuid | no |  | PK, → [`connections`](#connections) (on delete cascade) |
| `status` | text | no |  |  |
| `detail` | text | no | `''::text` |  |
| `host_key` | text | yes |  |  |
| `offered_host_key` | text | yes |  |  |
| `trusted_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `checked_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((status = ANY (ARRAY['ok'::text, 'failed'::text, 'needs_trust'::text])))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [run.ts](../../server/src/execution/run.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [servers.ts](../../server/src/onboarding/servers.ts) · **read by:** [inventory.ts](../../server/src/execution/inventory.ts)

### server_capabilities

What each server can do for OpsX and through which connection, read from the tables that already hold it (Phase 8). A view, so there is no second copy of the truth. Rollback: DROP VIEW server_capabilities;

*view · created by [202612191000_server_capabilities.sql](../../server/migrations/202612191000_server_capabilities.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `server_id` | uuid |  |  |  |
| `capability` | text |  |  |  |
| `connection_id` | uuid |  |  |  |
| `enabled` | boolean |  |  |  |
| `splunk_connection_id` | uuid |  |  |  |
| `label` | text |  |  |  |

```sql
SELECT c.server_id,
    'splunk_control'::text AS capability,
    c.control_connection_id AS connection_id,
    c.enabled,
    c.splunk_connection_id,
    'Splunk service control'::text AS label
   FROM splunk_controls c
UNION ALL
 SELECT a.server_id,
    'splunk_config_read'::text AS capability,
    a.reader_connection_id AS connection_id,
    a.enabled,
    a.splunk_connection_id,
    'Splunk configuration reader'::text AS label
   FROM splunk_config_access a
UNION ALL
 SELECT a.server_id,
    'splunk_config_apply'::text AS capability,
    a.applier_connection_id AS connection_id,
    a.enabled,
    a.splunk_connection_id,
    'Splunk configuration apply step'::text AS label
   FROM splunk_config_access a
  WHERE (a.applier_connection_id IS NOT NULL)
UNION ALL
 SELECT f.server_id,
    'files'::text AS capability,
    f.connection_id,
    f.enabled,
    NULL::uuid AS splunk_connection_id,
    'Server file reader'::text AS label
   FROM server_file_access f
UNION ALL
 SELECT r.server_id,
    'discover'::text AS capability,
    r.connection_id,
    r.enabled,
    NULL::uuid AS splunk_connection_id,
    'Recovery agent'::text AS label
   FROM recovery_agents r
UNION ALL
 SELECT b.server_id,
    'commands'::text AS capability,
    b.connection_id,
    b.enabled,
    NULL::uuid AS splunk_connection_id,
    'Diagnostic commands'::text AS label
   FROM (execution_bindings b
     JOIN connections k ON ((k.id = b.connection_id)))
  WHERE ((b.server_id IS NOT NULL) AND ((k.username = 'opsx-diag'::text) OR ((k.settings ->> 'document'::text) = ANY (ARRAY['OpsX-Commands'::text, 'OpsX-Diagnostic'::text]))));
```

**Written by:** no module (only the migrations) · **read by:** [servers.controller.ts](../../server/src/execution/servers.controller.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [environments.ts](../../server/src/onboarding/environments.ts), [owner.ts](../../server/src/onboarding/owner.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts), [adapters.ts](../../server/src/siem/adapters.ts)

### server_file_access

Per registered server: the separate read-only file reader channel (SSM document OpsX-FileRead or SSH user opsx-fsread) and which roles may view (engineer, SOC lead, admin; never viewers). Empty by default.

*table · created by [202612131000_server_files.sql](../../server/migrations/202612131000_server_files.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `server_id` | uuid | no |  | PK, → [`servers`](#servers) (on delete cascade) |
| `connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade) |
| `view_roles` | text[] | no | `'{}'::text[]` |  |
| `enabled` | boolean | no | `true` |  |
| `last_info` | jsonb | yes |  |  |
| `last_info_at` | timestamptz | yes |  |  |
| `updated_by` | uuid | no |  | → [`users`](#users) |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((view_roles &lt;@ ARRAY['engineer'::text, 'soc_lead'::text, 'admin'::text]))`

**Indexes:** `server_file_access_connection_idx` (connection_id)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [servers.ts](../../server/src/onboarding/servers.ts), [server-files.controller.ts](../../server/src/server-files/server-files.controller.ts) · **read by:** [status.ts](../../server/src/execution/status.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.ts](../../server/src/onboarding/environments.ts), [channel.ts](../../server/src/server-files/channel.ts)

### server_status

The last reachability check of a server (execution/status.ts). Its power state comes from the AWS inventory, not from here.

*table · created by [202612311700_server_status_volume_hours.sql](../../server/migrations/202612311700_server_status_volume_hours.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `server_id` | uuid | no |  | PK, → [`servers`](#servers) (on delete cascade) |
| `reach` | text | no |  |  |
| `via` | text | no |  |  |
| `detail` | text | no | `''::text` |  |
| `checked_at` | timestamptz | no |  |  |
| `last_ok_at` | timestamptz | yes |  |  |

**Rules:** `CHECK ((reach = ANY (ARRAY['reachable'::text, 'unreachable'::text, 'unknown'::text])))`

**Written by:** [status.ts](../../server/src/execution/status.ts)

### servers

Registered servers: address or EC2 instance id, operating system, customer, environment and linked Splunk host.

*table · created by [202611151100_servers_bindings.sql](../../server/migrations/202611151100_servers_bindings.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `address` | text | yes |  |  |
| `os` | text | no | `'linux'::text` |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `environment` | text | no | `''::text` |  |
| `tags` | jsonb | no | `'{}'::jsonb` |  |
| `aws_instance_id` | text | yes |  |  |
| `splunk_host` | text | yes |  |  |
| `source` | text | no | `'manual'::text` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `deleted_at` | timestamptz | yes |  |  |

**Rules:** `CHECK (((address IS NULL) OR ((length(address) >= 1) AND (length(address) &lt;= 253))))` · `CHECK (((aws_instance_id IS NULL) OR (aws_instance_id ~ '^i-[0-9a-f]{8,17}$'::text)))` · `CHECK ((length(environment) &lt;= 60))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((os = ANY (ARRAY['linux'::text, 'windows'::text])))` · `CHECK ((source = ANY (ARRAY['manual'::text, 'aws'::text, 'splunk'::text])))`

**Indexes:** `servers_name_unique` (COALESCE(customer_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name)) WHERE (deleted_at IS NULL) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [servers.controller.ts](../../server/src/execution/servers.controller.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [owner.ts](../../server/src/onboarding/owner.ts), [servers.ts](../../server/src/onboarding/servers.ts) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [report-documents.controller.ts](../../server/src/assurance/report-documents.controller.ts), [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [aws-checks.ts](../../server/src/aws/aws-checks.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [inventory.ts](../../server/src/execution/inventory.ts), [status.ts](../../server/src/execution/status.ts), [tunnel.ts](../../server/src/execution/tunnel.ts), [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [environments.ts](../../server/src/onboarding/environments.ts), [splunk-control.controller.ts](../../server/src/operations/splunk-control.controller.ts), [splunk-control.ts](../../server/src/operations/splunk-control.ts), [store.ts](../../server/src/operations/store.ts), [backup.ts](../../server/src/recovery/backup.ts), [channel.ts](../../server/src/recovery/channel.ts), [discovery.ts](../../server/src/recovery/discovery.ts), [exports.controller.ts](../../server/src/recovery/exports.controller.ts), [obsolete.ts](../../server/src/recovery/obsolete.ts), [policy-run.ts](../../server/src/recovery/policy-run.ts), [recovery.controller.ts](../../server/src/recovery/recovery.controller.ts), [self.ts](../../server/src/recovery/self.ts), [storage.controller.ts](../../server/src/recovery/storage.controller.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts), [channel.ts](../../server/src/server-files/channel.ts), [server-files.controller.ts](../../server/src/server-files/server-files.controller.ts), [connections.controller.ts](../../server/src/setup/connections.controller.ts), [channel.ts](../../server/src/splunk-config/channel.ts), [config.controller.ts](../../server/src/splunk-config/config.controller.ts)

### splunk_config_access

Which server holds a Splunk instance's files, the separate read-only reader channel that reaches it (SSM document OpsX-SplunkConfig or SSH user opsx-splunkconf, never the control or diagnostic one), and which roles may view.

*table · created by [202612111000_splunk_config.sql](../../server/migrations/202612111000_splunk_config.sql) · changed by [202612121000_splunk_config_edit.sql](../../server/migrations/202612121000_splunk_config_edit.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `splunk_connection_id` | uuid | no |  | PK, → [`connections`](#connections) (on delete cascade) |
| `server_id` | uuid | no |  | → [`servers`](#servers) (on delete cascade) |
| `reader_connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade) |
| `environment` | text | no |  |  |
| `view_roles` | text[] | no | `'{}'::text[]` |  |
| `enabled` | boolean | no | `true` |  |
| `last_info` | jsonb | yes |  |  |
| `last_info_at` | timestamptz | yes |  |  |
| `updated_by` | uuid | no |  | → [`users`](#users) |
| `updated_at` | timestamptz | no | `now()` |  |
| `edit_roles` | text[] | no | `'{}'::text[]` |  |
| `applier_connection_id` | uuid | yes |  | → [`connections`](#connections) (on delete set null) |

**Rules:** `CHECK ((edit_roles &lt;@ ARRAY['engineer'::text, 'soc_lead'::text, 'admin'::text]))` · `CHECK ((environment = ANY (ARRAY['production'::text, 'staging'::text, 'test'::text, 'lab'::text])))` · `CHECK ((view_roles &lt;@ ARRAY['engineer'::text, 'soc_lead'::text, 'admin'::text]))`

**Indexes:** `splunk_config_access_server_idx` (server_id)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [servers.ts](../../server/src/onboarding/servers.ts), [config.controller.ts](../../server/src/splunk-config/config.controller.ts) · **read by:** [situations.controller.ts](../../server/src/assurance/situations.controller.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.ts](../../server/src/onboarding/environments.ts), [channel.ts](../../server/src/splunk-config/channel.ts)

### splunk_config_drafts

Drafts live only in OpsX: saving one never touches the server. base_sha/base_text are what OpsX read from the server when the draft was started (base_sha 'absent' for a new file); a request is refused if the file moved since.

*table · created by [202612121000_splunk_config_edit.sql](../../server/migrations/202612121000_splunk_config_edit.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `splunk_connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade) |
| `path` | text | no |  |  |
| `base_sha` | text | no |  |  |
| `base_text` | text | no | `''::text` |  |
| `content` | text | no | `''::text` |  |
| `note` | text | no | `''::text` |  |
| `status` | text | no | `'draft'::text` |  |
| `operation_id` | uuid | yes |  | → [`operations`](#operations) (on delete set null) |
| `created_by` | uuid | no |  | → [`users`](#users) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((length(base_text) &lt;= 524288))` · `CHECK ((length(content) &lt;= 524288))` · `CHECK ((length(note) &lt;= 1000))` · `CHECK (((length(path) >= 1) AND (length(path) &lt;= 400)))` · `CHECK ((status = ANY (ARRAY['draft'::text, 'requested'::text, 'discarded'::text])))`

**Indexes:** `splunk_config_drafts_one_open` (splunk_connection_id, path, created_by) WHERE (status = 'draft'::text) (unique) · `splunk_config_drafts_splunk_idx` (splunk_connection_id, updated_at DESC)

**Written by:** [config-change.controller.ts](../../server/src/splunk-config/config-change.controller.ts) · **read by:** [config.controller.ts](../../server/src/splunk-config/config.controller.ts)

## Search Studio

Saved searches with versions, and every run with its bounded result (kept 7 days).

Entity diagram: [search.mmd](../diagrams/database/search.mmd) · [SVG](../diagrams/database/search.svg)

### spl_runs

One row per Splunk per batch: what ran where, and what came back.

*table · created by [202612091000_search_studio.sql](../../server/migrations/202612091000_search_studio.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `batch_id` | uuid | no |  |  |
| `search_id` | uuid | yes |  | → [`spl_searches`](#spl_searches) (on delete set null) |
| `search_version` | integer | yes |  |  |
| `search_name` | text | yes |  |  |
| `connection_id` | uuid | yes |  | → [`connections`](#connections) (on delete set null) |
| `connection_name` | text | no |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `spl` | text | no |  |  |
| `params` | jsonb | no | `'{}'::jsonb` |  |
| `expanded` | text | yes |  |  |
| `macros` | jsonb | no | `'[]'::jsonb` |  |
| `warnings` | jsonb | no | `'[]'::jsonb` |  |
| `commands` | text[] | no | `'{}'::text[]` |  |
| `earliest` | text | no |  |  |
| `latest` | text | no |  |  |
| `max_rows` | integer | no |  |  |
| `state` | text | no | `'queued'::text` |  |
| `sid` | text | yes |  |  |
| `result_count` | integer | yes |  |  |
| `rows_kept` | integer | yes |  |  |
| `capped` | boolean | no | `false` |  |
| `duration_ms` | integer | yes |  |  |
| `error` | text | yes |  |  |
| `fields` | jsonb | yes |  |  |
| `results` | jsonb | yes |  |  |
| `requested_by` | uuid | no |  | → [`users`](#users) |
| `requested_at` | timestamptz | no | `now()` |  |
| `started_at` | timestamptz | yes |  |  |
| `finished_at` | timestamptz | yes |  |  |
| `heartbeat_at` | timestamptz | no | `now()` |  |
| `cancel_requested` | boolean | no | `false` |  |
| `situation_ref` | uuid | yes |  | → [`situations`](#situations) (on delete set null) |

**Rules:** `CHECK (((max_rows >= 1) AND (max_rows &lt;= 5000)))` · `CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text, 'refused'::text, 'timeout'::text, 'cancelled'::text, 'interrupted'::text])))`

**Indexes:** `spl_runs_batch` (batch_id) · `spl_runs_connection` (connection_id, requested_at DESC) · `spl_runs_open` (state) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text])) · `spl_runs_recent` (requested_at DESC) · `spl_runs_situation` (situation_ref) WHERE (situation_ref IS NOT NULL)

**Written by:** [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts) · **read by:** [situations.controller.ts](../../server/src/assurance/situations.controller.ts)

### spl_search_versions

The versions of a saved search. A version is never edited.

*table · created by [202612091000_search_studio.sql](../../server/migrations/202612091000_search_studio.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `search_id` | uuid | no |  | PK, → [`spl_searches`](#spl_searches) (on delete cascade) |
| `version` | integer | no |  | PK |
| `spl` | text | no |  |  |
| `params` | jsonb | no | `'[]'::jsonb` |  |
| `earliest` | text | no | `'-1h'::text` |  |
| `latest` | text | no | `'now'::text` |  |
| `note` | text | yes |  |  |
| `created_by` | uuid | no |  | → [`users`](#users) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((length(spl) >= 1) AND (length(spl) &lt;= 20000)))` · `CHECK ((version >= 1))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts)

### spl_searches

The library: OpsX searches and OpsX-only shortcuts. Versions are immutable; approval pins one version.

*table · created by [202612091000_search_studio.sql](../../server/migrations/202612091000_search_studio.sql) · changed by [202612101000_admin_override.sql](../../server/migrations/202612101000_admin_override.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `kind` | text | no |  |  |
| `name` | text | no |  |  |
| `description` | text | no | `''::text` |  |
| `current_version` | integer | no | `1` |  |
| `approved_version` | integer | yes |  |  |
| `approved_by` | uuid | yes |  | → [`users`](#users) |
| `approved_at` | timestamptz | yes |  |  |
| `archived` | boolean | no | `false` |  |
| `created_by` | uuid | no |  | → [`users`](#users) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `approved_override` | boolean | no | `false` |  |

**Rules:** `CHECK (((approved_version IS NULL) OR (approved_version &lt;= current_version)))` · `CHECK ((kind = ANY (ARRAY['search'::text, 'shortcut'::text])))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))`

**Indexes:** `spl_searches_name` (kind, lower(name)) WHERE (NOT archived) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts)

### splunk_search_access

Who may run searches on which Splunk (separate from seeing it), and the optional macro-change token.

*table · created by [202612091000_search_studio.sql](../../server/migrations/202612091000_search_studio.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `splunk_connection_id` | uuid | no |  | PK, → [`connections`](#connections) (on delete cascade) |
| `run_roles` | text[] | no | `'{}'::text[]` |  |
| `environment` | text | no | `'production'::text` |  |
| `macro_secret_id` | uuid | yes |  | → [`secrets`](#secrets) (on delete set null) |
| `macro_username` | text | yes |  |  |
| `updated_by` | uuid | no |  | → [`users`](#users) |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((environment = ANY (ARRAY['production'::text, 'staging'::text, 'test'::text, 'lab'::text])))` · `CHECK ((run_roles &lt;@ ARRAY['engineer'::text, 'soc_lead'::text, 'admin'::text]))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [search-studio.controller.ts](../../server/src/search-studio/search-studio.controller.ts) · **read by:** [disconnect.ts](../../server/src/onboarding/disconnect.ts), [splunk-macro.ts](../../server/src/search-studio/splunk-macro.ts)

## Workflow Studio

Workflow definitions, their published versions, runs, steps and approvals.

Entity diagram: [workflows.mmd](../diagrams/database/workflows.mmd) · [SVG](../diagrams/database/workflows.svg)

### workflow_approvals

One approval per step (per target and item). The run waits while it is pending and resumes from its checkpoints.

*table · created by [202611181000_workflow_governance.sql](../../server/migrations/202611181000_workflow_governance.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `run_id` | uuid | no |  | → [`workflow_runs`](#workflow_runs) (on delete cascade), unique |
| `node_id` | text | no |  | unique |
| `target_key` | text | no | `''::text` | unique |
| `item_key` | text | no | `''::text` | unique |
| `reason` | text | no |  |  |
| `request` | jsonb | no | `'{}'::jsonb` |  |
| `requested_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `status` | text | no | `'pending'::text` |  |
| `decided_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `decided_at` | timestamptz | yes |  |  |
| `note` | text | no | `''::text` |  |
| `created_at` | timestamptz | no | `now()` |  |
| `expires_at` | timestamptz | no |  |  |

**Rules:** `CHECK (((decided_by IS NULL) OR (requested_by IS NULL) OR (decided_by &lt;> requested_by)))` · `CHECK ((length(note) &lt;= 1000))` · `CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'expired'::text])))` · `UNIQUE (run_id, node_id, target_key, item_key)`

**Indexes:** `workflow_approvals_pending_idx` (status, expires_at)

**Written by:** [approvals.controller.ts](../../server/src/workflows/approvals.controller.ts), [approvals.ts](../../server/src/workflows/approvals.ts), [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts)

### workflow_findings

Findings a workflow records (class 2, internal). Kept when old runs are removed.

*table · created by [202611131000_workflow_studio.sql](../../server/migrations/202611131000_workflow_studio.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `run_id` | uuid | yes |  | → [`workflow_runs`](#workflow_runs) (on delete set null) |
| `workflow_id` | uuid | yes |  | → [`workflows`](#workflows) (on delete set null) |
| `target_key` | text | yes |  |  |
| `target_name` | text | yes |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `title` | text | no |  |  |
| `severity` | text | no |  |  |
| `detail` | text | no | `''::text` |  |
| `status` | text | no | `'open'::text` |  |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text])))` · `CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))`

**Written by:** [opsx.ts](../../server/src/workflows/nodes/opsx.ts) · **read by:** [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts)

### workflow_runs

One execution of a workflow version: trigger, targets, limits, state and heartbeat of the runner that holds it.

*table · created by [202611131000_workflow_studio.sql](../../server/migrations/202611131000_workflow_studio.sql) · changed by [202611181000_workflow_governance.sql](../../server/migrations/202611181000_workflow_governance.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `number` | integer | no |  |  |
| `workflow_id` | uuid | no |  | → [`workflows`](#workflows) (on delete cascade) |
| `version` | integer | yes |  |  |
| `definition` | jsonb | no |  |  |
| `mode` | text | no |  |  |
| `trigger` | text | no | `'manual'::text` |  |
| `started_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `status` | text | no | `'queued'::text` |  |
| `params` | jsonb | no | `'{}'::jsonb` |  |
| `target_spec` | jsonb | no |  |  |
| `targets` | jsonb | no | `'[]'::jsonb` |  |
| `target_note` | text | yes |  |  |
| `summary` | jsonb | yes |  |  |
| `error` | text | yes |  |  |
| `cancel_requested` | boolean | no | `false` |  |
| `runner_id` | text | yes |  |  |
| `heartbeat_at` | timestamptz | yes |  |  |
| `queued_at` | timestamptz | no | `now()` |  |
| `started_at` | timestamptz | yes |  |  |
| `finished_at` | timestamptz | yes |  |  |

**Rules:** `CHECK ((mode = ANY (ARRAY['dry_run'::text, 'test'::text, 'run'::text])))` · `CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'waiting'::text, 'completed'::text, 'partial'::text, 'failed'::text, 'cancelled'::text, 'timed_out'::text])))`

**Indexes:** `workflow_runs_queue_idx` (status, queued_at) · `workflow_runs_workflow_idx` (workflow_id, queued_at DESC)

**Written by:** [workflow-runner.ts](../../server/src/workflow-runner.ts), [approvals.ts](../../server/src/workflows/approvals.ts), [engine.ts](../../server/src/workflows/engine.ts), [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts), [approvals.controller.ts](../../server/src/workflows/approvals.controller.ts)

### workflow_settings

Kill switch and limits (one row). Configurable by admins.

*table · created by [202611131000_workflow_studio.sql](../../server/migrations/202611131000_workflow_studio.sql) · changed by [202611161000_remote_commands.sql](../../server/migrations/202611161000_remote_commands.sql), [202611191000_code_nodes.sql](../../server/migrations/202611191000_code_nodes.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | integer | no | `1` | PK |
| `enabled` | boolean | no | `true` |  |
| `limits` | jsonb | no | `'{}'::jsonb` |  |
| `updated_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `updated_at` | timestamptz | no | `now()` |  |
| `remote_commands` | boolean | no | `true` |  |
| `code_nodes` | boolean | no | `true` |  |

**Rules:** `CHECK ((id = 1))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts) · **read by:** [engine.ts](../../server/src/workflows/engine.ts)

### workflow_steps

One row per node per target: the checkpoint the runner resumes from, and the history the screens show.

*table · created by [202611131000_workflow_studio.sql](../../server/migrations/202611131000_workflow_studio.sql) · changed by [202611141000_workflow_loops.sql](../../server/migrations/202611141000_workflow_loops.sql), [202611181000_workflow_governance.sql](../../server/migrations/202611181000_workflow_governance.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `run_id` | uuid | no |  | PK, → [`workflow_runs`](#workflow_runs) (on delete cascade) |
| `node_id` | text | no |  | PK |
| `target_key` | text | no | `''::text` | PK |
| `node_type` | text | no |  |  |
| `class` | text | no |  |  |
| `status` | text | no |  |  |
| `port` | text | yes |  |  |
| `attempt` | integer | no | `1` |  |
| `output` | jsonb | yes |  |  |
| `evidence` | jsonb | yes |  |  |
| `error` | text | yes |  |  |
| `started_at` | timestamptz | no | `now()` |  |
| `finished_at` | timestamptz | yes |  |  |
| `item_key` | text | no | `''::text` | PK |
| `item_label` | text | yes |  |  |

**Rules:** `CHECK ((status = ANY (ARRAY['running'::text, 'ok'::text, 'failed'::text, 'skipped'::text, 'waiting'::text])))`

**Written by:** [engine.ts](../../server/src/workflows/engine.ts), [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts) · **read by:** [approvals.controller.ts](../../server/src/workflows/approvals.controller.ts)

### workflow_versions

Immutable published versions. Runs keep their own copy of the definition as well.

*table · created by [202611131000_workflow_studio.sql](../../server/migrations/202611131000_workflow_studio.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `workflow_id` | uuid | no |  | PK, → [`workflows`](#workflows) (on delete cascade) |
| `version` | integer | no |  | PK |
| `definition` | jsonb | no |  |  |
| `note` | text | no | `''::text` |  |
| `published_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `published_at` | timestamptz | no | `now()` |  |

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts)

### workflows

Workflow drafts and which version is published.

*table · created by [202611131000_workflow_studio.sql](../../server/migrations/202611131000_workflow_studio.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `description` | text | no | `''::text` |  |
| `folder` | text | no | `''::text` |  |
| `status` | text | no | `'draft'::text` |  |
| `draft` | jsonb | no |  |  |
| `published_version` | integer | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `updated_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `deleted_at` | timestamptz | yes |  |  |

**Rules:** `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'disabled'::text])))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [workflows.controller.ts](../../server/src/workflows/workflows.controller.ts) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts), [approvals.controller.ts](../../server/src/workflows/approvals.controller.ts)

## AWS

What the collector read from AWS: resources, links, changes, coverage, cost. Deleting the account's connection deletes all of it.

Entity diagram: [aws.mmd](../diagrams/database/aws.mmd) · [SVG](../diagrams/database/aws.svg)

### aws_account_customers

Many-to-many: one account is not one customer.

*table · created by [202611121000_aws_inventory.sql](../../server/migrations/202611121000_aws_inventory.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `account_id` | uuid | no |  | PK, → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `customer_id` | uuid | no |  | PK, → [`customers`](#customers) (on delete cascade) |

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [aws.controller.ts](../../server/src/aws/aws.controller.ts), [aws-account.ts](../../server/src/onboarding/aws-account.ts) · **read by:** [billing.controller.ts](../../server/src/aws/billing.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [tag-rules.controller.ts](../../server/src/aws/tag-rules.controller.ts), [cloud.controller.ts](../../server/src/cloud/cloud.controller.ts), [targets.ts](../../server/src/workflows/targets.ts)

### aws_account_owners

The one customer that owns an account outright: only for a dedicated account with exactly one linked customer. Everything that attributes a resource by its account reads this view, never aws_account_customers directly.

*view · created by [202612311400_aws_account_ownership.sql](../../server/migrations/202612311400_aws_account_ownership.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `account_id` | uuid |  |  |  |
| `customer_id` | uuid |  |  |  |

```sql
SELECT ac.account_id,
    ac.customer_id
   FROM (aws_account_customers ac
     JOIN aws_accounts a ON ((a.id = ac.account_id)))
  WHERE ((a.ownership = 'dedicated'::text) AND (( SELECT count(*) AS count
           FROM aws_account_customers x
          WHERE (x.account_id = ac.account_id)) = 1));
```

**Written by:** no module (only the migrations) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [aws-checks.ts](../../server/src/aws/aws-checks.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [servers.controller.ts](../../server/src/execution/servers.controller.ts), [store.ts](../../server/src/operations/store.ts)

### aws_accounts

Registered AWS accounts: identity, Regions, collectors switched off, doctor result and ownership.

*table · created by [202611121000_aws_inventory.sql](../../server/migrations/202611121000_aws_inventory.sql) · changed by [202611281000_aws_discovery.sql](../../server/migrations/202611281000_aws_discovery.sql), [202612311400_aws_account_ownership.sql](../../server/migrations/202612311400_aws_account_ownership.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade), unique |
| `expected_account_id` | text | yes |  |  |
| `account_id` | text | yes |  |  |
| `identity` | text | yes |  |  |
| `auth_mode` | text | no |  |  |
| `regions` | text[] | no |  |  |
| `doctor` | jsonb | yes |  |  |
| `doctor_at` | timestamptz | yes |  |  |
| `last_read` | jsonb | no | `'{}'::jsonb` |  |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `region_mode` | text | no | `'list'::text` |  |
| `excluded_regions` | text[] | no | `'{}'::text[]` |  |
| `enabled_regions` | text[] | yes |  |  |
| `enabled_regions_at` | timestamptz | yes |  |  |
| `collectors_off` | text[] | no | `'{}'::text[]` |  |
| `ownership` | text | no | `'shared'::text` |  |

**Rules:** `CHECK ((auth_mode = ANY (ARRAY['default_chain'::text, 'assume_role'::text])))` · `CHECK ((expected_account_id ~ '^[0-9]{12}$'::text))` · `CHECK ((ownership = ANY (ARRAY['dedicated'::text, 'shared'::text, 'internal'::text])))` · `CHECK ((region_mode = ANY (ARRAY['all'::text, 'list'::text])))` · `CHECK (((cardinality(regions) >= 1) AND (cardinality(regions) &lt;= 40)))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [aws.controller.ts](../../server/src/aws/aws.controller.ts), [inventory.ts](../../server/src/aws/inventory.ts), [scheduler.ts](../../server/src/aws/scheduler.ts), [aws-account.ts](../../server/src/onboarding/aws-account.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts), [ingest.ts](../../server/src/activity/ingest.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [aws-checks.ts](../../server/src/aws/aws-checks.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [tag-rules.controller.ts](../../server/src/aws/tag-rules.controller.ts), [cloud.controller.ts](../../server/src/cloud/cloud.controller.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.ts](../../server/src/onboarding/environments.ts), [onboarding.controller.ts](../../server/src/onboarding/onboarding.controller.ts), [cloud.controller.ts](../../server/src/operations/cloud.controller.ts), [manage.ts](../../server/src/operations/manage.ts), [operations.controller.ts](../../server/src/operations/operations.controller.ts), [splunk-control.ts](../../server/src/operations/splunk-control.ts), [store.ts](../../server/src/operations/store.ts), [aws.ts](../../server/src/workflows/nodes/aws.ts), [targets.ts](../../server/src/workflows/targets.ts)

### aws_billing

Billing connections with their daily Cost Explorer request limit and the state of each part they read.

*table · created by [202612011000_aws_billing.sql](../../server/migrations/202612011000_aws_billing.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade), unique |
| `auth_mode` | text | no |  |  |
| `expected_account_id` | text | yes |  |  |
| `account_id` | text | yes |  |  |
| `identity` | text | yes |  |  |
| `daily_request_cap` | integer | no | `20` |  |
| `refresh_hours` | integer | no | `12` |  |
| `doctor` | jsonb | yes |  |  |
| `doctor_at` | timestamptz | yes |  |  |
| `last_refresh` | timestamptz | yes |  |  |
| `refresh_requested_at` | timestamptz | yes |  |  |
| `parts` | jsonb | no | `'{}'::jsonb` |  |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((auth_mode = ANY (ARRAY['default_chain'::text, 'assume_role'::text])))` · `CHECK (((daily_request_cap >= 0) AND (daily_request_cap &lt;= 500)))` · `CHECK ((expected_account_id ~ '^[0-9]{12}$'::text))` · `CHECK (((refresh_hours >= 6) AND (refresh_hours &lt;= 168)))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [billing.controller.ts](../../server/src/aws/billing.controller.ts), [billing.ts](../../server/src/aws/billing.ts), [aws-account.ts](../../server/src/onboarding/aws-account.ts) · **read by:** [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [environments.ts](../../server/src/onboarding/environments.ts)

### aws_billing_data

Forecast, budgets, anomalies, Free Tier usage and optimization recommendations, as last read.

*table · created by [202612011000_aws_billing.sql](../../server/migrations/202612011000_aws_billing.sql) · changed by [202612151000_aws_cost_finance.sql](../../server/migrations/202612151000_aws_cost_finance.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `billing_id` | uuid | no |  | PK, → [`aws_billing`](#aws_billing) (on delete cascade) |
| `part` | text | no |  | PK |
| `data` | jsonb | no |  |  |
| `read_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((part = ANY (ARRAY['forecast'::text, 'budgets'::text, 'anomalies'::text, 'freetier'::text, 'recommendations'::text, 'credits'::text])))`

**Written by:** [billing.ts](../../server/src/aws/billing.ts) · **read by:** [aws-checks.ts](../../server/src/aws/aws-checks.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts)

### aws_billing_usage

Cost Explorer requests made per UTC day (pages counted), checked before every request.

*table · created by [202612011000_aws_billing.sql](../../server/migrations/202612011000_aws_billing.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `billing_id` | uuid | no |  | PK, → [`aws_billing`](#aws_billing) (on delete cascade) |
| `day` | date | no |  | PK |
| `ce_requests` | integer | no | `0` |  |

**Written by:** [billing.ts](../../server/src/aws/billing.ts)

### aws_cloudtrail_events

AWS Account Intelligence A3: CloudTrail write events (management events, read with cloudtrail:LookupEvents), kept 90 days. Only what an investigation needs: actor, action, resource, time, outcome and source IP (shown to admins and SOC leads only). No user agent, request parameters or response elements are stored.

*table · created by [202611301000_aws_cloudtrail.sql](../../server/migrations/202611301000_aws_cloudtrail.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `account_id` | uuid | no |  | PK, → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `event_id` | text | no |  | PK |
| `region` | text | no |  |  |
| `event_time` | timestamptz | no |  |  |
| `event_name` | text | no |  |  |
| `event_source` | text | no |  |  |
| `actor` | text | yes |  |  |
| `actor_type` | text | yes |  |  |
| `source_ip` | text | yes |  |  |
| `outcome` | text | no |  |  |
| `error_code` | text | yes |  |  |
| `resources` | jsonb | no | `'[]'::jsonb` |  |
| `refreshed` | text[] | no | `'{}'::text[]` |  |
| `read_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((outcome = ANY (ARRAY['success'::text, 'failed'::text])))`

**Indexes:** `aws_cloudtrail_events_res_idx` (resources jsonb_path_ops) · `aws_cloudtrail_events_time_idx` (account_id, event_time DESC)

**Written by:** [cloudtrail.ts](../../server/src/aws/cloudtrail.ts), [scheduler.ts](../../server/src/aws/scheduler.ts) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts), [aws.controller.ts](../../server/src/aws/aws.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [aws.ts](../../server/src/workflows/nodes/aws.ts)

### aws_collector_state

The aws-collector process reports here, so pages can say "collector not running" instead of showing old data.

*table · created by [202611281000_aws_discovery.sql](../../server/migrations/202611281000_aws_discovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | text | no |  | PK |
| `heartbeat_at` | timestamptz | no |  |  |
| `last_cycle` | jsonb | yes |  |  |

**Written by:** [aws-collector.ts](../../server/src/aws-collector.ts) · **read by:** [aws.controller.ts](../../server/src/aws/aws.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts)

### aws_cost_points

Cost by day (per service) and by month (per Region, linked account, record type), as AWS reported it.

*table · created by [202612011000_aws_billing.sql](../../server/migrations/202612011000_aws_billing.sql) · changed by [202612021000_aws_cost_detail.sql](../../server/migrations/202612021000_aws_cost_detail.sql), [202612151000_aws_cost_finance.sql](../../server/migrations/202612151000_aws_cost_finance.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `billing_id` | uuid | no |  | PK, → [`aws_billing`](#aws_billing) (on delete cascade) |
| `granularity` | text | no |  | PK |
| `period` | date | no |  | PK |
| `dimension` | text | no |  | PK |
| `key` | text | no |  | PK |
| `amount` | numeric(18,6) | no |  |  |
| `unit` | text | no |  |  |
| `estimated` | boolean | no | `false` |  |
| `read_at` | timestamptz | no | `now()` |  |
| `costs` | jsonb | yes |  |  |
| `quantity` | numeric(20,6) | yes |  |  |
| `quantity_unit` | text | yes |  |  |

**Rules:** `CHECK ((dimension = ANY (ARRAY['service'::text, 'region'::text, 'account'::text, 'record_type'::text, 'usage_type'::text, 'tag'::text])))` · `CHECK ((granularity = ANY (ARRAY['day'::text, 'month'::text])))`

**Written by:** [billing.ts](../../server/src/aws/billing.ts) · **read by:** [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts)

### aws_coverage

What OpsX can see: one row per account × Region × collector. A permission error is 'denied', never "0 resources".

*table · created by [202611281000_aws_discovery.sql](../../server/migrations/202611281000_aws_discovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `account_id` | uuid | no |  | PK, → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `region` | text | no |  | PK |
| `collector` | text | no |  | PK |
| `state` | text | no |  |  |
| `count` | integer | yes |  |  |
| `last_attempt` | timestamptz | yes |  |  |
| `last_success` | timestamptz | yes |  |  |
| `duration_ms` | integer | yes |  |  |
| `error` | text | yes |  |  |
| `missing_action` | text | yes |  |  |
| `note` | text | yes |  |  |

**Rules:** `CHECK ((state = ANY (ARRAY['complete'::text, 'partial'::text, 'denied'::text, 'not_enabled'::text, 'not_supported'::text, 'failed'::text, 'never'::text])))`

**Written by:** [cloudtrail.ts](../../server/src/aws/cloudtrail.ts), [discovery.ts](../../server/src/aws/discovery.ts), [scheduler.ts](../../server/src/aws/scheduler.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [aws-checks.ts](../../server/src/aws/aws-checks.ts), [aws.controller.ts](../../server/src/aws/aws.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [aws-account.ts](../../server/src/onboarding/aws-account.ts)

### aws_customer_tag_rules

Resource ↔ customer by AWS tag (plan §10): an admin approves each rule; a resource whose tag key has that value belongs to the customer. An account-wide customer assignment still applies when no rule matches. Rules never write anything to AWS; they only decide which OpsX customer a discovered resource is shown and reported under.

*table · created by [202612041000_aws_customer_tag_rules.sql](../../server/migrations/202612041000_aws_customer_tag_rules.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `account_id` | uuid | yes |  | → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `tag_key` | text | no |  |  |
| `tag_value` | text | no |  |  |
| `customer_id` | uuid | no |  | → [`customers`](#customers) (on delete cascade) |
| `approved_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `approved_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((length(tag_key) >= 1) AND (length(tag_key) &lt;= 128)))` · `CHECK (((length(tag_value) >= 0) AND (length(tag_value) &lt;= 256)))`

**Indexes:** `aws_customer_tag_rules_unique` (COALESCE(account_id, '00000000-0000-0000-0000-000000000000'::uuid), tag_key, tag_value) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [tag-rules.controller.ts](../../server/src/aws/tag-rules.controller.ts) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts), [aws-checks.ts](../../server/src/aws/aws-checks.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [billing.ts](../../server/src/aws/billing.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [store.ts](../../server/src/operations/store.ts)

### aws_metrics

CloudWatch samples, 5-minute period, kept 14 days (charts only; checks come later in Stage 5).

*table · created by [202611121000_aws_inventory.sql](../../server/migrations/202611121000_aws_inventory.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `account_id` | uuid | no |  | PK, → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `region` | text | no |  | PK |
| `resource_id` | text | no |  | PK |
| `metric` | text | no |  | PK |
| `at` | timestamptz | no |  | PK |
| `value` | double precision | no |  |  |

**Indexes:** `aws_metrics_at_idx` (at)

**Written by:** [inventory.ts](../../server/src/aws/inventory.ts), [scheduler.ts](../../server/src/aws/scheduler.ts) · **read by:** [aws.controller.ts](../../server/src/aws/aws.controller.ts)

### aws_refresh_requests

"Read now" from a person, and (A3) targeted re-reads after a CloudTrail write event.

*table · created by [202611281000_aws_discovery.sql](../../server/migrations/202611281000_aws_discovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('aws_refresh_requests_id_seq'::regclass)` | PK |
| `account_id` | uuid | no |  | → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `region` | text | yes |  |  |
| `collector` | text | yes |  |  |
| `reason` | text | no |  |  |
| `requested_at` | timestamptz | no | `now()` |  |
| `done_at` | timestamptz | yes |  |  |

**Indexes:** `aws_refresh_requests_open_idx` (requested_at) WHERE (done_at IS NULL)

**Written by:** [aws.controller.ts](../../server/src/aws/aws.controller.ts), [cloudtrail.ts](../../server/src/aws/cloudtrail.ts), [scheduler.ts](../../server/src/aws/scheduler.ts), [aws-account.ts](../../server/src/onboarding/aws-account.ts), [operator.ts](../../server/src/operator.ts)

### aws_resource_changes

Changes OpsX observed between two reads (and, from A3, CloudTrail and Config). The first read of a collector is the baseline and records no changes.

*table · created by [202611281000_aws_discovery.sql](../../server/migrations/202611281000_aws_discovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('aws_resource_changes_id_seq'::regclass)` | PK |
| `account_id` | uuid | no |  | → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `region` | text | no |  |  |
| `type` | text | no |  |  |
| `resource_id` | text | no |  |  |
| `name` | text | yes |  |  |
| `kind` | text | no |  |  |
| `at` | timestamptz | no | `now()` |  |
| `source` | text | no |  |  |
| `fields` | text[] | no | `'{}'::text[]` |  |
| `before` | jsonb | yes |  |  |
| `after` | jsonb | yes |  |  |

**Rules:** `CHECK ((kind = ANY (ARRAY['created'::text, 'changed'::text, 'deleted'::text])))` · `CHECK ((source = ANY (ARRAY['opsx_diff'::text, 'cloudtrail'::text, 'config'::text])))`

**Indexes:** `aws_resource_changes_at_idx` (account_id, at DESC) · `aws_resource_changes_res_idx` (account_id, type, resource_id, at DESC)

**Written by:** [discovery.ts](../../server/src/aws/discovery.ts), [scheduler.ts](../../server/src/aws/scheduler.ts) · **read by:** [ingest.ts](../../server/src/activity/ingest.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [aws.controller.ts](../../server/src/aws/aws.controller.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [aws.ts](../../server/src/workflows/nodes/aws.ts)

### aws_resource_links

Typed relationships between resources, each with the evidence it was read from. Replaced on every successful read of the collector that produced it. Layer: configured (read from AWS), measured (traffic evidence, e.g. VPC Flow Logs, not collected without approval), inferred (a suggestion, never a working connection).

*table · created by [202611281000_aws_discovery.sql](../../server/migrations/202611281000_aws_discovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `account_id` | uuid | no |  | PK, → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `region` | text | no |  | PK |
| `collector` | text | no |  | PK |
| `from_type` | text | no |  | PK |
| `from_id` | text | no |  | PK |
| `relation` | text | no |  | PK |
| `to_type` | text | no |  | PK |
| `to_id` | text | no |  | PK |
| `layer` | text | no | `'configured'::text` |  |
| `evidence` | jsonb | no | `'{}'::jsonb` |  |
| `observed_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((layer = ANY (ARRAY['configured'::text, 'measured'::text, 'inferred'::text])))`

**Indexes:** `aws_resource_links_from_idx` (account_id, from_type, from_id) · `aws_resource_links_to_idx` (account_id, to_type, to_id)

**Written by:** [discovery.ts](../../server/src/aws/discovery.ts) · **read by:** [aws.controller.ts](../../server/src/aws/aws.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [store.ts](../../server/src/operations/store.ts)

### aws_resources

Every AWS resource OpsX read: its configuration, state, tags, when it was first and last seen, and when a complete listing no longer contained it.

*table · created by [202611121000_aws_inventory.sql](../../server/migrations/202611121000_aws_inventory.sql) · changed by [202611281000_aws_discovery.sql](../../server/migrations/202611281000_aws_discovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `account_id` | uuid | no |  | → [`aws_accounts`](#aws_accounts) (on delete cascade), unique |
| `region` | text | no |  | unique |
| `type` | text | no |  | unique |
| `resource_id` | text | no |  | unique |
| `name` | text | yes |  |  |
| `state` | text | yes |  |  |
| `tags` | jsonb | no | `'{}'::jsonb` |  |
| `config` | jsonb | no | `'{}'::jsonb` |  |
| `status` | jsonb | yes |  |  |
| `status_at` | timestamptz | yes |  |  |
| `first_seen` | timestamptz | no | `now()` |  |
| `observed_at` | timestamptz | no | `now()` |  |
| `gone_at` | timestamptz | yes |  |  |
| `collector` | text | no |  |  |
| `arn` | text | yes |  |  |
| `service` | text | yes |  |  |
| `category` | text | yes |  |  |
| `source` | text | no | `'api'::text` |  |
| `source_time` | timestamptz | yes |  |  |
| `config_hash` | text | yes |  |  |

**Rules:** `CHECK ((source = ANY (ARRAY['api'::text, 'config'::text, 'resource_explorer'::text])))` · `CHECK ((type ~ '^[a-z][a-z0-9_]{1,63}$'::text))` · `UNIQUE (account_id, region, type, resource_id)`

**Indexes:** `aws_resources_category_idx` (account_id, category) WHERE (gone_at IS NULL) · `aws_resources_collector_idx` (account_id, collector, region) · `aws_resources_type_idx` (type, account_id)

**Written by:** [discovery.ts](../../server/src/aws/discovery.ts), [inventory.ts](../../server/src/aws/inventory.ts), [scheduler.ts](../../server/src/aws/scheduler.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts), [ingest.ts](../../server/src/activity/ingest.ts), [changes.controller.ts](../../server/src/assurance/changes.controller.ts), [reports.controller.ts](../../server/src/assurance/reports.controller.ts), [aws-checks.ts](../../server/src/aws/aws-checks.ts), [aws.controller.ts](../../server/src/aws/aws.controller.ts), [billing.controller.ts](../../server/src/aws/billing.controller.ts), [intel.controller.ts](../../server/src/aws/intel.controller.ts), [tag-rules.controller.ts](../../server/src/aws/tag-rules.controller.ts), [servers.controller.ts](../../server/src/execution/servers.controller.ts), [status.ts](../../server/src/execution/status.ts), [servers.ts](../../server/src/onboarding/servers.ts), [cloud.controller.ts](../../server/src/operations/cloud.controller.ts), [manage.ts](../../server/src/operations/manage.ts), [store.ts](../../server/src/operations/store.ts), [operator.ts](../../server/src/operator.ts), [self.ts](../../server/src/recovery/self.ts), [aws.ts](../../server/src/workflows/nodes/aws.ts), [targets.ts](../../server/src/workflows/targets.ts)

### aws_topology_layouts

AWS architecture diagram (A2): a person's saved positions per account and view. Only how things are drawn: what is drawn always comes from discovery.

*table · created by [202611291000_aws_topology_layouts.sql](../../server/migrations/202611291000_aws_topology_layouts.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `account_id` | uuid | no |  | PK, → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `view` | text | no |  | PK |
| `positions` | jsonb | no | `'{}'::jsonb` |  |
| `updated_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((view ~ '^[a-z0-9:_.-]{1,120}$'::text))`

**Written by:** [aws.controller.ts](../../server/src/aws/aws.controller.ts)

### aws_trail_cursor

How far each Region's event history has been read.

*table · created by [202611301000_aws_cloudtrail.sql](../../server/migrations/202611301000_aws_cloudtrail.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `account_id` | uuid | no |  | PK, → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `region` | text | no |  | PK |
| `checked_to` | timestamptz | no |  |  |

**Written by:** [cloudtrail.ts](../../server/src/aws/cloudtrail.ts) · **read by:** [activity.controller.ts](../../server/src/activity/activity.controller.ts)

## Add connection

One connection being made: its session, its steps and what each step answered.

Entity diagram: [onboarding.mmd](../diagrams/database/onboarding.mmd) · [SVG](../diagrams/database/onboarding.svg)

### enrollment_steps

The steps of one connection being made, each with its state, attempts, evidence and what a person must do.

*table · created by [202612201000_enrollments.sql](../../server/migrations/202612201000_enrollments.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('enrollment_steps_id_seq'::regclass)` | PK |
| `enrollment_id` | uuid | no |  | → [`enrollments`](#enrollments) (on delete cascade), unique |
| `key` | text | no |  | unique |
| `stage` | text | no |  |  |
| `title` | text | no |  |  |
| `position` | integer | no |  |  |
| `state` | text | no | `'pending'::text` |  |
| `attempts` | integer | no | `0` |  |
| `detail` | text | yes |  |  |
| `evidence` | jsonb | yes |  |  |
| `help` | jsonb | yes |  |  |
| `started_at` | timestamptz | yes |  |  |
| `finished_at` | timestamptz | yes |  |  |

**Rules:** `CHECK ((stage = ANY (ARRAY['discover'::text, 'identify'::text, 'plan'::text, 'authorize'::text, 'install'::text, 'configure'::text, 'connect'::text, 'verify'::text, 'monitor'::text])))` · `CHECK ((state = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'unavailable'::text, 'needs_you'::text, 'failed'::text])))` · `UNIQUE (enrollment_id, key)`

**Written by:** [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [onboarding.controller.ts](../../server/src/onboarding/onboarding.controller.ts), [runner.ts](../../server/src/onboarding/runner.ts), [session.ts](../../server/src/onboarding/session.ts), [steps.ts](../../server/src/onboarding/steps.ts)

### enrollments

Universal onboarding (Phase 8, ADR-0018). Additive only. Rollback: ALTER TABLE connections DROP COLUMN enrollment_id; DROP TABLE enrollment_steps; DROP TABLE enrollments;

*table · created by [202612201000_enrollments.sql](../../server/migrations/202612201000_enrollments.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `provider` | text | no |  |  |
| `name` | text | no |  |  |
| `customer_id` | uuid | yes |  | → [`customers`](#customers) (on delete set null) |
| `environment` | text | no |  |  |
| `parent_id` | uuid | yes |  | → [`enrollments`](#enrollments) (on delete set null) |
| `server_id` | uuid | yes |  | → [`servers`](#servers) (on delete set null) |
| `target` | text | no |  |  |
| `capabilities` | text[] | no |  |  |
| `input` | jsonb | no | `'{}'::jsonb` |  |
| `facts` | jsonb | no | `'{}'::jsonb` |  |
| `state` | text | no |  |  |
| `key_secret_id` | uuid | yes |  | → [`secrets`](#secrets) (on delete set null) |
| `approved_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `approved_at` | timestamptz | yes |  |  |
| `lease_until` | timestamptz | yes |  |  |
| `next_run_at` | timestamptz | no | `now()` |  |
| `created_by` | uuid | no |  | → [`users`](#users) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `finished_at` | timestamptz | yes |  |  |

**Rules:** `CHECK ((cardinality(capabilities) > 0))` · `CHECK ((environment = ANY (ARRAY['production'::text, 'staging'::text, 'test'::text, 'lab'::text])))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((state = ANY (ARRAY['awaiting_approval'::text, 'running'::text, 'needs_you'::text, 'active'::text, 'failed'::text, 'cancelled'::text])))`

**Indexes:** `enrollments_due_idx` (next_run_at) WHERE (state = ANY (ARRAY['running'::text, 'needs_you'::text])) · `enrollments_target_unique` (provider, target) WHERE (state &lt;> 'cancelled'::text) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [onboarding.controller.ts](../../server/src/onboarding/onboarding.controller.ts), [owner.ts](../../server/src/onboarding/owner.ts), [runner.ts](../../server/src/onboarding/runner.ts), [servers.ts](../../server/src/onboarding/servers.ts), [session.ts](../../server/src/onboarding/session.ts) · **read by:** [servers.controller.ts](../../server/src/execution/servers.controller.ts), [environments.ts](../../server/src/onboarding/environments.ts)

## Recovery & Portability

The backup bucket, Restic repositories, schedules, jobs, backups and the recovery public keys. No backup content and no private key is ever in the database.

Entity diagram: [recovery.mmd](../diagrams/database/recovery.mmd) · [SVG](../diagrams/database/recovery.svg)

### backup_policies

Backup policies with a scope (ADR-0026 §4): one target, a server, servers, a customer, unassigned servers or everything.

*table · created by [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql) · changed by [202612281000_recovery_selection.sql](../../server/migrations/202612281000_recovery_selection.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `scope` | jsonb | no |  |  |
| `backup_type` | text | no | `'complete'::text` |  |
| `schedule` | jsonb | no |  |  |
| `keep_last` | integer | no |  |  |
| `retries` | integer | no | `2` |  |
| `rate_mib` | integer | yes |  |  |
| `state` | text | no | `'active'::text` |  |
| `approved_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `approved_at` | timestamptz | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `next_run_at` | timestamptz | yes |  |  |
| `last_run_at` | timestamptz | yes |  |  |
| `legacy_schedule_id` | uuid | yes |  | unique |
| `include_secrets` | boolean | no | `false` |  |
| `secrets_authorized_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |

**Rules:** `CHECK ((backup_type = ANY (ARRAY['config'::text, 'data'::text, 'complete'::text])))` · `CHECK (((keep_last >= 1) AND (keep_last &lt;= 365)))` · `CHECK (((length(name) >= 2) AND (length(name) &lt;= 120)))` · `CHECK (((rate_mib IS NULL) OR ((rate_mib >= 1) AND (rate_mib &lt;= 10000))))` · `CHECK (((retries >= 0) AND (retries &lt;= 5)))` · `CHECK ((state = ANY (ARRAY['active'::text, 'paused'::text])))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [policy-run.ts](../../server/src/recovery/policy-run.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts) · **read by:** [exports.controller.ts](../../server/src/recovery/exports.controller.ts), [jobs.ts](../../server/src/recovery/jobs.ts), [self.ts](../../server/src/recovery/self.ts), [storage.controller.ts](../../server/src/recovery/storage.controller.ts)

### backup_repos

One Restic repository per server and application: its place in the bucket, its sealed password, the recovery keys it is escrowed to, and its last check.

*table · created by [202612261000_s3_backups.sql](../../server/migrations/202612261000_s3_backups.sql) · changed by [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql), [202612311000_recovery_phase6_close.sql](../../server/migrations/202612311000_recovery_phase6_close.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `server_id` | uuid | yes |  | → [`servers`](#servers) (on delete cascade), unique |
| `app_key` | text | no |  | unique |
| `customer_id` | uuid | no |  | unique |
| `app_slug` | text | no |  | unique |
| `bucket` | text | no |  | unique |
| `region` | text | no |  |  |
| `password_sealed` | text | no |  |  |
| `escrow_keys` | text[] | no | `'{}'::text[]` |  |
| `escrowed_at` | timestamptz | yes |  |  |
| `initialized_at` | timestamptz | yes |  |  |
| `stored_bytes` | bigint | yes |  |  |
| `stats_at` | timestamptz | yes |  |  |
| `checked_at` | timestamptz | yes |  |  |
| `check_ok` | boolean | yes |  |  |
| `check_detail` | text | yes |  |  |
| `forgotten_at` | timestamptz | yes |  |  |
| `pruned_at` | timestamptz | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `scope_server` | uuid | yes |  |  |
| `s3_bytes` | bigint | yes |  |  |
| `s3_objects` | bigint | yes |  |  |
| `measured_at` | timestamptz | yes |  |  |
| `measure_error` | text | yes |  |  |
| `retired_at` | timestamptz | yes |  |  |
| `retired_by` | uuid | yes |  | → [`users`](#users) |

**Rules:** `CHECK ((app_slug ~ '^[a-z0-9][a-z0-9._-]{0,62}$'::text))` · `CHECK (((server_id IS NOT NULL) OR (scope_server IS NOT NULL)))` · `UNIQUE (bucket, customer_id, server_id, app_slug)` · `UNIQUE (server_id, app_key)`

**Indexes:** `backup_repos_self_idx` (scope_server, app_key) WHERE (server_id IS NULL) (unique)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [backup.ts](../../server/src/recovery/backup.ts), [obsolete.ts](../../server/src/recovery/obsolete.ts) · **read by:** [self.ts](../../server/src/recovery/self.ts), [storage.controller.ts](../../server/src/recovery/storage.controller.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts)

### backup_storage

Backup storage (ADR-0016 amendment 4): the one S3 bucket OpsX's Restic repositories live in, and the result of its last real test (roles, customer isolation, deletion protection, Restic). Roles are found by name in OpsX's own account. Rollback: DROP TABLE backup_storage;

*table · created by [202612251000_backup_storage.sql](../../server/migrations/202612251000_backup_storage.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | boolean | no | `true` | PK |
| `bucket` | text | no |  |  |
| `region` | text | no |  |  |
| `account_id` | text | no |  |  |
| `test_state` | text | no | `'never'::text` |  |
| `test_result` | jsonb | yes |  |  |
| `tested_at` | timestamptz | yes |  |  |
| `test_data` | boolean | no | `false` |  |
| `updated_by` | uuid | yes |  | → [`users`](#users) |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((account_id ~ '^[0-9]{12}$'::text))` · `CHECK ((bucket ~ '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$'::text))` · `CHECK (id)` · `CHECK ((region ~ '^[a-z]{2}(-[a-z]+)+-[0-9]$'::text))` · `CHECK ((test_state = ANY (ARRAY['never'::text, 'running'::text, 'passed'::text, 'failed'::text])))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [storage.controller.ts](../../server/src/recovery/storage.controller.ts) · **read by:** [report-documents.controller.ts](../../server/src/assurance/report-documents.controller.ts), [backup.ts](../../server/src/recovery/backup.ts), [self.ts](../../server/src/recovery/self.ts), [store.ts](../../server/src/recovery/store.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts)

### backup_storage_samples

Final improvements part 1 (owner, 11 Dec): storage growth over time. One sample per repository per day of what OpsX measured in S3 (all object versions, ListObjectVersions; recovery/backup.ts measureRepo). History starts with the measurements that exist now; nothing is estimated backwards. No foreign key on purpose: a removed repository keeps its history. Rollback: DROP TABLE backup_storage_samples;

*table · created by [202612311200_backup_storage_samples.sql](../../server/migrations/202612311200_backup_storage_samples.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `day` | date | no |  | PK |
| `repo_id` | uuid | no |  | PK |
| `s3_bytes` | bigint | no |  |  |
| `s3_objects` | bigint | yes |  |  |
| `measured_at` | timestamptz | no | `now()` |  |

**Written by:** [backup.ts](../../server/src/recovery/backup.ts) · **read by:** [storage.controller.ts](../../server/src/recovery/storage.controller.ts)

### environment_manifests

Environment manifests of the removed export feature. Unused: the manifest is now a file inside OpsX's own backup.

*table · created by [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `scope` | jsonb | no |  |  |
| `summary` | jsonb | no |  |  |
| `body` | jsonb | no |  |  |
| `sha256` | text | no |  |  |
| `stored_snapshot` | text | yes |  |  |
| `stored_error` | text | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Written by:** no module (only the migrations)

### recovery_agents

Per registered server: the separate recovery channel (SSM document OpsX-RecoveryExport or SSH user opsx-recover), who may see what it discovered (engineer, SOC lead, admin; never viewers), who may later download its packages (SOC lead, admin), and the last discovery. Empty by default: a fresh install shows "agent not set up".

*table · created by [202612171000_recovery_agents.sql](../../server/migrations/202612171000_recovery_agents.sql) · changed by [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `server_id` | uuid | no |  | PK, → [`servers`](#servers) (on delete cascade) |
| `connection_id` | uuid | no |  | → [`connections`](#connections) (on delete cascade) |
| `view_roles` | text[] | no | `'{}'::text[]` |  |
| `download_roles` | text[] | no | `ARRAY['soc_lead'::text, 'admin'::text]` |  |
| `enabled` | boolean | no | `true` |  |
| `agent_info` | jsonb | yes |  |  |
| `agent_info_at` | timestamptz | yes |  |  |
| `discovery_state` | text | no | `'none'::text` |  |
| `discovery_started_at` | timestamptz | yes |  |  |
| `discovery_started_by` | uuid | yes |  | → [`users`](#users) |
| `discovery_error` | text | yes |  |  |
| `discovered_at` | timestamptz | yes |  |  |
| `summary` | jsonb | yes |  |  |
| `inventory` | jsonb | yes |  |  |
| `inventory_sha256` | text | yes |  |  |
| `updated_by` | uuid | no |  | → [`users`](#users) |
| `updated_at` | timestamptz | no | `now()` |  |
| `changes` | jsonb | yes |  |  |

**Rules:** `CHECK ((discovery_state = ANY (ARRAY['none'::text, 'running'::text, 'done'::text, 'failed'::text])))` · `CHECK ((download_roles &lt;@ ARRAY['soc_lead'::text, 'admin'::text]))` · `CHECK ((view_roles &lt;@ ARRAY['engineer'::text, 'soc_lead'::text, 'admin'::text]))`

**Indexes:** `recovery_agents_connection_idx` (connection_id)

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [environments.controller.ts](../../server/src/onboarding/environments.controller.ts), [servers.ts](../../server/src/onboarding/servers.ts), [discovery.ts](../../server/src/recovery/discovery.ts), [exports.controller.ts](../../server/src/recovery/exports.controller.ts), [jobs.ts](../../server/src/recovery/jobs.ts), [recovery.controller.ts](../../server/src/recovery/recovery.controller.ts) · **read by:** [intel.controller.ts](../../server/src/aws/intel.controller.ts), [status.ts](../../server/src/execution/status.ts), [disconnect.ts](../../server/src/onboarding/disconnect.ts), [environments.ts](../../server/src/onboarding/environments.ts), [channel.ts](../../server/src/recovery/channel.ts), [obsolete.ts](../../server/src/recovery/obsolete.ts), [pick.ts](../../server/src/recovery/pick.ts), [policy-run.ts](../../server/src/recovery/policy-run.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts)

### recovery_custom_paths

Folders and files discovery can't know about, added by an engineer for one server.

*table · created by [202612281000_recovery_selection.sql](../../server/migrations/202612281000_recovery_selection.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `server_id` | uuid | no |  | PK, → [`servers`](#servers) (on delete cascade) |
| `path` | text | no |  | PK |
| `added_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `added_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((path ~ '^/'::text) AND (path !~ '(^\|/)\.\.(/\|$)'::text) AND (length(path) &lt;= 1024)))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts) · **read by:** [obsolete.ts](../../server/src/recovery/obsolete.ts), [policy-run.ts](../../server/src/recovery/policy-run.ts)

### recovery_drills

Recovery drills of an earlier design. Unused.

*table · created by [202612071000_cloud_ops_recovery.sql](../../server/migrations/202612071000_cloud_ops_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | bigint | no | `nextval('recovery_drills_id_seq'::regclass)` | PK |
| `plan_id` | uuid | no |  | → [`recovery_plans`](#recovery_plans) (on delete cascade) |
| `kind` | text | no |  |  |
| `started_at` | timestamptz | no |  |  |
| `finished_at` | timestamptz | no |  |  |
| `result` | text | no |  |  |
| `data_point` | timestamptz | yes |  |  |
| `notes` | text | yes |  |  |
| `operations` | uuid[] | no | `'{}'::uuid[]` |  |
| `recorded_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `recorded_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((finished_at >= started_at))` · `CHECK ((kind = ANY (ARRAY['drill'::text, 'failover'::text, 'failback'::text])))` · `CHECK ((length(notes) &lt;= 4000))` · `CHECK ((result = ANY (ARRAY['succeeded'::text, 'partial'::text, 'failed'::text])))`

**Written by:** no module (only the migrations)

### recovery_jobs

Backup jobs: what, for which server, their approval, progress and result.

*table · created by [202612231000_recovery_packages.sql](../../server/migrations/202612231000_recovery_packages.sql) · changed by [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `kind` | text | no |  |  |
| `server_id` | uuid | yes |  | → [`servers`](#servers) (on delete set null) |
| `server_name` | text | no |  |  |
| `store_id` | uuid | yes |  | → [`recovery_stores`](#recovery_stores) |
| `package_id` | uuid | yes |  |  |
| `schedule_id` | uuid | yes |  | → [`recovery_schedules`](#recovery_schedules) (on delete set null) |
| `options` | jsonb | no |  |  |
| `preview` | jsonb | no |  |  |
| `risk` | text | no |  |  |
| `reason` | text | no |  |  |
| `state` | text | no | `'pending_approval'::text` |  |
| `progress` | jsonb | yes |  |  |
| `error` | text | yes |  |  |
| `token_hash` | text | yes |  |  |
| `token_expires_at` | timestamptz | yes |  |  |
| `requested_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `requested_at` | timestamptz | no | `now()` |  |
| `decided_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `decided_at` | timestamptz | yes |  |  |
| `decision_note` | text | yes |  |  |
| `admin_override` | boolean | no | `false` |  |
| `started_at` | timestamptz | yes |  |  |
| `finished_at` | timestamptz | yes |  |  |
| `polled_at` | timestamptz | yes |  |  |
| `policy_id` | uuid | yes |  | → [`backup_policies`](#backup_policies) (on delete set null) |
| `target_key` | text | yes |  |  |
| `attempt` | integer | no | `1` |  |
| `retry_of` | uuid | yes |  | → [`recovery_jobs`](#recovery_jobs) (on delete set null) |

**Rules:** `CHECK ((kind = ANY (ARRAY['export'::text, 'restore'::text, 'self'::text])))` · `CHECK (((length(reason) >= 5) AND (length(reason) &lt;= 500)))` · `CHECK ((risk = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text])))` · `CHECK ((state = ANY (ARRAY['pending_approval'::text, 'rejected'::text, 'approved'::text, 'preparing'::text, 'running'::text, 'waiting'::text, 'done'::text, 'failed'::text, 'cancelled'::text, 'interrupted'::text])))`

**Indexes:** `recovery_jobs_policy_idx` (policy_id, requested_at DESC) · `recovery_jobs_server_idx` (server_id, requested_at DESC) · `recovery_jobs_state_idx` (state)

**Written by:** [exports.controller.ts](../../server/src/recovery/exports.controller.ts), [jobs.ts](../../server/src/recovery/jobs.ts), [policy-run.ts](../../server/src/recovery/policy-run.ts), [self.ts](../../server/src/recovery/self.ts), [tick.ts](../../server/src/recovery/tick.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts) · **read by:** [backup.ts](../../server/src/recovery/backup.ts), [pick.ts](../../server/src/recovery/pick.ts), [status.ts](../../server/src/recovery/status.ts)

### recovery_keys

Recovery public keys (age). The private keys are never in OpsX.

*table · created by [202612231000_recovery_packages.sql](../../server/migrations/202612231000_recovery_packages.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `public_key` | text | no |  | unique |
| `role` | text | no |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `retired_at` | timestamptz | yes |  |  |

**Rules:** `CHECK (((length(name) >= 1) AND (length(name) &lt;= 80)))` · `CHECK ((public_key ~ '^age1[0-9a-z]{58}$'::text))` · `CHECK ((role = ANY (ARRAY['primary'::text, 'break_glass'::text])))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [exports.controller.ts](../../server/src/recovery/exports.controller.ts) · **read by:** [backup.ts](../../server/src/recovery/backup.ts), [jobs.ts](../../server/src/recovery/jobs.ts), [self.ts](../../server/src/recovery/self.ts), [workspace.controller.ts](../../server/src/recovery/workspace.controller.ts)

### recovery_packages

The backups: contents index with hashes and signature, verification result, hold and retention.

*table · created by [202612231000_recovery_packages.sql](../../server/migrations/202612231000_recovery_packages.sql) · changed by [202612241000_simple_export.sql](../../server/migrations/202612241000_simple_export.sql), [202612261000_s3_backups.sql](../../server/migrations/202612261000_s3_backups.sql), [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no |  | PK |
| `job_id` | uuid | yes |  | → [`recovery_jobs`](#recovery_jobs) (on delete set null) |
| `server_id` | uuid | yes |  | → [`servers`](#servers) (on delete set null) |
| `server_name` | text | no |  |  |
| `store_id` | uuid | yes |  | → [`recovery_stores`](#recovery_stores) |
| `schedule_id` | uuid | yes |  | → [`recovery_schedules`](#recovery_schedules) (on delete set null) |
| `name` | text | no |  | unique |
| `state` | text | no |  |  |
| `bytes` | bigint | no | `0` |  |
| `files` | integer | no | `0` |  |
| `index` | jsonb | no |  |  |
| `index_sha256` | text | no |  |  |
| `signature` | text | yes |  |  |
| `key_fingerprints` | text[] | no | `'{}'::text[]` |  |
| `components` | jsonb | no | `'[]'::jsonb` |  |
| `created_at` | timestamptz | no | `now()` |  |
| `integrity_at` | timestamptz | yes |  |  |
| `integrity_ok` | boolean | yes |  |  |
| `integrity_detail` | text | yes |  |  |
| `held` | boolean | no | `false` |  |
| `deleted_at` | timestamptz | yes |  |  |
| `deleted_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `expires_at` | timestamptz | yes |  |  |
| `downloaded_at` | timestamptz | yes |  |  |
| `encrypted` | boolean | no | `true` |  |
| `repo_id` | uuid | yes |  | → [`backup_repos`](#backup_repos) (on delete set null) |
| `data_added` | bigint | yes |  |  |
| `duration_seconds` | integer | yes |  |  |
| `backup_type` | text | yes |  |  |
| `policy_id` | uuid | yes |  | → [`backup_policies`](#backup_policies) (on delete set null) |
| `target_key` | text | yes |  |  |

**Rules:** `CHECK ((backup_type = ANY (ARRAY['config'::text, 'data'::text, 'complete'::text])))` · `CHECK ((name ~ '^opsx-recovery-[A-Za-z0-9._-]+$'::text))` · `CHECK ((state = ANY (ARRAY['complete'::text, 'incomplete'::text])))`

**Indexes:** `recovery_packages_expiry_idx` (expires_at) WHERE ((expires_at IS NOT NULL) AND (deleted_at IS NULL)) · `recovery_packages_server_idx` (server_id, created_at DESC)

**Written by:** [backup.ts](../../server/src/recovery/backup.ts), [exports.controller.ts](../../server/src/recovery/exports.controller.ts), [jobs.ts](../../server/src/recovery/jobs.ts), [obsolete.ts](../../server/src/recovery/obsolete.ts), [self.ts](../../server/src/recovery/self.ts) · **read by:** [pick.ts](../../server/src/recovery/pick.ts), [policy-run.ts](../../server/src/recovery/policy-run.ts), [status.ts](../../server/src/recovery/status.ts), [storage.controller.ts](../../server/src/recovery/storage.controller.ts)

### recovery_plans

Recovery plans of an earlier design. Only read when an environment is disconnected.

*table · created by [202612071000_cloud_ops_recovery.sql](../../server/migrations/202612071000_cloud_ops_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `account_ref` | uuid | no |  | → [`aws_accounts`](#aws_accounts) (on delete cascade) |
| `region` | text | no |  |  |
| `dr_region` | text | no |  |  |
| `rpo_minutes` | integer | no |  |  |
| `rto_minutes` | integer | no |  |  |
| `template_id` | uuid | yes |  | → [`infra_templates`](#infra_templates) |
| `template_version` | integer | yes |  | → [`infra_templates`](#infra_templates) |
| `instances` | text[] | no | `'{}'::text[]` |  |
| `volumes` | text[] | no | `'{}'::text[]` |  |
| `stack_name` | text | no |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((dr_region &lt;> region))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((rpo_minutes > 0))` · `CHECK ((rto_minutes > 0))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** no module (only the migrations) · **read by:** [disconnect.ts](../../server/src/onboarding/disconnect.ts)

### recovery_schedules

Schedules of an earlier design, replaced by `backup_policies`.

*table · created by [202612231000_recovery_packages.sql](../../server/migrations/202612231000_recovery_packages.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `server_id` | uuid | no |  | → [`servers`](#servers) (on delete cascade) |
| `store_id` | uuid | no |  | → [`recovery_stores`](#recovery_stores) |
| `options` | jsonb | no |  |  |
| `interval_hours` | integer | no |  |  |
| `keep_last` | integer | no |  |  |
| `enabled` | boolean | no | `false` |  |
| `approved_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `approved_at` | timestamptz | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `last_run_at` | timestamptz | yes |  |  |
| `next_run_at` | timestamptz | yes |  |  |

**Rules:** `CHECK (((interval_hours >= 1) AND (interval_hours &lt;= 720)))` · `CHECK (((keep_last >= 1) AND (keep_last &lt;= 365)))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** no module (only the migrations)

### recovery_signatures

Recognising programs is data: built-in signatures live in code, these are the ones an admin adds.

*table · created by [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `match` | jsonb | no |  |  |
| `category` | text | no |  |  |
| `method` | text | no |  |  |
| `data_paths` | text[] | no | `'{}'::text[]` |  |
| `config_paths` | text[] | no | `'{}'::text[]` |  |
| `notes` | text | yes |  |  |
| `enabled` | boolean | no | `true` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((category = ANY (ARRAY['database'::text, 'application'::text, 'web'::text, 'queue'::text, 'search'::text, 'cache'::text, 'monitoring'::text, 'security'::text, 'other'::text])))` · `CHECK ((method = ANY (ARRAY['files'::text, 'maintenance'::text, 'none'::text])))` · `CHECK (((length(name) >= 2) AND (length(name) &lt;= 80)))` · `CHECK ((length(notes) &lt;= 1000))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [environment.controller.ts](../../server/src/recovery/environment.controller.ts) · **read by:** [status.ts](../../server/src/recovery/status.ts)

### recovery_stores

Where backups are kept: the S3 bucket, or OpsX's own volume for old packages.

*table · created by [202612231000_recovery_packages.sql](../../server/migrations/202612231000_recovery_packages.sql) · changed by [202612241000_simple_export.sql](../../server/migrations/202612241000_simple_export.sql), [202612261000_s3_backups.sql](../../server/migrations/202612261000_s3_backups.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  | unique |
| `kind` | text | no |  |  |
| `agent_url` | text | yes |  |  |
| `tls_pin` | text | yes |  |  |
| `folder` | text | yes |  |  |
| `off_site` | boolean | no | `false` |  |
| `quota_bytes` | bigint | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `builtin` | text | yes |  | unique |

**Rules:** `CHECK (((agent_url IS NULL) OR (agent_url ~ '^https?://'::text)))` · `CHECK ((builtin = ANY (ARRAY['opsx'::text, 'server'::text, 's3'::text])))` · `CHECK ((((kind = 'opsx'::text) AND (agent_url IS NOT NULL)) OR ((kind = 'folder'::text) AND (folder IS NOT NULL)) OR (kind = 's3'::text)))` · `CHECK (((folder IS NULL) OR (folder ~ '^/'::text)))` · `CHECK ((kind = ANY (ARRAY['opsx'::text, 'folder'::text, 's3'::text])))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 80)))` · `CHECK (((quota_bytes IS NULL) OR (quota_bytes > 0)))` · `CHECK (((tls_pin IS NULL) OR (tls_pin ~ '^[0-9a-f]{64}$'::text)))`

**Triggers:** `record_change` runs [`record_change()`](#functions-and-triggers)

**Written by:** [store.ts](../../server/src/recovery/store.ts) · **read by:** [exports.controller.ts](../../server/src/recovery/exports.controller.ts), [jobs.ts](../../server/src/recovery/jobs.ts)

### recovery_tests

Restore evidence: L2 decryptable, L3 restored, L4 application checks passed. From an OpsX-driven restore ("opsx") or a report an engineer imported ("import", engineer-submitted evidence).

*table · created by [202612231000_recovery_packages.sql](../../server/migrations/202612231000_recovery_packages.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `package_id` | uuid | no |  | → [`recovery_packages`](#recovery_packages) (on delete cascade) |
| `job_id` | uuid | yes |  | → [`recovery_jobs`](#recovery_jobs) (on delete set null) |
| `level` | integer | no |  |  |
| `summary` | text | no |  |  |
| `destination` | text | yes |  |  |
| `report` | jsonb | no |  |  |
| `via` | text | no |  |  |
| `imported_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((level >= 2) AND (level &lt;= 4)))` · `CHECK ((summary = ANY (ARRAY['recovered'::text, 'partially_recovered'::text, 'failed'::text])))` · `CHECK ((via = ANY (ARRAY['opsx'::text, 'import'::text])))`

**Written by:** [exports.controller.ts](../../server/src/recovery/exports.controller.ts)

## Kept from earlier versions

Service packages and agreements of an earlier design. No page writes them any more. They are kept because dropping a table needs a destructive migration and they may hold history on an installed system.

Entity diagram: [legacy.mmd](../diagrams/database/legacy.mmd) · [SVG](../diagrams/database/legacy.svg)

### agreement_requirements

Unused.

*table · created by [202611091000_service_catalog.sql](../../server/migrations/202611091000_service_catalog.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `agreement_id` | uuid | no |  | → [`service_agreements`](#service_agreements) (on delete cascade), unique |
| `key` | text | no |  | unique |
| `service_id` | uuid | yes |  | → [`catalog_services`](#catalog_services) (on delete restrict) |
| `service_name` | text | no |  |  |
| `origin` | text | no |  |  |
| `kind` | text | no |  |  |
| `name` | text | no |  |  |
| `params` | jsonb | no | `'{}'::jsonb` |  |
| `contractual` | boolean | no | `false` |  |
| `scope` | jsonb | no | `'{}'::jsonb` |  |
| `position` | integer | no | `0` |  |

**Rules:** `CHECK ((kind = ANY (ARRAY['source_count'::text, 'reporting_level'::text, 'steady_logtype'::text, 'event_logtype'::text, 'ingestion_allowance'::text, 'retention'::text, 'response_targets'::text, 'infra_health'::text, 'manual'::text])))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 160)))` · `CHECK ((origin = ANY (ARRAY['package'::text, 'addon'::text, 'custom'::text])))` · `UNIQUE (agreement_id, key)`

**Written by:** no module (only the migrations)

### catalog_requirements

Unused.

*table · created by [202611091000_service_catalog.sql](../../server/migrations/202611091000_service_catalog.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `service_id` | uuid | no |  | → [`catalog_services`](#catalog_services) (on delete cascade), unique |
| `key` | text | no |  | unique |
| `position` | integer | no | `0` |  |
| `kind` | text | no |  |  |
| `name` | text | no |  |  |
| `params` | jsonb | no | `'{}'::jsonb` |  |
| `contractual` | boolean | no | `false` |  |

**Rules:** `CHECK ((kind = ANY (ARRAY['source_count'::text, 'reporting_level'::text, 'steady_logtype'::text, 'event_logtype'::text, 'ingestion_allowance'::text, 'retention'::text, 'response_targets'::text, 'infra_health'::text, 'manual'::text])))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 160)))` · `UNIQUE (service_id, key)`

**Written by:** no module (only the migrations)

### catalog_services

Unused, except that a change request can still name a service recorded here.

*table · created by [202611091000_service_catalog.sql](../../server/migrations/202611091000_service_catalog.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `family_id` | uuid | no |  | unique |
| `version` | integer | no | `1` | unique |
| `name` | text | no |  |  |
| `category` | text | yes |  |  |
| `description` | text | yes |  |  |
| `status` | text | no | `'draft'::text` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((length(category) &lt;= 60))` · `CHECK ((length(description) &lt;= 2000))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'retired'::text])))` · `UNIQUE (family_id, version)`

**Written by:** no module (only the migrations) · **read by:** [changes.controller.ts](../../server/src/assurance/changes.controller.ts)

### customer_packages

Unused.

*table · created by [202610261210_setup_model.sql](../../server/migrations/202610261210_setup_model.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `customer_id` | uuid | no |  | PK, → [`customers`](#customers) (on delete cascade) |
| `package_id` | uuid | no |  | PK, → [`service_packages`](#service_packages) (on delete restrict) |
| `assigned_at` | timestamptz | no | `now()` |  |

**Written by:** no module (only the migrations)

### package_expectations

Unused.

*table · created by [202610261210_setup_model.sql](../../server/migrations/202610261210_setup_model.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `package_id` | uuid | no |  | → [`service_packages`](#service_packages) (on delete cascade) |
| `area` | assurance_area | no |  |  |
| `name` | text | no |  |  |
| `description` | text | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |

**Indexes:** `package_expectations_package_idx` (package_id)

**Written by:** no module (only the migrations)

### package_services

Unused.

*table · created by [202611091000_service_catalog.sql](../../server/migrations/202611091000_service_catalog.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `package_id` | uuid | no |  | PK, → [`service_packages`](#service_packages) (on delete cascade) |
| `service_id` | uuid | no |  | PK, → [`catalog_services`](#catalog_services) (on delete restrict) |
| `position` | integer | no | `0` |  |

**Written by:** no module (only the migrations)

### recorded_dependencies

Recorded dependencies (2026-11-06): parts of a customer's log path that Splunk can't see, such as a collector or a VPN. A person records them once, so the topology can show them. OpsX has no evidence of their health. Rollback: DROP TABLE recorded_dependencies;

*table · created by [202611101000_recorded_dependencies.sql](../../server/migrations/202611101000_recorded_dependencies.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | no |  | → [`customers`](#customers) (on delete cascade) |
| `kind` | text | no |  |  |
| `name` | text | no |  |  |
| `note` | text | yes |  |  |
| `position` | integer | no | `0` |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK ((kind = ANY (ARRAY['collector'::text, 'vpn'::text, 'network'::text, 'other'::text])))` · `CHECK (((length(name) >= 1) AND (length(name) &lt;= 120)))` · `CHECK ((length(note) &lt;= 500))`

**Indexes:** `recorded_dependencies_customer_idx` (customer_id, "position")

**Written by:** no module (only the migrations)

### requirement_confirmations

Manual confirmation of a requirement OpsX cannot verify: who, when, the supporting reference, next review.

*table · created by [202611091000_service_catalog.sql](../../server/migrations/202611091000_service_catalog.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | no |  | → [`customers`](#customers) (on delete cascade) |
| `key` | text | no |  |  |
| `confirmed_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `confirmed_at` | timestamptz | no | `now()` |  |
| `reference` | text | no |  |  |
| `note` | text | yes |  |  |
| `next_review` | date | yes |  |  |

**Rules:** `CHECK ((length(note) &lt;= 1000))` · `CHECK (((length(reference) >= 3) AND (length(reference) &lt;= 300)))`

**Indexes:** `requirement_confirmations_idx` (customer_id, key, confirmed_at DESC)

**Written by:** no module (only the migrations)

### service_agreements

Unused.

*table · created by [202611091000_service_catalog.sql](../../server/migrations/202611091000_service_catalog.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `customer_id` | uuid | no |  | → [`customers`](#customers) (on delete cascade), unique |
| `version` | integer | no |  | unique |
| `status` | text | no | `'draft'::text` |  |
| `package_id` | uuid | yes |  | → [`service_packages`](#service_packages) (on delete restrict) |
| `contract_ref` | text | yes |  |  |
| `contract_owner_id` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `effective_from` | date | yes |  |  |
| `effective_to` | date | yes |  |  |
| `reason` | text | yes |  |  |
| `needs_ops` | boolean | no | `false` |  |
| `needs_contract` | boolean | no | `false` |  |
| `ops_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `ops_at` | timestamptz | yes |  |  |
| `contract_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `contract_at` | timestamptz | yes |  |  |
| `decision_note` | text | yes |  |  |
| `created_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `created_at` | timestamptz | no | `now()` |  |
| `submitted_by` | uuid | yes |  | → [`users`](#users) (on delete set null) |
| `submitted_at` | timestamptz | yes |  |  |
| `activated_at` | timestamptz | yes |  |  |
| `updated_at` | timestamptz | no | `now()` |  |

**Rules:** `CHECK (((effective_to IS NULL) OR (effective_from IS NULL) OR (effective_to >= effective_from)))` · `CHECK ((length(contract_ref) &lt;= 120))` · `CHECK ((length(decision_note) &lt;= 1000))` · `CHECK ((length(reason) &lt;= 1000))` · `CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'approved'::text, 'active'::text, 'superseded'::text, 'rejected'::text, 'withdrawn'::text])))` · `UNIQUE (customer_id, version)`

**Indexes:** `service_agreements_one_active` (customer_id) WHERE (status = 'active'::text) (unique) · `service_agreements_one_pending` (customer_id) WHERE (status = ANY (ARRAY['draft'::text, 'submitted'::text, 'approved'::text])) (unique)

**Written by:** no module (only the migrations)

### service_packages

Unused.

*table · created by [202610261210_setup_model.sql](../../server/migrations/202610261210_setup_model.sql) · changed by [202611091000_service_catalog.sql](../../server/migrations/202611091000_service_catalog.sql)*

| Column | Type | Null | Default | Key |
|---|---|---|---|---|
| `id` | uuid | no | `gen_random_uuid()` | PK |
| `name` | text | no |  |  |
| `version` | integer | no | `1` |  |
| `description` | text | yes |  |  |
| `created_at` | timestamptz | no | `now()` |  |
| `updated_at` | timestamptz | no | `now()` |  |
| `status` | text | no | `'active'::text` |  |
| `family_id` | uuid | no | `gen_random_uuid()` |  |

**Rules:** `CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'retired'::text])))`

**Indexes:** `service_packages_name_version` (lower(name), version) (unique)

**Written by:** no module (only the migrations)

## Enumerations

| Type | Values |
|---|---|
| `assurance_area` | `service`, `telemetry`, `infrastructure` |
| `baseline_provenance` | `learned`, `manual` |
| `baseline_status` | `proposed`, `approved`, `ignored`, `superseded` |
| `change_status` | `requested`, `approved`, `rejected`, `done`, `changes_requested`, `draft`, `scheduled`, `implemented`, `verified`, `verification_failed`, `cancelled`, `closed` |
| `check_condition` | `healthy`, `degraded`, `broken`, `unknown` |
| `connection_kind` | `splunk`, `aws`, `slack`, `email`, `http`, `ssh`, `aws_ssm`, `aws_billing`, `aws_change` |
| `connection_status` | `not_tested`, `ok`, `partial`, `failed` |
| `customer_status` | `onboarding`, `shadow`, `live`, `paused` |
| `evidence_state` | `fresh`, `stale`, `empty`, `integration_failed`, `not_configured`, `never_observed` |
| `user_role` | `viewer`, `engineer`, `soc_lead`, `admin` |

## Functions and triggers

Rules that must hold whatever the application does are in the database itself.

### activity_events_guard()

Used by: `activity_events.activity_events_append_only`

```sql
CREATE OR REPLACE FUNCTION public.activity_events_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('opsx.activity_retention', true) = 'on'
     AND OLD.occurred_at < NOW() - interval '365 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'activity_events is append-only';
END;
$function$
```

### audit_log_append_only()

Used by: `audit_log.audit_log_no_update`

```sql
CREATE OR REPLACE FUNCTION public.audit_log_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$function$
```

### log_no_truncate()

Used by: `activity_events.no_truncate`, `audit_log.no_truncate`, `record_changes.no_truncate`

```sql
CREATE OR REPLACE FUNCTION public.log_no_truncate()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END;
$function$
```

### operation_approvals_guard()

Used by: `operation_approvals.operation_approvals_not_requester`

```sql
CREATE OR REPLACE FUNCTION public.operation_approvals_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  req UUID;
  rsk TEXT;
  allowed TEXT[];
BEGIN
  SELECT requested_by, risk INTO req, rsk FROM operations WHERE id = NEW.operation_id;
  IF NEW.decision = 'override' THEN
    IF req IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'an admin override is only for the admin''s own operation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id AND role = 'admin') THEN
      RAISE EXCEPTION 'only an admin can use an admin override';
    END IF;
    IF rsk = 'critical' THEN
      RAISE EXCEPTION 'critical operations need independent approvers';
    END IF;
    SELECT override_environments INTO allowed FROM operation_settings;
    IF NEW.environment IS NULL OR NEW.environment = 'production' OR NOT (NEW.environment = ANY (allowed)) THEN
      RAISE EXCEPTION 'admin override is not permitted in this environment';
    END IF;
    IF NEW.note IS NULL OR length(btrim(NEW.note)) < 10 THEN
      RAISE EXCEPTION 'an admin override needs a reason';
    END IF;
  ELSIF req = NEW.user_id THEN
    RAISE EXCEPTION 'the requester cannot decide on their own operation';
  END IF;
  RETURN NEW;
END;
$function$
```

### record_change()

Used by: `aws_account_customers.record_change`, `aws_accounts.record_change`, `aws_billing.record_change`, `aws_change_connections.record_change`, `aws_customer_tag_rules.record_change`, `backup_policies.record_change`, `backup_repos.record_change`, `backup_storage.record_change`, `baseline_items.record_change`, `change_requests.record_change`, `change_settings.record_change`, `clone_plans.record_change`, `command_rules.record_change`, `connections.record_change`, `customer_indexes.record_change`, `customers.record_change`, `enrollments.record_change`, `execution_bindings.record_change`, `infra_templates.record_change`, `integration_packages.record_change`, `mail_oauth_apps.record_change`, `maintenance_windows.record_change`, `operation_policies.record_change`, `operation_settings.record_change`, `recovery_agents.record_change`, `recovery_custom_paths.record_change`, `recovery_keys.record_change`, `recovery_plans.record_change`, `recovery_schedules.record_change`, `recovery_signatures.record_change`, `recovery_stores.record_change`, `secrets.record_change`, `server_access_checks.record_change`, `server_file_access.record_change`, `servers.record_change`, `spl_search_versions.record_change`, `spl_searches.record_change`, `splunk_config_access.record_change`, `splunk_controls.record_change`, `splunk_search_access.record_change`, `topology_links.record_change`, `topology_nodes.record_change`, `user_customers.record_change`, `user_mail_accounts.record_change`, `user_oauth_apps.record_change`, `users.record_change`, `workflow_settings.record_change`, `workflow_versions.record_change`, `workflows.record_change`

```sql
CREATE OR REPLACE FUNCTION public.record_change()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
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
$function$
```

### record_changes_guard()

Used by: `record_changes.record_changes_append_only`

```sql
CREATE OR REPLACE FUNCTION public.record_changes_guard()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('opsx.activity_retention', true) = 'on' AND OLD.at < NOW() - interval '365 days' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'record_changes is append-only';
END;
$function$
```

## Migrations

Applied in name order by [migrate.ts](../../server/src/migrate.ts), each in its own transaction. An applied file is never edited or run again.

| Migration | What it does |
|---|---|
| [202610261200_foundation.sql](../../server/migrations/202610261200_foundation.sql) | Foundation: accounts, sessions, audit log, encrypted secrets, worker heartbeat. |
| [202610261210_setup_model.sql](../../server/migrations/202610261210_setup_model.sql) | Setup model: customers, service packages with approved expectations, connections. |
| [202610271000_connection_tls_pin.sql](../../server/migrations/202610271000_connection_tls_pin.sql) | A connection can trust one exact server certificate (SHA-256 fingerprint), approved by an admin. Used for self-signed certificates such as Splunk's default management certificate. |
| [202610281000_discovery_baselines.sql](../../server/migrations/202610281000_discovery_baselines.sql) | Discovery → proposed baseline → approval → checks. Facts are what a connection reports now; baseline items are what a human approved as expected. Rollback: DROP TABLE assurance_results, baseline_items, discovered_facts, discovery_runs. |
| [202610291000_sources_health_issues.sql](../../server/migrations/202610291000_sources_health_issues.sql) | Customer day boundary, per-source telemetry and issues. Rollback: DROP TABLE issues; ALTER TABLE customers DROP COLUMN timezone; UPDATE baseline_items SET unit = 'MiB/day (UTC)' WHERE kind = 'ingestion_allowance'; The customer's day (for daily allowances) starts at midnight in this IANA time zone. |
| [202610291100_issue_detail.sql](../../server/migrations/202610291100_issue_detail.sql) | Investigation detail ("Why?") travels with the issue. Rollback: ALTER TABLE issues DROP COLUMN detail; |
| [202610291200_playbooks_changes_lab.sql](../../server/migrations/202610291200_playbooks_changes_lab.sql) | Playbook investigations on issues, change requests (recorded, never executed by OpsX), lab scenario runs. Rollback: DROP TABLE lab_runs, change_requests; DROP TYPE change_status; ALTER TABLE issues DROP COLUMN investigation, DROP COLUMN notified_at. |
| [202610291300_situations_maintenance.sql](../../server/migrations/202610291300_situations_maintenance.sql) | Situations workflow (acknowledge, assign, notes, confirmed cause) and maintenance windows. Rollback: DROP TABLE maintenance_windows, issue_notes; ALTER TABLE issues DROP COLUMN acknowledged_by, DROP COLUMN acknowledged_at, DROP COLUMN assigned_to, DROP COLUMN cause; Acknowledged ≠ recovered. |
| [202610291400_verified_recovery.sql](../../server/migrations/202610291400_verified_recovery.sql) | Verified recovery: an issue closes only after several consecutive Healthy checks with fresh evidence. While the streak runs, the issue is "Recovering". Rollback: ALTER TABLE issues DROP COLUMN healthy_streak; |
| [202610291500_change_requests_v2.sql](../../server/migrations/202610291500_change_requests_v2.sql) | Change requests as in the design: asset, type, risk, window, approver, plan, rollback, and the evidence report OpsX writes at request time. Approval opens a maintenance window; recovery is verified by fresh evidence. Rollback: ALTER TABLE change_requests DROP COLUMN number, ... (columns below). |
| [202610291600_worker_cycles.sql](../../server/migrations/202610291600_worker_cycles.sql) | OpsX watches itself: one row per worker cycle (duration and how many checks ran). Kept 7 days. Rollback: DROP TABLE worker_cycles; |
| [202611021000_situations.sql](../../server/migrations/202611021000_situations.sql) | Situations: open issues that share one probable root cause, kept as one record with a stable id so Slack, links and history refer to the same thing. The worker groups issues every cycle; engineers can split or merge. Rollback. |
| [202611031000_reporting_levels.sql](../../server/migrations/202611031000_reporting_levels.sql) | Reporting levels for silence checks (index, host, sourcetype): the level sets how long a source may be silent before it is Not reporting (expected_value); late_minutes, learned from the source's own rhythm, says when it is Late (needs a check). |
| [202611041000_delivery_checks.sql](../../server/migrations/202611041000_delivery_checks.sql) | Log delivery verification: every answer OpsX gave to "did we receive X between T1 and T2?", kept as proof with the exact searches, the server, who asked, and a SHA-256 fingerprint of the answer. Rollback: DROP TABLE delivery_checks; |
| [202611051000_assurance_kpis.sql](../../server/migrations/202611051000_assurance_kpis.sql) | Assurance KPIs. problem_started_at: when a reporting (silence) alarm opens, the source's last event — the start of the problem, so time to detect is measured, not estimated. kpi_snapshots: each finished month's KPIs, frozen. Rollback: DROP TABLE kpi_snapshots. |
| [202611061000_review_fixes.sql](../../server/migrations/202611061000_review_fixes.sql) | Review fixes (2026-11-03). exception_level: a reporting proposal whose normal pauses do not fit its device level keeps that level; the level its rhythm would fit is kept here, and only a person can approve it as a documented exception. blind_missing_minutes / blind_checked_at. |
| [202611071000_log_types.sql](../../server/migrations/202611071000_log_types.sql) | Advanced Telemetry Assurance (R1, 2026-11-04): expected log types per host. A telemetry_logtype check watches one host + sourcetype ("index/host\|sourcetype"). log_role: security (traffic, threat, authentication …) or health (system, heartbeat, status). |
| [202611081000_known_problems.sql](../../server/migrations/202611081000_known_problems.sql) | R3 Known Problem Matching (2026-11-05): a confirmed cause says whose side it was and what was done, so the next engineer sees "last time: customer side — we sent them the gap evidence" or "our side — the collector was fixed". SOC engineers are responsible for what reaches us and for our side. |
| [202611091000_service_catalog.sql](../../server/migrations/202611091000_service_catalog.sql) | Service catalog (R4 Step A, 2026-11-05): Services → Packages → Customer Service Agreements. A service is a managed service with several requirements, each with its own verification type. A package bundles service versions. |
| [202611101000_recorded_dependencies.sql](../../server/migrations/202611101000_recorded_dependencies.sql) | Recorded dependencies (2026-11-06): parts of a customer's log path that Splunk can't see, such as a collector or a VPN. A person records them once, so the topology can show them. OpsX has no evidence of their health. Rollback: DROP TABLE recorded_dependencies; |
| [202611111000_topology_model.sql](../../server/migrations/202611111000_topology_model.sql) | One topology model (2026-11-06): components and relationships a person records, and saved diagram positions. Discovered resources stay in discovered_facts and are never copied here. A person-recorded item has no health evidence. customer_id NULL means a shared component. |
| [202611121000_aws_inventory.sql](../../server/migrations/202611121000_aws_inventory.sql) | AWS Stage 4a (docs/AWS_OPERATIONS_DESIGN.md): accounts, their customers, discovered EC2 / EBS resources and bounded CloudWatch samples. Read-only evidence: discovered resources stay separate from what people record in topology. |
| [202611131000_workflow_studio.sql](../../server/migrations/202611131000_workflow_studio.sql) | Workflow Studio, Phase 1 (docs/WORKFLOW_STUDIO_DESIGN.md, ADR-0009). Custom workflows are separate from the assurance tables: a workflow never writes to checks, issues or expectations. |
| [202611141000_workflow_loops.sql](../../server/migrations/202611141000_workflow_loops.sql) | Workflow Studio U1 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md): a step inside a For each runs once per item, so a step is now keyed by run, node, target and item. item_key is "&lt;for-each node id>:&lt;index>", '' outside a loop. |
| [202611151000_execution_kinds.sql](../../server/migrations/202611151000_execution_kinds.sql) | Workflow Studio U3 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.1): execution connections are their own kinds with their own credentials, so a monitoring connection (Splunk token, AWS read role) can never be used to run commands. Enum values are added alone. |
| [202611151100_servers_bindings.sql](../../server/migrations/202611151100_servers_bindings.sql) | Workflow Studio U3: servers (a resource commands can run on), which execution connection reaches which servers (bindings), and kind-specific connection settings. Nothing here runs a command; the adapters come in U4. |
| [202611161000_remote_commands.sql](../../server/migrations/202611161000_remote_commands.sql) | Workflow Studio U4 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.4): allowed commands and per-server access checks. A rule is a pattern ("journalctl -u &lt;unit> -n &lt;lines:1-500>"). Anyone who builds workflows may propose one; a SOC lead or admin who did not write it approves it. |
| [202611171000_integration_packages.sql](../../server/migrations/202611171000_integration_packages.sql) | Workflow Studio U6 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.5): integration packages. A package describes an API as data; its operations become workflow nodes once a SOC lead or admin who didn't import it approves it. Only one version of a package is approved at a time. |
| [202611181000_workflow_governance.sql](../../server/migrations/202611181000_workflow_governance.sql) | Workflow Studio U7 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md): policies and approvals. A run can wait for a person; a step can wait too. |
| [202611191000_code_nodes.sql](../../server/migrations/202611191000_code_nodes.sql) | Workflow Studio: the Code node (sandboxed JavaScript, docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §12) can be switched off by an admin like remote commands. |
| [202611201000_change_status_values.sql](../../server/migrations/202611201000_change_status_values.sql) | Change Management C1 (docs/CHANGE_MANAGEMENT_PLAN.md): the full lifecycle. Enum values are added alone; PostgreSQL can't use a new value in the transaction that adds it. 'done' stays in the type for old rows (migrated next file). |
| [202611201100_change_management.sql](../../server/migrations/202611201100_change_management.sql) | Change Management C1 + C2 (docs/CHANGE_MANAGEMENT_PLAN.md). Every old request stays, mapped onto the new lifecycle. |
| [202611201200_change_full_form.sql](../../server/migrations/202611201200_change_full_form.sql) | Change Management: requests made with the new form are checked for completeness before submitting; requests made the old way (title and reason, or an asset) keep the old, lighter rule so old callers and old rows keep working. |
| [202611211000_change_evidence.sql](../../server/migrations/202611211000_change_evidence.sql) | Change Management C3 (docs/CHANGE_MANAGEMENT_PLAN.md): evidence attached to a change. Each item is frozen when it is attached: when it was collected, the period it covers and the condition observed then; it is never recalculated. Removing an item keeps the record (who removed it and why). |
| [202611221000_change_verification.sql](../../server/migrations/202611221000_change_verification.sql) | Change Management C4 (docs/CHANGE_MANAGEMENT_PLAN.md): what OpsX checks after a change is implemented. Conditions are chosen in the request; the worker evaluates them and sets Verified or Verification failed with the evidence. A change without conditions is never verified by OpsX. |
| [202611231000_change_history_retention.sql](../../server/migrations/202611231000_change_history_retention.sql) | Change Management C6 (docs/CHANGE_MANAGEMENT_PLAN.md): retention and execution logs. Change records (request, timeline, evidence, files) are kept keep_change_days after the change ended (closed, rejected, cancelled); execution logs (verification runs, email / Slack deliveries) keep_log_days. |
| [202611241000_change_approval_channels.sql](../../server/migrations/202611241000_change_approval_channels.sql) | Change Management C5 (docs/CHANGE_MANAGEMENT_PLAN.md): approval requests by email and Slack. Every channel ends in the same decision code (row lock, status and version check), so a request is decided once. A decision link is single-use, bound to one request version and one approver, and expires. |
| [202611251000_change_senders_recipients.sql](../../server/migrations/202611251000_change_senders_recipients.sql) | Change Management C7 (docs/CHANGE_MANAGEMENT_PLAN.md §7): personal email senders, recipients and delivery tracking. Rollback: DROP TABLE change_messages, user_mail_accounts, mail_oauth_states, mail_oauth_apps. |
| [202611261000_user_mail_password.sql](../../server/migrations/202611261000_user_mail_password.sql) | Change Management C7b: a user adds their own mailbox with an app password (SMTP), no admin app needed. OAuth mailboxes keep working. The password is sealed in `secrets` like the OAuth refresh token. Rollback: DELETE FROM user_mail_accounts WHERE method = 'password'. |
| [202611271000_user_oauth_apps.sql](../../server/migrations/202611271000_user_oauth_apps.sql) | Change Management C7c: a user signs in with Google / Microsoft through their own sign-in app when OpsX has no shared one (owner 2026-11-09: no admin step). The app is the user's alone; its secret is sealed in `secrets`. Rollback: DROP TABLE user_oauth_apps. |
| [202611281000_aws_discovery.sql](../../server/migrations/202611281000_aws_discovery.sql) | AWS Account Intelligence A1 (docs/AWS_ACCOUNT_INTELLIGENCE_PLAN.md): any resource type from a registered collector, typed links with their evidence, OpsX-observed changes, coverage per account × Region × collector, refresh requests. Read-only towards AWS. |
| [202611291000_aws_topology_layouts.sql](../../server/migrations/202611291000_aws_topology_layouts.sql) | AWS architecture diagram (A2): a person's saved positions per account and view. Only how things are drawn: what is drawn always comes from discovery. |
| [202611301000_aws_cloudtrail.sql](../../server/migrations/202611301000_aws_cloudtrail.sql) | AWS Account Intelligence A3: CloudTrail write events (management events, read with cloudtrail:LookupEvents), kept 90 days. Only what an investigation needs: actor, action, resource, time, outcome and source IP (shown to admins and SOC leads only). |
| [202612011000_aws_billing.sql](../../server/migrations/202612011000_aws_billing.sql) | AWS Account Intelligence B1: a separate, read-only billing connection (usually the payer / management account) and the cost data AWS reports through it. Every amount is AWS's own number; OpsX only compares them, and says so. |
| [202612021000_aws_cost_detail.sql](../../server/migrations/202612021000_aws_cost_detail.sql) | AWS cost detail (M2, plan §14 priority 4): cost types and usage quantities as Cost Explorer reports them, and usage types per service. Read-only towards AWS; the same Cost Explorer requests, one more grouping per refresh. |
| [202612031000_change_targets_aws.sql](../../server/migrations/202612031000_change_targets_aws.sql) | AWS Account Intelligence Stage D: any AWS resource OpsX discovered can be a Change Management target (ref = aws_resources.id; name and state are snapshotted when picked, like every target). Rollback: DELETE FROM change_targets WHERE kind = 'aws_resource'; then restore the previous kind list. |
| [202612041000_aws_customer_tag_rules.sql](../../server/migrations/202612041000_aws_customer_tag_rules.sql) | Resource ↔ customer by AWS tag (plan §10): an admin approves each rule; a resource whose tag key has that value belongs to the customer. An account-wide customer assignment still applies when no rule matches. Rules never write anything to AWS. |
| [202612051000_activity_log.sql](../../server/migrations/202612051000_activity_log.sql) | Cloud Operations Phase 1 (docs/CLOUD_OPERATIONS_PLAN.md, ADR-0010): the unified Activity Log. One normalized, append-only, hash-chained record per activity, copied by the worker from the sources that already exist (audit_log, CloudTrail write events, confirmed AWS resource changes, workflow run… |
| [202612061000_operations.sql](../../server/migrations/202612061000_operations.sql) | Cloud Operations Phase 2 (docs/CLOUD_OPERATIONS_PLAN.md, ADR-0010): the AWS Control Center foundation. Change connections (a separate IAM role per account and tier, used only by the operator process), operation policies (who may run what, where. |
| [202612071000_cloud_ops_recovery.sql](../../server/migrations/202612071000_cloud_ops_recovery.sql) | Cloud Operations Phases 2b–5 (docs/CLOUD_OPERATIONS_PLAN.md): change tiers modify and build, restore tests (the evidence for "recovery verified"), versioned infrastructure templates, clone plans, recovery plans and their drills. Rollback. |
| [202612081000_splunk_control.sql](../../server/migrations/202612081000_splunk_control.sql) | Phase 2, Splunk Control Center (ADR-0011): Splunk service actions are operations like AWS ones (same queue, policy, approvals, operator, audit). A Splunk row has no AWS account; its resource_id is the Splunk connection id. splunk_controls. |
| [202612091000_search_studio.sql](../../server/migrations/202612091000_search_studio.sql) | Phase 3: Splunk Search Studio and macros (ADR-0012). Additive only. Rollback (nothing else depends on these tables): DROP TABLE spl_runs; DROP TABLE spl_search_versions; DROP TABLE spl_searches; DROP TABLE splunk_search_access. |
| [202612101000_admin_override.sql](../../server/migrations/202612101000_admin_override.sql) | Admin Override (ADR-0013): an admin may authorize their own operation in permitted non-production environments, recorded as an override, never as an approval. Rollback: DELETE FROM operation_approvals WHERE decision = 'override'; ALTER TABLE operation_approvals DROP COLUMN environment. |
| [202612111000_splunk_config.sql](../../server/migrations/202612111000_splunk_config.sql) | Phase 4: Splunk Configuration Explorer, read-only (ADR-0014). Additive only. Rollback (nothing else depends on it): DROP TABLE splunk_config_access. |
| [202612121000_splunk_config_edit.sql](../../server/migrations/202612121000_splunk_config_edit.sql) | Phase 4, P4.4: controlled editing of Splunk local .conf files (ADR-0014 addendum). Additive only. Rollback: DROP TABLE splunk_config_drafts; ALTER TABLE splunk_config_access DROP COLUMN edit_roles, DROP COLUMN applier_connection_id; (applied changes stay in operations. |
| [202612131000_server_files.sql](../../server/migrations/202612131000_server_files.sql) | Server File Explorer, read-only (ADR-0015). Additive only. Rollback: DROP TABLE server_file_access; Per registered server: the separate read-only file reader channel (SSM document OpsX-FileRead or SSH user opsx-fsread) and which roles may view (engineer, SOC lead, admin; never viewers). |
| [202612141000_situation_evidence.sql](../../server/migrations/202612141000_situation_evidence.sql) | Phase 4: configuration and file evidence attached to an investigation (situation). Additive only. Rollback: DROP TABLE situation_evidence; An excerpt OpsX itself read from a server (never text sent by a browser). |
| [202612151000_aws_cost_finance.sql](../../server/migrations/202612151000_aws_cost_finance.sql) | Phase 5 (Cloud Financial Intelligence): cost by customer allocation tag, and AWS credits as AWS reports them. Additive only: widens two CHECK lists so the billing collector can store the new parts. Nothing is written to AWS. Rollback (after deleting the new rows). |
| [202612161000_evidence_customer_server.sql](../../server/migrations/202612161000_evidence_customer_server.sql) | IA restructure S4 (docs/rebuild/IA_RESTRUCTURE.md §6): evidence records name their customer and server, and log excerpts become a third kind besides a file and an effective view. Additive; the saved content never changes. Rollback (owner approval): DELETE FROM situation_evidence WHERE kind = 'log'. |
| [202612171000_recovery_agents.sql](../../server/migrations/202612171000_recovery_agents.sql) | Recovery agent per server (ADR-0016, Phase 6 P6.2: discovery). Additive only. Rollback: DROP TABLE recovery_agents; Per registered server: the separate recovery channel (SSM document OpsX-RecoveryExport or SSH user opsx-recover), who may see what it discovered (engineer, SOC lead, admin. |
| [202612181000_usernames.sql](../../server/migrations/202612181000_usernames.sql) | Sign-in by username; email becomes optional (owner, 2 Dec 2026). Existing users keep their id, role, password, sessions and audit history. Each gets a username from the part of their email before the "@". |
| [202612191000_server_capabilities.sql](../../server/migrations/202612191000_server_capabilities.sql) | What each server can do for OpsX and through which connection, read from the tables that already hold it (Phase 8). A view, so there is no second copy of the truth. Rollback: DROP VIEW server_capabilities; |
| [202612191100_user_customer_scope.sql](../../server/migrations/202612191100_user_customer_scope.sql) | Which customers a user may see (Phase 8 M1). Existing users keep access to all of them. Additive only. Rollback: DROP TABLE user_customers; ALTER TABLE users DROP COLUMN customer_scope; |
| [202612201000_enrollments.sql](../../server/migrations/202612201000_enrollments.sql) | Universal onboarding (Phase 8, ADR-0018). Additive only. Rollback: ALTER TABLE connections DROP COLUMN enrollment_id; DROP TABLE enrollment_steps; DROP TABLE enrollments; |
| [202612211000_disconnect_keeps_history.sql](../../server/migrations/202612211000_disconnect_keeps_history.sql) | Disconnecting an AWS account keeps the operations and restore tests that were run on it (ADR-0022). Before, both were deleted with the account. No row is changed here. Rollback (only while no row has an empty account_ref). |
| [202612211100_policy_resource.sql](../../server/migrations/202612211100_policy_resource.sql) | An operation rule may name one resource (ADR-0023): the rule Add connection makes for a Splunk covers that Splunk only. Empty = as before. Rollback: DELETE FROM operation_policies WHERE resource_id IS NOT NULL; ALTER TABLE operation_policies DROP COLUMN resource_id; |
| [202612221000_customer_indexes.sql](../../server/migrations/202612221000_customer_indexes.sql) | Indexes on a shared Splunk that a person assigned to one customer (ADR-0025). A dedicated Splunk (connections.customer_id set) needs no rows: all of it is that customer's. One customer per index on one Splunk, so nothing is counted twice. Rollback: DROP TABLE customer_indexes; |
| [202612231000_recovery_packages.sql](../../server/migrations/202612231000_recovery_packages.sql) | Phase 6 (ADR-0016): exports, packages, restores, schedules and restore evidence. OpsX keeps only PUBLIC recovery keys; private keys stay with the owner's engineers. Package data lives in a store (OpsX's own volume, or a folder on the server), never in this database. |
| [202612241000_simple_export.sql](../../server/migrations/202612241000_simple_export.sql) | Simple export (owner, 8 Dec 2026): choose an application, Export, download. Packages in OpsX's volume from a simple export are temporary (expires_at: 7 days, or 24 hours after the first download). A lab package may be unencrypted (encrypted = false) when an admin authorized it. |
| [202612251000_backup_storage.sql](../../server/migrations/202612251000_backup_storage.sql) | Backup storage (ADR-0016 amendment 4): the one S3 bucket OpsX's Restic repositories live in, and the result of its last real test (roles, customer isolation, deletion protection, Restic). Roles are found by name in OpsX's own account. Rollback: DROP TABLE backup_storage; |
| [202612261000_s3_backups.sql](../../server/migrations/202612261000_s3_backups.sql) | Backups to S3 with Restic (ADR-0016 amendment 4, stages 6.3–6.8). One Restic repository per application in the backup bucket; OpsX keeps its password sealed (master key) and escrowed in the bucket for the recovery keys. A package of an S3 backup is a set of Restic snapshots (its index lists them). |
| [202612271000_environment_recovery.sql](../../server/migrations/202612271000_environment_recovery.sql) | Environment-wide recovery (ADR-0026): scoped backup policies, a signature catalog, OpsX's own backups, measured S3 usage, environment manifests. Existing backups, repositories and schedules are kept; each schedule becomes a policy. Rollback. |
| [202612281000_recovery_selection.sql](../../server/migrations/202612281000_recovery_selection.sql) | Recovery simplified (ADR-0026 amendment 1): one selection model for "Back up now" and schedules, folders and files an engineer adds by hand, secrets authorised once per schedule. Existing policies become selections with the same meaning. Rollback: DROP TABLE recovery_custom_paths. |
| [202612301000_recovery_exports.sql](../../server/migrations/202612301000_recovery_exports.sql) | Portable exports (ADR-0026 amendment 2): saved backups prepared as ordinary files in S3 (exports/&lt;id>/...), encrypted to the recovery keys, for a move OpsX doesn't perform. One row per export, one per item in it. The Restic repositories are only read. |
| [202612311000_recovery_phase6_close.sql](../../server/migrations/202612311000_recovery_phase6_close.sql) | Export to S3 removed (ADR-0026 amendment 3): Retrieve is the portability path. The export records go; the worker removes what exports left under exports/ in the bucket once (opsx_installation.exports_retired_at). Backups, schedules, repositories and recovery keys are not touched. |
| [202612311100_change_history_share.sql](../../server/migrations/202612311100_change_history_share.sql) | Final improvements part 1 (owner, 11 Dec): Change History and "Send to manager". Every change is already recorded (audit_log → activity_events, now for every writing request through the change recorder); this table keeps what an engineer sent to a manager. |
| [202612311200_backup_storage_samples.sql](../../server/migrations/202612311200_backup_storage_samples.sql) | Final improvements part 1 (owner, 11 Dec): storage growth over time. One sample per repository per day of what OpsX measured in S3 (all object versions, ListObjectVersions; recovery/backup.ts measureRepo). History starts with the measurements that exist now; nothing is estimated backwards. |
| [202612311300_notification_log.sql](../../server/migrations/202612311300_notification_log.sql) | Final improvements part 2 (owner, 11 Dec): email is the only notification channel (Slack removed). Every alarm and backup notice OpsX emails is written here with its delivery status, so "was anyone told?" has an answer. Change request emails keep their own record in the change's history. |
| [202612311400_aws_account_ownership.sql](../../server/migrations/202612311400_aws_account_ownership.sql) | Final improvements part 4 (owner, 12 Dec): an AWS account is not one customer's just because one customer is linked to it. The lab account holds Aster Finance's, Cedar Logistics' and OpsX's own servers, yet every untagged resource in it was attributed to Cedar (the customer chosen when it was… |
| [202612311500_report_documents.sql](../../server/migrations/202612311500_report_documents.sql) | Final improvements part 6: the reports engineers generate from any page. A row is one document as it left OpsX: its text, tables and chart data (no page markup), who made it, for whom, and the fingerprint and signature that show it was not changed afterwards (same Ed25519 key as delivery proofs,… |
| [202612311600_accountability.sql](../../server/migrations/202612311600_accountability.sql) | Complete accountability (docs/security/audit.md): every change of a configuration row is recorded by the database itself, with who and what caused it, so it doesn't depend on a page, a route or a job remembering to write it down. Rollback. |
| [202612311700_server_status_volume_hours.sql](../../server/migrations/202612311700_server_status_volume_hours.sql) | Two records of things OpsX measures itself. Rollback: DROP TABLE server_status, volume_hours; restore the view from 202612151000 (without 'commands'). The last reachability check of a server (execution/status.ts). Its power state comes from the AWS inventory, not from here. |