// QA 审计：变更流客户端 src/lib/realtime.ts（useChangeFeed）。
//
// 为什么要有这个文件：轮询在 document.visibilityState === 'hidden' 时会暂停，
// 所以「伴侣写入后自己的界面会自动刷新」这条路径在真实浏览器里很难手工验——
// 窗口一被遮挡就不轮询了，看起来像没生效。这里用假时钟把它固化成回归测试：
// 游标是否推进、非关心表是否被吞掉、隐藏时是否真的停、切回来是否立刻补一次、
// 401 之后是否重置游标、失败退避是否翻倍并封顶、空转三轮后是否降频。

import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(rootDir, '.cache'), { recursive: true });
const temp = mkdtempSync(path.join(rootDir, '.cache/change-feed-'));
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5173/' });

for (const key of ['window', 'document', 'HTMLElement', 'Event', 'localStorage', 'StorageEvent']) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// 可见性由测试说了算：真实 tab 一被遮挡就 hidden，轮询随之暂停。
let visibility = 'visible';
Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visibility });
Object.defineProperty(dom.window.document, 'hidden', { configurable: true, get: () => visibility === 'hidden' });

// 只接管 window.setTimeout —— realtime.ts 用的是 window.setTimeout，
// 而 apiClient 用的是裸 setTimeout（Node 全局），后者保持真实，60s 超时不会误触发。
let clock = 0;
let nextTimerId = 1;
const timers = new Map();
const realSetTimeout = setTimeout;
dom.window.setTimeout = (fn, delay = 0, ...args) => {
  const id = nextTimerId;
  nextTimerId += 1;
  timers.set(id, { at: clock + Number(delay) || 0, fn, args });
  return id;
};
dom.window.clearTimeout = (id) => {
  timers.delete(id);
};
const flush = async () => {
  // poll() 是 async，回调本身返回 undefined；给微任务和已排队的宏任务几个 tick。
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => realSetTimeout(resolve, 0));
};
const advance = async (ms) => {
  const target = clock + ms;
  for (let guard = 0; guard < 200; guard += 1) {
    const due = [...timers.entries()]
      .filter(([, timer]) => timer.at <= target)
      .sort((a, b) => a[1].at - b[1].at);
    if (!due.length) break;
    const [id, timer] = due[0];
    timers.delete(id);
    clock = Math.max(clock, timer.at);
    await timer.fn(...timer.args);
    await flush();
  }
  clock = target;
  await flush();
};

const calls = [];
let responder = () => ({ status: 200, body: { seq: 0, events: [], bootstrapped: true } });
globalThis.fetch = async (url) => {
  calls.push({ url: String(url), t: clock });
  const result = responder(String(url));
  return new Response(JSON.stringify(result.body ?? {}), { status: result.status ?? 200 });
};

await build({
  stdin: {
    contents: [
      'export * from "./src/lib/realtime.ts";',
      'export * from "./src/shared/utils/authToken.ts";',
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
const { useChangeFeed, setAuthToken } = mod;
const React = await import('react');
const { act, createElement: h } = React;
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

const received = [];
const errors = [];
const WATCHED = ['time_capsules', 'memories'];
const Probe = () => {
  useChangeFeed({
    tables: WATCHED,
    onEvents: (events) => received.push(...events),
    onError: (error) => errors.push(error),
  });
  return null;
};

// 每个用例一块新的容器和 root：unmount 过的 root 不能复用。
let container = null;
let renderer = null;
const mount = async (Component = Probe) => {
  container = dom.window.document.createElement('div');
  dom.window.document.body.append(container);
  renderer = createRoot(container);
  await act(async () => {
    renderer.render(h(Component));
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
  received.length = 0;
  errors.length = 0;
  timers.clear();
  clock = 0;
};

setAuthToken('qa-token');

console.log('\n[1] 引导：首次不带 since，只拿水位线');
{
  reset();
  responder = () => ({ status: 200, body: { seq: 7, events: [], bootstrapped: true } });
  await mount();
  check('首次请求不带 since', calls[0]?.url === '/api/changes', `got=${calls[0]?.url}`);
  check('引导请求只发一次', calls.length === 1, `got=${calls.length}`);
  check('引导阶段不投递事件', received.length === 0, `got=${received.length}`);
  await unmount();
}

console.log('\n[2] 游标：第二次起带上 since，且用服务端回的水位线');
{
  reset();
  let round = 0;
  responder = () => {
    round += 1;
    return { status: 200, body: { seq: 6 + round, events: [] } };
  };
  await mount();
  await advance(2_500);
  check('第二次带上 since=7', calls[1]?.url === '/api/changes?since=7', `got=${calls[1]?.url}`);
  await advance(2_500);
  check('第三次带上 since=8', calls[2]?.url === '/api/changes?since=8', `got=${calls[2]?.url}`);
  check('空转期间不投递事件', received.length === 0, `got=${received.length}`);
  await unmount();
}

console.log('\n[3] 过滤：只投递关心的表，但游标照样越过不关心的表');
{
  reset();
  let round = 0;
  responder = () => {
    round += 1;
    if (round === 1) return { status: 200, body: { seq: 10, events: [], bootstrapped: true } };
    if (round === 2) {
      return {
        status: 200,
        body: {
          seq: 12,
          events: [
            { seq: 11, table: 'wishes', action: 'insert', recordId: 'w1', payload: null, actorId: 'A', createdAt: '' },
            { seq: 12, table: 'time_capsules', action: 'insert', recordId: 'c1', payload: null, actorId: 'A', createdAt: '' },
          ],
        },
      };
    }
    return { status: 200, body: { seq: 12, events: [] } };
  };
  await mount();
  await advance(2_500);
  check('只收到关心的表', received.length === 1 && received[0]?.table === 'time_capsules', JSON.stringify(received.map((e) => e.table)));
  check('事件内容原样透传', received[0]?.recordId === 'c1' && received[0]?.actorId === 'A', JSON.stringify(received[0]));
  await advance(2_500);
  check('游标越过被过滤的表', calls[2]?.url === '/api/changes?since=12', `got=${calls[2]?.url}`);
  await unmount();
}

console.log('\n[4] 不传 tables：全部投递');
{
  reset();
  let round = 0;
  const all = [];
  const AllProbe = () => {
    useChangeFeed({ onEvents: (events) => all.push(...events) });
    return null;
  };
  responder = () => {
    round += 1;
    if (round === 1) return { status: 200, body: { seq: 1, events: [], bootstrapped: true } };
    if (round === 2) {
      return {
        status: 200,
        body: {
          seq: 3,
          events: [
            { seq: 2, table: 'wishes', action: 'insert', recordId: 'w1', payload: null, actorId: 'A', createdAt: '' },
            { seq: 3, table: 'diary_entries', action: 'insert', recordId: 'd1', payload: null, actorId: 'B', createdAt: '' },
          ],
        },
      };
    }
    return { status: 200, body: { seq: 3, events: [] } };
  };
  await mount(AllProbe);
  await advance(2_500);
  check('不传 tables 时全部投递', all.length === 2, `got=${all.length}`);
  await unmount();
}

console.log('\n[5] 可见性：隐藏时停表，切回来立刻补一次');
{
  reset();
  responder = () => ({ status: 200, body: { seq: 5, events: [], bootstrapped: true } });
  await mount();
  const before = calls.length;
  visibility = 'hidden';
  await advance(20_000);
  check('隐藏期间一次都不轮询', calls.length === before, `before=${before} after=${calls.length}`);
  visibility = 'visible';
  dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
  await flush();
  check('切回可见立刻补一次', calls.length === before + 1, `before=${before} after=${calls.length}`);
  check('补的那次仍带游标', calls.at(-1)?.url === '/api/changes?since=5', `got=${calls.at(-1)?.url}`);
  await unmount();
  visibility = 'visible';
}

console.log('\n[6] 401：游标作废、停表，等登录态变化再重新引导');
{
  reset();
  let round = 0;
  responder = () => {
    round += 1;
    if (round === 1) return { status: 200, body: { seq: 9, events: [], bootstrapped: true } };
    return { status: 401, body: { error: '登录已失效' } };
  };
  await mount();
  await advance(2_500);
  const after401 = calls.length;
  await advance(20_000);
  check('401 之后不再空转轮询', calls.length === after401, `after401=${after401} now=${calls.length}`);
  responder = () => ({ status: 200, body: { seq: 20, events: [], bootstrapped: true } });
  setAuthToken('qa-token-2');
  await flush();
  check('登录态变化后重新引导（不带 since）', calls.at(-1)?.url === '/api/changes', `got=${calls.at(-1)?.url}`);
  await unmount();
  setAuthToken('qa-token');
}

console.log('\n[7] 失败退避：翻倍并封顶 30s');
{
  reset();
  responder = () => ({ status: 500, body: { error: 'boom' } });
  await mount();
  await advance(120_000);
  const times = calls.map((call) => call.t);
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  check('首次失败后按 2.5s 重试', gaps[0] === 2_500, `got=${gaps[0]}`);
  check('第二次失败后翻倍到 5s', gaps[1] === 5_000, `got=${gaps[1]}`);
  check('第三次失败后翻倍到 10s', gaps[2] === 10_000, `got=${gaps[2]}`);
  check('第四次失败后翻倍到 20s', gaps[3] === 20_000, `got=${gaps[3]}`);
  check('第五次起封顶 30s', gaps[4] === 30_000 && gaps[5] === 30_000, `got=${JSON.stringify(gaps.slice(4, 6))}`);
  check('失败回调被调用', errors.length >= 1, `got=${errors.length}`);
  await unmount();
}

console.log('\n[8] 降频：连续三轮空转后从 2.5s 放宽到 5s');
{
  reset();
  responder = () => ({ status: 200, body: { seq: 3, events: [] } });
  await mount();
  await advance(30_000);
  const times = calls.map((call) => call.t);
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  check('前两轮仍是 2.5s', gaps.slice(0, 2).every((gap) => gap === 2_500), `got=${JSON.stringify(gaps.slice(0, 2))}`);
  check('第三轮空转后放宽到 5s', gaps[2] === 5_000 && gaps[3] === 5_000, `got=${JSON.stringify(gaps.slice(2, 4))}`);
  await unmount();
}

console.log('\n[9] 有事件时立刻恢复 2.5s 节奏');
{
  reset();
  let round = 0;
  responder = () => {
    round += 1;
    if (round === 1) return { status: 200, body: { seq: 1, events: [], bootstrapped: true } };
    if (round === 5) {
      return {
        status: 200,
        body: {
          seq: 2,
          events: [{ seq: 2, table: 'time_capsules', action: 'insert', recordId: 'c9', payload: null, actorId: 'A', createdAt: '' }],
        },
      };
    }
    return { status: 200, body: { seq: round >= 5 ? 2 : 1, events: [] } };
  };
  await mount();
  await advance(40_000);
  const times = calls.map((call) => call.t);
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  check('事件之后立刻回到 2.5s', gaps[4] === 2_500, `got=${gaps[4]}`);
  check('事件确实投递了', received.length === 1 && received[0]?.recordId === 'c9', JSON.stringify(received));
  await unmount();
}

rmSync(temp, { recursive: true, force: true });
console.log(`\nQA change feed: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
