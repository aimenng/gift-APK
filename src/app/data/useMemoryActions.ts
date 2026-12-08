import type { Memory } from '@/shared/types';
import { apiPost, apiPatch, apiDelete } from '@/shared/utils/apiClient';
import { getAuthToken } from '@/shared/utils/authToken';
import type { AppDataStore } from './useCloudAppState';
import { createLocalMemory, computeYearStatsFromMemories, buildAdaptiveMemoryChunks, isPayloadTooLargeError } from './models';
import { useSessionOperation } from './useSessionOperation';

/** Owns optimistic upload/rollback, adaptive batching and author edits. */
export const useMemoryActions = ({ setMemories, setYearStats }: Pick<AppDataStore, 'setMemories' | 'setYearStats'>) => {
  const captureOperation = useSessionOperation();
  const hasActiveSession = () => Boolean(getAuthToken());
  const addMemory = async (newMemory: Omit<Memory, 'id' | 'rotation'>) => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再上传回忆');
    }

    const optimistic = createLocalMemory(newMemory);

    // Optimistic: insert immediately with temporary id
    setMemories((prev) => {
      const next = [optimistic, ...prev];
      setYearStats(computeYearStatsFromMemories(next));
      return next;
    });

    try {
      const response = await apiPost<{ memory: Memory }>('/memories', newMemory);
      operation.assertCurrent();
      // Replace optimistic entry with server-confirmed entry
      setMemories((prev) => {
        const replaced = prev.map((m) => (m.id === optimistic.id ? response.memory : m));
        const deduped: Memory[] = [];
        const seen = new Set<string>();
        for (const item of replaced) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          deduped.push(item);
        }
        setYearStats(computeYearStatsFromMemories(deduped));
        return deduped;
      });
    } catch (error) {
      console.error('addMemory cloud failed, rollback optimistic entry:', error);
      if (operation.isCurrent()) setMemories((prev) => {
        const next = prev.filter((m) => m.id !== optimistic.id);
        setYearStats(computeYearStatsFromMemories(next));
        return next;
      });
      throw error;
    }
  };

  const addMemoriesBatch = async (items: Array<Omit<Memory, 'id' | 'rotation'>>) => {
    const operation = captureOperation();
    if (!items.length) return 0;
    if (!hasActiveSession()) {
      throw new Error('请先登录后再上传回忆');
    }

    const uploadChunk = async (
      chunk: Array<Omit<Memory, 'id' | 'rotation'>>
    ): Promise<Memory[]> => {
      operation.assertCurrent();
      try {
        const response = await apiPost<{ memories: Memory[] }>('/memories/batch', {
          memories: chunk,
        });
        operation.assertCurrent();
        return response.memories || [];
      } catch (error: any) {
        operation.assertCurrent();
        if (isPayloadTooLargeError(error) && chunk.length > 1) {
          const mid = Math.ceil(chunk.length / 2);
          const [left, right] = await Promise.all([
            uploadChunk(chunk.slice(0, mid)),
            uploadChunk(chunk.slice(mid)),
          ]);
          return [...left, ...right];
        }
        throw error;
      }
    };

    let insertedCount = 0;
    try {
      const chunks = buildAdaptiveMemoryChunks(items);

      for (const chunk of chunks) {
        // eslint-disable-next-line no-await-in-loop
        operation.assertCurrent();
        const inserted = await uploadChunk(chunk);
        operation.assertCurrent();
        if (inserted.length === 0) continue;
        insertedCount += inserted.length;
        setMemories((prev) => {
          const merged = [...inserted, ...prev];
          const deduped: Memory[] = [];
          const seen = new Set<string>();
          for (const item of merged) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            deduped.push(item);
          }
          setYearStats(computeYearStatsFromMemories(deduped));
          return deduped;
        });
      }

      return insertedCount;
    } catch (error: any) {
      console.error('addMemoriesBatch cloud failed:', error);
      if (insertedCount > 0) {
        throw new Error(`${error?.message || '批量上传中断'}（已成功上传 ${insertedCount} 张）`);
      }
      throw error;
    }
  };
  const updateMemory = async (id: string, updates: Partial<Omit<Memory, 'id'>>) => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再编辑回忆');
    }

    const response = await apiPatch<{ memory: Memory }>(`/memories/${id}`, updates);
    operation.assertCurrent();
    setMemories((prev) => {
      const next = prev.map((m) => (m.id === id ? response.memory : m));
      setYearStats(computeYearStatsFromMemories(next));
      return next;
    });
  };
  const deleteMemory = async (id: string) => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再删除回忆');
    }

    await apiDelete(`/memories/${id}`);
    operation.assertCurrent();
    setMemories((prev) => {
      const next = prev.filter((m) => m.id !== id);
      setYearStats(computeYearStatsFromMemories(next));
      return next;
    });
  };

  return { addMemory, addMemoriesBatch, updateMemory, deleteMemory };
};
