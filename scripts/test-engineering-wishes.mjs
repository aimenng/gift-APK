// HTTP behavior tests for wishes against the real Express/Supabase client; no production credentials.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMockSupabase } from './lib/mockSupabase.mjs';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
// migration_20261212_couple_root.sql backfills one couple per bound pair and
// one couple of one per unbound user. Reads are couple-scoped now, so a
// fixture without these would make "partners see shared wishes" pass by
// returning an empty list for everyone.
const COUPLE_AB = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const COUPLE_C = 'cccccccc-3333-4333-8333-cccccccccccc';
const ids = {
  wishA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  wishB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  missing: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
};

const mock = createMockSupabase({
  tables: {
    couples: [COUPLE_AB, COUPLE_C].map((id) => ({
      id,
      start_date: '2021-10-12',
      status: 'dating',
      cover_image: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    })),
    users: [A, B, C].map((id, i) => ({
      id,
      name: `Test ${i}`,
      email: `user-${i}@example.com`,
      token_version: 0,
      partner_id: i === 0 ? B : i === 1 ? A : null,
      couple_id: i === 2 ? COUPLE_C : COUPLE_AB,
    })),
    user_settings: [A, B, C].map((id) => ({ user_id: id, fuzzy_health_mode: false })),
    wishes: [
      {
        id: ids.wishA,
        user_id: A,
        couple_id: COUPLE_AB,
        title: '去看一次海',
        link: 'https://example.com/sea',
        completed: false,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: ids.wishB,
        user_id: B,
        couple_id: COUPLE_AB,
        title: '一起学做可颂',
        link: null,
        completed: false,
        created_at: '2026-12-02T00:00:00.000Z',
        updated_at: '2026-12-02T00:00:00.000Z',
      },
    ],
  },
});

await mock.listen();
const temp = mkdtempSync(path.join(tmpdir(), 'gifts-wishes-test-'));
const envFile = path.join(temp, 'test.env');
writeFileSync(
  envFile,
  `SUPABASE_URL=${mock.url}\nSUPABASE_SERVICE_ROLE_KEY=local-test-only\nJWT_SECRET=local-regression-secret-not-a-real-credential-123456789\n`,
);
process.env.BACKEND_ENV_FILE = envFile;

const { default: app } = await import('../backend/src/app.js');
const { signToken } = await import('../backend/src/auth.js');
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const tokens = new Map([A, B, C].map((id) => [id, signToken(id, 0)]));

const call = async (method, pathname, user, body) => {
  const res = await fetch(`${base}/api${pathname}`, {
    method,
    headers: {
      ...(user ? { Authorization: `Bearer ${tokens.get(user)}` } : {}),
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null };
};

let passed = 0;
let failed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}: ${error.message}`);
  }
};

try {
  await test('partners see shared wishes; stranger sees none; responses are private no-store', async () => {
    const listA = await call('GET', '/wishes', A);
    assert.equal(listA.status, 200);
    assert.equal(listA.data.wishes.length, 2);
    assert.match(listA.headers.get('cache-control'), /private.*no-store/);
    const listC = await call('GET', '/wishes', C);
    assert.equal(listC.status, 200);
    assert.deepEqual(listC.data.wishes, []);
  });

  await test('anonymous request is 401 and never publicly cached', async () => {
    const res = await call('GET', '/wishes');
    assert.equal(res.status, 401);
    assert.match(res.headers.get('cache-control'), /private.*no-store/);
  });

  await test('POST accepts trimmed title and valid http(s) link or null/omitted link', async () => {
    const withLink = await call('POST', '/wishes', A, {
      title: '  看极光  ',
      link: 'https://example.com/aurora',
    });
    assert.equal(withLink.status, 200);
    assert.equal(withLink.data.wish.title, '看极光');
    assert.equal(withLink.data.wish.link, 'https://example.com/aurora');
    assert.equal(withLink.data.wish.completed, false);

    const withoutLink = await call('POST', '/wishes', A, { title: '吃火锅', link: null });
    assert.equal(withoutLink.status, 200);
    assert.equal(withoutLink.data.wish.link, null);
  });

  for (const [label, payload] of [
    ['empty title', { title: '   ' }],
    ['non-string title', { title: 42 }],
    ['title exceeding 200 chars', { title: 'a'.repeat(201) }],
    ['javascript: scheme link', { title: '危险链接', link: 'javascript:alert(1)' }],
    ['data: scheme link', { title: '危险链接', link: 'data:text/html,<h1>x</h1>' }],
    ['non-string link', { title: '类型错误', link: 123 }],
    ['link exceeding 2000 chars', { title: '超长链接', link: `https://example.com/${'a'.repeat(2000)}` }],
  ]) {
    await test(`POST rejects ${label} with 400 and leaves DB unchanged`, async () => {
      const before = mock.rows('wishes');
      const res = await call('POST', '/wishes', A, payload);
      assert.equal(res.status, 400, `got ${res.status}`);
      assert.deepEqual(mock.rows('wishes'), before);
    });
  }

  await test('PATCH link:null clears the link; omitting link preserves it', async () => {
    const keepLink = await call('PATCH', `/wishes/${ids.wishA}`, A, { title: '去看一次海（更新）' });
    assert.equal(keepLink.status, 200);
    assert.equal(keepLink.data.wish.link, 'https://example.com/sea');

    const clearLink = await call('PATCH', `/wishes/${ids.wishA}`, A, { link: null });
    assert.equal(clearLink.status, 200);
    assert.equal(clearLink.data.wish.link, null);
    assert.equal(mock.rows('wishes').find((w) => w.id === ids.wishA).link, null);
  });

  await test('partner can toggle completed on shared wish', async () => {
    const toggled = await call('PATCH', `/wishes/${ids.wishA}`, B, { completed: true });
    assert.equal(toggled.status, 200);
    assert.equal(toggled.data.wish.completed, true);
  });

  for (const [label, patch] of [
    ['empty patch', {}],
    ['unknown-only patch', { ownerId: C }],
    ['wrong completed type', { completed: 'true' }],
    ['wrong title type', { title: 123 }],
    ['wrong link type', { link: 123 }],
    ['javascript: link', { link: 'javascript:alert(1)' }],
    ['link exceeding 2000 chars', { link: `https://example.com/${'b'.repeat(2000)}` }],
  ]) {
    await test(`PATCH rejects ${label} with 400 and leaves DB unchanged`, async () => {
      const before = mock.rows('wishes');
      const res = await call('PATCH', `/wishes/${ids.wishA}`, A, patch);
      assert.equal(res.status, 400, `got ${res.status}`);
      assert.deepEqual(mock.rows('wishes'), before);
    });
  }

  await test('stranger PATCH and missing wish PATCH return 404 without mutating DB', async () => {
    const before = mock.rows('wishes');
    const stranger = await call('PATCH', `/wishes/${ids.wishA}`, C, { completed: false });
    assert.equal(stranger.status, 404, `got ${stranger.status}`);
    const missing = await call('PATCH', `/wishes/${ids.missing}`, A, { completed: true });
    assert.equal(missing.status, 404, `got ${missing.status}`);
    assert.deepEqual(mock.rows('wishes'), before);
  });

  await test('DELETE is author-only and idempotent 204', async () => {
    const byPartner = await call('DELETE', `/wishes/${ids.wishA}`, B);
    assert.equal(byPartner.status, 204);
    assert.equal(mock.rows('wishes').some((w) => w.id === ids.wishA), true);

    const byStranger = await call('DELETE', `/wishes/${ids.wishA}`, C);
    assert.equal(byStranger.status, 204);
    assert.equal(mock.rows('wishes').some((w) => w.id === ids.wishA), true);

    const byAuthor = await call('DELETE', `/wishes/${ids.wishA}`, A);
    assert.equal(byAuthor.status, 204);
    assert.equal(mock.rows('wishes').some((w) => w.id === ids.wishA), false);
  });

  await test('preview rejects anonymous, missing, non-http, and loopback URLs with no-store', async () => {
    const anon = await call('GET', `/wishes/preview?url=${encodeURIComponent('https://example.com')}`);
    assert.equal(anon.status, 401);
    assert.match(anon.headers.get('cache-control'), /private.*no-store/);

    for (const q of [
      '',
      `?url=${encodeURIComponent('javascript:alert(1)')}`,
      `?url=${encodeURIComponent('http://127.0.0.1:8787/admin')}`,
    ]) {
      const bad = await call('GET', `/wishes/preview${q}`, A);
      assert.equal(bad.status, 400, `query ${q} got ${bad.status}`);
      assert.match(bad.headers.get('cache-control'), /private.*no-store/);
    }
  });
} finally {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await mock.close();
  rmSync(temp, { recursive: true, force: true });
}

console.log(`Wishes regressions: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
