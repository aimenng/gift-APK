/**
 * 时间轴用的纯函数与常量：日期归一化、分组统计、并发上传调度。
 *
 * 这些原来都写在 Timeline.tsx 顶部（110 行），和组件渲染无关，
 * 抽出来之后组件只剩下状态与 JSX，也方便单测。
 */
import { Memory, YearStat } from '@/shared/types';

export const stripExtension = (name: string) => name.replace(/\.[^/.]+$/, '');

export type TimelineViewMode = 'masonry' | 'story';
export type TimelineSortOrder = 'desc' | 'asc';

export const TIMELINE_VIEW_STORAGE_KEY = 'gifts_timeline_view_mode';
export const TIMELINE_SORT_STORAGE_KEY = 'gifts_timeline_sort_order';

/** 任意日期串 → `YYYY-MM-DD`，解析不出来给空串。 */
export const toDateInputValue = (value: string): string => {
  const raw = String(value || '').trim();
  if (!raw) return '';

  const ymdMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymdMatch) {
    const year = ymdMatch[1];
    const month = ymdMatch[2].padStart(2, '0');
    const day = ymdMatch[3].padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return '';
  return new Date(parsed).toISOString().slice(0, 10);
};

/** 时间轴排序用的时间戳；纯日期按本地零点算，避免时区把日期挪一天。 */
export const parseTimelineDate = (value: string) => {
  const raw = String(value || '').trim();
  if (!raw) return 0;

  const dateOnlyMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]) - 1;
    const day = Number(dateOnlyMatch[3]);
    return new Date(year, month, day).getTime();
  }

  const direct = Date.parse(raw);
  if (!Number.isNaN(direct)) return direct;

  const normalized = toDateInputValue(raw);
  if (normalized) {
    const parts = normalized.split('-').map(Number);
    if (parts.length === 3) {
      return new Date(parts[0], parts[1] - 1, parts[2]).getTime();
    }
  }
  return 0;
};

export const formatDisplayDate = (value: string) => {
  const parsed = parseTimelineDate(value);
  if (!parsed) return value;
  return new Date(parsed).toLocaleDateString('zh-CN');
};

export const formatDisplayMonthDay = (value: string) => {
  const parsed = parseTimelineDate(value);
  if (!parsed) return '--.--';
  const d = new Date(parsed);
  return `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
};

/** 限制并发地跑一批异步任务，结果顺序与输入一致。 */
export const runWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = [];
  let index = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      // eslint-disable-next-line no-await-in-loop
      results[current] = await worker(items[current], current);
    }
  });

  await Promise.all(runners);
  return results;
};

/** 后端没给年度统计时的本地兜底：按年份分组，取该年最新一条当封面。 */
export const buildYearStatsFallback = (items: Memory[]): YearStat[] => {
  const groups: Record<string, { year: string; count: number; coverMemoryId: string; coverDate: number }> = {};

  for (const memory of items) {
    const year = toDateInputValue(memory.date)?.slice(0, 4) || '';
    if (!/^\d{4}$/.test(year)) continue;

    const memoryDate = parseTimelineDate(memory.date);
    if (!groups[year]) {
      groups[year] = {
        year,
        count: 1,
        coverMemoryId: memory.id,
        coverDate: memoryDate,
      };
      continue;
    }

    groups[year].count += 1;
    if (memoryDate > groups[year].coverDate) {
      groups[year].coverDate = memoryDate;
      groups[year].coverMemoryId = memory.id;
    }
  }

  return Object.values(groups)
    .sort((a, b) => b.year.localeCompare(a.year))
    .map(({ year, count, coverMemoryId }) => ({ year, count, coverMemoryId }));
};
