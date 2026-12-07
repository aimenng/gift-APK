#!/usr/bin/env node
// 对着真实线上站点跑一遍完整业务链路（不是单元测试，是真请求 + 真数据库）。
//
//   node scripts/live-e2e.mjs                 # 跑完清理测试账号
//   node scripts/live-e2e.mjs --keep          # 保留测试账号与数据，便于手工登录看效果
//   SITE_URL=https://www.scu.codes node scripts/live-e2e.mjs
//
// 注册验证码正常是「邮箱里收到」的，测试拿不到邮件，所以这里默认直接写
// email_verifications 行（已知码 + bcrypt 密码），再走真实的 /register/verify：
// 生产代码不改一行，而且全程不发信、不产生退信。加 --with-mail 才真的走 request-code。

import crypto from 'node:crypto';
import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import { ensureProxyBridge } from './lib/proxyBridge.mjs';

// 站点域名走直连：经 Clash 反而会被 RST（Client network socket disconnected
// before secure TLS connection was established）。api.vercel.com / api.supabase.com
// 才需要代理，所以只把站点排除在代理之外。
const siteHost = new URL(process.env.SITE_URL || 'https://www.scu.codes').hostname;
process.env.NO_PROXY = [process.env.NO_PROXY, siteHost].filter(Boolean).join(',');
process.env.no_proxy = process.env.NO_PROXY;

await ensureProxyBridge();

const SITE = process.env.SITE_URL || 'https://www.scu.codes';
const KEEP = process.argv.includes('--keep');
const CODE = String(Math.floor(100000 + Math.random() * 900000));
const PASS = 'LiveE2E!2026';

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && l.includes('=') && !l.trimStart().startsWith('#'))
      .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
  );
}
const env = { ...readEnvFile('.secrets/platform.env'), ...process.env };
const TOKEN = env.SUPABASE_ACCESS_TOKEN;
const REF = env.SUPABASE_PROJECT_REF || 'wkfsvormfgpkxzzsrubv';
if (!TOKEN) { console.error('缺少 SUPABASE_ACCESS_TOKEN'); process.exit(2); }

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
let pass = 0;
const fails = [];
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fails.push(name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function withRetry(fn, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const transient = /ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket disconnected|fetch failed/i.test(String(e?.cause?.code || e?.message));
      if (!transient) throw e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw last;
}

async function sql(query) {
  return withRetry(async () => {
    const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`SQL HTTP ${r.status}: ${t.slice(0, 400)}`);
    try { return JSON.parse(t); } catch { return t; }
  });
}

async function api(path, { method = 'GET', token, body } = {}) {
  return withRetry(async () => {
    const r = await fetch(SITE + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html/empty */ }
    return { status: r.status, json, text };
  });
}

const stamp = Date.now();
const emailA = `e2e-a-${stamp}@example.com`;
const emailB = `e2e-b-${stamp}@example.com`;

// 上一次跑到一半崩了会留下 e2e-*@example.com 残留账号，先扫掉再开始，避免污染真实数据。
async function purgeStaleE2e() {
  const rows = await sql(`select id from public.users where email like 'e2e-%@example.com'`);
  const ids = (rows || []).map((r) => `'${r.id}'`).join(',');
  if (!ids) return 0;
  for (const t of ['thumbkiss_sessions', 'daily_mood_entries', 'diary_entries', 'wishes', 'memories', 'events', 'notifications', 'push_subscriptions', 'focus_stats', 'focus_timer_state', 'period_tracker_entries', 'user_settings']) {
    try { await sql(`delete from public.${t} where user_id in (${ids})`); } catch { /* 表可能没有 user_id */ }
  }
  await sql(`delete from public.binding_requests where requester_id in (${ids}) or target_user_id in (${ids})`).catch(() => {});
  await sql(`delete from public.users where id in (${ids})`);
  await sql(`delete from public.email_verifications where email like 'e2e-%@example.com'`).catch(() => {});
  return (rows || []).length;
}

const staleCount = await purgeStaleE2e();
if (staleCount) console.log(`（先清理了 ${staleCount} 个历史 e2e 残留账号）\n`);

console.log(`站点：${SITE}`);
console.log(`测试账号：${emailA} / ${emailB}\n`);

// ---------- 1. 注册 A ----------
// 默认「不发邮件」：直接写 email_verifications 行（bcrypt 密码 + 已知码的 sha256），
// 再走真实的 /register/verify。这样不碰 SMTP，不会给任何人邮箱灌退信。
// 想连邮件通道一起验，加 --with-mail（真实 request-code，会真的发信）。
const WITH_MAIL = process.argv.includes('--with-mail');
const q = (v) => `'${String(v).replace(/'/g, "''")}'`;

async function register(email) {
  if (WITH_MAIL) {
    const req = await api('/api/auth/register/request-code', { method: 'POST', body: { email, password: PASS } });
    if (req.status !== 200) throw new Error(`request-code ${email} -> ${req.status} ${req.text.slice(0, 200)}`);
    await sql(`update public.email_verifications set code_hash=${q(sha256(CODE))}, attempts=0,
               expires_at=timezone('utc', now()) + interval '10 minutes'
               where email=${q(email)} and purpose='signup'`);
  } else {
    const passwordHash = await bcrypt.hash(PASS, 10);
    await sql(`insert into public.email_verifications (email, purpose, code_hash, password_hash, expires_at, attempts, last_sent_at)
               values (${q(email)}, 'signup', ${q(sha256(CODE))}, ${q(passwordHash)},
                       timezone('utc', now()) + interval '10 minutes', 0, timezone('utc', now()))
               on conflict (email, purpose) do update set
                 code_hash = excluded.code_hash,
                 password_hash = excluded.password_hash,
                 expires_at = excluded.expires_at,
                 attempts = 0,
                 last_sent_at = excluded.last_sent_at`);
  }
  const ver = await api('/api/auth/register/verify', { method: 'POST', body: { email, code: CODE } });
  if (ver.status !== 201 && ver.status !== 200) throw new Error(`register/verify ${email} -> ${ver.status} ${ver.text.slice(0, 300)}`);
  return ver.json;
}

console.log('1. 注册（真实接口 + 真实验证码校验）');
const a = await register(emailA);
check('A 注册返回 token', Boolean(a?.token));
const b = await register(emailB);
check('B 注册返回 token', Boolean(b?.token));
check('A 拿到专属邀请码', Boolean(a?.user?.invitationCode), a?.user?.invitationCode);

// ---------- 2. 登录 ----------
console.log('\n2. 登录');
const loginA = await api('/api/auth/login', { method: 'POST', body: { email: emailA, password: PASS } });
check('A 用密码登录 200', loginA.status === 200, `status=${loginA.status}`);
const tokenA = loginA.json?.token || a.token;
const tokenB = b.token;
const badLogin = await api('/api/auth/login', { method: 'POST', body: { email: emailA, password: 'wrong-pass' } });
check('错密码被拒（401）', badLogin.status === 401, `status=${badLogin.status}`);

// ---------- 3. 绑定成为情侣 ----------
console.log('\n3. 绑定（A 用 B 的邀请码发起，B 接受）');
const inviteB = b.user.invitationCode;
const connect = await api('/api/settings/connect', { method: 'POST', token: tokenA, body: { inviteCode: inviteB } });
check('发起绑定 202 pending', connect.status === 202, `status=${connect.status}`);
const pending = await api('/api/bindings/pending', { token: b.token });
const reqId = pending.json?.requests?.[0]?.id || pending.json?.[0]?.id;
check('B 看到待处理请求', Boolean(reqId), JSON.stringify(pending.json)?.slice(0, 160));
const respond = await api(`/api/bindings/${reqId}/respond`, { method: 'POST', token: b.token, body: { action: 'accept' } });
check('B 接受绑定 200', respond.status === 200, `status=${respond.status}`);

// 重新签发（partner 变了，旧 token 仍可用但 payload 里 partner 是旧的）
const meA = await api('/api/auth/me', { token: tokenA });
check('A 的 me 里已出现 partner', Boolean(meA.json?.partner?.email === emailB || meA.json?.user?.partnerId || meA.json?.partner), JSON.stringify(meA.json)?.slice(0, 200));

// ---------- 4. 共享数据 ----------
console.log('\n4. 回忆 / 纪念日 / 日记 / 愿望 / 心情');
const mem = await api('/api/memories', { method: 'POST', token: tokenA, body: { title: '第一次一起看海', date: '2026-11-20', image: 'https://example.com/sea.jpg', rotation: 0 } });
check('创建回忆 200/201', [200, 201].includes(mem.status), `status=${mem.status} ${mem.text.slice(0, 120)}`);

const ev = await api('/api/events', { method: 'POST', token: tokenB, body: { title: '在一起一周年', date: '2026-12-24', type: 'anniversary' } });
check('创建纪念日 200/201', [200, 201].includes(ev.status), `status=${ev.status}`);

const diary = await api('/api/diary', { method: 'POST', token: tokenA, body: { content: '今天他给我带了烤红薯，超甜。', mood: 'happy', isPrivate: true } });
check('写私密日记 200/201', [200, 201].includes(diary.status), `status=${diary.status} ${diary.text.slice(0, 100)}`);

const wish = await api('/api/wishes', { method: 'POST', token: tokenB, body: { title: '一起去看极光', link: 'https://www.scu.codes' } });
check('添加共同愿望 200/201', [200, 201].includes(wish.status), `status=${wish.status}`);

const mood = await api('/api/mood', { method: 'POST', token: tokenA, body: { mood: 'calm', note: '今天很安稳' } });
check('上报今日心情 200/201', [200, 201].includes(mood.status), `status=${mood.status} ${mood.text.slice(0, 120)}`);

// 配偶可见性：A 的私密日记 B 不该看到
const diaryAsB = await api('/api/diary', { token: b.token });
const seesPrivate = (diaryAsB.json?.entries || diaryAsB.json?.diary || []).some((d) => d.content?.includes('烤红薯'));
check('私密日记对伴侣不可见', !seesPrivate, `B 看到 ${(diaryAsB.json?.entries || []).length} 条`);

// ---------- 5. 拇指标语 ----------
console.log('\n5. 拇指之吻（真实双端时序）');
const init = await api('/api/thumbkiss/initiate', { method: 'POST', token: tokenA });
const sessionId = init.json?.session?.id;
check('A 发起会话', Boolean(sessionId), `status=${init.status}`);
const pressA = await api(`/api/thumbkiss/${sessionId}/press`, { method: 'POST', token: tokenA });
check('A 按下 → connected', pressA.json?.session?.status === 'connected', pressA.json?.session?.status);
const pressB = await api(`/api/thumbkiss/${sessionId}/press`, { method: 'POST', token: b.token });
check('B 也按下 → completed', pressB.json?.session?.status === 'completed', pressB.json?.session?.status);

// ---------- 6. 状态聚合与通知 ----------
console.log('\n6. 聚合状态 / 通知 / 推送配置');
const state = await api('/api/app/state', { token: tokenA });
check('GET /api/app/state 200', state.status === 200, `status=${state.status}`);
const notif = await api('/api/notifications', { token: b.token });
const notifList = notif.json?.notifications || [];
check('B 收到通知（绑定/回忆等）', notif.status === 200 && notifList.length > 0,
  `status=${notif.status} count=${notifList.length} kinds=${[...new Set(notifList.map((n) => n.type))].join('|')}`);
const pubKey = await api('/api/push/public-key', { token: tokenA });
check('推送公钥可用', pubKey.status === 200, JSON.stringify(pubKey.json)?.slice(0, 120));

// ---------- 7. 越权检查 ----------
console.log('\n7. 越权与鉴权');
const noAuth = await api('/api/app/state');
check('无 token 被拒（401）', noAuth.status === 401, `status=${noAuth.status}`);
const third = await register(`e2e-c-${stamp}@example.com`);
const other = await api('/api/memories', { token: third.token });
const leaked = (other.json?.memories || other.json?.items || []).some((m) => m.title === '第一次一起看海');
check('第三个人看不到别人回忆', !leaked);

// ---------- 8. 清理 ----------
if (!KEEP) {
  const emails = [emailA, emailB, `e2e-c-${stamp}@example.com`];
  const ids = await sql(`select id from public.users where email in (${emails.map((e) => `'${e}'`).join(',')})`);
  const idList = (ids || []).map((r) => `'${r.id}'`).join(',');
  if (idList) {
    for (const t of ['thumbkiss_sessions', 'daily_mood_entries', 'diary_entries', 'wishes', 'memories', 'events', 'notifications', 'push_subscriptions', 'focus_stats', 'focus_timer_state', 'period_tracker_entries', 'user_settings']) {
      try { await sql(`delete from public.${t} where user_id in (${idList})`); } catch { /* 表可能没有 user_id */ }
    }
    await sql(`delete from public.binding_requests where requester_id in (${idList}) or target_user_id in (${idList})`).catch(() => {});
    await sql(`delete from public.users where id in (${idList})`);
    await sql(`delete from public.email_verifications where email in (${emails.map((e) => `'${e}'`).join(',')})`);
    console.log('\n已清理测试账号与数据。');
  }
} else {
  console.log(`\n已保留测试账号：${emailA} / ${emailB}，密码 ${PASS}`);
}

console.log(`\n合计：${pass} PASS / ${fails.length} FAIL`);
if (fails.length) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
