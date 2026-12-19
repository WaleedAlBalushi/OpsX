import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "pg";

// Applies migrations/*.sql in name order, once each, as the database owner. Before that it makes sure the two
// runtime roles exist: `opsx_app` (the only role the API and workers log in with; no BYPASSRLS, owns nothing)
// and `opsx_auth` (NOLOGIN, BYPASSRLS; owns only the pre-session functions). An applied file that changed is an
// error: migrations are never edited, a new file is added instead.

export interface MigrateOptions {
  /** Owner/superuser connection string. */
  adminUrl: string;
  /** Password for the opsx_app login role (kept in sync on every run). */
  appPassword: string;
  dir?: string;
  log?: (line: string) => void;
}

const DEFAULT_DIR = join(__dirname, "..", "migrations");

export async function migrate(o: MigrateOptions): Promise<string[]> {
  const log = o.log ?? (() => {});
  if (o.appPassword.length < 16) throw new Error("The opsx_app database password must be at least 16 characters.");
  const c = new Client({ connectionString: o.adminUrl });
  await c.connect();
  const applied: string[] = [];
  try {
    await c.query("SELECT pg_advisory_lock(hashtext('opsx_migrate'))");
    await bootstrapRoles(c, o.appPassword);
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Map(
      (await c.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations")).rows.map(
        (r) => [r.name, r.checksum],
      ),
    );
    const dir = o.dir ?? DEFAULT_DIR;
    const files = (await readdir(dir)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
    for (const f of files) {
      const sql = await readFile(join(dir, f), "utf8");
      const sum = createHash("sha256").update(sql).digest("hex");
      const prev = done.get(f);
      if (prev) {
        if (prev !== sum)
          throw new Error(`Migration ${f} was changed after it was applied. Add a new migration instead.`);
        continue;
      }
      log(`applying ${f}`);
      await c.query("BEGIN");
      try {
        await c.query(sql);
        await c.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [f, sum]);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
      }
      applied.push(f);
    }
    log(applied.length ? `applied ${applied.length} migration(s)` : "schema up to date");
    return applied;
  } finally {
    await c.query("SELECT pg_advisory_unlock(hashtext('opsx_migrate'))").catch(() => {});
    await c.end();
  }
}

async function bootstrapRoles(c: Client, appPassword: string): Promise<void> {
  const exists = async (name: string) =>
    (await c.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [name])).rowCount === 1;
  // Role DDL can't take bind parameters: format(%L) quotes the password safely server-side.
  const run = async (template: string) => {
    const { rows } = await c.query<{ sql: string }>("SELECT format($1, $2::text) AS sql", [template, appPassword]);
    await c.query(rows[0]!.sql);
  };
  if (!(await exists("opsx_app")))
    await run("CREATE ROLE opsx_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD %L");
  else await run("ALTER ROLE opsx_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD %L");
  if (!(await exists("opsx_auth"))) await c.query("CREATE ROLE opsx_auth NOLOGIN BYPASSRLS");
  const db = (await c.query<{ d: string }>("SELECT current_database() AS d")).rows[0]!.d;
  await c.query(`GRANT CONNECT ON DATABASE ${quoteIdent(db)} TO opsx_app`);
  await c.query("GRANT USAGE ON SCHEMA public TO opsx_app, opsx_auth");
  await c.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
}

function quoteIdent(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}
