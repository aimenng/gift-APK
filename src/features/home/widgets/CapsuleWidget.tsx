/**
 * CapsuleWidget — the nearest unopened capsule. 2×2 on the bento grid.
 *
 * A capsule is only interesting as a countdown, so the tile shows the soonest
 * one and how many are still sealed. Content is never fetched here: the server
 * withholds it until the unlock date, and the tile has nothing to show until then.
 */
import { motion } from 'framer-motion';
import { Hourglass, LockOpen } from 'lucide-react';
import { enter } from '@/design/motion';

interface Props {
  summary: { total: number; locked: number; ready: number; nearestDays: number | null };
  onOpen: () => void;
}

export const CapsuleWidget = ({ summary, onOpen }: Props) => {
  const { total, locked, ready, nearestDays } = summary;

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      variants={enter}
      initial="hidden"
      animate="visible"
      className="v2-card v2-card-interactive v2-bento-span-2 flex min-h-[92px] items-center gap-4 p-4 text-left"
      aria-label={
        total === 0
          ? '时光胶囊，还没有'
          : ready > 0
            ? `时光胶囊，${ready} 个可以拆开`
            : `时光胶囊，${locked} 个封存中，最近的一个还有 ${nearestDays ?? 0} 天`
      }
    >
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[var(--sage-50)]">
        {ready > 0 ? (
          <LockOpen className="size-5 text-[var(--sage-500)]" strokeWidth={1.75} aria-hidden />
        ) : (
          <Hourglass className="size-5 text-[var(--ink-2)]" strokeWidth={1.75} aria-hidden />
        )}
      </span>

      <span className="min-w-0 flex-1">
        <span className="v2-micro block">时光胶囊</span>
        {total === 0 ? (
          <span className="v2-caption block">写一封给未来的信</span>
        ) : ready > 0 ? (
          <span className="v2-subtitle block">{ready} 个可以拆开了</span>
        ) : (
          <span className="v2-subtitle block">
            还有 <span className="v2-num">{nearestDays ?? 0}</span> 天
            <span className="v2-caption"> · {locked} 个封存中</span>
          </span>
        )}
      </span>
    </motion.button>
  );
};
