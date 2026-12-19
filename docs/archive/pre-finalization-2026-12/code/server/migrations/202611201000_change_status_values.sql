-- Change Management C1 (docs/CHANGE_MANAGEMENT_PLAN.md): the full lifecycle. Enum values are added alone; PostgreSQL
-- can't use a new value in the transaction that adds it. 'done' stays in the type for old rows (migrated next file).
ALTER TYPE change_status ADD VALUE IF NOT EXISTS 'draft';
ALTER TYPE change_status ADD VALUE IF NOT EXISTS 'scheduled';
ALTER TYPE change_status ADD VALUE IF NOT EXISTS 'implemented';
ALTER TYPE change_status ADD VALUE IF NOT EXISTS 'verified';
ALTER TYPE change_status ADD VALUE IF NOT EXISTS 'verification_failed';
ALTER TYPE change_status ADD VALUE IF NOT EXISTS 'cancelled';
ALTER TYPE change_status ADD VALUE IF NOT EXISTS 'closed';
