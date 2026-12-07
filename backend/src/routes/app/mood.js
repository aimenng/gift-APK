/** mood 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
  '/mood',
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
      .from('daily_mood_entries')
      .select('*')
      .in('user_id', sharedIds)
      .order('entry_date', { ascending: false })
      .limit(90);
    if (error) throw error;

    const [authorMap, fuzzyFlags] = await Promise.all([
      loadUserMapByIds(sharedIds),
      loadFuzzyHealthFlags(sharedIds),
    ]);

    const entries = (rows || []).map((r) =>
      redactMoodEntry(mapDailyMood(r, authorMap), r.user_id === req.userId, Boolean(fuzzyFlags.get(r.user_id)))
    );

    return res.json({ entries });
  })
);

router.post(
  '/mood',
  requireAuth,
  withAsync(async (req, res) => {
    const moodRaw = typeof req.body?.mood === 'string' ? req.body.mood.trim().toLowerCase() : '';
    if (!VALID_MOODS.has(moodRaw)) {
      throw buildHttpError(400, 'mood 必须是 happy/calm/sad/anxious/angry 之一');
    }
    const noteRaw = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const note = noteRaw.slice(0, MOOD_NOTE_MAX_LENGTH) || null;
    const dateStr = parseOptionalStrictDate(req.body?.date, 'date');
    const entryDate = dateStr || new Date().toISOString().slice(0, 10);

    const { data, error } = await supabase
      .from('daily_mood_entries')
      .upsert(
        { user_id: req.userId, mood: moodRaw, note, entry_date: entryDate },
        { onConflict: 'user_id,entry_date' }
      )
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ entry: mapDailyMood(data, authorMap) });
  })
);

router.delete(
  '/mood/:date',
  requireAuth,
  withAsync(async (req, res) => {
    const dateStr = parseStrictDateOnlyString(req.params.date);
    if (!dateStr) throw buildHttpError(400, 'date 参数无效，必须是 YYYY-MM-DD');
    const { error } = await supabase
      .from('daily_mood_entries')
      .delete()
      .eq('user_id', req.userId)
      .eq('entry_date', dateStr);
    if (error) throw error;
    return res.status(204).send();
  })
);

export default router;
