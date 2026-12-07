// Web Push 前端封装（Word 需求 §5.2：PWA 通知提醒「想你了」）。
//
// 只在「浏览器支持 + 服务端配了 VAPID」时才可用；其余情况一律优雅降级，
// 由调用方展示说明，而不是把错误抛到用户脸上。
import { apiGet, apiPost } from '@/shared/utils/apiClient';

export type PushStatus = {
  configured: boolean;
  subscribed: boolean;
  deviceCount: number;
};

export type NudgeResult = {
  delivered: boolean;
  devices: number;
  pruned: number;
  failed: number;
  reason?: 'partner_has_no_subscription' | 'delivery_failed' | 'not_configured' | string;
};

/**
 * VAPID 公钥是 base64url，pushManager.subscribe 要 Uint8Array。
 * 不补齐 base64 padding 的话 atob 会抛 InvalidCharacterError。
 */
const urlBase64ToUint8Array = (base64String: string): Uint8Array => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
};

export const isPushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

export const getPushStatus = (): Promise<PushStatus> => apiGet<PushStatus>('/push/status');

export const getNotificationPermission = (): NotificationPermission | 'unsupported' =>
  isPushSupported() ? Notification.permission : 'unsupported';

/**
 * 订阅本机通知：申请权限 → 拿 VAPID 公钥 → pushManager.subscribe → 上报后端。
 * 返回 ok=false 时 reason 说明卡在哪一步（unsupported / denied / not_configured）。
 */
export const subscribeToPush = async (): Promise<{ ok: boolean; reason?: string }> => {
  if (!isPushSupported()) return { ok: false, reason: 'unsupported' };

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'denied' };

  let publicKey = '';
  try {
    const payload = await apiGet<{ publicKey: string }>('/push/public-key');
    publicKey = payload.publicKey;
  } catch {
    return { ok: false, reason: 'not_configured' };
  }
  if (!publicKey) return { ok: false, reason: 'not_configured' };

  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    }));

  await apiPost('/push/subscribe', subscription.toJSON());
  return { ok: true };
};

export const unsubscribeFromPush = async (): Promise<{ ok: boolean }> => {
  if (!isPushSupported()) return { ok: true };
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return { ok: true };

  // 先通知后端（失败也继续本地退订，否则手机会一直静默失败）
  await apiPost('/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => undefined);
  await subscription.unsubscribe();
  return { ok: true };
};

export const sendNudge = (): Promise<NudgeResult> => apiPost<NudgeResult>('/push/nudge');