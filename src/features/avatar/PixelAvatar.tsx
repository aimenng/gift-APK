import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { PIXEL_SPRITES, SPRITE_SCALE, useBlink } from './sprites';

interface PixelAvatarShowcaseProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * 像素小兰 —— 形象查看器。
 *
 * 展示 4 个 64×80 的像素形象（见 ./sprites.ts），可以左右翻、下载原图、
 * 看这张形象真实用到的调色板。画面是手绘角色量化成的像素画，不含真人照片。
 */
export const PixelAvatarShowcase: React.FC<PixelAvatarShowcaseProps> = ({ isOpen, onClose }) => {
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
  const last = PIXEL_SPRITES.length - 1;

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
            ✨ 像素小兰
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

        {/* Sprite */}
        <div className="relative mt-4 px-5">
          <div
            className="flex items-center justify-center rounded-[var(--r-md)] py-4"
            style={{
              background: 'var(--paper-2)',
              border: '1px solid var(--hairline)',
            }}
          >
            <img
              src={blinking ? sprite.blinkSrc : sprite.src}
              alt={sprite.name}
              width={sprite.width * SPRITE_SCALE}
              height={sprite.height * SPRITE_SCALE}
              className="pixel-sprite block"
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
              onClick={() => setIndex((i) => Math.min(last, i + 1))}
              disabled={index === last}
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
              <p className="v2-caption mt-0.5">{sprite.subtitle}</p>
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

          {/* Palette — 这套形象真实用到的颜色 */}
          <p className="v2-caption mb-1.5">
            {sprite.width}×{sprite.height} 像素 · {sprite.palette.length} 色
          </p>
          <div
            className="grid grid-cols-[repeat(12,minmax(0,1fr))] gap-1"
            aria-hidden="true"
          >
            {sprite.palette.map((color) => (
              <span
                key={color}
                className="block aspect-square rounded-[2px]"
                style={{ background: color }}
              />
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
