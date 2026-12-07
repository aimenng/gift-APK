import React, { useEffect, useState, useRef, useCallback } from 'react';
import { Heart, X, Loader2, Check, UserCheck } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { apiGet, apiPost } from '@/shared/utils/apiClient';
import { useToast } from '@/shared/ui/Toast';
import type { ThumbkissSession } from '@/shared/types';

interface ThumbkissModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/** UI phases. DB statuses are pending / connected / completed / expired. */
type Phase = 'idle' | 'waiting' | 'connecting' | 'completed' | 'expired';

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
      : phase === 'waiting'
      ? '正在等待对方进入...'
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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-md animate-fade-in"
      onClick={phase === 'completed' || phase === 'expired' ? onClose : undefined}
    >
      <div
        className="relative flex flex-col items-center justify-center w-full max-w-sm mx-auto px-6 py-10"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute top-0 right-0 p-2 rounded-full hover:bg-white/10 text-white/60"
          aria-label="关闭"
        >
          <X className="w-5 h-5" />
        </button>

        <h2 className="text-xl font-bold text-white mb-2">拇指之吻</h2>
        <p className="text-sm text-white/60 mb-10 text-center min-h-[20px]">{hint}</p>

        <div className="relative flex items-center justify-center mb-10" style={{ minHeight: 176 }}>
          {/* Ping halo while connected */}
          {phase === 'connecting' && (
            <>
              <span className="absolute w-40 h-40 rounded-full bg-primary/20 animate-ping" />
              <span className="absolute w-32 h-32 rounded-full bg-primary/10" />
            </>
          )}

          {phase === 'idle' && (
            <button
              onClick={handleInitiate}
              disabled={busy || !partner?.id}
              className="flex items-center justify-center w-28 h-28 rounded-full bg-primary/20 border-2 border-primary/40 active:scale-95 transition-all disabled:opacity-40"
            >
              {busy ? (
                <Loader2 className="w-10 h-10 text-primary animate-spin" />
              ) : (
                <Heart className="w-14 h-14 text-primary" />
              )}
            </button>
          )}

          {phase === 'waiting' && (
            <div className="flex items-center justify-center w-28 h-28 rounded-full bg-white/10 border-2 border-white/20">
              <Loader2 className="w-10 h-10 text-white/70 animate-spin" />
            </div>
          )}

          {phase === 'connecting' && (
            <button
              onClick={handlePress}
              disabled={!canInteract}
              className={`relative flex items-center justify-center w-32 h-32 rounded-full transition-all duration-300 ${
                myPressed
                  ? 'bg-primary scale-110 shadow-[0_0_40px_rgba(255,105,140,0.6)]'
                  : partnerPressed
                  ? 'bg-primary/40 border-2 border-primary animate-pulse'
                  : 'bg-primary/20 border-2 border-primary/50'
              }`}
            >
              <Heart
                className={`w-16 h-16 transition-all ${myPressed ? 'text-white' : 'text-primary'}`}
                fill={myPressed ? 'currentColor' : 'none'}
              />
            </button>
          )}

          {phase === 'completed' && (
            <div className="flex items-center justify-center w-32 h-32 rounded-full bg-gradient-to-br from-primary to-pink-400 animate-bounce shadow-[0_0_60px_rgba(255,105,140,0.7)]">
              <Heart className="w-16 h-16 text-white" fill="currentColor" />
            </div>
          )}

          {phase === 'expired' && (
            <div className="flex items-center justify-center w-28 h-28 rounded-full bg-white/10 border-2 border-white/20">
              <Heart className="w-14 h-14 text-white/30" />
            </div>
          )}
        </div>

        {/* Status chips */}
        {phase === 'connecting' && (
          <div className="flex items-center gap-3 mb-6">
            <span
              className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium ${
                myPressed ? 'bg-primary text-white' : 'bg-white/10 text-white/50'
              }`}
            >
              {myPressed ? <Check className="w-3 h-3" /> : null}
              我
            </span>
            <span
              className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium ${
                partnerPressed ? 'bg-primary text-white' : 'bg-white/10 text-white/50'
              }`}
            >
              {partnerPressed ? <UserCheck className="w-3 h-3" /> : null}
              {partner?.name || '对方'}
            </span>
          </div>
        )}

        {phase === 'idle' && !partner?.id && (
          <p className="text-sm text-white/40 text-center">需要先绑定伴侣才能使用</p>
        )}

        {(phase === 'completed' || phase === 'expired') && (
          <div className="flex items-center gap-3">
            <button
              onClick={reset}
              className="px-6 py-2.5 rounded-full bg-white/10 text-white font-medium text-sm active:scale-95 transition-all"
            >
              {phase === 'completed' ? '再来一次' : '重试'}
            </button>
          </div>
        )}

        {phase === 'waiting' && (
          <button
            onClick={reset}
            className="px-5 py-2 rounded-full bg-white/10 text-white/70 text-xs font-medium active:scale-95 transition-all"
          >
            取消
          </button>
        )}
      </div>
    </div>
  );
};
