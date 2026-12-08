// HTTP behavior tests against the real Express/Supabase client; no production credentials.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMockSupabase } from './lib/mockSupabase.mjs';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const ids = { nullable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', missing: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', shared: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
const mock = createMockSupabase({ tables: {
  users: [A, B, C].map((id, i) => ({ id, name: `Test ${i}`, email: `user-${i}@example.com`, token_version: 0, partner_id: i === 0 ? B : i === 1 ? A : null })),
  user_settings: [A, B, C].map((id) => ({ user_id: id, fuzzy_health_mode: false })),
  diary_entries: [
    { id: ids.nullable, user_id: A, content: 'private-null', is_private: null, entry_date: '2026-12-01', mood: '焦虑' },
    { id: ids.missing, user_id: A, content: 'private-missing', entry_date: '2026-12-01', mood: null },
    { id: ids.shared, user_id: A, content: 'shared', is_private: false, entry_date: '2026-12-01', mood: '开心' },
  ],
} });
await mock.listen();
const temp = mkdtempSync(path.join(tmpdir(), 'gifts-diary-test-'));
const envFile = path.join(temp, 'test.env');
writeFileSync(envFile, `SUPABASE_URL=${mock.url}\nSUPABASE_SERVICE_ROLE_KEY=local-test-only\nJWT_SECRET=local-regression-secret-not-a-real-credential-123456789\n`);
process.env.BACKEND_ENV_FILE = envFile;
const { default: app } = await import('../backend/src/app.js');
const { signToken } = await import('../backend/src/auth.js');
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const tokens = new Map([A, B, C].map((id) => [id, signToken(id, 0)]));
const call = async (method, pathname, user, body) => {
  const res = await fetch(`${base}/api${pathname}`, {
    method, headers: { ...(user ? { Authorization: `Bearer ${tokens.get(user)}` } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
};
let passed = 0; let failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`PASS ${name}`); } catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); } };
try {
  await test('partner sees only explicitly shared diaries, never null/missing privacy flags', async () => {
    const result = await call('GET', '/diary', B);
    assert.equal(result.status, 200); assert.deepEqual(result.data.entries.map((e) => e.id), [ids.shared]);
  });
  await test('author still sees all own legacy private diaries', async () => {
    const result = await call('GET', '/diary', A);
    assert.equal(result.status, 200); assert.equal(result.data.entries.length, 3);
    assert.equal(result.data.entries.find((e) => e.id === ids.nullable).isPrivate, true);
  });
  await test('stranger sees no shared or private diaries', async () => {
    const result = await call('GET', '/diary', C); assert.equal(result.status, 200); assert.deepEqual(result.data.entries, []);
  });
  await test('PATCH mood:null clears the value in response and database', async () => {
    const result = await call('PATCH', `/diary/${ids.nullable}`, A, { mood: null });
    assert.equal(result.status, 200); assert.equal(result.data.entry.mood, null);
    assert.equal(mock.rows('diary_entries').find((e) => e.id === ids.nullable).mood, null);
  });
  await test('omitting mood preserves it', async () => {
    const result = await call('PATCH', `/diary/${ids.shared}`, A, { content: 'updated' });
    assert.equal(result.status, 200); assert.equal(result.data.entry.mood, '开心');
  });
  for (const [label, patch] of [
    ['invalid calendar date', { date: '2026-02-30' }], ['empty date', { date: '' }],
    ['null date', { date: null }], ['wrong content type', { content: 42 }],
    ['wrong privacy type', { isPrivate: 'false' }], ['empty patch', {}], ['unknown-only patch', { ownerId: C }],
  ]) {
    await test(`${label} returns 400 and leaves the stored row unchanged`, async () => {
      const before = mock.rows('diary_entries'); const result = await call('PATCH', `/diary/${ids.shared}`, A, patch);
      assert.equal(result.status, 400); assert.deepEqual(mock.rows('diary_entries'), before);
    });
  }
  await test('partner and stranger edits return 404 without changing another author\'s data', async () => {
    const before = mock.rows('diary_entries');
    for (const user of [B, C]) { const result = await call('PATCH', `/diary/${ids.shared}`, user, { content: 'intrusion' }); assert.equal(result.status, 404); }
    assert.deepEqual(mock.rows('diary_entries'), before);
  });
  await test('anonymous request is 401 and never publicly cached', async () => {
    const result = await call('GET', '/diary'); assert.equal(result.status, 401);
    assert.match(result.headers.get('cache-control'), /private.*no-store/);
  });
  await test('private responses and error responses opt out of caches', async () => {
    for (const result of [await call('GET', '/diary', A), await call('PATCH', `/diary/${ids.shared}`, A, { content: '' })]) {
      assert.match(result.headers.get('cache-control'), /private.*no-store/);
      assert.equal(result.headers.get('pragma'), 'no-cache');
    }
  });
  await test('create defaults to private and valid date; explicit false shares', async () => {
    const privateResult = await call('POST', '/diary', A, { content: ' default private ', mood: null });
    assert.equal(privateResult.status, 200); assert.equal(privateResult.data.entry.isPrivate, true);
    assert.equal(privateResult.data.entry.content, 'default private');
    assert.match(privateResult.data.entry.date, /^\d{4}-\d{2}-\d{2}$/);
    const sharedResult = await call('POST', '/diary', A, { content: 'shared', date: '2024-02-29', isPrivate: false });
    assert.equal(sharedResult.status, 200); assert.equal(sharedResult.data.entry.isPrivate, false);
  });
} finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); await mock.close(); rmSync(temp, { recursive: true, force: true }); }
console.log(`Diary regressions: ${passed} passed, ${failed} failed`); process.exitCode = failed ? 1 : 0;
