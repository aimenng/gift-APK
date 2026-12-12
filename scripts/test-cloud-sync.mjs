// QA 审计：云同步 src/app/data/useCloudAppState.ts 的 in-flight 记账。
//
// 为什么要有这个文件：2026-12-12 在真机尺寸浏览器里发现「接口返回 4 条回忆，
// 界面却一直是空的」。根因是 in-flight 标志用布尔 + finally 里按 epoch 提前 return：
// React StrictMode 的 setup → cleanup → setup 会把第一次同步的 epoch 作废，
// 第二次 setup 看到 in-flight 只排队，而第一次的 finally 因为 epoch 不匹配直接 return，
// 标志永远解不掉，排队的那次也永远没人跑。本地开发下回忆、纪念日永远是空的；
// 生产没有 StrictMode 才碰巧没炸——这属于「靠运气对」，必须钉成回归测试。
//
// 这里用真实 React + StrictMode + jsdom + 假 fetch 复现同一条时序。

import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(rootDir, '.cache'), { recursive: true });
const temp = mkdtempSync(path.join(rootDir, '.cache/cloud-sync-'));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5173/' });

for (const key of ['window', 'document', 'HTMLElement', 'Event', 'localStorage', 'StorageEvent']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const MEMORIES = [
  { id: 'm1', title: '海边的一天', date: '2026-05-03', image: 'data:image/png;base64,AAAA', rotation: '-rotate-1' },
  { id: 'm2', title: '夜跑', date: '2026-06-01', image: 'data:image/png;base64,BBBB', rotation: 'rotate-1' },
];

const calls = [];
let stateStatus = 200;
globalThis.fetch = async (url) => {
  const href = String(url);
  calls.push(href);
  if (href.includes('/bindings/pending')) {
    return new Response(JSON.stringify({ requests: [] }), { status: 200 });
  }
  if (href.includes('/app/state')) {
    if (stateStatus !== 200) {
      return new Response(JSON.stringify({ error: 'boom' }), { status: stateStatus });
    }
    return new Response(
      JSON.stringify({
        memories: MEMORIES,
        events: [],
        settings: { isConnected: true, inviteCode: 'AB', boundInviteCode: 'AB', togetherDate: '2021-10-12', fuzzyHealthMode: false },
        memoryPagination: { hasMore: false, limit: 30, page: 1, total: 2, totalPages: 1 },
        yearStats: [],
      }),
      { status: 200 }
    );
  }
  // /api/health（timeService 校准）等：给个能解析的 JSON 就够。
  return new Response(JSON.stringify({ ok: true, time: new Date().toISOString() }), { status: 200 });
};

await build({
  stdin: {
    contents: [
      'export * from "./src/app/data/useCloudAppState.ts";',
      'export * from "./src/shared/utils/authToken.ts";',
      'export * from "./src/shared/utils/sessionSync.ts";',
    ].join('\n'),
    resolveDir: rootDir,
  },
  outfile: path.join(temp, 'modules.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['react', 'react/*', 'react-dom', 'react-dom/*'],
  alias: { '@': path.join(rootDir, 'src') },
  define: { 'import.meta.env': '{}' },
});

const imported = await import(pathToFileURL(path.join(temp, 'modules.cjs')).href);
const mod = imported.default ?? imported;
const { useCloudAppState, setAuthToken, clearAuthToken, triggerSessionSync } = mod;
const React = await import('react');
const { act, createElement: h, StrictMode } = React;
const { createRoot } = await import('react-dom/client');

let pass = 0;
let fail = 0;
const check = (name, condition, detail = '') => {
  if (condition) {
    pass += 1;
    console.log(`  PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${name}${detail ? `  ${detail}` : ''}`);
  }
};

const realSetTimeout = setTimeout;
const flush = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => realSetTimeout(resolve, 0));
};

let seen = [];
const Probe = () => {
  const state = useCloudAppState();
  seen.push(state.memories.length);
  return null;
};

let container = null;
let renderer = null;
const mount = async (strict) => {
  container = dom.window.document.createElement('div');
  dom.window.document.body.append(container);
  renderer = createRoot(container);
  await act(async () => {
    renderer.render(strict ? h(StrictMode, null, h(Probe)) : h(Probe));
  });
  await flush();
};
const unmount = async () => {
  if (!renderer) return;
  await act(async () => {
    renderer.unmount();
  });
  renderer = null;
  container?.remove();
  container = null;
  await flush();
};
const reset = () => {
  calls.length = 0;
  seen = [];
  stateStatus = 200;
};

const stateCalls = () => calls.filter((href) => href.includes('/app/state')).length;

console.log('云同步 in-flight 记账');
reset();
setAuthToken('token-1');
await mount(true);
check('StrictMode 下首屏仍然把回忆拉下来', seen.at(-1) === 2, `最后看到的条数=${seen.at(-1)}`);
check('StrictMode 下真的发过 /app/state', stateCalls() >= 1, `次数=${stateCalls()}`);
await unmount();

reset();
setAuthToken('token-2');
await mount(false);
check('非 StrictMode 挂载同样拉到回忆', seen.at(-1) === 2, `最后看到的条数=${seen.at(-1)}`);

const before = stateCalls();
await act(async () => {
  triggerSessionSync();
});
await flush();
check('会话同步事件能再触发一次同步（in-flight 标志没被泄漏）', stateCalls() > before, `前=${before} 后=${stateCalls()}`);
check('再次同步后回忆仍然在', seen.at(-1) === 2, `最后看到的条数=${seen.at(-1)}`);

const beforeAuth = stateCalls();
await act(async () => {
  setAuthToken('token-3');
});
await flush();
check('换 token 会先清空再重新拉', seen.includes(0) && seen.at(-1) === 2, `序列尾部=${seen.slice(-4).join(',')}`);
check('换 token 之后确实又发了一次 /app/state', stateCalls() > beforeAuth, `前=${beforeAuth} 后=${stateCalls()}`);
await unmount();

reset();
clearAuthToken();
await mount(true);
check('没有 token 时不请求 app/state', stateCalls() === 0, `次数=${stateCalls()}`);
check('没有 token 时回忆是空的', seen.at(-1) === 0, `最后看到的条数=${seen.at(-1)}`);
await unmount();

reset();
setAuthToken('token-4');
stateStatus = 500;
await mount(true);
check('500 不会把 in-flight 标志卡死（后续同步仍能发出去）', stateCalls() >= 1, `次数=${stateCalls()}`);
const afterFail = stateCalls();
stateStatus = 200;
await act(async () => {
  triggerSessionSync();
});
await flush();
check('失败之后再来一次同步请求照发', stateCalls() > afterFail, `前=${afterFail} 后=${stateCalls()}`);
await unmount();

console.log(`\nQA cloud sync: ${pass} passed, ${fail} failed`);
rmSync(temp, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
