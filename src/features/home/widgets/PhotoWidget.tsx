/**
 * PhotoWidget — the newest memory, 2×2.
 *
 * One photo, no carousel. A carousel on a home screen is a slot machine: the
 * user opens it to see *their* latest photo, not a random one. The full wall
 * lives one tap away.
 */
import { motion } from 'framer-motion';
import { ImagePlus } from 'lucide-react';
import type { Memory } from '@/shared/types';
import { enter } from '@/design/motion';

interface Props {
  memory: Memory | null;
  onOpenWall: () => void;
  onAdd?: () => void;
}

export const PhotoWidget = ({ memory, onOpenWall, onAdd }: Props) => {
  if (!memory) {
    return (
      <motion.button
        type="button"
        onClick={onAdd ?? onOpenWall}
        variants={enter}
        initial="hidden"
        animate="visible"
        className="v2-card v2-card-interactive v2-bento-span-2 flex min-h-[188px] flex-col items-center justify-center gap-3 p-5"
      >
        <span className="flex size-12 items-center justify-center rounded-full bg-[var(--sage-50)] text-[var(--sage-500)]">
          <ImagePlus className="size-6" strokeWidth={1.75} aria-hidden />
        </span>
        <span className="v2-subtitle">放第一张照片</span>
        <span className="v2-caption">两个人的回忆从这里开始</span>
      </motion.button>
    );
  }

  return (
    <motion.button
      type="button"
      onClick={onOpenWall}
      variants={enter}
      initial="hidden"
      animate="visible"
      className="v2-card v2-card-interactive v2-bento-span-2 group relative min-h-[188px] overflow-hidden p-0 text-left"
      aria-label={`最新回忆：${memory.title}`}
    >
      <img
        src={memory.image}
        alt={memory.title}
        loading="lazy"
        className="absolute inset-0 size-full object-cover transition-transform duration-[420ms] ease-out group-hover:scale-[1.03]"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'linear-gradient(to top, color-mix(in srgb, var(--ink) 62%, transparent) 0%, transparent 55%)',
        }}
      />
      <span className="absolute inset-x-4 bottom-4 flex flex-col gap-1">
        <span className="text-[15px] font-semibold leading-snug text-white">{memory.title}</span>
        <span className="text-[13px] leading-snug text-white/75">{memory.date}</span>
      </span>
    </motion.button>
  );
};
