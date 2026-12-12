export const AUTH_TOKEN_KEY = 'gifts_auth_token';

let observedToken: string | null | undefined;
let sessionRevision = 0;
const listeners = new Set<(token: string | null) => void>();

export const getAuthToken = (): string | null => {
  let token: string | null = null;
  try {
    token = localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    // Storage may be unavailable in private browsing.
  }
  if (token !== observedToken) {
    observedToken = token;
    sessionRevision += 1;
  }
  return token;
};

/** A token alone does not distinguish logout/login with the same token (ABA). */
export const captureAuthSession = () => ({ token: getAuthToken(), revision: sessionRevision });

export const isAuthSessionCurrent = (session: ReturnType<typeof captureAuthSession>): boolean =>
  session.token === getAuthToken() && session.revision === sessionRevision;

const publishChange = () => {
  const token = getAuthToken();
  // Explicit login/logout invalidates previous work, even if the token is unchanged.
  sessionRevision += 1;
  for (const listener of [...listeners]) listener(token);
};

export const setAuthToken = (token: string): void => {
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  publishChange();
};

export const clearAuthToken = (): void => {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  publishChange();
};

const handleStorageChange = (event: StorageEvent) => {
  if (event.key !== AUTH_TOKEN_KEY && event.key !== null) return;
  // Storage may already contain the same token again before this event is handled.
  // Advance once per event, not once per subscriber (which would cancel new work).
  publishChange();
};

/** Observe this tab, other tabs, and storage.clear(); callers must unsubscribe. */
export const onAuthTokenChange = (handler: (token: string | null) => void): (() => void) => {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', handleStorageChange);
  listeners.add(handler);
  return () => {
    listeners.delete(handler);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', handleStorageChange);
  };
};
