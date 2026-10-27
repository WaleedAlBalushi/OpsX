-- A connection can trust one exact server certificate (SHA-256 fingerprint), approved by an admin.
-- Used for self-signed certificates such as Splunk's default management certificate.
ALTER TABLE connections ADD COLUMN tls_fingerprint TEXT;
