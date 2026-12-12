import { useEffect, useState } from 'react';

/**
 * 小兰的两套形象表：像素风（64×80，24 色）与动画风（400×500 手绘插画）。
 *
 * 两套共用同一组造型（日常 / 比耶 / 夜游 / 毛绒），只是画法不同。
 * 源头是 `out/20261212-avatar-art/` 里的四张手绘动漫插画，
 * 经 `scripts/avatar-art/make-avatar-art.py` 加工：
 *   - 动画风：以两眼中点为中心裁 4:5 头肩，缩到 400×500；
 *   - 像素风：同一张裁切缩到 64×80，Lab 空间 k-means 量化到 24 色；
 *   - 眨眼帧：按虹膜位置盖一块肤色，再画一条向下弯的深色弧当闭眼线。
 *
 * 画面全部是手绘角色，不含真人照片。
 * `public/avatars/manifest.json` 是唯一事实来源：换图后重跑脚本、
 * 再跑 `scripts/avatar-art/emit-sprites-ts.py` 把结果同步到这里，不要手改 palette。
 */
export interface AvatarSprite {
  /** 两套里各自唯一，用作 React key 和下载文件名。 */
  id: string;
  /** 造型名（日常 / 比耶 / 夜游 / 毛绒）。 */
  label: string;
  name: string;
  subtitle: string;
  src: string;
  blinkSrc: string;
  width: number;
  height: number;
}

export interface PixelSprite extends AvatarSprite {
  palette: string[];
}

export const PIXEL_SPRITES: PixelSprite[] = [
  {
    id: 'pixel-daily',
    label: '日常',
    name: '像素小兰·日常',
    subtitle: '黑长直 · 空气刘海 · 细圆框眼镜',
    src: '/avatars/pixel/daily.png',
    blinkSrc: '/avatars/pixel/daily-blink.png',
    width: 64,
    height: 80,
    palette: [
      '#f7dcc6', '#353030', '#a5958a', '#6c605a', '#c4b5a7', '#f9f1da',
      '#2a2726', '#4d4542', '#cba590', '#d8cbbc', '#8c7e75', '#f2e4d5',
      '#5a514d', '#b3a69c', '#413b39', '#1f1c1b', '#7a6f67', '#d2bfae',
      '#373534', '#ead0bc', '#302c2b', '#242323', '#998a7f', '#e4daca',
    ],
  },
  {
    id: 'pixel-peace',
    label: '比耶',
    name: '像素小兰·比耶',
    subtitle: '白色泡泡袖 · 剪刀手',
    src: '/avatars/pixel/peace.png',
    blinkSrc: '/avatars/pixel/peace-blink.png',
    width: 64,
    height: 80,
    palette: [
      '#797973', '#ece9ea', '#3c3737', '#c2b2a9', '#caf3dc', '#fbe2d2',
      '#242222', '#f8f5f6', '#8e958b', '#5e5754', '#dedadd', '#d7c1b5',
      '#e2a99c', '#4c4543', '#b5d7c3', '#908079', '#98b4a4', '#bf857c',
      '#363131', '#e8d0c2', '#b59d94', '#886a62', '#696762', '#2c292a',
    ],
  },
  {
    id: 'pixel-night',
    label: '夜游',
    name: '像素小兰·夜游',
    subtitle: '棒球帽 · 黑色帽衫',
    src: '/avatars/pixel/night.png',
    blinkSrc: '/avatars/pixel/night-blink.png',
    width: 64,
    height: 80,
    palette: [
      '#015446', '#222022', '#f1c2a9', '#8b6d60', '#121215', '#574641',
      '#9b7969', '#bd9988', '#084036', '#795f55', '#262527', '#161518',
      '#392f2d', '#1d1b1d', '#cfa692', '#ab8a78', '#6a544c', '#0e0d12',
      '#0d332c', '#014d41', '#e2b59e', '#142826', '#242425', '#463a37',
    ],
  },
  {
    id: 'pixel-plush',
    label: '毛绒',
    name: '像素小兰·毛绒',
    subtitle: '圆框墨镜 · 毛绒外套',
    src: '/avatars/pixel/plush.png',
    blinkSrc: '/avatars/pixel/plush-blink.png',
    width: 64,
    height: 80,
    palette: [
      '#e6ceba', '#3f3533', '#9e8374', '#f8b899', '#5a4b45', '#f0deca',
      '#c7b19f', '#302928', '#856e62', '#bf927d', '#493f3b', '#f5d5c1',
      '#ac9b8c', '#7a6458', '#37302e', '#282524', '#d3a186', '#dbc3b0',
      '#bca797', '#d0b9a5', '#927a6c', '#e4ab8e', '#695951', '#a68d7d',
    ],
  },
];

export const ANIME_SPRITES: AvatarSprite[] = [
  {
    id: 'anime-daily',
    label: '日常',
    name: '动画小兰·日常',
    subtitle: '黑长直 · 空气刘海 · 细圆框眼镜',
    src: '/avatars/anime/daily.png',
    blinkSrc: '/avatars/anime/daily-blink.png',
    width: 400,
    height: 500,
  },
  {
    id: 'anime-peace',
    label: '比耶',
    name: '动画小兰·比耶',
    subtitle: '白色泡泡袖 · 剪刀手',
    src: '/avatars/anime/peace.png',
    blinkSrc: '/avatars/anime/peace-blink.png',
    width: 400,
    height: 500,
  },
  {
    id: 'anime-night',
    label: '夜游',
    name: '动画小兰·夜游',
    subtitle: '棒球帽 · 黑色帽衫',
    src: '/avatars/anime/night.png',
    blinkSrc: '/avatars/anime/night-blink.png',
    width: 400,
    height: 500,
  },
  {
    id: 'anime-plush',
    label: '毛绒',
    name: '动画小兰·毛绒',
    subtitle: '圆框墨镜 · 毛绒外套',
    src: '/avatars/anime/plush.png',
    blinkSrc: '/avatars/anime/plush-blink.png',
    width: 400,
    height: 500,
  },
];

/** 64×80 的网格按整数倍放大，保证每个像素都是整齐的方块，不出现半像素。 */
export const SPRITE_SCALE = 4;

/**
 * 眨眼：换到闭眼帧 150ms 再换回来，间隔随机，看起来不像定时器。
 * 尊重系统的「减少动态效果」，那里直接返回静态图。
 */
export function useBlink(enabled: boolean, resetKey: unknown): boolean {
  const [blinking, setBlinking] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let openTimer = 0;
    let closeTimer = 0;
    const loop = () => {
      openTimer = window.setTimeout(() => {
        setBlinking(true);
        closeTimer = window.setTimeout(() => {
          setBlinking(false);
          loop();
        }, 150);
      }, 2400 + Math.random() * 2400);
    };
    loop();
    return () => {
      window.clearTimeout(openTimer);
      window.clearTimeout(closeTimer);
      setBlinking(false);
    };
  }, [enabled, resetKey]);

  return blinking;
}
