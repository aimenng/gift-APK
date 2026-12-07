/** diary 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
  '/diary',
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
      .from('diary_entries')
      .select('*')
      .in('user_id', sharedIds)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw error;

    // Filter: private entries are only visible to their author
    const visible = (rows || []).filter(
      (r) => !r.is_private || r.user_id === req.userId
    );

    const authorMap = await loadUserMapByIds(sharedIds);
    const entries = visible.map((r) => mapDiaryEntry(r, authorMap));
    return res.json({ entries });
  })
);

router.post(
  '/diary',
  requireAuth,
  withAsync(async (req, res) => {
    const content = normalizeRequiredText(req.body?.content, 'content', DIARY_CONTENT_MAX_LENGTH);
    const dateStr = parseOptionalStrictDate(req.body?.date, 'date');
    const entryDate = dateStr || new Date().toISOString().slice(0, 10);
    const moodRaw = typeof req.body?.mood === 'string' ? req.body.mood.trim() : '';
    const mood = moodRaw.slice(0, 20) || null;
    const isPrivate = req.body?.isPrivate !== false; // default true

    const { data, error } = await supabase
      .from('diary_entries')
      .insert({
        user_id: req.userId,
        content,
        mood,
        entry_date: entryDate,
        is_private: isPrivate,
      })
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ entry: mapDiaryEntry(data, authorMap) });
  })
);

router.patch(
  '/diary/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const entryId = req.params.id;
    const patch = {};

    if (typeof req.body?.content === 'string') {
      patch.content = normalizeRequiredText(req.body.content, 'content', DIARY_CONTENT_MAX_LENGTH);
    }
    if (typeof req.body?.mood === 'string') {
      const m = req.body.mood.trim();
      patch.mood = m.slice(0, 20) || null;
    }
    if (typeof req.body?.isPrivate === 'boolean') {
      patch.is_private = req.body.isPrivate;
    }
    if (typeof req.body?.date === 'string') {
      patch.entry_date = parseOptionalStrictDate(req.body.date, 'date');
    }

    const { data, error } = await supabase
      .from('diary_entries')
      .update({ ...patch, updated_at: nowIso() })
      .eq('id', entryId)
      .eq('user_id', req.userId)
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ entry: mapDiaryEntry(data, authorMap) });
  })
);

router.delete(
  '/diary/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const { error } = await supabase
      .from('diary_entries')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.userId);
    if (error) throw error;
    return res.status(204).send();
  })
);

export default router;
