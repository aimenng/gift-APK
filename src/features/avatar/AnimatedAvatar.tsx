import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { ANIME_SPRITES, useBlink } from './sprites';

interface AnimatedAvatarShowcaseProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * 动画小兰 —— 手绘动漫风格的四个造型，放在一个会呼吸的画框里。
 *
 * 和「像素小兰」看的是同一组造型（日常 / 比耶 / 夜游 / 毛绒，见 ./sprites.ts），
 * 区别在画法：这里是 400×500 的手绘插画，那边是 64×80 的 24 色像素画。
 *
 * 插画自带底色，所以画框不再叠光晕和地面（那套是为透明底的像素精灵做的），
 * 只留待机起伏和眨眼；插画满宽显示，overflow-hidden 会把起伏露出的边裁掉。
 */
export const AnimatedAvatarShowcase: React.FC<AnimatedAvatarShowcaseProps> = ({ isOpen, onClose }) => {
  const [index, setIndex] = useState(0);
  const blinking = useBlink(isOpen, index);
  const last = ANIME_SPRITES.length - 1;

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(last, i + 1));
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [isOpen, onClose, last]);

  if (!isOpen) return null;

  const sprite = ANIME_SPRITES[index];
  const tags = sprite.subtitle.split(' · ');

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      onClick={onClose}
    >
      <div className="v2-modal-backdrop" />
      <div
        className="v2-page relative z-[51] mx-4 max-h-[90vh] w-full max-w-md overflow-y-auto rounded-[var(--r-lg)]"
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

        {/* 画框 */}
        <div className="relative mt-4 px-5">
          <div
            className="relative w-full overflow-hidden rounded-[var(--r-md)]"
            style={{ border: '1px solid var(--hairline)' }}
          >
            <img
              src={blinking ? sprite.blinkSrc : sprite.src}
              alt={sprite.name}
              width={sprite.width}
              height={sprite.height}
              className="cartoon-avatar-breathe block h-auto w-full"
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
              <p className="v2-caption mt-0.5">
                {sprite.width}×{sprite.height} 手绘插画 · 待机起伏 · 眨眼
              </p>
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

          {/* Tags — 直接来自这一造型的实际特征，不编造 */}
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <span key={tag} className="v2-chip">
                {tag}
              </span>
            ))}
          </div>

          {/* Dots */}
          <div className="mt-4 flex justify-center gap-2">
            {ANIME_SPRITES.map((item, i) => (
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
