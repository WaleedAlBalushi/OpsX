-- Verified recovery: an issue closes only after several consecutive Healthy checks with fresh evidence.
-- While the streak runs, the issue is "Recovering". Rollback: ALTER TABLE issues DROP COLUMN healthy_streak;
ALTER TABLE issues ADD COLUMN healthy_streak INTEGER NOT NULL DEFAULT 0;
