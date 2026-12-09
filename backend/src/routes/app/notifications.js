/** notifications 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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

const NOTIFICATION_TITLE_MAX_LENGTH = 120;
const NOTIFICATION_MESSAGE_MAX_LENGTH = 500;

router.get(
  '/notifications',
  requireAuth,
  withAsync(async (req, res) => {
    const limitRaw = Number.parseInt(String(req.query?.limit ?? ''), 10);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 200;

    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', req.userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return res.json({ notifications: (data || []).map(mapNotification) });
  })
);

router.post(
  '/notifications',
  requireAuth,
  withAsync(async (req, res) => {
    const { title, message, type } = req.body || {};
    if (!title || !message) {
      throw buildHttpError(400, 'title 和 message 为必填项');
    }
    const notificationType = type === 'interaction' ? 'interaction' : 'system';

    const normalizedTitle = String(title).trim();
    const normalizedMessage = String(message).trim();
    if (!normalizedTitle || !normalizedMessage) {
      throw buildHttpError(400, 'title 和 message 不能为空白');
    }
    if (normalizedTitle.length > NOTIFICATION_TITLE_MAX_LENGTH) {
      throw buildHttpError(400, `title 过长（≤${NOTIFICATION_TITLE_MAX_LENGTH} 字符）`);
    }
    if (normalizedMessage.length > NOTIFICATION_MESSAGE_MAX_LENGTH) {
      throw buildHttpError(400, `message 过长（≤${NOTIFICATION_MESSAGE_MAX_LENGTH} 字符）`);
    }

    const { data, error } = await supabase
      .from('notifications')
      .insert({
        user_id: req.userId,
        title: normalizedTitle,
        message: normalizedMessage,
        type: notificationType,
      })
      .select('*')
      .single();
    if (error) throw error;
    return res.status(201).json({ notification: mapNotification(data) });
  })
);

router.patch(
  '/notifications/read-all',
  requireAuth,
  withAsync(async (req, res) => {
    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('user_id', req.userId)
      .eq('read', false);
    if (error) throw error;
    return res.json({ ok: true });
  })
);

router.patch(
  '/notifications/:id/read',
  requireAuth,
  withAsync(async (req, res) => {
    const { data, error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('id', req.params.id)
      .eq('user_id', req.userId)
      .select('*')
      .single();
    if (error) throw error;
    return res.json({ notification: mapNotification(data) });
  })
);

router.delete(
  '/notifications',
  requireAuth,
  withAsync(async (req, res) => {
    const { error } = await supabase.from('notifications').delete().eq('user_id', req.userId);
    if (error) throw error;
    return res.status(204).send();
  })
);

export default router;
