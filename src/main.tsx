import React from 'react';
import ReactDOM from 'react-dom/client';

// 字体只走系统栈（PingFang SC / Noto Sans CJK / Microsoft YaHei）：中文排版更准，
// 也不给首屏塞几百 kB 的 latin 子集。曾经引过 9 个 @fontsource 文件，全仓没有一处
// font-family 用到，已移除。
import App from '@/app/App';
import { initializeTheme } from '@/shared/ui/ThemeToggle';

// 首帧之前把上次选的主题贴到 <html>，否则刷新会先闪一下浅色再变深色。
initializeTheme();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// PWA: register the shell service worker in production builds only. In dev the
// SW would cache stale modules between HMR reloads.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Installability is a progressive enhancement; a failed registration must
      // never break the app.
    });
  });
}