import type { AnniversaryEvent } from '@/shared/types';
import { apiPost, apiPatch, apiDelete } from '@/shared/utils/apiClient';
import { getAuthToken } from '@/shared/utils/authToken';
import type { AppDataStore } from './useCloudAppState';
import { dedupeRecentDuplicateEvents } from './models';
import { useSessionOperation } from './useSessionOperation';

export const useEventActions = ({ setEvents }: Pick<AppDataStore, 'setEvents'>) => {
  const captureOperation = useSessionOperation();
  const hasActiveSession = () => Boolean(getAuthToken());
  const addEvent = async (newEvent: Omit<AnniversaryEvent, 'id'>) => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再添加纪念日');
    }

    const response = await apiPost<{ event: AnniversaryEvent }>('/events', newEvent);
    operation.assertCurrent();
    setEvents((prev) =>
      dedupeRecentDuplicateEvents([response.event, ...prev.filter((item) => item.id !== response.event.id)])
    );
  };
  const updateEvent = async (id: string, updates: Partial<Omit<AnniversaryEvent, 'id'>>) => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再编辑纪念日');
    }

    const response = await apiPatch<{ event: AnniversaryEvent }>(`/events/${id}`, updates);
    operation.assertCurrent();
    setEvents((prev) =>
      dedupeRecentDuplicateEvents(prev.map((e) => (e.id === id ? response.event : e)))
    );
  };
  const deleteEvent = async (id: string) => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再删除纪念日');
    }

    await apiDelete(`/events/${id}`);
    operation.assertCurrent();
    setEvents((prev) => prev.filter((e) => e.id !== id));
  };

  return { addEvent, updateEvent, deleteEvent };
};
