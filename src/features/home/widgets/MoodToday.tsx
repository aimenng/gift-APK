/**
 * MoodToday — how the two of you feel today. 1×1.
 *
 * Both faces are shown side by side rather than a single "weather" summary,
 * because the point of the feature is that the partner's state is visible, not
 * that the pair has an average mood. `care_needed` is rendered as a plain dot:
 * the server already stripped the detail, so the UI must not invent one.
 */
import { motion } from 'framer-motion';
import { Frown, Heart, Meh, Smile, Zap, CircleDot } from 'lucide-react';
import type { DailyMood } from '@/shared/types';
import { enter } from '@/design/motion';

const MOOD_ICON = {
  happy: { icon: Smile, label: '开心', tone: 'var(--amber)' },
  calm: { icon: Heart, label: '平静', tone: 'var(--sage-500)' },
  sad: { icon: Frown, label: '难过', tone: 'var(--ink-2)' },
  anxious: { icon: Meh, label: '焦虑', tone: 'var(--ink-2)' },
  angry: { icon: Zap, label: '生气', tone: 'var(--danger)' },
  // 「需要照顾」与 PeriodTracker / Profile / DailyMoodModal 的措辞保持一致。
  // 同一个信号在四个地方出现过两种叫法（这里原本写「需要关心」），用户会以为是两回事。
  care_needed: { icon: CircleDot, label: '需要照顾', tone: 'var(--rose)' },
} as const;

type MoodKey = keyof typeof MOOD_ICON;

interface Props {
  moods: DailyMood[];
  currentUserId?: string;
  onOpen: () => void;
}

export const MoodToday = ({ moods, currentUserId, onOpen }: Props) => {
  const mine = moods.find((entry) => entry.userId === currentUserId) ?? null;
  const partner = moods.find((entry) => entry.userId !== currentUserId) ?? null;

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      variants={enter}
      initial="hidden"
      animate="visible"
      className="v2-card v2-card-interactive flex min-h-[92px] flex-col justify-between p-4 text-left"
      aria-label="今日心情"
    >
      <span className="v2-micro">今日心情</span>

      <span className="flex items-end justify-between gap-2">
        <Face entry={mine} who="你" />
        <Face entry={partner} who="TA" />
      </span>
    </motion.button>
  );
};

const Face = ({ entry, who }: { entry: DailyMood | null; who: string }) => {
  if (!entry) {
    return (
      <span className="flex flex-col items-start gap-1">
        <span className="flex size-9 items-center justify-center rounded-full border border-dashed border-[var(--hairline)] text-[var(--ink-3)]">
          <span className="text-[13px]">–</span>
        </span>
        <span className="v2-caption">{who}</span>
      </span>
    );
  }

  const key = (entry.mood in MOOD_ICON ? entry.mood : 'calm') as MoodKey;
  const config = MOOD_ICON[key];
  const Icon = config.icon;

  return (
    <span className="flex flex-col items-start gap-1">
      <span
        className="flex size-9 items-center justify-center rounded-full"
        style={{
          background: 'var(--paper-3)',
          color: config.tone,
        }}
      >
        <Icon className="size-5" strokeWidth={1.75} aria-hidden />
      </span>
      <span className="v2-caption">
        {who} · {config.label}
      </span>
    </span>
  );
};
