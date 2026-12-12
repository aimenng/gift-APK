/**
 * WishProgress — how much of the shared wish list is done. 1×1.
 *
 * A ratio, not a chart: at this size a ring reads faster than a number plus a
 * label, and the count stays available as the accessible name.
 */
import { motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { enter } from '@/design/motion';

interface Props {
  progress: { total: number; done: number; ratio: number };
  onOpen: () => void;
}

const RADIUS = 26;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export const WishProgress = ({ progress, onOpen }: Props) => {
  const { total, done, ratio } = progress;

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      variants={enter}
      initial="hidden"
      animate="visible"
      className="v2-card v2-card-interactive flex min-h-[92px] flex-col justify-between p-4 text-left"
      aria-label={`愿望清单，已完成 ${done} / ${total}`}
    >
      <span className="v2-micro">愿望清单</span>

      {total === 0 ? (
        <span className="flex items-center gap-2">
          <Sparkles className="size-5 text-[var(--ink-3)]" strokeWidth={1.75} aria-hidden />
          <span className="v2-caption">还没有愿望</span>
        </span>
      ) : (
        <span className="flex items-center gap-3">
          <svg viewBox="0 0 64 64" className="size-14 shrink-0 -rotate-90" aria-hidden>
            <circle
              cx="32"
              cy="32"
              r={RADIUS}
              fill="none"
              stroke="var(--paper-3)"
              strokeWidth="6"
            />
            <circle
              cx="32"
              cy="32"
              r={RADIUS}
              fill="none"
              stroke="var(--sage-500)"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={CIRCUMFERENCE * (1 - ratio)}
              style={{ transition: 'stroke-dashoffset 420ms cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
          </svg>
          <span className="flex items-baseline gap-1">
            <span className="v2-num text-[24px] leading-none">{done}</span>
            <span className="v2-caption">/ {total}</span>
          </span>
        </span>
      )}
    </motion.button>
  );
};
