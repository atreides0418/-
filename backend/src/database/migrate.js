import { runner } from 'node-pg-migrate';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { databaseConfig } from './config.js';

export async function migrate(database) {
  return runner({
    databaseUrl: databaseConfig(database),
    dir: fileURLToPath(new URL('../../database/migrations/', import.meta.url)),
    direction: 'up', migrationsTable: 'schema_migrations',
    count: Infinity, log: () => {},
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const action = process.argv[2] ?? 'up';
  if (!['up', 'status'].includes(action)) throw new Error('Only up and status are supported.');
  if (action === 'up') {
    const applied = await migrate(process.env.PGDATABASE);
    console.log('Applied migrations:', applied.length);
  } else {
    const client = new pg.Client(databaseConfig());
    await client.connect();
    try {
      const exists = await client.query("SELECT to_regclass('public.schema_migrations') AS table_name");
      console.log(exists.rows[0].table_name
        ? (await client.query('SELECT name, run_on FROM schema_migrations ORDER BY id')).rows
        : 'No migrations applied.');
    } finally { await client.end(); }
  }
}
