import { useEffect, useRef, useState } from 'react';
import type { Memory, AnniversaryEvent, YearStat } from '@/shared/types';
import { apiGet, ApiError } from '@/shared/utils/apiClient';
import { getAuthToken, onAuthTokenChange, captureAuthSession, isAuthSessionCurrent } from '@/shared/utils/authToken';
import { onSessionSync } from '@/shared/utils/sessionSync';
import { collectRemainingPages } from '@/shared/utils/memoryPagination';
import type { AppStateResponse, MemoriesPageResponse, PendingBindingRequest, PendingBindingsResponse } from './types';
import { DEFAULT_CONNECTION, CLOUD_SYNC_PAGE_SIZE, CLOUD_EXTRA_PAGE_FETCH_CHUNK_SIZE, CLOUD_SYNC_MAX_PAGES, CLOUD_FULL_SYNC_COOLDOWN_MS, CLOUD_SYNC_INTERVAL_CONNECTED_MS, CLOUD_SYNC_INTERVAL_DISCONNECTED_MS, computeYearStatsFromMemories, dedupeRecentDuplicateEvents, mergeNewestFirstMemories, type CloudSyncMode } from './models';

/** Owns cloud reads, pagination, polling and session invalidation; no write commands. */
export const useCloudAppState = () => {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [yearStats, setYearStats] = useState<YearStat[]>([]);
  const [memoriesTruncated, setMemoriesTruncated] = useState(false);
  const [events, setEvents] = useState<AnniversaryEvent[]>([]);
  const [connectionState, setConnectionState] = useState<{
    isConnected: boolean;
    inviteCode: string | null;
    boundInviteCode: string | null;
    togetherDate: string;
    fuzzyHealthMode: boolean;
  }>(DEFAULT_CONNECTION);
  const [hasCloudSession, setHasCloudSession] = useState<boolean>(() => Boolean(getAuthToken()));
  const [pendingBindingRequests, setPendingBindingRequests] = useState<PendingBindingRequest[]>([]);
  // 记录「正在飞的那次同步的 epoch」，而不是一个布尔。布尔 + finally 里按 epoch 提前 return
  // 会漏释放：StrictMode 的 setup→cleanup→setup 会把第一次同步的 epoch 作废，
  // 第二次 setup 看到 in-flight 就只排队，而第一次的 finally 因为 epoch 不匹配直接 return，
  // 标志永远解不掉，排队的那次也永远没人跑——本地开发下回忆、纪念日永远是空的。
  // 改成按 epoch 认领：谁发起的谁释放，释放时顺手把排队的补上。
  const syncInFlightEpochRef = useRef<number | null>(null);
  const syncQueuedRef = useRef(false);
  const syncEpochRef = useRef(0);
  const lastFullSyncAtRef = useRef(0);

  const refreshPendingBindingRequests = async () => {
    const token = getAuthToken();
    if (!token) {
      setPendingBindingRequests([]);
      return;
    }

    try {
      const session = captureAuthSession();
      const result = await apiGet<PendingBindingsResponse>('/bindings/pending');
      if (isAuthSessionCurrent(session)) setPendingBindingRequests(result.requests || []);
    } catch (error) {
      console.error('Failed to load pending binding requests:', error);
    }
  };

  const syncFromCloud = async (mode: CloudSyncMode = 'full') => {
    if (syncInFlightEpochRef.current !== null) {
      syncQueuedRef.current = true;
      return;
    }
    const syncEpoch = syncEpochRef.current + 1;
    syncEpochRef.current = syncEpoch;
    syncInFlightEpochRef.current = syncEpoch;

    try {
      const token = getAuthToken();
      setHasCloudSession(Boolean(token));
      if (!token) {
        setMemories([]);
        setYearStats([]);
        setMemoriesTruncated(false);
        setEvents([]);
        setConnectionState(DEFAULT_CONNECTION);
        setPendingBindingRequests([]);
        return;
      }

      const shouldRunFullSync =
        mode === 'full' || Date.now() - lastFullSyncAtRef.current >= CLOUD_FULL_SYNC_COOLDOWN_MS;
      const [firstPage, pendingResult] = await Promise.all([
        apiGet<AppStateResponse>(
          `/app/state?page=1&limit=${CLOUD_SYNC_PAGE_SIZE}&includeYearStats=0&includeCount=0`
        ),
        apiGet<PendingBindingsResponse>('/bindings/pending').catch(() => ({ requests: [] })),
      ]);
      if (syncEpochRef.current !== syncEpoch) return;

      const firstPageMemories = [...(firstPage.memories || [])];
      const serverYearStats =
        firstPage.yearStats && firstPage.yearStats.length > 0 ? firstPage.yearStats : null;

      // Hydrate critical data immediately for fast first paint.
      if (shouldRunFullSync) {
        setMemories(firstPageMemories);
        setYearStats(serverYearStats || computeYearStatsFromMemories(firstPageMemories));
      } else {
        setMemories((prev) => {
          const merged = mergeNewestFirstMemories(firstPageMemories, prev);
          if (!serverYearStats) {
            setYearStats(computeYearStatsFromMemories(merged));
          }
          return merged;
        });
        if (serverYearStats) {
          setYearStats(serverYearStats);
        }
      }
      setEvents(dedupeRecentDuplicateEvents(firstPage.events || []));
      setPendingBindingRequests(pendingResult.requests || []);
      if (firstPage.settings) {
        setConnectionState({
          isConnected: Boolean(firstPage.settings.isConnected),
          inviteCode: firstPage.settings.inviteCode || null,
          boundInviteCode: firstPage.settings.boundInviteCode || null,
          togetherDate: firstPage.settings.togetherDate || DEFAULT_CONNECTION.togetherDate,
          fuzzyHealthMode: Boolean(firstPage.settings.fuzzyHealthMode),
        });
      }

      if (!shouldRunFullSync) {
        return;
      }
      if (!firstPage.memoryPagination?.hasMore) {
        // Everything fit on the first page, so the list below is complete.
        setMemoriesTruncated(false);
        return;
      }
      lastFullSyncAtRef.current = Date.now();

      // Fetch remaining pages in the background to keep login/navigation responsive.
      // `totalPages` from an includeCount=0 response is only a guess, so the walk keeps
      // paging until a page comes back short instead of trusting it.
      void (async () => {
        const result = await collectRemainingPages<Memory>({
          firstPageItems: firstPageMemories,
          pageSize: CLOUD_SYNC_PAGE_SIZE,
          maxPages: CLOUD_SYNC_MAX_PAGES,
          chunkSize: CLOUD_EXTRA_PAGE_FETCH_CHUNK_SIZE,
          fetchPage: async (page) => {
            const response = await apiGet<MemoriesPageResponse>(
              `/memories?page=${page}&limit=${CLOUD_SYNC_PAGE_SIZE}&includeCount=0`
            );
            return response?.memories || [];
          },
          onChunk: (items) => {
            if (items.length === firstPageMemories.length) return;
            setMemories(items);
            if (!serverYearStats) {
              setYearStats(computeYearStatsFromMemories(items));
            }
          },
          isActive: () => syncEpochRef.current === syncEpoch,
        });

        if (result.aborted) return;
        // true only when the walk stopped at the page cap with pages still coming back
        // full, i.e. older memories exist on the server but are not in this list.
        setMemoriesTruncated(result.truncated);
      })().catch((error) => {
        console.error('Failed to hydrate extra memory pages:', error);
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setHasCloudSession(false);
        setMemories([]);
        setYearStats([]);
        setMemoriesTruncated(false);
        setEvents([]);
        setConnectionState(DEFAULT_CONNECTION);
        setPendingBindingRequests([]);
      }
      console.error('Failed to sync cloud app state:', error);
    } finally {
      // 只释放自己认领的那一次。别人（token 变化、StrictMode 重挂）已经另起一次时，
      // 标志归别人管，不能在这里清掉。
      if (syncInFlightEpochRef.current === syncEpoch) {
        syncInFlightEpochRef.current = null;
        if (syncQueuedRef.current) {
          syncQueuedRef.current = false;
          void syncFromCloud('full');
        }
      }
    }
  };

  useEffect(() => {
    void syncFromCloud('full');
    const unsubscribe = onSessionSync(() => {
      void syncFromCloud('full');
    });
    const unsubscribeAuth = onAuthTokenChange(() => {
      // 作废在飞的那次，但不抢它的 in-flight 标志：它结束时自己会释放并把这次排队补上。
      syncEpochRef.current += 1;
      syncQueuedRef.current = true;
      lastFullSyncAtRef.current = 0;
      setMemories([]);
      setYearStats([]);
      setMemoriesTruncated(false);
      setEvents([]);
      setConnectionState(DEFAULT_CONNECTION);
      setPendingBindingRequests([]);
      void syncFromCloud('full');
    });
    return () => { unsubscribe(); unsubscribeAuth(); syncEpochRef.current += 1; };
  }, []);

  useEffect(() => {
    if (!hasCloudSession) return;
    const syncIntervalMs = connectionState.isConnected
      ? CLOUD_SYNC_INTERVAL_CONNECTED_MS
      : CLOUD_SYNC_INTERVAL_DISCONNECTED_MS;

    const runLightSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      void syncFromCloud('light');
    };

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void syncFromCloud('light');
      }
    };

    const timer = window.setInterval(runLightSync, syncIntervalMs);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    return () => {
      window.clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [hasCloudSession, connectionState.isConnected]);


  return { memories, yearStats, memoriesTruncated, events, connectionState, pendingBindingRequests,
    setMemories, setYearStats, setEvents, setConnectionState, refreshPendingBindingRequests };
};
export type AppDataStore = ReturnType<typeof useCloudAppState>;
