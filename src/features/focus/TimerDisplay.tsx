import React from 'react';
import { COLOR_THEMES } from '@/features/focus/constants';

interface TimerDisplayProps {
  clockStyle: 'ring' | 'digital' | 'minimal';
  mode: 'countdown' | 'countup';
  formattedTime: string;
  progress: number;
  initialTime: number;
  isActive: boolean;
  isSciTheme: boolean;
  colorTheme: (typeof COLOR_THEMES)[number];
  cardBg: string;
  borderColor: string;
  textColor: string;
  textSecondary: string;
}

const RADIUS = 116;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export const TimerDisplay: React.FC<TimerDisplayProps> = ({
  clockStyle,
  mode,
  formattedTime,
  progress,
  colorTheme,
  borderColor,
  textColor,
  textSecondary,
}) => {
  const boundedProgress = Math.max(0, Math.min(1, progress));
  const dashOffset = CIRCUMFERENCE * (1 - boundedProgress);

  return (
    <div
      role="timer"
      aria-label={`${mode === 'countdown' ? '倒计时' : '正计时'} ${formattedTime}`}
      className="relative flex size-[264px] shrink-0 items-center justify-center"
    >
      {clockStyle === 'ring' && (
        <svg
          className="absolute inset-0 size-full -rotate-90"
          viewBox="0 0 264 264"
          aria-hidden="true"
        >
          <circle
            cx="132"
            cy="132"
            r={RADIUS}
            fill="none"
            stroke={borderColor}
            strokeOpacity="0.55"
            strokeWidth="5"
          />
          <circle
            cx="132"
            cy="132"
            r={RADIUS}
            fill="none"
            stroke={colorTheme.primary}
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            style={{ transition: 'stroke-dashoffset 0.65s linear, stroke 0.3s ease' }}
          />
        </svg>
      )}

      {clockStyle === 'digital' && (
        <div
          className="absolute inset-3 rounded-full border"
          style={{ borderColor, backgroundColor: 'color-mix(in srgb, var(--eye-bg-primary) 38%, transparent)' }}
          aria-hidden="true"
        />
      )}

      <div className="relative z-10 flex flex-col items-center px-4 text-center">
        <span
          className="select-none whitespace-nowrap text-[64px] font-normal leading-none tracking-[-0.065em] tabular-nums"
          style={{ color: textColor }}
        >
          {formattedTime}
        </span>
        <span
          className="mt-4 text-[11px] font-normal tracking-[0.12em]"
          style={{ color: textSecondary }}
        >
          {mode === 'countdown' ? '剩余时间' : '已专注'}
        </span>
      </div>

      {clockStyle !== 'ring' && (
        <div
          className="absolute bottom-7 left-1/2 h-1 w-20 -translate-x-1/2 overflow-hidden rounded-full"
          style={{ backgroundColor: borderColor }}
          aria-hidden="true"
        >
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{ width: `${boundedProgress * 100}%`, backgroundColor: colorTheme.primary }}
          />
        </div>
      )}
    </div>
  );
};
