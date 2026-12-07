// 读原始项目里的 backend/.env，做一次只读探测：Supabase 连接是否可用、有哪些表。
// 用法：node scripts/probe-supabase.cjs [envPath]
//
// 这是排查「密钥对不对 / 项目还活着吗」的第一站。它只读、不改数据，也不会打印密钥。
// 如果这里直接 FATAL，先分辨是「网络」还是「项目没了」：
//   nslookup <host>            → NXDOMAIN 说明该项目已被删除（密钥再对也连不上）
//   curl -I https://<host>     → 有 DNS 但连不上，才是网络/代理问题
const fs = require('fs');

const envPath = process.argv[2] || 'backend/.env';
const raw = fs.readFileSync(envPath, 'utf8');
const env = {};
for (const line of raw.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eq = trimmed.indexOf('=');
  if (eq < 0) continue;
  env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
}

const base = env.SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !key) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 缺失');
  process.exit(2);
}

const headers = { apikey: key, Authorization: `Bearer ${key}` };

async function main() {
  const rootRes = await fetch(`${base}/rest/v1/`, { headers });
  console.log('openapi status', rootRes.status);
  const spec = await rootRes.json();
  const tables = Object.keys(spec.definitions || {}).sort();
  console.log('tables(' + tables.length + '):', tables.join(', '));

  for (const table of ['users', 'memories', 'diary_entries', 'wishes', 'daily_mood_entries', 'thumbkiss_sessions', 'user_settings']) {
    const res = await fetch(`${base}/rest/v1/${table}?select=*&limit=1`, {
      headers: { ...headers, Prefer: 'count=exact' },
    });
    const count = res.headers.get('content-range');
    let body = '';
    if (!res.ok) body = (await res.text()).slice(0, 160);
    console.log(`  ${table}: ${res.status} count=${count || '-'}${body ? ' body=' + body : ''}`);
  }
}

main().catch((error) => {
  console.error('FATAL', error.message);
  console.error('提示：如果是 fetch failed，先 nslookup 一下主机名——NXDOMAIN 表示这个 Supabase 项目已经不存在了。');
  process.exit(1);
});
