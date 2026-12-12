// QA 审计：纪念日（events）领域边界测试。
//
// 目的：像测试员一样，把「添加纪念日」这条链路上的输入边界、权限边界、去重、
// 日期合法性逐个打一遍，找出真实的缺陷而不是只读代码。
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
      { user_id: USER_A, fuzzy_health_mode: false },
      { user_id: USER_B, fuzzy_health_mode: false },
    ],
    events: [],
  },
});

await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-qa-events-${process.pid}.env`);
await fsp.writeFile(
  envFile,
  [
    `SUPABASE_URL=${mock.url}`,
    'SUPABASE_SERVICE_ROLE_KEY=integration-test-service-role-key',
    `JWT_SECRET=${JWT_SECRET}`,
    'AUTH_UNIFORM_MIN_LATENCY_MS=0',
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

const post = (p, token, body) => call('POST', p, { token, body });
const patch = (p, token, body) => call('PATCH', p, { token, body });
const del = (p, token) => call('DELETE', p, { token });

try {
  console.log('\n[1] 添加纪念日：正常路径');
  let eventId = null;
  {
    const created = await post('/api/events', tokenA, {
      title: '恋爱纪念日',
      subtitle: '第一次牵手',
      date: '2026-12-25',
      type: '纪念日',
      image: 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=200',
    });
    check('创建 -> 201', created.status === 201, `got ${created.status} ${created.text}`);
    eventId = created.payload?.event?.id;
    check('返回 id', Boolean(eventId));
    check('日期归一化为 YYYY-MM-DD', created.payload?.event?.date === '2026-12-25', created.payload?.event?.date);
    check('库里真的落了一行', mock.rows('events').length === 1, `${mock.rows('events').length}`);
  }

  console.log('\n[2] 日期合法性：不存在的日期必须 400，不能落库');
  {
    const feb30 = await post('/api/events', tokenA, { title: '不存在的日子', date: '2026-02-30', type: '纪念日' });
    check('2026-02-30 -> 400', feb30.status === 400, `got ${feb30.status} ${feb30.text}`);
    check('2026-02-30 没有落库', !mock.rows('events').some((r) => r.title === '不存在的日子'));

    const month13 = await post('/api/events', tokenA, { title: '13月', date: '2026-13-01', type: '纪念日' });
    check('2026-13-01 -> 400', month13.status === 400, `got ${month13.status} ${month13.text}`);

    const day32 = await post('/api/events', tokenA, { title: '32日', date: '2026-01-32', type: '纪念日' });
    check('2026-01-32 -> 400', day32.status === 400, `got ${day32.status} ${day32.text}`);

    const garbage = await post('/api/events', tokenA, { title: '垃圾日期', date: 'not-a-date', type: '纪念日' });
    check('not-a-date -> 400', garbage.status === 400, `got ${garbage.status} ${garbage.text}`);
  }

  console.log('\n[3] 文本边界：空白/超长/非字符串');
  {
    const blankTitle = await post('/api/events', tokenA, { title: '   ', date: '2026-05-01', type: '纪念日' });
    check('全空白标题 -> 400', blankTitle.status === 400, `got ${blankTitle.status} ${blankTitle.text}`);

    const longTitle = await post('/api/events', tokenA, {
      title: '纪'.repeat(200),
      date: '2026-05-02',
      type: '纪念日',
    });
    check('超长标题 -> 400', longTitle.status === 400, `got ${longTitle.status} ${longTitle.text}`);

    const numericTitle = await post('/api/events', tokenA, { title: 12345, date: '2026-05-03', type: '纪念日' });
    check('数字标题 -> 400', numericTitle.status === 400, `got ${numericTitle.status} ${numericTitle.text}`);

    const missingDate = await post('/api/events', tokenA, { title: '没日期', type: '纪念日' });
    check('缺日期 -> 400', missingDate.status === 400, `got ${missingDate.status} ${missingDate.text}`);
  }

  console.log('\n[4] 图片字段：白名单与类型');
  {
    const jsUrl = await post('/api/events', tokenA, {
      title: 'XSS 图片',
      date: '2026-06-01',
      type: '纪念日',
      image: 'javascript:alert(1)',
    });
    check('javascript: 图片 -> 400', jsUrl.status === 400, `got ${jsUrl.status} ${jsUrl.text}`);

    const relative = await post('/api/events', tokenA, {
      title: '相对路径',
      date: '2026-06-02',
      type: '纪念日',
      image: 'foo.png',
    });
    check('任意相对路径 -> 400', relative.status === 400, `got ${relative.status} ${relative.text}`);

    const numberImage = await post('/api/events', tokenA, {
      title: '数字图片',
      date: '2026-06-03',
      type: '纪念日',
      image: 123,
    });
    check('数字 image -> 400', numberImage.status === 400, `got ${numberImage.status} ${numberImage.text}`);

    const allowed = await post('/api/events', tokenA, {
      title: '站内图片',
      date: '2026-06-04',
      type: '纪念日',
      image: '/api/images/abc.png',
    });
    check('站内 /api/images/ -> 201', allowed.status === 201, `got ${allowed.status} ${allowed.text}`);
  }

  console.log('\n[5] 幂等：同一内容重复提交');
  {
    const body = { title: '去重测试', subtitle: '', date: '2026-07-07', type: '生日' };
    const first = await post('/api/events', tokenA, body);
    const second = await post('/api/events', tokenA, body);
    check('第二次返回 200 deduped', second.status === 200 && second.payload?.deduped === true, `got ${second.status}`);
    check('只落了一行', mock.rows('events').filter((r) => r.title === '去重测试').length === 1);
    check('返回同一个 id', first.payload?.event?.id === second.payload?.event?.id);
  }

  console.log('\n[6] 权限边界：别人的纪念日改不了、删不掉');
  {
    const own = mock.rows('events').find((r) => r.user_id === USER_A);
    const foreign = await patch(`/api/events/${own.id}`, tokenB, { title: '我改你的' });
    check('B 改 A 的纪念日 -> 404', foreign.status === 404, `got ${foreign.status} ${foreign.text}`);
    check('库里标题没变', mock.rows('events').find((r) => r.id === own.id)?.title === own.title);

    const before = mock.rows('events').length;
    const foreignDelete = await del(`/api/events/${own.id}`, tokenB);
    check('B 删 A 的纪念日不报错但删不掉', foreignDelete.status === 204, `got ${foreignDelete.status}`);
    check('库里行数不变', mock.rows('events').length === before, `${before} -> ${mock.rows('events').length}`);

    const ghost = await patch('/api/events/00000000-0000-4000-8000-000000000000', tokenA, { title: '不存在' });
    check('改不存在的纪念日 -> 404', ghost.status === 404, `got ${ghost.status} ${ghost.text}`);
  }

  console.log('\n[7] 编辑：合法更新与空更新');
  {
    const own = mock.rows('events').find((r) => r.user_id === USER_A && r.title === '恋爱纪念日');
    const updated = await patch(`/api/events/${own.id}`, tokenA, { title: '恋爱纪念日（改）', date: '2026-12-24' });
    check('编辑 -> 200', updated.status === 200, `got ${updated.status} ${updated.text}`);
    check('标题更新生效', updated.payload?.event?.title === '恋爱纪念日（改）');
    check('日期更新生效', updated.payload?.event?.date === '2026-12-24');

    const emptyPatch = await patch(`/api/events/${own.id}`, tokenA, {});
    check('空 body -> 400', emptyPatch.status === 400, `got ${emptyPatch.status} ${emptyPatch.text}`);

    const badDatePatch = await patch(`/api/events/${own.id}`, tokenA, { date: '2026-02-30' });
    check('编辑成不存在的日期 -> 400', badDatePatch.status === 400, `got ${badDatePatch.status} ${badDatePatch.text}`);
  }

  console.log('\n[8] 删除：自己的能删');
  {
    const own = mock.rows('events').find((r) => r.user_id === USER_A);
    const removed = await del(`/api/events/${own.id}`, tokenA);
    check('删除 -> 204', removed.status === 204, `got ${removed.status}`);
    check('库里真的没了', !mock.rows('events').some((r) => r.id === own.id));
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  await mock.close();
}

console.log(`\nQA events: ${pass} passed, ${fail} failed`);
if (failures.length) {
  console.log('\n失败项：');
  for (const item of failures) console.log('  - ' + item);
}
process.exitCode = fail ? 1 : 0;
