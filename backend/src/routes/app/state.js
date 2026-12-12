/** state 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
import { loadCoupleMemberIds, resolveCouple } from '../../couple.js';
const { RANDOM_ROTATIONS, MEMORY_TITLE_MAX_LENGTH, EVENT_TITLE_MAX_LENGTH, EVENT_SUBTITLE_MAX_LENGTH, EVENT_TYPE_MAX_LENGTH, MEMORY_CREATE_DEDUP_TTL_MS, EVENT_CREATE_DEDUP_TTL_MS, memoryCreateInFlight, memoryCreateRecent, eventCreateInFlight, eventCreateRecent, fireAndForget, isPendingBindingConflict, isLikelySupabaseNetworkError, pickRandomRotation, normalizeMemoryRotation, normalizeRequiredText, normalizeOptionalText, normalizeDateOnlyString, parseStrictDateOnlyString, parseOptionalStrictDate, buildMemoryCreateDedupKey, pruneRecentMemoryCreateMap, buildEventCreateDedupKey, pruneRecentEventCreateMap, computeYearStats, mapWithConcurrency, parsePaginationQuery, buildPaginationMeta, buildPaginationMetaWithoutCount, buildSharedUserIds, loadUserMapByIds, loadMemoriesByUsers, loadYearStatsByUsers, loadEventsByUsers, loadMemoriesByCouple, loadYearStatsByCouple, loadEventsByCouple, PERIOD_FLOW_LEVELS, PERIOD_MOOD_CANONICAL, FOCUS_TIMER_MODES, FOCUS_TIMER_DEFAULT_INITIAL_SECONDS, FOCUS_TIMER_MIN_INITIAL_SECONDS, FOCUS_TIMER_MAX_INITIAL_SECONDS, FOCUS_TIMER_MAX_CURRENT_SECONDS, clampNonNegativeInt, toDateOnly, normalizePeriodMood, mapFocusStats, mapFocusTimerState, computeFocusTimerCurrentSeconds, ensureFocusStatsRow, ensureFocusTimerStateRow, mapPeriodAuthor, mapPeriodEntry, cleanupUploadedImages, mapMemoryForResponse, mapMemoriesForResponse, createBindingRequest, loadLatestPendingByRequester, loadLatestPendingByTarget, expireStalePendingBindingsForPair, getConnectPendingState, expirePendingBindingsForRequester, expirePendingBindingsForTarget, applyBindingAcceptance, loadFuzzyHealthFlags, DIARY_CONTENT_MAX_LENGTH, mapDiaryEntry, WISH_TITLE_MAX_LENGTH, WISH_LINK_MAX_LENGTH, mapWish, VALID_MOODS, MOOD_NOTE_MAX_LENGTH, mapDailyMood, THUMBKISS_WINDOW_SECONDS, mapThumbkissSession, unsubscribeHandler } = __services;

const router = Router();

router.get(
  '/app/state',
  requireAuth,
  withAsync(async (req, res) => {
    const user = await getUserById(req.userId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    const { coupleId } = await resolveCouple(req.userId);
    const memberIds = await loadCoupleMemberIds(coupleId);

    const pagination = parsePaginationQuery(req.query);
    const includeYearStats = String(req.query?.includeYearStats || '').trim() !== '0';
    const includeCount = String(req.query?.includeCount || '').trim() !== '0';
    const [
      memoriesResult,
      events,
      { data: settings, error: settingsError },
      yearStats,
      authorMap,
    ] = await Promise.all([
      loadMemoriesByCouple(coupleId, pagination, { includeCount }),
      loadEventsByCouple(coupleId),
      supabase.from('user_settings').select('*').eq('user_id', req.userId).maybeSingle(),
      includeYearStats ? (pagination.enabled ? loadYearStatsByCouple(coupleId) : Promise.resolve(null)) : Promise.resolve(null),
      loadUserMapByIds(memberIds),
    ]);

    if (settingsError) throw settingsError;

    const memories = memoriesResult.rows || [];
    const finalSettings =
      settings || {
        together_date: config.defaultTogetherDate,
        is_connected: Boolean(user.partner_id),
      };

    const mappedMemories = await mapMemoriesForResponse(memories, authorMap);

    fireAndForget(ensureUserSettings(req.userId, Boolean(user.partner_id)), 'ensure-settings-app-state');

    const response = {
      memories: mappedMemories,
      events: (events || []).map((row) => mapEvent(row, authorMap.get(row.user_id))),
      settings: mapSettings(finalSettings, user),
      memoryPagination: memoriesResult.pagination,
    };

    if (includeYearStats) {
      response.yearStats = yearStats || computeYearStats(memories);
    }

    return res.json(response);
  })
);

export default router;
