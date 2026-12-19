import * as fs from 'fs';
import * as path from 'path';
import { database } from '../database';

async function runMigrations() {
  await database.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id SERIAL PRIMARY KEY,
      filename TEXT NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const migrationsDir = path.resolve(process.cwd(), 'migrations');

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file: string) => file.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const alreadyApplied = await database.query(
      'SELECT 1 FROM schema_migrations WHERE filename = $1',
      [file],
    );

    if (alreadyApplied.rowCount) {
      continue;
    }

    const sql = fs.readFileSync(
      path.join(migrationsDir, file),
      'utf8',
    );

    console.log(`Applying ${file}`);

    await database.query('BEGIN');

    try {
      await database.query(sql);

      await database.query(
        'INSERT INTO schema_migrations (filename) VALUES ($1)',
        [file],
      );

      await database.query('COMMIT');

      console.log(`Applied ${file}`);
    } catch (error) {
      await database.query('ROLLBACK');
      throw error;
    }
  }

  await database.end();
}

runMigrations().catch((error) => {
  console.error('Migration failed');
  console.error(error);
  process.exit(1);
});
