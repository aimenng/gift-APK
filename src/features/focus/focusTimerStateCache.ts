import { apiGet, apiPatch } from '@/shared/utils/apiClient';
import {
  type CloudFocusTimerState,
  type FocusTimerMode,
  DEFAULT_FOCUS_TIMER_STATE,
  normalizeFocusTimerState,
} from '@/features/focus/timerState';

export type { CloudFocusTimerState, FocusTimerMode };

interface FocusTimerStateResponse {
  timerState?: CloudFocusTimerState;
}

interface FetchOptions {
  userId: string | null | undefined;
  force?: boolean;
}

let cacheRevision = 0;

const CACHE_TTL_MS = 20 * 1000;

let cacheUserId = '';
let cachedState: CloudFocusTimerState | null = null;
let cachedAt = 0;
let inFlightUserId = '';
let inFlightPromise: Promise<CloudFocusTimerState> | null = null;

const hasFreshCache = (userId: string) =>
  cacheUserId === userId && cachedState !== null && Date.now() - cachedAt < CACHE_TTL_MS;

export const getCachedFocusTimerState = (
  userId: string | null | undefined
): CloudFocusTimerState | null => {
  if (!userId || cacheUserId !== userId || cachedState === null) return null;
  return cachedState;
};

export const fetchFocusTimerState = async ({
  userId,
  force = false,
}: FetchOptions): Promise<CloudFocusTimerState> => {
  if (!userId) return DEFAULT_FOCUS_TIMER_STATE;
  if (!force && hasFreshCache(userId)) {
    return cachedState as CloudFocusTimerState;
  }
  if (inFlightPromise && inFlightUserId === userId) {
    return inFlightPromise;
  }

  if (cacheUserId !== userId) {
    cacheUserId = userId;
    cachedState = null;
    cachedAt = 0;
  }
  inFlightUserId = userId;

  const revision = ++cacheRevision;
  const request = apiGet<FocusTimerStateResponse>('/focus/timer-state')
    .then((result) => {
      if (revision !== cacheRevision) throw new DOMException('缓存已失效', 'AbortError');
      const next = normalizeFocusTimerState(result.timerState || DEFAULT_FOCUS_TIMER_STATE);
      cachedState = next;
      cachedAt = Date.now();
      return next;
    })
    .catch((error) => {
      // A superseded read (the user started or changed the timer while this
      // request was pending) must not surface its AbortError as a load failure:
      // Focus.tsx would reset the just-updated timer to its default when it
      // captured no initial cache. Serve this user's current cached state
      // instead; aborts from logout or an account switch still rethrow.
      if (cacheUserId === userId && cachedState) {
        return cachedState;
      }
      throw error;
    })
    .finally(() => {
      if (inFlightPromise === request) {
        inFlightPromise = null;
        inFlightUserId = '';
      }
    });

  inFlightPromise = request;
  return request;
};

export const persistFocusTimerState = async (
  userId: string | null | undefined,
  nextState: CloudFocusTimerState
): Promise<CloudFocusTimerState> => {
  if (!userId) return DEFAULT_FOCUS_TIMER_STATE;
  const revision = ++cacheRevision;
  const payload = normalizeFocusTimerState(nextState);
  const result = await apiPatch<FocusTimerStateResponse>('/focus/timer-state', payload);
  if (revision !== cacheRevision) throw new DOMException('缓存已失效', 'AbortError');
  const normalized = normalizeFocusTimerState(result.timerState || payload);
  cacheUserId = userId;
  cachedState = normalized;
  cachedAt = Date.now();
  return normalized;
};

export const prefetchFocusTimerState = async (userId: string | null | undefined) => {
  if (!userId) return;
  try {
    await fetchFocusTimerState({ userId, force: false });
  } catch (error) {
    console.warn('Prefetch focus timer state failed:', error);
  }
};

export const updateFocusTimerStateCache = (
  userId: string | null | undefined,
  state: CloudFocusTimerState | null | undefined
) => {
  if (!userId || !state) return;
  cacheRevision += 1;
  cacheUserId = userId;
  cachedState = normalizeFocusTimerState(state);
  cachedAt = Date.now();
};

export const clearFocusTimerStateCache = () => {
  cacheRevision += 1;
  cacheUserId = '';
  cachedState = null;
  cachedAt = 0;
  inFlightUserId = '';
  inFlightPromise = null;
};

export const getDefaultFocusTimerState = (): CloudFocusTimerState => ({ ...DEFAULT_FOCUS_TIMER_STATE });
