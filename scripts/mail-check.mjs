// 邮箱通道体检：只读配置（不打印密码）+ 可选真实发一封验证码到指定地址。
//   node scripts/mail-check.mjs                 # 只看配置
//   node scripts/mail-check.mjs a@b.com         # 真发一封注册验证码给这个地址
import { readFileSync } from 'node:fs';
import { ensureProxyBridge } from './lib/proxyBridge.mjs';

const siteHost = new URL(process.env.SITE_URL || 'https://www.scu.codes').hostname;
process.env.NO_PROXY = [process.env.NO_PROXY, siteHost].filter(Boolean).join(',');
process.env.no_proxy = process.env.NO_PROXY;
if (await ensureProxyBridge()) process.exit(0);

const PROJECT = 'prj_JKWACWiDHHwi1LnNny80BKkXFJi9';
const TEAM = 'team_61ci7iPBI9IHo3xVha3TXjCK';
const env = Object.fromEntries(
  readFileSync(new URL('../.secrets/platform.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()])
);

const r = await fetch(`https://api.vercel.com/v9/projects/${PROJECT}/env?teamId=${TEAM}&decrypt=true`, {
  headers: { authorization: `Bearer ${env.VERCEL_TOKEN}` },
});
const j = await r.json();
const all = j.envs || j.env || [];
const show = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_FROM', 'VITE_DEVELOPER_EMAIL'];
console.log('SMTP 相关配置：');
for (const key of show) {
  const hit = all.find((e) => e.key === key);
  console.log(`  ${key} = ${hit ? hit.value : '(未设置)'}`);
}
const pass = all.find((e) => e.key === 'SMTP_PASS');
console.log(`  SMTP_PASS = ${pass && pass.value ? `已设置（${String(pass.value).length} 字符）` : '(未设置)'}`);
const missing = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'].filter((k) => !all.find((e) => e.key === k && e.value));
console.log(`  缺项：${missing.length ? missing.join(', ') : '无'}`);

const target = process.argv[2];
if (!target) { console.log('\n（没给地址，只做配置检查）'); process.exit(0); }

console.log(`\n真实发送一封注册验证码到 ${target} …`);
const resp = await fetch('https://www.scu.codes/api/auth/register/request-code', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: target, password: 'MailCheck!2026' }),
});
const text = await resp.text();
console.log(`  HTTP ${resp.status} ${text.slice(0, 200)}`);
console.log('  说明：服务器对「发信成功/失败」返回同样的文案（防邮箱枚举），所以真正的投递结果要看收件箱，');
console.log('        或者看 Vercel 运行时日志里的 [send-signup-code] 行。');
