// 等最新一次生产部署就绪（默认最多 6 分钟）。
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
const TOKEN = env.VERCEL_TOKEN;
const deadline = Date.now() + 360_000;
let last = '';
while (Date.now() < deadline) {
  const r = await fetch(`https://api.vercel.com/v6/deployments?projectId=${PROJECT}&teamId=${TEAM}&limit=1&target=production`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  const j = await r.json();
  const d = (j.deployments || [])[0];
  if (d) {
    const line = `${d.uid} ${d.readyState} ${(d.meta?.githubCommitSha || '').slice(0, 7)} ${new Date(d.createdAt).toISOString()}`;
    if (line !== last) { console.log(line); last = line; }
    if (d.readyState === 'READY' || d.readyState === 'ERROR' || d.readyState === 'CANCELED') {
      console.log(`\n最终：${d.readyState}  ${d.url ? 'https://' + d.url : ''}`);
      process.exit(d.readyState === 'READY' ? 0 : 1);
    }
  }
  await new Promise((res) => setTimeout(res, 6000));
}
console.log('超时仍在部署');
process.exit(1);
