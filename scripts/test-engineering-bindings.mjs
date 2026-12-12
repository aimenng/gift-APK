// Real PostgreSQL, not a JavaScript reimplementation of the relationship rules.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { withLocalPostgres } from './lib/localPostgres.mjs';
const sqlDir = fileURLToPath(new URL('../backend/supabase/', import.meta.url));
let passed = 0; let failed = 0;
await withLocalPostgres(async (db, connect) => {
  await db.query('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.query(readFileSync(`${sqlDir}/schema.sql`, 'utf8'));
  for (const file of readdirSync(sqlDir).filter((file) => /^migration_.*\.sql$/.test(file)).sort()) {
    await db.query(readFileSync(`${sqlDir}/${file}`, 'utf8'));
  }
  const second = await connect();
  await db.query("set statement_timeout = '5s'");
  await second.query("set statement_timeout = '5s'");
  const test = async (name, fn) => {
    try { await fn(); passed++; console.log(`PASS ${name}`); }
    catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); }
  };
  const fixture = async () => {
    await db.query('delete from public.users');
    const ids = [];
    for (const [i, code] of ['GIFT-AAAA', 'GIFT-BBBB', 'GIFT-CCCC'].entries()) {
      ids.push((await db.query("insert into public.users(email,password_hash,invitation_code) values($1,'local-fixture',$2) returning id", [`binding-${i}@example.test`, code])).rows[0].id);
    }
    return ids;
  };
  const invite = async (a, b, expiry = '1 hour') => (await db.query("insert into public.binding_requests(requester_user_id,target_user_id,invite_code,expires_at) values($1,$2,'GIFT-BBBB',clock_timestamp()+$3::interval) returning id", [a, b, expiry])).rows[0].id;
  const respond = async (id, user, action = 'accept', client = db) => (await client.query('select public.respond_binding_request($1,$2,$3) as result', [id, user, action])).rows[0].result;
  const disconnect = async (user, expected, client = db) => (await client.query('select public.disconnect_binding($1,$2) as result', [user, expected])).rows[0].result;
  const user = async (id) => (await db.query('select * from public.users where id=$1', [id])).rows[0];
  const status = async (id) => (await db.query('select status from public.binding_requests where id=$1', [id])).rows[0].status;

  await test('third party and requester cannot respond on behalf of the target', async () => {
    const [a, b, c] = await fixture(); const id = await invite(a, b);
    assert.equal((await respond(id, c)).outcome, 'not_found');
    assert.equal((await respond(id, a)).outcome, 'not_found');
    assert.equal(await status(id), 'pending'); assert.equal((await user(a)).partner_id, null);
  });
  await test('expired request never creates a relationship', async () => {
    const [a, b] = await fixture(); const id = await invite(a, b, '-1 second');
    assert.equal((await respond(id, b)).outcome, 'expired');
    assert.equal(await status(id), 'expired'); assert.equal((await user(a)).partner_id, null);
  });
  await test('reject is terminal and keeps both accounts unbound', async () => {
    const [a, b] = await fixture(); const id = await invite(a, b);
    assert.equal((await respond(id, b, 'reject')).outcome, 'rejected');
    assert.equal((await respond(id, b)).outcome, 'already_processed');
    assert.equal((await user(a)).partner_id, null); assert.equal((await user(b)).partner_id, null);
  });
  await test('accept commits both users, invitation codes, request and settings together', async () => {
    const [a, b] = await fixture(); const id = await invite(a, b);
    assert.equal((await respond(id, b)).outcome, 'accepted');
    assert.equal((await user(a)).partner_id, b); assert.equal((await user(b)).partner_id, a);
    assert.equal((await user(a)).bound_invitation_code, 'GIFT-BBBB');
    assert.equal(await status(id), 'accepted');
    assert.deepEqual((await db.query('select is_connected from public.user_settings order by user_id')).rows.map((row) => row.is_connected), [true, true]);
  });
  await test('two concurrent accepts have exactly one winner', async () => {
    const [a, b] = await fixture(); const id = await invite(a, b);
    const results = await Promise.all([respond(id, b), respond(id, b, 'accept', second)]);
    assert.deepEqual(results.map((r) => r.outcome).sort(), ['accepted', 'already_processed']);
    assert.equal((await user(a)).partner_id, b); assert.equal((await user(b)).partner_id, a);
  });
  await test('concurrent accept and reject never leave status inconsistent with users', async () => {
    const [a, b] = await fixture(); const id = await invite(a, b);
    await Promise.all([respond(id, b), respond(id, b, 'reject', second)]);
    const accepted = (await status(id)) === 'accepted';
    assert.equal((await user(a)).partner_id, accepted ? b : null);
    assert.equal((await user(b)).partner_id, accepted ? a : null);
  });
  await test('cross-role competing requests create one reciprocal pair, never three-way sharing', async () => {
    const [a, b, c] = await fixture(); const ab = await invite(a, b); const ca = await invite(c, a);
    const results = await Promise.all([respond(ab, b), respond(ca, a, 'accept', second)]);
    assert.equal(results.filter((r) => r.outcome === 'accepted').length, 1);
    const rows = (await db.query('select id,partner_id from public.users')).rows;
    assert.equal(rows.filter((r) => r.partner_id !== null).length, 2);
    for (const row of rows.filter((r) => r.partner_id)) assert.equal(rows.find((r) => r.id === row.partner_id).partner_id, row.id);
  });
  await test('reverse invitations resolve without deadlock or unilateral rollback', async () => {
    const [a, b] = await fixture(); const ab = await invite(a, b); const ba = await invite(b, a);
    const results = await Promise.all([respond(ab, b), respond(ba, a, 'accept', second)]);
    assert.equal(results.filter((r) => r.outcome === 'accepted').length, 1);
    assert.equal((await user(a)).partner_id, b); assert.equal((await user(b)).partner_id, a);
  });
  await test('failure on the second user rolls back every relationship write', async () => {
    const [a, b] = await fixture(); const id = await invite(a, b);
    await db.query(`create or replace function public.binding_failure_probe() returns trigger language plpgsql as $$ begin if new.id='${b}'::uuid and new.partner_id is not null then raise exception 'injected second-write failure'; end if; return new; end $$; create trigger binding_failure_probe before update on public.users for each row execute function public.binding_failure_probe();`);
    try {
      await assert.rejects(respond(id, b), /injected second-write failure/);
      assert.equal((await user(a)).partner_id, null); assert.equal((await user(b)).partner_id, null);
      assert.equal(await status(id), 'pending');
      assert.equal((await db.query('select count(*)::int as n from public.user_settings')).rows[0].n, 0);
    } finally { await db.query('drop trigger binding_failure_probe on public.users; drop function public.binding_failure_probe()'); }
  });
  await test('disconnect clears the reciprocal pair and settings atomically', async () => {
    const [a, b] = await fixture(); await respond(await invite(a, b), b);
    assert.equal((await disconnect(a, b)).outcome, 'disconnected');
    assert.equal((await user(a)).partner_id, null); assert.equal((await user(b)).partner_id, null);
    assert.ok((await db.query('select is_connected from public.user_settings')).rows.every((r) => !r.is_connected));
  });
  await test('stale disconnect cannot erase a newer partner', async () => {
    const [a, b, c] = await fixture(); await respond(await invite(a, b), b); await disconnect(a, b);
    await respond(await invite(a, c), c);
    assert.equal((await disconnect(a, b)).outcome, 'conflict');
    assert.equal((await user(a)).partner_id, c); assert.equal((await user(c)).partner_id, a);
  });
  await test('binding functions are executable only by the backend role', async () => {
    for (const signature of ['respond_binding_request(uuid,uuid,text)', 'disconnect_binding(uuid,uuid)']) {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        const allowed = (await db.query('select has_function_privilege($1,$2,$3) as ok', [role, `public.${signature}`, 'EXECUTE'])).rows[0].ok;
        assert.equal(allowed, role === 'service_role');
      }
    }
    // Model Supabase's backend table grants, then execute as that role (not superuser).
    await db.query('grant usage on schema public to service_role; grant select,insert,update on public.users,public.binding_requests,public.user_settings to service_role');
    const [a, b] = await fixture(); const id = await invite(a, b);
    await db.query('set role service_role');
    try { assert.equal((await respond(id, b)).outcome, 'accepted'); }
    finally { await db.query('reset role'); }
    await db.query('set role anon');
    try { await assert.rejects(respond(id, b), (error) => error.code === '42501'); }
    finally { await db.query('reset role'); }
  });
});
console.log(`Binding SQL regressions: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
