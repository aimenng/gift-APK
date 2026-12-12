import type { Memory, AnniversaryEvent, YearStat } from '@/shared/types';
import dayjs from 'dayjs';
import { getNow } from '@/shared/utils/timeService';

export const DEFAULT_CONNECTION = {
  isConnected: false,
  inviteCode: null as string | null,
  boundInviteCode: null as string | null,
  togetherDate: '2021-10-12',
  fuzzyHealthMode: false,
};
export type CloudSyncMode = 'full' | 'light';

export const CLOUD_SYNC_PAGE_SIZE = 30;
export const CLOUD_EXTRA_PAGE_FETCH_CHUNK_SIZE = 8;
// Safety valve so a stuck `hasMore` can never turn into an unbounded request loop.
export const CLOUD_SYNC_MAX_PAGES = 200;
export const CLOUD_FULL_SYNC_COOLDOWN_MS = 5 * 60 * 1000;
export const CLOUD_SYNC_INTERVAL_CONNECTED_MS = 45_000;
export const CLOUD_SYNC_INTERVAL_DISCONNECTED_MS = 20_000;
const CLOUD_MEMORY_BATCH_PAYLOAD_SOFT_LIMIT = 8 * 1024 * 1024;
const CLOUD_MEMORY_BATCH_MAX_ITEMS_PER_REQUEST = 4;
export const createLocalMemory = (newMemory: Omit<Memory, 'id' | 'rotation'>): Memory => ({
  ...newMemory,
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
  rotation: Math.random() > 0.5 ? 'rotate-1' : '-rotate-1',
});

const getMemoryYear = (dateValue: string): string => String(dateValue || '').slice(0, 4);
const isValidYear = (year: string): boolean => /^\d{4}$/.test(year);

export const computeYearStatsFromMemories = (items: Memory[]): YearStat[] => {
  const groups: Record<string, YearStat> = {};

  for (const memory of items) {
    const year = getMemoryYear(memory.date);
    if (!isValidYear(year)) continue;

    if (!groups[year]) {
      groups[year] = {
        year,
        count: 0,
        coverMemoryId: memory.id,
      };
    }

    groups[year].count += 1;
  }

  return Object.values(groups).sort((a, b) => b.year.localeCompare(a.year));
};

const parseEventCreatedAt = (event: AnniversaryEvent): number | null => {
  const ts = Date.parse(event.createdAt || '');
  return Number.isNaN(ts) ? null : ts;
};

export const dedupeRecentDuplicateEvents = (items: AnniversaryEvent[]): AnniversaryEvent[] => {
  if (!Array.isArray(items) || items.length <= 1) return items || [];

  const dedupeWindowMs = 30_000;
  const ordered = [...items].sort((a, b) => {
    const diff = (parseEventCreatedAt(b) ?? 0) - (parseEventCreatedAt(a) ?? 0);
    if (diff !== 0) return diff;
    return String(b.id).localeCompare(String(a.id));
  });

  const lastCreatedAtByFingerprint = new Map<string, number>();
  const deduped: AnniversaryEvent[] = [];

  for (const event of ordered) {
    const fingerprint = [
      event.userId || '',
      event.type || '',
      event.title || '',
      event.subtitle || '',
      event.date || '',
      event.image || '',
    ].join('|');

    const createdAtTs = parseEventCreatedAt(event);
    const lastTs = lastCreatedAtByFingerprint.get(fingerprint);
    // Only collapse entries when both timestamps are known and genuinely close together.
    // Hiding a real anniversary is worse than showing a rare duplicate.
    const isDuplicate =
      lastTs != null && createdAtTs != null && Math.abs(lastTs - createdAtTs) <= dedupeWindowMs;

    if (isDuplicate) continue;

    deduped.push(event);
    if (createdAtTs != null) {
      lastCreatedAtByFingerprint.set(fingerprint, createdAtTs);
    }
  }

  return deduped;
};

export const mergeNewestFirstMemories = (latestPage: Memory[], existing: Memory[]): Memory[] => {
  const merged: Memory[] = [];
  const seen = new Set<string>();

  for (const item of latestPage) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }

  for (const item of existing) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }

  return merged;
};

const estimatePayloadBytes = (payload: unknown): number => {
  try {
    return new Blob([JSON.stringify(payload)]).size;
  } catch {
    return JSON.stringify(payload).length;
  }
};

export const isPayloadTooLargeError = (error: any): boolean => {
  const status = Number(error?.status);
  if (status === 413) return true;
  const message = String(error?.message || '').toLowerCase();
  return message.includes('payload too large') || message.includes('entity too large') || message.includes('request too large');
};

export const buildAdaptiveMemoryChunks = (items: Array<Omit<Memory, 'id' | 'rotation'>>) => {
  const chunks: Array<Array<Omit<Memory, 'id' | 'rotation'>>> = [];
  let current: Array<Omit<Memory, 'id' | 'rotation'>> = [];

  for (const item of items) {
    const candidate = [...current, item];
    const payloadBytes = estimatePayloadBytes({ memories: candidate });
    const overflowCount = candidate.length > CLOUD_MEMORY_BATCH_MAX_ITEMS_PER_REQUEST;
    const overflowSize = payloadBytes > CLOUD_MEMORY_BATCH_PAYLOAD_SOFT_LIMIT;
    if (current.length > 0 && (overflowCount || overflowSize)) {
      chunks.push(current);
      current = [item];
    } else {
      current = candidate;
    }
  }

  if (current.length > 0) chunks.push(current);
  return chunks;
};

export const calculateRelativeDays = (targetDate: string): number => {
  const today = getNow().startOf('day');
  const target = dayjs(targetDate).startOf('day');
  return target.diff(today, 'day');
};

export const calculateNextOccurrence = (targetDate: string): number => {
  const today = getNow().startOf('day');
  const target = dayjs(targetDate).startOf('day');

  const directDiff = target.diff(today, 'day');
  if (directDiff >= 0) return directDiff;

  const thisYear = target.year(today.year());
  const diffThisYear = thisYear.diff(today, 'day');
  if (diffThisYear >= 0) return diffThisYear;

  const nextYear = target.year(today.year() + 1);
  return nextYear.diff(today, 'day');
};

export const calculateDaysTogether = (startDate: string): number => {
  const start = dayjs(startDate).startOf('day');
  const today = getNow().startOf('day');
  return today.diff(start, 'day');
};
