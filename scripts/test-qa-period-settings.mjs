// QA 审计：经期（period）与设置（settings）领域的日期与权限边界。
//
// 重点：这两个路由原先只用正则 assertDateString（不校验日期是否存在），
// 2026-02-30 / 2026-13-01 这类输入会直接落库或在过滤条件里静默失效。

const NODE_MAJOR = Number(process.versions.node.split('.')[0]);
const NODE_MINOR = Number(process.versions.node.split('.')[1]);
if (NODE_MAJOR < 22 || (NODE_MAJOR === 22 && NODE_MINOR < 6)) {
  console.error(`needs Node >= 22.6 (running ${process.versions.node}).`);
  process.exit(1);
}

import { promises as fsp, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMockSupabase } from './lib/mockSupabase.mjs';

const JWT_SECRET = 'integration-test-secret-not-a-real-one-0123456789';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

const mock = createMockSupabase({
  tables: {
    users: [
      {
        id: USER_A,
        name: '阿岚',
        email: 'alan@example.com',
        avatar: null,
        gender: 'female',
        partner_id: USER_B,
        token_version: 0,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: USER_B,
        name: '小北',
        email: 'beibei@example.com',
        avatar: null,
        gender: 'male',
        partner_id: USER_A,
        token_version: 0,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    user_settings: [
      { user_id: USER_A, together_date: '2025-05-24', is_connected: true, fuzzy_health_mode: false },
      { user_id: USER_B, together_date: '2025-05-24', is_connected: true, fuzzy_health_mode: false },
    ],
    period_tracker_entries: [],
  },
});

await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-qa-period-${process.pid}.env`);
await fsp.writeFile(
  envFile,
  [
    `SUPABASE_URL=${mock.url}`,
    'SUPABASE_SERVICE_ROLE_KEY=integration-test-service-role-key',
    `JWT_SECRET=${JWT_SECRET}`,
    'AUTH_UNIFORM_MIN_LATENCY_MS=0',
    'IMAGE_STORAGE_ENABLED=false',
  ].join('\n')
);
process.env.BACKEND_ENV_FILE = envFile;
process.on('exit', () => rmSync(envFile, { force: true }));

const { default: app } = await import('../backend/src/app.js');
const { signToken } = await import('../backend/src/auth.js');

const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const tokenA = signToken(USER_A, 0);
const tokenB = signToken(USER_B, 0);

let pass = 0;
let fail = 0;
const failures = [];
const check = (name, cond, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    failures.push(`${name} ${extra}`);
    console.log(`  FAIL  ${name} ${extra}`);
  }
};

const call = async (method, pathname, { token, body } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text };
    }
  }
  return { status: res.status, payload, text };
};

const get = (p, token) => call('GET', p, { token });
const patch = (p, token, body) => call('PATCH', p, { token, body });
const rows = (table) => mock.rows(table);
const brief = (r) => `${r.status} ${r.text ? r.text.slice(0, 160) : ''}`;

console.log('\n[1] 经期记录：正常路径与归一化');
{
  const created = await patch('/api/period-tracker/2026-03-01', tokenA, { isPeriod: true, flow: 'medium', mood: 'calm' });
  check('写入 -> 200', created.status === 200, brief(created));
  check('库里落了一行', rows('period_tracker_entries').length === 1, `rows=${rows('period_tracker_entries').length}`);
  check('日期原样 YYYY-MM-DD', rows('period_tracker_entries')[0]?.entry_date === '2026-03-01');

  const slashed = await patch('/api/period-tracker/2026/3/2', tokenA, { isPeriod: true });
  check('路径日期 2026/3/2 -> 404（路由只匹配单段日期）', slashed.status === 404, `got ${slashed.status}`);
  check('斜杠日期没有落库', !rows('period_tracker_entries').some((r) => r.entry_date === '2026/3/2' || r.entry_date === '2026-03-02'));

  const cleared = await patch('/api/period-tracker/2026-03-01', tokenA, {});
  check('清空 -> 200 且删除', cleared.status === 200 && cleared.payload?.entry === null, brief(cleared));
  check('库里那一行没了', !rows('period_tracker_entries').some((r) => r.entry_date === '2026-03-01'));
}

console.log('\n[2] 经期记录：不存在的日期必须 400，不能落库');
{
  const before = rows('period_tracker_entries').length;
  for (const bad of ['2026-02-30', '2026-13-01', '2026-01-32', '2026-00-10']) {
    const r = await patch(`/api/period-tracker/${bad}`, tokenA, { isPeriod: true });
    check(`${bad} -> 400`, r.status === 400, `got ${r.status}`);
  }
  const junk = await patch('/api/period-tracker/not-a-date', tokenA, { isPeriod: true });
  check('not-a-date -> 400', junk.status === 400, `got ${junk.status}`);
  check('非法日期一条都没落库', rows('period_tracker_entries').length === before, `before=${before} after=${rows('period_tracker_entries').length}`);
}

console.log('\n[3] 经期记录：性别与字段边界');
{
  const male = await patch('/api/period-tracker/2026-04-01', tokenB, { isPeriod: true });
  check('男性账号标记经期 -> 400', male.status === 400, `got ${male.status}`);
  const moodOnly = await patch('/api/period-tracker/2026-04-02', tokenB, { mood: 'calm' });
  check('男性只记心情 -> 200', moodOnly.status === 200, brief(moodOnly));
  const badFlow = await patch('/api/period-tracker/2026-04-03', tokenA, { isPeriod: true, flow: 'extreme' });
  check('非法 flow 等级 -> 200 但 flow 落 null', badFlow.status === 200 && rows('period_tracker_entries').find((r) => r.entry_date === '2026-04-03')?.flow === null, brief(badFlow));
  const numericMood = await patch('/api/period-tracker/2026-04-04', tokenA, { mood: 12345 });
  check('数字 mood 不落库成 "12345"', rows('period_tracker_entries').find((r) => r.entry_date === '2026-04-04')?.mood !== '12345');
}

console.log('\n[4] 经期查询：过滤参数必须严格');
{
  const list = await get('/api/period-tracker', tokenA);
  check('列表 -> 200', list.status === 200, brief(list));
  const ok = await get('/api/period-tracker?start=2026-03-01&end=2026-04-30', tokenA);
  check('合法 start/end -> 200', ok.status === 200, brief(ok));
  const badStart = await get('/api/period-tracker?start=2026-02-30', tokenA);
  check('start=2026-02-30 -> 400', badStart.status === 400, `got ${badStart.status}`);
  const badEnd = await get('/api/period-tracker?end=2026-13-01', tokenA);
  check('end=2026-13-01 -> 400', badEnd.status === 400, `got ${badEnd.status}`);
  const junk = await get('/api/period-tracker?start=abc', tokenA);
  check('start=abc -> 400', junk.status === 400, `got ${junk.status}`);
}

console.log('\n[5] 设置：在一起日期必须严格');
{
  const ok = await patch('/api/settings', tokenA, { togetherDate: '2025-05-24' });
  check('合法日期 -> 200', ok.status === 200, brief(ok));
  const before = rows('user_settings').find((r) => r.user_id === USER_A)?.together_date;
  for (const bad of ['2026-02-30', '2026-13-01', 'not-a-date']) {
    const r = await patch('/api/settings', tokenA, { togetherDate: bad });
    check(`${bad} -> 400`, r.status === 400, `got ${r.status}`);
  }
  check('非法日期没有覆盖库里的值', rows('user_settings').find((r) => r.user_id === USER_A)?.together_date === before);
  const missing = await patch('/api/settings', tokenA, {});
  check('缺 togetherDate -> 400', missing.status === 400, `got ${missing.status}`);
  const slashed = await patch('/api/settings', tokenA, { togetherDate: '2026/2/3' });
  check('2026/2/3 被接受并归一化为 2026-02-03', slashed.status === 200 && rows('user_settings').find((r) => r.user_id === USER_A)?.together_date === '2026-02-03', brief(slashed));
  const numeric = await patch('/api/settings', tokenA, { togetherDate: 20260524 });
  check('数字 togetherDate -> 400', numeric.status === 400, `got ${numeric.status}`);
}

console.log(`\nQA period/settings: ${pass} passed, ${fail} failed`);
if (fail) {
  console.log('\n失败项：');
  for (const item of failures) console.log(`  - ${item}`);
}
await new Promise((resolve) => server.close(resolve));
process.exit(fail ? 1 : 0);
