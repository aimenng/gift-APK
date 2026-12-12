// QA 审计：回忆（memories）领域边界测试。
//
// 目的：像测试员一样，把「添加照片」这条链路上的输入边界、权限边界、去重、
// 日期合法性、图片白名单逐个打一遍，找出真实的缺陷而不是只读代码。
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
    memories: [],
  },
});

await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-qa-memories-${process.pid}.env`);
await fsp.writeFile(
  envFile,
  [
    `SUPABASE_URL=${mock.url}`,
    'SUPABASE_SERVICE_ROLE_KEY=integration-test-service-role-key',
    `JWT_SECRET=${JWT_SECRET}`,
    'AUTH_UNIFORM_MIN_LATENCY_MS=0',
    // 测试里不碰真实图片桶：data URL 原样落库，断言只关心校验层。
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

const post = (p, token, body) => call('POST', p, { token, body });
const patch = (p, token, body) => call('PATCH', p, { token, body });
const del = (p, token) => call('DELETE', p, { token });

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"></svg>').toString('base64')}`;
const rows = () => mock.rows('memories');
const brief = (r) => `${r.status} ${r.text ? r.text.slice(0, 160) : ''}`;

console.log('\n[1] 添加回忆：正常路径');
let memoryId = null;
{
  const created = await post('/api/memories', tokenA, { title: '第一次看海', date: '2026-05-03', image: PNG });
  check('创建 -> 201', created.status === 201, brief(created));
  memoryId = created.payload?.memory?.id;
  check('返回 id', Boolean(memoryId), brief(created));
  check('日期归一化为 YYYY-MM-DD', created.payload?.memory?.date === '2026-05-03', brief(created));
  check('库里真的落了一行', rows().length === 1, `rows=${rows().length}`);

  const slashed = await post('/api/memories', tokenA, { title: '斜杠日期', date: '2026/2/3', image: PNG });
  check('2026/2/3 被接受并归一化', slashed.status === 201 && slashed.payload?.memory?.date === '2026-02-03', brief(slashed));
}

console.log('\n[2] 日期合法性：不存在的日期必须 400，不能落库');
{
  const before = rows().length;
  for (const bad of ['2026-02-30', '2026-13-01', '2026-01-32']) {
    const r = await post('/api/memories', tokenA, { title: '不存在的日子', date: bad, image: PNG });
    check(`${bad} -> 400`, r.status === 400, `got ${r.status}`);
  }
  const junk = await post('/api/memories', tokenA, { title: '乱写', date: 'not-a-date', image: PNG });
  check('not-a-date -> 400', junk.status === 400, `got ${junk.status}`);
  check('非法日期一条都没落库', rows().length === before, `before=${before} after=${rows().length}`);
}

console.log('\n[3] 文本边界：空白/超长/非字符串');
{
  const blank = await post('/api/memories', tokenA, { title: '   ', date: '2026-05-04', image: PNG });
  check('全空白标题 -> 400', blank.status === 400, `got ${blank.status}`);
  const long = await post('/api/memories', tokenA, { title: 'x'.repeat(200), date: '2026-05-04', image: PNG });
  check('超长标题 -> 400', long.status === 400, `got ${long.status}`);
  const numeric = await post('/api/memories', tokenA, { title: 12345, date: '2026-05-04', image: PNG });
  check('数字标题 -> 400', numeric.status === 400, `got ${numeric.status}`);
  const noImage = await post('/api/memories', tokenA, { title: '没图', date: '2026-05-04' });
  check('缺 image -> 400', noImage.status === 400, `got ${noImage.status}`);
}

console.log('\n[4] 图片字段：白名单、类型与格式');
{
  const js = await post('/api/memories', tokenA, { title: '脚本协议', date: '2026-05-05', image: 'javascript:alert(1)' });
  check('javascript: 图片 -> 400', js.status === 400, `got ${js.status}`);
  const relative = await post('/api/memories', tokenA, { title: '任意相对路径', date: '2026-05-05', image: '/foo/bar.png' });
  check('任意相对路径 -> 400', relative.status === 400, `got ${relative.status}`);
  const insecure = await post('/api/memories', tokenA, { title: '明文外链', date: '2026-05-05', image: 'http://evil.example/beacon.png' });
  check('http:// 外链 -> 400', insecure.status === 400, `got ${insecure.status}`);
  const numericImage = await post('/api/memories', tokenA, { title: '数字图片', date: '2026-05-05', image: 12345 });
  check('数字 image -> 400', numericImage.status === 400, `got ${numericImage.status}`);
  const svg = await post('/api/memories', tokenA, { title: 'SVG 注入', date: '2026-05-05', image: SVG });
  check('image/svg+xml data URL -> 400（不能进图片桶）', svg.status === 400, `got ${svg.status}`);
  const html = await post('/api/memories', tokenA, {
    title: '伪装成图片的 HTML',
    date: '2026-05-05',
    image: `data:image/html;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`,
  });
  check('image/html data URL -> 400', html.status === 400, `got ${html.status}`);
  const https = await post('/api/memories', tokenA, { title: '合法外链', date: '2026-05-05', image: 'https://images.unsplash.com/photo-1?w=200' });
  check('https:// 外链 -> 201', https.status === 201, brief(https));
  const longUrl = await post('/api/memories', tokenA, {
    title: '超长外链',
    date: '2026-05-06',
    image: `https://images.unsplash.com/${'a'.repeat(4000)}`,
  });
  check('超长外链（>2048）-> 400', longUrl.status === 400, `got ${longUrl.status}`);
}

console.log('\n[5] 幂等：同一内容重复提交');
{
  const before = rows().length;
  const first = await post('/api/memories', tokenA, { title: '去重样本', date: '2026-06-01', image: PNG });
  const second = await post('/api/memories', tokenA, { title: '去重样本', date: '2026-06-01', image: PNG });
  check('第二次返回 200 deduped', second.status === 200 && second.payload?.deduped === true, brief(second));
  check('只多落了一行', rows().length === before + 1, `before=${before} after=${rows().length}`);
  check('返回同一个 id', second.payload?.memory?.id === first.payload?.memory?.id, brief(second));
}

console.log('\n[6] 权限边界：别人的回忆改不了、删不掉');
{
  const strangerPatch = await patch(`/api/memories/${memoryId}`, tokenB, { title: '被改掉的标题' });
  check('B 改 A 的回忆 -> 404', strangerPatch.status === 404, `got ${strangerPatch.status}`);
  check('库里标题没变', rows().find((r) => r.id === memoryId)?.title === '第一次看海');
  const before = rows().length;
  const strangerDelete = await del(`/api/memories/${memoryId}`, tokenB);
  check('B 删 A 的回忆 -> 404 且删不掉', strangerDelete.status === 404, `got ${strangerDelete.status}`);
  check('库里行数不变', rows().length === before, `before=${before} after=${rows().length}`);
  const missing = await patch('/api/memories/00000000-0000-4000-8000-000000000000', tokenA, { title: '不存在' });
  check('改不存在的回忆 -> 404', missing.status === 404, `got ${missing.status}`);
}

console.log('\n[7] 编辑：合法更新与空更新');
{
  const edited = await patch(`/api/memories/${memoryId}`, tokenA, { title: '第一次看海（改）', date: '2026-05-04' });
  check('编辑 -> 200', edited.status === 200, brief(edited));
  check('标题更新生效', rows().find((r) => r.id === memoryId)?.title === '第一次看海（改）');
  check('日期更新生效', rows().find((r) => r.id === memoryId)?.date === '2026-05-04');
  const empty = await patch(`/api/memories/${memoryId}`, tokenA, {});
  check('空 body -> 400', empty.status === 400, `got ${empty.status}`);
  const badDate = await patch(`/api/memories/${memoryId}`, tokenA, { date: '2026-02-30' });
  check('编辑成不存在的日期 -> 400', badDate.status === 400, `got ${badDate.status}`);
  const numericTitle = await patch(`/api/memories/${memoryId}`, tokenA, { title: 99 });
  check('编辑标题为数字 -> 400', numericTitle.status === 400, `got ${numericTitle.status}`);
  const badImage = await patch(`/api/memories/${memoryId}`, tokenA, { image: 'javascript:alert(1)' });
  check('编辑成非法图片 -> 400', badImage.status === 400, `got ${badImage.status}`);
}

console.log('\n[8] 批量上传：数量、字段与格式');
{
  const before = rows().length;
  const batch = await post('/api/memories/batch', tokenA, {
    memories: [
      { title: '批量一', date: '2026-07-01', image: PNG },
      { title: '批量二', date: '2026-07-02', image: PNG },
    ],
  });
  check('批量 2 条 -> 201', batch.status === 201, brief(batch));
  check('库里多了 2 行', rows().length === before + 2, `before=${before} after=${rows().length}`);

  // 幂等：同一批内容重放（双击 / 弱网重试）必须命中去重，不再落第二套。
  const replay = await post('/api/memories/batch', tokenA, {
    memories: [
      { title: '批量一', date: '2026-07-01', image: PNG },
      { title: '批量二', date: '2026-07-02', image: PNG },
    ],
  });
  check('同一批重放 -> 200 deduped', replay.status === 200 && replay.payload?.deduped === true, brief(replay));
  check('重放没有新增行', rows().length === before + 2, `rows=${rows().length}`);
  check('重放返回同样两条', Array.isArray(replay.payload?.memories) && replay.payload.memories.length === 2, brief(replay));

  const otherBatch = await post('/api/memories/batch', tokenA, {
    memories: [{ title: '批量三', date: '2026-07-07', image: PNG }],
  });
  check('不同内容不受去重影响 -> 201', otherBatch.status === 201, brief(otherBatch));
  check('不同内容确实新增一行', rows().length === before + 3, `rows=${rows().length}`);

  const rotatedBatch = await post('/api/memories/batch', tokenA, {
    memories: [{ title: '批量一', date: '2026-07-01', image: PNG, rotation: 90 }],
  });
  check('rotation 不同不被误判重复 -> 201', rotatedBatch.status === 201, brief(rotatedBatch));

  const emptyItems = await post('/api/memories/batch', tokenA, { memories: [] });
  check('空数组 -> 400', emptyItems.status === 400, `got ${emptyItems.status}`);
  const tooMany = await post('/api/memories/batch', tokenA, {
    memories: Array.from({ length: 31 }, (_, i) => ({ title: `第${i}张`, date: '2026-07-03', image: PNG })),
  });
  check('31 条 -> 400', tooMany.status === 400, `got ${tooMany.status}`);
  const missingImage = await post('/api/memories/batch', tokenA, {
    memories: [{ title: '没图', date: '2026-07-04' }],
  });
  check('某项缺 image -> 400', missingImage.status === 400, `got ${missingImage.status}`);
  const badDate = await post('/api/memories/batch', tokenA, {
    memories: [{ title: '坏日期', date: '2026-02-30', image: PNG }],
  });
  check('某项日期不存在 -> 400', badDate.status === 400, `got ${badDate.status}`);
  const svgItem = await post('/api/memories/batch', tokenA, {
    memories: [{ title: 'SVG', date: '2026-07-05', image: SVG }],
  });
  check('某项是 SVG -> 400', svgItem.status === 400, `got ${svgItem.status}`);
  const objectImage = await post('/api/memories/batch', tokenA, {
    memories: [{ title: '对象图片', date: '2026-07-06', image: { a: 1 } }],
  });
  check('某项 image 是对象 -> 400', objectImage.status === 400, `got ${objectImage.status}`);
}

console.log('\n[9] 删除：自己的能删');
{
  const before = rows().length;
  const removed = await del(`/api/memories/${memoryId}`, tokenA);
  check('删除 -> 204', removed.status === 204, `got ${removed.status}`);
  check('库里真的没了', rows().length === before - 1 && !rows().some((r) => r.id === memoryId));
}

console.log('\n[10] 模糊占位图（imageBlur）：白名单、长度与清除语义');
{
  const BLUR = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAEBAQEBAQ==';
  const rowOf = (id) => rows().find((r) => r.id === id);

  const withBlur = await post('/api/memories', tokenA, {
    title: '带占位图',
    date: '2026-08-01',
    image: PNG,
    imageBlur: BLUR,
  });
  const blurId = withBlur.payload?.memory?.id;
  check('带 imageBlur -> 201', withBlur.status === 201, brief(withBlur));
  check('响应里带回了 imageBlur', withBlur.payload?.memory?.imageBlur === BLUR, brief(withBlur));
  check('库里 image_blur 落的是原值', rowOf(blurId)?.image_blur === BLUR);

  const noBlur = await post('/api/memories', tokenA, { title: '没有占位图', date: '2026-08-02', image: PNG });
  check('不带 imageBlur -> 201', noBlur.status === 201, brief(noBlur));
  check('响应里 imageBlur 是空串而不是 null', noBlur.payload?.memory?.imageBlur === '', brief(noBlur));
  check('库里 image_blur 是 null', rowOf(noBlur.payload?.memory?.id)?.image_blur === null);

  const blankBlur = await post('/api/memories', tokenA, { title: '空白占位图', date: '2026-08-03', image: PNG, imageBlur: '   ' });
  check('空白 imageBlur 当作没有 -> 201', blankBlur.status === 201, brief(blankBlur));
  check('空白 imageBlur 落库是 null', rowOf(blankBlur.payload?.memory?.id)?.image_blur === null);

  const before = rows().length;
  const numericBlur = await post('/api/memories', tokenA, { title: '数字占位图', date: '2026-08-04', image: PNG, imageBlur: 12345 });
  check('数字 imageBlur -> 400', numericBlur.status === 400, `got ${numericBlur.status}`);
  const linkBlur = await post('/api/memories', tokenA, {
    title: '外链占位图',
    date: '2026-08-04',
    image: PNG,
    imageBlur: 'https://images.unsplash.com/photo-1?w=20',
  });
  check('https:// 占位图 -> 400', linkBlur.status === 400, `got ${linkBlur.status}`);
  const svgBlur = await post('/api/memories', tokenA, { title: 'SVG 占位图', date: '2026-08-04', image: PNG, imageBlur: SVG });
  check('image/svg+xml 占位图 -> 400', svgBlur.status === 400, `got ${svgBlur.status}`);
  const hugeBlur = await post('/api/memories', tokenA, {
    title: '超长占位图',
    date: '2026-08-04',
    image: PNG,
    imageBlur: `data:image/jpeg;base64,${'A'.repeat(5000)}`,
  });
  check('超长 imageBlur（>4096）-> 400', hugeBlur.status === 400, `got ${hugeBlur.status}`);
  check('非法 imageBlur 一条都没落库', rows().length === before, `before=${before} after=${rows().length}`);

  const batchBlur = await post('/api/memories/batch', tokenA, {
    memories: [{ title: '批量占位图', date: '2026-08-05', image: PNG, imageBlur: BLUR }],
  });
  check('批量带 imageBlur -> 201', batchBlur.status === 201, brief(batchBlur));
  check('批量响应里带回了 imageBlur', batchBlur.payload?.memories?.[0]?.imageBlur === BLUR, brief(batchBlur));
  const batchBadBlur = await post('/api/memories/batch', tokenA, {
    memories: [{ title: '批量坏占位图', date: '2026-08-06', image: PNG, imageBlur: 'javascript:alert(1)' }],
  });
  check('批量某项 imageBlur 非法 -> 400', batchBadBlur.status === 400, `got ${batchBadBlur.status}`);

  // 只改标题：占位图必须留着，否则老照片一编辑就退回「加载前高度为 0」。
  const titleOnly = await patch(`/api/memories/${blurId}`, tokenA, { title: '带占位图（改标题）' });
  check('只改标题 -> 200', titleOnly.status === 200, brief(titleOnly));
  check('只改标题不清掉占位图', rowOf(blurId)?.image_blur === BLUR);

  // 换了图却没给新占位图：旧模糊图和新图对不上，必须清掉。
  const swapped = await patch(`/api/memories/${blurId}`, tokenA, { image: PNG });
  check('换图不带 imageBlur -> 200', swapped.status === 200, brief(swapped));
  check('换图后占位图被清掉', rowOf(blurId)?.image_blur === null);

  const resupplied = await patch(`/api/memories/${blurId}`, tokenA, { imageBlur: BLUR });
  check('单独补 imageBlur -> 200', resupplied.status === 200, brief(resupplied));
  check('单独补的占位图落库', rowOf(blurId)?.image_blur === BLUR);

  const badBlurPatch = await patch(`/api/memories/${blurId}`, tokenA, { imageBlur: 'not-a-data-url' });
  check('编辑成非法 imageBlur -> 400', badBlurPatch.status === 400, `got ${badBlurPatch.status}`);
  check('非法编辑没有改坏库里的占位图', rowOf(blurId)?.image_blur === BLUR);
}

console.log(`\nQA memories: ${pass} passed, ${fail} failed`);
if (fail) {
  console.log('\n失败项：');
  for (const item of failures) console.log(`  - ${item}`);
}
await new Promise((resolve) => server.close(resolve));
process.exit(fail ? 1 : 0);
