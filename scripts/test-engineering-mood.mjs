// HTTP behavior tests for daily mood against the real Express/Supabase client; no production credentials.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createMockSupabase } from './lib/mockSupabase.mjs';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
// migration_20261212_couple_root.sql backfills one couple per bound pair and
// one couple of one per unbound user. Reads are couple-scoped now, so without
// these the partner-visibility assertions would pass on an empty list.
const COUPLE_AB = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const COUPLE_C = 'cccccccc-3333-4333-8333-cccccccccccc';
const ids = {
  moodA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  moodB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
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
    user_settings: [
      { user_id: A, fuzzy_health_mode: false },
      { user_id: B, fuzzy_health_mode: true },
      { user_id: C, fuzzy_health_mode: false },
    ],
    daily_mood_entries: [
      {
        id: ids.moodA,
        user_id: A,
        couple_id: COUPLE_AB,
        mood: 'happy',
        note: '一起散步',
        entry_date: '2026-12-01',
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
      {
        id: ids.moodB,
        user_id: B,
        couple_id: COUPLE_AB,
        mood: 'sad',
        note: '今天有点累',
        entry_date: '2026-12-01',
        created_at: '2026-12-01T01:00:00.000Z',
        updated_at: '2026-12-01T01:00:00.000Z',
      },
    ],
  },
});

await mock.listen();
const temp = mkdtempSync(path.join(tmpdir(), 'gifts-mood-test-'));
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
  await test('partners see shared moods with fuzzy redaction; stranger sees none; responses are private no-store', async () => {
    const listA = await call('GET', '/mood', A);
    assert.equal(listA.status, 200);
    assert.match(listA.headers.get('cache-control'), /private.*no-store/);
    assert.equal(listA.data.entries.length, 2);
    const ownA = listA.data.entries.find((e) => e.userId === A);
    const partnerB = listA.data.entries.find((e) => e.userId === B);
    assert.equal(ownA.mood, 'happy');
    assert.equal(ownA.note, '一起散步');
    assert.equal(partnerB.mood, 'care_needed');
    assert.equal(partnerB.note, null);
    assert.equal(partnerB.fuzzy, true);

    const listB = await call('GET', '/mood', B);
    assert.equal(listB.status, 200);
    const ownB = listB.data.entries.find((e) => e.userId === B);
    assert.equal(ownB.mood, 'sad');
    assert.equal(ownB.note, '今天有点累');

    const listC = await call('GET', '/mood', C);
    assert.equal(listC.status, 200);
    assert.deepEqual(listC.data.entries, []);
  });

  await test('anonymous request is 401 and never publicly cached', async () => {
    const res = await call('GET', '/mood');
    assert.equal(res.status, 401);
    assert.match(res.headers.get('cache-control'), /private.*no-store/);
  });

  await test('POST normalizes mood/note, supports null/omitted note and strict date', async () => {
    const created = await call('POST', '/mood', A, {
      mood: '  Calm  ',
      note: '  泡了杯茶  ',
      date: '2026-12-02',
    });
    assert.equal(created.status, 200);
    assert.equal(created.data.entry.mood, 'calm');
    assert.equal(created.data.entry.note, '泡了杯茶');
    assert.equal(created.data.entry.date, '2026-12-02');

    const clearedNote = await call('POST', '/mood', A, {
      mood: 'happy',
      note: null,
      date: '2026-12-03',
    });
    assert.equal(clearedNote.status, 200);
    assert.equal(clearedNote.data.entry.note, null);

    const omittedNote = await call('POST', '/mood', A, {
      mood: 'anxious',
      date: '2026-12-04',
    });
    assert.equal(omittedNote.status, 200);
    assert.equal(omittedNote.data.entry.note, null);
  });

  for (const [label, payload] of [
    ['missing mood', { note: 'hello' }],
    ['empty mood', { mood: '   ' }],
    ['unknown mood', { mood: 'excited' }],
    ['redacted-only mood value', { mood: 'care_needed' }],
    ['non-string mood', { mood: 123 }],
    ['non-string note', { mood: 'happy', note: 123 }],
    ['object note', { mood: 'happy', note: { text: 'hi' } }],
    ['note exceeding 500 chars', { mood: 'happy', note: 'a'.repeat(501) }],
    ['invalid date format', { mood: 'happy', date: '2026/12/05' }],
    ['invalid calendar date', { mood: 'happy', date: '2026-02-30' }],
    ['non-string date', { mood: 'happy', date: 20261205 }],
  ]) {
    await test(`POST rejects ${label} with 400 and leaves DB unchanged`, async () => {
      const before = mock.rows('daily_mood_entries');
      const res = await call('POST', '/mood', A, payload);
      assert.equal(res.status, 400, `got ${res.status}`);
      assert.deepEqual(mock.rows('daily_mood_entries'), before);
    });
  }

  await test('DELETE rejects invalid date params with 400', async () => {
    const before = mock.rows('daily_mood_entries');
    for (const bad of ['2026-02-30', 'not-a-date']) {
      const res = await call('DELETE', `/mood/${bad}`, A);
      assert.equal(res.status, 400, `${bad} got ${res.status}`);
    }
    assert.deepEqual(mock.rows('daily_mood_entries'), before);
  });

  await test('DELETE is author-only and idempotent 204', async () => {
    const byPartner = await call('DELETE', '/mood/2026-12-01', B);
    assert.equal(byPartner.status, 204);
    assert.equal(
      mock.rows('daily_mood_entries').some((e) => e.user_id === A && e.entry_date === '2026-12-01'),
      true,
    );

    const byStranger = await call('DELETE', '/mood/2026-12-01', C);
    assert.equal(byStranger.status, 204);
    assert.equal(
      mock.rows('daily_mood_entries').some((e) => e.user_id === A && e.entry_date === '2026-12-01'),
      true,
    );

    const byAuthor = await call('DELETE', '/mood/2026-12-01', A);
    assert.equal(byAuthor.status, 204);
    assert.equal(
      mock.rows('daily_mood_entries').some((e) => e.user_id === A && e.entry_date === '2026-12-01'),
      false,
    );

    const repeat = await call('DELETE', '/mood/2026-12-01', A);
    assert.equal(repeat.status, 204);
  });
} finally {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await mock.close();
  rmSync(temp, { recursive: true, force: true });
}

console.log(`Mood regressions: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
