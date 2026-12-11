/**
 * DaysCounter — the one number that matters. 2×2 on the bento grid.
 *
 * The number is serif because it is a memorial figure, not a metric; the
 * countdown only re-renders when the day actually changes (the breathing ring
 * is CSS, so it costs nothing per frame).
 */
import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { calculateDaysTogether } from '@/app/data/models';
import { getNow } from '@/shared/utils/timeService';
import { enter, roll } from '@/design/motion';

interface Props {
  togetherDate: string;
  partnerName?: string | null;
  onOpen?: () => void;
}

export const DaysCounter = ({ togetherDate, partnerName, onOpen }: Props) => {
  const [days, setDays] = useState(() => calculateDaysTogether(togetherDate));

  // Re-read at the next local midnight rather than polling every minute.
  useEffect(() => {
    setDays(calculateDaysTogether(togetherDate));

    const now = getNow();
    const nextMidnight = now.add(1, 'day').startOf('day').valueOf() - now.valueOf();
    const timer = window.setTimeout(() => setDays(calculateDaysTogether(togetherDate)), nextMidnight + 500);
    return () => window.clearTimeout(timer);
  }, [togetherDate]);

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      variants={enter}
      initial="hidden"
      animate="visible"
      className="v2-card v2-card-interactive v2-bento-span-2 relative flex min-h-[188px] flex-col justify-between overflow-hidden p-5 text-left"
      aria-label={`在一起 ${days} 天`}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full"
        style={{
          background: 'radial-gradient(circle, var(--sage-100) 0%, transparent 70%)',
          opacity: 0.7,
        }}
      />

      <span className="v2-micro relative">我们在一起</span>

      <span className="relative flex items-baseline gap-2">
        <motion.span key={days} variants={roll} initial="hidden" animate="visible" className="v2-num text-[56px] leading-none">
          {days}
        </motion.span>
        <span className="v2-caption">天</span>
      </span>

      <span className="v2-caption relative">
        {partnerName ? `和 ${partnerName}` : '从 '}
        {partnerName ? '' : togetherDate}
      </span>
    </motion.button>
  );
};
