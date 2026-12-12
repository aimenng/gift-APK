/**
 * Thumbkiss — the one tap that needs the other person. 2×1.
 *
 * The widget never runs the session itself: pressing anywhere opens the full
 * screen ritual, because the two-press handshake needs the countdown and the
 * hold-to-press affordance that a card cannot give.
 */
import { motion } from 'framer-motion';
import { HandHeart } from 'lucide-react';
import type { ThumbkissSession } from '@/shared/types';
import { breathe, enter } from '@/design/motion';

interface Props {
  session: ThumbkissSession | null;
  isConnected: boolean;
  onOpen: () => void;
}

export const ThumbkissWidget = ({ session, isConnected, onOpen }: Props) => {
  const waiting = session?.status === 'pending' || session?.status === 'connected';

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      variants={enter}
      initial="hidden"
      animate="visible"
      className="v2-card v2-card-interactive v2-bento-span-2 relative flex min-h-[92px] items-center gap-4 overflow-hidden p-4 text-left"
      aria-label="拇指之吻"
    >
      <span className="relative flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--rose-soft)] text-[var(--rose)]">
        {waiting && (
          <motion.span
            aria-hidden
            className="absolute inset-0 rounded-full"
            style={{ background: 'var(--rose-soft)' }}
            {...breathe}
          />
        )}
        <HandHeart className="relative size-5" strokeWidth={1.75} aria-hidden />
      </span>

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[16px] font-semibold leading-snug">拇指之吻</span>
        <span className="v2-caption truncate">
          {!isConnected
            ? '绑定伴侣后可以一起按'
            : waiting
            ? '对方在等你'
            : '同时按下，感受彼此'}
        </span>
      </span>
    </motion.button>
  );
};
