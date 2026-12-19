import { randomBytes } from "node:crypto";
import { Client, type Pool } from "pg";
import { createPool } from "./context";
import { migrate } from "./migrate";

// Test helper: a fresh, migrated database on the throwaway test server (scripts/integration.sh). Never point
// OPSX_TEST_ADMIN_URL at a real OpsX database server: migrate() resets the opsx_app password cluster-wide.

export interface TestDb {
  name: string;
  app: Pool;
  admin: Client;
  appUrl: string;
  drop(): Promise<void>;
}

export const TEST_APP_PASSWORD = "opsx-test-app-password-not-secret";

export async function createTestDb(): Promise<TestDb> {
  const adminUrl = process.env.OPSX_TEST_ADMIN_URL;
  if (!adminUrl) throw new Error("OPSX_TEST_ADMIN_URL is not set: run scripts/integration.sh.");
  const name = `opsx_t_${randomBytes(4).toString("hex")}`;
  const root = new Client({ connectionString: adminUrl });
  await root.connect();
  await root.query(`CREATE DATABASE ${name}`);
  await root.end();
  const dbAdminUrl = withDatabase(adminUrl, name);
  await migrate({ adminUrl: dbAdminUrl, appPassword: TEST_APP_PASSWORD });
  const admin = new Client({ connectionString: dbAdminUrl });
  await admin.connect();
  const u = new URL(dbAdminUrl);
  u.username = "opsx_app";
  u.password = TEST_APP_PASSWORD;
  const appUrl = u.toString();
  const app = createPool(appUrl, 5);
  return {
    name,
    app,
    admin,
    appUrl,
    drop: async () => {
      await app.end();
      await admin.end();
      const r = new Client({ connectionString: adminUrl });
      await r.connect();
      await r.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await r.end();
    },
  };
}

function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}
