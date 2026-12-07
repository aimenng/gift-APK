// 未配置 VAPID 时，推送接口必须整体降级成 503，而不是抛 500 或让 app 起不来。
// 这条很重要：VAPID 密钥是可选的，老部署/CI 里没有它，其它功能必须照常工作。
import { promises as fsp, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMockSupabase } from './lib/mockSupabase.mjs';

const JWT_SECRET = ['gifts', 'push', 'disabled', 'test', 'secret', 'fixture'].join('-');
const SERVICE_ROLE_KEY = ['local', 'mock', 'service', 'role', 'key'].join('_');
const A = '11111111-1111-4111-8111-111111111111';

const mock = createMockSupabase({
  tables: {
    users: [{ id: A, name: 'alan', email: 'alan@example.com', avatar: null, gender: 'female', partner_id: null, token_version: 0 }],
    user_settings: [{ user_id: A }],
    push_subscriptions: [],
  },
});
await mock.listen();

const envFile = path.join(os.tmpdir(), `xlgift-push-off-${process.pid}.env`);
await fsp.writeFile(
  envFile,
  [`SUPABASE_URL=${mock.url}`, `SUPABASE_SERVICE_ROLE_KEY=${SERVICE_ROLE_KEY}`, `JWT_SECRET=${JWT_SECRET}`, 'AUTH_UNIFORM_MIN_LATENCY_MS=200'].join('\n'),
);
process.env.BACKEND_ENV_FILE = envFile;
process.on('exit', () => rmSync(envFile, { force: true }));

const { default: app } = await import('../backend/src/app.js');
const { signToken } = await import('../backend/src/auth.js');

const server = app.listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const token = signToken(A, 0);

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

const call = async (method, pathname, { body, auth = true } = {}) => {
  const headers = {};
  if (auth) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${base}${pathname}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, payload: text ? JSON.parse(text) : null };
};

try {
  const key = await call('GET', '/api/push/public-key', { auth: false });
  check('未配置时 /push/public-key -> 503', key.status === 503, `got ${key.status}`);

  const status = await call('GET', '/api/push/status');
  check('未配置时 /push/status -> 200 且 configured=false', status.status === 200 && status.payload?.configured === false, JSON.stringify(status.payload));

  const subscribe = await call('POST', '/api/push/subscribe', {
    body: { endpoint: 'https://push.example.com/x', keys: { p256dh: 'BNcR', auth: 'tBHI' } },
  });
  check('未配置时订阅 -> 503', subscribe.status === 503);

  const nudge = await call('POST', '/api/push/nudge');
  check('未配置时戳一下 -> 503', nudge.status === 503);

  // 其它接口不受影响
  const diary = await call('GET', '/api/diary?date=2026-12-07');
  check('日记接口照常工作', diary.status === 200, `got ${diary.status}`);
  const thumb = await call('GET', '/api/thumbkiss/pending');
  check('Thumbkiss 接口照常工作', thumb.status === 200, `got ${thumb.status}`);

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exitCode = 1;
} finally {
  server.close();
  await mock.close();
}