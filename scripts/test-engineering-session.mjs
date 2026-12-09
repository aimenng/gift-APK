// Runs the real frontend modules offline; only browser storage and fetch are replaced.
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = mkdtempSync(path.join(tmpdir(), 'gifts-session-test-'));
const windowStub = new EventTarget();
windowStub.location = { hostname: '127.0.0.1' };
windowStub.setTimeout = setTimeout;
windowStub.clearTimeout = clearTimeout;
globalThis.window = windowStub;
const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};
buildSync({
  stdin: { contents: [
    'src/shared/utils/apiClient.ts', 'src/shared/utils/authToken.ts',
    'src/features/focus/focusTimerStateCache.ts', 'src/features/focus/focusStatsCache.ts',
    'src/features/period/periodTrackerCache.ts',
  ].map((name) => `export * from ${JSON.stringify(path.join(root, name))};`).join('\n'), resolveDir: root },
  outfile: path.join(temp, 'modules.mjs'), bundle: true, platform: 'node', format: 'esm',
  alias: { '@': path.join(root, 'src') }, define: { 'import.meta.env': '{}' },
});
const mod = await import(pathToFileURL(path.join(temp, 'modules.mjs')).href);
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
let passed = 0; let failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${error.message}`); }
};
const reset = () => {
  mod.clearFocusStatsCache(); mod.clearFocusTimerStateCache(); mod.clearPeriodTrackerCache();
  mod.setAuthToken('session-A');
};
try {
  await test('late successful response from A is discarded after switching to B', async () => {
    reset(); const pending = deferred();
    globalThis.fetch = () => pending.promise;
    const request = mod.apiGet('/auth/me');
    mod.setAuthToken('session-B'); pending.resolve(response({ user: { id: 'A' } }));
    await assert.rejects(request, { name: 'AbortError' });
    assert.equal(mod.getAuthToken(), 'session-B');
  });
  await test('late 401 from A is cancellation, not a failure of B', async () => {
    reset(); const pending = deferred(); globalThis.fetch = () => pending.promise;
    const request = mod.apiGet('/auth/me');
    mod.setAuthToken('session-B'); pending.resolve(response({ error: 'expired A' }, 401));
    await assert.rejects(request, { name: 'AbortError' });
    assert.equal(mod.getAuthToken(), 'session-B');
  });
  await test('GET retry never switches authorization to a different account', async () => {
    reset(); let calls = 0;
    globalThis.fetch = async () => { calls++; mod.setAuthToken('session-B'); throw new TypeError('Failed to fetch'); };
    await assert.rejects(mod.apiGet('/diary'), { name: 'AbortError' });
    assert.equal(calls, 1);
  });
  await test('logout then login with the same token invalidates old requests', async () => {
    reset(); const pending = deferred(); globalThis.fetch = () => pending.promise;
    const request = mod.apiGet('/diary');
    mod.clearAuthToken(); mod.setAuthToken('session-A'); pending.resolve(response({ entries: ['private'] }));
    await assert.rejects(request, { name: 'AbortError' });
  });
  await test('cross-tab logout/login ABA invalidates work even if storage already contains the original token', async () => {
    reset(); const pending = deferred(); globalThis.fetch = () => pending.promise;
    const request = mod.apiGet('/diary');
    // Other-tab events may queue while storage has already changed back to A.
    store.delete(mod.AUTH_TOKEN_KEY); store.set(mod.AUTH_TOKEN_KEY, 'session-A');
    const event = new Event('storage'); Object.defineProperty(event, 'key', { value: mod.AUTH_TOKEN_KEY });
    windowStub.dispatchEvent(event); pending.resolve(response({ entries: ['old-A-private'] }));
    await assert.rejects(request, { name: 'AbortError' });
  });
  await test('one cross-tab event does not invalidate fresh work started by another subscriber', async () => {
    reset(); let request;
    const unsubscribe = mod.onAuthTokenChange(() => { request = mod.apiGet('/auth/me'); });
    const observer = mod.onAuthTokenChange(() => {});
    globalThis.fetch = async () => response({ id: 'B' }); store.set(mod.AUTH_TOKEN_KEY, 'session-B');
    const event = new Event('storage'); Object.defineProperty(event, 'key', { value: mod.AUTH_TOKEN_KEY });
    windowStub.dispatchEvent(event); unsubscribe(); observer();
    assert.deepEqual(await request, { id: 'B' });
  });
  await test('external AbortSignal cancels, without retrying or becoming a timeout', async () => {
    reset(); const controller = new AbortController(); controller.abort(); let calls = 0;
    globalThis.fetch = async (_url, opts) => { calls++; assert.equal(opts.signal.aborted, true); throw new DOMException('cancel', 'AbortError'); };
    await assert.rejects(mod.apiRequest('/diary', { signal: controller.signal }), { name: 'AbortError' });
    assert.ok(calls <= 1);
  });
  await test('Headers objects survive merging; private requests opt out of caching', async () => {
    reset(); let captured;
    globalThis.fetch = async (_url, opts) => { captured = opts; return response({ ok: true }); };
    await mod.apiRequest('/diary', { headers: new Headers({ 'X-Request-Test': 'kept' }) });
    assert.equal(new Headers(captured.headers).get('X-Request-Test'), 'kept');
    assert.equal(new Headers(captured.headers).get('Authorization'), 'Bearer session-A');
    assert.equal(captured.cache, 'no-store');
  });
  await test('same-tab token changes notify subscribers exactly once', async () => {
    reset(); const tokens = []; const unsubscribe = mod.onAuthTokenChange((token) => tokens.push(token));
    mod.setAuthToken('session-B'); mod.clearAuthToken(); unsubscribe(); mod.setAuthToken('session-C');
    assert.deepEqual(tokens, ['session-B', null]);
  });
  await test('storage.clear in another tab also invalidates the session', async () => {
    reset(); const tokens = []; const unsubscribe = mod.onAuthTokenChange((token) => tokens.push(token));
    store.clear(); const event = new Event('storage'); Object.defineProperty(event, 'key', { value: null });
    windowStub.dispatchEvent(event); unsubscribe();
    assert.deepEqual(tokens, [null]);
  });
  await test('timer cache never labels A data as B while B is loading', async () => {
    reset(); mod.updateFocusTimerStateCache('A', { mode: 'break', timerSeconds: 120, currentSeconds: 99, isActive: true });
    const pending = deferred(); globalThis.fetch = () => pending.promise;
    const request = mod.fetchFocusTimerState({ userId: 'B', force: true });
    const duringLoad = mod.getCachedFocusTimerState('B');
    pending.resolve(response({ timerState: { mode: 'focus', timerSeconds: 1500, currentSeconds: 100, isActive: false } }));
    await request; assert.equal(duringLoad, null);
  });
  await test('timer read superseded by an optimistic update keeps the started timer', async () => {
    reset(); const pending = deferred(); globalThis.fetch = () => pending.promise;
    const request = mod.fetchFocusTimerState({ userId: 'A', force: true });
    mod.updateFocusTimerStateCache('A', { mode: 'countdown', initialSeconds: 1500, currentSeconds: 1500, isActive: true });
    pending.resolve(response({ timerState: { mode: 'countup', initialSeconds: 300, currentSeconds: 30, isActive: true } }));
    const settled = await request;
    assert.deepEqual(settled, { mode: 'countdown', initialSeconds: 1500, currentSeconds: 1500, isActive: true, startedAt: null, updatedAt: null });
    assert.deepEqual(mod.getCachedFocusTimerState('A'), settled);
  });
  await test('stats read superseded by a completed session keeps the updated totals', async () => {
    reset(); const pending = deferred(); globalThis.fetch = () => pending.promise;
    const request = mod.fetchFocusStats({ userId: 'A', force: true });
    const updated = { todayFocusTime: 42, todaySessions: 3, streak: 2, totalSessions: 7, lastFocusDate: null };
    mod.updateFocusStatsCache('A', updated);
    pending.resolve(response({ stats: { todayFocusTime: 1, todaySessions: 1, streak: 1, totalSessions: 1, lastFocusDate: null } }));
    const settled = await request;
    assert.deepEqual(settled, updated);
    assert.deepEqual(mod.getCachedFocusStats('A'), updated);
  });
  for (const [label, fetcher, clear, cached, body] of [
    ['timer', () => mod.fetchFocusTimerState({ userId: 'A', force: true }), mod.clearFocusTimerStateCache, () => mod.getCachedFocusTimerState('A'), { timerState: { mode: 'focus', currentSeconds: 80 } }],
    ['stats', () => mod.fetchFocusStats({ userId: 'A', force: true }), mod.clearFocusStatsCache, () => mod.getCachedFocusStats('A'), { stats: { todayFocusTime: 10 } }],
    ['health', () => mod.fetchPeriodTrackerEntries({ userId: 'A', partnerId: 'B', force: true }), mod.clearPeriodTrackerCache, () => mod.getCachedPeriodTrackerEntries('A', 'B'), { entries: [{ userId: 'A', date: '2026-12-01' }] }],
  ]) {
    await test(`${label} cache clear invalidates requests already in flight`, async () => {
      reset(); const pending = deferred(); globalThis.fetch = () => pending.promise;
      const request = fetcher(); clear(); pending.resolve(response(body)); await request.catch(() => undefined);
      assert.equal(cached(), null);
    });
  }
} finally { rmSync(temp, { recursive: true, force: true }); }
console.log(`Session regressions: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
