import { useMemo, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { apiDelete, apiPatch, apiPost } from '@/shared/utils/apiClient';
import { useViewScope } from '@/shared/hooks/useViewScope';

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: 'system' | 'interaction';
  read: boolean;
  createdAt: string;
}

/** Notification collection/commands, independent of authentication validity. */
export const useNotifications = (userId: string | undefined, setError: Dispatch<SetStateAction<string | null>>) => {
  const [allNotifications, setAllNotifications] = useState<Notification[]>([]);
  const captureView = useViewScope(Boolean(userId), userId || '');
  const notifications = useMemo(() => allNotifications
    .filter((item) => item.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()), [allNotifications, userId]);
  const unreadCount = useMemo(() => notifications.filter((item) => !item.read).length, [notifications]);

  const mutate = async <T,>(request: () => Promise<T>, commit: (result: T) => void, fallback: string): Promise<boolean> => {
    if (!userId) return false;
    const isCurrent = captureView();
    try {
      const result = await request();
      if (!isCurrent()) return false;
      commit(result);
      setError(null);
      return true;
    } catch (error) {
      if (isCurrent() && !(error instanceof Error && error.name === 'AbortError')) {
        setError(error instanceof Error ? error.message : fallback);
      }
      return false;
    }
  };

  const addNotification = async (title: string, message: string, type: 'system' | 'interaction' = 'system') => {
    await mutate(() => apiPost<{ notification: Notification }>('/notifications', { title, message, type }),
      (result) => setAllNotifications((prev) => [result.notification, ...prev]), '创建通知失败');
  };
  const markAsRead = async (id: string) => {
    await mutate(() => apiPatch<{ notification: Notification }>(`/notifications/${id}/read`, {}),
      (result) => setAllNotifications((prev) => prev.map((item) => item.id === id ? result.notification : item)), '标记已读失败');
  };
  const markAllAsRead = () => mutate(() => apiPatch('/notifications/read-all', {}),
    () => setAllNotifications((prev) => prev.map((item) => item.userId === userId ? { ...item, read: true } : item)), '一键标记已读失败');
  const clearNotifications = () => mutate(() => apiDelete('/notifications'),
    () => setAllNotifications((prev) => prev.filter((item) => item.userId !== userId)), '清空通知失败');

  return { notifications, unreadCount, setAllNotifications, addNotification, markAsRead, markAllAsRead, clearNotifications };
};
