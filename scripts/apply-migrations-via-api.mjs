#!/usr/bin/env node
// 用 Supabase Management API 应用 backend/supabase 下尚未记录的 migration。
//
// 为什么不用 scripts/apply-supabase-migrations.sh：
//   那个脚本需要数据库连接串（含密码），而项目密码不在本机任何配置文件里；
//   Supabase 的 PAT（SUPABASE_ACCESS_TOKEN）走 Management API 的
//   POST /v1/projects/{ref}/database/query 就能执行任意 SQL，且不暴露密码。
//
// 用法：
//   node scripts/apply-migrations-via-api.mjs list
//   node scripts/apply-migrations-via-api.mjs apply
//   node scripts/apply-migrations-via-api.mjs apply --dry-run
//
// 语义与 shell 版一致：文件名即顺序；一个文件一个会话，失败即中止、不写账本；
// 全部成功最后 notify pgrst reload schema。

import fs from 'node:fs';
import path from 'node:path';
import { ensureProxyBridge } from './lib/proxyBridge.mjs';

await ensureProxyBridge();

const MODE = process.argv[2] || 'list';
const DRY = process.argv.includes('--dry-run');
const MIGRATION_DIR = 'backend/supabase';

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l && !l.trimStart().startsWith('#') && l.includes('='))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
      }),
  );
}

const env = { ...readEnvFile('.secrets/platform.env'), ...process.env };
const TOKEN = env.SUPABASE_ACCESS_TOKEN;
const REF = env.SUPABASE_PROJECT_REF || 'wkfsvormfgpkxzzsrubv';

if (!TOKEN) {
  console.error('缺少 SUPABASE_ACCESS_TOKEN（放 .secrets/platform.env 或环境变量）');
  process.exit(2);
}
if (!['list', 'apply'].includes(MODE)) {
  console.error(`未知模式：${MODE}（可用：list / apply）`);
  process.exit(2);
}

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await r.text();
  if (!r.ok) {
    const err = new Error(`HTTP ${r.status}: ${text.slice(0, 600)}`);
    err.status = r.status;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const files = fs
  .readdirSync(MIGRATION_DIR)
  .filter((f) => /^migration_.*\.sql$/.test(f))
  .sort();

if (!files.length) {
  console.error(`目录里没有任何 migration_*.sql：${MIGRATION_DIR}`);
  process.exit(1);
}

await sql(`create table if not exists public.schema_migrations (
  version text primary key,
  applied_at timestamptz not null default timezone('utc', now())
);
alter table public.schema_migrations enable row level security;`);

const appliedRows = await sql('select version from public.schema_migrations order by version');
const applied = new Set((Array.isArray(appliedRows) ? appliedRows : []).map((r) => r.version));
const pending = files.filter((f) => !applied.has(f));

console.log(`项目：${REF}`);
console.log(`migration 目录：${MIGRATION_DIR}`);
console.log(`已应用：${applied.size} 个 / 总文件：${files.length} 个`);

if (!pending.length) {
  console.log('待执行：无，数据库已是最新。');
  process.exit(0);
}

console.log(`待执行：${pending.length} 个`);
for (const f of pending) console.log(`  - ${f}`);

if (MODE === 'list') {
  console.log('\n确认无误后运行：node scripts/apply-migrations-via-api.mjs apply');
  process.exit(0);
}

if (DRY) {
  console.log('\n--dry-run：不执行。');
  process.exit(0);
}

for (const f of pending) {
  const body = fs.readFileSync(path.join(MIGRATION_DIR, f), 'utf8');
  process.stdout.write(`──> ${f} … `);
  try {
    await sql(body);
  } catch (e) {
    console.log('失败');
    console.error(e.message);
    process.exit(1);
  }
  await sql(`insert into public.schema_migrations (version) values ('${f.replace(/'/g, "''")}') on conflict (version) do nothing;`);
  console.log('ok');
}

await sql("notify pgrst, 'reload schema'");
console.log(`\n全部完成（${pending.length} 个文件）。`);
