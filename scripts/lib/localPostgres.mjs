// Own the native PG lifecycle instead of the wrapper's global beforeExit hook.
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, execFileSync } from 'node:child_process';
import { availablePort } from './availablePort.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const withLocalPostgres = async (run) => {
  const runtime = join(root, '.cache/pg-runtime-17.6');
  if (!existsSync(join(runtime, 'node_modules/embedded-postgres/package.json'))) {
    const args = ['install', '--prefix', runtime, '--no-audit', '--no-fund', 'embedded-postgres@17.6.0-beta.15', 'pg@8'];
    if (process.env.npm_execpath?.endsWith('npm-cli.js')) {
      execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: root, stdio: 'inherit' });
    } else execFileSync('npm', args, { cwd: root, stdio: 'inherit', shell: true });
  }
  const require = createRequire(join(runtime, 'package.json'));
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const binary = require(`@embedded-postgres/${platform}-${process.arch}`);
  const { Client } = require('pg');
  const port = await availablePort();
  const dir = mkdtempSync(join(tmpdir(), 'gifts-pg-behavior-'));
  const log = join(dir, 'server.log');
  const data = join(dir, 'data');
  const clients = [];
  const native = (exe, args) => {
    const result = spawnSync(exe, args, { stdio: 'ignore', timeout: 30_000, env: { ...process.env, LC_ALL: 'C' } });
    if (result.error || result.signal || result.status !== 0) {
      throw new Error(`Postgres native command failed: ${exe} (status ${result.status}, ${result.error?.message || result.signal || ''})`);
    }
  };
  const connect = async () => {
    const client = new Client({ host: '127.0.0.1', port, user: 'postgres', database: 'postgres', connectionTimeoutMillis: 10_000 });
    clients.push(client);
    await client.connect();
    return client;
  };
  const watchdog = setTimeout(() => { console.error('Local Postgres test exceeded 120s'); process.exit(1); }, 120_000);
  try {
    // Trust is scoped to disposable, synthetic test data on loopback only.
    native(binary.initdb, ['-D', data, '-U', 'postgres', '-A', 'trust', '--encoding=UTF8', '--locale=C']);
    native(binary.pg_ctl, ['-D', data, '-l', log, '-w', '-t', '20', '-o', `-h 127.0.0.1 -p ${port}`, 'start']);
    const client = await connect();
    const { rows } = await client.query('SHOW server_version');
    if (!String(rows[0].server_version).startsWith('17.6')) throw new Error('Expected the pinned PostgreSQL 17.6 test runtime');
    console.log(`LOCAL_POSTGRES_VERSION ${rows[0].server_version}`);
    return await run(client, connect);
  } catch (error) {
    if (existsSync(log)) console.error(readFileSync(log, 'utf8').slice(-8000));
    throw error;
  } finally {
    try {
      await Promise.all(clients.map((client) => client.end().catch(() => {})));
      if (existsSync(join(data, 'postmaster.pid'))) native(binary.pg_ctl, ['-D', data, '-m', 'immediate', '-w', '-t', '20', 'stop']);
      rmSync(dir, { recursive: true, force: true });
    } finally { clearTimeout(watchdog); }
  }
};
