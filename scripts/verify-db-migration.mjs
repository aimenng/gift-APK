// 在真实 PostgreSQL 上执行 backend/supabase/schema.sql + 全部 migration_*.sql，
// 并断言表结构、约束、外键级联与「迁移可重复执行」。
//
// 为什么需要这个脚本：单元/集成测试用的是内存版 PostgREST 模拟层，SQL 本身
// 从未进过真实数据库。CHECK / UNIQUE / ON DELETE CASCADE 写错的话，线上才会炸。
//
// 用法：npm run verify:sql
// 依赖 devDependency embedded-postgres（首次会准备一个本地 PG 实例，不需要 Docker）。
import { readFileSync, readdirSync, rmSync, mkdtempSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// 运行时按需安装到 .cache/pg-runtime，不进 package.json / package-lock.json。
// 原因：embedded-postgres 会按平台挂一堆 optionalDependencies，npm 会把
// 非本机的（darwin-*）写成 "version": null 的条目，Linux 上 npm ci 直接报
// 「Invalid Version:」——用一个 devDependency 换整条 CI 链路不值得。
const RUNTIME_PACKAGES = [`embedded-postgres@19.0.0-beta.20`, `pg@8`];
const runtimeDir = () => join(ROOT, `.cache`, `pg-runtime`);

function loadRuntime() {
  const RUNTIME_DIR = runtimeDir();
  const installed = join(RUNTIME_DIR, `node_modules`, `embedded-postgres`, `package.json`);
  if (!existsSync(installed)) {
    console.log(`首次运行：准备 PostgreSQL 运行时（约 110MB，缓存到 .cache/pg-runtime）…`);
    const npmArgs = [`install`, `--prefix`, RUNTIME_DIR, `--no-audit`, `--no-fund`, `--loglevel=error`, ...RUNTIME_PACKAGES];
    const npmCli = process.env.npm_execpath;
    try {
      if (npmCli && npmCli.endsWith(`npm-cli.js`)) {
        // 用 node 直接跑 npm-cli：Windows 上走 shell 会把带空格的路径拆成多个参数。
        execFileSync(process.execPath, [npmCli, ...npmArgs], { stdio: `inherit`, cwd: ROOT });
      } else {
        execFileSync(`npm`, npmArgs, { stdio: `inherit`, cwd: ROOT, shell: true });
      }
    } catch (error) {
      console.error(`\n准备 PostgreSQL 运行时失败：${error.message}`);
      console.error(`请手动执行：npm install --prefix "${RUNTIME_DIR}" ${RUNTIME_PACKAGES.join(` `)}`);
      process.exit(1);
    }
  }
  const runtimeRequire = createRequire(join(RUNTIME_DIR, `package.json`));
  const embedded = runtimeRequire(`embedded-postgres`);
  return {
    EmbeddedPostgres: embedded.default || embedded,
    Client: runtimeRequire(`pg`).Client,
  };
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SUPABASE_DIR = join(ROOT, 'backend', 'supabase');
const SCHEMA_SQL = readFileSync(join(SUPABASE_DIR, 'schema.sql'), 'utf8');
const MIGRATION_FILES = readdirSync(SUPABASE_DIR)
  .filter((name) => /^migration_.*\.sql$/.test(name))
  .sort();

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

async function expectError(client, sql, params, expectedCode, name) {
  try {
    await client.query(sql, params);
    check(name, false, `未报错（期望 ${expectedCode}）`);
  } catch (error) {
    check(name, error.code === expectedCode, `${error.code || 'no-code'} ${String(error.message).split('\n')[0].slice(0, 90)}`);
  }
}

const PORT = 55432;

async function main() {
  const { EmbeddedPostgres, Client } = loadRuntime();
  const databaseDir = mkdtempSync(join(tmpdir(), 'gifts-pg-'));
  const server = new EmbeddedPostgres({
    databaseDir,
    user: 'postgres',
    password: 'postgres',
    port: PORT,
    persistent: false,
    onLog: () => {},
  });

  let client;
  try {
    await server.initialise();
    await server.start();
    await server.createDatabase('gifts_test');
    client = new Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: 'gifts_test' });
    await client.connect();
    const { rows } = await client.query('select version()');
    console.log(`Postgres: ${String(rows[0].version).split(' on ')[0]}`);
    console.log(`Migrations: ${MIGRATION_FILES.join(', ') || '(none)'}\n`);

    await client.query(SCHEMA_SQL);
    check('schema.sql 在真实 Postgres 上执行成功', true);

    // Supabase 里 anon / authenticated / service_role 是平台内置角色，
    // 而 migration_20260211_rls_policies_lockdown.sql 会对它们 create policy。
    // 原生 Postgres 没有这几个角色，先按 Supabase 的语义补上，才能验证真实迁移序列。
    await client.query(`
      do $$
      begin
        if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon noinherit; end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated noinherit; end if;
        if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role noinherit bypassrls; end if;
      end $$;
    `);

    const baseTables = ['users', 'user_settings', 'memories', 'events', 'focus_stats', 'focus_timer_state', 'period_tracker_entries', 'email_verifications', 'binding_requests', 'schema_migrations'];
    const tableNames = async () =>
      (await client.query(`select table_name from information_schema.tables where table_schema='public'`)).rows.map((r) => r.table_name);
    let names = await tableNames();
    check('schema.sql 建出全部基础表', baseTables.every((t) => names.includes(t)), `${names.length} 张表`);

    for (const file of MIGRATION_FILES) {
      await client.query(readFileSync(join(SUPABASE_DIR, file), 'utf8'));
      check(`${file} 在真实 Postgres 上执行成功`, true);
    }

    names = await tableNames();
    const coupleTables = ['diary_entries', 'wishes', 'daily_mood_entries', 'thumbkiss_sessions'];
    check('情侣功能相关表齐备', coupleTables.every((t) => names.includes(t)), coupleTables.filter((t) => !names.includes(t)).join(',') || '4 张');

    if (names.includes('user_settings')) {
      const col = await client.query(
        `select data_type, is_nullable, column_default from information_schema.columns
         where table_schema='public' and table_name='user_settings' and column_name='fuzzy_health_mode'`,
      );
      const fuzzy = col.rows[0] || {};
      check(
        'user_settings.fuzzy_health_mode 为 not null boolean default false',
        fuzzy.data_type === 'boolean' && fuzzy.is_nullable === 'NO' && String(fuzzy.column_default) === 'false',
        JSON.stringify(fuzzy),
      );
    }

    if (coupleTables.every((t) => names.includes(t))) {
      const a = (await client.query(`insert into public.users (email, password_hash, name, gender) values ('a@example.com','hash','阿岚','female') returning id`)).rows[0].id;
      const b = (await client.query(`insert into public.users (email, password_hash, name, gender) values ('b@example.com','hash','小北','male') returning id`)).rows[0].id;
      check('users 插入正常（uuid 默认值生效）', Boolean(a && b));

      await client.query(`update public.users set partner_id=$1 where id=$2`, [b, a]);
      check('partner_id 可绑定伴侣', (await client.query(`select partner_id from public.users where id=$1`, [a])).rows[0].partner_id === b);

      const diary = (await client.query(`insert into public.diary_entries (user_id, content) values ($1,'今天一起做了番茄牛腩') returning is_private, entry_date`, [a])).rows[0];
      check('diary_entries.is_private 默认 true', diary.is_private === true);
      check('diary_entries.entry_date 默认 current_date', Boolean(diary.entry_date));
      await expectError(client, `insert into public.diary_entries (user_id) values ($1)`, [a], '23502', 'diary_entries.content 缺失时被拒（not null）');

      check('wishes.completed 默认 false', (await client.query(`insert into public.wishes (user_id, title) values ($1,'去看海') returning completed`, [a])).rows[0].completed === false);

      await client.query(`insert into public.daily_mood_entries (user_id, mood, note, entry_date) values ($1,'sad','肚子有点疼','2026-12-07')`, [a]);
      check('daily_mood_entries 接受 sad', true);
      await expectError(client, `insert into public.daily_mood_entries (user_id, mood, entry_date) values ($1,'care_needed','2026-12-08')`, [a], '23514', "mood 写入脱敏值 'care_needed' 被 CHECK 挡住（脱敏只发生在 API 层）");
      await expectError(client, `insert into public.daily_mood_entries (user_id, mood, entry_date) values ($1,'happy','2026-12-07')`, [a], '23505', '同一天重复记录被 unique(user_id, entry_date) 挡住');
      const upsert = await client.query(
        `insert into public.daily_mood_entries (user_id, mood, entry_date) values ($1,'calm','2026-12-07')
         on conflict (user_id, entry_date) do update set mood=excluded.mood returning mood`,
        [a],
      );
      check('on conflict (user_id, entry_date) upsert 生效', upsert.rows[0].mood === 'calm');

      const kiss = (
        await client.query(
          `insert into public.thumbkiss_sessions (initiator_id, receiver_id) values ($1,$2)
           returning status, (extract(epoch from (expires_at - created_at)))::int as ttl`,
          [a, b],
        )
      ).rows[0];
      check('thumbkiss.status 默认 pending', kiss.status === 'pending');
      check('thumbkiss.expires_at 默认 30 秒后', kiss.ttl === 30, `ttl=${kiss.ttl}s`);
      await expectError(client, `insert into public.thumbkiss_sessions (initiator_id, receiver_id, status) values ($1,$2,'nope')`, [a, b], '23514', 'thumbkiss.status 非法值被 CHECK 挡住');

      for (const file of MIGRATION_FILES) {
        await client.query(readFileSync(join(SUPABASE_DIR, file), 'utf8'));
      }
      await client.query(SCHEMA_SQL);
      const ledger = await client.query(`select count(*)::int as n from public.schema_migrations where version='20261207_couple_features'`);
      check('schema + 全部 migration 重复执行不报错，ledger 不重复', ledger.rows[0].n <= 1, `ledger=${ledger.rows[0].n}`);

      const countSql = `select
        (select count(*)::int from public.diary_entries where user_id=$1) as d,
        (select count(*)::int from public.wishes where user_id=$1) as w,
        (select count(*)::int from public.daily_mood_entries where user_id=$1) as m,
        (select count(*)::int from public.thumbkiss_sessions where initiator_id=$1) as t`;
      const before = (await client.query(countSql, [a])).rows[0];
      await client.query(`delete from public.users where id=$1`, [a]);
      const after = (await client.query(countSql, [a])).rows[0];
      check(
        '删除用户级联清掉日记/愿望/心情/拇指会话',
        Object.values(before).every((n) => n > 0) && Object.values(after).every((n) => n === 0),
        `${JSON.stringify(before)} → ${JSON.stringify(after)}`,
      );
      check('删除伴侣后 partner_id 置 null（on delete set null）', (await client.query(`select partner_id from public.users where id=$1`, [b])).rows[0].partner_id === null);

      const rls = await client.query(`select relname, relrowsecurity from pg_class where relname = any($1) order by relname`, [coupleTables]);
      check('情侣功能表都开启了 RLS', rls.rows.length === coupleTables.length && rls.rows.every((r) => r.relrowsecurity === true), rls.rows.map((r) => `${r.relname}=${r.relrowsecurity}`).join(' '));
    }

    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    if (failed.length) {
      console.log(failed.map((f) => `  ✗ ${f.name} (${f.detail})`).join('\n'));
      process.exitCode = 1;
    }
  } finally {
    try {
      if (client) await client.end();
    } catch {}
    try {
      await server.stop();
    } catch {}
    rmSync(databaseDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('FATAL', error);
  process.exitCode = 1;
});