/**
 * 会话同步：同一个浏览器里的所有标签页，以及同一设备上的所有窗口。
 *
 * 为什么不是一句 `window.dispatchEvent`：
 *   1. 只发 window 事件 → 只有「当前这个标签页」能收到。在 A 标签登录、B 标签还停在
 *      上一个账号的数据上，是很容易踩到的真实场景（同一个手机开两个 PWA 卡片、
 *      桌面端两个浏览器窗口）。
 *   2. `BroadcastChannel` 能做到秒级、无轮询；
 *   3. 老 Safari / 内嵌 WebView 没有 BroadcastChannel，用 localStorage 的 `storage`
 *      事件兜底（它天然不会在写入方自己身上触发，不会形成回环）。
 *
 * 两个通道可能同时到（新浏览器两条都支持），所以收侧做 120ms 去重，避免一次登录
 * 触发两轮全量拉取。
 */

export const SESSION_SYNC_EVENT = 'gifts-session-sync';

const CHANNEL_NAME = 'gifts-session-sync-v1';
const STORAGE_KEY = 'gifts_session_sync_tick';
const INBOUND_DEDUPE_MS = 120;

let channel: BroadcastChannel | null = null;
let channelTried = false;
let inboundBound = false;
let lastInboundAt = 0;

const getChannel = (): BroadcastChannel | null => {
  if (typeof window === 'undefined' || channelTried) return channel;
  channelTried = true;
  if (typeof BroadcastChannel !== 'function') return null;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
  } catch {
    channel = null;
  }
  return channel;
};

/** 把「别的标签页发生了会话变化」翻译成本地 window 事件——监听方只认一种事件。 */
const emitLocal = () => {
  window.dispatchEvent(new Event(SESSION_SYNC_EVENT));
};

const handleInbound = () => {
  const now = Date.now();
  if (now - lastInboundAt < INBOUND_DEDUPE_MS) return;
  lastInboundAt = now;
  emitLocal();
};

const bindInbound = () => {
  if (inboundBound || typeof window === 'undefined') return;
  inboundBound = true;

  getChannel()?.addEventListener('message', handleInbound);

  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) handleInbound();
  });
};

/**
 * 广播一次「会话变了」。调用方（登录 / 退出 / 改资料 / 接受绑定）不需要知道
 * 有几个标签页，本地和远端都会收到。
 */
export const triggerSessionSync = (): void => {
  if (typeof window === 'undefined') return;

  // 本地监听者先跑：当前标签页的界面必须在下一帧就更新，不能等通道往返。
  emitLocal();

  getChannel()?.postMessage({ at: Date.now() });

  try {
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
  } catch {
    // 隐私模式下 localStorage 可能不可写；BroadcastChannel 已经发过了。
  }
};

export const onSessionSync = (handler: () => void): (() => void) => {
  if (typeof window === 'undefined') return () => undefined;

  bindInbound();
  window.addEventListener(SESSION_SYNC_EVENT, handler);
  return () => window.removeEventListener(SESSION_SYNC_EVENT, handler);
};
