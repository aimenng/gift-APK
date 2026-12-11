/**
 * Motion tokens — the TypeScript side of DESIGN.md §6.
 *
 * Components import these instead of defining their own spring, so the whole
 * app breathes at one tempo. The numbers are mirrored in src/design/tokens.css;
 * if the two disagree, DESIGN.md wins.
 */
import type { Transition, Variants } from 'framer-motion';

export const DURATION = {
  enter: 0.32,
  move: 0.42,
  exit: 0.16,
  hover: 0.18,
} as const;

export const EASE = {
  out: [0.22, 1, 0.36, 1],
  inOut: [0.65, 0, 0.35, 1],
} as const;

export const SPRING = {
  /** Cards settling into place. */
  soft: { type: 'spring', stiffness: 180, damping: 24 },
  /** Likes, completions, anything that should feel like a small yes. */
  pop: { type: 'spring', stiffness: 320, damping: 20 },
} as const satisfies Record<string, Transition>;

/** Standby breathing for a heartbeat or a running timer. */
export const BREATHE_SECONDS = 2.4;

/** DESIGN.md §6.1: fade + rise 8px. */
export const enter: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: { duration: DURATION.enter, ease: EASE.out } },
  exit: { opacity: 0, transition: { duration: DURATION.exit, ease: 'linear' } },
};

/** List items: same entrance, offset by index. */
export const stagger = (index: number, step = 0.04): Variants => ({
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: DURATION.enter, ease: EASE.out, delay: index * step },
  },
  exit: { opacity: 0, transition: { duration: DURATION.exit, ease: 'linear' } },
});

/** A number rolling to a new value rather than being swapped in place. */
export const roll: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { duration: DURATION.enter, ease: EASE.out } },
  exit: { opacity: 0, y: -12, transition: { duration: DURATION.exit, ease: 'linear' } },
};

export const breathe = {
  animate: { opacity: [0.55, 1, 0.55] },
  transition: { duration: BREATHE_SECONDS, ease: 'easeInOut' as const, repeat: Infinity },
};

/**
 * Under prefers-reduced-motion every motion above degrades to a plain opacity
 * change (DESIGN.md §6.1). Framer's MotionConfig reducedMotion="user" already
 * strips transforms; this is for the CSS-driven pieces.
 */
export const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
