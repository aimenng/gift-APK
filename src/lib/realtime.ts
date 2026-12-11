/**
 * Cursor change feed client — the client half of realtime.
 *
 * 1.0 polled the whole first page of memories every 45s. This polls a cursor
 * every 2.5s and receives only what changed, so a partner's new photo lands on
 * screen within seconds instead of up to three quarters of a minute, while
 * transferring a few hundred bytes instead of a page of images.
 *
 * Cadence (PLAN.md §3.3): 2.5s while visible, paused while hidden, immediate
 * after the local user writes, 5s after three empty rounds, exponential backoff
 * on failure up to 30s.
 */
import { useEffect, useRef } from 'react';
import { apiGet, ApiError } from '@/shared/utils/apiClient';
import { getAuthToken, onAuthTokenChange } from '@/shared/utils/authToken';

export type ChangeAction = 'insert' | 'update' | 'delete';

export interface ChangeEvent {
  seq: number;
  table: string;
  action: ChangeAction;
  recordId: string | null;
  payload: unknown;
  actorId: string;
  createdAt: string;
}

interface ChangesResponse {
  seq: number;
  events: ChangeEvent[];
  bootstrapped?: boolean;
}

const VISIBLE_INTERVAL_MS = 2_500;
const IDLE_INTERVAL_MS = 5_000;
const MAX_BACKOFF_MS = 30_000;
const IDLE_AFTER_EMPTY_ROUNDS = 3;

interface Options {
  /** Tables this screen cares about. Others are still counted as seen. */
  tables?: string[];
  enabled?: boolean;
  onEvents: (events: ChangeEvent[]) => void;
  onError?: (error: unknown) => void;
}

export const useChangeFeed = ({ tables, enabled = true, onEvents, onError }: Options) => {
  const onEventsRef = useRef(onEvents);
  const onErrorRef = useRef(onError);
  const tablesRef = useRef(tables);

  onEventsRef.current = onEvents;
  onErrorRef.current = onError;
  tablesRef.current = tables;

  const seqRef = useRef<number | null>(null);
  const emptyRoundsRef = useRef(0);
  const backoffRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const epochRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;

    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const schedule = (delayMs: number) => {
      clearTimer();
      if (cancelled) return;
      timerRef.current = window.setTimeout(() => void poll(), delayMs);
    };

    const poll = async () => {
      if (cancelled) return;
      if (inFlightRef.current) return;
      if (!getAuthToken()) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      inFlightRef.current = true;
      const epoch = epochRef.current;

      try {
        const path =
          seqRef.current === null ? '/changes' : `/changes?since=${seqRef.current}`;
        const response = await apiGet<ChangesResponse>(path);

        if (cancelled || epochRef.current !== epoch) return;

        seqRef.current = response.seq;
        backoffRef.current = 0;

        const wanted = tablesRef.current;
        const events = wanted
          ? response.events.filter((event) => wanted.includes(event.table))
          : response.events;

        if (events.length) {
          emptyRoundsRef.current = 0;
          onEventsRef.current(events);
        } else {
          emptyRoundsRef.current += 1;
        }

        schedule(
          emptyRoundsRef.current >= IDLE_AFTER_EMPTY_ROUNDS
            ? IDLE_INTERVAL_MS
            : VISIBLE_INTERVAL_MS
        );
      } catch (error) {
        if (cancelled || epochRef.current !== epoch) return;

        // 401 means the session is gone; the auth listener resets us. Anything
        // else is transient and worth retrying with a growing gap.
        if (error instanceof ApiError && error.status === 401) {
          seqRef.current = null;
          return;
        }

        backoffRef.current = backoffRef.current
          ? Math.min(MAX_BACKOFF_MS, backoffRef.current * 2)
          : VISIBLE_INTERVAL_MS;
        onErrorRef.current?.(error);
        schedule(backoffRef.current);
      } finally {
        inFlightRef.current = false;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void poll();
      } else {
        clearTimer();
      }
    };

    const reset = () => {
      epochRef.current += 1;
      seqRef.current = null;
      emptyRoundsRef.current = 0;
      backoffRef.current = 0;
      inFlightRef.current = false;
      clearTimer();
      void poll();
    };

    const unsubscribeAuth = onAuthTokenChange(reset);
    document.addEventListener('visibilitychange', handleVisibility);

    void poll();

    return () => {
      cancelled = true;
      clearTimer();
      unsubscribeAuth();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled]);
};

/**
 * Imperative handle for "I just wrote something, don't make me wait for the
 * next tick". Returns a nudge function bound to a feed instance.
 */
export const createChangeFeedController = () => {
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    nudge: () => {
      for (const listener of listeners) listener();
    },
  };
};
