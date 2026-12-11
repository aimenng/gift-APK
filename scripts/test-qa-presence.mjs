// QA 审计：那年今日（on this day）与在线状态（presence）。
//
// 那年今日的重点不是「能不能查」，而是三件事：
//   1. 今天不算「那年」——今天的回忆出现在回忆墙本体里，出现在这里就是重复；
//   2. 只看本情侣，陌生人的同日回忆不能漏进来；
//   3. 日期参数必须是真实存在的日期，2026-02-30 这种要 400 而不是悄悄当成 3 月 2 日。
//
// 在线状态的重点是窗口语义：服务端按自己的时钟判定在线，90 秒内算在线，
// 超过就离线；并且 presence 不写变更流（会把真内容挤出 500 行保留窗口）。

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
const USER_C = '33333333-3333-4333-8333-333333333333';
const COUPLE_AB = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const COUPLE_C = 'cccccccc-3333-4333-8333-cccccccccccc';

const todayInShanghai = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const shiftDays = (dateStr, days) =>
  new Date(Date.parse(`${dateStr}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const TINY_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const today = todayInShanghai();
const todayYear = Number(today.slice(0, 4));
const monthDay = today.slice(5);
/** 同一个月日、往前推 years 年。 */
const sameDayYearsAgo = (years) => `${todayYear - years}-${monthDay}`;

const memoryRow = (id, date, coupleId, userId, title) => ({
  id,
  couple_id: coupleId,
  user_id: userId,
  title,
  date,
  image: TINY_IMAGE,
  image_blur: null,
  rotation: '',
  created_at: `${date}T00:00:00.000Z`,
  updated_at: `${date}T00:00:00.000Z`,
});

/** 往前 4~30 年的同日回忆，用来验证 24 条上限。 */
const bulkRows = Array.from({ length: 27 }, (_, index) => {
  const years = index + 4;
  return memoryRow(`m-bulk-${years}`, sameDayYearsAgo(years), COUPLE_AB, USER_A, `批量${years}`);
});

const mock = createMockSupabase({
  tables: {
    couples: [COUPLE_AB, COUPLE_C].map((id) => ({
      id,
      start_date: '2021-10-12',
      status: 'dating',
      cover_image: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    })),
    users: [
      { id: USER_A, name: '阿岚', nickname: '阿岚', email: 'alan@example.com', avatar: null, partner_id: USER_B, couple_id: COUPLE_AB, token_version: 0 },
      { id: USER_B, name: '小北', nickname: '小北', email: 'beibei@example.com', avatar: null, partner_id: USER_A, couple_id: COUPLE_AB, token_version: 0 },
      { id: USER_C, name: '路人', nickname: '路人', email: 'stranger@example.com', avatar: null, partner_id: null, couple_id: COUPLE_C, token_version: 0 },
    ],
    user_settings: [
      { user_id: USER_A, together_date: '2021-10-12', is_connected: true, fuzzy_health_mode: false },
      { user_id: USER_B, together_date: '2021-10-12', is_connected: true, fuzzy_health_mode: false },
      { user_id: USER_C, together_date: '2021-10-12', is_connected: false, fuzzy_health_mode: false },
    ],
    memories: [
      memoryRow('m-today', today, COUPLE_AB, USER_A, '今天的'),
      memoryRow('m-1y', sameDayYearsAgo(1), COUPLE_AB, USER_A, '去年今天'),
      memoryRow('m-2y', sameDayYearsAgo(2), COUPLE_AB, USER_B, '前年今天'),
      memoryRow('m-3y', sameDayYearsAgo(3), COUPLE_AB, USER_A, '三年前今天'),
      memoryRow('m-other-day', shiftDays(today, -40), COUPLE_AB, USER_A, '别的日子'),
      memoryRow('m-stranger', sameDayYearsAgo(1), COUPLE_C, USER_C, '陌生人的去年今天'),
      ...bulkRows,
    ],
    couple_presence: [],
    couple_events: [],
  },
});

await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-qa-presence-${process.pid}.env`);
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
const tokenC = signToken(USER_C, 0);

let pass = 0;
let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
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
const post = (p, token, body) => call('POST', p, { token, body });
const rows = (table) => mock.rows(table);
const brief = (r) => `${r.status} ${r.text ? r.text.slice(0, 160) : ''}`;
const idsOf = (r) => (r.payload?.memories || []).map((m) => m.id);

console.log(`\n[0] 基准：服务端 today = ${today}（月日 ${monthDay}）`);
{
  const anon = await get('/api/memories/on-this-day');
  check('那年今日 未登录 -> 401', anon.status === 401, brief(anon));
  const anonPing = await post('/api/presence');
  check('在线状态 未登录 -> 401', anonPing.status === 401, brief(anonPing));
}

console.log('\n[1] 那年今日：正常路径');
{
  const res = await get('/api/memories/on-this-day', tokenA);
  check('-> 200', res.status === 200, brief(res));
  check('返回的 date 是服务端今天', res.payload?.date === today, `got=${res.payload?.date}`);
  const ids = idsOf(res);
  check('包含去年今天', ids.includes('m-1y'), ids.join(','));
  check('包含前年今天', ids.includes('m-2y'), ids.join(','));
  check('包含三年前今天', ids.includes('m-3y'), ids.join(','));
  check('不包含今天的回忆', !ids.includes('m-today'), ids.join(','));
  check('不包含别的日子', !ids.includes('m-other-day'), ids.join(','));
  check('不包含陌生人的回忆', !ids.includes('m-stranger'), ids.join(','));
  const dates = (res.payload?.memories || []).map((m) => m.date);
  check(
    '按日期倒序（最近的在前）',
    ids[0] === 'm-1y' && dates.every((value, index) => index === 0 || dates[index - 1] > value),
    dates.slice(0, 3).join(',')
  );
  check('带作者信息', Boolean(res.payload?.memories?.[0]?.author));
}

console.log('\n[2] 那年今日：日期参数边界');
{
  const invalid = await get('/api/memories/on-this-day?date=2026-02-30', tokenA);
  check('2026-02-30 -> 400', invalid.status === 400, brief(invalid));
  const garbage = await get('/api/memories/on-this-day?date=not-a-date', tokenA);
  check('not-a-date -> 400', garbage.status === 400, brief(garbage));
  const stamped = await get('/api/memories/on-this-day?date=2026-12-22T00:00:00Z', tokenA);
  check('带时间戳 -> 400（不能被悄悄截断）', stamped.status === 400, brief(stamped));
  const empty = await get('/api/memories/on-this-day?date=', tokenA);
  check('空串回落到服务端今天', empty.status === 200 && empty.payload?.date === today, brief(empty));
  const loose = await get(
    `/api/memories/on-this-day?date=${todayYear - 1}/${Number(monthDay.slice(0, 2))}/${Number(monthDay.slice(3))}`,
    tokenA
  );
  check('2025/1/2 这种宽松写法仍然合法', loose.status === 200, brief(loose));
  const lonely = await get('/api/memories/on-this-day?date=2020-01-01', tokenA);
  check('没有匹配的日子 -> 空数组而不是 404', lonely.status === 200 && lonely.payload?.memories?.length === 0, brief(lonely));
}

console.log('\n[3] 那年今日：条数上限');
{
  const res = await get('/api/memories/on-this-day', tokenA);
  const ids = idsOf(res);
  check('上限 24 条', ids.length === 24, `got=${ids.length}`);
  check('保留的是最近的 24 条', ids.includes('m-1y') && !ids.includes('m-bulk-30'), ids.slice(0, 3).join(','));
}

console.log('\n[4] 那年今日：情侣隔离');
{
  const res = await get('/api/memories/on-this-day', tokenC);
  const ids = idsOf(res);
  check('路人只看到自己的', ids.length === 1 && ids[0] === 'm-stranger', ids.join(','));
}

console.log('\n[5] 在线状态：正常路径');
{
  const first = await post('/api/presence', tokenA, {});
  check('-> 200', first.status === 200, brief(first));
  check('返回 serverTime', Boolean(first.payload?.serverTime));
  const members = first.payload?.members || [];
  check('成员数 = 2', members.length === 2, `got=${members.length}`);
  const self = members.find((m) => m.userId === USER_A);
  const other = members.find((m) => m.userId === USER_B);
  check('自己在线且 isSelf', self?.online === true && self?.isSelf === true, JSON.stringify(self));
  check('对方还没 ping 过 -> 离线且 lastSeenAt 为空', other?.online === false && other?.lastSeenAt === null, JSON.stringify(other));
  check('带名字', other?.name === '小北', JSON.stringify(other));

  const second = await post('/api/presence', tokenB, {});
  const after = second.payload?.members || [];
  check('对方 ping 之后双方都在线', after.every((m) => m.online === true), JSON.stringify(after));
}

console.log('\n[6] 在线状态：90 秒窗口');
{
  // mock.mutate 的 transform 是「一行进、一行出」，不是整表。
  const setLastSeen = (userId, secondsAgo) =>
    mock.mutate('couple_presence', (row) =>
      row.user_id === userId
        ? { ...row, last_seen_at: new Date(Date.now() - secondsAgo * 1000).toISOString() }
        : row
    );

  setLastSeen(USER_B, 89);
  const inside = await post('/api/presence', tokenA, {});
  check('89 秒前仍算在线', inside.payload?.members?.find((m) => m.userId === USER_B)?.online === true, brief(inside));

  setLastSeen(USER_B, 91);
  const outside = await post('/api/presence', tokenA, {});
  check('91 秒前算离线', outside.payload?.members?.find((m) => m.userId === USER_B)?.online === false, brief(outside));

  setLastSeen(USER_B, 3600);
  const long = await post('/api/presence', tokenA, {});
  const stale = long.payload?.members?.find((m) => m.userId === USER_B);
  check('一小时前算离线但仍带 lastSeenAt', stale?.online === false && Boolean(stale?.lastSeenAt), JSON.stringify(stale));
}

console.log('\n[7] 在线状态：幂等与隔离');
{
  await post('/api/presence', tokenA, {});
  await post('/api/presence', tokenA, {});
  await post('/api/presence', tokenA, {});
  const presenceRows = rows('couple_presence');
  check('同一个人反复 ping 只有一行', presenceRows.filter((r) => r.user_id === USER_A).length === 1, `rows=${presenceRows.length}`);

  const mine = await post('/api/presence', tokenA, {});
  check('自己的快照里没有路人', !(mine.payload?.members || []).some((m) => m.userId === USER_C));

  await post('/api/presence', tokenC, {});
  const stranger = await post('/api/presence', tokenC, {});
  check('路人的快照只有自己', (stranger.payload?.members || []).length === 1);

  const coupleIds = new Set(rows('couple_presence').map((r) => r.couple_id));
  check('presence 行按情侣分租户', coupleIds.has(COUPLE_AB) && coupleIds.has(COUPLE_C), [...coupleIds].join(','));

  check('presence 不写变更流', rows('couple_events').length === 0, `events=${rows('couple_events').length}`);
}

console.log(`\nQA on-this-day/presence: ${pass} passed, ${fail} failed`);
await new Promise((resolve) => server.close(resolve));
process.exit(fail ? 1 : 0);
