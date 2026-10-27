import { database } from './database';

async function testDatabase() {
  const result = await database.query(
    'SELECT current_database(), current_user, NOW()',
  );

  console.log(result.rows[0]);

  await database.end();
}

testDatabase().catch((error) => {
  console.error('Database connection failed');
  console.error(error);
  process.exit(1);
});
