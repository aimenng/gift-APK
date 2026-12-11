import React, { useEffect, useState, useRef, useCallback } from 'react';
import { Heart, X, Loader2, Check, UserCheck, HandHeart } from 'lucide-react';
import { motion } from 'framer-motion';
import { breathe, DURATION, SPRING } from '@/design/motion';
import { useAuth } from '@/features/auth/AuthContext';
import { apiGet, apiPost } from '@/shared/utils/apiClient';
import { useToast } from '@/shared/ui/Toast';
import type { ThumbkissSession } from '@/shared/types';

interface ThumbkissModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * UI phases. DB statuses are pending / connected / completed / expired.
 * 没有 'waiting'：服务端在 initiate 的响应里就直接返回 session，applySession 把
 * pending 映射成 'connecting'，所以「正在等待对方进入…」那一档从来进不去。
 * 留着它等于三段永不渲染的 JSX + 一个只在类型里存在的成员，一并删掉。
 */
type Phase = 'idle' | 'connecting' | 'completed' | 'expired';

const vibrateSuccess = () => {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([80, 60, 80, 60, 220]);
    }
  } catch {
    // Vibration is best-effort; desktop/browser may not support it.
  }
};

export const ThumbkissModal: React.FC<ThumbkissModalProps> = ({ isOpen, onClose }) => {
  const { currentUser, partner } = useAuth();
  const { showToast } = useToast();
  const [phase, setPhase] = useState<Phase>('idle');
  const [session, setSession] = useState<ThumbkissSession | null>(null);
  const [myPressed, setMyPressed] = useState(false);
  const [partnerPressed, setPartnerPressed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState(30);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTimers = useCallback(() => {
    if (tickRef.current) {
      clearInterval(tickRef.current);
      tickRef.current = null;
    }
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    clearTimers();
    setSession(null);
    setMyPressed(false);
    setPartnerPressed(false);
    setRemaining(30);
    setPhase('idle');
  }, [clearTimers]);

  // Reset everything when the sheet closes.
  useEffect(() => {
    if (!isOpen) reset();
  }, [isOpen, reset]);

  const applySession = useCallback(
    (next: ThumbkissSession) => {
      setSession(next);
      const iAmInitiator = next.initiatorId === currentUser?.id;
      const mine = iAmInitiator ? next.initiatorPressedAt : next.receiverPressedAt;
      const theirs = iAmInitiator ? next.receiverPressedAt : next.initiatorPressedAt;
      setMyPressed(Boolean(mine));
      setPartnerPressed(Boolean(theirs));

      if (next.status === 'completed') {
        clearTimers();
        setPhase('completed');
        vibrateSuccess();
      } else if (next.status === 'expired') {
        clearTimers();
        setPhase('expired');
      } else {
        setPhase('connecting');
      }
    },
    [currentUser?.id, clearTimers]
  );

  // Idle: poll for an invitation addressed to me.
  useEffect(() => {
    if (!isOpen || phase !== 'idle' || !currentUser?.id) return;
    let cancelled = false;

    const checkIncoming = async () => {
      try {
        const result = await apiGet<{ session: ThumbkissSession | null }>('/thumbkiss/pending');
        if (cancelled) return;
        if (result.session) {
          applySession(result.session);
        }
      } catch {
        // Poll failures are non-fatal; keep the idle screen usable.
      }
    };

    checkIncoming();
    pollRef.current = setInterval(checkIncoming, 2000);
    return () => {
      cancelled = true;
      clearTimers();
    };
  }, [isOpen, phase, currentUser?.id, applySession, clearTimers]);

  // Active session: status polling + countdown.
  useEffect(() => {
    if (!isOpen || !session || phase !== 'connecting') return;
    let cancelled = false;

    const poll = async () => {
      try {
        const result = await apiGet<{ session: ThumbkissSession }>(`/thumbkiss/${session.id}`);
        if (!cancelled) applySession(result.session);
      } catch {
        // Keep the current frame; the next tick retries.
      }
    };

    pollRef.current = setInterval(poll, 800);
    tickRef.current = setInterval(() => {
      setRemaining((prev) => {
        if (prev <= 1) {
          clearTimers();
          setPhase('expired');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      cancelled = true;
      clearTimers();
    };
  }, [isOpen, session?.id, phase, applySession, clearTimers]);

  const handleInitiate = async () => {
    if (!currentUser?.id) {
      showToast('请先登录', 'error');
      return;
    }
    if (!partner?.id) {
      showToast('需要先绑定伴侣', 'error');
      return;
    }
    setBusy(true);
    try {
      const result = await apiPost<{ session: ThumbkissSession }>('/thumbkiss/initiate', {});
      applySession(result.session);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '发起失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePress = async () => {
    if (!session || myPressed || busy) return;
    setBusy(true);
    setMyPressed(true);
    try {
      const result = await apiPost<{ session: ThumbkissSession }>(`/thumbkiss/${session.id}/press`, {});
      applySession(result.session);
    } catch (err) {
      setMyPressed(false);
      showToast(err instanceof Error ? err.message : '操作失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!isOpen) return null;

  const canInteract = phase === 'connecting' && !myPressed;

  const hint =
    phase === 'idle'
      ? '同时按下拇指，感受彼此的心跳'
      : phase === 'connecting'
      ? partnerPressed && !myPressed
        ? '对方已按下，快！'
        : myPressed
        ? '已按下，等待对方...'
        : `按下你的拇指！${remaining}s`
      : phase === 'completed'
      ? '💕 心意相通'
      : '超时了，再来一次';

  return (
    <div
      className="v2-modal-backdrop"
      onClick={phase === 'completed' || phase === 'expired' ? onClose : undefined}
    >
      <div
        className="v2-modal v2-page"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="拇指之吻"
      >
        <div className="v2-modal-handle" aria-hidden />

        <header className="v2-modal-header">
          <div className="flex min-w-0 items-center gap-2">
            <HandHeart className="size-5 shrink-0 text-[var(--rose)]" strokeWidth={1.75} aria-hidden />
            <h2 className="v2-title truncate">拇指之吻</h2>
          </div>
          <button type="button" onClick={onClose} className="v2-icon-btn" aria-label="关闭">
            <X className="size-5" />
          </button>
        </header>

        <div className="v2-modal-body flex flex-col items-center">
          <p className="v2-caption mb-8 min-h-[20px] text-center">{hint}</p>

          <div className="relative mb-8 flex items-center justify-center" style={{ minHeight: 176 }}>
            {/* Halo while connected */}
            {phase === 'connecting' && (
              <motion.span
                aria-hidden
                className="absolute size-40 rounded-full"
                style={{ background: 'var(--rose-soft)' }}
                {...breathe}
              />
            )}

            {phase === 'idle' && (
              <button
                type="button"
                onClick={handleInitiate}
                disabled={busy || !partner?.id}
                className="flex size-28 items-center justify-center rounded-full bg-[var(--rose-soft)] text-[var(--rose)] transition-transform active:scale-95 disabled:opacity-40"
              >
                {busy ? (
                  <Loader2 className="size-10 animate-spin" />
                ) : (
                  <Heart className="size-14" />
                )}
              </button>
            )}

            {phase === 'connecting' && (
              <motion.button
                type="button"
                onClick={handlePress}
                disabled={!canInteract}
                animate={{ opacity: partnerPressed && !myPressed ? [0.55, 1, 0.55] : 1 }}
                transition={
                  partnerPressed && !myPressed ? breathe.transition : { duration: DURATION.exit }
                }
                className={`relative flex size-32 items-center justify-center rounded-full transition-transform duration-300 ${
                  myPressed
                    ? 'scale-110 bg-[var(--rose)] text-white'
                    : 'border-2 border-[var(--rose)] bg-[var(--rose-soft)] text-[var(--rose)]'
                }`}
                style={
                  myPressed
                    ? { boxShadow: '0 0 40px color-mix(in srgb, var(--rose) 55%, transparent)' }
                    : undefined
                }
              >
                <Heart className="size-16" fill={myPressed ? 'currentColor' : 'none'} />
              </motion.button>
            )}

            {phase === 'completed' && (
              <motion.div
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={SPRING.pop}
                className="flex size-32 items-center justify-center rounded-full bg-[var(--rose)] text-white shadow-[var(--shadow-float)]"
              >
                <Heart className="size-16" fill="currentColor" />
              </motion.div>
            )}

            {phase === 'expired' && (
              <div className="flex size-28 items-center justify-center rounded-full border-2 border-[var(--hairline)] bg-[var(--paper-3)]">
                <Heart className="size-14 text-[var(--ink-3)]" />
              </div>
            )}
          </div>

          {/* Status chips */}
          {phase === 'connecting' && (
            <div className="mb-6 flex items-center gap-3">
              <span
                className="v2-chip"
                style={
                  myPressed
                    ? { background: 'var(--rose)', borderColor: 'transparent', color: '#fff' }
                    : undefined
                }
              >
                {myPressed ? <Check className="size-3" aria-hidden /> : null}
                我
              </span>
              <span
                className="v2-chip"
                style={
                  partnerPressed
                    ? { background: 'var(--rose)', borderColor: 'transparent', color: '#fff' }
                    : undefined
                }
              >
                {partnerPressed ? <UserCheck className="size-3" aria-hidden /> : null}
                {partner?.name || '对方'}
              </span>
            </div>
          )}

          {phase === 'idle' && !partner?.id && (
            <p className="v2-caption text-center">需要先绑定伴侣才能使用</p>
          )}

          {(phase === 'completed' || phase === 'expired') && (
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={reset}
                className="v2-btn v2-btn-primary"
              >
                {phase === 'completed' ? '再来一次' : '重试'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
