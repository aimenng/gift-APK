export const AUTH_TOKEN_KEY = 'gifts_auth_token';

export const getAuthToken = (): string | null => {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
};

export const setAuthToken = (token: string): void => {
  localStorage.setItem(AUTH_TOKEN_KEY, token);
};

export const clearAuthToken = (): void => {
  localStorage.removeItem(AUTH_TOKEN_KEY);
};

/**
 * 监听「别的标签页改了登录态」。
 *
 * storage 事件只在*其它*标签页触发，所以这里不会和本页自己的登录逻辑打架：
 * 本页登录 → 本页 handleAuthSuccess 已经更新过状态；别的标签页 → 这里通知它重新拉。
 * 返回值为解绑函数。
 */
export const onAuthTokenChange = (handler: (token: string | null) => void): (() => void) => {
  if (typeof window === 'undefined') return () => undefined;

  const listener = (event: StorageEvent) => {
    if (event.key !== AUTH_TOKEN_KEY) return;
    handler(event.newValue);
  };

  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
};
