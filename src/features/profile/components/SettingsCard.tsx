import React from 'react';

export interface SettingsCardProps {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  dot?: boolean;
  onClick?: () => void;
}

/** 「我的」页里统一的设置入口卡片：中性色 + 标题 + 一行说明 + 可选未读圆点。 */
export const SettingsCard: React.FC<SettingsCardProps> = ({
  icon,
  title,
  subtitle,
  dot = false,
  onClick,
}) => (
  <button
    onClick={onClick}
    className="v2-card v2-card-interactive relative flex min-h-[126px] w-full flex-col p-4 text-left"
  >
    {dot && (
      <span
        className="absolute right-3 top-3 size-2 rounded-[var(--r-full)]"
        style={{ background: 'var(--amber)' }}
      />
    )}

    <span className="mb-3 flex size-11 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--sage-50)] text-[var(--sage-500)]">
      {icon}
    </span>

    <p className="v2-subtitle break-words">{title}</p>
    <p className="v2-caption mt-1 truncate">{subtitle}</p>
  </button>
);
