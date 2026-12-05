// Explicit, one-time creation of an isolated local PostgreSQL cluster.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import { provisionLocal } from './provision-local.js';

const root = resolve(process.env.HANNAMGAI_PG_ROOT ?? 'C:/Users/hanky/hannamgai-postgres');
const bin = resolve(root, 'postgresql/pgsql/bin');
const data = resolve(root, 'data');
if (process.platform !== 'win32') throw new Error('This helper is for Windows local setup.');
if (existsSync(data) || existsSync('.env')) throw new Error('Existing cluster or .env found. Refusing to overwrite.');
const port = 5432;
await new Promise((accept, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(port, '127.0.0.1', () => probe.close(accept));
});
mkdirSync(root, { recursive: true });
const secret = () => randomBytes(32).toString('hex');
const adminPassword = secret();
const passwordFile = resolve(root, 'init-password');
writeFileSync(passwordFile, adminPassword, { flag: 'wx', mode: 0o600 });
try {
  execFileSync(resolve(bin, 'initdb.exe'), ['-D', data, '-U', 'hannamgai_admin',
    '--pwfile', passwordFile, '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C'],
    { stdio: 'pipe', windowsHide: true });
} finally {
  unlinkSync(passwordFile);
}
writeFileSync(resolve(data, 'postgresql.auto.conf'),
  "listen_addresses = '127.0.0.1'\nport = 5432\ntimezone = 'UTC'\n");
writeFileSync(resolve(root, 'admin.json'), JSON.stringify({ user: 'hannamgai_admin', password: adminPassword }), { flag: 'wx', mode: 0o600 });
execFileSync(resolve(bin, 'pg_ctl.exe'), ['-D', data, '-l', resolve(root, 'postgres.log'), '-w', 'start'],
  { stdio: 'ignore', windowsHide: true });
await provisionLocal(root);
