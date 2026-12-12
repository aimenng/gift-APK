import { useCallback, useLayoutEffect, useRef } from 'react';
import { captureAuthSession, isAuthSessionCurrent } from '@/shared/utils/authToken';

/** Capture the view AND login generation, not only a user ID (logout/login ABA). */
export const useViewScope = (enabled: boolean, identity: string) => {
  const active = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    const generation = enabled ? Symbol('view') : null;
    active.current = generation;
    return () => { if (active.current === generation) active.current = null; };
  }, [enabled, identity]);

  return useCallback(() => {
    const generation = active.current;
    const session = captureAuthSession();
    return () => generation !== null && active.current === generation && isAuthSessionCurrent(session);
  }, []);
};
