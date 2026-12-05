import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

const root = resolve(process.env.HANNAMGAI_PG_ROOT ?? 'C:/Users/hanky/hannamgai-postgres');
const action = process.argv[2];
if (!['start', 'stop', 'status'].includes(action)) throw new Error('Use start, stop or status.');
const data = resolve(root, 'data');
if (!existsSync(resolve(data, 'PG_VERSION'))) throw new Error('The dedicated cluster is not initialized.');
const args = ['-D', data];
if (action === 'start') args.push('-l', resolve(root, 'postgres.log'), '-w');
if (action === 'stop') args.push('-m', 'fast', '-w');
args.push(action);
execFileSync(resolve(root, 'postgresql/pgsql/bin/pg_ctl.exe'), args, { stdio: action === 'start' ? 'ignore' : 'inherit', windowsHide: true });
if (action === 'start') console.log('Dedicated PostgreSQL server started.');
