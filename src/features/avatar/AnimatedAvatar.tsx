import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { PIXEL_SPRITES, SPRITE_SCALE, useBlink } from './sprites';

interface AnimatedAvatarShowcaseProps {
  isOpen: boolean;
  onClose: () => void;
}

/** 每个形象的舞台配色：取自该形象自己的调色板，让背景和人物是同一套颜色。 */
const STAGE: Record<string, { tint: string; floor: string }> = {
  'xiaolan-daily': { tint: '#c9e1dc', floor: '#b8cac6' },
  'xiaolan-peace': { tint: '#e0f0f2', floor: '#c1cfd4' },
  'xiaolan-night': { tint: '#3a8b65', floor: '#2d2e2f' },
  'xiaolan-doll': { tint: '#f9dcbb', floor: '#d9cec9' },
};

const FALLBACK_STAGE = { tint: '#e3e0d4', floor: '#f4f2ea' };

/**
 * 动画小兰 —— 把同一批像素形象放到一个会呼吸的小舞台里。
 *
 * 和「像素小兰」看的是同一套形象（./sprites.ts），区别在呈现方式：
 * 这里有舞台背景、光晕、待机起伏和眨眼，看的是动态效果；那边看的是原图和调色板。
 */
export const AnimatedAvatarShowcase: React.FC<AnimatedAvatarShowcaseProps> = ({ isOpen, onClose }) => {
  const [index, setIndex] = useState(0);
  const blinking = useBlink(isOpen, index);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(PIXEL_SPRITES.length - 1, i + 1));
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const sprite = PIXEL_SPRITES[index];
  const stage = STAGE[sprite.id] ?? FALLBACK_STAGE;
  const tags = sprite.subtitle.split(' · ');

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      onClick={onClose}
    >
      <div className="v2-modal-backdrop" />
      <div
        className="v2-page relative z-[51] mx-4 w-full max-w-md overflow-hidden rounded-[var(--r-lg)]"
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: 'var(--shadow-float)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 pb-0">
          <h2 className="v2-title">
            🎬 动画小兰
          </h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="v2-icon-btn"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Stage */}
        <div className="relative mt-4 px-5">
          <div
            className="cartoon-avatar-stage relative h-[368px] w-full overflow-hidden rounded-[var(--r-md)]"
            style={{
              background: `linear-gradient(180deg, ${stage.tint} 0%, var(--paper) 100%)`,
              border: '1px solid var(--hairline)',
            }}
          >
            {/* 光晕 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
              style={{
                width: 280,
                height: 280,
                borderRadius: '50%',
                background: `radial-gradient(circle, rgba(255,255,255,0.7) 0%, rgba(255,255,255,0) 70%)`,
              }}
            />
            {/* 地面 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-12"
              style={{
                background: `linear-gradient(180deg, transparent 0%, ${stage.floor} 100%)`,
                opacity: 0.55,
              }}
            />
            {/* 人物 */}
            <img
              src={blinking ? sprite.blinkSrc : sprite.src}
              alt={sprite.name}
              width={sprite.width * SPRITE_SCALE}
              height={sprite.height * SPRITE_SCALE}
              className="pixel-sprite cartoon-avatar-breathe relative block"
              style={{
                width: sprite.width * SPRITE_SCALE,
                height: sprite.height * SPRITE_SCALE,
              }}
            />
          </div>

          {/* .v2-icon-btn 自带 position: relative（给 ::before 命中区用），
              会盖掉 Tailwind 的 absolute，所以定位交给外层 span。 */}
          <span className="absolute left-1 top-1/2 -translate-y-1/2">
            <button
              type="button"
              aria-label="上一个"
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              disabled={index === 0}
              className="v2-icon-btn"
            >
              <ChevronLeft className="size-5" />
            </button>
          </span>
          <span className="absolute right-1 top-1/2 -translate-y-1/2">
            <button
              type="button"
              aria-label="下一个"
              onClick={() => setIndex((i) => Math.min(PIXEL_SPRITES.length - 1, i + 1))}
              disabled={index === PIXEL_SPRITES.length - 1}
              className="v2-icon-btn"
            >
              <ChevronRight className="size-5" />
            </button>
          </span>
        </div>

        {/* Meta */}
        <div className="p-5 pt-3">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="v2-subtitle">{sprite.name}</h3>
              <p className="v2-caption mt-0.5">待机起伏 · 眨眼</p>
            </div>
            <a
              href={sprite.src}
              download={`${sprite.id}.png`}
              className="v2-btn v2-btn-primary !min-h-0 shrink-0 !px-4 !py-2"
            >
              <Download className="w-4 h-4" />
              下载
            </a>
          </div>

          {/* Tags — 直接来自这一形象的实际特征，不编造 */}
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <span key={tag} className="v2-chip">
                {tag}
              </span>
            ))}
          </div>

          {/* Dots */}
          <div className="mt-4 flex justify-center gap-2">
            {PIXEL_SPRITES.map((item, i) => (
              <button
                key={item.id}
                type="button"
                aria-label={`形象 ${i + 1}：${item.name}`}
                onClick={() => setIndex(i)}
                className={`h-2 rounded-full transition-all duration-300 ${
                  i === index ? 'w-6' : 'w-2'
                }`}
                style={{
                  background: i === index ? 'var(--sage-500)' : 'var(--hairline)',
                }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
