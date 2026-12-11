// QA 审计：时光胶囊（time capsules）与变更流（change feed）。
//
// 重点：胶囊的全部价值在于「到期之前读不到」，所以这里不只测「能不能创建」，
// 而是逐条验证服务端真的把未到期胶囊的 content / image 扣住了——哪怕库里存着。
// 变更流则验证游标语义：首次不带 since 只回水位线，之后只回增量。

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

/** 与后端同一个口径：胶囊按北京时间 00:00 解锁。 */
const todayInShanghai = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
const shiftDays = (dateStr, days) =>
  new Date(Date.parse(`${dateStr}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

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
      { user_id: USER_A, together_date: '2025-05-24', is_connected: true, fuzzy_health_mode: false },
      { user_id: USER_B, together_date: '2025-05-24', is_connected: true, fuzzy_health_mode: false },
      { user_id: USER_C, together_date: '2025-05-24', is_connected: false, fuzzy_health_mode: false },
    ],
    time_capsules: [],
    couple_events: [],
  },
});

await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-qa-capsules-${process.pid}.env`);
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
const post = (p, token, body) => call('POST', p, { token, body });
const del = (p, token) => call('DELETE', p, { token });
const rows = (table) => mock.rows(table);
const brief = (r) => `${r.status} ${r.text ? r.text.slice(0, 160) : ''}`;

const today = todayInShanghai();
const future = (days) => shiftDays(today, days);
const capsuleIdOf = (r) => r.payload?.capsule?.id;

console.log(`\n[0] 基准：服务端 today = ${today}`);
{
  const listed = await get('/api/capsules', tokenA);
  check('列表 -> 200', listed.status === 200, brief(listed));
  check('返回 today 且与北京时间一致', listed.payload?.today === today, `got=${listed.payload?.today}`);
  check('初始为空', Array.isArray(listed.payload?.capsules) && listed.payload.capsules.length === 0);
  const anon = await get('/api/capsules');
  check('未登录 -> 401', anon.status === 401, brief(anon));
}

console.log('\n[1] 创建：正常路径');
let createdId = null;
{
  const created = await post('/api/capsules', tokenA, {
    title: '一年后见',
    content: '希望那时候我们还在一起看海',
    unlockAt: future(365),
  });
  check('创建 -> 201', created.status === 201, brief(created));
  createdId = capsuleIdOf(created);
  check('返回 id', Boolean(createdId));
  check('locked=true', created.payload?.capsule?.unlocked === false, brief(created));
  check('content 被扣住', created.payload?.capsule?.content === null, `got=${created.payload?.capsule?.content}`);
  check('image 被扣住', created.payload?.capsule?.image === null);
  check('daysRemaining=365', created.payload?.capsule?.daysRemaining === 365, `got=${created.payload?.capsule?.daysRemaining}`);
  check('authorName 带出昵称', created.payload?.capsule?.authorName === '阿岚', `got=${created.payload?.capsule?.authorName}`);
  check('库里真的存了正文', rows('time_capsules')[0]?.content === '希望那时候我们还在一起看海');
  check('库里 couple_id 落到 AB', rows('time_capsules')[0]?.couple_id === COUPLE_AB, `got=${rows('time_capsules')[0]?.couple_id}`);
}

console.log('\n[2] 创建：日期边界');
{
  const bad = [
    ['今天', today],
    ['昨天', shiftDays(today, -1)],
    ['不存在的日期 2026-02-30', '2026-02-30'],
    ['非日期字符串', 'tomorrow'],
    ['带时间戳', `${future(10)}T00:00:00Z`],
    ['缺字段', undefined],
  ];
  for (const [label, unlockAt] of bad) {
    const r = await post('/api/capsules', tokenA, { title: 't', content: 'c', unlockAt });
    check(`${label} -> 400`, r.status === 400, brief(r));
  }
  const tooFar = await post('/api/capsules', tokenA, { title: 't', content: 'c', unlockAt: future(3651) });
  check('3651 天后 -> 400', tooFar.status === 400, brief(tooFar));
  const edge = await post('/api/capsules', tokenA, { title: 't', content: 'c', unlockAt: future(3650) });
  check('3650 天后 -> 201', edge.status === 201, brief(edge));
  const tomorrow = await post('/api/capsules', tokenA, { title: 't', content: 'c', unlockAt: future(1) });
  check('明天 -> 201 且 daysRemaining=1', tomorrow.status === 201 && tomorrow.payload?.capsule?.daysRemaining === 1, brief(tomorrow));
  check('以上非法写入都没落库', rows('time_capsules').length === 3, `rows=${rows('time_capsules').length}`);
}

console.log('\n[3] 创建：文本边界');
{
  const emptyTitle = await post('/api/capsules', tokenA, { title: '   ', content: 'c', unlockAt: future(10) });
  check('空白 title -> 400', emptyTitle.status === 400, brief(emptyTitle));
  const emptyContent = await post('/api/capsules', tokenA, { title: 't', content: '   ', unlockAt: future(10) });
  check('空白 content -> 400', emptyContent.status === 400, brief(emptyContent));
  const title101 = await post('/api/capsules', tokenA, { title: 'x'.repeat(101), content: 'c', unlockAt: future(10) });
  check('title 101 字 -> 400', title101.status === 400, brief(title101));
  const title100 = await post('/api/capsules', tokenA, { title: 'x'.repeat(100), content: 'c', unlockAt: future(10) });
  check('title 100 字 -> 201', title100.status === 201, brief(title100));
  const content5001 = await post('/api/capsules', tokenA, { title: 't', content: 'y'.repeat(5001), unlockAt: future(10) });
  check('content 5001 字 -> 400', content5001.status === 400, brief(content5001));
  const content5000 = await post('/api/capsules', tokenA, { title: 't', content: 'y'.repeat(5000), unlockAt: future(10) });
  check('content 5000 字 -> 201', content5000.status === 201, brief(content5000));
  const numericTitle = await post('/api/capsules', tokenA, { title: 12345, content: 'c', unlockAt: future(10) });
  check('title 传数字 -> 400', numericTitle.status === 400, brief(numericTitle));
  const numericContent = await post('/api/capsules', tokenA, { title: 't', content: 12345, unlockAt: future(10) });
  check('content 传数字 -> 400', numericContent.status === 400, brief(numericContent));
  const trimmed = await post('/api/capsules', tokenA, { title: '  前后空格  ', content: '  正文  ', unlockAt: future(10) });
  check('title/content 去空格', trimmed.payload?.capsule?.title === '前后空格' && rows('time_capsules').at(-1)?.content === '正文', brief(trimmed));
}

console.log('\n[4] 锁定胶囊不泄漏');
{
  const listed = await get('/api/capsules', tokenA);
  const locked = (listed.payload?.capsules || []).filter((c) => !c.unlocked);
  check('全部未到期', locked.length === listed.payload?.capsules?.length, `locked=${locked.length}`);
  check('每个未到期胶囊 content 都是 null', locked.every((c) => c.content === null));
  check('每个未到期胶囊 image 都是 null', locked.every((c) => c.image === null));
  const raw = listed.text;
  check('响应体里搜不到正文', !raw.includes('希望那时候我们还在一起看海'), raw.slice(0, 200));

  const partnerView = await get('/api/capsules', tokenB);
  check('伴侣也能看到同一批胶囊', partnerView.payload?.capsules?.length === locked.length, brief(partnerView));
  check('伴侣视图同样扣住正文', (partnerView.payload?.capsules || []).every((c) => c.content === null));
  const strangerView = await get('/api/capsules', tokenC);
  check('陌生人 -> 200 但空列表', strangerView.status === 200 && strangerView.payload?.capsules?.length === 0, brief(strangerView));
}

console.log('\n[5] 开启：未到期被拒，到期可拆，重复开启幂等');
{
  const early = await post(`/api/capsules/${createdId}/open`, tokenA, {});
  check('未到期开启 -> 403', early.status === 403, brief(early));
  check('403 文案带解锁日期', String(early.payload?.error || '').includes(future(365)), brief(early));

  const strangerOpen = await post(`/api/capsules/${createdId}/open`, tokenC, {});
  check('陌生人开启 -> 404', strangerOpen.status === 404, brief(strangerOpen));

  // 时间流逝：把解锁日拨到昨天，模拟「到期了」。
  mock.mutate('time_capsules', (row) =>
    row.id === createdId ? { ...row, unlock_at: shiftDays(today, -1) } : row
  );

  const opened = await post(`/api/capsules/${createdId}/open`, tokenB, {});
  check('到期后伴侣开启 -> 200', opened.status === 200, brief(opened));
  check('正文出现', opened.payload?.capsule?.content === '希望那时候我们还在一起看海', brief(opened));
  check('unlocked=true', opened.payload?.capsule?.unlocked === true);
  check('daysRemaining=0', opened.payload?.capsule?.daysRemaining === 0);
  const firstOpenedAt = opened.payload?.capsule?.openedAt;
  check('openedAt 写入', Boolean(firstOpenedAt), `got=${firstOpenedAt}`);

  const again = await post(`/api/capsules/${createdId}/open`, tokenA, {});
  check('重复开启 -> 200', again.status === 200, brief(again));
  check('openedAt 不被改写', again.payload?.capsule?.openedAt === firstOpenedAt, `first=${firstOpenedAt} again=${again.payload?.capsule?.openedAt}`);

  const listed = await get('/api/capsules', tokenA);
  const target = (listed.payload?.capsules || []).find((c) => c.id === createdId);
  check('列表里已开启的胶囊带正文', target?.content === '希望那时候我们还在一起看海', JSON.stringify(target)?.slice(0, 200));
  check('已开启的 unlocked=true', target?.unlocked === true);
}

console.log('\n[6] 删除：仅作者');
{
  const partnerDelete = await del(`/api/capsules/${createdId}`, tokenB);
  check('伴侣删除 -> 404', partnerDelete.status === 404, brief(partnerDelete));
  check('删不掉的还在库里', rows('time_capsules').some((r) => r.id === createdId));
  const strangerDelete = await del(`/api/capsules/${createdId}`, tokenC);
  check('陌生人删除 -> 404', strangerDelete.status === 404, brief(strangerDelete));
  const authorDelete = await del(`/api/capsules/${createdId}`, tokenA);
  check('作者删除 -> 204', authorDelete.status === 204, brief(authorDelete));
  check('库里真的没了', !rows('time_capsules').some((r) => r.id === createdId));
  const deleteAgain = await del(`/api/capsules/${createdId}`, tokenA);
  check('重复删除 -> 404', deleteAgain.status === 404, brief(deleteAgain));
  const openGone = await post(`/api/capsules/${createdId}/open`, tokenA, {});
  check('删除后开启 -> 404', openGone.status === 404, brief(openGone));
}

console.log('\n[7] 变更流：游标语义');
{
  const boot = await get('/api/changes', tokenA);
  check('不带 since -> 200', boot.status === 200, brief(boot));
  check('bootstrapped=true', boot.payload?.bootstrapped === true, brief(boot));
  check('首次不重放历史', Array.isArray(boot.payload?.events) && boot.payload.events.length === 0, brief(boot));
  const highWater = boot.payload?.seq;
  check('返回水位线 seq', Number.isFinite(highWater), `got=${highWater}`);

  const empty = await get(`/api/changes?since=${highWater}`, tokenA);
  check('无新变更 -> events 为空', empty.payload?.events?.length === 0, brief(empty));
  check('seq 不倒退', empty.payload?.seq === highWater, `got=${empty.payload?.seq}`);

  const created = await post('/api/capsules', tokenA, { title: '变更流探针', content: 'c', unlockAt: future(30) });
  check('探针胶囊创建成功', created.status === 201, brief(created));
  const probeId = capsuleIdOf(created);

  const after = await get(`/api/changes?since=${highWater}`, tokenA);
  const events = after.payload?.events || [];
  check('收到新事件', events.length >= 1, brief(after));
  const insertEvent = events.find((e) => e.table === 'time_capsules' && e.action === 'insert');
  check('事件是 time_capsules/insert', Boolean(insertEvent), JSON.stringify(events)?.slice(0, 240));
  check('事件带 recordId', insertEvent?.recordId === probeId, `got=${insertEvent?.recordId}`);
  check('事件带 actorId', insertEvent?.actorId === USER_A, `got=${insertEvent?.actorId}`);
  check('seq 单调递增', events.every((e, i) => i === 0 || e.seq > events[i - 1].seq), JSON.stringify(events.map((e) => e.seq)));
  check('新水位线前进', after.payload?.seq > highWater, `${highWater} -> ${after.payload?.seq}`);

  const cursor = after.payload?.seq;
  await post(`/api/capsules/${probeId}/open`, tokenA, {}).catch(() => {});
  await del(`/api/capsules/${probeId}`, tokenA);
  const afterDelete = await get(`/api/changes?since=${cursor}`, tokenA);
  const actions = (afterDelete.payload?.events || []).map((e) => `${e.table}/${e.action}`);
  check('删除也进变更流', actions.includes('time_capsules/delete'), JSON.stringify(actions));

  const caughtUp = await get(`/api/changes?since=${afterDelete.payload?.seq}`, tokenA);
  check('追平后不再重复投递', caughtUp.payload?.events?.length === 0, brief(caughtUp));

  // 「伴侣界面自动更新」的全部前提：B 的增量流里必须出现 A 的写入。
  // 下面只验了陌生人互不可见，那只能证明「没漏出去」，证明不了「对方收得到」。
  const partnerBoot = await get('/api/changes', tokenB);
  const partnerHighWater = partnerBoot.payload?.seq;
  check('伴侣也能拿到水位线', Number.isFinite(partnerHighWater), `got=${partnerHighWater}`);
  const partnerProbe = await post('/api/capsules', tokenA, { title: '伴侣可见性探针', content: 'c', unlockAt: future(30) });
  const partnerProbeId = capsuleIdOf(partnerProbe);
  const partnerFeed = await get(`/api/changes?since=${partnerHighWater}`, tokenB);
  const partnerEvents = partnerFeed.payload?.events || [];
  const partnerInsert = partnerEvents.find(
    (e) => e.table === 'time_capsules' && e.action === 'insert' && e.recordId === partnerProbeId,
  );
  check('伴侣能看到对方的写入', Boolean(partnerInsert), JSON.stringify(partnerEvents.map((e) => `${e.table}/${e.action}`)).slice(0, 240));
  check('伴侣看到的 actorId 是作者本人', partnerInsert?.actorId === USER_A, `got=${partnerInsert?.actorId}`);
  check('伴侣的水位线同样前进', partnerFeed.payload?.seq > partnerHighWater, `${partnerHighWater} -> ${partnerFeed.payload?.seq}`);
  await del(`/api/capsules/${partnerProbeId}`, tokenA);

  const strangerFeed = await get('/api/changes', tokenC);
  check('陌生人的变更流互不可见', (strangerFeed.payload?.events || []).length === 0, brief(strangerFeed));
  const badSince = await get('/api/changes?since=-1', tokenA);
  check('since=-1 -> 400', badSince.status === 400, brief(badSince));
  const nanSince = await get('/api/changes?since=abc', tokenA);
  check('since=abc -> 400', nanSince.status === 400, brief(nanSince));
}

console.log(`\nQA capsules/changes: ${pass} passed, ${fail} failed`);
if (fail) {
  console.log('\n失败项：');
  for (const item of failures) console.log(`  - ${item}`);
}
await new Promise((resolve) => server.close(resolve));
process.exit(fail ? 1 : 0);
