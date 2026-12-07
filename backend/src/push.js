// Web Push（Word 需求 §5.2：PWA + 通知提醒「想你了」）。
//
// 设计要点：
//   1. VAPID 密钥是可选的：没配就整块功能返回 503，绝不影响其它接口启动。
//   2. 传输层可注入：PUSH_TRANSPORT=mock 时不真的发网络请求，而是记进内存 outbox，
//      这样集成测试能断言「到底发给谁、发了什么」，又不需要真的连 FCM/APNs。
//   3. 推送失败的 404/410 表示订阅已失效（用户清了数据/卸了应用），必须顺手删掉，
//      否则每次群发都会重试这些死地址。
import { config } from './config.js';
import { supabase } from './supabaseClient.js';
import { buildHttpError } from './httpErrors.js';

/**
 * 「服务端没配 VAPID」不是故障，是预期状态（密钥可选）。
 * 标 expected 让错误处理器不要为它打整条栈，否则本地/CI 日志全是废噪音。
 */
export const notConfiguredError = () => {
  const error = buildHttpError(503, '服务端未配置 Web Push（VAPID 密钥缺失）');
  error.expected = true;
  return error;
};

/** 测试与本地调试用：PUSH_TRANSPORT=mock 时累积发送记录。 */
export const pushOutbox = [];

let mockFailureStatus = 0;

/** 仅供测试：让下一次 mock 投递失败，用来验证 404/410 时的订阅清理。 */
export function setMockFailureForTests(statusCode) {
  mockFailureStatus = Number(statusCode) || 0;
}

let vapidConfigured = false;

export const isPushConfigured = () => Boolean(config.push.publicKey && config.push.privateKey);

export const isPushEnabled = () => isPushConfigured() && config.push.transport !== 'off';

const MAX_ENDPOINT_LENGTH = 1024;
const MAX_KEY_LENGTH = 200;

export class PushValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PushValidationError';
  }
}

/** 校验浏览器 pushManager.subscribe() 交回来的对象。 */
export const normalizeSubscription = (input) => {
  const endpoint = String(input?.endpoint || '').trim();
  const p256dh = String(input?.keys?.p256dh || '').trim();
  const auth = String(input?.keys?.auth || '').trim();

  if (!endpoint) throw new PushValidationError('endpoint 不能为空');
  if (endpoint.length > MAX_ENDPOINT_LENGTH) throw new PushValidationError('endpoint 过长');
  if (!/^https:\/\//i.test(endpoint)) throw new PushValidationError('endpoint 必须是 https 地址');
  if (!p256dh || p256dh.length > MAX_KEY_LENGTH) throw new PushValidationError('keys.p256dh 非法');
  if (!auth || auth.length > MAX_KEY_LENGTH) throw new PushValidationError('keys.auth 非法');
  if (!/^[A-Za-z0-9\-_=+/]+$/.test(p256dh) || !/^[A-Za-z0-9\-_=+/]+$/.test(auth)) {
    throw new PushValidationError('keys 含非法字符');
  }

  return { endpoint, p256dh, auth };
};

async function configureVapid() {
  if (vapidConfigured) return;
  const webpush = await import('web-push');
  webpush.default.setVapidDetails(config.push.subject, config.push.publicKey, config.push.privateKey);
  vapidConfigured = true;
}

/** 真正投递一条通知。失败抛错，由调用方决定是忽略还是清理订阅。 */
async function deliver(subscription, payload) {
  if (config.push.transport === 'mock') {
    if (mockFailureStatus) {
      const statusCode = mockFailureStatus;
      mockFailureStatus = 0;
      const error = new Error(`mock push failure ${statusCode}`);
      error.statusCode = statusCode;
      throw error;
    }
    pushOutbox.push({ subscription, payload });
    return;
  }
  await configureVapid();
  const webpush = await import('web-push');
  await webpush.default.sendNotification(subscription, JSON.stringify(payload), { TTL: 300, urgency: 'high' });
}

/**
 * 给某个用户的所有设备发通知。
 * 返回 { sent, pruned, failed }：
 *   sent   成功投递的设备数
 *   pruned 因 404/410 被清理的失效订阅数
 *   failed 其它失败数（网络抖动等，订阅保留，下次再试）
 */
export async function sendPushToUser(userId, payload) {
  if (!isPushEnabled()) return { sent: 0, pruned: 0, failed: 0, skipped: 'not_configured' };

  const { data, error } = await supabase.from('push_subscriptions').select('*').eq('user_id', userId);
  if (error) throw new Error(`读取推送订阅失败: ${error.message}`);
  if (!data?.length) return { sent: 0, pruned: 0, failed: 0, skipped: 'no_subscription' };

  let sent = 0;
  let pruned = 0;
  let failed = 0;

  for (const row of data) {
    const subscription = { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } };
    try {
      await deliver(subscription, payload);
      sent += 1;
      // 记录活跃时间，便于将来清理长期不用的订阅
      await supabase.from('push_subscriptions').update({ last_seen_at: new Date().toISOString() }).eq('id', row.id);
    } catch (error) {
      const statusCode = Number(error?.statusCode || 0);
      if (statusCode === 404 || statusCode === 410) {
        await supabase.from('push_subscriptions').delete().eq('id', row.id);
        pruned += 1;
      } else {
        failed += 1;
      }
    }
  }

  return { sent, pruned, failed };
}

/** 「想你了」的冷却：同一发起人 N 秒内只能戳一次，避免被当成骚扰工具。 */
const nudgeCooldown = new Map();

export function checkNudgeCooldown(userId, now = Date.now()) {
  const cooldownMs = config.pushNudgeCooldownSeconds * 1000;
  const last = nudgeCooldown.get(userId) || 0;
  const elapsed = now - last;
  if (elapsed < cooldownMs) {
    return { allowed: false, retryAfterSeconds: Math.ceil((cooldownMs - elapsed) / 1000) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function markNudgeSent(userId, now = Date.now()) {
  nudgeCooldown.set(userId, now);
}

/** 仅供测试：清掉冷却与 outbox。 */
export function resetPushStateForTests() {
  nudgeCooldown.clear();
  pushOutbox.length = 0;
}