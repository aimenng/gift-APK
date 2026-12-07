import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellOff, Heart, Loader2, X } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/shared/ui/Toast';
import {
  getNotificationPermission,
  getPushStatus,
  isPushSupported,
  sendNudge,
  subscribeToPush,
  unsubscribeFromPush,
  type PushStatus,
} from '@/features/push/push';

interface PushNudgeModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * 「想你了」——Word 需求 §5.2 的 Web Push 入口。
 *
 * 两块能力：
 *   1. 在**这台设备**上开/关系统通知（走 pushManager.subscribe，多设备各自独立）。
 *   2. 戳一下，让对方的手机弹一条「想你了」。
 *
 * 降级顺序：浏览器不支持 → 说明怎么装 PWA；服务端没配 VAPID → 说明功能未开启；
 * 权限被拒 → 引导去浏览器设置里改。任何一种都不该让按钮变成死按钮。
 */
export const PushNudgeModal: React.FC<PushNudgeModalProps> = ({ isOpen, onClose }) => {
  const { partner } = useAuth();
  const { showToast } = useToast();

  const [status, setStatus] = useState<PushStatus | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [loading, setLoading] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [nudging, setNudging] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const supported = isPushSupported();

  const stopCooldownTimer = useCallback(() => {
    if (cooldownRef.current) {
      clearInterval(cooldownRef.current);
      cooldownRef.current = null;
    }
  }, []);

  const startCooldown = useCallback(
    (seconds: number) => {
      stopCooldownTimer();
      setCooldown(seconds);
      cooldownRef.current = setInterval(() => {
        setCooldown((prev) => {
          if (prev <= 1) {
            stopCooldownTimer();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    },
    [stopCooldownTimer]
  );

  const refresh = useCallback(async () => {
    setPermission(getNotificationPermission());
    if (!supported) return;
    setLoading(true);
    try {
      const next = await getPushStatus();
      setStatus(next);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [supported]);

  useEffect(() => {
    if (!isOpen) {
      stopCooldownTimer();
      setCooldown(0);
      return;
    }
    void refresh();
  }, [isOpen, refresh, stopCooldownTimer]);

  useEffect(() => () => stopCooldownTimer(), [stopCooldownTimer]);

  const handleToggleNotifications = async () => {
    if (!supported || toggling) return;
    setToggling(true);
    try {
      if (status?.subscribed) {
        await unsubscribeFromPush();
        showToast('已关闭这台设备的通知', 'love');
      } else {
        const result = await subscribeToPush();
        if (result.ok) {
          showToast('已开启，对方戳你时手机会收到通知', 'success');
        } else if (result.reason === 'denied') {
          showToast('通知权限被拒，请在浏览器设置里允许通知', 'error');
        } else if (result.reason === 'not_configured') {
          showToast('服务端还没配置通知密钥', 'error');
        } else {
          showToast('当前环境不支持系统通知', 'error');
        }
      }
      await refresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : '操作失败，请重试', 'error');
    } finally {
      setToggling(false);
    }
  };

  const handleNudge = async () => {
    if (nudging || cooldown > 0) return;
    setNudging(true);
    try {
      const result = await sendNudge();
      if (result.delivered) {
        showToast(`已戳到对方 ${result.devices} 台设备`, 'success');
        startCooldown(30);
      } else if (result.reason === 'partner_has_no_subscription') {
        showToast('对方还没开启通知，先让 TA 在「想你了」里打开', 'error');
      } else {
        showToast('没能送达，稍后再试', 'error');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '发送失败';
      // 后端在冷却期回 429 并带 retryAfterSeconds，直接把倒计时接上。
      const retry = Number((error as { retryAfterSeconds?: number })?.retryAfterSeconds);
      if (Number.isFinite(retry) && retry > 0) {
        startCooldown(retry);
        showToast(message, 'error');
      } else {
        showToast(message, 'error');
      }
    } finally {
      setNudging(false);
    }
  };

  if (!isOpen) return null;

  const configured = status?.configured ?? false;
  const canNudge = Boolean(partner?.id) && configured && cooldown === 0 && !nudging;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-[var(--eye-bg-primary)] rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl animate-slide-up"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Heart className="w-5 h-5 text-pink-500" />
            <h3 className="text-lg font-bold text-[var(--eye-text-primary)]">想你了</h3>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[var(--eye-text-secondary)]"
            aria-label="关闭"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-[var(--eye-text-secondary)] leading-relaxed mb-6">
          我在这台设备上戳一下，对方的手机就会弹出一条通知——不用打开应用也能收到。
        </p>

        <div className="flex flex-col items-center mb-6">
          <button
            onClick={() => void handleNudge()}
            disabled={!canNudge}
            className="flex items-center justify-center w-28 h-28 rounded-full bg-gradient-to-br from-pink-500 to-rose-500 text-white shadow-lg active:scale-95 transition-all disabled:opacity-40 disabled:active:scale-100"
            aria-label="戳一下对方"
          >
            {nudging ? <Loader2 className="w-9 h-9 animate-spin" /> : <Heart className="w-12 h-12" />}
          </button>
          <p className="mt-3 text-xs text-[var(--eye-text-secondary)] min-h-[18px]">
            {!partner?.id
              ? '先绑定伴侣才能戳 TA'
              : !configured
                ? '服务端还没配置通知密钥（VAPID），暂时发不出去'
                : cooldown > 0
                  ? `刚戳过啦，${cooldown} 秒后可再戳`
                  : '按一下，让 TA 知道你在这'}
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--eye-border)] p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {status?.subscribed ? (
                <Bell className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <BellOff className="w-4 h-4 text-[var(--eye-text-secondary)] shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--eye-text-primary)] leading-tight">
                  在这台设备接收通知
                </p>
                <p className="text-[11px] text-[var(--eye-text-secondary)] leading-tight mt-0.5">
                  {loading
                    ? '检查中…'
                    : !supported
                      ? '当前浏览器不支持系统通知（iOS 需先「添加到主屏幕」）'
                      : status?.subscribed
                        ? `已开启 · 本账号共 ${status.deviceCount} 台设备`
                        : '未开启，对方戳你时收不到提醒'}
                </p>
              </div>
            </div>
            <button
              onClick={() => void handleToggleNotifications()}
              disabled={!supported || !configured || loading || toggling}
              role="switch"
              aria-checked={Boolean(status?.subscribed)}
              aria-label="在这台设备接收通知"
              className={`relative w-12 h-7 rounded-full transition-colors shrink-0 disabled:opacity-40 ${
                status?.subscribed ? 'bg-emerald-500' : 'bg-[var(--eye-border)]'
              }`}
            >
              <span
                className={`absolute top-0.5 size-6 rounded-full bg-white shadow transition-all ${
                  status?.subscribed ? 'left-[1.375rem]' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          {permission === 'denied' && supported && (
            <p className="mt-3 text-[11px] text-rose-500 leading-relaxed">
              浏览器已拒绝本站通知。到地址栏左侧的站点设置里把「通知」改回允许，再回来打开。
            </p>
          )}
        </div>
      </div>
    </div>
  );
};