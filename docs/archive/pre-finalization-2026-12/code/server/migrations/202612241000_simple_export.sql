-- Simple export (owner, 8 Dec 2026): choose an application, Export, download. Packages in OpsX's volume from a simple
-- export are temporary (expires_at: 7 days, or 24 hours after the first download). A lab package may be unencrypted
-- (encrypted = false) when an admin authorized it. OpsX makes two stores itself (builtin): its own volume at the upload
-- address, and each server's own disk.
-- Rollback: ALTER TABLE recovery_packages DROP COLUMN expires_at, DROP COLUMN downloaded_at, DROP COLUMN encrypted;
--           ALTER TABLE recovery_stores DROP COLUMN builtin;
ALTER TABLE recovery_packages
  ADD COLUMN expires_at TIMESTAMPTZ,
  ADD COLUMN downloaded_at TIMESTAMPTZ,
  ADD COLUMN encrypted BOOLEAN NOT NULL DEFAULT true;
CREATE INDEX recovery_packages_expiry_idx ON recovery_packages (expires_at) WHERE expires_at IS NOT NULL AND deleted_at IS NULL;
ALTER TABLE recovery_stores ADD COLUMN builtin TEXT UNIQUE CHECK (builtin IN ('opsx', 'server'));
