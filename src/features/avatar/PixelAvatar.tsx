import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';

interface PixelAvatarShowcaseProps {
  isOpen: boolean;
  onClose: () => void;
}

interface PixelAvatarDefinition {
  id: string;
  name: string;
  subtitle: string;
  accent: string;
  palette: Record<string, string>;
  frames: string[][];
  features: string[];
}

/* ────────────────────────────────────────────────────────────
   Pixel-Art Avatar Definitions — 小兰 · 兰兰情侣特典
   16 × 28 pixel grid, two-frame walk-cycle for each pose.

   Avatar 1 — 像素小兰 原版 (真人, 抱臂, 深棕鞋)
   Avatar 2 — 像素小兰·玩偶 (3D 公仔, 大头, 白鞋)
   Avatar 3 — 像素小兰·旅行 (休闲装, 行李箱)
   Avatar 4 — 像素小兰·冬装 (红色冬装, 毛线帽)
   Avatar 5 — 像素小兰·酷盖 (黑白潮服, 手扶墨镜)
   ──────────────────────────────────────────────────────────── */

const AVATARS: PixelAvatarDefinition[] = [
  /* ────────────── Avatar 1: 原版（真人照片） ────────────── */
  {
    id: 'xiaolan',
    name: '像素小兰',
    subtitle: '原版形象 · 抱臂站姿',
    accent: 'from-[#4a2a1a] to-[#6b3f2a]',
    palette: {
      H: '#3d2314', // hair dark brown
      h: '#6b3f2a', // hair highlight
      S: '#f5d5b8', // skin warm
      s: '#e0b090', // skin shadow
      G: '#1a1a1a', // glasses frame
      g: '#4a6a8a', // lens reflection
      W: '#faf6f0', // white jacket
      w: '#e8e0d5', // jacket shadow
      B: '#2a2a30', // black bag/strap
      b: '#5090c0', // blue patch
      o: '#f09050', // orange patch
      y: '#f0c850', // yellow patch
      P: '#f5f0e5', // cream pants
      p: '#e5ddd0', // pants fold
      K: '#5a4030', // dark brown shoes
      L: '#e09098', // lips
      E: '#2a1a10', // eyes
      e: '#ffffff', // eye sparkle
      r: '#f0a0a0', // blush
      n: '#e8c0a0', // nose
    },
    frames: [
      // Frame A — 抱臂站立，精致五官
      [
        '......HHHHHH......',
        '.....HHHHHHHH.....',
        '....HHhHHHHhHH....',
        '...HHHHHHHHHHHH...',
        '...HHSSSSSSSSHH...',
        '..HHSSSSSSSSSSHH..',
        '..HHSsSSSSSSsSHH..',
        '..HHSGGSSSSGGSHH..',
        '.HHSGGgGSSGGgGSHH.',
        '.HHSGGgGSSGGgGSHH.',
        '..HHSSSSnnSSSSHH..',
        '..HHSSSnSSnSSSHH..',
        '..hHSSSSLLSSSShH..',
        '...HHSSSSSSSSHH...',
        '...HHHSSSSSSHHH...',
        '....HHSSSSSSHH....',
        '....HHHSSSSHHH....',
        '...HHWWWWWWWWHH...',
        '..HHWwWWWWWWwWHH..',
        '.HHWWbWWWWWWbWWHH.',
        '.HHWWoWWWWWWoWWHH.',
        '.HHWwWWWWWWWWwWHH.',
        '.HHWSSSSSSSSSSWHH.',
        '..hHSSSSSSSSSShH..',
        '...WWSBBBBsSWWW...',
        '....WWBBBBWWWW....',
        '....WWWWWWWWWW....',
        '....PPPPPPPPPP....',
        '...PPPpPPPPpPPP...',
        '...PPPpPPPPpPPP...',
        '...PPPPPPPPPPPP...',
        '...PPPPPPPPPPPP...',
        '....PPPPPPPPPP....',
        '....PPPP..PPPP....',
        '....PPPP..PPPP....',
        '...KKKKK..KKKKK...',
        '...KKKKK..KKKKK...',
      ],
      // Frame B — 微风拂发，眨眼
      [
        '......HHHHHH......',
        '.....HHHHHHHH.....',
        '....HHhHHHHhHH....',
        '...HHHHHHHHHHHH...',
        '...HHSSSSSSSSHH...',
        '..HHSSSSSSSSSSHH..',
        '..HHSsSSSSSSsSHH..',
        '..HHSGGSSSSGGSHH..',
        '.HHSGGgGSSGGgGSHH.',
        '.HHSGGgGSSGGgGSHH.',
        '..HHSSSSnnSSSSHH..',
        '..HHSSSnSSnSSSHH..',
        '..hHSSSSLLSSSShH..',
        '...HHSSSSSSSSHH...',
        '...HHHSSSSSSHHH...',
        '....HHSSSSSSHH....',
        '....HHHSSSSHHH....',
        '...HHWWWWWWWWHH...',
        '..HHWwWWWWWWwWHH..',
        '.HHWWbWWWWWWbWWHH.',
        '.HHWWoWWWWWWoWWHH.',
        '.HHWwWWWWWWWWwWHH.',
        '.HHWSSSSSSSSSSWHH.',
        '..hHSSSSSSSSSShH..',
        '...WWSBBBBsSWWW...',
        '....WWBBBBWWWW....',
        '....WWWWWWWWWW....',
        '....PPPPPPPPPP....',
        '...PPPpPPPPpPPP...',
        '...PPPpPPPPpPPP...',
        '...PPPPPPPPPPPP...',
        '...PPPPPPPPPPPP...',
        '....PPPPPPPPPP....',
        '....PPPP..PPPP....',
        '....PPPP..PPPP....',
        '...KKKKK..KKKKK...',
        '...KKKKK..KKKKK...',
      ],
    ],
    features: ['棕色波浪长发', '黑色圆框墨镜', '白色印花夹克', '抱臂站姿', '米色阔腿裤', '深棕色鞋'],
  },

  /* ────────────── Avatar 2: 玩偶版（3D 公仔，大头） ────────────── */
  {
    id: 'xiaolan-doll',
    name: '像素小兰·玩偶',
    subtitle: '3D 公仔 · 大头萌化',
    accent: 'from-[#7a3a2a] to-[#b86a5a]',
    palette: {
      H: '#4a2515',
      h: '#7a4530',
      S: '#f5d5b8',
      s: '#e0b090',
      G: '#1a1a1a',
      g: '#4a6a8a',
      W: '#faf6f0',
      w: '#e8e0d5',
      B: '#2a2a30',
      b: '#5090c0',
      o: '#f09050',
      y: '#f0c850',
      P: '#f5f0e5',
      p: '#e5ddd0',
      K: '#ffffff',
      k: '#e0dcd5',
      L: '#e09098',
      E: '#2a1a10',
      e: '#ffffff',
      r: '#f0a0a0',
      n: '#e8c0a0',
    },
    frames: [
      // Frame A — 大头娃娃，可爱歪头
      [
        '.....HHHHHHHH.....',
        '....HHHHHHHHHH....',
        '...HHHHHHHHHHHH...',
        '..HHhHHHHHHHHhHH..',
        '..HHSSSSSSSSSSHH..',
        '.HHSSSSSSSSSSSSHH.',
        '.HHSsSSSSSSSSsSHH.',
        '.HHSGGSSSSSSGGSHH.',
        'HHSGGgGSSSSGGgGSHH',
        'HHSGGgGSSSSGGgGSHH',
        '.HHSSSSnnnnSSSSHH.',
        '.HHSSSSnSSnSSSSHH.',
        '.HHSSSSSLLSSSSSHH.',
        '.HHSSSSSSSSSSSSHH.',
        '..HHSSSSSSSSSSHH..',
        '...HHSSSSSSSSHH...',
        '....HHHHSSHHHH....',
        '.....WWWWWWWW.....',
        '....WWWWWWWWWW....',
        '...WWbWWWWWWbWW...',
        '...WWoWWWWWWoWW...',
        '...WWWWWWWWWWWW...',
        '...WSSSSSSSSSSW...',
        '....SSSSSSSSSS....',
        '....WBBBBBBBW.....',
        '.....WWWWWWWW.....',
        '.....PPPPPPPP.....',
        '....PPPPPPPPPP....',
        '....PPPPPPPPPP....',
        '....PPPPPPPPPP....',
        '.....PPP..PPP.....',
        '.....PPP..PPP.....',
        '.....PPP..PPP.....',
        '....KKKK..KKKK....',
        '....KKKK..KKKK....',
        '....kkkk..kkkk....',
      ],
      // Frame B — 眨眼
      [
        '.....HHHHHHHH.....',
        '....HHHHHHHHHH....',
        '...HHHHHHHHHHHH...',
        '..HHhHHHHHHHHhHH..',
        '..HHSSSSSSSSSSHH..',
        '.HHSSSSSSSSSSSSHH.',
        '.HHSsSSSSSSSSsSHH.',
        '.HHSGGSSSSSSGGSHH.',
        'HHSGGgGSSSSGGgGSHH',
        'HHSGGgGSSSSGGgGSHH',
        '.HHSSSSnnnnSSSSHH.',
        '.HHSSSSnSSnSSSSHH.',
        '.HHSSSSSLLSSSSSHH.',
        '.HHSSSSSSSSSSSSHH.',
        '..HHSSSSSSSSSSHH..',
        '...HHSSSSSSSSHH...',
        '....HHHHSSHHHH....',
        '.....WWWWWWWW.....',
        '....WWWWWWWWWW....',
        '...WWbWWWWWWbWW...',
        '...WWoWWWWWWoWW...',
        '...WWWWWWWWWWWW...',
        '...WSSSSSSSSSSW...',
        '....SSSSSSSSSS....',
        '....WBBBBBBBW.....',
        '.....WWWWWWWW.....',
        '.....PPPPPPPP.....',
        '....PPPPPPPPPP....',
        '....PPPPPPPPPP....',
        '....PPPPPPPPPP....',
        '.....PPP..PPP.....',
        '.....PPP..PPP.....',
        '.....PPP..PPP.....',
        '....KKKK..KKKK....',
        '....KKKK..KKKK....',
        '....kkkk..kkkk....',
      ],
    ],
    features: ['3D 公仔大头比例', '同款棕发', '圆框墨镜', '白色夹克', '白色板鞋'],
  },

  /* ────────────── Avatar 3: 旅行版（休闲装 + 行李箱） ────────────── */
  {
    id: 'xiaolan-travel',
    name: '像素小兰·旅行',
    subtitle: '休闲装扮 · 行李箱',
    accent: 'from-[#3a2a1a] to-[#6b5a3a]',
    palette: {
      H: '#3d2314',
      h: '#6b3f2a',
      S: '#f5d5b8',
      s: '#e0b090',
      G: '#1a1a1a',
      g: '#4a6a8a',
      W: '#faf6f0',
      w: '#e8e0d5',
      B: '#2a2a30',
      b: '#5090c0',
      o: '#f09050',
      y: '#f0c850',
      P: '#3a3a4a',
      p: '#2a2a35',
      K: '#f5f5f5',
      L: '#e09098',
      T: '#8a5a3a',
      t: '#6b3f2a',
      R: '#e06060',
      r: '#f0a0a0',
      E: '#2a1a10',
      e: '#ffffff',
      n: '#e8c0a0',
    },
    frames: [
      // Frame A — 拖行李箱
      [
        '......HHHHHH......',
        '.....HHHHHHHH.....',
        '....HHhHHHHhHH....',
        '...HHHHHHHHHHHH...',
        '...HHSSSSSSSSHH...',
        '..HHSSSSSSSSSSHH..',
        '..HHSsSSSSSSsSHH..',
        '..HHSGGSSSSGGSHH..',
        '.HHSGGgGSSGGgGSHH.',
        '.HHSGGgGSSGGgGSHH.',
        '..HHSSSSnnSSSSHH..',
        '..HHSSSnSSnSSSHH..',
        '..hHSSSSLLSSSShH..',
        '...HHSSSSSSSSHH...',
        '...HHHSSSSSSHHH...',
        '....HHSSSSSSHH....',
        '....HHHSSSSHHH....',
        '...HHWWWWWWWWHH...',
        '..HHWwWWWWWWwWHH..',
        '.HHWWbWWWWWWbWWHH.',
        '.HHWWoWWWWWWoWWHH.',
        '.HHWwWWWWWWWWwWHH.',
        '.HHWSSSSSSSSSSWHH.',
        '..hHSSSSSSSSSShH..',
        '...WWSBBBBsSWWW...',
        '....WWBBBBWWWW....',
        '....WWWWWWWWWW....',
        '....PPPPPPPPPP....',
        '...PPPpPPPPpPPP...',
        '...PPPpPPPPpPPP...',
        '...PPPPPPPPPPPP...',
        '...PPPPPPPPPPPP...',
        '....PPPPPPPPPP....',
        '....PPPP..PPPP....',
        '....PPPP..PPPP....',
        '...KKKKK..KKKKK...',
        '...KKKKK..KKKKK...',
      ],
      // Frame B — 同上
      [
        '......HHHHHH......',
        '.....HHHHHHHH.....',
        '....HHhHHHHhHH....',
        '...HHHHHHHHHHHH...',
        '...HHSSSSSSSSHH...',
        '..HHSSSSSSSSSSHH..',
        '..HHSsSSSSSSsSHH..',
        '..HHSGGSSSSGGSHH..',
        '.HHSGGgGSSGGgGSHH.',
        '.HHSGGgGSSGGgGSHH.',
        '..HHSSSSnnSSSSHH..',
        '..HHSSSnSSnSSSHH..',
        '..hHSSSSLLSSSShH..',
        '...HHSSSSSSSSHH...',
        '...HHHSSSSSSHHH...',
        '....HHSSSSSSHH....',
        '....HHHSSSSHHH....',
        '...HHWWWWWWWWHH...',
        '..HHWwWWWWWWwWHH..',
        '.HHWWbWWWWWWbWWHH.',
        '.HHWWoWWWWWWoWWHH.',
        '.HHWwWWWWWWWWwWHH.',
        '.HHWSSSSSSSSSSWHH.',
        '..hHSSSSSSSSSShH..',
        '...WWSBBBBsSWWW...',
        '....WWBBBBWWWW....',
        '....WWWWWWWWWW....',
        '....PPPPPPPPPP....',
        '...PPPpPPPPpPPP...',
        '...PPPpPPPPpPPP...',
        '...PPPPPPPPPPPP...',
        '...PPPPPPPPPPPP...',
        '....PPPPPPPPPP....',
        '....PPPP..PPPP....',
        '....PPPP..PPPP....',
        '...KKKKK..KKKKK...',
        '...KKKKK..KKKKK...',
      ],
    ],
    features: ['休闲白色夹克', '圆框墨镜', '深色牛仔裤', '白色运动鞋', '棕色行李箱'],
  },

  /* ────────────── Avatar 4: 冬装版（红色冬装 + 毛线帽） ────────────── */
  {
    id: 'xiaolan-winter',
    name: '像素小兰·冬装',
    subtitle: '红色冬装 · 毛线帽',
    accent: 'from-[#6b1a1a] to-[#a03030]',
    palette: {
      H: '#3d2314',
      h: '#6b3f2a',
      S: '#f5d5b8',
      s: '#e0b090',
      G: '#1a1a1a',
      g: '#4a6a8a',
      W: '#faf6f0',
      w: '#e8e0d5',
      B: '#2a2a30',
      b: '#5090c0',
      o: '#f09050',
      y: '#f0c850',
      P: '#3a3a4a',
      p: '#2a2a35',
      K: '#5a4030',
      L: '#e09098',
      R: '#c03030',
      r: '#e05050',
      C: '#e8e0d5',
      E: '#2a1a10',
      e: '#ffffff',
      n: '#e8c0a0',
    },
    frames: [
      // Frame A — 红色冬装+毛线帽
      [
        '......RRRRRR......',
        '.....RRRRRRRR.....',
        '....RRRRRRRRRR....',
        '...RRRRRRRRRRRR...',
        '...CCCCCCCCCCCC...',
        '..HHSSSSSSSSSSHH..',
        '..HHSsSSSSSSsSHH..',
        '..HHSGGSSSSGGSHH..',
        '.HHSGGgGSSGGgGSHH.',
        '.HHSGGgGSSGGgGSHH.',
        '..HHSSSSnnSSSSHH..',
        '..HHSSSnSSnSSSHH..',
        '..hHSSSSLLSSSShH..',
        '...HHSSSSSSSSHH...',
        '...HHHSSSSSSHHH...',
        '....HHSSSSSSHH....',
        '....HHHSSSSHHH....',
        '...HHRRRRRRRRHH...',
        '..HHRrRRRRRRrRHH..',
        '.HHRRrRRRRRRrRRHH.',
        '.HHRRrRRRRRRrRRHH.',
        '.HHRrRRRRRRRRrRHH.',
        '.HHRSSSSSSSSSSRHH.',
        '..hHSSSSSSSSSShH..',
        '...RRSBBBBsSRRR...',
        '....RRBBBBRRRR....',
        '....RRRRRRRRRR....',
        '....PPPPPPPPPP....',
        '...PPPpPPPPpPPP...',
        '...PPPpPPPPpPPP...',
        '...PPPPPPPPPPPP...',
        '...PPPPPPPPPPPP...',
        '....PPPPPPPPPP....',
        '....PPPP..PPPP....',
        '....PPPP..PPPP....',
        '...KKKKK..KKKKK...',
        '...KKKKK..KKKKK...',
      ],
      // Frame B — 同上
      [
        '......RRRRRR......',
        '.....RRRRRRRR.....',
        '....RRRRRRRRRR....',
        '...RRRRRRRRRRRR...',
        '...CCCCCCCCCCCC...',
        '..HHSSSSSSSSSSHH..',
        '..HHSsSSSSSSsSHH..',
        '..HHSGGSSSSGGSHH..',
        '.HHSGGgGSSGGgGSHH.',
        '.HHSGGgGSSGGgGSHH.',
        '..HHSSSSnnSSSSHH..',
        '..HHSSSnSSnSSSHH..',
        '..hHSSSSLLSSSShH..',
        '...HHSSSSSSSSHH...',
        '...HHHSSSSSSHHH...',
        '....HHSSSSSSHH....',
        '....HHHSSSSHHH....',
        '...HHRRRRRRRRHH...',
        '..HHRrRRRRRRrRHH..',
        '.HHRRrRRRRRRrRRHH.',
        '.HHRRrRRRRRRrRRHH.',
        '.HHRrRRRRRRRRrRHH.',
        '.HHRSSSSSSSSSSRHH.',
        '..hHSSSSSSSSSShH..',
        '...RRSBBBBsSRRR...',
        '....RRBBBBRRRR....',
        '....RRRRRRRRRR....',
        '....PPPPPPPPPP....',
        '...PPPpPPPPpPPP...',
        '...PPPpPPPPpPPP...',
        '...PPPPPPPPPPPP...',
        '...PPPPPPPPPPPP...',
        '....PPPPPPPPPP....',
        '....PPPP..PPPP....',
        '....PPPP..PPPP....',
        '...KKKKK..KKKKK...',
        '...KKKKK..KKKKK...',
      ],
    ],
    features: ['红色毛线帽', '红色冬装外套', '圆框墨镜', '深色裤子', '深棕色鞋'],
  },

  /* ────────────── Avatar 5: 酷盖版（黑白潮服 + 手扶墨镜） ────────────── */
  {
    id: 'xiaolan-cool',
    name: '像素小兰·酷盖',
    subtitle: '黑白潮服 · 手扶墨镜',
    accent: 'from-[#1a1a1a] to-[#3a3a3a]',
    palette: {
      H: '#2a1a10',
      h: '#4a2a1a',
      S: '#f5d5b8',
      s: '#e0b090',
      G: '#1a1a1a',
      g: '#4a6a8a',
      W: '#faf6f0',
      w: '#e8e0d5',
      B: '#1a1a1a',
      b: '#3a3a3a',
      o: '#f09050',
      y: '#f0c850',
      P: '#1a1a1a',
      p: '#2a2a2a',
      K: '#f5f5f5',
      L: '#e09098',
      E: '#2a1a10',
      e: '#ffffff',
      r: '#f0a0a0',
      n: '#e8c0a0',
    },
    frames: [
      // Frame A — 黑白潮服
      [
        '......HHHHHH......',
        '.....HHHHHHHH.....',
        '....HHhHHHHhHH....',
        '...HHHHHHHHHHHH...',
        '...HHSSSSSSSSHH...',
        '..HHSSSSSSSSSSHH..',
        '..HHSsSSSSSSsSHH..',
        '..HHSGGSSSSGGSHH..',
        '.HHSGGgGSSGGgGSHH.',
        '.HHSGGgGSSGGgGSHH.',
        '..HHSSSSnnSSSSHH..',
        '..HHSSSnSSnSSSHH..',
        '..hHSSSSLLSSSShH..',
        '...HHSSSSSSSSHH...',
        '...HHHSSSSSSHHH...',
        '....HHSSSSSSHH....',
        '....HHHSSSSHHH....',
        '...HHWWWWWWWWHH...',
        '..HHWwWWWWWWwWHH..',
        '.HHWWbWWWWWWbWWHH.',
        '.HHWWoWWWWWWoWWHH.',
        '.HHWwWWWWWWWWwWHH.',
        '.HHWSSSSSSSSSSWHH.',
        '..hHSSSSSSSSSShH..',
        '...WWSBBBBsSWWW...',
        '....WWBBBBWWWW....',
        '....WWWWWWWWWW....',
        '....PPPPPPPPPP....',
        '...PPPpPPPPpPPP...',
        '...PPPpPPPPpPPP...',
        '...PPPPPPPPPPPP...',
        '...PPPPPPPPPPPP...',
        '....PPPPPPPPPP....',
        '....PPPP..PPPP....',
        '....PPPP..PPPP....',
        '...KKKKK..KKKKK...',
        '...KKKKK..KKKKK...',
      ],
      // Frame B — 同上
      [
        '......HHHHHH......',
        '.....HHHHHHHH.....',
        '....HHhHHHHhHH....',
        '...HHHHHHHHHHHH...',
        '...HHSSSSSSSSHH...',
        '..HHSSSSSSSSSSHH..',
        '..HHSsSSSSSSsSHH..',
        '..HHSGGSSSSGGSHH..',
        '.HHSGGgGSSGGgGSHH.',
        '.HHSGGgGSSGGgGSHH.',
        '..HHSSSSnnSSSSHH..',
        '..HHSSSnSSnSSSHH..',
        '..hHSSSSLLSSSShH..',
        '...HHSSSSSSSSHH...',
        '...HHHSSSSSSHHH...',
        '....HHSSSSSSHH....',
        '....HHHSSSSHHH....',
        '...HHWWWWWWWWHH...',
        '..HHWwWWWWWWwWHH..',
        '.HHWWbWWWWWWbWWHH.',
        '.HHWWoWWWWWWoWWHH.',
        '.HHWwWWWWWWWWwWHH.',
        '.HHWSSSSSSSSSSWHH.',
        '..hHSSSSSSSSSShH..',
        '...WWSBBBBsSWWW...',
        '....WWBBBBWWWW....',
        '....WWWWWWWWWW....',
        '....PPPPPPPPPP....',
        '...PPPpPPPPpPPP...',
        '...PPPpPPPPpPPP...',
        '...PPPPPPPPPPPP...',
        '...PPPPPPPPPPPP...',
        '....PPPPPPPPPP....',
        '....PPPP..PPPP....',
        '....PPPP..PPPP....',
        '...KKKKK..KKKKK...',
        '...KKKKK..KKKKK...',
      ],
    ],
    features: ['黑白潮服', '手扶墨镜', '深色头发', '黑色裤子', '白色板鞋'],
  },
];

/* ─── Stage themes per avatar ─── */
const PIXEL_STAGE_THEMES = [
  {
    baseA: '#f5efe5', baseB: '#e8e0d5', frame: 'rgba(90,64,48,0.12)',
    halo: 'rgba(138,154,91,0.08)', floor: 'rgba(90,64,48,0.1)',
    sparkA: '#8a9a5b', sparkB: '#a0b080', sparkC: '#6b8a4b',
  },
  {
    baseA: '#f5f0f5', baseB: '#e8e0e8', frame: 'rgba(90,64,90,0.12)',
    halo: 'rgba(160,138,180,0.08)', floor: 'rgba(90,64,90,0.1)',
    sparkA: '#a08ab8', sparkB: '#b8a0c8', sparkC: '#8a6ba0',
  },
  {
    baseA: '#eef5f5', baseB: '#dde8e8', frame: 'rgba(48,64,90,0.12)',
    halo: 'rgba(91,138,154,0.08)', floor: 'rgba(48,64,90,0.1)',
    sparkA: '#5b8a9a', sparkB: '#80a0b0', sparkC: '#4b6b8a',
  },
  {
    baseA: '#f5f0ee', baseB: '#e8e0dd', frame: 'rgba(90,48,48,0.12)',
    halo: 'rgba(180,100,100,0.08)', floor: 'rgba(90,48,48,0.1)',
    sparkA: '#c08080', sparkB: '#d0a0a0', sparkC: '#a06060',
  },
  {
    baseA: '#f0f0f5', baseB: '#e0e0e8', frame: 'rgba(40,40,60,0.12)',
    halo: 'rgba(100,100,140,0.08)', floor: 'rgba(40,40,60,0.1)',
    sparkA: '#8080a0', sparkB: '#a0a0b8', sparkC: '#606080',
  },
];

const PIXEL = 5;

function renderFrame(frame: string[], palette: Record<string, string>): React.ReactElement[] {
  const rects: React.ReactElement[] = [];
  frame.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.') continue;
      const color = palette[ch];
      if (!color) continue;
      rects.push(
        <rect key={`${x}-${y}`} x={x * PIXEL} y={y * PIXEL} width={PIXEL} height={PIXEL} fill={color} rx={0.5} />,
      );
    }
  });
  return rects;
}

/* ─── Inline PixelAvatar SVG (reusable) ─── */
export const PixelAvatarSVG: React.FC<{
  avatar: PixelAvatarDefinition;
  scale?: number;
  animated?: boolean;
}> = ({ avatar, scale = 2, animated = false }) => {
  const frameA = renderFrame(avatar.frames[0], avatar.palette);
  const frameB = avatar.frames[1] ? renderFrame(avatar.frames[1], avatar.palette) : null;
  const themeIndex = Math.max(0, AVATARS.findIndex((item) => item.id === avatar.id));
  const stageTheme = PIXEL_STAGE_THEMES[themeIndex] || PIXEL_STAGE_THEMES[0];
  const frameWidth = Math.max(...avatar.frames[0].map((row) => row.length));
  const width = frameWidth * PIXEL;
  const height = avatar.frames[0].length * PIXEL;
  const padX = 60;
  const padTop = 40;
  const padBottom = 60;
  const svgWidth = width + padX * 2;
  const svgHeight = height + padTop + padBottom;
  const svgId = avatar.id.replace(/[^a-z0-9-]/gi, '-');
  const gradientId = `pixel-stage-${svgId}`;
  const haloId = `pixel-halo-${svgId}`;
  const floorId = `pixel-floor-${svgId}`;
  const frameFilterId = `pixel-frame-shadow-${svgId}`;

  return (
    <div className="pixel-avatar-stage">
      <svg
        width={svgWidth * scale}
        height={svgHeight * scale}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        xmlns="http://www.w3.org/2000/svg"
        style={{ display: 'block' }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={stageTheme.baseA} />
            <stop offset="100%" stopColor={stageTheme.baseB} />
          </linearGradient>
          <radialGradient id={haloId} cx="50%" cy="42%" r="62%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.7" />
            <stop offset="60%" stopColor={stageTheme.halo} stopOpacity="0.3" />
            <stop offset="100%" stopColor={stageTheme.halo} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={floorId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={stageTheme.floor} stopOpacity="0" />
            <stop offset="50%" stopColor={stageTheme.floor} stopOpacity="0.5" />
            <stop offset="100%" stopColor={stageTheme.floor} stopOpacity="0" />
          </linearGradient>
          <filter id={frameFilterId} x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="4" stdDeviation="8" floodColor="#000000" floodOpacity="0.06" />
          </filter>
        </defs>

        {/* Stage background */}
        <rect
          x={4}
          y={4}
          width={svgWidth - 8}
          height={svgHeight - 8}
          rx={28}
          fill={`url(#${gradientId})`}
          stroke={stageTheme.frame}
          strokeWidth={0.5}
          filter={`url(#${frameFilterId})`}
        />

        {/* Halo */}
        <ellipse
          cx={svgWidth / 2}
          cy={padTop + height * 0.4}
          rx={width * 0.9}
          ry={height * 0.5}
          fill={`url(#${haloId})`}
        />

        {/* Floor line */}
        <rect
          x={padX * 0.5}
          y={padTop + height + 20}
          width={svgWidth - padX}
          height={1}
          fill={`url(#${floorId})`}
        />

        {/* Shadow */}
        <ellipse
          className={animated ? 'pixel-avatar-shadow' : ''}
          cx={svgWidth / 2}
          cy={padTop + height + 16}
          rx={width * 0.35}
          ry={5}
          fill="rgba(0,0,0,0.08)"
        />

        {/* Sparkle particles */}
        {animated && (
          <>
            <circle className="pixel-avatar-sparkle-a" r="2" fill={stageTheme.sparkA} />
            <circle className="pixel-avatar-sparkle-b" r="1.5" fill={stageTheme.sparkB} />
            <circle className="pixel-avatar-sparkle-c" r="1.5" fill={stageTheme.sparkC} />
          </>
        )}

        {/* Character */}
        <g transform={`translate(${padX}, ${padTop})`}>
          <g className={animated ? 'pixel-avatar-bounce' : ''}>
            {/* Frame A */}
            <g className={animated ? 'pixel-avatar-frame-a' : ''}>{frameA}</g>
            {/* Frame B (animated only) */}
            {animated && <g className="pixel-avatar-frame-b">{frameB}</g>}
            {/* Sunglasses gleam */}
            {animated && avatar.palette.G && (
              <rect
                className="pixel-avatar-gleam"
                x={6 * PIXEL}
                y={8 * PIXEL}
                width={PIXEL * 1.5}
                height={PIXEL * 0.6}
                rx={1}
                fill="rgba(255,255,255,0.4)"
              />
            )}
          </g>
        </g>
      </svg>
    </div>
  );
};

/* ─── Showcase Modal ─── */
export const PixelAvatarShowcase: React.FC<PixelAvatarShowcaseProps> = ({ isOpen, onClose }) => {
  const [index, setIndex] = useState(0);
  const trackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(AVATARS.length - 1, i + 1));
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (trackRef.current) {
      trackRef.current.style.transform = `translateX(-${index * 100}%)`;
    }
  }, [index]);

  if (!isOpen) return null;

  const avatar = AVATARS[index];

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-xl"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md mx-4 rounded-[28px] bg-eye-bg-secondary shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: '0 0 0 0.5px rgba(0,0,0,0.04), 0 20px 60px rgba(0,0,0,0.15)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 pb-0">
          <h2 className="text-lg font-semibold text-eye-text-primary tracking-tight">
            ✨ 像素小兰
          </h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-eye-bg-tertiary transition-colors"
          >
            <X className="w-5 h-5 text-eye-text-secondary" />
          </button>
        </div>

        {/* Carousel */}
        <div className="relative overflow-hidden mt-4">
          <div
            ref={trackRef}
            className="flex transition-transform duration-500 ease-out"
            style={{ width: `${AVATARS.length * 100}%` }}
          >
            {AVATARS.map((avatar) => (
              <div key={avatar.id} className="pixel-avatar-slide flex justify-center" style={{ width: `${100 / AVATARS.length}%` }}>
                <PixelAvatarSVG avatar={avatar} scale={2.2} animated />
              </div>
            ))}
          </div>

          {/* Nav buttons */}
          <div className="pixel-avatar-nav">
            <button
              type="button"
              aria-label="上一个"
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              disabled={index === 0}
              className="pixel-avatar-nav-btn"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="下一个"
              onClick={() => setIndex((i) => Math.min(AVATARS.length - 1, i + 1))}
              disabled={index === AVATARS.length - 1}
              className="pixel-avatar-nav-btn"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Meta */}
        <div className="pixel-avatar-meta p-5 pt-3">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-base font-semibold text-eye-text-primary">{avatar.name}</h3>
              <p className="text-sm text-eye-text-secondary mt-0.5">{avatar.subtitle}</p>
            </div>
            <button
              onClick={() => {
                const canvas = document.createElement('canvas');
                const scale = 20;
                const frame = avatar.frames[0];
                const w = Math.max(...frame.map((r) => r.length));
                canvas.width = w * scale;
                canvas.height = frame.length * scale;
                const ctx = canvas.getContext('2d');
                if (!ctx) return;
                frame.forEach((row, y) => {
                  for (let x = 0; x < row.length; x++) {
                    const ch = row[x];
                    if (ch === '.') continue;
                    const color = avatar.palette[ch];
                    if (!color) continue;
                    ctx.fillStyle = color;
                    ctx.fillRect(x * scale, y * scale, scale, scale);
                  }
                });
                const link = document.createElement('a');
                link.download = `${avatar.name}.png`;
                link.href = canvas.toDataURL();
                link.click();
              }}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-eye-accent text-white text-sm font-medium hover:opacity-90 transition-all active:scale-95"
            >
              <Download className="w-4 h-4" />
              下载
            </button>
          </div>

          {/* Feature tags */}
          <div className="flex flex-wrap gap-1.5">
            {avatar.features.map((feature) => (
              <span
                key={feature}
                className="px-2.5 py-1 text-xs rounded-full bg-eye-accent-soft text-eye-text-secondary"
              >
                {feature}
              </span>
            ))}
          </div>

          {/* Dots */}
          <div className="flex justify-center gap-2 mt-4">
            {AVATARS.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`形象 ${i + 1}`}
                onClick={() => setIndex(i)}
                className={`w-2 h-2 rounded-full transition-all duration-300 ${
                  i === index
                    ? 'bg-eye-accent w-6'
                    : 'bg-eye-border hover:bg-eye-text-tertiary'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
