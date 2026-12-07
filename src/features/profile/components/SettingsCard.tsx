import React from 'react';

export interface SettingsCardProps {
  icon: React.ReactNode;
  gradient: string;
  title: string;
  subtitle: string;
  dot?: boolean;
  onClick?: () => void;
}

/** 「我的」页里统一的设置入口卡片：渐变图标 + 标题 + 一行说明 + 可选小红点。 */
export const SettingsCard: React.FC<SettingsCardProps> = ({
  icon,
  gradient,
  title,
  subtitle,
  dot = false,
  onClick,
}) => (
  <button
    onClick={onClick}
    className="relative w-full min-h-[126px] rounded-2xl bg-[var(--eye-bg-secondary)] p-4 text-left shadow-sm border border-[var(--eye-border)] transition-all hover:-translate-y-0.5 hover:shadow-soft active:scale-[0.99] flex flex-col"
  >
    {dot && <span className="absolute top-3 right-3 size-2 rounded-full bg-red-500 animate-pulse" />}

    <div className={`mb-3 size-11 rounded-2xl bg-gradient-to-br ${gradient} flex items-center justify-center text-white shadow-md shrink-0`}>
      {icon}
    </div>

    <p className="text-[var(--eye-text-primary)] text-base font-bold leading-tight break-words">
      {title}
    </p>
    <p className="text-[var(--eye-text-secondary)] text-xs mt-1 leading-tight truncate">
      {subtitle}
    </p>
  </button>
);
