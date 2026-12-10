import React from 'react';
import { Check, Circle, Clock3, Scan, X } from 'lucide-react';
import { COLOR_THEMES, CLOCK_STYLES } from '@/features/focus/constants';

interface SettingsPanelProps {
  clockStyle: 'ring' | 'digital' | 'minimal';
  setClockStyle: (style: 'ring' | 'digital' | 'minimal') => void;
  colorTheme: (typeof COLOR_THEMES)[number];
  setColorTheme: (theme: (typeof COLOR_THEMES)[number]) => void;
  cardBg: string;
  borderColor: string;
  textColor: string;
  textSecondary: string;
  onClose: () => void;
}

const STYLE_ICONS = {
  ring: Circle,
  digital: Clock3,
  minimal: Scan,
};

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  clockStyle,
  setClockStyle,
  colorTheme,
  setColorTheme,
  onClose,
}) => {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/25 backdrop-blur-[3px] animate-fade-in"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="专注设置"
        className="w-full max-w-md rounded-t-[28px] border border-[var(--eye-border)] bg-[var(--eye-bg-primary)] px-5 pb-8 pt-4 shadow-2xl animate-slide-up"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-[var(--eye-border)]" />
        <div className="mb-6 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-[var(--eye-text-primary)]">专注设置</h3>
          <button
            type="button"
            aria-label="关闭专注设置"
            onClick={onClose}
            className="flex size-9 items-center justify-center rounded-full text-[var(--eye-text-secondary)] transition-colors hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <h4 className="mb-3 text-[13px] font-medium text-[var(--eye-text-secondary)]">表盘样式</h4>
        <div className="grid grid-cols-3 gap-2">
          {CLOCK_STYLES.map((style) => {
            const Icon = STYLE_ICONS[style.id];
            const selected = clockStyle === style.id;
            return (
              <button
                key={style.id}
                type="button"
                onClick={() => setClockStyle(style.id)}
                aria-pressed={selected}
                className={`flex h-[74px] flex-col items-center justify-center gap-2 rounded-2xl border text-[13px] font-medium transition-all active:scale-[0.97] ${
                  selected
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-[var(--eye-border)] bg-[var(--eye-bg-secondary)] text-[var(--eye-text-secondary)]'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={1.7} />
                {style.name}
              </button>
            );
          })}
        </div>

        <h4 className="mb-3 mt-7 text-[13px] font-medium text-[var(--eye-text-secondary)]">主题色</h4>
        <div className="flex items-center justify-between rounded-2xl bg-[var(--eye-bg-secondary)] px-5 py-4">
          {COLOR_THEMES.slice(0, 5).map((theme) => {
            const selected = colorTheme.id === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                aria-label={`使用${theme.name}主题`}
                aria-pressed={selected}
                onClick={() => setColorTheme(theme)}
                className={`relative flex size-9 items-center justify-center rounded-full ${theme.bg} transition-transform active:scale-90 ${
                  selected ? 'ring-2 ring-[var(--eye-text-primary)] ring-offset-2 ring-offset-[var(--eye-bg-secondary)]' : ''
                }`}
              >
                {selected && <Check className="w-4 h-4 text-white drop-shadow" strokeWidth={2.5} />}
              </button>
            );
          })}
        </div>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-[var(--eye-text-secondary)]">
          主题只改变专注页，不影响其他页面
        </p>
      </section>
    </div>
  );
};
