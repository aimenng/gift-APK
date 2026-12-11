import React, { useEffect, useRef, useState } from 'react';
import { MotionConfig, motion } from 'framer-motion';
import { Heart } from 'lucide-react';
import { IMAGES } from '@/shared/constants';
import { LoveTimer } from '@/shared/ui/LoveTimer';
import { useApp } from '@/app/AppDataContext';
import { useAuth } from '@/features/auth/AuthContext';
import { DURATION, EASE, breathe, stagger } from '@/design/motion';

interface LandingProps {
  onEnter: () => void;
}

export const LandingPage: React.FC<LandingProps> = ({ onEnter }) => {
  const { togetherDate } = useApp();
  const { currentUser, partner, authReady } = useAuth();
  const [entered, setEntered] = useState(false);
  const enterTimerRef = useRef<number | null>(null);

  const avatar1 = currentUser?.avatar || IMAGES.COFFEE;
  const avatar2 = partner?.avatar;

  useEffect(() => {
    return () => {
      if (enterTimerRef.current !== null) {
        window.clearTimeout(enterTimerRef.current);
      }
    };
  }, []);

  const handleEnter = () => {
    if (enterTimerRef.current !== null) {
      window.clearTimeout(enterTimerRef.current);
    }
    setEntered(true);
    enterTimerRef.current = window.setTimeout(onEnter, 400);
  };

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        animate={{ opacity: entered ? 0 : 1, scale: entered ? 1.05 : 1 }}
        transition={{ duration: DURATION.move, ease: EASE.inOut }}
        className="v2-page relative flex h-full flex-1 flex-col items-center justify-between overflow-hidden px-5 pb-safe-bottom pt-16"
      >
        <div className="relative z-10 mt-8 flex w-full flex-col items-center gap-8">
          <motion.div
            variants={stagger(0, 0.1)}
            initial="hidden"
            animate="visible"
            className="flex flex-col items-center gap-2"
          >
            <h1
              className="text-center font-medium uppercase leading-none tracking-[0.18em] text-[var(--ink)]"
              style={{ fontSize: 'clamp(2.5rem, 12vw, 3.75rem)' }}
            >
              GIFTS
            </h1>
            <p className="v2-micro !tracking-[0.3em]">记录爱的每一刻</p>
          </motion.div>

          <motion.div
            variants={stagger(1, 0.1)}
            initial="hidden"
            animate="visible"
            className="relative flex items-center justify-center py-6"
          >
            <div
              className="v2-avatar v2-avatar-lg relative z-10 -mr-5 ring-4 ring-[var(--paper)]"
              style={{ backgroundImage: `url('${avatar1}')` }}
            />

            <div
              className="v2-avatar v2-avatar-lg relative z-0 -ml-5 ring-4 ring-[var(--paper)]"
              style={avatar2 ? { backgroundImage: `url('${avatar2}')` } : undefined}
            >
              {!avatar2 && <UserIconPlaceholder />}
            </div>

            <div className="absolute left-1/2 top-1/2 z-20 mt-8 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--paper)] p-2 shadow-[var(--shadow-card)]">
              <motion.span {...breathe} className="flex items-center justify-center">
                <Heart className="size-5 text-[var(--rose)] fill-current" strokeWidth={1.75} aria-hidden />
              </motion.span>
            </div>
          </motion.div>

          {!authReady ? (
            <div className="h-6" />
          ) : currentUser && partner ? (
            <motion.div
              variants={stagger(2, 0.1)}
              initial="hidden"
              animate="visible"
              className="flex items-center gap-3"
            >
              <span className="v2-subtitle !text-[var(--sage-700)]">{currentUser.name || '我'}</span>
              <motion.span {...breathe} className="flex items-center justify-center">
                <Heart className="size-4 text-[var(--rose)] fill-current" strokeWidth={1.75} aria-hidden />
              </motion.span>
              <span className="v2-subtitle !text-[var(--sage-700)]">{partner.name || 'Ta'}</span>
            </motion.div>
          ) : (
            <div className="h-6" />
          )}

          {!authReady ? (
            <div className="h-12" />
          ) : currentUser ? (
            <motion.div
              variants={stagger(3, 0.1)}
              initial="hidden"
              animate="visible"
              className="w-full max-w-xs"
            >
              <LoveTimer startDate={togetherDate} size="small" />
            </motion.div>
          ) : (
            // 没登录的人看到别人的「在一起 1882 天」只会莫名其妙，这里改成一句引导。
            <motion.p
              variants={stagger(3, 0.1)}
              initial="hidden"
              animate="visible"
              className="v2-caption text-center"
            >
              从这里开始，留住你们的每一天
            </motion.p>
          )}
        </div>

        <motion.div
          variants={stagger(4, 0.1)}
          initial="hidden"
          animate="visible"
          className="relative z-10 mb-8 flex w-full flex-col items-center"
        >
          <button
            onClick={handleEnter}
            disabled={!authReady}
            aria-busy={!authReady}
            className="v2-btn v2-btn-primary w-full max-w-[280px]"
          >
            <span>{!authReady ? '正在进入…' : currentUser ? '进入我们的世界' : '开始记录爱'}</span>
            <Heart className="size-4 fill-current opacity-80" strokeWidth={1.75} aria-hidden />
          </button>
        </motion.div>
      </motion.div>
    </MotionConfig>
  );
};

const UserIconPlaceholder = () => (
  <svg width="48" height="48" viewBox="0 0 24 24" fill="currentColor">
    <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
  </svg>
);
