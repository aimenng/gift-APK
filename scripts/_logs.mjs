// 拉最近一次生产部署的运行时日志，找发信相关的行。
//   node scripts/_logs.mjs [关键字]
import { readFileSync } from 'node:fs';
import { ensureProxyBridge } from './lib/proxyBridge.mjs';

if (await ensureProxyBridge()) process.exit(0);

const PROJECT = 'prj_JKWACWiDHHwi1LnNny80BKkXFJi9';
const TEAM = 'team_61ci7iPBI9IHo3xVha3TXjCK';
const env = Object.fromEntries(
  readFileSync(new URL('../.secrets/platform.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
);
const T = env.VERCEL_TOKEN;
const h = { authorization: `Bearer ${T}` };
const kw = process.argv[2] || '';

const dl = await (await fetch(`https://api.vercel.com/v6/deployments?projectId=${PROJECT}&teamId=${TEAM}&limit=1&target=production`, { headers: h })).json();
const d = (dl.deployments || [])[0];
if (!d) throw new Error('no deployment');
console.log(`部署 ${d.uid} ${d.readyState} ${new Date(d.createdAt).toISOString()}\n`);

for (const url of [
  `https://api.vercel.com/v3/deployments/${d.uid}/events?teamId=${TEAM}&limit=200&direction=backward`,
  `https://api.vercel.com/v2/deployments/${d.uid}/events?teamId=${TEAM}&limit=200&direction=backward`,
]) {
  const r = await fetch(url, { headers: h });
  const t = await r.text();
  console.log(`--- ${url.split('/v')[1].split('/')[0]} HTTP ${r.status} len=${t.length}`);
  if (!r.ok) { console.log(t.slice(0, 200)); continue; }
  let arr;
  try { arr = JSON.parse(t); } catch { console.log(t.slice(0, 300)); continue; }
  const list = Array.isArray(arr) ? arr : arr.events || [];
  const lines = list.map((e) => {
    const txt = e.text || e.payload?.text || e.message || '';
    const when = e.created ? new Date(e.created).toISOString() : '';
    return `${when} ${e.type || ''} ${txt}`.trim();
  }).filter((l) => l);
  const picked = kw ? lines.filter((l) => l.includes(kw)) : lines;
  console.log(`共 ${lines.length} 条，命中 ${picked.length} 条`);
  picked.slice(-30).forEach((l) => console.log('  ' + l.slice(0, 400)));
  if (picked.length) break;
}
