import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Client } from 'pg';
import { postgresTlsOptions } from './postgresTls.mjs';
import { migrationBody, migrationTransaction, pendingMigrations, readMigrationLedger, manifestHash, validateMigrationTarget, validateDatabaseUrl } from './migrationPlan.mjs';

// Must match the real public tables created by schema.sql and the migration files:
// countData() uses this list to prove migrations left row counts unchanged, so a
// wrong name silently excludes that table from the receipt's before/after counts.
export const DATA_TABLES = ['users', 'user_settings', 'memories', 'events', 'binding_requests', 'notifications', 'email_verifications', 'focus_stats', 'focus_timer_state', 'period_tracker_entries', 'diary_entries', 'wishes', 'daily_mood_entries', 'thumbkiss_sessions', 'push_subscriptions'];

export const runMigrationCli = async ({ transport: defaultTransport = 'postgres', argv = process.argv.slice(2), adapterFactory } = {}) => {
  let close = async () => {};
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
      transport: { type: 'string', default: defaultTransport }, directory: { type: 'string', default: 'backend/supabase' },
      'dry-run': { type: 'boolean', default: false }, 'initialize-preview': { type: 'boolean', default: false },
      receipt: { type: 'string' },
    } });
    if (positionals.length > 1) throw new Error('Expected one mode: list, apply or bootstrap');
    const mode = positionals[0] || 'list';
    const target = process.env.MIGRATION_TARGET;
    const projectRef = process.env.SUPABASE_PROJECT_REF;
    const dryRun = values['dry-run'];
    const bootstrapThrough = process.env.BOOTSTRAP_THROUGH;
    validateMigrationTarget({ target, projectRef, mode, dryRun, confirmation: process.env.CONFIRM_PROJECT_REF, bootstrapThrough });
    const initialize = values['initialize-preview'] || process.env.MIGRATION_INITIALIZE_PREVIEW === 'true';
    if (initialize && target !== 'preview') throw new Error('Schema initialization is preview-only');
    if (mode === 'apply' && !dryRun && values.receipt && fs.existsSync(values.receipt)) throw new Error('Receipt already exists; choose a new evidence path before applying migrations');
    const migrations = fs.readdirSync(values.directory).filter((file) => /^migration_.*\.sql$/.test(file)).sort()
      .map((file) => ({ file, sql: fs.readFileSync(path.join(values.directory, file), 'utf8') }));
    if (!migrations.length) throw new Error('No migration files found');
    // Validate every transaction envelope before connecting or writing anything.
    for (const migration of migrations) migrationTransaction(migration.file, migration.sql);
    if (mode === 'bootstrap' && !migrations.some((migration) => migration.file === bootstrapThrough)) throw new Error('BOOTSTRAP_THROUGH must be an existing exact filename');

    let query;
    // Test seam: the CLI path and target validation are unchanged; tests supply a real disposable PG connection.
    if (adapterFactory) {
      const adapter = await adapterFactory({ target, projectRef, mode, readOnly: mode === 'list' || dryRun });
      query = adapter.query;
      close = adapter.close;
    } else if (values.transport === 'postgres') {
      if (!process.env.SUPABASE_DB_URL) throw new Error('Set SUPABASE_DB_URL for the selected environment');
      const url = validateDatabaseUrl(process.env.SUPABASE_DB_URL, projectRef);
      const client = new Client({ ...postgresTlsOptions(url.toString()), connectionTimeoutMillis: 15_000,
        statement_timeout: 120_000, application_name: 'gift-APK-migrations',
        ...(mode === 'list' || dryRun ? { options: '-c default_transaction_read_only=on' } : {}) });
      close = () => client.end();
      await client.connect();
      query = async (sql) => {
        const result = await client.query(sql);
        return Array.isArray(result) ? (result.findLast((item) => item.command === 'SELECT')?.rows || []) : result.rows;
      };
    } else if (values.transport === 'api') {
      if (!process.env.SUPABASE_ACCESS_TOKEN) throw new Error('Set SUPABASE_ACCESS_TOKEN explicitly; there is no implicit local credential-file fallback');
      const { ensureProxyBridge } = await import('./proxyBridge.mjs');
      await ensureProxyBridge();
      query = async (sql) => {
        // No retry for writes: the server may have committed even if its response was lost.
        const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
          method: 'POST', headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: sql }), signal: AbortSignal.timeout(120_000),
        });
        if (!response.ok) throw new Error(`Supabase database query failed (HTTP ${response.status}); inspect the selected project's logs`);
        const result = await response.json();
        if (!Array.isArray(result)) throw new Error('Unexpected Supabase query response');
        return result;
      };
    } else throw new Error('Transport must be postgres or api');

    const ledger = await readMigrationLedger(query);
    const pending = pendingMigrations(migrations.map((migration) => migration.file), ledger.versions);
    console.log(`Target: ${target} / ${projectRef}; ledger: ${ledger.exists ? 'present' : 'absent'}; pending: ${pending.length}/${migrations.length}`);
    for (const file of pending) console.log('  ' + file);
    if (mode === 'list' || dryRun) {
      console.log('READ_ONLY_COMPLETE: no schema, data or ledger changes');
      return;
    }
    const countData = async () => {
      const tables = await query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename IN (${DATA_TABLES.map((name) => "'" + name + "'").join(',')}) ORDER BY tablename`);
      const counts = {};
      for (const { tablename } of tables) counts[tablename] = Number((await query(`SELECT count(*)::text AS count FROM public."${tablename}"`))[0].count);
      return counts;
    };
    const before = await countData();
    const hasUsers = (await query("SELECT to_regclass('public.users')::text AS users"))[0]?.users;
    if (!hasUsers && mode === 'apply') {
      if (!initialize) throw new Error('Empty database: initialize a dedicated preview explicitly with --initialize-preview');
      const schema = fs.readFileSync(path.join(values.directory, 'schema.sql'), 'utf8');
      await query('BEGIN;\n' + migrationBody(schema) + '\nCOMMIT;');
      console.log('PREVIEW_SCHEMA_INITIALIZED');
    }
    const selected = mode === 'bootstrap'
      ? migrations.filter((migration) => migration.file <= bootstrapThrough && pending.includes(migration.file))
      : migrations.filter((migration) => pending.includes(migration.file));
    for (const migration of selected) {
      await query(migrationTransaction(migration.file, migration.sql, { recordOnly: mode === 'bootstrap' }));
      console.log(`${mode === 'bootstrap' ? 'RECORDED_BASELINE' : 'APPLIED'} ${migration.file}`);
    }
    const remaining = pendingMigrations(migrations.map((migration) => migration.file), (await readMigrationLedger(query)).versions);
    const after = await countData();
    for (const [table, count] of Object.entries(before)) if (after[table] !== count) throw new Error(`Row count changed for ${table}; inspect the committed migration before continuing`);
    if (mode === 'bootstrap') {
      console.log(`BASELINE_RECORDED through=${bootstrapThrough}; remaining=${remaining.length}. This is not proof of applied SQL.`);
      return;
    }
    if (remaining.length) throw new Error('Migration ledger still has pending files');
    const checks = await query(`SELECT
      has_function_privilege('service_role', 'public.respond_binding_request(uuid,uuid,text)', 'EXECUTE') AS service_respond,
      has_function_privilege('service_role', 'public.disconnect_binding(uuid,uuid)', 'EXECUTE') AS service_disconnect,
      has_function_privilege('anon', 'public.respond_binding_request(uuid,uuid,text)', 'EXECUTE') AS anon_respond,
      has_function_privilege('anon', 'public.disconnect_binding(uuid,uuid)', 'EXECUTE') AS anon_disconnect,
      has_function_privilege('authenticated', 'public.respond_binding_request(uuid,uuid,text)', 'EXECUTE') AS authenticated_respond,
      has_function_privilege('authenticated', 'public.disconnect_binding(uuid,uuid)', 'EXECUTE') AS authenticated_disconnect,
      current_setting('server_version') AS server_version`);
    const check = checks[0];
    if (!check?.service_respond || !check.service_disconnect || check.anon_respond || check.anon_disconnect || check.authenticated_respond || check.authenticated_disconnect) throw new Error('RPC role checks failed');
    const receipt = { version: 1, target, projectRef, source: process.env.GITHUB_ACTIONS === 'true' ? 'github-actions' : 'local',
      commit: process.env.GITHUB_SHA || null, runId: process.env.GITHUB_RUN_ID || null, checkedAt: new Date().toISOString(),
      manifestSha256: manifestHash(migrations), pending: remaining, serverVersion: check.server_version,
      checks: { ledgerComplete: true, existingRowCountsUnchanged: true, rpcPrivileges: true }, countsBefore: before, countsAfter: after };
    if (values.receipt) {
      fs.mkdirSync(path.dirname(values.receipt), { recursive: true });
      fs.writeFileSync(values.receipt, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    }
    console.log(`MIGRATION_COMPLETE target=${target} pending=0 row_counts=unchanged rpc_privileges=passed`);
  } catch (error) {
    let message = error instanceof Error ? error.message : String(error);
    for (const value of [process.env.SUPABASE_DB_URL, process.env.SUPABASE_ACCESS_TOKEN]) if (value) message = message.replaceAll(value, '[redacted]');
    console.error(message);
    process.exitCode = 1;
  } finally { await close(); }
};
