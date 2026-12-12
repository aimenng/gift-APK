import { useEffect, useState } from 'react';

/**
 * 像素小兰形象表 —— 由 `.cache/make-pixel-avatars.py` 从小兰自己的照片生成。
 *
 * 生成流程：YuNet 人脸检测 → 按提示点选中她的脸 → 以脸为中心裁头肩（并避开同一张图里
 * 的另一张脸）→ 2–98 百分位拉伸 → Lab 空间 k-means 量化到 32 色 → 落成 64×80 网格，
 * 另存一张闭眼帧（按眼 landmark 画一条暗线）。
 *
 * `public/avatars/manifest.json` 是唯一事实来源。换图后重跑脚本、把结果同步到这里即可，
 * 不要手改 palette。
 */
export interface PixelSprite {
  id: string;
  name: string;
  subtitle: string;
  src: string;
  blinkSrc: string;
  width: number;
  height: number;
  palette: string[];
}

export const PIXEL_SPRITES: PixelSprite[] = [
  {
    id: 'xiaolan-daily',
    name: '像素小兰·日常',
    subtitle: '黑长直 · 空气刘海 · 细圆框眼镜',
    src: '/avatars/xiaolan-daily.png',
    blinkSrc: '/avatars/xiaolan-daily-blink.png',
    width: 64,
    height: 80,
    palette: [
      '#c9e1dc', '#41433e', '#9b7c5e', '#000405', '#b8cac6', '#c2a584', '#eec9a2', '#7d6047',
      '#e1fdfc', '#2d2d29', '#5b605b', '#89928e', '#b89675', '#fad6b1', '#5b402c', '#626b69',
      '#a0a59e', '#353834', '#101415', '#4e504a', '#d7b693', '#6a523d', '#d5aa87', '#687574',
      '#786d5c', '#a2907a', '#8e6d50', '#22231f', '#ab8764', '#7d8178', '#e7bf9a', '#afb6b2',
    ],
  },
  {
    id: 'xiaolan-peace',
    name: '像素小兰·比耶',
    subtitle: '白色泡泡袖 · 剪刀手',
    src: '/avatars/xiaolan-peace.png',
    blinkSrc: '/avatars/xiaolan-peace-blink.png',
    width: 64,
    height: 80,
    palette: [
      '#34302c', '#acb9ba', '#e0f0f2', '#5d605f', '#1b1715', '#a58a75', '#f8cba7', '#9c7353',
      '#5a3c29', '#3b3c3a', '#d5d5cb', '#4e5352', '#282420', '#686e6e', '#c39777', '#b1815f',
      '#d5e2e3', '#040404', '#ecb995', '#a9a59c', '#767c7c', '#7d6957', '#d7aa88', '#c1cfd4',
      '#8f9695', '#8a5f45', '#f0fcfb', '#858987', '#94a6a5', '#6f503c', '#4a4843', '#c8c4b7',
    ],
  },
  {
    id: 'xiaolan-night',
    name: '像素小兰·夜游',
    subtitle: '棒球帽 · 黑色帽衫',
    src: '/avatars/xiaolan-night.png',
    blinkSrc: '/avatars/xiaolan-night-blink.png',
    width: 64,
    height: 80,
    palette: [
      '#796d5e', '#030406', '#d0b5a5', '#2d2e2f', '#2ab685', '#b18070', '#dac8b8', '#5b3f33',
      '#e7e4dc', '#242323', '#432c20', '#e85c45', '#b4a396', '#724d42', '#121013', '#3a8b65',
      '#87d0b3', '#8e7f6f', '#fcfefe', '#875d52', '#51504a', '#c89483', '#943328', '#d9a490',
      '#9f695b', '#96e0a8', '#635f57', '#a2917d', '#191a1e', '#84b088', '#3c7359', '#41413e',
    ],
  },
  {
    id: 'xiaolan-doll',
    name: '像素小兰·玩偶',
    subtitle: '3D 公仔 · 圆框墨镜',
    src: '/avatars/xiaolan-doll.png',
    blinkSrc: '/avatars/xiaolan-doll-blink.png',
    width: 64,
    height: 80,
    palette: [
      '#654a3f', '#f9dcbb', '#2d120b', '#dda586', '#44281e', '#9b8680', '#c9b9ad', '#b47454',
      '#f2edea', '#c58561', '#6d3c24', '#020104', '#f8c9a8', '#1c1920', '#fcfcfc', '#d9cec9',
      '#b4a098', '#e2ddd8', '#583c32', '#efb797', '#8b7269', '#3b1c14', '#925330', '#b1846b',
      '#a7633f', '#425171', '#0f0b10', '#72564b', '#fcf1d5', '#513124', '#cf9473', '#826358',
    ],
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
