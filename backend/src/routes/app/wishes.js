/** wishes 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
  '/wishes/preview',
  requireAuth,
  withAsync(async (req, res) => {
    const raw = String(req.query?.url || '').trim();
    if (!raw) throw buildHttpError(400, 'url 为必填项');
    if (raw.length > WISH_LINK_MAX_LENGTH) throw buildHttpError(400, '链接过长');

    // 抓不到就返回 null，前端退回普通链接展示，不把网络问题变成报错。
    const preview = await fetchLinkPreview(raw);
    if (!preview) throw buildHttpError(400, '无法获取链接信息');

    return res.json({ preview });
  })
);

router.get(
  '/wishes',
  requireAuth,
  withAsync(async (req, res) => {
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id,partner_id')
      .eq('id', req.userId)
      .single();
    if (userError) throw userError;

    const sharedIds = buildSharedUserIds(user);
    const { data: rows, error } = await supabase
      .from('wishes')
      .select('*')
      .in('user_id', sharedIds)
      .order('completed', { ascending: true })
      .order('created_at', { ascending: false });
    if (error) throw error;

    const authorMap = await loadUserMapByIds(sharedIds);
    const wishes = (rows || []).map((r) => mapWish(r, authorMap));
    return res.json({ wishes });
  })
);

router.post(
  '/wishes',
  requireAuth,
  withAsync(async (req, res) => {
    const title = normalizeRequiredText(req.body?.title, 'title', WISH_TITLE_MAX_LENGTH);
    const linkRaw = typeof req.body?.link === 'string' ? req.body.link.trim() : '';
    const link = linkRaw.slice(0, WISH_LINK_MAX_LENGTH) || null;

    const { data, error } = await supabase
      .from('wishes')
      .insert({ user_id: req.userId, title, link })
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ wish: mapWish(data, authorMap) });
  })
);

router.patch(
  '/wishes/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const patch = {};
    if (typeof req.body?.title === 'string') {
      patch.title = normalizeRequiredText(req.body.title, 'title', WISH_TITLE_MAX_LENGTH);
    }
    if (typeof req.body?.link === 'string') {
      const l = req.body.link.trim();
      patch.link = l.slice(0, WISH_LINK_MAX_LENGTH) || null;
    }
    if (typeof req.body?.completed === 'boolean') {
      patch.completed = req.body.completed;
    }

    // Allow either partner to toggle completed (shared list)
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id,partner_id')
      .eq('id', req.userId)
      .single();
    if (userError) throw userError;
    const sharedIds = buildSharedUserIds(user);

    const { data, error } = await supabase
      .from('wishes')
      .update({ ...patch, updated_at: nowIso() })
      .eq('id', req.params.id)
      .in('user_id', sharedIds)
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds(sharedIds);
    return res.json({ wish: mapWish(data, authorMap) });
  })
);

router.delete(
  '/wishes/:id',
  requireAuth,
  withAsync(async (req, res) => {
    // Only the author can delete
    const { error } = await supabase
      .from('wishes')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.userId);
    if (error) throw error;
    return res.status(204).send();
  })
);

export default router;
