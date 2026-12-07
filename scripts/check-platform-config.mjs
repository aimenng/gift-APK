// 平台连通性自检：Vercel 项目状态 / 环境变量 / Supabase 项目 / 站点可达性。
//
// 用法：
//   npm run check:platform
// 凭证来源（优先级从高到低）：
//   1. 环境变量 VERCEL_TOKEN / SUPABASE_ACCESS_TOKEN
//   2. .secrets/platform.env（gitignored，格式 KEY=VALUE）
//
// 没有凭证不报错，只标 SKIP 并告诉你缺什么、去哪拿。
// 退出码：0 = 没有可修的 FAIL；1 = 有 FAIL（缺凭证只算 SKIP）。
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookup } from 'node:dns/promises';
import { ensureProxyBridge } from './lib/proxyBridge.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SECRETS_FILE = join(ROOT, '.secrets', 'platform.env');

function loadEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (value) out[key] = value;
  }
  return out;
}

const fileEnv = loadEnvFile(SECRETS_FILE);
const VERCEL_TOKEN = process.env.VERCEL_TOKEN || fileEnv.VERCEL_TOKEN || '';
const SUPABASE_TOKEN = process.env.SUPABASE_ACCESS_TOKEN || fileEnv.SUPABASE_ACCESS_TOKEN || '';
const SUPABASE_URL = process.env.SUPABASE_URL || fileEnv.SUPABASE_URL || '';
const SITE_URL = process.env.SITE_URL || fileEnv.SITE_URL || '';

const rows = [];
const record = (level, name, detail) => {
  rows.push({ level, name, detail });
  const tag = level === 'PASS' ? 'OK  ' : level === 'FAIL' ? 'FAIL' : level === 'WARN' ? 'WARN' : 'SKIP';
  console.log(`${tag}  ${name}${detail ? `  — ${detail}` : ''}`);
};

async function getJson(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

// ---------- Vercel ----------
async function checkVercel() {
  if (!VERCEL_TOKEN) {
    record('SKIP', 'Vercel Token', '未提供。去 https://vercel.com/account/tokens 创建后写入 .secrets/platform.env 的 VERCEL_TOKEN');
    return;
  }
  const who = await getJson('https://api.vercel.com/v2/user', VERCEL_TOKEN);
  if (who.status !== 200) {
    record('FAIL', 'Vercel Token', `无效（HTTP ${who.status}）：${JSON.stringify(who.body).slice(0, 160)}`);
    return;
  }
  record('PASS', 'Vercel Token', `账号 ${who.body?.user?.email || who.body?.user?.username || '(unknown)'}`);

  const projects = await getJson('https://api.vercel.com/v9/projects?limit=100', VERCEL_TOKEN);
  if (projects.status !== 200) {
    record('FAIL', 'Vercel 项目列表', `HTTP ${projects.status}`);
    return;
  }
  const list = projects.body?.projects || [];
  const project = list.find((p) => /gift/i.test(p.name));
  if (!project) {
    record('FAIL', '定位 gift 项目', `未找到（账号下 ${list.length} 个项目：${list.map((p) => p.name).join(', ') || '无'}）`);
    return;
  }
  record('PASS', '定位 gift 项目', `${project.name}（id=${project.id}）`);

  const sso = project.ssoProtection;
  const pwd = project.passwordProtection;
  if (sso) {
    record('FAIL', 'Deployment Protection', `Vercel Authentication 开着（ssoProtection=${JSON.stringify(sso).slice(0, 80)}），公网访问会被 302 到 SSO`);
  } else if (pwd) {
    record('WARN', 'Deployment Protection', '密码保护开启');
  } else {
    record('PASS', 'Deployment Protection', '未开启，站点可公网访问');
  }

  const envs = await getJson(`https://api.vercel.com/v9/projects/${project.id}/env?decrypt=false`, VERCEL_TOKEN);
  if (envs.status !== 200) {
    record('FAIL', '读取环境变量', `HTTP ${envs.status}`);
  } else {
    const items = envs.body?.envs || [];
    const keys = new Set(items.map((e) => e.key));
    const required = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'JWT_SECRET'];
    const missing = required.filter((k) => !keys.has(k));
    if (missing.length) {
      record('FAIL', '后端必需环境变量', `缺 ${missing.join(', ')}（现有：${[...keys].sort().join(', ') || '无'}）`);
    } else {
      record('PASS', '后端必需环境变量', `${required.length} 个齐全（共 ${keys.size} 个）`);
    }
    const urlValue = items.find((e) => e.key === 'SUPABASE_URL');
    if (urlValue) {
      const host = String(urlValue.value || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      if (host) {
        try {
          await lookup(host);
          record('PASS', 'SUPABASE_URL 可解析', host);
        } catch (error) {
          record('FAIL', 'SUPABASE_URL 可解析', `${host} 解析失败（${error.code}）——项目已删除或写错`);
        }
      }
    }
  }

  const domains = await getJson(`https://api.vercel.com/v9/projects/${project.id}/domains`, VERCEL_TOKEN);
  const domainList = domains.body?.domains || [];
  const prodDomain = domainList.map((d) => d.name).find((n) => !n.includes('vercel.app')) || domainList[0]?.name;
  record(
    domainList.length ? 'PASS' : 'WARN',
    '项目域名',
    domainList.length ? domainList.map((d) => d.name).join(', ') : '没有绑定自定义域名（只有 vercel.app 分配域名）',
  );
  return prodDomain;
}

// ---------- Supabase ----------
async function checkSupabase() {
  if (!SUPABASE_TOKEN) {
    record('SKIP', 'Supabase Token', '未提供。去 https://supabase.com/dashboard/account/tokens 生成后写入 SUPABASE_ACCESS_TOKEN');
  } else {
    const projects = await getJson('https://api.supabase.com/v1/projects', SUPABASE_TOKEN);
    if (projects.status !== 200) {
      record('FAIL', 'Supabase Token', `无效（HTTP ${projects.status}）：${JSON.stringify(projects.body).slice(0, 160)}`);
    } else {
      const list = Array.isArray(projects.body) ? projects.body : [];
      const alive = list.filter((p) => p.status === 'ACTIVE_HEALTHY' || p.status === 'ACTIVE');
      if (!list.length) {
        record('FAIL', 'Supabase 项目', '账号下没有任何项目 —— 需要新建一个');
      } else if (!alive.length) {
        record('FAIL', 'Supabase 项目', `${list.length} 个但都不健康：${list.map((p) => `${p.name}=${p.status}`).join(', ')}`);
      } else {
        record('PASS', 'Supabase 项目', alive.map((p) => `${p.name}(${p.id})`).join(', '));
      }
    }
  }

  if (!SUPABASE_URL) {
    record('SKIP', 'SUPABASE_URL 环境值', '本地未设置；Vercel 侧由上面的环境变量检查覆盖');
    return;
  }
  const host = String(SUPABASE_URL).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  try {
    await lookup(host);
    record('PASS', '本地 SUPABASE_URL 可解析', host);
  } catch (error) {
    record('FAIL', '本地 SUPABASE_URL 可解析', `${host} 解析失败（${error.code}）`);
  }
}

// ---------- 站点可达性 ----------
async function checkSite(domain) {
  const targets = [];
  if (SITE_URL) targets.push(SITE_URL.replace(/\/$/, ''));
  if (domain) targets.push(`https://${domain}`);
  if (!targets.length) {
    record('SKIP', '站点 /api/health', '没有可用域名（给 SITE_URL，或先提供 Vercel Token）');
    return;
  }
  for (const base of targets) {
    try {
      const response = await fetch(`${base}/api/health`, { redirect: 'manual' });
      if (response.status === 200) {
        const text = await response.text();
        record('PASS', `站点 ${base}/api/health`, `200 ${text.slice(0, 120).replace(/\s+/g, ' ')}`);
      } else if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location') || '';
        record('FAIL', `站点 ${base}/api/health`, `${response.status} 重定向到 ${location.slice(0, 100)}（部署保护未关闭）`);
      } else {
        record('FAIL', `站点 ${base}/api/health`, `HTTP ${response.status}`);
      }
    } catch (error) {
      record('FAIL', `站点 ${base}/api/health`, error.message.slice(0, 120));
    }
  }
}

async function main() {
  await ensureProxyBridge();
  console.log('平台自检 —— Vercel / Supabase\n');
  if (!existsSync(SECRETS_FILE)) {
    console.log(`（没有找到 ${SECRETS_FILE}，只看环境变量；见 docs/PLATFORM_ACCESS.md）\n`);
  }
  const domain = await checkVercel();
  await checkSupabase();
  await checkSite(domain);

  const fails = rows.filter((r) => r.level === 'FAIL');
  const warns = rows.filter((r) => r.level === 'WARN');
  const skips = rows.filter((r) => r.level === 'SKIP');
  console.log(`\n合计：${rows.length - fails.length - warns.length - skips.length} OK / ${fails.length} FAIL / ${warns.length} WARN / ${skips.length} SKIP`);
  if (fails.length) {
    console.log('\n需要处理：');
    for (const r of fails) console.log(`  · ${r.name} — ${r.detail}`);
  }
  process.exit(fails.length ? 1 : 0);
}

main().catch((error) => {
  console.error('自检脚本本身出错：', error);
  process.exit(1);
});
