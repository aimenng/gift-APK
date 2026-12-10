import { Target, Timer, Clock } from 'lucide-react';

// Color themes for the timer - with page background colors
export const COLOR_THEMES = [
  // Nature & Soft tones
  {
    id: 'sage',
    name: '自然绿',
    primary: '#8a9a5b',
    bg: 'bg-[#8a9a5b]',
    ring: 'text-[#8a9a5b]',
    glow: 'drop-shadow-[0_0_15px_rgba(138,154,91,0.7)]',
    pageBg: '#f3f2eb',
    pageBgDark: '#181b16',
  },
  {
    id: 'ocean',
    name: '海洋蓝',
    primary: '#5b8a9a',
    bg: 'bg-[#5b8a9a]',
    ring: 'text-[#5b8a9a]',
    glow: 'drop-shadow-[0_0_15px_rgba(91,138,154,0.7)]',
    pageBg: '#d8e8ec',
    pageBgDark: '#10191d',
  },
  {
    id: 'sunset',
    name: '日落橙',
    primary: '#e89b5f',
    bg: 'bg-[#e89b5f]',
    ring: 'text-[#e89b5f]',
    glow: 'drop-shadow-[0_0_15px_rgba(232,155,95,0.7)]',
    pageBg: '#f5e6d8',
    pageBgDark: '#1d1510',
  },
  {
    id: 'rose',
    name: '玫瑰粉',
    primary: '#e07088',
    bg: 'bg-[#e07088]',
    ring: 'text-[#e07088]',
    glow: 'drop-shadow-[0_0_15px_rgba(224,112,136,0.7)]',
    pageBg: '#f5d8e0',
    pageBgDark: '#1d1015',
  },
  {
    id: 'lavender',
    name: '薰衣紫',
    primary: '#9b8ac7',
    bg: 'bg-[#9b8ac7]',
    ring: 'text-[#9b8ac7]',
    glow: 'drop-shadow-[0_0_15px_rgba(155,138,199,0.7)]',
    pageBg: '#e5ddf5',
    pageBgDark: '#1a171d',
  },

  // Sci-Fi & Neon tones (simplified to 3 for cleaner UI)
  {
    id: 'neon_cyan',
    name: '霓虹青',
    primary: '#00d4ff',
    bg: 'bg-[#00d4ff]',
    ring: 'text-[#00d4ff]',
    glow: 'drop-shadow-[0_0_15px_rgba(0,212,255,0.5)]',
    pageBg: '#0a1a1f',
    pageBgDark: '#050d10',
  },
  {
    id: 'electric',
    name: '电光紫',
    primary: '#a855f7',
    bg: 'bg-[#a855f7]',
    ring: 'text-[#a855f7]',
    glow: 'drop-shadow-[0_0_15px_rgba(168,85,247,0.5)]',
    pageBg: '#150a1f',
    pageBgDark: '#0a0510',
  },
  {
    id: 'matrix',
    name: '矩阵绿',
    primary: '#00ff88',
    bg: 'bg-[#00ff88]',
    ring: 'text-[#00ff88]',
    glow: 'drop-shadow-[0_0_15px_rgba(0,255,136,0.5)]',
    pageBg: '#0a1f12',
    pageBgDark: '#051008',
  },
];

// Clock display styles
export const CLOCK_STYLES = [
  { id: 'ring' as const, name: '圆环', icon: Target },
  { id: 'digital' as const, name: '数字', icon: Timer },
  { id: 'minimal' as const, name: '极简', icon: Clock },
];
