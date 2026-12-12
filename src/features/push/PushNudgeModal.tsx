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
      // 两条分支的提示完全一样，区别只有 startCooldown —— 写成三元，别留一对
      // 长得像有差别的 if/else 让人去读第二遍。
      const retry = Number((error as { retryAfterSeconds?: number })?.retryAfterSeconds);
      if (Number.isFinite(retry) && retry > 0) startCooldown(retry);
      showToast(message, 'error');
    } finally {
      setNudging(false);
    }
  };

  if (!isOpen) return null;

  const configured = status?.configured ?? false;
  const canNudge = Boolean(partner?.id) && configured && cooldown === 0 && !nudging;

  return (
    <div className="v2-modal-backdrop" onClick={onClose}>
      <div
        className="v2-modal v2-page"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="想你了"
      >
        <div className="v2-modal-handle" aria-hidden />

        <header className="v2-modal-header">
          <div className="flex min-w-0 items-center gap-2">
            <Heart className="size-5 shrink-0 text-[var(--rose)]" strokeWidth={1.75} aria-hidden />
            <h2 className="v2-title truncate">想你了</h2>
          </div>
          <button type="button" onClick={onClose} className="v2-icon-btn" aria-label="关闭">
            <X className="size-5" />
          </button>
        </header>

        <div className="v2-modal-body space-y-6">
          <p className="v2-caption">
            我在这台设备上戳一下，对方的手机就会弹出一条通知——不用打开应用也能收到。
          </p>

          <div className="flex flex-col items-center">
            <button
              type="button"
              onClick={() => void handleNudge()}
              disabled={!canNudge}
              className="flex size-28 items-center justify-center rounded-full bg-[var(--rose)] text-white shadow-[var(--shadow-float)] transition-transform active:scale-95 disabled:opacity-40 disabled:active:scale-100"
              aria-label="戳一下对方"
            >
              {nudging ? <Loader2 className="size-9 animate-spin" /> : <Heart className="size-12" />}
            </button>
            <p className="v2-caption mt-3 min-h-[18px]">
              {!partner?.id
                ? '先绑定伴侣才能戳 TA'
                : !configured
                  ? '服务端还没配置通知密钥（VAPID），暂时发不出去'
                  : cooldown > 0
                    ? `刚戳过啦，${cooldown} 秒后可再戳`
                    : '按一下，让 TA 知道你在这'}
            </p>
          </div>

          <div className="v2-list">
            <div className="v2-row">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {status?.subscribed ? (
                  <Bell className="size-4 shrink-0 text-[var(--sage-500)]" aria-hidden />
                ) : (
                  <BellOff className="size-4 shrink-0 text-[var(--ink-3)]" aria-hidden />
                )}
                <div className="min-w-0">
                  <p className="v2-subtitle">
                    在这台设备接收通知
                  </p>
                  <p className="v2-micro mt-0.5">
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
                type="button"
                onClick={() => void handleToggleNotifications()}
                disabled={!supported || !configured || loading || toggling}
                role="switch"
                aria-checked={Boolean(status?.subscribed)}
                aria-label="在这台设备接收通知"
                className={`v2-toggle ${status?.subscribed ? 'is-on' : ''} disabled:opacity-40`}
              />
            </div>

            {permission === 'denied' && supported && (
              <div className="v2-row">
                <p className="v2-micro !leading-relaxed" style={{ color: 'var(--danger)' }}>
                  浏览器已拒绝本站通知。到地址栏左侧的站点设置里把「通知」改回允许，再回来打开。
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
