// Execute every existing schema/migration assertion on disposable real PostgreSQL.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withLocalPostgres } from './lib/localPostgres.mjs';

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

async function main() {
  await withLocalPostgres(async (client) => {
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
    if (results.length === 0) throw new Error('SQL verification executed zero assertions');
    console.log(`\n${results.length - failed.length}/${results.length} passed`);
    console.log(`SQL_VERIFICATION_COMPLETE checks=${results.length} failed=${failed.length}`);
    if (failed.length) {
      console.log(failed.map((f) => `  ✗ ${f.name} (${f.detail})`).join('\n'));
      process.exitCode = 1;
    }
  });
}
try { await main(); } catch (error) { console.error('FATAL', error); process.exitCode = 1; }
