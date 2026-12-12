import React, { useMemo } from 'react';
import { ChevronUp, ChevronDown } from 'lucide-react';

interface TimerDisplayProps {
  clockStyle: 'ring' | 'digital' | 'minimal';
  mode: 'countdown' | 'countup';
  formattedTime: string;
  progress: number;
  initialTime: number;
  remainingSeconds?: number;
  isActive: boolean;
  isSciTheme: boolean;
  colorTheme: any;
  cardBg: string;
  borderColor: string;
  textColor: string;
  textSecondary: string;
  adjustTime: (delta: number) => void;
}

/** Ring geometry in viewBox units (viewBox 0 0 100 100). */
const RING_R = 45;
const RING_C = 283; // 2πr, rounded — dasharray length used by the arc

/** Lighten a #rrggbb / #rgb colour towards white by `amount` (0..1). */
function lighten(hex: string, amount: number): string {
  const clean = String(hex || '').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (full.length !== 6 || Number.isNaN(parseInt(full, 16))) return hex;
  const num = parseInt(full, 16);
  const mix = (channel: number) => Math.round(channel + (255 - channel) * amount);
  const r = mix((num >> 16) & 255);
  const g = mix((num >> 8) & 255);
  const b = mix(num & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

export const TimerDisplay: React.FC<TimerDisplayProps> = ({
  clockStyle,
  mode,
  formattedTime,
  progress,
  initialTime,
  remainingSeconds,
  isActive,
  isSciTheme,
  colorTheme,
  cardBg,
  borderColor,
  textColor,
  textSecondary,
  adjustTime,
}) => {
  /** 60 dial ticks, every 5th one longer — drawn once, never re-computed. */
  const ticks = useMemo(() => {
    const out: React.ReactElement[] = [];
    for (let i = 0; i < 60; i += 1) {
      const angle = (i / 60) * Math.PI * 2;
      const major = i % 5 === 0;
      const inner = major ? 38.4 : 40.1;
      const outer = 41.8;
      const sin = Math.sin(angle);
      const cos = -Math.cos(angle);
      out.push(
        <line
          key={i}
          className={major ? 'focus-tick-major' : undefined}
          x1={50 + inner * sin}
          y1={50 + inner * cos}
          x2={50 + outer * sin}
          y2={50 + outer * cos}
          strokeWidth={major ? 0.75 : 0.42}
        />
      );
    }
    return out;
  }, []);

  const arcGradientId = `focus-arc-${colorTheme?.id ?? 'theme'}`;
  const arcSoft = lighten(colorTheme?.primary ?? '#8a9a5b', 0.38);

  // Last five minutes of a running countdown: the arc starts to breathe.
  const isEnding =
    isActive &&
    mode === 'countdown' &&
    typeof remainingSeconds === 'number' &&
    remainingSeconds > 0 &&
    remainingSeconds <= 300;

  if (clockStyle === 'ring') {
    return (
      <div className="relative flex items-center justify-center size-64 mb-6 shrink-0 focus-timer-shell">
        <div
          className="focus-timer-face absolute inset-0 rounded-full border transition-colors"
          style={{ backgroundColor: cardBg, borderColor }}
        />

        <svg className="relative w-full h-full -rotate-90 p-4" viewBox="0 0 100 100">
          <defs>
            <linearGradient id={arcGradientId} gradientUnits="userSpaceOnUse" x1="6" y1="6" x2="94" y2="94">
              <stop offset="0%" stopColor={arcSoft} />
              <stop offset="55%" stopColor={colorTheme.primary} />
              <stop offset="100%" stopColor={colorTheme.primary} />
            </linearGradient>
          </defs>

          <g className="focus-timer-ticks">{ticks}</g>

          {/* Track: the full circle the arc will eventually fill. Kept thin and
              faint so the only thing that reads as "moving" is real progress. */}
          <circle
            style={{ color: borderColor }}
            cx="50"
            cy="50"
            fill="none"
            r={RING_R}
            stroke="currentColor"
            strokeWidth="2"
            opacity="0.55"
          />
          <circle
            className={`focus-timer-arc ${isActive ? 'focus-timer-arc-active' : 'focus-timer-arc-idle'} ${
              isEnding ? 'focus-timer-arc-ending' : ''
            }`}
            cx="50"
            cy="50"
            fill="none"
            r={RING_R}
            stroke={`url(#${arcGradientId})`}
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C - progress}
            strokeLinecap="round"
            strokeWidth="4.5"
          />
          {/* The arc path starts at 3 o'clock in SVG space, so the head dot is anchored
              there too — anchoring it at 12 o'clock would leave it 90° behind the arc. */}
          <g style={{ transformOrigin: '50px 50px', transform: `rotate(${(progress / RING_C) * 360}deg)` }}>
            {/* The pulse animation owns `transform`, so it lives on its own group —
                otherwise it would overwrite the rotation that keeps the dot on the arc head. */}
            <g className={isActive ? 'focus-timer-anchor-active' : ''} style={{ transformOrigin: '95px 50px' }}>
              <circle fill={colorTheme.primary} cx="95" cy="50" r="4.2" />
              <circle fill="#ffffff" cx="95" cy="50" r="1.7" opacity="0.9" />
            </g>
          </g>
        </svg>

        <div className="absolute flex flex-col items-center justify-center inset-0">
          <span
            className={`text-5xl font-light tracking-tighter tabular-nums ${isActive ? 'focus-time-live' : ''}`}
            style={{ color: textColor }}
          >
            {formattedTime}
          </span>
          <span className={`text-xs font-semibold mt-2 px-3 py-1 rounded-full ${colorTheme.bg} text-white`}>
            {mode === 'countup' ? '正计时' : `${Math.round(initialTime / 60)} 分钟`}
          </span>
        </div>
      </div>
    );
  }

  if (clockStyle === 'digital') {
    return (
      <div className="flex flex-col items-center mb-6 shrink-0">
        <div
          className={`focus-timer-face px-8 py-6 rounded-3xl border-2 transition-colors ${
            isActive ? 'focus-digital-live' : ''
          }`}
          style={{ backgroundColor: cardBg, borderColor: colorTheme.primary }}
        >
          <span
            className={`text-6xl font-mono font-bold tracking-widest ${isSciTheme ? colorTheme.glow : ''}`}
            style={{ color: textColor }}
          >
            {formattedTime}
          </span>
        </div>
        <div className="flex items-center gap-3 mt-4">
          <button
            onClick={() => adjustTime(-5)}
            className="focus-card p-2 rounded-full transition-colors border"
            style={{ backgroundColor: cardBg, color: textSecondary, borderColor }}
          >
            <ChevronDown className="w-5 h-5" />
          </button>
          <span className="text-sm" style={{ color: textSecondary }}>
            {Math.round(initialTime / 60)} 分钟
          </span>
          <button
            onClick={() => adjustTime(5)}
            className="focus-card p-2 rounded-full transition-colors border"
            style={{ backgroundColor: cardBg, color: textSecondary, borderColor }}
          >
            <ChevronUp className="w-5 h-5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center mb-6 shrink-0">
      <span
        className={`text-8xl font-extralight tracking-tight tabular-nums ${isSciTheme ? colorTheme.glow : ''} ${
          isActive ? 'focus-time-live' : ''
        }`}
        style={{ color: textColor }}
      >
        {formattedTime}
      </span>
      <div className="w-48 h-1 rounded-full mt-4 overflow-hidden" style={{ backgroundColor: borderColor }}>
        <div
          className={`h-full ${colorTheme.bg} transition-all duration-1000`}
          style={{ width: `${(progress / RING_C) * 100}%` }}
        />
      </div>
    </div>
  );
};
