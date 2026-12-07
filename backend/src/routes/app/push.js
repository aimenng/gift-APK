/** push 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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

router.get(
  '/push/public-key',
  withAsync(async (_req, res) => {
    if (!isPushEnabled()) {
      throw notConfiguredError();
    }
    return res.json({ publicKey: config.push.publicKey });
  })
);

router.get(
  '/push/status',
  requireAuth,
  withAsync(async (req, res) => {
    if (!isPushEnabled()) {
      return res.json({ configured: false, subscribed: false, deviceCount: 0 });
    }
    const { data, error } = await supabase
      .from('push_subscriptions')
      .select('id')
      .eq('user_id', req.userId);
    if (error) throw error;
    const deviceCount = data?.length || 0;
    return res.json({ configured: true, subscribed: deviceCount > 0, deviceCount });
  })
);

router.post(
  '/push/subscribe',
  requireAuth,
  withAsync(async (req, res) => {
    if (!isPushEnabled()) {
      throw notConfiguredError();
    }
    let subscription;
    try {
      subscription = normalizeSubscription(req.body);
    } catch (error) {
      throw buildHttpError(400, error.message);
    }

    // endpoint 是设备级唯一键：同一台设备换账号登录时必须改绑，而不是插一条新的，
    // 否则前一个账号会一直收到后一个账号的通知。
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: req.userId,
        endpoint: subscription.endpoint,
        p256dh: subscription.p256dh,
        auth: subscription.auth,
        user_agent: String(req.get('user-agent') || '').slice(0, 200) || null,
        last_seen_at: nowIso(),
      },
      { onConflict: 'endpoint' }
    );
    if (error) throw error;

    return res.json({ ok: true });
  })
);

router.delete('/push/unsubscribe', requireAuth, unsubscribeHandler);

router.post('/push/unsubscribe', requireAuth, unsubscribeHandler);

router.post(
  '/push/nudge',
  requireAuth,
  withAsync(async (req, res) => {
    if (!isPushEnabled()) {
      throw notConfiguredError();
    }

    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id,name,partner_id')
      .eq('id', req.userId)
      .single();
    if (userError) throw userError;
    if (!user?.partner_id) {
      throw buildHttpError(400, '尚未绑定伴侣，无法发送「想你了」');
    }

    const cooldown = checkNudgeCooldown(req.userId);
    if (!cooldown.allowed) {
      // 直接回 429，而不是 throw：错误处理器只透出 message，
      // 前端需要 retryAfterSeconds 才能显示倒计时。
      return res.status(429).json({
        error: `刚戳过啦，${cooldown.retryAfterSeconds} 秒后再试`,
        retryAfterSeconds: cooldown.retryAfterSeconds,
      });
    }

    const senderName = String(user.name || '').trim() || '你的另一半';
    const result = await sendPushToUser(user.partner_id, {
      title: '想你了',
      body: `${senderName} 想你了 💗`,
      tag: 'gifts-nudge',
      url: '/?view=timeline',
      sentAt: nowIso(),
    });

    if (result.sent > 0) markNudgeSent(req.userId);

    // 对外只暴露两种失败原因：对方没开通知 / 投递失败。内部代码不外泄。
    const reason =
      result.sent > 0
        ? undefined
        : result.skipped === 'no_subscription'
          ? 'partner_has_no_subscription'
          : result.skipped || 'delivery_failed';

    return res.json({
      delivered: result.sent > 0,
      devices: result.sent,
      pruned: result.pruned,
      failed: result.failed,
      reason,
    });
  })
);

export default router;
