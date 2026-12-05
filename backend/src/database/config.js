import pg from 'pg';

export function databaseConfig(database = process.env.PGDATABASE, application = false) {
  const config = {
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    database,
    user: process.env[application ? 'APP_DB_USER' : 'PGUSER'],
    password: process.env[application ? 'APP_DB_PASSWORD' : 'PGPASSWORD'],
    options: '-c timezone=UTC',
  };
  if (!config.host || !config.port || !config.database || !config.user || !config.password) {
    throw new Error('Database environment is incomplete.');
  }
  return config;
}

export function createPool(database, application = false) {
  return new pg.Pool(databaseConfig(database, application));
}
