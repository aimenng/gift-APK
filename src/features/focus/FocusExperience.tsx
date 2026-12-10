import React, { useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Minus,
  Pause,
  Play,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import { COLOR_THEMES } from '@/features/focus/constants';
import { TimerDisplay } from '@/features/focus/TimerDisplay';
import { SettingsPanel } from '@/features/focus/SettingsPanel';
import type { CloudFocusTimerState } from '@/features/focus/focusTimerStateCache';

type TimerMode = 'countdown' | 'countup';
type ClockStyle = 'ring' | 'digital' | 'minimal';

interface FocusStats {
  todayFocusTime: number;
  todaySessions: number;
  streak: number;
  totalSessions: number;
}

interface FocusExperienceProps {
  currentBg: string;
  textColor: string;
  textSecondary: string;
  cardBg: string;
  borderColor: string;
  isSciTheme: boolean;
  colorTheme: (typeof COLOR_THEMES)[number];
  timerState: CloudFocusTimerState;
  formattedTime: string;
  progress: number;
  clockStyle: ClockStyle;
  stats: FocusStats;
  statsLoading: boolean;
  statsError: string;
  timerStateError: string;
  timerStateLoading: boolean;
  showSettings: boolean;
  showTimePicker: boolean;
  showCelebrate: boolean;
  completedMinutes: number;
  onSwitchMode: (mode: TimerMode) => Promise<void>;
  onToggleTimer: () => Promise<void>;
  onResetTimer: () => Promise<void>;
  onTimeChange: (minutes: number) => Promise<void>;
  onAdjustTime: (delta: number) => Promise<void>;
  onClockStyleChange: (style: ClockStyle) => void;
  onColorThemeChange: (theme: (typeof COLOR_THEMES)[number]) => void;
  onShowSettingsChange: (open: boolean) => void;
  onShowTimePickerChange: (open: boolean) => void;
}

const PRESET_MINUTES = [15, 25, 45, 60, 90];

export const FocusExperience: React.FC<FocusExperienceProps> = ({
  currentBg,
  textColor,
  textSecondary,
  cardBg,
  borderColor,
  isSciTheme,
  colorTheme,
  timerState,
  formattedTime,
  progress,
  clockStyle,
  stats,
  statsLoading,
  statsError,
  timerStateError,
  timerStateLoading,
  showSettings,
  showTimePicker,
  showCelebrate,
  completedMinutes,
  onSwitchMode,
  onToggleTimer,
  onResetTimer,
  onTimeChange,
  onAdjustTime,
  onClockStyleChange,
  onColorThemeChange,
  onShowSettingsChange,
  onShowTimePickerChange,
}) => {
  const [showStopConfirm, setShowStopConfirm] = useState(false);
  const isActive = timerState.isActive;
  const isCountdown = timerState.mode === 'countdown';
  const selectedMinutes = Math.round(timerState.initialSeconds / 60);
  const hasProgress = isCountdown
    ? timerState.currentSeconds !== timerState.initialSeconds
    : timerState.currentSeconds > 0;
  const statusText = isActive
    ? isCountdown
      ? '保持专注，慢慢来'
      : '专注正在进行'
    : hasProgress
      ? '暂停一下，也可以随时继续'
      : '留一段时间，只做一件事';

  const selectMinutes = async (minutes: number) => {
    await onTimeChange(minutes);
    onShowTimePickerChange(false);
  };

  const confirmReset = async () => {
    setShowStopConfirm(false);
    await onResetTimer();
  };

  return (
    <div
      className="flex h-full w-full flex-col transition-colors duration-500"
      style={{ backgroundColor: currentBg, color: textColor, '--focus-accent': colorTheme.primary } as React.CSSProperties}
    >
      <header className="z-10 flex shrink-0 items-center justify-between px-4 pb-2 pt-safe-top">
        <div className="size-11" aria-hidden="true" />
        <h2 className="flex-1 text-center text-[17px] font-semibold tracking-tight" style={{ color: textColor }}>
          专注
        </h2>
        <button
          type="button"
          aria-label="专注设置"
          onClick={() => onShowSettingsChange(true)}
          className="flex size-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-black/5 active:scale-95 dark:hover:bg-white/10"
          style={{ color: textSecondary }}
        >
          <Settings className="w-5 h-5" strokeWidth={1.8} />
        </button>
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 hide-scrollbar">
        <section className="flex min-h-[430px] flex-1 flex-col items-center justify-center py-5">
          <button
            type="button"
            onClick={() => void onSwitchMode(isCountdown ? 'countup' : 'countdown')}
            disabled={isActive}
            className="mb-7 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors hover:bg-black/[0.04] disabled:cursor-default disabled:opacity-60 dark:hover:bg-white/[0.06]"
            style={{ color: textSecondary }}
            aria-label={`当前为${isCountdown ? '倒计时' : '正计时'}，点击切换`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.8} />
            {isCountdown ? '倒计时' : '正计时'}
          </button>

          <p className="mb-5 text-[14px] font-normal tracking-tight" style={{ color: textSecondary }}>
            {statusText}
          </p>

          <TimerDisplay
            clockStyle={clockStyle}
            mode={timerState.mode}
            formattedTime={formattedTime}
            progress={progress}
            initialTime={timerState.initialSeconds}
            isActive={isActive}
            isSciTheme={isSciTheme}
            colorTheme={colorTheme}
            cardBg={cardBg}
            borderColor={borderColor}
            textColor={textColor}
            textSecondary={textSecondary}
          />

          <button
            type="button"
            onClick={() => onShowTimePickerChange(true)}
            disabled={isActive || !isCountdown}
            className="mt-6 flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-medium transition-colors hover:bg-black/[0.04] disabled:cursor-default disabled:opacity-0 dark:hover:bg-white/[0.06]"
            style={{ color: textSecondary }}
            aria-label="调整专注时长"
          >
            {selectedMinutes} 分钟
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          <div className="mt-7 flex w-full max-w-[290px] flex-col items-center">
            <button
              type="button"
              onClick={() => void onToggleTimer()}
              disabled={timerStateLoading}
              className={`flex h-14 w-full items-center justify-center gap-2 rounded-full ${colorTheme.bg} text-[17px] font-semibold text-white shadow-[0_8px_24px_rgba(80,90,60,0.16)] transition-all duration-200 active:scale-[0.98] disabled:opacity-60`}
            >
              {isActive ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
              {isActive ? '暂停' : hasProgress ? '继续专注' : '开始专注'}
            </button>

            <div className="mt-3 flex h-9 items-center justify-center">
              {(isActive || hasProgress) && (
                <button
                  type="button"
                  onClick={() => setShowStopConfirm(true)}
                  className="rounded-full px-4 py-2 text-[13px] font-medium transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  style={{ color: textSecondary }}
                >
                  结束
                </button>
              )}
            </div>
          </div>
        </section>

        <footer className="shrink-0 pb-28 pt-2 text-center">
          <p className="text-[13px] tabular-nums" style={{ color: textSecondary }}>
            {statsLoading
              ? '正在同步今日记录'
              : `今天 ${stats.todayFocusTime} 分钟 · ${stats.todaySessions} 次专注`}
          </p>
          {(timerStateError || statsError) && (
            <p className="mx-auto mt-2 max-w-xs text-[11px] leading-relaxed text-amber-700 dark:text-amber-300" role="status">
              {timerStateError || statsError}
            </p>
          )}
        </footer>
      </main>

      {showTimePicker && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/25 backdrop-blur-[3px] animate-fade-in"
          onClick={() => onShowTimePickerChange(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label="选择专注时长"
            className="w-full max-w-md rounded-t-[28px] border border-[var(--eye-border)] bg-[var(--eye-bg-primary)] px-5 pb-8 pt-4 shadow-2xl animate-slide-up"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-[var(--eye-border)]" />
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-[var(--eye-text-primary)]">专注时长</h3>
                <p className="mt-1 text-xs text-[var(--eye-text-secondary)]">25 分钟，是很好的开始</p>
              </div>
              <button
                type="button"
                aria-label="关闭时长选择"
                onClick={() => onShowTimePickerChange(false)}
                className="flex size-9 items-center justify-center rounded-full text-[var(--eye-text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {PRESET_MINUTES.map((minutes) => (
                <button
                  key={minutes}
                  type="button"
                  onClick={() => void selectMinutes(minutes)}
                  className={`flex h-12 items-center justify-center rounded-2xl text-sm font-semibold transition-all active:scale-95 ${
                    selectedMinutes === minutes
                      ? `${colorTheme.bg} text-white`
                      : 'bg-[var(--eye-bg-secondary)] text-[var(--eye-text-primary)]'
                  }`}
                >
                  {minutes}
                </button>
              ))}
            </div>

            <div className="mt-5 flex items-center justify-between rounded-2xl bg-[var(--eye-bg-secondary)] p-3">
              <button
                type="button"
                aria-label="减少五分钟"
                onClick={() => void onAdjustTime(-5)}
                className="flex size-10 items-center justify-center rounded-xl bg-[var(--eye-bg-primary)] text-[var(--eye-text-primary)] active:scale-95"
              >
                <Minus className="w-4 h-4" />
              </button>
              <div className="text-center">
                <p className="text-2xl font-semibold tabular-nums text-[var(--eye-text-primary)]">{selectedMinutes}</p>
                <p className="text-[11px] text-[var(--eye-text-secondary)]">分钟</p>
              </div>
              <button
                type="button"
                aria-label="增加五分钟"
                onClick={() => void onAdjustTime(5)}
                className="flex size-10 items-center justify-center rounded-xl bg-[var(--eye-bg-primary)] text-[var(--eye-text-primary)] active:scale-95"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </section>
        </div>
      )}

      {showStopConfirm && (
        <div
          className="fixed inset-0 z-[75] flex items-end justify-center bg-black/25 backdrop-blur-[3px] animate-fade-in"
          onClick={() => setShowStopConfirm(false)}
        >
          <section
            role="alertdialog"
            aria-modal="true"
            aria-label="结束这次专注"
            className="w-full max-w-md rounded-t-[28px] border border-[var(--eye-border)] bg-[var(--eye-bg-primary)] px-5 pb-8 pt-6 shadow-2xl animate-slide-up"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="text-center text-lg font-semibold text-[var(--eye-text-primary)]">结束这次专注？</h3>
            <p className="mx-auto mt-2 max-w-xs text-center text-sm leading-relaxed text-[var(--eye-text-secondary)]">
              未完成的计时不会计入专注统计，你可以稍后重新开始。
            </p>
            <button
              type="button"
              onClick={() => setShowStopConfirm(false)}
              className={`mt-6 h-12 w-full rounded-2xl ${colorTheme.bg} font-semibold text-white active:scale-[0.98]`}
            >
              继续专注
            </button>
            <button
              type="button"
              onClick={() => void confirmReset()}
              className="mt-2 h-11 w-full rounded-2xl text-sm font-medium text-red-500 transition-colors hover:bg-red-500/10"
            >
              结束并重新计时
            </button>
          </section>
        </div>
      )}

      {showSettings && (
        <SettingsPanel
          clockStyle={clockStyle}
          setClockStyle={onClockStyleChange}
          colorTheme={colorTheme}
          setColorTheme={onColorThemeChange}
          cardBg={cardBg}
          borderColor={borderColor}
          textColor={textColor}
          textSecondary={textSecondary}
          onClose={() => onShowSettingsChange(false)}
        />
      )}

      {showCelebrate && (
        <div className="pointer-events-none fixed inset-0 z-[80] flex items-center justify-center bg-black/15 backdrop-blur-[2px] animate-fade-in">
          <div className="flex flex-col items-center rounded-[28px] border border-white/40 bg-[var(--eye-bg-primary)] px-10 py-8 shadow-2xl animate-slide-up">
            <div className={`flex size-12 items-center justify-center rounded-full ${colorTheme.bg} text-white`}>
              <Check className="w-6 h-6" strokeWidth={2.5} />
            </div>
            <p className="mt-4 text-xl font-semibold text-[var(--eye-text-primary)]">完成 {completedMinutes} 分钟</p>
            <p className="mt-1 text-sm text-[var(--eye-text-secondary)]">辛苦了，休息一下吧</p>
          </div>
        </div>
      )}
    </div>
  );
};
