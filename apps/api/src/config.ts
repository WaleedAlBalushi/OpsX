import { parseKeyring, type Keyring } from "@opsx/crypto";

// All configuration comes from the environment (deploy/.env, written by `cli/opsxctl init`). Required values fail
// fast at start-up; nothing has a production default that would silently weaken security.

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (run cli/opsxctl init).`);
  return v;
}

let ring: Keyring | null = null;

export const config = {
  version: process.env.OPSX_VERSION ?? "0.1.0-dev",
  port: Number(process.env.OPSX_API_PORT ?? 3200),
  databaseUrl: () => required("OPSX_DATABASE_URL"),
  keyring: (): Keyring => (ring ??= parseKeyring(required("OPSX_MASTER_KEYS"))),
  /** One-time token for the first admin; ignored once a user exists. */
  setupToken: () => process.env.OPSX_SETUP_TOKEN ?? "",
  temporalAddress: process.env.OPSX_TEMPORAL_ADDRESS ?? "temporal:7233",
  temporalNamespace: process.env.OPSX_TEMPORAL_NAMESPACE ?? "default",
  /** Secure cookies need HTTPS; the default single-host install is reached through an SSH tunnel on 127.0.0.1. */
  cookieSecure: process.env.OPSX_COOKIE_SECURE === "true",
  webDist: process.env.OPSX_WEB_DIST ?? "",
  sessionHours: 12,
  idleMinutes: 120,
};

/** Test hook: lets integration tests swap the keyring without touching the environment. */
export function resetConfigCache(): void {
  ring = null;
}
