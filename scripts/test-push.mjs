// Web Push 集成测试（Word 需求 §5.2：PWA 通知「想你了」）。
//
// 不打桩路由，起真 Express app + 真 supabase-js + 内存版 PostgREST；
// 只把「投递」这一段换成 PUSH_TRANSPORT=mock 的内存 outbox，
// 于是可以断言「到底发给谁、正文是什么」，而不用真的连 FCM/APNs。
//
// 依赖 Node >= 22.6，无测试框架。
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

const JWT_SECRET = ['gifts', 'push', 'integration', 'test', 'secret', 'fixture'].join('-');
const SERVICE_ROLE_KEY = ['local', 'mock', 'service', 'role', 'key'].join('_');
const VAPID_PUBLIC = 'BFakePublicKeyForTestsOnly_0000000000000000000000000000000000000000000000';
const VAPID_PRIVATE = 'fakePrivateKeyForTestsOnly0000000000';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333'; // 无伴侣
const D = '44444444-4444-4444-8444-444444444444'; // D ↔ E 但没有订阅
const E = '55555555-5555-4555-8555-555555555555';

const baseUser = (id, name, gender, partnerId) => ({
  id,
  name,
  email: `${name}@example.com`,
  avatar: null,
  gender,
  partner_id: partnerId,
  token_version: 0,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
});

const mock = createMockSupabase({
  tables: {
    users: [
      baseUser(A, 'alan', 'female', B),
      baseUser(B, 'beibei', 'male', A),
      baseUser(C, 'solo', 'male', null),
      baseUser(D, 'dodo', 'female', E),
      baseUser(E, 'echo', 'male', D),
    ],
    user_settings: [A, B, C, D, E].map((id) => ({ user_id: id })),
    push_subscriptions: [],
  },
});

await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-push-it-${process.pid}.env`);
await fsp.writeFile(
  envFile,
  [
    `SUPABASE_URL=${mock.url}`,
    `SUPABASE_SERVICE_ROLE_KEY=${SERVICE_ROLE_KEY}`,
    `JWT_SECRET=${JWT_SECRET}`,
    'AUTH_UNIFORM_MIN_LATENCY_MS=200',
    `VAPID_PUBLIC_KEY=${VAPID_PUBLIC}`,
    `VAPID_PRIVATE_KEY=${VAPID_PRIVATE}`,
    'VAPID_SUBJECT=mailto:test@example.com',
    'PUSH_TRANSPORT=mock',
    'PUSH_NUDGE_COOLDOWN_SECONDS=30',
  ].join('\n'),
);
process.env.BACKEND_ENV_FILE = envFile;
process.on('exit', () => rmSync(envFile, { force: true }));

const { default: app } = await import('../backend/src/app.js');
const { signToken } = await import('../backend/src/auth.js');
const { pushOutbox, setMockFailureForTests, resetPushStateForTests } = await import('../backend/src/push.js');

const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const tokenA = signToken(A, 0);
const tokenB = signToken(B, 0);
const tokenC = signToken(C, 0);
const tokenD = signToken(D, 0);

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
  return { status: res.status, payload };
};

const get = (p, token) => call('GET', p, { token });
const post = (p, token, body) => call('POST', p, { token, body });
const del = (p, token, body) => call('DELETE', p, { token, body });

const sub = (endpoint, p256dh = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth = 'tBHItJI5svbpez7KI4CCXg') => ({
  endpoint,
  keys: { p256dh, auth },
});

const rows = (table) => mock.rows(table);

try {
  console.log('\n[1] 鉴权与配置暴露');
  {
    check('无 token 订阅 -> 401', (await post('/api/push/subscribe', undefined, sub('https://push.example.com/a'))).status === 401);
    check('无 token 戳一下 -> 401', (await post('/api/push/nudge')).status === 401);
    const key = await get('/api/push/public-key');
    check('公开 VAPID 公钥 -> 200 且与配置一致', key.status === 200 && key.payload?.publicKey === VAPID_PUBLIC);
    const status = await get('/api/push/status', tokenA);
    check('status 报告 configured=true / 未订阅', status.payload?.configured === true && status.payload?.subscribed === false && status.payload?.deviceCount === 0);
  }

  console.log('\n[2] 订阅参数校验（脏数据不能进库）');
  {
    const noEndpoint = await post('/api/push/subscribe', tokenA, { keys: { p256dh: 'BNcR', auth: 'tBHI' } });
    check('缺 endpoint -> 400', noEndpoint.status === 400, `got ${noEndpoint.status}`);
    const httpEndpoint = await post('/api/push/subscribe', tokenA, sub('http://push.example.com/a'));
    check('endpoint 非 https -> 400', httpEndpoint.status === 400);
    const noKeys = await post('/api/push/subscribe', tokenA, { endpoint: 'https://push.example.com/a', keys: {} });
    check('缺 keys -> 400', noKeys.status === 400);
    const badKeys = await post('/api/push/subscribe', tokenA, sub('https://push.example.com/a', 'bad key with spaces', 'tBHI'));
    check('keys 含非法字符 -> 400', badKeys.status === 400);
    check('脏数据一条都没进库', rows('push_subscriptions').length === 0, `rows=${rows('push_subscriptions').length}`);
  }

  console.log('\n[3] 订阅 / 设备计数 / 同设备改绑');
  const endpointA = 'https://fcm.googleapis.com/fcm/send/device-aaa';
  const endpointB = 'https://fcm.googleapis.com/fcm/send/device-bbb';
  {
    const ok = await post('/api/push/subscribe', tokenA, sub(endpointA));
    check('合法订阅 -> 200', ok.status === 200 && ok.payload?.ok === true);
    let status = await get('/api/push/status', tokenA);
    check('A 订阅后 deviceCount=1', status.payload?.deviceCount === 1 && status.payload?.subscribed === true);

    const again = await post('/api/push/subscribe', tokenA, sub(endpointA));
    status = await get('/api/push/status', tokenA);
    check('同设备重复订阅不新增行（endpoint 唯一）', again.status === 200 && status.payload?.deviceCount === 1 && rows('push_subscriptions').length === 1);

    const secondDevice = await post('/api/push/subscribe', tokenA, sub('https://fcm.googleapis.com/fcm/send/device-aaa-2'));
    status = await get('/api/push/status', tokenA);
    check('同一用户可绑多设备（pad + phone）', secondDevice.status === 200 && status.payload?.deviceCount === 2);

    const takeOver = await post('/api/push/subscribe', tokenB, sub(endpointA));
    const statusA = await get('/api/push/status', tokenA);
    const statusB = await get('/api/push/status', tokenB);
    check(
      '同一 endpoint 换账号登录 = 改绑（A 少一台，B 多一台）',
      takeOver.status === 200 && statusA.payload?.deviceCount === 1 && statusB.payload?.deviceCount === 1,
      `A=${statusA.payload?.deviceCount} B=${statusB.payload?.deviceCount}`,
    );
    const owner = rows('push_subscriptions').find((r) => r.endpoint === endpointA);
    check('改绑后库里该 endpoint 属于 B', owner?.user_id === B);
  }

  console.log('\n[4] 「想你了」投递');
  {
    resetPushStateForTests();
    const nudge = await post('/api/push/nudge', tokenA);
    check('A 戳 B -> 200 且 delivered', nudge.status === 200 && nudge.payload?.delivered === true, JSON.stringify(nudge.payload));
    check('A 的订阅（自己的手机）不会收到自己的戳', pushOutbox.every((m) => m.subscription.endpoint !== 'https://fcm.googleapis.com/fcm/send/device-aaa-2'));
    check('投递目标是 B 的设备', pushOutbox.some((m) => m.subscription.endpoint === endpointA));
    const payload = pushOutbox[0]?.payload || {};
    check('通知标题是「想你了」', payload.title === '想你了', JSON.stringify(payload.title));
    check('正文带上发起人名字', String(payload.body || '').includes('alan'), JSON.stringify(payload.body));
    check('payload 带 url/tag 供 SW 使用', Boolean(payload.url) && payload.tag === 'gifts-nudge');
  }

  console.log('\n[5] 冷却与前置条件');
  {
    const second = await post('/api/push/nudge', tokenA);
    check('30 秒内重复戳 -> 429', second.status === 429, `got ${second.status}`);
    check('429 带 retryAfterSeconds', Number(second.payload?.retryAfterSeconds) > 0, JSON.stringify(second.payload));

    const soloNudge = await post('/api/push/nudge', tokenC);
    check('没有伴侣 -> 400', soloNudge.status === 400, `got ${soloNudge.status}`);

    const noSub = await post('/api/push/nudge', tokenD);
    check('伴侣没订阅时不算投递成功', noSub.status === 200 && noSub.payload?.delivered === false, JSON.stringify(noSub.payload));
    check('并说明原因是对方没开通知', noSub.payload?.reason === 'partner_has_no_subscription', JSON.stringify(noSub.payload));
    check('失败不占用冷却（D 可立刻重试）', (await post('/api/push/nudge', tokenD)).status === 200);
  }

  console.log('\n[6] 失效订阅自动清理（410 Gone）');
  {
    resetPushStateForTests();
    const before = rows('push_subscriptions').length;
    setMockFailureForTests(410);
    const nudge = await post('/api/push/nudge', tokenA);
    check('410 时不报 500', nudge.status === 200, `got ${nudge.status}`);
    check('410 的订阅被剔除', nudge.payload?.pruned >= 1, JSON.stringify(nudge.payload));
    check('库里行数减少', rows('push_subscriptions').length === before - 1, `${before} -> ${rows('push_subscriptions').length}`);
    const statusB = await get('/api/push/status', tokenB);
    check('B 的 deviceCount 归零', statusB.payload?.deviceCount === 0);
  }

  console.log('\n[7] 退订只影响自己');
  {
    resetPushStateForTests();
    await post('/api/push/subscribe', tokenB, sub(endpointB));
    const cross = await del('/api/push/unsubscribe', tokenA, { endpoint: endpointB });
    check('退订别人的 endpoint -> 200 但删不掉', cross.status === 200 && rows('push_subscriptions').some((r) => r.endpoint === endpointB));
    const self = await del('/api/push/unsubscribe', tokenB, { endpoint: endpointB });
    check('退订自己的 endpoint -> 真的删掉', self.status === 200 && !rows('push_subscriptions').some((r) => r.endpoint === endpointB));
    check('缺 endpoint -> 400', (await del('/api/push/unsubscribe', tokenB, {})).status === 400);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
} finally {
  server.close();
  await mock.close();
}