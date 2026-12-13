import * as fs from "fs";
import * as path from "path";
import { pool } from "./db";

// Applies migrations/*.sql in name order, each in its own transaction. Applied files are never re-run.
async function migrate(): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  const dir = path.resolve(__dirname, "..", "migrations");
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const done = await pool.query(
      "SELECT 1 FROM schema_migrations WHERE filename = $1",
      [file],
    );
    if (done.rowCount) continue;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SELECT set_config('opsx.ctx', '{"o":"migration"}', true)`);
      await client.query(fs.readFileSync(path.join(dir, file), "utf8"));
      await client.query(
        "INSERT INTO schema_migrations (filename) VALUES ($1)",
        [file],
      );
      await client.query("COMMIT");
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw new Error(`migration ${file} failed: ${(error as Error).message}`);
    } finally {
      client.release();
    }
  }
  console.log(`migrations up to date (${files.length} files)`);
}

migrate()
  .then(() => pool.end())
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
