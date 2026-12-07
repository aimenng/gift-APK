// 一次性脚本：把 Web Push 的 VAPID 三件套写进 Vercel 项目环境变量（幂等 upsert）。
// 用法：node scripts/_set-push-env.mjs
import { readFileSync } from 'node:fs';
import { ensureProxyBridge } from './lib/proxyBridge.mjs';

const PROJECT = 'prj_JKWACWiDHHwi1LnNny80BKkXFJi9';
const TEAM = 'team_61ci7iPBI9IHo3xVha3TXjCK';

if (await ensureProxyBridge()) process.exit(0);

const env = Object.fromEntries(
  readFileSync(new URL('../.secrets/platform.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
);
const TOKEN = env.VERCEL_TOKEN;
if (!TOKEN) throw new Error('VERCEL_TOKEN missing');

const push = JSON.parse(readFileSync(new URL('../.secrets/push-keys.json', import.meta.url), 'utf8'));

const items = [
  { key: 'VAPID_PUBLIC_KEY', value: push.publicKey },
  { key: 'VAPID_PRIVATE_KEY', value: push.privateKey },
  { key: 'VAPID_SUBJECT', value: `mailto:${push.subjectEmail}` },
];

const qs = `?teamId=${TEAM}&upsert=true`;
for (const item of items) {
  const r = await fetch(`https://api.vercel.com/v10/projects/${PROJECT}/env${qs}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...item, type: 'encrypted', target: ['production', 'preview', 'development'] }),
  });
  const t = await r.text();
  console.log(`${item.key}: HTTP ${r.status} ${r.ok ? 'ok' : t.slice(0, 300)}`);
}

const list = await fetch(`https://api.vercel.com/v9/projects/${PROJECT}/env?teamId=${TEAM}&decrypt=false`, {
  headers: { authorization: `Bearer ${TOKEN}` },
});
const js = await list.json();
const envs = js.envs || js.env || [];
console.log('\n当前 VAPID 相关键：');
for (const e of envs.filter((x) => String(x.key).startsWith('VAPID'))) {
  console.log(`  ${e.key} targets=${(e.target || []).join(',')} type=${e.type}`);
}
