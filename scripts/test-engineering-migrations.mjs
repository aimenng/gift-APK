// Deterministic migration control tests on disposable PostgreSQL 17.6. No external projects or secrets.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runMigrationCli, DATA_TABLES } from './lib/migrationCli.mjs';
import { withLocalPostgres } from './lib/localPostgres.mjs';
import { Client } from 'pg';
import { X509Certificate } from 'node:crypto';
import { postgresTlsOptions, SUPABASE_CA_FINGERPRINT } from './lib/postgresTls.mjs';
import { PRODUCTION_PROJECT_REF, migrationVersion, pendingMigrations, migrationBody, migrationTransaction, readMigrationLedger, validateMigrationTarget, validateDatabaseUrl } from './lib/migrationPlan.mjs';
let passed = 0; let failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`PASS ${name}`); } catch (error) { failed++; console.error(`FAIL ${name}: ${error.stack}`); } };
// URL-only fixtures inspect identity/TLS options; they never authenticate and need no password.
await test('Supabase connections trust the pinned public CA and retain hostname verification', async () => {
  for (const host of ['db.previewproject.supabase.co', 'aws-0-ap-south-1.pooler.supabase.com']) {
    const options = postgresTlsOptions(`postgres://postgres.previewproject@${host}:5432/postgres?sslmode=verify-full`);
    assert.equal(options.ssl.rejectUnauthorized, true);
    assert.equal(options.ssl.checkServerIdentity, undefined, 'use the default hostname verifier');
    const certificate = new X509Certificate(options.ssl.ca.at(-1));
    assert.equal(certificate.ca, true);
    assert.equal(certificate.fingerprint256, SUPABASE_CA_FINGERPRINT);
    assert.ok(Date.parse(certificate.validTo) > Date.now());
  }
});
await test('connection URI TLS overrides cannot replace strict options in the actual pg parser', async () => {
  const options = postgresTlsOptions('postgres://postgres.previewproject@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?ssl=false&sslmode=disable&sslrootcert=other.pem&sslcert=client.pem&sslkey=key.pem&uselibpqcompat=true&application_name=tls-test');
  assert.deepEqual([...new URL(options.connectionString).searchParams.keys()], ['application_name']);
  const parameters = new Client(options).connectionParameters;
  assert.equal(parameters.ssl.rejectUnauthorized, true);
  assert.deepEqual(parameters.ssl.ca, options.ssl.ca);
  assert.equal(parameters.application_name, 'tls-test');
});
await test('the provider CA is scoped to Supabase hosts rather than unrelated or lookalike domains', async () => {
  for (const host of ['database.example.test', 'aws-0.pooler.supabase.com.example.test']) {
    const options = postgresTlsOptions(`postgres://postgres@${host}/postgres`);
    assert.deepEqual(options.ssl, { rejectUnauthorized: true });
  }
  assert.throws(() => postgresTlsOptions('https://database.example.test'), /PostgreSQL/);
});
await withLocalPostgres(async (client, connect) => {
  const query = async (sql) => (await client.query(sql)).rows;
  const apply = (file, sql, options) => client.query(migrationTransaction(file, sql, options));
  await test('list on an empty database issues only SELECT and creates no ledger', async () => {
    const queries = [];
    assert.deepEqual(await readMigrationLedger(async (sql) => { queries.push(sql); return query(sql); }), { exists: false, versions: [] });
    assert.ok(queries.every((sql) => sql.startsWith('SELECT ')));
    assert.equal((await query("SELECT to_regclass('public.schema_migrations') AS ledger"))[0].ledger, null);
  });
  await test('legacy full filenames and canonical ledger IDs identify the same migration', async () => {
    const files = ['migration_a.sql', 'migration_b.sql', 'migration_c.sql'];
    assert.equal(migrationVersion(files[0]), 'a');
    assert.deepEqual(pendingMigrations(files, ['migration_a.sql', 'b']), ['migration_c.sql']);
    assert.throws(() => migrationVersion("migration_x';drop.sql"));
  });
  await test('payload, DDL and canonical ledger commit as one transaction', async () => {
    await apply('migration_success.sql', 'BEGIN; CREATE TABLE public.release_data(id integer PRIMARY KEY); INSERT INTO public.release_data VALUES(1); COMMIT;');
    assert.equal((await query('SELECT count(*)::int AS n FROM public.release_data'))[0].n, 1);
    assert.deepEqual((await readMigrationLedger(query)).versions, ['success']);
  });
  await test('failure halfway through a migration rolls back DDL, data and ledger', async () => {
    await assert.rejects(() => apply('migration_broken.sql', "CREATE TABLE public.should_rollback(id integer); INSERT INTO public.release_data VALUES(2); SELECT 1 / 0;"));
    await client.query('ROLLBACK');
    assert.equal((await query("SELECT to_regclass('public.should_rollback') AS t"))[0].t, null);
    assert.equal((await query('SELECT count(*)::int AS n FROM public.release_data'))[0].n, 1);
    assert.equal((await readMigrationLedger(query)).versions.includes('broken'), false);
  });
  await test('a failed ledger insert rolls back an otherwise successful payload', async () => {
    await query("CREATE FUNCTION reject_test_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF new.version = 'ledger_failure' THEN RAISE EXCEPTION 'synthetic ledger failure'; END IF; RETURN new; END $$; CREATE TRIGGER reject_test_ledger BEFORE INSERT ON public.schema_migrations FOR EACH ROW EXECUTE FUNCTION reject_test_ledger();");
    await assert.rejects(() => apply('migration_ledger_failure.sql', 'CREATE TABLE public.ledger_payload(id integer);'));
    await client.query('ROLLBACK');
    assert.equal((await query("SELECT to_regclass('public.ledger_payload') AS t"))[0].t, null);
    await query('DROP TRIGGER reject_test_ledger ON public.schema_migrations; DROP FUNCTION reject_test_ledger();');
  });
  await test('replay and two concurrent callers execute a non-idempotent payload exactly once', async () => {
    const other = await connect(); const file = 'migration_concurrent.sql';
    const sql = 'INSERT INTO public.release_data VALUES(3);';
    const results = await Promise.allSettled([apply(file, sql), other.query(migrationTransaction(file, sql))]);
    assert.ok(results.every((result) => result.status === 'fulfilled'));
    await apply(file, sql);
    assert.equal((await query('SELECT count(*)::int AS n FROM public.release_data WHERE id=3'))[0].n, 1);
  });
  await test('an existing legacy filename ledger prevents replay after normalization', async () => {
    await query("INSERT INTO public.schema_migrations(version) VALUES('migration_legacy.sql')");
    await apply('migration_legacy.sql', "SELECT 1/0;");
    assert.deepEqual(pendingMigrations(['migration_legacy.sql'], (await readMigrationLedger(query)).versions), []);
  });
  await test('SQL scanner distinguishes transaction statements from comments and function strings', async () => {
    const sql = "/* COMMIT; /* BEGIN; */ */ BEGIN; DO $$ BEGIN PERFORM ';COMMIT;'; END $$; SELECT '\\'; -- COMMIT;\nCOMMIT;";
    const body = migrationBody(sql);
    assert.ok(body.includes('DO $$ BEGIN'));
    assert.ok(body.includes("SELECT '\\'"));
    await apply('migration_lexical.sql', sql);
    assert.throws(() => migrationBody('BEGIN; CREATE TABLE x(id int);'), /transaction/);
    assert.throws(() => migrationBody('CREATE INDEX CONCURRENTLY x ON y(z);'), /non-transactional/);
  });
  await test('all checked-in migration files support the transactional envelope', async () => {
    for (const file of fs.readdirSync('backend/supabase').filter((name) => /^migration_.*\.sql$/.test(name))) {
      assert.doesNotThrow(() => migrationTransaction(file, fs.readFileSync('backend/supabase/' + file, 'utf8')), file);
    }
  });
  await test('explicit preview target never accepts the production project or missing target', async () => {
    assert.throws(() => validateMigrationTarget({ target: 'preview', projectRef: PRODUCTION_PROJECT_REF, mode: 'list' }), /production/);
    assert.throws(() => validateMigrationTarget({ projectRef: PRODUCTION_PROJECT_REF, mode: 'list' }), /MIGRATION_TARGET/);
    assert.throws(() => validateMigrationTarget({ target: 'production', projectRef: 'differentproject', mode: 'apply', confirmation: 'differentproject' }), /does not match/);
  });
  await test('writes require exact confirmation while list and dry-run stay read-only', async () => {
    const target = { target: 'preview', projectRef: 'previewproject', mode: 'apply' };
    assert.throws(() => validateMigrationTarget(target), /CONFIRM_PROJECT_REF/);
    assert.doesNotThrow(() => validateMigrationTarget({ ...target, confirmation: target.projectRef }));
    assert.doesNotThrow(() => validateMigrationTarget({ ...target, dryRun: true }));
    assert.doesNotThrow(() => validateMigrationTarget({ ...target, mode: 'list' }));
    assert.throws(() => validateMigrationTarget({ ...target, confirmation: target.projectRef, mode: 'bootstrap' }), /BOOTSTRAP_THROUGH/);
  });
  await test('database URL must identify the chosen project, not just a matching environment label', async () => {
    assert.doesNotThrow(() => validateDatabaseUrl('postgres://postgres.previewproject@aws-0.pooler.supabase.com:5432/postgres', 'previewproject'));
    assert.doesNotThrow(() => validateDatabaseUrl('postgres://postgres@db.previewproject.supabase.co:5432/postgres', 'previewproject'));
    assert.throws(() => validateDatabaseUrl(`postgres://postgres.${PRODUCTION_PROJECT_REF}@aws-0.pooler.supabase.com/postgres`, 'previewproject'), /does not match/);
    assert.throws(() => validateDatabaseUrl('postgres://postgres@unrelated.test/postgres', 'previewproject'), /does not match/);
  });
  const previousEnv = { ...process.env };
  const previousExitCode = process.exitCode;
  const adapterFactory = async () => ({ query: async (sql) => {
    const result = await client.query(sql);
    return Array.isArray(result) ? result.findLast((item) => item.command === 'SELECT')?.rows || [] : result.rows;
  }, close: async () => {} });
  const evidenceDir = fs.mkdtempSync('.cache/migration-evidence-');
  try {
    process.env.MIGRATION_TARGET = 'preview';
    process.env.SUPABASE_PROJECT_REF = PRODUCTION_PROJECT_REF;
    await test('CLI rejects a production alias before invoking any database adapter', async () => {
      let invoked = false;
      process.exitCode = undefined;
      await runMigrationCli({ argv: ['list'], adapterFactory: async () => { invoked = true; throw new Error('unexpected connection'); } });
      assert.equal(process.exitCode, 1); assert.equal(invoked, false);
      process.exitCode = undefined;
    });
    process.env.SUPABASE_PROJECT_REF = 'previewproject';
    process.env.CONFIRM_PROJECT_REF = 'previewproject';
    await test('real CLI initializes a synthetic preview, applies every repository migration and verifies RPC privileges', async () => {
      await query('CREATE ROLE anon NOINHERIT; CREATE ROLE authenticated NOINHERIT; CREATE ROLE service_role NOINHERIT BYPASSRLS;');
      process.exitCode = undefined;
      await runMigrationCli({ argv: ['apply', '--initialize-preview', '--receipt', evidenceDir + '/first.json'], adapterFactory });
      assert.notEqual(process.exitCode, 1);
      const receipt = JSON.parse(fs.readFileSync(evidenceDir + '/first.json', 'utf8'));
      assert.equal(receipt.checks.rpcPrivileges, true); assert.deepEqual(receipt.pending, []);
      assert.ok(receipt.serverVersion.startsWith('17.6'));
    });
    await test('every DATA_TABLES entry exists in the fully initialized schema', async () => {
      const tables = (await query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).map((row) => row.tablename);
      for (const table of DATA_TABLES) assert.ok(tables.includes(table), `DATA_TABLES references missing table ${table}`);
    });
    await test('real CLI replay preserves a synthetic user and produces complete current-manifest evidence', async () => {
      await query("INSERT INTO public.users(email,password_hash,invitation_code) VALUES ('preview@example.test','synthetic-hash','GIFT-TEST')");
      process.exitCode = undefined;
      await runMigrationCli({ argv: ['apply', '--receipt', evidenceDir + '/second.json'], adapterFactory });
      assert.notEqual(process.exitCode, 1);
      const receipt = JSON.parse(fs.readFileSync(evidenceDir + '/second.json', 'utf8'));
      assert.equal(receipt.countsBefore.users, 1); assert.equal(receipt.countsAfter.users, 1);
      assert.equal(receipt.manifestSha256, JSON.parse(fs.readFileSync(evidenceDir + '/first.json', 'utf8')).manifestSha256);
      let connected = false;
      await runMigrationCli({ argv: ['apply', '--receipt', evidenceDir + '/second.json'], adapterFactory: async () => { connected = true; throw new Error('unexpected connection'); } });
      assert.equal(process.exitCode, 1); assert.equal(connected, false);
      process.exitCode = undefined;
    });
  } finally {
    process.exitCode = previousExitCode;
    for (const key of ['MIGRATION_TARGET', 'SUPABASE_PROJECT_REF', 'CONFIRM_PROJECT_REF']) {
      if (previousEnv[key] === undefined) delete process.env[key]; else process.env[key] = previousEnv[key];
    }
    fs.rmSync(evidenceDir, { recursive: true, force: true });
  }
});
console.log(`Migration controls: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
