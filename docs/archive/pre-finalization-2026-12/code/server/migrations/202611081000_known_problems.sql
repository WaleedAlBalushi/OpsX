-- R3 Known Problem Matching (2026-11-05): a confirmed cause says whose side it was and what was done, so the next
-- engineer sees "last time: customer side — we sent them the gap evidence" or "our side — the collector was fixed".
-- SOC engineers are responsible for what reaches us and for our side; the customer owns its devices.
-- cause_side: customer (their device, config, network or planned work) · ours (our collector, forwarder, network,
--   Splunk, parsing, licence, or OpsX itself) · undetermined.
-- Rollback: ALTER TABLE issues DROP COLUMN cause_side, DROP COLUMN cause_note, DROP COLUMN cause_by, DROP COLUMN cause_at;

ALTER TABLE issues
  ADD COLUMN cause_side TEXT CHECK (cause_side IN ('customer', 'ours', 'undetermined')),
  ADD COLUMN cause_note TEXT CHECK (length(cause_note) <= 300),
  ADD COLUMN cause_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN cause_at TIMESTAMPTZ;
