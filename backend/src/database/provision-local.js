import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import pg from 'pg';

export async function provisionLocal(root) {
  if (existsSync('.env')) throw new Error('Existing .env found; refusing to overwrite.');
  const auth = JSON.parse(readFileSync(resolve(root, 'admin.json'), 'utf8'));
  const admin = new pg.Client({ ...auth, host: '127.0.0.1', port: 5432, database: 'postgres' });
  const databases = ['hannamgai_dev', 'hannamgai_test', 'hannamgai_migration_verify'];
  const roles = ['hannamgai_migrator', 'hannamgai_app'];
  await admin.connect();
  try {
    const dbs = await admin.query('SELECT datname FROM pg_database WHERE datname=ANY($1)', [databases]);
    const existingRoles = await admin.query('SELECT rolname FROM pg_roles WHERE rolname=ANY($1)', [roles]);
    if (dbs.rowCount || existingRoles.rowCount) throw new Error('Existing target DB or role found; manual review required.');
    const secret = () => randomBytes(32).toString('hex');
    const migrationPassword = secret(), appPassword = secret();
    // Preserve recovery credentials before provisioning, never print them.
    writeFileSync('.env', [
      'NODE_ENV=development', 'PGHOST=127.0.0.1', 'PGPORT=5432', 'PGDATABASE=hannamgai_dev',
      'PGUSER=hannamgai_migrator', 'PGPASSWORD=' + migrationPassword,
      'APP_DB_USER=hannamgai_app', 'APP_DB_PASSWORD=' + appPassword,
      'SESSION_SECRET=' + secret(), 'SESSION_MAX_AGE_MS=', '',
    ].join('\n'), { flag: 'wx', mode: 0o600 });
    if (process.platform === 'win32') {
      const identity = execFileSync('whoami.exe', [], { encoding: 'utf8', windowsHide: true }).trim();
      execFileSync('icacls.exe', [resolve('.env'), '/inheritance:r', '/grant:r', identity + ':F', 'SYSTEM:F'], { stdio: 'ignore', windowsHide: true });
    }
    await admin.query("CREATE ROLE hannamgai_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '" + migrationPassword + "'");
    await admin.query("CREATE ROLE hannamgai_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '" + appPassword + "'");
    for (const name of databases) {
      await admin.query('CREATE DATABASE ' + name + ' OWNER hannamgai_migrator');
      await admin.query('REVOKE ALL ON DATABASE ' + name + ' FROM PUBLIC');
      await admin.query('GRANT CONNECT ON DATABASE ' + name + ' TO hannamgai_app');
    }
    console.log('Three dedicated databases and two restricted login roles created.');
  } catch (error) {
    // Avoid emitting SQL/passwords from database driver errors.
    throw new Error('Provisioning stopped; inspect state before retry. Code: ' + (error.code ?? 'LOCAL_SETUP'));
  } finally { await admin.end(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await provisionLocal(resolve(process.env.HANNAMGAI_PG_ROOT ?? 'C:/Users/hanky/hannamgai-postgres'));
}
