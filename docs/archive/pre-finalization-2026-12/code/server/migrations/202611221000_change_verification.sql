-- Change Management C4 (docs/CHANGE_MANAGEMENT_PLAN.md): what OpsX checks after a change is implemented. Conditions
-- are chosen in the request; the worker evaluates them and sets Verified or Verification failed with the evidence.
-- A change without conditions is never verified by OpsX.
ALTER TABLE change_requests
  ADD COLUMN verification JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN verify_hours INTEGER NOT NULL DEFAULT 24 CHECK (verify_hours BETWEEN 1 AND 168),
  ADD COLUMN verification_result JSONB,
  ADD COLUMN verified_at TIMESTAMPTZ;
ALTER TABLE change_evidence DROP CONSTRAINT change_evidence_kind_check;
ALTER TABLE change_evidence ADD CONSTRAINT change_evidence_kind_check
  CHECK (kind IN ('issue', 'range', 'state', 'report', 'file', 'link', 'verification'));
