// Settings from the environment. A missing required value is an error that names it.
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

export const config = {
  version: process.env.OPSX_VERSION ?? "3.1.0",
  port: Number(process.env.OPSX_API_PORT ?? 3100),
  db: {
    host: process.env.OPSX_DB_HOST ?? "localhost",
    port: Number(process.env.OPSX_DB_PORT ?? 5432),
    user: process.env.OPSX_DB_USER ?? "opsx",
    password: process.env.OPSX_DB_PASSWORD ?? "",
    database: process.env.OPSX_DB_NAME ?? "opsx",
  },
  // Base64-encoded 32-byte key used to encrypt secrets at rest.
  masterKey: () => required("OPSX_MASTER_KEY"),
  // One-time token required to create the first admin. Unused once any user exists.
  setupToken: () => process.env.OPSX_SETUP_TOKEN ?? "",
  // Unset = unknown, treated as reachable from the network (the setup link is then needed).
  bind: () => process.env.OPSX_BIND ?? "",
  cookieSecure: process.env.OPSX_COOKIE_SECURE === "true",
  sessionHours: Number(process.env.OPSX_SESSION_HOURS ?? 8),
  workerIntervalMs: Number(process.env.OPSX_WORKER_INTERVAL_MS ?? 30000),
};
