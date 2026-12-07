/**
 * 专注计时的取值域与归一化：Focus 页面与缓存层共用同一份，避免两处边界漂移
 * （曾经一处写 60/7200、另一处写字面量，改一边就会对不上）。
 */
export type FocusTimerMode = 'countdown' | 'countup';

export interface CloudFocusTimerState {
  mode: FocusTimerMode;
  initialSeconds: number;
  currentSeconds: number;
  isActive: boolean;
  startedAt: string | null;
  updatedAt?: string | null;
}

export const TIMER_MIN_SECONDS = 60;
export const TIMER_MAX_SECONDS = 2 * 60 * 60;
export const TIMER_MAX_CURRENT_SECONDS = 24 * 60 * 60;
export const DEFAULT_TIMER_SECONDS = 25 * 60;

export const DEFAULT_FOCUS_TIMER_STATE: CloudFocusTimerState = {
  mode: 'countdown',
  initialSeconds: DEFAULT_TIMER_SECONDS,
  currentSeconds: DEFAULT_TIMER_SECONDS,
  isActive: false,
  startedAt: null,
  updatedAt: null,
};

export const normalizeFocusTimerState = (
  state?: Partial<CloudFocusTimerState> | null
): CloudFocusTimerState => {
  const mode: FocusTimerMode = state?.mode === 'countup' ? 'countup' : 'countdown';
  const initialSecondsRaw = Number(state?.initialSeconds);
  const currentSecondsRaw = Number(state?.currentSeconds);

  const initialSeconds =
    Number.isFinite(initialSecondsRaw) && initialSecondsRaw > 0
      ? Math.max(TIMER_MIN_SECONDS, Math.min(TIMER_MAX_SECONDS, Math.round(initialSecondsRaw)))
      : DEFAULT_TIMER_SECONDS;

  let currentSeconds =
    Number.isFinite(currentSecondsRaw) && currentSecondsRaw >= 0
      ? Math.max(0, Math.min(TIMER_MAX_CURRENT_SECONDS, Math.round(currentSecondsRaw)))
      : mode === 'countdown'
        ? initialSeconds
        : 0;

  if (mode === 'countdown') {
    currentSeconds = Math.min(currentSeconds, initialSeconds);
  }

  const isActive = state?.isActive === true;
  const startedAt = isActive && state?.startedAt ? String(state.startedAt) : null;

  return {
    mode,
    initialSeconds,
    currentSeconds,
    isActive,
    startedAt,
    updatedAt: state?.updatedAt || null,
  };
};
