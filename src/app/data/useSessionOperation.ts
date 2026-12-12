import { useCallback, useEffect, useRef } from 'react';
import { captureAuthSession, isAuthSessionCurrent } from '@/shared/utils/authToken';

/** UI side effects/rollback must belong to the session that began the mutation. */
export const useSessionOperation = () => {
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return useCallback(() => {
    const session = captureAuthSession();
    const isCurrent = () => mounted.current && isAuthSessionCurrent(session);
    const assertCurrent = () => {
      if (!isCurrent()) throw new DOMException('登录状态已改变', 'AbortError');
    };
    return { isCurrent, assertCurrent };
  }, []);
};
