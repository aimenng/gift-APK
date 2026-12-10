import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COLOR_THEMES } from '@/features/focus/constants';
import { FocusExperience } from '@/features/focus/FocusExperience';
import { useAuth } from '@/features/auth/AuthContext';
import { apiPatch } from '@/shared/utils/apiClient';
import { flushPendingFocusSessions, queueFocusSession } from '@/features/focus/focusPendingSessions';
import {
  type CloudFocusStats,
  fetchFocusStats,
  getCachedFocusStats,
  updateFocusStatsCache,
} from '@/features/focus/focusStatsCache';
import {
  type CloudFocusTimerState,
  fetchFocusTimerState,
  getCachedFocusTimerState,
  getDefaultFocusTimerState,
  persistFocusTimerState,
  updateFocusTimerStateCache,
} from '@/features/focus/focusTimerStateCache';
import {
  TIMER_MAX_CURRENT_SECONDS,
  TIMER_MAX_SECONDS,
  TIMER_MIN_SECONDS,
  normalizeFocusTimerState,
} from '@/features/focus/timerState';

type TimerMode = 'countdown' | 'countup';

interface TimerStats {
  todayFocusTime: number;
  todaySessions: number;
  streak: number;
  totalSessions: number;
}

interface CompleteFocusStatsResponse {
  ok: boolean;
  stats: {
    todayFocusTime: number;
    todaySessions: number;
    streak: number;
    totalSessions: number;
    lastFocusDate?: string | null;
  };
}

const CIRCLE_LENGTH = 283;
const EMPTY_STATS: TimerStats = {
  todayFocusTime: 0,
  todaySessions: 0,
  streak: 0,
  totalSessions: 0,
};

const normalizeStats = (stats?: Partial<CloudFocusStats> | null): TimerStats => {
  const toNum = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };

  return {
    todayFocusTime: toNum(stats?.todayFocusTime),
    todaySessions: toNum(stats?.todaySessions),
    streak: toNum(stats?.streak),
    totalSessions: toNum(stats?.totalSessions),
  };
};

const computeLiveCurrentSeconds = (state: CloudFocusTimerState, nowMs = Date.now()): number => {
  const base = Math.max(0, Math.min(TIMER_MAX_CURRENT_SECONDS, Math.round(Number(state.currentSeconds) || 0)));
  if (!state.isActive || !state.startedAt) {
    return state.mode === 'countdown' ? Math.min(base, state.initialSeconds) : base;
  }

  const startedAtMs = Date.parse(state.startedAt);
  if (!Number.isFinite(startedAtMs)) {
    return state.mode === 'countdown' ? Math.min(base, state.initialSeconds) : base;
  }

  const diffSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  if (state.mode === 'countdown') {
    return Math.max(0, Math.min(state.initialSeconds, base - diffSeconds));
  }

  return Math.min(TIMER_MAX_CURRENT_SECONDS, base + diffSeconds);
};

const mapFocusStatsErrorMessage = (error: any, fallback: string): string => {
  const message = String(error?.message || '').trim();
  if (!message) return fallback;
  if (message.includes('Route not found') && message.includes('/api/focus/stats')) {
    return '后端缺少专注统计接口，请重启并部署最新后端服务。';
  }
  return message;
};

const mapFocusTimerErrorMessage = (error: any, fallback: string): string => {
  const message = String(error?.message || '').trim();
  if (!message) return fallback;
  if (message.includes('Route not found') && message.includes('/api/focus/timer-state')) {
    return '后端缺少计时状态接口，请重启并部署最新后端服务。';
  }
  return message;
};

export const FocusPage: React.FC = () => {
  const { currentUser } = useAuth();

  const [timerState, setTimerState] = useState<CloudFocusTimerState>(() =>
    normalizeFocusTimerState(getDefaultFocusTimerState())
  );
  const [clockStyle, setClockStyle] = useState<'ring' | 'digital' | 'minimal'>('ring');
  const [colorTheme, setColorTheme] = useState(COLOR_THEMES[0]);
  const [showSettings, setShowSettings] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [timerStateLoading, setTimerStateLoading] = useState(false);
  const [timerStateError, setTimerStateError] = useState('');

  const [stats, setStats] = useState<TimerStats>(EMPTY_STATS);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState('');

  const [tickNow, setTickNow] = useState(Date.now());
  const [showCelebrate, setShowCelebrate] = useState(false);
  const [completedMinutes, setCompletedMinutes] = useState(0);

  const completionInFlightRef = useRef(false);
  const timerSyncVersionRef = useRef(0);
  const timerStateRef = useRef(timerState);
  const celebrateTimerRef = useRef<number | null>(null);

  timerStateRef.current = timerState;

  const isSciTheme = ['neon_cyan', 'electric', 'plasma', 'matrix', 'aurora', 'fire', 'galaxy'].includes(
    colorTheme.id
  );
  // Soft themes derive their canvas from the app's live theme variables. Reading
  // document.classList once here would leave the old inline background in place
  // when ThemeToggle flips .dark without a React render.
  const currentBg = isSciTheme
    ? colorTheme.pageBg
    : `color-mix(in srgb, ${colorTheme.primary} 5%, var(--eye-bg-primary))`;
  // Use explicit light-theme colors to avoid blank/low-contrast rendering on some webviews.
  const textColor = isSciTheme ? '#ffffff' : 'var(--eye-text-primary)';
  const textSecondary = isSciTheme ? 'rgba(255,255,255,0.72)' : 'var(--eye-text-secondary)';
  const cardBg = isSciTheme
    ? 'rgba(255,255,255,0.1)'
    : 'color-mix(in srgb, var(--eye-bg-primary) 76%, transparent)';
  const borderColor = isSciTheme ? 'rgba(255,255,255,0.22)' : 'var(--eye-border)';

  const liveCurrentSeconds = useMemo(
    () => computeLiveCurrentSeconds(timerState, tickNow),
    [timerState, tickNow]
  );

  const minutes = Math.floor(liveCurrentSeconds / 60);
  const seconds = liveCurrentSeconds % 60;
  const formattedTime = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;

  const progress =
    timerState.mode === 'countup'
      ? Math.min((liveCurrentSeconds / (timerState.initialSeconds || 1)) * CIRCLE_LENGTH, CIRCLE_LENGTH)
      : timerState.initialSeconds > 0
        ? ((timerState.initialSeconds - liveCurrentSeconds) / timerState.initialSeconds) * CIRCLE_LENGTH
        : 0;

  const persistTimerState = useCallback(
    async (next: CloudFocusTimerState, options: { silent?: boolean } = {}) => {
      const normalized = normalizeFocusTimerState(next);
      setTimerState(normalized);

      if (!currentUser?.id) {
        if (!options.silent) {
          setTimerStateError('请先登录后使用云端计时同步');
        }
        return normalized;
      }

      updateFocusTimerStateCache(currentUser.id, normalized);
      const currentVersion = ++timerSyncVersionRef.current;

      try {
        const saved = await persistFocusTimerState(currentUser.id, normalized);
        if (currentVersion !== timerSyncVersionRef.current) {
          return saved;
        }
        setTimerState(saved);
        updateFocusTimerStateCache(currentUser.id, saved);
        setTimerStateError('');
        return saved;
      } catch (error: any) {
        if (currentVersion !== timerSyncVersionRef.current) {
          return normalized;
        }
        console.error('Failed to sync focus timer state:', error);
        if (!options.silent) {
          setTimerStateError(mapFocusTimerErrorMessage(error, '同步计时状态失败'));
        }
        return normalized;
      }
    },
    [currentUser?.id]
  );

  useEffect(() => {
    let cancelled = false;

    const loadCloudStats = async () => {
      if (!currentUser?.id) {
        setStats(EMPTY_STATS);
        setStatsError('请先登录后使用云端专注统计');
        return;
      }

      const userId = currentUser.id;
      const cached = getCachedFocusStats(userId);
      if (cached) {
        setStats(normalizeStats(cached));
      }

      setStatsLoading(!cached);
      setStatsError('');
      try {
        const latest = await fetchFocusStats({ userId, force: Boolean(cached) });
        if (cancelled) return;
        setStats(normalizeStats(latest));

        // The API is reachable, so retry any session whose upload failed earlier.
        // Only this account's entries are touched; the queue is shared per device.
        const flushed = await flushPendingFocusSessions(userId, async (focusMinutes) => {
          const result = await apiPatch<CompleteFocusStatsResponse>('/focus/stats/complete-session', {
            focusMinutes,
          });
          if (cancelled) return;
          setStats(normalizeStats(result.stats));
          updateFocusStatsCache(userId, result.stats);
        });
        if (flushed > 0 && !cancelled) {
          setStatsError('');
        }
      } catch (error: any) {
        if (cancelled) return;
        console.error('Failed to load focus stats:', error);
        if (!cached) {
          setStatsError(mapFocusStatsErrorMessage(error, '加载专注统计失败'));
          setStats(EMPTY_STATS);
        }
      } finally {
        if (!cancelled) {
          setStatsLoading(false);
        }
      }
    };

    void loadCloudStats();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  useEffect(() => {
    let cancelled = false;

    const loadCloudTimerState = async () => {
      if (!currentUser?.id) {
        setTimerState(normalizeFocusTimerState(getDefaultFocusTimerState()));
        setTimerStateError('请先登录后使用云端计时同步');
        return;
      }

      const userId = currentUser.id;
      const cached = getCachedFocusTimerState(userId);
      if (cached) {
        setTimerState(normalizeFocusTimerState(cached));
      }

      setTimerStateLoading(!cached);
      setTimerStateError('');
      try {
        const latest = await fetchFocusTimerState({ userId, force: Boolean(cached) });
        if (cancelled) return;
        setTimerState(normalizeFocusTimerState(latest));
      } catch (error: any) {
        if (cancelled) return;
        console.error('Failed to load focus timer state:', error);
        if (!cached) {
          setTimerStateError(mapFocusTimerErrorMessage(error, '加载计时状态失败'));
          setTimerState(normalizeFocusTimerState(getDefaultFocusTimerState()));
        }
      } finally {
        if (!cancelled) {
          setTimerStateLoading(false);
        }
      }
    };

    void loadCloudTimerState();
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  useEffect(() => {
    setTickNow(Date.now());
    if (!timerState.isActive) {
      return;
    }
    const interval = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [timerState.isActive, timerState.mode, timerState.startedAt]);

  useEffect(() => {
    if (!currentUser?.id) return;
    if (timerState.mode !== 'countdown') return;
    if (!timerState.isActive) return;
    if (liveCurrentSeconds > 0) return;
    if (completionInFlightRef.current) return;

    completionInFlightRef.current = true;

    const finalizeSession = async () => {
      const snapshot = timerStateRef.current;
      const sessionMinutes = Math.max(1, Math.round(snapshot.initialSeconds / 60));

      await persistTimerState(
        {
          ...snapshot,
          currentSeconds: 0,
          isActive: false,
          startedAt: null,
        },
        { silent: true }
      );

      try {
        const result = await apiPatch<CompleteFocusStatsResponse>('/focus/stats/complete-session', {
          focusMinutes: sessionMinutes,
        });
        setStats(normalizeStats(result.stats));
        updateFocusStatsCache(currentUser.id, result.stats);
        setStatsError('');
      } catch (error: any) {
        console.error('Failed to sync focus stats:', error);
        // The timer state has already been cleared locally, so without a retry queue these
        // minutes would simply vanish. Only queue when the server may never have seen the
        // request — a 4xx means it definitively rejected it and retrying cannot help.
        const status = Number(error?.status);
        const mayNotHaveLanded =
          !Number.isFinite(status) || status === 0 || status === 408 || status >= 500;
        if (mayNotHaveLanded) {
          queueFocusSession(currentUser.id, sessionMinutes);
          setStatsError('本次专注已保存，将在网络恢复后自动补报');
        } else {
          setStatsError(mapFocusStatsErrorMessage(error, '同步专注统计失败'));
        }
      }

      if ('vibrate' in navigator) {
        navigator.vibrate([120, 80, 160, 80, 220]);
      }

      setCompletedMinutes(sessionMinutes);
      setShowCelebrate(true);
      if (celebrateTimerRef.current != null) {
        window.clearTimeout(celebrateTimerRef.current);
      }
      celebrateTimerRef.current = window.setTimeout(() => {
        setShowCelebrate(false);
      }, 2600);

      completionInFlightRef.current = false;
    };

    void finalizeSession();
  }, [currentUser?.id, liveCurrentSeconds, persistTimerState, timerState.isActive, timerState.mode]);

  useEffect(() => {
    return () => {
      if (celebrateTimerRef.current != null) {
        window.clearTimeout(celebrateTimerRef.current);
      }
    };
  }, []);

  const toggleTimer = async () => {
    const snapshot = timerStateRef.current;

    if (snapshot.isActive) {
      const pausedCurrent = computeLiveCurrentSeconds(snapshot, Date.now());
      await persistTimerState({
        ...snapshot,
        currentSeconds: pausedCurrent,
        isActive: false,
        startedAt: null,
      });
      return;
    }

    let nextCurrent = snapshot.currentSeconds;
    if (snapshot.mode === 'countdown') {
      if (nextCurrent <= 0) {
        nextCurrent = snapshot.initialSeconds;
      }
      nextCurrent = Math.min(nextCurrent, snapshot.initialSeconds);
    }

    await persistTimerState({
      ...snapshot,
      currentSeconds: Math.max(0, nextCurrent),
      isActive: true,
      startedAt: new Date().toISOString(),
    });
  };

  const switchMode = async (nextMode: TimerMode) => {
    const snapshot = timerStateRef.current;
    const initialSeconds = Math.max(TIMER_MIN_SECONDS, Math.min(TIMER_MAX_SECONDS, snapshot.initialSeconds));

    await persistTimerState({
      mode: nextMode,
      initialSeconds,
      currentSeconds: nextMode === 'countdown' ? initialSeconds : 0,
      isActive: false,
      startedAt: null,
      updatedAt: snapshot.updatedAt || null,
    });
  };

  const handleTimeChange = async (mins: number) => {
    const snapshot = timerStateRef.current;
    if (snapshot.isActive) return;

    const secondsValue = Math.max(TIMER_MIN_SECONDS, Math.min(TIMER_MAX_SECONDS, Math.round(mins * 60)));
    const nextCurrent = snapshot.mode === 'countdown' ? secondsValue : Math.min(snapshot.currentSeconds, secondsValue);

    await persistTimerState({
      ...snapshot,
      initialSeconds: secondsValue,
      currentSeconds: nextCurrent,
      isActive: false,
      startedAt: null,
    });
  };

  const resetTimer = async () => {
    const snapshot = timerStateRef.current;
    await persistTimerState({
      ...snapshot,
      currentSeconds: snapshot.mode === 'countdown' ? snapshot.initialSeconds : 0,
      isActive: false,
      startedAt: null,
    });
  };

  const adjustTime = async (delta: number) => {
    const currentMinutes = Math.round(timerStateRef.current.initialSeconds / 60);
    const nextMinutes = Math.max(1, Math.min(120, currentMinutes + delta));
    await handleTimeChange(nextMinutes);
  };

  return (
    <FocusExperience
      currentBg={currentBg}
      textColor={textColor}
      textSecondary={textSecondary}
      cardBg={cardBg}
      borderColor={borderColor}
      isSciTheme={isSciTheme}
      colorTheme={colorTheme}
      timerState={timerState}
      formattedTime={formattedTime}
      progress={progress}
      clockStyle={clockStyle}
      stats={stats}
      statsLoading={statsLoading}
      statsError={statsError}
      timerStateError={timerStateError}
      timerStateLoading={timerStateLoading}
      showSettings={showSettings}
      showTimePicker={showTimePicker}
      showCelebrate={showCelebrate}
      completedMinutes={completedMinutes}
      onSwitchMode={switchMode}
      onToggleTimer={toggleTimer}
      onResetTimer={resetTimer}
      onTimeChange={handleTimeChange}
      onAdjustTime={adjustTime}
      onClockStyleChange={setClockStyle}
      onColorThemeChange={setColorTheme}
      onShowSettingsChange={setShowSettings}
      onShowTimePickerChange={setShowTimePicker}
    />
  );
};
