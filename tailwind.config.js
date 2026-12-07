/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  // src/ 下全部 .ts/.tsx 都要扫：类名也以普通字符串存在于 constants 文件里
  // （features/anniversary/constants.ts、features/focus/constants.ts）。
  // android/、dist/、backend/、public/ 没有界面标记，不扫。
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#8a9a5b', // Sage Green
        'primary-dark': '#728961',
        'background-light': '#FFFDD0', // Cream White
        'background-dark': '#1d2210',
        surface: '#ffffff',
        'text-main': '#2c2c2a',
        sage: '#758961',
        'sage-light': '#e3e9de',
        rose: { 50: '#fff1f2', 100: '#ffe4e6', 400: '#fb7185', 500: '#f43f5e' },
        // The theme palette lives in CSS custom properties that flip between :root and
        // .dark, so Tailwind cannot know their values at build time and an opacity
        // modifier on bg-[var(--eye-*)] silently generates nothing. color-mix() defers the
        // blending to the browser instead. index.css already relies on color-mix, so this
        // does not raise the compatibility floor.
        'eye-bg-primary':
          'color-mix(in srgb, var(--eye-bg-primary) calc(<alpha-value> * 100%), transparent)',
        'eye-bg-secondary':
          'color-mix(in srgb, var(--eye-bg-secondary) calc(<alpha-value> * 100%), transparent)',
        'eye-text-primary':
          'color-mix(in srgb, var(--eye-text-primary) calc(<alpha-value> * 100%), transparent)',
        'eye-text-secondary':
          'color-mix(in srgb, var(--eye-text-secondary) calc(<alpha-value> * 100%), transparent)',
        'eye-accent-soft':
          'color-mix(in srgb, var(--eye-accent-soft) calc(<alpha-value> * 100%), transparent)',
        'eye-border': 'color-mix(in srgb, var(--eye-border) calc(<alpha-value> * 100%), transparent)',
      },
      fontFamily: {
        // 只用系统字体栈：中文走 PingFang SC / Microsoft YaHei / Noto Sans CJK，
        // 不再打包任何 webfont（那会让首屏多几百 kB，APK 再多几 MB）。
        sans: ['PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', 'Helvetica Neue', 'Arial', 'sans-serif'],
        display: ['PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', 'sans-serif'],
        handwriting: ['Segoe Script', 'Bradley Hand', 'cursive'],
      },
      spacing: {
        'safe-top': 'env(safe-area-inset-top, 24px)',
        'safe-bottom': 'env(safe-area-inset-bottom, 24px)',
      },
      boxShadow: {
        soft: '0 20px 40px -15px rgba(0, 0, 0, 0.1)',
        card: '0 4px 6px -1px rgba(0, 0, 0, 0.02), 0 2px 4px -1px rgba(0, 0, 0, 0.02)',
        glow: '0 0 20px rgba(138, 154, 91, 0.3)',
        'inner-glow': 'inset 0 2px 10px rgba(138, 154, 91, 0.15)',
      },
      borderRadius: {
        '4xl': '2rem',
      },
    },
  },
  plugins: [],
};
