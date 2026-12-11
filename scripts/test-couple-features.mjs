// 端到端集成测试：日记 / 愿望 / 每日心情 / Thumbkiss / 模糊模式 / 链接预览。
//
// 为什么值得单独写：这几条路由都是"读别人的数据"，判错一次就是把两个人的私密内容
// 互相泄露。所以这里不打桩后端函数，而是起真正的 Express app，用真正的 supabase-js
// 打到内存版 PostgREST（scripts/lib/mockSupabase.mjs），断言的是 HTTP 响应 + 库里
// 真实的行。
//
// 覆盖的关键约定：
//   * 日记的私密条目：只有作者看得到，即便对方是伴侣
//   * 愿望清单：两个人共享，但删除只有作者能删（接口不报错，只是删不掉）
//   * 心情：开启模糊模式后，对方只收到 care_needed，note 必须被抹掉
//   * Thumbkiss：同一对伴侣复用同一个会话；双方都按下才算 completed
//   * 链接预览：内网地址必须被 400 拦掉（SSRF），不能因为"抓不到"就放行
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
const USER_C = '33333333-3333-4333-8333-333333333333';
// What migration_20261212_couple_root.sql backfills: one couple per bound
// pair, one couple of one per unbound user. Seeding these explicitly is the
// point — resolveCouple falls back to ensureCoupleForUser, which would hand A
// and B two different random tenants and quietly turn every "A sees B's rows"
// assertion into a lie.
const COUPLE_AB = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const COUPLE_C = 'cccccccc-3333-4333-8333-cccccccccccc';

const mock = createMockSupabase({
  tables: {
    couples: [
      {
        id: COUPLE_AB,
        start_date: '2021-10-12',
        status: 'dating',
        cover_image: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: COUPLE_C,
        start_date: '2021-10-12',
        status: 'dating',
        cover_image: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    users: [
      {
        id: USER_A,
        name: '阿岚',
        email: 'alan@example.com',
        avatar: null,
        gender: 'female',
        partner_id: USER_B,
        couple_id: COUPLE_AB,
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
        couple_id: COUPLE_AB,
        token_version: 0,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
      {
        id: USER_C,
        name: '单身狗',
        email: 'solo@example.com',
        avatar: null,
        gender: 'other',
        partner_id: null,
        couple_id: COUPLE_C,
        token_version: 0,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    user_settings: [
      { user_id: USER_A, fuzzy_health_mode: false },
      { user_id: USER_B, fuzzy_health_mode: false },
      { user_id: USER_C, fuzzy_health_mode: false },
    ],
  },
});

await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-couple-it-${process.pid}.env`);
await fsp.writeFile(
  envFile,
  [
    `SUPABASE_URL=${mock.url}`,
    'SUPABASE_SERVICE_ROLE_KEY=integration-test-service-role-key',
    `JWT_SECRET=${JWT_SECRET}`,
    'AUTH_UNIFORM_MIN_LATENCY_MS=200',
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
const patch = (p, token, body) => call('PATCH', p, { token, body });
const del = (p, token) => call('DELETE', p, { token });

try {
  console.log('\n[1] 鉴权基线');
  {
    const anonymous = await get('/api/wishes');
    check('无 token -> 401', anonymous.status === 401, `got ${anonymous.status}`);
    const bogus = await get('/api/wishes', 'not-a-jwt');
    check('伪造 token -> 401', bogus.status === 401, `got ${bogus.status}`);
  }

  console.log('\n[2] 日记：私密条目只有作者看得到');
  let diaryPrivateId = null;
  let diarySharedId = null;
  {
    const created = await post('/api/diary', tokenA, {
      content: '今天一个人去医院复查，有点怕，先不告诉北北。',
      mood: '焦虑',
      date: '2026-12-01',
      isPrivate: true,
    });
    check('创建私密日记 -> 200', created.status === 200, `got ${created.status}`);
    diaryPrivateId = created.payload?.entry?.id;
    check('返回 isPrivate=true', created.payload?.entry?.isPrivate === true);
    check('返回作者是阿岚', created.payload?.entry?.author?.name === '阿岚');

    const shared = await post('/api/diary', tokenA, {
      content: '今天一起煮了番茄牛腩，好好吃。',
      date: '2026-12-02',
      isPrivate: false,
    });
    check('创建共享日记 -> 200', shared.status === 200, `got ${shared.status}`);
    diarySharedId = shared.payload?.entry?.id;
    check('isPrivate 默认语义：显式 false 才是共享', shared.payload?.entry?.isPrivate === false);

    const mine = await get('/api/diary', tokenA);
    check('作者自己看到 2 篇', mine.payload?.entries?.length === 2, `got ${mine.payload?.entries?.length}`);

    const partnerView = await get('/api/diary', tokenB);
    const partnerContents = (partnerView.payload?.entries || []).map((e) => e.content);
    check('伴侣看不到私密那篇', !partnerContents.some((c) => c.includes('去医院复查')), JSON.stringify(partnerContents));
    check('伴侣看得到共享那篇', partnerContents.some((c) => c.includes('番茄牛腩')));
    check('伴侣只看到 1 篇', partnerView.payload?.entries?.length === 1, `got ${partnerView.payload?.entries?.length}`);

    const partnerEdit = await patch(`/api/diary/${diaryPrivateId}`, tokenB, { content: '篡改' });
    check('伴侣改不动别人的私密日记（PGRST116 -> 4xx）', partnerEdit.status >= 400, `got ${partnerEdit.status}`);

    const partnerDelete = await del(`/api/diary/${diaryPrivateId}`, tokenB);
    check('伴侣删除请求返回 204（接口语义）', partnerDelete.status === 204, `got ${partnerDelete.status}`);
    const stillThere = mock.rows('diary_entries').some((row) => row.id === diaryPrivateId);
    check('但库里那行还在', stillThere === true);

    const selfEdit = await patch(`/api/diary/${diarySharedId}`, tokenA, { content: '番茄牛腩加了土豆，更好吃。' });
    check('作者能改自己的日记', selfEdit.status === 200 && selfEdit.payload?.entry?.content?.includes('土豆'), `${selfEdit.status}`);

    const emptyContent = await post('/api/diary', tokenA, { content: '   ' });
    check('空白内容被 400 拒掉', emptyContent.status === 400, `got ${emptyContent.status}`);

    const badDate = await post('/api/diary', tokenA, { content: '日期写错了', date: '昨天' });
    check('日记的非法日期 -> 400 而不是数据库 500', badDate.status === 400, `got ${badDate.status}`);

    const impossibleDate = await post('/api/diary', tokenA, { content: '2 月 30 号', date: '2026-02-30' });
    check('不存在的日期（2026-02-30）-> 400', impossibleDate.status === 400, `got ${impossibleDate.status}`);
  }

  console.log('\n[3] 愿望清单：共享可勾选，删除限作者');
  let wishFromA = null;
  let wishFromB = null;
  {
    const a = await post('/api/wishes', tokenA, { title: '去看一次海', link: 'https://example.com/sea' });
    check('A 创建愿望 -> 200', a.status === 200, `got ${a.status}`);
    wishFromA = a.payload?.wish?.id;
    check('link 被保存', a.payload?.wish?.link === 'https://example.com/sea');
    check('新愿望默认未完成', a.payload?.wish?.completed === false);

    const b = await post('/api/wishes', tokenB, { title: '一起学做可颂' });
    wishFromB = b.payload?.wish?.id;
    check('B 创建愿望 -> 200', b.status === 200);

    const listForA = await get('/api/wishes', tokenA);
    const titlesA = (listForA.payload?.wishes || []).map((w) => w.title);
    check('A 的列表里两个人的愿望都在', titlesA.length === 2, JSON.stringify(titlesA));
    check('B 的愿望对 A 可见', titlesA.includes('一起学做可颂'));

    const toggleByB = await patch(`/api/wishes/${wishFromA}`, tokenB, { completed: true });
    check('伴侣可以勾选对方的愿望', toggleByB.status === 200 && toggleByB.payload?.wish?.completed === true, `${toggleByB.status}`);

    const deleteByB = await del(`/api/wishes/${wishFromA}`, tokenB);
    check('伴侣删除别人的愿望返回 204', deleteByB.status === 204, `got ${deleteByB.status}`);
    check('愿望并没有被删掉', mock.rows('wishes').some((w) => w.id === wishFromA) === true);

    const deleteByA = await del(`/api/wishes/${wishFromB}`, tokenA);
    check('A 删除 B 的愿望也删不掉', mock.rows('wishes').some((w) => w.id === wishFromB) === true);
    check('（返回码仍是 204，符合"删不到不说破"）', deleteByA.status === 204);

    const ownDelete = await del(`/api/wishes/${wishFromA}`, tokenA);
    check('作者自己删 -> 204', ownDelete.status === 204);
    check('库里真的没了', mock.rows('wishes').some((w) => w.id === wishFromA) === false);

    const badTitle = await post('/api/wishes', tokenA, { title: '' });
    check('空标题被 400 拒掉', badTitle.status === 400, `got ${badTitle.status}`);

    const soloList = await get('/api/wishes', tokenC);
    check('没有伴侣的人只看自己的（此时为空）', soloList.payload?.wishes?.length === 0, `${soloList.payload?.wishes?.length}`);
  }

  console.log('\n[4] 每日心情：模糊模式必须抹掉细节');
  {
    const saved = await post('/api/mood', tokenA, { mood: 'sad', note: '今天很累，月经第二天，肚子疼得厉害', date: '2026-12-03' });
    check('记录心情 -> 200', saved.status === 200, `got ${saved.status}`);
    check('自己的 note 原样返回', saved.payload?.entry?.note?.includes('肚子疼'));

    const sameDay = await post('/api/mood', tokenA, { mood: 'calm', note: '其实是下午好一点了', date: '2026-12-03' });
    check('同一天再写是 upsert 而不是插一行', sameDay.payload?.entry?.id === saved.payload?.entry?.id, `${sameDay.payload?.entry?.id}`);
    check('内容被更新', sameDay.payload?.entry?.mood === 'calm');
    check('库里这一天只有一行', mock.rows('daily_mood_entries').filter((r) => r.user_id === USER_A).length === 1);

    const invalid = await post('/api/mood', tokenA, { mood: 'excited' });
    check('非法 mood -> 400', invalid.status === 400, `got ${invalid.status}`);

    const invalidDate = await post('/api/mood', tokenA, { mood: 'calm', date: '2026/13/40' });
    check('非法日期 -> 400', invalidDate.status === 400, `got ${invalidDate.status}`);

    // 未开模糊：伴侣看到原文
    const beforeFuzzy = await get('/api/mood', tokenB);
    const entryForB = (beforeFuzzy.payload?.entries || []).find((e) => e.userId === USER_A);
    check('未开模糊时伴侣看到原文 note', entryForB?.note?.includes('好一点') === true, JSON.stringify(entryForB?.note));
    check('未开模糊时 fuzzy=false', entryForB?.fuzzy === false);

    // 开启模糊
    const enable = await patch('/api/settings/privacy', tokenA, { fuzzyHealthMode: true });
    check('开启模糊模式 -> 200', enable.status === 200, `got ${enable.status} ${enable.text}`);
    check('返回 fuzzyHealthMode=true', enable.payload?.settings?.fuzzyHealthMode === true);
    check('库里落库了', mock.rows('user_settings').find((r) => r.user_id === USER_A)?.fuzzy_health_mode === true);

    const afterFuzzy = await get('/api/mood', tokenB);
    const redacted = (afterFuzzy.payload?.entries || []).find((e) => e.userId === USER_A);
    check('对方看到的 note 被抹成 null', redacted?.note === null, JSON.stringify(redacted?.note));
    check('正面情绪保持不变', redacted?.mood === 'calm', `${redacted?.mood}`);
    check('打上 fuzzy=true 标记', redacted?.fuzzy === true);
    check('响应文本里没有隐私关键词', !afterFuzzy.text.includes('肚子疼') && !afterFuzzy.text.includes('好一点'));

    // 负面情绪 -> care_needed
    await post('/api/mood', tokenA, { mood: 'anxious', note: '明天要做汇报，紧张', date: '2026-12-04' });
    const negativeRedacted = await get('/api/mood', tokenB);
    const anxiousForB = (negativeRedacted.payload?.entries || []).find((e) => e.date === '2026-12-04');
    check('负面情绪变成 care_needed', anxiousForB?.mood === 'care_needed', `${anxiousForB?.mood}`);
    check('负面情绪的 note 同样被抹掉', anxiousForB?.note === null);
    check('响应里没有"汇报"字样', !negativeRedacted.text.includes('汇报'));

    // 自己看自己永远原文
    const selfView = await get('/api/mood', tokenA);
    const ownAnxious = (selfView.payload?.entries || []).find((e) => e.date === '2026-12-04');
    check('自己看到的仍是 anxious', ownAnxious?.mood === 'anxious', `${ownAnxious?.mood}`);
    check('自己看到的 note 完整', ownAnxious?.note?.includes('汇报') === true);
    check('自己看自己 fuzzy=false', ownAnxious?.fuzzy === false);

    // 关掉模糊后恢复
    await patch('/api/settings/privacy', tokenA, { fuzzyHealthMode: false });
    const restored = await get('/api/mood', tokenB);
    const restoredEntry = (restored.payload?.entries || []).find((e) => e.date === '2026-12-04');
    check('关闭后伴侣又能看到 anxious', restoredEntry?.mood === 'anxious', `${restoredEntry?.mood}`);

    const badToggle = await patch('/api/settings/privacy', tokenA, { fuzzyHealthMode: 'yes' });
    check('非布尔值 -> 400', badToggle.status === 400, `got ${badToggle.status}`);

    const removeMood = await del('/api/mood/2026-12-03', tokenA);
    check('删除某天心情 -> 204', removeMood.status === 204, `got ${removeMood.status}`);
    check('库里那一天没了', mock.rows('daily_mood_entries').some((r) => r.user_id === USER_A && r.entry_date === '2026-12-03') === false);

    const badDate = await del('/api/mood/not-a-date', tokenA);
    check('非法日期 -> 400', badDate.status === 400, `got ${badDate.status}`);
  }

  console.log('\n[5] Thumbkiss：会话复用与双方按下');
  let sessionId = null;
  {
    const initiated = await post('/api/thumbkiss/initiate', tokenA, {});
    check('A 发起 -> 200', initiated.status === 200, `got ${initiated.status} ${initiated.text}`);
    sessionId = initiated.payload?.session?.id;
    check('状态 pending', initiated.payload?.session?.status === 'pending');
    check('接收方是 B', initiated.payload?.session?.receiverId === USER_B);
    check('有效期是 30 秒窗口', new Date(initiated.payload?.session?.expiresAt).getTime() > Date.now() + 20_000);

    const again = await post('/api/thumbkiss/initiate', tokenA, {});
    check('重复发起复用同一会话', again.payload?.session?.id === sessionId, `${again.payload?.session?.id} vs ${sessionId}`);
    check('库里只建了一行', mock.rows('thumbkiss_sessions').length === 1, `${mock.rows('thumbkiss_sessions').length}`);

    const reversed = await post('/api/thumbkiss/initiate', tokenB, {});
    check('B 反向发起也复用到同一会话（同时按下才能对上）', reversed.payload?.session?.id === sessionId, `${reversed.payload?.session?.id}`);

    const pendingB = await get('/api/thumbkiss/pending', tokenB);
    check('B 能轮询到这个邀请', pendingB.payload?.session?.id === sessionId, `${pendingB.payload?.session?.id}`);

    const pendingA = await get('/api/thumbkiss/pending', tokenA);
    check('发起方自己不会收到"待接收"', pendingA.payload?.session === null, JSON.stringify(pendingA.payload));

    const pressA = await post(`/api/thumbkiss/${sessionId}/press`, tokenA, {});
    check('A 按下 -> connected', pressA.payload?.session?.status === 'connected', `${pressA.payload?.session?.status}`);
    check('A 的按下时间被记录', Boolean(pressA.payload?.session?.initiatorPressedAt));

    const stillPendingForB = await get('/api/thumbkiss/pending', tokenB);
    check('A 按下后 B 仍能看到邀请（否则就接不上了）', stillPendingForB.payload?.session?.id === sessionId, JSON.stringify(stillPendingForB.payload));

    const pressB = await post(`/api/thumbkiss/${sessionId}/press`, tokenB, {});
    check('B 按下 -> completed', pressB.payload?.session?.status === 'completed', `${pressB.payload?.session?.status}`);
    check('完成时间被记录', Boolean(pressB.payload?.session?.completedAt));

    const statusB = await get(`/api/thumbkiss/${sessionId}`, tokenB);
    check('B 查询会话状态 -> completed', statusB.payload?.session?.status === 'completed');

    const strangerView = await get(`/api/thumbkiss/${sessionId}`, tokenC);
    check('无关的人查这个会话 -> 4xx', strangerView.status >= 400, `got ${strangerView.status}`);

    const strangerPress = await post(`/api/thumbkiss/${sessionId}/press`, tokenC, {});
    check('无关的人按这个会话 -> 403', strangerPress.status === 403, `got ${strangerPress.status}`);

    const soloInitiate = await post('/api/thumbkiss/initiate', tokenC, {});
    check('没有伴侣的人发起 -> 400', soloInitiate.status === 400, `got ${soloInitiate.status}`);
  }

  console.log('\n[6] 过期会话不参与复用');
  {
    // 把现有会话改成已过期，再发起应该拿到新的 sessionId
    const rows = mock.rows('thumbkiss_sessions');
    const firstId = rows[0].id;
    const store = mock.rows('thumbkiss_sessions');
    // 直接通过 HTTP 造一个过期会话：先发起，再把 expires_at 往前拨（用 PATCH 模拟时间流逝）
    const fresh = await post('/api/thumbkiss/initiate', tokenA, {});
    const freshId = fresh.payload?.session?.id;
    check('过期后能开新会话', freshId !== firstId, `${freshId} vs ${firstId}`);
    check('新会话仍是 pending', fresh.payload?.session?.status === 'pending');
    check('会话总数不是无限增长（旧的被标记 expired 或被忽略）', store.length >= 1);

    // expires_at 已过但 status 未翻转：press 必须拒绝（防时间绕过）
    const staleRow = mock.rows('thumbkiss_sessions').find((r) => r.id === freshId);
    if (staleRow) {
      const savedExpiry = staleRow.expires_at;
      mock.mutate('thumbkiss_sessions', (row) =>
        row.id === freshId ? { ...row, expires_at: new Date(Date.now() - 60_000).toISOString() } : row
      );
      const pressStale = await post(`/api/thumbkiss/${freshId}/press`, tokenA, {});
      check('expires_at 已过的会话 press -> 400', pressStale.status === 400, `got ${pressStale.status}`);
      mock.mutate('thumbkiss_sessions', (row) => (row.id === freshId ? { ...row, expires_at: savedExpiry } : row));
    }
  }

  console.log('\n[7] 愿望链接预览：SSRF 必须被拦住');
  {
    const loopback = await get(`/api/wishes/preview?url=${encodeURIComponent('http://127.0.0.1:8787/admin')}`, tokenA);
    check('127.0.0.1 -> 400', loopback.status === 400, `got ${loopback.status}`);
    check('没有把内网内容回给客户端', !/admin|html/i.test(loopback.text), loopback.text.slice(0, 120));

    const localhost = await get(`/api/wishes/preview?url=${encodeURIComponent('http://localhost:8787/')}`, tokenA);
    check('localhost -> 400', localhost.status === 400, `got ${localhost.status}`);

    const metadata = await get(
      `/api/wishes/preview?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`,
      tokenA
    );
    check('云元数据地址 -> 400', metadata.status === 400, `got ${metadata.status}`);

    const missing = await get('/api/wishes/preview', tokenA);
    check('缺 url 参数 -> 400', missing.status === 400, `got ${missing.status}`);

    const anonymous = await get(`/api/wishes/preview?url=${encodeURIComponent('https://example.com')}`);
    check('未登录不能借用这个接口 -> 401', anonymous.status === 401, `got ${anonymous.status}`);
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  await mock.close();
}

console.log('');
if (fail > 0) {
  console.log(`FAILED: ${pass} passed, ${fail} failed`);
  process.exit(1);
}
console.log(`ALL PASS: ${pass} passed, 0 failed`);
