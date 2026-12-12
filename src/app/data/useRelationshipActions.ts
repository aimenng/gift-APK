import { useEffect, useRef } from 'react';
import { normalizeInviteCodeInput } from '@/shared/utils/inviteCode';
import { apiPatch, apiPost } from '@/shared/utils/apiClient';
import { getAuthToken, onAuthTokenChange } from '@/shared/utils/authToken';
import { triggerSessionSync } from '@/shared/utils/sessionSync';
import type { AppStateResponse, ConnectResult } from './types';
import type { AppDataStore } from './useCloudAppState';
import { useSessionOperation } from './useSessionOperation';

/** Relationship/settings writes only; PostgreSQL owns the actual binding transaction. */
export const useRelationshipActions = ({ connectionState, setConnectionState, refreshPendingBindingRequests }: Pick<AppDataStore, 'connectionState' | 'setConnectionState' | 'refreshPendingBindingRequests'>) => {
  const captureOperation = useSessionOperation();
  const hasActiveSession = () => Boolean(getAuthToken());
  const bindingMutationInFlightRef = useRef<ReturnType<typeof captureOperation> | null>(null);
  useEffect(() => onAuthTokenChange(() => { bindingMutationInFlightRef.current = null; }), []);
  const updateTogetherDate = async (date: string) => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再更新纪念日');
    }

    const response = await apiPatch<{ settings: AppStateResponse['settings'] }>('/settings', {
      togetherDate: date,
    });
    operation.assertCurrent();
    setConnectionState((prev) => ({
      ...prev,
      togetherDate: response.settings.togetherDate || prev.togetherDate,
    }));
  };

  /**
   * 「模糊健康模式」：开启后对方只能看到「需要照顾」，看不到具体情绪和经期细节。
   * 抹除由服务端完成，本函数只负责把开关状态同步到云端与本地。
   */
  const updateFuzzyHealthMode = async (enabled: boolean) => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再修改隐私设置');
    }
    const previous = connectionState.fuzzyHealthMode;
    setConnectionState((prev) => ({ ...prev, fuzzyHealthMode: enabled }));
    try {
      const response = await apiPatch<{ settings: AppStateResponse['settings'] }>(
        '/settings/privacy',
        { fuzzyHealthMode: enabled }
      );
      operation.assertCurrent();
      setConnectionState((prev) => ({
        ...prev,
        fuzzyHealthMode: Boolean(response.settings.fuzzyHealthMode),
      }));
    } catch (error) {
      if (operation.isCurrent()) setConnectionState((prev) => ({ ...prev, fuzzyHealthMode: previous }));
      throw error;
    }
  };
  const connect = async (code: string): Promise<ConnectResult> => {
    const operation = captureOperation();
    const inviteCode = normalizeInviteCodeInput(code);
    if (inviteCode.length < 6) {
      return { ok: false, message: '邀请码格式不正确' };
    }

    if (!hasActiveSession()) {
      return {
        ok: false,
        message: '请先登录账号后再绑定邀请码',
      };
    }

    if (bindingMutationInFlightRef.current) {
      return {
        ok: false,
        message: '正在处理上一条绑定操作，请稍候',
      };
    }

    bindingMutationInFlightRef.current = operation;
    try {
      const response = await apiPost<{
        ok?: boolean;
        pending?: boolean;
        message?: string;
        settings?: AppStateResponse['settings'];
      }>('/settings/connect', {
        inviteCode,
      });

      // Captured in a local so the null check still narrows inside the updater closure.
      operation.assertCurrent();
      const settings = response.settings;
      if (settings) {
        setConnectionState((prev) => ({
          ...prev,
          isConnected: Boolean(settings.isConnected),
          inviteCode: settings.inviteCode || prev.inviteCode,
          boundInviteCode: settings.boundInviteCode || prev.boundInviteCode,
          togetherDate: settings.togetherDate || prev.togetherDate,
        }));
      }

      return {
        ok: true,
        pending: Boolean(response.pending),
        message: response.message || '绑定请求已发送',
      };
    } catch (error: any) {
      console.error('connect failed:', error);
      return {
        ok: false,
        message: error?.message || '绑定失败，请重试',
      };
    } finally {
      if (bindingMutationInFlightRef.current === operation) bindingMutationInFlightRef.current = null;
    }
  };

  const disconnect = async () => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      throw new Error('请先登录后再解绑关系');
    }

    if (bindingMutationInFlightRef.current) {
      throw new Error('正在处理上一条绑定操作，请稍候');
    }

    bindingMutationInFlightRef.current = operation;
    try {
      const response = await apiPost<{ settings: AppStateResponse['settings'] }>('/settings/disconnect', {
        expectedBoundInviteCode: connectionState.boundInviteCode,
      });
      operation.assertCurrent();
      setConnectionState((prev) => ({
        ...prev,
        isConnected: Boolean(response.settings.isConnected),
        inviteCode: response.settings.inviteCode || prev.inviteCode,
        boundInviteCode: response.settings.boundInviteCode || null,
        togetherDate: response.settings.togetherDate || prev.togetherDate,
      }));
      triggerSessionSync();
    } finally {
      if (bindingMutationInFlightRef.current === operation) bindingMutationInFlightRef.current = null;
    }
  };
  const respondBindingRequest = async (
    requestId: string,
    action: 'accept' | 'reject'
  ): Promise<ConnectResult> => {
    const operation = captureOperation();
    if (!hasActiveSession()) {
      return {
        ok: false,
        message: '请先登录后再处理请求',
      };
    }

    if (bindingMutationInFlightRef.current) {
      return {
        ok: false,
        message: '正在处理上一条绑定操作，请稍候',
      };
    }

    bindingMutationInFlightRef.current = operation;
    try {
      const response = await apiPost<{
        ok?: boolean;
        action?: 'accept' | 'reject';
        message?: string;
        settings?: AppStateResponse['settings'];
      }>(`/bindings/${requestId}/respond`, { action });

      // Captured in a local so the null check still narrows inside the updater closure.
      operation.assertCurrent();
      const settings = response.settings;
      if (settings) {
        setConnectionState((prev) => ({
          ...prev,
          isConnected: Boolean(settings.isConnected),
          inviteCode: settings.inviteCode || prev.inviteCode,
          boundInviteCode: settings.boundInviteCode || prev.boundInviteCode,
          togetherDate: settings.togetherDate || prev.togetherDate,
        }));
      }

      await refreshPendingBindingRequests();
      if (action === 'accept') {
        triggerSessionSync();
      }

      return {
        ok: true,
        message: response.message || (action === 'accept' ? '已同意绑定请求' : '已拒绝绑定请求'),
      };
    } catch (error: any) {
      console.error('respondBindingRequest failed:', error);
      return {
        ok: false,
        message: error?.message || '处理请求失败，请稍后重试',
      };
    } finally {
      if (bindingMutationInFlightRef.current === operation) bindingMutationInFlightRef.current = null;
    }
  };


  return { updateTogetherDate, updateFuzzyHealthMode, connect, disconnect, respondBindingRequest };
};
