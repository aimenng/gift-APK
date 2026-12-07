/** settings 领域路由（从 appRoutes.js 拆出，逻辑未改） */
import { Router } from 'express';
import crypto from 'node:crypto';
import { requireAuth } from '../../auth.js';
import { mapEvent, mapMemory, mapNotification, mapSettings, normalizeAvatar } from '../../mappers.js';
import { toAvatarUrl } from '../../avatarUrl.js';
import { fetchLinkPreview } from '../../linkPreview.js';
import {
  checkNudgeCooldown,
  isPushEnabled,
  markNudgeSent,
  normalizeSubscription,
  notConfiguredError,
  sendPushToUser,
} from '../../push.js';
import { redactMoodEntry, redactPeriodEntry } from '../../privacy.js';
import { supabase } from '../../supabaseClient.js';
import {
  addHoursIso,
  addNotification,
  assertDateString,
  assertInviteCode,
  buildHttpError,
  ensureUserSettings,
  getUserById,
  getUserByInviteCode,
  nowIso,
  syncConnectionSettings,
  withAsync,
} from '../../helpers.js';
import { config } from '../../config.js';
import {
  extractStorageKeyFromImage,
  persistMemoryImageDetailed,
  removeStoredMemoryImages,
  resolveMemoryImageUrl,
  validateMemoryImageInput,
} from '../../imageStorage.js';
import * as __services from '../../services/appServices.js';
const { RANDOM_ROTATIONS, MEMORY_TITLE_MAX_LENGTH, EVENT_TITLE_MAX_LENGTH, EVENT_SUBTITLE_MAX_LENGTH, EVENT_TYPE_MAX_LENGTH, MEMORY_CREATE_DEDUP_TTL_MS, EVENT_CREATE_DEDUP_TTL_MS, memoryCreateInFlight, memoryCreateRecent, eventCreateInFlight, eventCreateRecent, fireAndForget, isPendingBindingConflict, isLikelySupabaseNetworkError, pickRandomRotation, normalizeMemoryRotation, normalizeRequiredText, normalizeOptionalText, normalizeDateOnlyString, parseStrictDateOnlyString, parseOptionalStrictDate, buildMemoryCreateDedupKey, pruneRecentMemoryCreateMap, buildEventCreateDedupKey, pruneRecentEventCreateMap, computeYearStats, mapWithConcurrency, parsePaginationQuery, buildPaginationMeta, buildPaginationMetaWithoutCount, buildSharedUserIds, loadUserMapByIds, loadMemoriesByUsers, loadYearStatsByUsers, loadEventsByUsers, PERIOD_FLOW_LEVELS, PERIOD_MOOD_CANONICAL, FOCUS_TIMER_MODES, FOCUS_TIMER_DEFAULT_INITIAL_SECONDS, FOCUS_TIMER_MIN_INITIAL_SECONDS, FOCUS_TIMER_MAX_INITIAL_SECONDS, FOCUS_TIMER_MAX_CURRENT_SECONDS, clampNonNegativeInt, toDateOnly, normalizePeriodMood, mapFocusStats, mapFocusTimerState, computeFocusTimerCurrentSeconds, ensureFocusStatsRow, ensureFocusTimerStateRow, mapPeriodAuthor, mapPeriodEntry, cleanupUploadedImages, mapMemoryForResponse, mapMemoriesForResponse, createBindingRequest, loadLatestPendingByRequester, loadLatestPendingByTarget, expireStalePendingBindingsForPair, getConnectPendingState, expirePendingBindingsForRequester, expirePendingBindingsForTarget, applyBindingAcceptance, loadFuzzyHealthFlags, DIARY_CONTENT_MAX_LENGTH, mapDiaryEntry, WISH_TITLE_MAX_LENGTH, WISH_LINK_MAX_LENGTH, mapWish, VALID_MOODS, MOOD_NOTE_MAX_LENGTH, mapDailyMood, THUMBKISS_WINDOW_SECONDS, mapThumbkissSession, unsubscribeHandler } = __services;

const router = Router();

router.patch(
  '/settings',
  requireAuth,
  withAsync(async (req, res) => {
    const { togetherDate } = req.body || {};
    if (!togetherDate) {
      throw buildHttpError(400, 'togetherDate 必填');
    }
    assertDateString(togetherDate, 'togetherDate');

    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');

    const isConnected = Boolean(user.partner_id);
    const targetUserIds = isConnected ? [req.userId, user.partner_id] : [req.userId];
    const upsertRows = targetUserIds.map((userId) => ({
      user_id: userId,
      together_date: togetherDate,
      is_connected: isConnected,
      updated_at: nowIso(),
    }));

    const { data: settingsRows, error } = await supabase
      .from('user_settings')
      .upsert(upsertRows, { onConflict: 'user_id' })
      .select('*');
    if (error) throw error;

    const selfSettings =
      (settingsRows || []).find((row) => row.user_id === req.userId) || {
        user_id: req.userId,
        together_date: togetherDate,
        is_connected: isConnected,
      };

    return res.json({ settings: mapSettings(selfSettings, user) });
  })
);

router.patch(
  '/settings/privacy',
  requireAuth,
  withAsync(async (req, res) => {
    if (typeof req.body?.fuzzyHealthMode !== 'boolean') {
      throw buildHttpError(400, 'fuzzyHealthMode 必须是布尔值');
    }

    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');

    const { data, error } = await supabase
      .from('user_settings')
      .upsert(
        {
          user_id: req.userId,
          fuzzy_health_mode: req.body.fuzzyHealthMode,
          updated_at: nowIso(),
        },
        { onConflict: 'user_id' }
      )
      .select('*')
      .single();
    if (error) throw error;

    return res.json({ settings: mapSettings(data, user) });
  })
);

router.post(
  '/settings/connect',
  requireAuth,
  withAsync(async (req, res) => {
    const startedAt = Date.now();
    const inviteCode = assertInviteCode(req.body?.inviteCode);

    const [requester, target] = await Promise.all([getUserById(req.userId), getUserByInviteCode(inviteCode)]);
    if (!requester) throw buildHttpError(404, '用户不存在');
    if (!requester.email_verified) throw buildHttpError(403, '请先完成邮箱验证');

    if (requester.partner_id || requester.bound_invitation_code) {
      throw buildHttpError(409, '你已处于绑定状态，请先解绑');
    }
    if (inviteCode === requester.invitation_code) {
      throw buildHttpError(400, '不能绑定自己的邀请码');
    }

    if (!target || !target.email_verified) {
      throw buildHttpError(404, '邀请码不存在');
    }
    if (target.partner_id || target.bound_invitation_code) {
      throw buildHttpError(409, '对方账号已绑定');
    }

    const resolvePendingState = async () => {
      const [requesterPending, targetPending] = await Promise.all([
        loadLatestPendingByRequester(req.userId),
        loadLatestPendingByTarget(target.id),
      ]);
      return getConnectPendingState(requesterPending, targetPending, req.userId, target.id);
    };

    const throwPendingStateError = (state) => {
      if (state === 'requester_busy') {
        throw buildHttpError(409, '你已有待处理的绑定请求，请先处理后再试。');
      }
      if (state === 'target_busy') {
        throw buildHttpError(409, '对方账号已有其他待处理请求，请稍后再试。');
      }
    };

    const initialPendingState = await resolvePendingState();
    if (initialPendingState === 'same_pair') {
      return res.status(202).json({
        ok: true,
        pending: true,
        message: '绑定请求已发送，请让对方在应用内确认。',
      });
    }
    if (initialPendingState !== 'none') {
      throwPendingStateError(initialPendingState);
    }

    let bindRequest;
    try {
      bindRequest = await createBindingRequest(requester, target, inviteCode);
    } catch (error) {
      if (isPendingBindingConflict(error)) {
        await expireStalePendingBindingsForPair(req.userId, target.id);
        const retryPendingState = await resolvePendingState();
        if (retryPendingState === 'same_pair') {
          return res.status(202).json({
            ok: true,
            pending: true,
            message: '绑定请求已发送，请让对方在应用内确认。',
          });
        }
        if (retryPendingState !== 'none') {
          throwPendingStateError(retryPendingState);
        }
        try {
          bindRequest = await createBindingRequest(requester, target, inviteCode);
        } catch (retryError) {
          if (isPendingBindingConflict(retryError)) {
            throw buildHttpError(409, '已存在待处理的绑定请求，请等待确认。');
          }
          throw retryError;
        }
      } else if (isLikelySupabaseNetworkError(error)) {
        const recoveryPendingState = await resolvePendingState();
        if (recoveryPendingState === 'same_pair') {
          return res.status(202).json({
            ok: true,
            pending: true,
            message: '绑定请求已送达，请让对方在应用内确认。',
          });
        }
        if (recoveryPendingState !== 'none') {
          throwPendingStateError(recoveryPendingState);
        }
        throw error;
      }
      throw error;
    }

    fireAndForget(
      addNotification(
        req.userId,
        '绑定请求已发送',
        `已向 ${target.email} 发送绑定请求。`,
        'system'
      ),
      'notify-bind-request'
    );
    fireAndForget(
      addNotification(
        target.id,
        '待处理的绑定请求',
        `${requester.name || requester.email} 想与你绑定，请在关系页面同意或拒绝。`,
        'interaction'
      ),
      'notify-bind-target-pending'
    );

    fireAndForget(ensureUserSettings(req.userId, false), 'ensure-settings-connect');

    console.info(
      `[settings/connect] requester=${req.userId} target=${target.id} request=${bindRequest.id} totalMs=${
        Date.now() - startedAt
      }`
    );

    return res.status(202).json({
      ok: true,
      pending: true,
      message: '绑定请求已发送，请让对方在应用内确认。',
    });
  })
);

router.post(
  '/settings/disconnect',
  requireAuth,
  withAsync(async (req, res) => {
    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');

    const partner = user.partner_id ? await getUserById(user.partner_id) : null;
    const clearPayload = {
      partner_id: null,
      bound_invitation_code: null,
    };

    const targetUserIds = partner ? [user.id, partner.id] : [user.id];
    const { data: updatedUsers, error: updateError } = await supabase
      .from('users')
      .update(clearPayload)
      .in('id', targetUserIds)
      .select('*');
    if (updateError) throw updateError;

    const selfUpdated = (updatedUsers || []).find((row) => row.id === user.id);
    if (!selfUpdated) {
      throw buildHttpError(500, '更新解绑状态失败');
    }

    const settingsSyncResults = await Promise.allSettled(
      targetUserIds.map((userId) => syncConnectionSettings(userId, false))
    );
    settingsSyncResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.error(
          `[disconnect-settings-sync] user=${targetUserIds[index]}`,
          result.reason?.message || result.reason
        );
      }
    });

    if (partner) {
      fireAndForget(
        addNotification(
          partner.id,
          '关系已解除',
          `${user.name || user.email} 解除了绑定关系。`,
          'interaction'
        ),
        'notify-partner-disconnect'
      );
    }

    fireAndForget(
      addNotification(user.id, '已解除绑定', '你已解除当前绑定关系。', 'system'),
      'notify-self-disconnect'
    );

    const settings = await ensureUserSettings(user.id, false);
    return res.json({ settings: mapSettings(settings, selfUpdated) });
  })
);

export default router;
