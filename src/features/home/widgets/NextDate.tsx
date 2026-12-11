/**
 * NextDate — the nearest upcoming anniversary. 2×1.
 *
 * "还有 N 天" is the only thing worth showing here; the title is context, not a
 * headline. Tapping opens the full anniversary list rather than an inline
 * editor — the home screen never becomes a form.
 */
import { motion } from 'framer-motion';
import { CalendarHeart } from 'lucide-react';
import type { AnniversaryEvent } from '@/shared/types';
import { EVENT_TYPE_Config, DEFAULT_CONFIG } from '@/features/anniversary/constants';
import { enter } from '@/design/motion';

interface Props {
  event: { event: AnniversaryEvent; days: number } | null;
  onOpen: () => void;
}

export const NextDate = ({ event, onOpen }: Props) => {
  if (!event) {
    return (
      <motion.button
        type="button"
        onClick={onOpen}
        variants={enter}
        initial="hidden"
        animate="visible"
        className="v2-card v2-card-interactive v2-bento-span-2 flex min-h-[92px] items-center gap-4 p-4 text-left"
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--sage-50)] text-[var(--sage-500)]">
          <CalendarHeart className="size-5" strokeWidth={1.75} aria-hidden />
        </span>
        <span className="flex flex-col gap-0.5">
          <span className="v2-subtitle">还没有纪念日</span>
          <span className="v2-caption">记下你们的重要日子</span>
        </span>
      </motion.button>
    );
  }

  const { event: item, days } = event;
  const config = EVENT_TYPE_Config[item.type] ?? DEFAULT_CONFIG;
  const Icon = config.icon;

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      variants={enter}
      initial="hidden"
      animate="visible"
      className="v2-card v2-card-interactive v2-bento-span-2 flex min-h-[92px] items-center gap-4 p-4 text-left"
      aria-label={`${item.title}，还有 ${days} 天`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--sage-50)] text-[var(--sage-500)]">
        <Icon className="size-5" strokeWidth={1.75} aria-hidden />
      </span>

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[16px] font-semibold leading-snug">{item.title}</span>
        <span className="v2-caption truncate">
          {config.label} · {item.date}
        </span>
      </span>

      <span className="flex shrink-0 items-baseline gap-1">
        <span className="v2-num text-[28px] leading-none">{days === 0 ? '今天' : days}</span>
        {days !== 0 && <span className="v2-caption">天后</span>}
      </span>
    </motion.button>
  );
};
