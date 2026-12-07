#!/usr/bin/env node
/**
 * 造一个「演示账号」：几条回忆、两个纪念日、一条日记，可选连一个伴侣账号一起绑好。
 * 走的全是线上真实接口；注册码用 Supabase Management API 直接写 email_verifications，不发真实邮件。
 *
 * 用法：
 *   node scripts/seed-demo-account.mjs --images ./docs/demo-photos [--partner]
 *   node scripts/seed-demo-account.mjs --clean
 *
 * --images 目录里的 jpg/png 会被轮流用作回忆配图（没有图片时脚本直接退出，
 * 不会往库里塞假 URL）。--clean 会把演示账号和它的伴侣账号一起删掉。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ensureProxyBridge } from './lib/proxyBridge.mjs';

// Node 20.0–20.10 没有 import.meta.dirname，用 URL 换算保证 README 写的 Node 20+ 都成立。
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require_ = createRequire(path.join(ROOT, 'package.json'));
const bcrypt = require_('bcryptjs');

const SITE = process.env.SITE_URL || 'https://www.scu.codes';
const PROJECT_REF = 'wkfsvormfgpkxzzsrubv';

// 和 live-e2e 一样的网络处理：站点域名走直连（经 Clash 反而会被 RST），
// Supabase 管理 API 需要系统代理，先让 proxyBridge 按需把自身重跑一遍。
const siteHost = new URL(SITE).hostname;
process.env.NO_PROXY = [process.env.NO_PROXY, siteHost].filter(Boolean).join(',');
process.env.no_proxy = process.env.NO_PROXY;
await ensureProxyBridge(`https://api.supabase.com/v1/projects/${PROJECT_REF}`);

const EMAIL = 'demo-xlgift@example.com';
const PARTNER_EMAIL = 'demo2-xlgift@example.com';
const PASS = 'LiveE2E!2026';
const CODE = '246810';
const CODE_PARTNER = '135790';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const envText = fs.readFileSync(path.join(ROOT, '.secrets/platform.env'), 'utf8');
const PAT = (envText.match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m) || [])[1]?.trim();
if (!PAT) throw new Error('缺少 SUPABASE_ACCESS_TOKEN（放在 .secrets/platform.env）');

const sql = async (query, attempt = 1) => {
  try {
    const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${PAT}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`SQL ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  } catch (error) {
    if (attempt < 4 && /fetch failed|ECONNRESET|socket/i.test(String(error))) {
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      return sql(query, attempt + 1);
    }
    throw error;
  }
};

const api = async (pathname, init = {}, token) => {
  const res = await fetch(`${SITE}${pathname}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
};

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

/** 写操作一律要 2xx，否则直接失败——半成品演示账号比没有更坑。 */
const must = (res, label) => {
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`${label} 失败：${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  }
  return res.body;
};
const emails = [EMAIL, PARTNER_EMAIL].map((e) => `'${e}'`).join(',');
const ownerFilter = `(select id from public.users where email in (${emails}))`;

const clean = async () => {
  await sql(`
    delete from public.diary_entries where user_id in ${ownerFilter};
    delete from public.wishes where user_id in ${ownerFilter};
    delete from public.daily_mood_entries where user_id in ${ownerFilter};
    delete from public.memories where user_id in ${ownerFilter};
    delete from public.events where user_id in ${ownerFilter};
    delete from public.binding_requests where requester_user_id in ${ownerFilter} or target_user_id in ${ownerFilter};
    delete from public.email_verifications where email in (${emails});
    update public.users set partner_id = null where id in ${ownerFilter};
    delete from public.users where email in (${emails});
  `);
  console.log('已清理演示账号');
};

if (has('--clean')) {
  await clean();
  process.exit(0);
}

const imageDir = valueOf('--images');
if (!imageDir) {
  console.error('需要 --images <目录>：放几张 jpg/png 当回忆配图');
  process.exit(1);
}
const images = fs
  .readdirSync(path.resolve(ROOT, imageDir))
  .filter((f) => /\.(jpe?g|png|webp)$/i.test(f))
  .sort()
  .map((f) => path.resolve(ROOT, imageDir, f));
if (!images.length) {
  console.error(`${imageDir} 里没有 jpg/png`);
  process.exit(1);
}
const toDataUrl = (file) => {
  const ext = path.extname(file).slice(1).toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
};

await clean();

const register = async (email, code) => {
  const passwordHash = await bcrypt.hash(PASS, 10);
  await sql(`
    insert into public.email_verifications (email, purpose, code_hash, password_hash, expires_at, attempts, last_sent_at)
    values ('${email}', 'signup', '${sha256(code)}', '${passwordHash}', now() + interval '10 minutes', 0, now());
  `);
  const res = await api('/api/auth/register/verify', { method: 'POST', body: JSON.stringify({ email, code }) });
  if (!res.body?.token) throw new Error(`注册 ${email} 失败：${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  return res.body;
};

const main = await register(EMAIL, CODE);
console.log('主账号', EMAIL, '邀请码', main.user?.invitationCode);

for (const [i, item] of [
  { title: '第一次一起看海', date: '2025-06-14' },
  { title: '我们做的第一顿饭', date: '2025-07-02' },
  { title: '一起看的日落', date: '2025-09-21' },
].entries()) {
  const res = await api(
    '/api/memories',
    { method: 'POST', body: JSON.stringify({ ...item, image: toDataUrl(images[i % images.length]) }) },
    main.token,
  );
  must(res, `回忆「${item.title}」`);
  console.log('回忆', res.status, item.title);
}

for (const event of [
  { title: '我们在一起的日子', date: '2025-05-24', type: 'anniversary', subtitle: '每年的今天都要庆祝' },
  { title: '第一次旅行', date: '2025-08-08', type: 'anniversary', subtitle: '去了海边那座小城' },
]) {
  const res = await api('/api/events', { method: 'POST', body: JSON.stringify(event) }, main.token);
  must(res, `纪念日「${event.title}」`);
  console.log('纪念日', res.status, event.title);
}

const diary = await api(
  '/api/diary',
  { method: 'POST', body: JSON.stringify({ content: '今天路过那家小店，想起你说要带我去吃。', mood: 'calm' }) },
  main.token,
);
must(diary, '日记');
console.log('日记', diary.status);

if (has('--partner')) {
  const partner = await register(PARTNER_EMAIL, CODE_PARTNER);
  must(await api('/api/auth/profile', { method: 'PATCH', body: JSON.stringify({ name: '小鹿' }) }, partner.token), '设置伴侣昵称');
  must(await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ togetherDate: '2025-05-24' }) }, main.token), '设置开始日期');
  const connect = await api(
    '/api/settings/connect',
    { method: 'POST', body: JSON.stringify({ inviteCode: main.user.invitationCode }) },
    partner.token,
  );
  if (connect.status === 202) {
    const pending = await api('/api/bindings/pending', {}, main.token);
    const id = pending.body?.requests?.[0]?.id;
    if (!id) throw new Error('绑定请求 202 但主账号看不到待确认请求');
    const accepted = await api(`/api/bindings/${id}/respond`, { method: 'POST', body: JSON.stringify({ action: 'accept' }) }, main.token);
    must(accepted, '同意绑定');
    console.log('绑定', accepted.status, accepted.body?.message);
  } else {
    must(connect, '建立绑定');
    console.log('绑定', connect.status, connect.body?.message);
  }
}

console.log('\n主账号 token:', main.token);
