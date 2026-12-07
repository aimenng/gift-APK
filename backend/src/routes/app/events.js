/** events 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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

router.post(
  '/events',
  requireAuth,
  withAsync(async (req, res) => {
    const { title, subtitle, date, type, image } = req.body || {};
    if (!title || !date || !type) {
      throw buildHttpError(400, 'title、date、type 为必填项');
    }

    const normalizedTitle = normalizeRequiredText(title, 'title', EVENT_TITLE_MAX_LENGTH);
    const normalizedDate = normalizeDateOnlyString(date);
    const normalizedType = normalizeRequiredText(type, 'type', EVENT_TYPE_MAX_LENGTH);
    const normalizedSubtitle = normalizeOptionalText(subtitle, 'subtitle', EVENT_SUBTITLE_MAX_LENGTH);
    assertDateString(normalizedDate, 'date');

    pruneRecentEventCreateMap();
    const dedupKey = buildEventCreateDedupKey(
      req.userId,
      normalizedTitle,
      normalizedSubtitle,
      normalizedDate,
      normalizedType
    );

    const recent = eventCreateRecent.get(dedupKey);
    if (recent && Date.now() - recent.at <= EVENT_CREATE_DEDUP_TTL_MS) {
      return res.status(200).json({ event: recent.event, deduped: true });
    }

    if (eventCreateInFlight.has(dedupKey)) {
      const inFlightEvent = await eventCreateInFlight.get(dedupKey);
      return res.status(200).json({ event: inFlightEvent, deduped: true });
    }

    const createEventTask = (async () => {
      const payload = {
        user_id: req.userId,
        title: normalizedTitle,
        subtitle: normalizedSubtitle,
        date: normalizedDate,
        type: normalizedType,
        image: image || '',
      };

      const { data, error } = await supabase.from('events').insert(payload).select('*').single();
      if (error) throw error;
      return mapEvent(data);
    })();

    eventCreateInFlight.set(dedupKey, createEventTask);
    try {
      const createdEvent = await createEventTask;
      eventCreateRecent.set(dedupKey, { at: Date.now(), event: createdEvent });
      return res.status(201).json({ event: createdEvent });
    } finally {
      eventCreateInFlight.delete(dedupKey);
    }
  })
);

router.patch(
  '/events/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const payload = {};
    const { title, subtitle, date, type, image } = req.body || {};
    if (typeof title === 'string') {
      payload.title = normalizeRequiredText(title, 'title', EVENT_TITLE_MAX_LENGTH);
    }
    if (typeof subtitle === 'string') {
      payload.subtitle = normalizeOptionalText(subtitle, 'subtitle', EVENT_SUBTITLE_MAX_LENGTH);
    }
    if (typeof date === 'string') {
      const normalizedDate = normalizeDateOnlyString(date);
      assertDateString(normalizedDate, 'date');
      payload.date = normalizedDate;
    }
    if (typeof type === 'string') {
      payload.type = normalizeRequiredText(type, 'type', EVENT_TYPE_MAX_LENGTH);
    }
    if (typeof image === 'string') payload.image = image;
    if (Object.keys(payload).length === 0) throw buildHttpError(400, '没有可更新的字段');

    const { data, error } = await supabase
      .from('events')
      .update(payload)
      .eq('id', req.params.id)
      .eq('user_id', req.userId)
      .select('*')
      .single();
    if (error) throw error;
    return res.json({ event: mapEvent(data) });
  })
);

router.delete(
  '/events/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const { error } = await supabase.from('events').delete().eq('id', req.params.id).eq('user_id', req.userId);
    if (error) throw error;
    return res.status(204).send();
  })
);

export default router;
