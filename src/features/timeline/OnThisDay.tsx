import React, { useEffect, useMemo, useState } from 'react';
import { History, X } from 'lucide-react';
import { apiGet } from '@/shared/utils/apiClient';
import { Memory } from '@/shared/types';

interface OnThisDayResponse {
  date: string;
  memories: Memory[];
}

const DISMISS_STORAGE_KEY = 'gifts_on_this_day_dismissed';

const readDismissedDate = (): string => {
  try {
    return localStorage.getItem(DISMISS_STORAGE_KEY) || '';
  } catch {
    return '';
  }
};

/**
 * 那年今日：同一个 MM-DD、但不是今天的那些回忆。
 *
 * 服务端按上海时区决定「今天」是哪一天——客户端时区可能和它不一致（比如人在国外），
 * 所以这里只用服务端回传的 date 做展示与「N 年前」换算，不自己取本地日期。
 */
export const OnThisDay: React.FC<{
  refreshKey: number;
  onOpenImage: (image: string) => void;
}> = ({ refreshKey, onOpenImage }) => {
  const [items, setItems] = useState<Memory[]>([]);
  const [serverDate, setServerDate] = useState('');
  const [dismissedDate, setDismissedDate] = useState(readDismissedDate);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await apiGet<OnThisDayResponse>('/memories/on-this-day');
        if (cancelled) return;
        setItems(response.memories || []);
        setServerDate(response.date || '');
      } catch {
        // 那年今日是加分项：拉不到就静默不显示，不影响回忆墙本身。
        if (!cancelled) setItems([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const targetYear = Number(serverDate.slice(0, 4));

  const grouped = useMemo(() => {
    const map = new Map<number, Memory[]>();
    for (const memory of items) {
      const year = Number(String(memory.date || '').slice(0, 4));
      if (!Number.isFinite(year) || year <= 0) continue;
      const bucket = map.get(year);
      if (bucket) bucket.push(memory);
      else map.set(year, [memory]);
    }
    return [...map.entries()].sort((left, right) => right[0] - left[0]);
  }, [items]);

  if (grouped.length === 0 || dismissedDate === serverDate) return null;

  const dismiss = () => {
    setDismissedDate(serverDate);
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, serverDate);
    } catch {
      // 存不进去也只是今天还会再看到一次，不值得报错。
    }
  };

  return (
    <section
      className="v2-card mb-5 animate-fade-in-up p-4"
      aria-label="那年今日"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <History className="size-4 text-[var(--sage-500)]" strokeWidth={1.75} />
          <h3 className="v2-subtitle">那年今日</h3>
          <span className="v2-micro">
            {grouped.length === 1
              ? `${targetYear - grouped[0][0]} 年前的今天`
              : `从 ${grouped.length} 个不同的年份`}
          </span>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="今天不再显示那年今日"
          className="v2-icon-btn"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-1 hide-scrollbar">
        {grouped.map(([year, memories]) => (
          <div key={year} className="shrink-0">
            <p className="v2-micro mb-2 tabular-nums">
              {targetYear - year} 年前 · {year}
            </p>
            <div className="flex gap-2">
              {memories.map((memory) => (
                <button
                  key={memory.id}
                  type="button"
                  onClick={() => onOpenImage(memory.image)}
                  className="group w-24 shrink-0 text-left"
                >
                  <span className="block overflow-hidden rounded-[var(--r-sm)] bg-[var(--paper-3)]">
                    <img
                      src={memory.image}
                      alt={memory.title}
                      loading="lazy"
                      className="h-24 w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                    />
                  </span>
                  <span className="v2-caption mt-1 block truncate">
                    {memory.title}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
