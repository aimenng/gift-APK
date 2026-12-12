// Real Express -> real Supabase SDK -> HTTP RPC adapter -> real PostgreSQL function.
// Only unrelated table REST operations are mocked; relationship logic is never reimplemented.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMockSupabase } from './lib/mockSupabase.mjs';
import { withLocalPostgres } from './lib/localPostgres.mjs';
let passed = 0; let failed = 0;
await withLocalPostgres(async (db) => {
  const sqlDir = fileURLToPath(new URL('../backend/supabase/', import.meta.url));
  await db.query('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.query(readFileSync(join(sqlDir, 'schema.sql'), 'utf8'));
  for (const name of readdirSync(sqlDir).filter((s) => /^migration_.*\.sql$/.test(s)).sort()) await db.query(readFileSync(join(sqlDir, name), 'utf8'));
  const ids = [];
  for (const [i, code] of ['GIFT-AAAA', 'GIFT-BBBB', 'GIFT-CCCC'].entries()) {
    ids.push((await db.query("insert into public.users(email,password_hash,invitation_code) values($1,'local-fixture',$2) returning id", [`http-bind-${i}@example.test`, code])).rows[0].id);
  }
  const [a, b, c] = ids;
  const invitation = async () => (await db.query("insert into public.binding_requests(requester_user_id,target_user_id,invite_code,expires_at) values($1,$2,'GIFT-BBBB',now()+interval '1 hour') returning id", [a, b])).rows[0].id;
  const id = await invitation();
  const rpcHandlers = {};
  const mock = createMockSupabase({ tables: { users: (await db.query('select * from public.users')).rows }, rpcHandlers });
  await mock.listen();
  // Keep the unrelated REST transport fixture aligned with committed real users.
  const mirrorUsers = async () => {
    for (const row of (await db.query('select * from public.users')).rows) {
      const response = await fetch(`${mock.url}/rest/v1/users?id=eq.${row.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(row) });
      assert.equal(response.status, 204);
    }
  };
  rpcHandlers.respond_binding_request = async (p) => {
    const result = (await db.query('select public.respond_binding_request($1,$2,$3) as result', [p.p_request_id, p.p_target_user_id, p.p_action])).rows[0].result;
    await mirrorUsers(); return result;
  };
  rpcHandlers.disconnect_binding = async (p) => {
    const result = (await db.query('select public.disconnect_binding($1,$2) as result', [p.p_user_id, p.p_expected_partner_id])).rows[0].result;
    await mirrorUsers(); return result;
  };
  const temp = mkdtempSync(join(tmpdir(), 'gifts-binding-http-'));
  const envFile = join(temp, 'test.env');
  writeFileSync(envFile, `SUPABASE_URL=${mock.url}\nSUPABASE_SERVICE_ROLE_KEY=local-test-only\nJWT_SECRET=local-http-regression-secret-not-real-123456789\n`);
  process.env.BACKEND_ENV_FILE = envFile;
  const { default: app } = await import('../backend/src/app.js');
  const { signToken } = await import('../backend/src/auth.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const tokens = new Map(ids.map((userId) => [userId, signToken(userId, 0)]));
  const call = async (pathname, actor, body) => {
    const response = await fetch(`${base}${pathname}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(actor ? { Authorization: `Bearer ${tokens.get(actor)}` } : {}) }, body: JSON.stringify(body ?? {}) });
    return { status: response.status, headers: response.headers, data: await response.json() };
  };
  const test = async (name, run) => { try { await run(); passed++; console.log(`PASS ${name}`); } catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); } };
  const state = async () => (await db.query('select id,partner_id from public.users order by id')).rows;
  try {
    await test('anonymous binding command is 401 and private/no-store', async () => {
      const response = await call(`/bindings/${id}/respond`, null, { action: 'accept' });
      assert.equal(response.status, 401); assert.match(response.headers.get('cache-control'), /private.*no-store/);
    });
    await test('HTTP body cannot impersonate the target user', async () => {
      const before = await state();
      for (const actor of [a, c]) assert.equal((await call(`/bindings/${id}/respond`, actor, { action: 'accept', targetUserId: b })).status, 404);
      assert.deepEqual(await state(), before);
    });
    await test('invalid action is 400 with no database mutation', async () => {
      const before = await state(); assert.equal((await call(`/bindings/${id}/respond`, b, { action: 'anything' })).status, 400); assert.deepEqual(await state(), before);
    });
    await test('HTTP accept reaches the transaction and returns compatible settings without raw user fields', async () => {
      const response = await call(`/bindings/${id}/respond`, b, { action: 'accept' });
      assert.equal(response.status, 200); assert.equal(response.data.settings.isConnected, true);
      assert.doesNotMatch(JSON.stringify(response.data), /password_hash|token_version/);
      const rows = await state(); assert.equal(rows.find((r) => r.id === a).partner_id, b); assert.equal(rows.find((r) => r.id === b).partner_id, a);
      // The binding RPC predates the couple model: it only writes partner_id and
      // bound_invitation_code, never users.couple_id. Without mergeCouplesAfterBinding
      // each partner keeps the separate solo couple ensureCoupleForUser just handed
      // them, resolveCouple returns two different tenant ids, and every shared read
      // returns empty — the exact "half a relationship" 2.0 exists to remove.
      const mockUsers = await (await fetch(`${mock.url}/rest/v1/users?select=id,couple_id`)).json();
      const scoped = mockUsers.filter((row) => row.id === a || row.id === b);
      assert.equal(scoped.length, 2);
      assert.ok(scoped[0].couple_id, 'requester must own a couple');
      assert.equal(scoped[0].couple_id, scoped[1].couple_id, 'both partners must share one couple');
      const mockCouples = await (await fetch(`${mock.url}/rest/v1/couples?select=id`)).json();
      assert.equal(mockCouples.length, 1, 'the absorbed couple must be deleted, not left orphaned');
    });
    await test('replayed HTTP accept is 404 and does not undo the committed pair', async () => {
      const before = await state(); assert.equal((await call(`/bindings/${id}/respond`, b, { action: 'accept' })).status, 404); assert.deepEqual(await state(), before);
    });
    await test('stale browser relationship snapshot cannot disconnect a different partner', async () => {
      const before = await state();
      assert.equal((await call('/settings/disconnect', a, { expectedBoundInviteCode: 'GIFT-CCCC' })).status, 409);
      assert.deepEqual(await state(), before);
    });
    await test('HTTP disconnect commits both users and returns disconnected settings', async () => {
      const response = await call('/settings/disconnect', a);
      assert.equal(response.status, 200); assert.equal(response.data.settings.isConnected, false); assert.ok((await state()).every((r) => r.partner_id === null));
    });
    await test('missing migration is 503, with no fallback to partial multi-request writes', async () => {
      const newId = await invitation(); const handler = rpcHandlers.respond_binding_request; delete rpcHandlers.respond_binding_request;
      try {
        const before = await state(); assert.equal((await call(`/bindings/${newId}/respond`, b, { action: 'accept' })).status, 503); assert.deepEqual(await state(), before);
        assert.equal((await db.query('select status from public.binding_requests where id=$1', [newId])).rows[0].status, 'pending');
      } finally { rpcHandlers.respond_binding_request = handler; }
    });
  } finally {
    await new Promise((resolve) => server.close(resolve)); await mock.close(); rmSync(temp, { recursive: true, force: true });
  }
});
console.log(`Binding HTTP regressions: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
