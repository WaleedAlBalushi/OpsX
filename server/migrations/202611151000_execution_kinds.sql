-- Workflow Studio U3 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §3.1): execution connections are their own kinds with
-- their own credentials, so a monitoring connection (Splunk token, AWS read role) can never be used to run commands.
-- Enum values are added alone: PostgreSQL can't use a new enum value in the transaction that adds it.
ALTER TYPE connection_kind ADD VALUE IF NOT EXISTS 'ssh';
ALTER TYPE connection_kind ADD VALUE IF NOT EXISTS 'aws_ssm';
