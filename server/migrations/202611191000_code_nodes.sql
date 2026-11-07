-- Workflow Studio: the Code node (sandboxed JavaScript, docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md §12) can be switched
-- off by an admin like remote commands.
ALTER TABLE workflow_settings ADD COLUMN code_nodes BOOLEAN NOT NULL DEFAULT true;
