-- Reporting levels for silence checks (index, host, sourcetype): the level sets how long a source may be silent
-- before it is Not reporting (expected_value); late_minutes, learned from the source's own rhythm, says when it is
-- Late (needs a check). NULL sensitivity = an item approved before levels existed (discovery proposes a level once).
-- Rollback: ALTER TABLE baseline_items DROP COLUMN sensitivity, DROP COLUMN late_minutes;

ALTER TABLE baseline_items
  ADD COLUMN sensitivity TEXT CHECK (sensitivity IN ('critical', 'high', 'standard', 'low', 'not_watched')),
  ADD COLUMN late_minutes NUMERIC CHECK (late_minutes > 0);
