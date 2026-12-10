import React from 'react';

interface CuteLoadingScreenProps {
  show: boolean;
  text?: string;
}

/* ─── Apple-style loading: clean ring spinner + breathing dots ─── */
const AppleSpinner: React.FC = () => (
  <div className="apple-spinner-wrap">
    {/* Outer glow ring */}
    <div className="apple-spinner-glow" />
    {/* Main spinner ring */}
    <div className="apple-spinner-ring" />
    {/* Inner pulse dot */}
    <div className="apple-spinner-dot" />
  </div>
);

const LOADING_TEXTS = [
  '稍等一下…',
  '正在加载…',
  '就快好了…',
];

export const CuteLoadingScreen: React.FC<CuteLoadingScreenProps> = ({ show, text }) => {
  if (!show) return null;

  const displayText = text || LOADING_TEXTS[Math.floor(Math.random() * LOADING_TEXTS.length)];

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-eye-bg-primary/[0.85] backdrop-blur-xl">
      <div className="apple-loading-card">
        <AppleSpinner />
        <p className="apple-loading-text">{displayText}</p>
      </div>
    </div>
  );
};
