/** period 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
  '/period-tracker',
  requireAuth,
  withAsync(async (req, res) => {
    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');

    const start = String(req.query?.start || '').trim();
    const end = String(req.query?.end || '').trim();
    if (start) assertDateString(start, 'start');
    if (end) assertDateString(end, 'end');

    const sharedUserIds = buildSharedUserIds(user);

    let query = supabase
      .from('period_tracker_entries')
      .select('*')
      .in('user_id', sharedUserIds)
      .order('entry_date', { ascending: false })
      .order('updated_at', { ascending: false })
      .limit(1500);

    if (start) query = query.gte('entry_date', start);
    if (end) query = query.lte('entry_date', end);

    const [{ data, error }, authorMap, fuzzyFlags] = await Promise.all([
      query,
      loadUserMapByIds(sharedUserIds),
      loadFuzzyHealthFlags(sharedUserIds),
    ]);
    if (error) throw error;

    const entries = (data || []).map((row) =>
      redactPeriodEntry(
        mapPeriodEntry(row, authorMap.get(row.user_id)),
        row.user_id === req.userId,
        Boolean(fuzzyFlags.get(row.user_id))
      )
    );

    return res.json({ entries });
  })
);

router.patch(
  '/period-tracker/:date',
  requireAuth,
  withAsync(async (req, res) => {
    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');

    const entryDate = String(req.params?.date || '').trim();
    assertDateString(entryDate, 'date');

    const isPeriod = req.body?.isPeriod === true;
    const moodRaw = typeof req.body?.mood === 'string' ? req.body.mood.trim() : '';
    const mood = normalizePeriodMood(moodRaw);
    const flowRaw = typeof req.body?.flow === 'string' ? req.body.flow.trim().toLowerCase() : '';
    const flow = PERIOD_FLOW_LEVELS.has(flowRaw) ? flowRaw : null;

    if ((user.gender || 'male') === 'male' && isPeriod) {
      throw buildHttpError(400, '男性账号不能标记经期状态');
    }

    const effectiveFlow = isPeriod ? flow : null;

    if (!isPeriod && !mood && !effectiveFlow) {
      const { error: deleteError } = await supabase
        .from('period_tracker_entries')
        .delete()
        .eq('user_id', req.userId)
        .eq('entry_date', entryDate);
      if (deleteError) throw deleteError;
      return res.json({ ok: true, entry: null });
    }

    const { data, error } = await supabase
      .from('period_tracker_entries')
      .upsert(
        {
          user_id: req.userId,
          entry_date: entryDate,
          is_period: isPeriod,
          mood,
          flow: effectiveFlow,
        },
        { onConflict: 'user_id,entry_date' }
      )
      .select('*')
      .single();
    if (error) throw error;

    const userWithResolvedAvatar = {
      ...user,
      avatar: await resolveMemoryImageUrl(normalizeAvatar(user.avatar)),
    };

    return res.json({
      ok: true,
      entry: mapPeriodEntry(data, userWithResolvedAvatar),
    });
  })
);

export default router;
