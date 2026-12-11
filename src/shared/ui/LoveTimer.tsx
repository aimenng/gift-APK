import React, { useState, useEffect } from 'react';
import dayjs from 'dayjs';
import { getNow } from '@/shared/utils/timeService';

interface LoveTimerProps {
    startDate: string;
    size?: 'normal' | 'small';
}

interface TimeLeft {
    years: number;
    days: number;
    hours: number;
    minutes: number;
    seconds: number;
}

/**
 * Calendar-accurate year/day breakdown.
 * Instead of dividing by 365.25 ms (which drifts on leap years and DST),
 * we use dayjs to compute whole calendar years from the start date,
 * then compute the remaining days/hours/minutes/seconds from the
 * most recent anniversary.
 */
const computeTimeLeft = (startDate: string): TimeLeft => {
  const start = dayjs(startDate).startOf('day');
  const now = getNow();

  if (now.isBefore(start)) {
    return { years: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }

  // Whole calendar years elapsed (no plugin needed — pure dayjs comparison)
  let years = 0;
  let anniversary = start;
  while (true) {
    const next = anniversary.add(1, 'year');
    if (next.isAfter(now, 'day')) break;
    anniversary = next;
    years += 1;
  }

  // Remaining days from the most recent anniversary to today
  const days = now.diff(anniversary.startOf('day'), 'day');

  // Time-of-day breakdown
  const startOfToday = now.startOf('day');
  const hours = now.diff(startOfToday, 'hour') % 24;
  const minutes = now.diff(startOfToday, 'minute') % 60;
  const seconds = now.diff(startOfToday, 'second') % 60;

  return { years, days, hours, minutes, seconds };
};

export const LoveTimer: React.FC<LoveTimerProps> = ({ startDate, size = 'normal' }) => {
    const [timeLeft, setTimeLeft] = useState<TimeLeft>({ years: 0, days: 0, hours: 0, minutes: 0, seconds: 0 });

    useEffect(() => {
        const update = () => setTimeLeft(computeTimeLeft(startDate));
        update();
        const timer = setInterval(update, 1000);

        return () => clearInterval(timer);
    }, [startDate]);

    const isSmall = size === 'small';

    return (
        <div className="w-full">
            <div className={`relative ${isSmall ? 'p-2' : 'p-4'} rounded-[var(--r-md)] overflow-hidden`}>
                {/* Gradient border effect */}
                <div className="absolute inset-0 rounded-[var(--r-md)] bg-gradient-to-br from-primary/20 via-sage/10 to-primary/20 animate-gradient"></div>
                <div className="absolute inset-[1px] rounded-[var(--r-md)] bg-white/40 dark:bg-black/40 backdrop-blur-md"></div>
                
                <div className={`relative grid ${isSmall ? 'grid-cols-5 gap-1' : 'grid-cols-5 gap-2'}`}>
                    <TimeUnit value={timeLeft.years} label="年" isSmall={isSmall} />
                    <TimeUnit value={timeLeft.days} label="天" isSmall={isSmall} />
                    <TimeUnit value={timeLeft.hours} label="时" isSmall={isSmall} />
                    <TimeUnit value={timeLeft.minutes} label="分" isSmall={isSmall} />
                    <TimeUnit value={timeLeft.seconds} label="秒" isSmall={isSmall} />
                </div>
            </div>
        </div>
    );
};

const TimeUnit: React.FC<{ value: number; label: string; isSmall?: boolean }> = ({ value, label, isSmall }) => {
    return (
        <div className="flex flex-col items-center justify-center">
            <div className={`relative ${isSmall ? 'h-9 min-w-[2.5rem] w-full' : 'h-14 min-w-[3.5rem] w-full'} flex items-center justify-center overflow-hidden rounded-[var(--r-sm)] bg-white/50 dark:bg-white/5 shadow-sm`}>
                {/* `key` remounts the span on every change, which restarts the tick animation.
                    No extra flip state: gating the class behind a timer used to cut the
                    animation off mid-flight and snap the digit into place. */}
                <span
                    key={value}
                    className={`${isSmall ? 'text-xl' : 'text-3xl'} font-bold font-display tabular-nums love-timer-tick`}
                    style={{ color: 'var(--sage-500)' }}
                >
                    {String(value).padStart(2, '0')}
                </span>
            </div>
            <span className={`${isSmall ? 'text-[9px] mt-0.5' : 'text-[11px] mt-1'} font-semibold text-sage/70 uppercase tracking-widest`}>{label}</span>
        </div>
    );
};
