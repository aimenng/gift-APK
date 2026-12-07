import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { User } from '@/shared/types';
import { apiDelete, apiGet, apiPatch, apiPost, ApiError } from '@/shared/utils/apiClient';
import { clearAuthToken, getAuthToken, onAuthTokenChange, setAuthToken } from '@/shared/utils/authToken';
import { cancelCloudWarmup, warmupCloudDataByPriority } from '@/shared/utils/dataWarmup';
import { clearFocusStatsCache } from '@/features/focus/focusStatsCache';
import { clearFocusTimerStateCache } from '@/features/focus/focusTimerStateCache';
import { clearPeriodTrackerCache } from '@/features/period/periodTrackerCache';
import { onSessionSync, triggerSessionSync } from '@/shared/utils/sessionSync';

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'system' | 'interaction';
  read: boolean;
  createdAt: string;
}

interface AuthResponse {
  token: string;
  user: User;
  partner: User | null;
}

interface CodeRequestResult {
  ok: boolean;
  message?: string;
  expiresInMinutes?: number;
}

interface AuthContextType {
  currentUser: User | null;
  partner: User | null;
  users: User[];
  /**
   * 第一次会话恢复是否已经跑完（成功、失败、无 token 都算跑完）。
   * 落地页靠它区分「还没问到」和「确实是游客」，避免刷新时先闪一下游客文案/按钮。
   */
  authReady: boolean;
  refreshAuthData: () => Promise<void>;
  requestRegisterCode: (email: string, password: string) => Promise<CodeRequestResult>;
  verifyRegisterCode: (
    email: string,
    code: string,
    password?: string,
    gender?: 'male' | 'female' | null
  ) => Promise<boolean>;
  requestPasswordResetCode: (email: string) => Promise<CodeRequestResult>;
  resetPasswordWithCode: (email: string, code: string, newPassword: string) => Promise<boolean>;
  login: (email: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  isEmailTaken: (email: string) => boolean;
  updateProfile: (updates: Partial<User>) => Promise<void>;
  notifications: Notification[];
  addNotification: (
    title: string,
    message: string,
    type?: 'system' | 'interaction'
  ) => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<boolean>;
  clearNotifications: () => Promise<boolean>;
  unreadCount: number;
  lastError: string | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [partner, setPartner] = useState<User | null>(null);
  const [allNotifications, setAllNotifications] = useState<Notification[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  // 上次成功拿到 /auth/me 的时间：切标签页/联网恢复时的静默刷新用它做节流，
  // 避免用户来回切窗口就把接口打成轮询。
  const lastRefreshAtRef = useRef(0);

  const notifications = useMemo(
    () =>
      allNotifications
        .filter((n) => n.userId === currentUser?.id)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [allNotifications, currentUser?.id]
  );

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  const resetAuthState = useCallback(() => {
    setCurrentUser(null);
    setPartner(null);
    setUsers([]);
    setAllNotifications([]);
    cancelCloudWarmup();
    clearFocusStatsCache();
    clearFocusTimerStateCache();
    clearPeriodTrackerCache();
  }, []);

  const refreshAuthData = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const refreshTask = (async () => {
      const token = getAuthToken();
      if (!token) {
        resetAuthState();
        return;
      }

      // 移动网络下 5xx / 超时是最常见的抖动，一次失败就放弃会让用户以为「登录掉了」。
      // GET 本身在 apiClient 里已经重试过一轮，这里再补两档长退避。
      const retryDelaysMs = [400, 1200];

      const fetchSnapshot = async () => {
        for (let attempt = 0; ; attempt += 1) {
          try {
            const [me, notificationsResult] = await Promise.all([
              apiGet<{ user: User; partner: User | null }>('/auth/me'),
              apiGet<{ notifications: Notification[] }>('/notifications?limit=200'),
            ]);
            return { me, notificationsResult };
          } catch (error) {
            const isTransient =
              error instanceof ApiError &&
              [408, 425, 500, 502, 503, 504].includes(error.status);
            if (!isTransient || attempt >= retryDelaysMs.length) throw error;
            await sleep(retryDelaysMs[attempt]);
          }
        }
      };

      try {
        const { me, notificationsResult } = await fetchSnapshot();

        const nextUsers: User[] = me.partner ? [me.user, me.partner] : [me.user];
        setUsers(nextUsers);
        setCurrentUser(me.user);
        setPartner(me.partner);
        setAllNotifications(notificationsResult.notifications || []);
        setLastError(null);
        lastRefreshAtRef.current = Date.now();
        warmupCloudDataByPriority(me.user.id, me.partner?.id || null);
      } catch (error) {
        console.error('Failed to refresh auth data:', error);
        if (error instanceof ApiError && error.status === 401) {
          clearAuthToken();
          resetAuthState();
          lastRefreshAtRef.current = 0;
        }
      }
    })().finally(() => {
      refreshInFlightRef.current = null;
      setAuthReady(true);
    });

    refreshInFlightRef.current = refreshTask;
    return refreshTask;
  }, [resetAuthState]);

  useEffect(() => {
    refreshAuthData();
    return onSessionSync(() => {
      refreshAuthData();
    });
  }, [refreshAuthData]);

  /**
   * 跨标签页登录态：A 标签登录/退出后，B 标签必须跟着走，否则会看到
   * 「界面上是旧账号、请求却带新 token」的错乱。
   * storage 事件只在其它标签页触发，本页自己登录不会二次刷新。
   */
  useEffect(() => {
    return onAuthTokenChange(() => {
      lastRefreshAtRef.current = 0;
      void refreshAuthData();
    });
  }, [refreshAuthData]);

  /**
   * 回到前台 / 网络恢复时静默刷新一次：伴侣换了头像、刚刚接受了绑定、
   * 或另一台设备发了「想你了」，这些状态不会自己飞到这个设备上。
   * 15s 节流 + 文档可见才刷，避免把标签页切换变成接口轮询。
   */
  useEffect(() => {
    const AUTO_REFRESH_MIN_INTERVAL_MS = 15_000;
    const AUTO_REFRESH_POLL_MS = 60_000;

    const refreshIfStale = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!getAuthToken()) return;
      if (Date.now() - lastRefreshAtRef.current < AUTO_REFRESH_MIN_INTERVAL_MS) return;
      void refreshAuthData();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshIfStale();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', refreshIfStale);
    window.addEventListener('online', refreshIfStale);
    const pollTimer = window.setInterval(refreshIfStale, AUTO_REFRESH_POLL_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', refreshIfStale);
      window.removeEventListener('online', refreshIfStale);
      window.clearInterval(pollTimer);
    };
  }, [refreshAuthData]);


  /**
   * Local-only check: returns true when `email` matches a user already loaded
   * into the auth state (current user or their partner).  This does NOT query
   * the backend, so it cannot detect emails registered by other accounts.
   */
  const isEmailTaken = (email: string) =>
    users.some((u) => u.email.toLowerCase() === email.toLowerCase());

  const handleAuthSuccess = useCallback(async (result: AuthResponse) => {
    setAuthToken(result.token);
    setCurrentUser(result.user);
    setPartner(result.partner);
    setUsers(result.partner ? [result.user, result.partner] : [result.user]);
    lastRefreshAtRef.current = Date.now();
    warmupCloudDataByPriority(result.user.id, result.partner?.id || null);
    triggerSessionSync();
    if (!result.user?.invitationCode) {
      await refreshAuthData();
    }
  }, [refreshAuthData]);

  const requestRegisterCode = async (email: string, password: string): Promise<CodeRequestResult> => {
    try {
      const result = await apiPost<{
        ok: boolean;
        message: string;
        expiresInMinutes: number;
      }>('/auth/register/request-code', {
        email,
        password,
      });
      setLastError(null);
      return {
        ok: result.ok,
        message: result.message,
        expiresInMinutes: result.expiresInMinutes,
      };
    } catch (error: any) {
      const message = error?.message || '发送验证码失败';
      setLastError(message);
      console.error('requestRegisterCode failed:', error);
      return { ok: false, message };
    }
  };

  const verifyRegisterCode = async (
    email: string,
    code: string,
    password?: string,
    gender?: 'male' | 'female' | null
  ): Promise<boolean> => {
    try {
      const result = await apiPost<AuthResponse>('/auth/register/verify', {
        email,
        code,
        password,
        ...(gender ? { gender } : {}),
      });
      await handleAuthSuccess(result);
      setLastError(null);
      return true;
    } catch (error: any) {
      const isTimeout = error instanceof ApiError ? error.status === 408 : Number(error?.status) === 408;
      if (password && isTimeout) {
        // Verification may have completed server-side; poll login briefly to recover session.
        for (let i = 0; i < 3; i += 1) {
          await sleep(700 * (i + 1));
          try {
            const loginResult = await apiPost<AuthResponse>('/auth/login', { email, password });
            await handleAuthSuccess(loginResult);
            setLastError(null);
            return true;
          } catch (_ignored) {
            // continue retry
          }
        }
      }
      const message = error?.message || '验证码校验失败';
      setLastError(message);
      console.error('verifyRegisterCode failed:', error);
      return false;
    }
  };

  const requestPasswordResetCode = async (email: string): Promise<CodeRequestResult> => {
    try {
      const result = await apiPost<{
        ok: boolean;
        message: string;
        expiresInMinutes: number;
      }>('/auth/password/request-reset-code', {
        email,
      });
      setLastError(null);
      return {
        ok: result.ok,
        message: result.message,
        expiresInMinutes: result.expiresInMinutes,
      };
    } catch (error: any) {
      const message = error?.message || '发送重置验证码失败';
      setLastError(message);
      console.error('requestPasswordResetCode failed:', error);
      return { ok: false, message };
    }
  };

  const resetPasswordWithCode = async (
    email: string,
    code: string,
    newPassword: string
  ): Promise<boolean> => {
    try {
      await apiPost<{ ok: boolean; message: string }>('/auth/password/reset', {
        email,
        code,
        newPassword,
      });
      setLastError(null);
      return true;
    } catch (error: any) {
      const message = error?.message || '重置密码失败';
      setLastError(message);
      console.error('resetPasswordWithCode failed:', error);
      return false;
    }
  };

  const login = async (email: string, password: string): Promise<boolean> => {
    try {
      const result = await apiPost<AuthResponse>('/auth/login', { email, password });
      await handleAuthSuccess(result);
      setLastError(null);
      return true;
    } catch (error: any) {
      const message = error?.message || '登录失败';
      setLastError(message);
      console.error('Login failed:', error);
      return false;
    }
  };

  const logout = async () => {
    clearAuthToken();
    setLastError(null);
    resetAuthState();
    lastRefreshAtRef.current = 0;
    triggerSessionSync();
  };

  const updateProfile = async (updates: Partial<User>) => {
    if (!currentUser) return;

    try {
      const result = await apiPatch<{ user: User }>('/auth/profile', updates);
      setCurrentUser(result.user);
      lastRefreshAtRef.current = Date.now();
      setUsers((prev) => {
        const exists = prev.some((u) => u.id === result.user.id);
        if (!exists) return [...prev, result.user];
        return prev.map((u) => (u.id === result.user.id ? result.user : u));
      });
      triggerSessionSync();
      setLastError(null);
    } catch (error: any) {
      console.error('updateProfile failed:', error);
      const message = error?.message || '更新资料失败';
      setLastError(message);
      throw error instanceof Error ? error : new Error(message);
    }
  };

  const addNotification = async (
    title: string,
    message: string,
    type: 'system' | 'interaction' = 'system'
  ) => {
    if (!currentUser) return;

    try {
      const result = await apiPost<{ notification: Notification }>('/notifications', {
        title,
        message,
        type,
      });
      setAllNotifications((prev) => [result.notification, ...prev]);
      setLastError(null);
    } catch (error: any) {
      console.error('addNotification failed:', error);
      setLastError(error?.message || '创建通知失败');
    }
  };

  const markAsRead = async (id: string) => {
    if (!currentUser) return;

    try {
      const result = await apiPatch<{ notification: Notification }>(`/notifications/${id}/read`, {});
      setAllNotifications((prev) => prev.map((n) => (n.id === id ? result.notification : n)));
      setLastError(null);
    } catch (error: any) {
      console.error('markAsRead failed:', error);
      setAllNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      setLastError(error?.message || '标记已读失败');
    }
  };

  const markAllAsRead = async (): Promise<boolean> => {
    if (!currentUser) return false;

    try {
      await apiPatch<{ ok: boolean }>('/notifications/read-all', {});
      setAllNotifications((prev) =>
        prev.map((n) => (n.userId === currentUser.id ? { ...n, read: true } : n))
      );
      setLastError(null);
      return true;
    } catch (error: any) {
      console.error('markAllAsRead failed:', error);
      setLastError(error?.message || '一键标记已读失败');
      return false;
    }
  };

  const clearNotifications = async (): Promise<boolean> => {
    if (!currentUser) return false;

    try {
      await apiDelete('/notifications');
      setLastError(null);
      setAllNotifications((prev) => prev.filter((n) => n.userId !== currentUser.id));
      return true;
    } catch (error: any) {
      console.error('clearNotifications failed:', error);
      setLastError(error?.message || '清空通知失败');
      return false;
    }
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        partner,
        authReady,
        refreshAuthData,
        requestRegisterCode,
        verifyRegisterCode,
        requestPasswordResetCode,
        resetPasswordWithCode,
        login,
        logout,
        updateProfile,
        users,
        isEmailTaken,
        notifications,
        addNotification,
        markAsRead,
        markAllAsRead,
        clearNotifications,
        unreadCount,
        lastError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};


