-- Workflow Studio U1 (docs/WORKFLOW_STUDIO_UNIVERSAL_ACTIONS.md): a step inside a For each runs once per item, so a
-- step is now keyed by run, node, target and item. item_key is "<for-each node id>:<index>", '' outside a loop.

ALTER TABLE workflow_steps ADD COLUMN item_key TEXT NOT NULL DEFAULT '';
ALTER TABLE workflow_steps ADD COLUMN item_label TEXT;
ALTER TABLE workflow_steps DROP CONSTRAINT workflow_steps_pkey;
ALTER TABLE workflow_steps ADD PRIMARY KEY (run_id, node_id, target_key, item_key);
