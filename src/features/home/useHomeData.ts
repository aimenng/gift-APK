/**
 * Home screen data.
 *
 * The big three (memories / events / settings) already live in AppContext and
 * are reused as-is. Wishes, moods, the pending thumbkiss and the capsule
 * summary are small enough to fetch here, and all four are refreshed by the
 * change feed rather than by a timer — see src/lib/realtime.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet } from '@/shared/utils/apiClient';
import { useChangeFeed, type ChangeEvent } from '@/lib/realtime';
import { useApp } from '@/app/AppDataContext';
import type { DailyMood, ThumbkissSession, TimeCapsule, Wish } from '@/shared/types';
import { getNow } from '@/shared/utils/timeService';

const HOME_TABLES = [
  'memories',
  'events',
  'wishes',
  'daily_mood_entries',
  'thumbkiss_sessions',
  'time_capsules',
];

export const useHomeData = () => {
  const app = useApp();
  const [wishes, setWishes] = useState<Wish[]>([]);
  const [moods, setMoods] = useState<DailyMood[]>([]);
  const [pendingKiss, setPendingKiss] = useState<ThumbkissSession | null>(null);
  const [capsules, setCapsules] = useState<TimeCapsule[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const [wishResult, moodResult, kissResult, capsuleResult] = await Promise.all([
        apiGet<{ wishes: Wish[] }>('/wishes').catch(() => ({ wishes: [] as Wish[] })),
        apiGet<{ entries: DailyMood[] }>('/mood').catch(() => ({ entries: [] as DailyMood[] })),
        apiGet<{ session: ThumbkissSession | null }>('/thumbkiss/pending').catch(() => ({
          session: null,
        })),
        apiGet<{ today: string; capsules: TimeCapsule[] }>('/capsules').catch(() => ({
          today: '',
          capsules: [] as TimeCapsule[],
        })),
      ]);

      if (!mountedRef.current) return;
      setWishes(wishResult.wishes ?? []);
      setMoods(moodResult.entries ?? []);
      setPendingKiss(kissResult.session ?? null);
      setCapsules(capsuleResult.capsules ?? []);
      setError(null);
    } catch (loadError) {
      if (!mountedRef.current) return;
      setError(loadError instanceof Error ? loadError.message : '加载失败');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleEvents = useCallback(
    (events: ChangeEvent[]) => {
      // The feed only says "something in these tables changed"; refetching the
      // three small collections is cheaper than modelling per-table patches and
      // keeps the server's fuzzy-mood redaction as the single source of truth.
      if (events.some((event) => HOME_TABLES.includes(event.table))) {
        void load();
      }
    },
    [load]
  );

  useChangeFeed({ tables: HOME_TABLES, onEvents: handleEvents });

  const today = getNow().format('YYYY-MM-DD');

  const todayMoods = useMemo(
    () => moods.filter((entry) => entry.date === today),
    [moods, today]
  );

  const wishProgress = useMemo(() => {
    const total = wishes.length;
    const done = wishes.filter((wish) => wish.completed).length;
    return { total, done, ratio: total ? done / total : 0 };
  }, [wishes]);

  const nextEvent = useMemo(() => {
    const upcoming = app.events
      .map((event) => ({ event, days: daysUntil(event.date) }))
      .filter((entry) => entry.days >= 0)
      .sort((a, b) => a.days - b.days);
    return upcoming[0] ?? null;
  }, [app.events]);

  const latestMemory = app.memories[0] ?? null;

  const capsuleSummary = useMemo(() => {
    const locked = capsules.filter((capsule) => !capsule.unlocked);
    const ready = capsules.length - locked.length;
    // The server already computes daysRemaining against Shanghai time; the
    // client must not recompute it against the phone's zone.
    const nearestDays = locked.length
      ? Math.min(...locked.map((capsule) => capsule.daysRemaining))
      : null;
    return { total: capsules.length, locked: locked.length, ready, nearestDays };
  }, [capsules]);

  return {
    loading,
    error,
    reload: load,
    togetherDate: app.togetherDate,
    memories: app.memories,
    events: app.events,
    latestMemory,
    nextEvent,
    todayMoods,
    wishProgress,
    pendingKiss,
    capsuleSummary,
    isConnected: app.isConnected,
  };
};

/** Days from today until the next occurrence of an annual date. */
const daysUntil = (date: string): number => {
  const today = getNow().startOf('day');
  const target = getNow().startOf('day');
  const parsed = date.split('-').map(Number);
  if (parsed.length !== 3 || parsed.some(Number.isNaN)) return -1;
  target.year(parsed[0]).month(parsed[1] - 1).date(parsed[2]);
  if (target.isBefore(today)) target.year(today.year() + 1);
  return target.diff(today, 'day');
};
