/**
 * 量线上真实延迟：区分「函数冷启动」与「数据库往返」。
 * 用法：node scripts/_latency.mjs
 */
const SITE = process.env.SITE_URL || 'https://www.scu.codes';
const EMAIL = process.env.E2E_EMAIL || 'e2e-a-1796622293328@example.com';
const PASS = process.env.E2E_PASS || 'LiveE2E!2026';

const time = async (label, fn) => {
  const t0 = performance.now();
  const res = await fn();
  const ms = Math.round(performance.now() - t0);
  const region = res.headers.get('x-vercel-id') || '';
  return { label, ms, status: res.status, region: region.split('::').pop()?.slice(0, 6) || '', at: res.headers.get('age') };
};

(async () => {
  const login = await fetch(`${SITE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASS }),
  });
  const { token } = await login.json();
  const auth = { Authorization: `Bearer ${token}` };

  const rows = [];
  for (let i = 0; i < 6; i += 1) {
    rows.push(await time('health', () => fetch(`${SITE}/api/health`, { cache: 'no-store' })));
    rows.push(
      await time('me', () => fetch(`${SITE}/api/auth/me`, { headers: auth, cache: 'no-store' }))
    );
    rows.push(
      await time('state', () =>
        fetch(`${SITE}/api/app/state?page=1&limit=30&includeYearStats=0&includeCount=0`, {
          headers: auth,
          cache: 'no-store',
        })
      )
    );
  }

  const byLabel = {};
  rows.forEach((r) => {
    byLabel[r.label] = byLabel[r.label] || [];
    byLabel[r.label].push(r.ms);
  });
  console.log('label    samples            min / median / max    instance tail');
  for (const [label, list] of Object.entries(byLabel)) {
    const sorted = [...list].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const tails = rows.filter((r) => r.label === label).map((r) => r.region).join(',');
    console.log(
      `${label.padEnd(8)} ${String(list.length).padEnd(18)} ${String(sorted[0]).padStart(4)} / ${String(median).padStart(4)} / ${String(sorted[sorted.length - 1]).padStart(4)} ms   ${tails}`
    );
  }
})().catch((err) => {
  console.error('FAILED', err.message);
  process.exitCode = 1;
});
