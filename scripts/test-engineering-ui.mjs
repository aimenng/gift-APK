// Real React DOM/components and AppProvider; synthetic auth-view fixtures and HTTP responses only.
// These supplement (not replace) the real Express/SQL tests. No production credentials or network.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(rootDir, '.cache'), { recursive: true });
const temp = mkdtempSync(path.join(rootDir, '.cache/ui-regression-'));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1/' });
for (const key of ['window', 'document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Event', 'MouseEvent', 'localStorage']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// No real cross-tab channel or network is part of this deterministic regression.
globalThis.BroadcastChannel = undefined;
const React = await import('react');
const { act, createElement: h } = React;
const { createRoot } = await import('react-dom/client');
const A = { id: 'A', email: 'a@example.test', invitationCode: 'GIFT-AAAA', createdAt: '' };
const B = { id: 'B', email: 'b@example.test', invitationCode: 'GIFT-BBBB', createdAt: '' };
globalThis.__uiAuth = { currentUser: A, partner: B };
globalThis.__uiToasts = [];

await build({
  stdin: { contents: [
    'export * from "./src/features/wishes/WishListModal.tsx";',
    'export * from "./src/features/mood/DailyMoodModal.tsx";',
    'export * from "./src/features/diary/DiaryModal.tsx";',
    'export * from "./src/app/AppDataContext.tsx";',
    'export * from "./src/shared/utils/authToken.ts";',
    'export * from "./shared/contracts/wishes.js";',
    'export { AuthProvider as RealAuthProvider, useAuth as useRealAuth } from "./src/features/auth/AuthContext.tsx";',
  ].join('\n'), resolveDir: rootDir },
  outfile: path.join(temp, 'modules.cjs'), bundle: true, platform: 'node', format: 'cjs',
  external: ['react', 'react/*', 'react-dom', 'react-dom/*'],
  alias: { '@': path.join(rootDir, 'src') }, define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'synthetic-ui-context', setup(build) {
    build.onResolve({ filter: /features\/auth\/AuthContext$/ }, () => ({ path: 'auth-fixture', namespace: 'fixture' }));
    build.onResolve({ filter: /shared\/ui\/Toast$/ }, () => ({ path: 'toast-fixture', namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({ contents: name === 'auth-fixture'
      ? 'export const useAuth = () => globalThis.__uiAuth;'
      : 'const showToast = (...args) => globalThis.__uiToasts.push(args); export const useToast = () => ({showToast});' }));
  } }],
});
const mod = (await import(pathToFileURL(path.join(temp, 'modules.cjs')).href)).default;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const mood = (userId = 'A', note = '原来的备注') => ({ id: `mood-${userId}`, userId, mood: 'happy', note, date: today() });
let container; let renderer; let mountedComponent;
const render = async (Component, props = {}) => {
  if (!renderer) {
    container = document.createElement('div'); document.body.append(container); renderer = createRoot(container);
  }
  mountedComponent = Component;
  await act(async () => { renderer.render(h(Component, { isOpen: true, onClose() {}, ...props })); });
};
const rerender = (props) => render(mountedComponent, props);
const click = async (element) => {
  assert.ok(element, 'expected an existing clickable control');
  await act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
};
const input = async (element, value) => {
  assert.ok(element, 'expected an input');
  const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const button = (label) => [...container.querySelectorAll('button')].find((el) => el.textContent.trim() === label);
const settle = async (fn) => { await act(async () => { fn(); }); };
let passed = 0; let failed = 0;
const test = async (name, fn) => {
  mod.setAuthToken('session-A'); globalThis.__uiAuth = { currentUser: A, partner: B }; globalThis.__uiToasts = [];
  try { await fn(); passed++; console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}: ${error.stack}`); }
  finally {
    if (renderer) await act(async () => { renderer.unmount(); });
    renderer = null; container?.remove(); container = null;
  }
};
try {
  await test('wish success from a closed view preserves the draft of the reopened view', async () => {
    const pending = deferred();
    globalThis.fetch = (url, options) => options.method === 'POST' ? pending.promise : Promise.resolve(json({ wishes: [] }));
    await render(mod.WishListModal);
    await input(container.querySelector('input'), '旧愿望'); await click(button('添加'));
    await rerender({ isOpen: false }); await rerender({ isOpen: true });
    await input(container.querySelector('input'), '新草稿');
    await settle(() => pending.resolve(json({ wish: { id: 'old-wish' } })));
    assert.equal(container.querySelector('input').value, '新草稿');
    assert.equal(button('添加').disabled, false);
    assert.equal(globalThis.__uiToasts.some(([text]) => text === '愿望已添加'), false);
  });
  await test('old wish save completion cannot release the reopened view\'s new save lock', async () => {
    const old = deferred(); const fresh = deferred(); let writes = 0;
    globalThis.fetch = (url, options) => options.method === 'POST' ? (++writes === 1 ? old.promise : fresh.promise) : Promise.resolve(json({ wishes: [] }));
    await render(mod.WishListModal); await input(container.querySelector('input'), '旧愿望'); await click(button('添加'));
    await rerender({ isOpen: false }); await rerender({ isOpen: true });
    await input(container.querySelector('input'), '新愿望'); await click(button('添加'));
    assert.equal(writes, 2, 'new view must not remain locked by an old save');
    await settle(() => old.resolve(json({ wish: {} })));
    assert.equal(button('添加').disabled, true, 'old finally must not unlock the new write');
    await settle(() => fresh.resolve(json({ wish: {} })));
    assert.equal(button('添加').disabled, true, 'empty composer remains disabled after save');
  });
  await test('wish preview cache is isolated between authenticated sessions', async () => {
    let count = 0;
    globalThis.fetch = async () => { count++; return json({ preview: { title: `preview-${count}`, url: 'https://example.com/cache' } }); };
    const first = await mod.fetchWishPreview('https://example.com/cache');
    mod.setAuthToken('session-B');
    const second = await mod.fetchWishPreview('https://example.com/cache');
    assert.equal(first.title, 'preview-1'); assert.equal(second.title, 'preview-2'); assert.equal(count, 2);
  });
  await test('a transient preview failure does not poison all later previews', async () => {
    let count = 0;
    globalThis.fetch = async () => (++count === 1 ? json({ error: 'unavailable' }, 503) : json({ preview: { title: 'Recovered', url: 'https://example.com/retry' } }));
    assert.equal(await mod.fetchWishPreview('https://example.com/retry'), null);
    assert.equal((await mod.fetchWishPreview('https://example.com/retry'))?.title, 'Recovered');
  });
  await test('mood note can be explicitly cleared and the shared request contract sends null', async () => {
    let entries = [mood()]; let payload;
    globalThis.fetch = async (_url, options) => {
      if (options.method === 'POST') { payload = JSON.parse(options.body); entries = [mood('A', payload.note)]; return json({ entry: entries[0] }); }
      return json({ entries });
    };
    await render(mod.DailyMoodModal); await input(container.querySelector('input'), '');
    assert.equal(button('保存').disabled, false, 'empty note differs from persisted non-empty note');
    await click(button('保存')); assert.equal(payload.note, null); assert.equal(container.querySelector('input').value, '');
  });
  await test('late mood list for the previous partner does not overwrite the current list', async () => {
    const old = deferred(); let count = 0;
    globalThis.fetch = async () => (++count === 1 ? old.promise : json({ entries: [mood('A', '新关系备注')] }));
    await render(mod.DailyMoodModal);
    globalThis.__uiAuth = { currentUser: A, partner: { ...B, id: 'C' } }; await rerender({ isOpen: true });
    await settle(() => old.resolve(json({ entries: [mood('A', '旧关系备注')] })));
    assert.equal(container.querySelector('input')?.value, '新关系备注'); assert.equal(count, 2);
  });
  await test('mood validation handles overlong pasted notes before sending HTTP', async () => {
    let writes = 0;
    globalThis.fetch = async (_url, options) => {
      if (options.method === 'POST') { writes++; return json({ entry: mood() }); }
      return json({ entries: [mood()] });
    };
    await render(mod.DailyMoodModal); await input(container.querySelector('input'), 'x'.repeat(501)); await click(button('保存'));
    assert.equal(writes, 0); assert.ok(globalThis.__uiToasts.some(([, type]) => type === 'error'));
  });
  await test('late mood save does not rewrite the selected date\'s new draft', async () => {
    const pending = deferred(); let gets = 0;
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    const nextDate = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    globalThis.fetch = async (_url, options) => {
      if (options.method === 'POST') return pending.promise;
      gets++; return json({ entries: [mood(), { ...mood('A', '明天备注'), id: 'tomorrow', date: nextDate }] });
    };
    await render(mod.DailyMoodModal); await click(button('开心'));
    await click(container.querySelectorAll('button')[2]); // existing date-next control (after close/date-prev)
    await input(container.querySelector('input'), '明天的新草稿');
    await settle(() => pending.resolve(json({ entry: mood('A', '保存后内容') })));
    assert.equal(container.querySelector('input').value, '明天的新草稿'); assert.equal(gets, 1);
  });
  await test('late diary save also preserves a reopened composer', async () => {
    const pending = deferred();
    globalThis.fetch = (url, options) => options.method === 'POST' ? pending.promise : Promise.resolve(json({ entries: [] }));
    await render(mod.DiaryModal); await input(container.querySelector('textarea'), '旧日记'); await click(button('保存'));
    await rerender({ isOpen: false }); await rerender({ isOpen: true }); await input(container.querySelector('textarea'), '新日记草稿');
    await settle(() => pending.resolve(json({ entry: {} })));
    assert.equal(container.querySelector('textarea').value, '新日记草稿');
  });
  await test('old privacy rollback never mutates the next authenticated session in real AppProvider', async () => {
    const pending = deferred(); let appState;
    const Probe = () => { appState = mod.useApp(); return null; };
    const App = () => h(mod.AppProvider, null, h(Probe));
    globalThis.fetch = async (url, options) => {
      if (options.method === 'PATCH') return pending.promise;
      if (String(url).includes('/app/state')) return json({ memories: [], events: [], settings: {
        isConnected: false, inviteCode: 'GIFT-TEST', boundInviteCode: null, togetherDate: '2021-10-12',
        fuzzyHealthMode: new Headers(options.headers).get('Authorization') === 'Bearer session-B',
      } });
      return json({ requests: [] });
    };
    await render(App); let mutation;
    await act(async () => { mutation = appState.updateFuzzyHealthMode(true).catch(() => undefined); });
    await settle(() => mod.setAuthToken('session-B')); assert.equal(appState.fuzzyHealthMode, true);
    await settle(() => pending.resolve(json({ error: 'old failed request' }, 500))); await mutation;
    assert.equal(appState.fuzzyHealthMode, true, 'A\'s rollback must not turn off B\'s privacy');
  });
  await test('URL normalization rejects explicit non-web protocols and embedded credentials', async () => {
    for (const url of ['mailto:alice@example.com', 'ftp://example.com/a', 'javascript:alert(1)', 'https://alice:secret@example.com/a']) {
      assert.equal(mod.normalizeWishLinkInput(url), null, url);
      assert.equal(mod.wishCreateSchema.safeParse({ title: 'wish', link: url }).success, false);
    }
  });
  await test('URL normalization keeps bare host and port convenience without accepting expanded oversized links', async () => {
    assert.equal(mod.normalizeWishLinkInput('example.com:8443/item'), 'https://example.com:8443/item');
    assert.equal(mod.normalizeWishLinkInput('example.com/path'), 'https://example.com/path');
    assert.equal(mod.normalizeWishLinkInput('https://example.com/' + '鱼'.repeat(500)), null);
  });
  await test('AppProvider preserves memory CRUD, 413 batch splitting, events and settings after extraction', async () => {
    let appState; let batchId = 0;
    const Probe = () => { appState = mod.useApp(); return null; };
    const App = () => h(mod.AppProvider, null, h(Probe));
    const settings = { isConnected: false, inviteCode: 'GIFT-AAAA', boundInviteCode: null, togetherDate: '2021-10-12', fuzzyHealthMode: false };
    const draft = { title: 'memory', date: '2026-01-02', imageUrl: 'https://example.com/a.jpg', userId: 'A', type: 'photo' };
    globalThis.fetch = async (url, options) => {
      const path = String(url).split('?')[0]; const body = options.body ? JSON.parse(options.body) : {};
      if (path.endsWith('/app/state')) return json({ memories: [], events: [], settings });
      if (path.endsWith('/bindings/pending')) return json({ requests: [] });
      if (options.method === 'DELETE') return new Response(null, { status: 204 });
      if (path.endsWith('/memories/batch')) return body.memories.length > 1 ? json({ error: 'payload too large' }, 413) : json({ memories: body.memories.map((item) => ({ ...item, id: `batch-${++batchId}` })) });
      if (path.includes('/memories')) return json({ memory: { ...draft, ...body, id: 'saved' } });
      if (path.includes('/events')) return json({ event: { date: '2026-01-02', ...body, id: 'event' } });
      if (path.includes('/settings')) { Object.assign(settings, body); return json({ settings }); }
      throw new Error('Unexpected synthetic request: ' + path);
    };
    await render(App);
    await act(async () => { await appState.addMemory(draft); });
    assert.equal(appState.memories[0].id, 'saved');
    await act(async () => { await appState.updateMemory('saved', { title: 'edited' }); });
    assert.equal(appState.memories[0].title, 'edited');
    await act(async () => { assert.equal(await appState.addMemoriesBatch([draft, draft]), 2); });
    assert.equal(appState.memories.length, 3); assert.ok(appState.yearStats.length > 0);
    await act(async () => { await appState.deleteMemory('saved'); }); assert.equal(appState.memories.length, 2);
    await act(async () => { await appState.addEvent({ title: 'anniversary', date: '2026-01-02' }); });
    assert.equal(appState.events[0].id, 'event');
    await act(async () => { await appState.updateEvent('event', { title: 'edited event' }); }); assert.equal(appState.events[0].title, 'edited event');
    await act(async () => { await appState.deleteEvent('event'); }); assert.equal(appState.events.length, 0);
    await act(async () => { await appState.updateTogetherDate('2020-02-02'); await appState.updateFuzzyHealthMode(true); });
    assert.equal(appState.togetherDate, '2020-02-02'); assert.equal(appState.fuzzyHealthMode, true);
  });
  await test('notification endpoint failure does not discard a valid auth snapshot', async () => {
    let snapshot;
    const Probe = () => { snapshot = mod.useRealAuth(); return null; };
    const App = () => h(mod.RealAuthProvider, null, h(Probe));
    globalThis.fetch = async (url) => {
      if (String(url).includes('/auth/me')) return json({ user: A, partner: B });
      if (String(url).includes('/notifications')) return json({ error: 'notification service unavailable' }, 400);
      return json({ entries: [], state: null, stats: {} });
    };
    await render(App);
    assert.equal(snapshot.authReady, true);
    assert.equal(snapshot.currentUser?.id, 'A', 'notification availability is not authentication validity');
  });
  await test('registration timeout recovery cannot log in the previous account after a session switch', async () => {
    let snapshot; let loginRequests = 0;
    const Probe = () => { snapshot = mod.useRealAuth(); return null; };
    const App = () => h(mod.RealAuthProvider, null, h(Probe));
    globalThis.fetch = async (url, options) => {
      if (String(url).includes('/auth/register/verify')) return json({ error: 'synthetic timeout' }, 408);
      if (String(url).includes('/auth/login')) { loginRequests++; return json({ token: 'session-A-restored', user: A, partner: B }); }
      if (String(url).includes('/auth/me')) return json({ user: new Headers(options.headers).get('Authorization') === 'Bearer session-B' ? B : A, partner: null });
      return json({ notifications: [], entries: [], state: null, stats: {} });
    };
    await render(App); let verification;
    await act(async () => { verification = snapshot.verifyRegisterCode('a@example.test', '123456', 'test-password'); });
    await settle(() => mod.setAuthToken('session-B'));
    await act(async () => { await verification; });
    assert.equal(loginRequests, 0, 'old timeout recovery must not start a new login with the next session');
    assert.equal(snapshot.currentUser?.id, 'B');
  });
} finally {
  dom.window.close(); rmSync(temp, { recursive: true, force: true });
}
console.log(`React UI regressions: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
