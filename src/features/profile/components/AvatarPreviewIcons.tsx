import React from 'react';

/** 「像素头像」入口卡片上的小灯笼图标（橙）。 */
export const PixelLanPreviewIcon: React.FC = () => (
  <svg viewBox="0 0 44 44" className="w-6 h-6" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="2" y="2" width="40" height="40" rx="12" fill="url(#pixel-card-bg)" />
    <defs>
      <linearGradient id="pixel-card-bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#ffb35a" />
        <stop offset="100%" stopColor="#ff7d25" />
      </linearGradient>
    </defs>
    <g transform="translate(8 8)" fill="#6d3f7d">
      <rect x="7" y="2" width="2" height="2" />
      <rect x="19" y="2" width="2" height="2" />
      <rect x="5" y="4" width="2" height="2" />
      <rect x="9" y="4" width="2" height="2" />
      <rect x="17" y="4" width="2" height="2" />
      <rect x="21" y="4" width="2" height="2" />
      <rect x="3" y="6" width="2" height="2" />
      <rect x="23" y="6" width="2" height="2" />
      <rect x="3" y="8" width="2" height="2" />
      <rect x="23" y="8" width="2" height="2" />
      <rect x="5" y="10" width="2" height="2" />
      <rect x="9" y="10" width="2" height="2" />
      <rect x="17" y="10" width="2" height="2" />
      <rect x="21" y="10" width="2" height="2" />
      <rect x="7" y="12" width="2" height="2" />
      <rect x="19" y="12" width="2" height="2" />
      <rect x="9" y="14" width="10" height="2" />
      <rect x="11" y="16" width="6" height="2" />
      <rect x="11" y="8" width="2" height="2" fill="#ffffff" />
      <rect x="15" y="8" width="2" height="2" fill="#ffffff" />
    </g>
  </svg>
);

/** 「动画头像」入口卡片上的小灯笼图标（青）。 */
export const AnimatedLanPreviewIcon: React.FC = () => (
  <svg viewBox="0 0 44 44" className="w-6 h-6" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <rect x="2" y="2" width="40" height="40" rx="12" fill="url(#animated-card-bg)" />
    <defs>
      <linearGradient id="animated-card-bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#34d7df" />
        <stop offset="100%" stopColor="#0aa7af" />
      </linearGradient>
    </defs>
    <circle cx="22" cy="21" r="9.5" fill="#ffe3c9" />
    <path d="M12.5 20.2C12.5 13.6 17.5 10 22 10c4.7 0 9.5 3.6 9.5 10.1c-2.4-2.6-6-4.2-9.5-4.2c-3.5 0-7.1 1.6-9.5 4.3Z" fill="#2f4f77" />
    <circle cx="18.8" cy="21.2" r="1.1" fill="#2f4f77" />
    <circle cx="25.2" cy="21.2" r="1.1" fill="#2f4f77" />
    <path d="M18 25.1c1.2 1.5 2.3 2.2 4 2.2c1.8 0 2.9-0.7 4.1-2.2" stroke="#d17886" strokeWidth="1.4" strokeLinecap="round" fill="none" />
    <path d="M13.4 29.8c1.9-2.2 4.9-3.7 8.6-3.7s6.7 1.5 8.6 3.7" stroke="#ffffff" strokeOpacity="0.72" strokeWidth="2" strokeLinecap="round" />
  </svg>
);
