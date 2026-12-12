/** focus 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
const { RANDOM_ROTATIONS, MEMORY_TITLE_MAX_LENGTH, EVENT_TITLE_MAX_LENGTH, EVENT_SUBTITLE_MAX_LENGTH, EVENT_TYPE_MAX_LENGTH, MEMORY_CREATE_DEDUP_TTL_MS, EVENT_CREATE_DEDUP_TTL_MS, memoryCreateInFlight, memoryCreateRecent, eventCreateInFlight, eventCreateRecent, fireAndForget, isPendingBindingConflict, isLikelySupabaseNetworkError, pickRandomRotation, normalizeMemoryRotation, normalizeRequiredText, normalizeOptionalText, normalizeDateOnlyString, parseStrictDateOnlyString, parseOptionalStrictDate, buildMemoryCreateDedupKey, pruneRecentMemoryCreateMap, buildEventCreateDedupKey, pruneRecentEventCreateMap, computeYearStats, mapWithConcurrency, parsePaginationQuery, buildPaginationMeta, buildPaginationMetaWithoutCount, buildSharedUserIds, loadUserMapByIds, loadMemoriesByUsers, loadYearStatsByUsers, loadEventsByUsers, PERIOD_FLOW_LEVELS, PERIOD_MOOD_CANONICAL, FOCUS_TIMER_MODES, FOCUS_TIMER_DEFAULT_INITIAL_SECONDS, FOCUS_TIMER_MIN_INITIAL_SECONDS, FOCUS_TIMER_MAX_INITIAL_SECONDS, FOCUS_TIMER_MAX_CURRENT_SECONDS, clampNonNegativeInt, toDateOnly, normalizePeriodMood, mapFocusStats, mapFocusTimerState, computeFocusTimerCurrentSeconds, ensureFocusStatsRow, ensureFocusTimerStateRow, mapPeriodAuthor, mapPeriodEntry, cleanupUploadedImages, mapMemoryForResponse, mapMemoriesForResponse, createBindingRequest, loadLatestPendingByRequester, loadLatestPendingByTarget, expireStalePendingBindingsForPair, getConnectPendingState, expirePendingBindingsForRequester, expirePendingBindingsForTarget, applyBindingAcceptance, loadFuzzyHealthFlags, DIARY_CONTENT_MAX_LENGTH, mapDiaryEntry, WISH_TITLE_MAX_LENGTH, WISH_LINK_MAX_LENGTH, mapWish, VALID_MOODS, MOOD_NOTE_MAX_LENGTH, mapDailyMood, THUMBKISS_WINDOW_SECONDS, mapThumbkissSession, unsubscribeHandler } = __services;

const router = Router();

router.get(
  '/focus/stats',
  requireAuth,
  withAsync(async (req, res) => {
    const today = toDateOnly();
    let row = await ensureFocusStatsRow(req.userId);

    const staleTodayCounters =
      row.last_focus_date &&
      row.last_focus_date !== today &&
      (clampNonNegativeInt(row.today_focus_minutes) > 0 || clampNonNegativeInt(row.today_sessions) > 0);

    if (staleTodayCounters) {
      const { data: resetRow, error: resetError } = await supabase
        .from('focus_stats')
        .update({
          today_focus_minutes: 0,
          today_sessions: 0,
          updated_at: nowIso(),
        })
        .eq('user_id', req.userId)
        .select('*')
        .single();
      if (resetError) throw resetError;
      row = resetRow;
    }

    return res.json({ stats: mapFocusStats(row) });
  })
);

router.get(
  '/focus/timer-state',
  requireAuth,
  withAsync(async (req, res) => {
    const row = await ensureFocusTimerStateRow(req.userId);
    const currentSeconds = computeFocusTimerCurrentSeconds(row);
    return res.json({ timerState: mapFocusTimerState(row, currentSeconds) });
  })
);

router.patch(
  '/focus/timer-state',
  requireAuth,
  withAsync(async (req, res) => {
    const body = req.body || {};
    const existing = await ensureFocusTimerStateRow(req.userId);

    const hasMode = Object.prototype.hasOwnProperty.call(body, 'mode');
    const hasInitialSeconds = Object.prototype.hasOwnProperty.call(body, 'initialSeconds');
    const hasCurrentSeconds = Object.prototype.hasOwnProperty.call(body, 'currentSeconds');
    const hasIsActive = Object.prototype.hasOwnProperty.call(body, 'isActive');
    const hasStartedAt = Object.prototype.hasOwnProperty.call(body, 'startedAt');

    let mode = String(existing.mode || 'countdown');
    if (hasMode) {
      const normalizedMode = String(body.mode || '').trim();
      if (!FOCUS_TIMER_MODES.has(normalizedMode)) {
        throw buildHttpError(400, 'mode 仅支持 countdown 或 countup');
      }
      mode = normalizedMode;
    }

    let initialSeconds = clampNonNegativeInt(existing.initial_seconds) || FOCUS_TIMER_DEFAULT_INITIAL_SECONDS;
    if (hasInitialSeconds) {
      const parsed = Number.parseInt(String(body.initialSeconds ?? ''), 10);
      if (!Number.isFinite(parsed) || parsed < FOCUS_TIMER_MIN_INITIAL_SECONDS || parsed > FOCUS_TIMER_MAX_INITIAL_SECONDS) {
        throw buildHttpError(
          400,
          `initialSeconds 必须在 ${FOCUS_TIMER_MIN_INITIAL_SECONDS} 到 ${FOCUS_TIMER_MAX_INITIAL_SECONDS} 之间`
        );
      }
      initialSeconds = parsed;
    }

    let currentSeconds = clampNonNegativeInt(existing.current_seconds);
    if (hasCurrentSeconds) {
      const parsed = Number.parseInt(String(body.currentSeconds ?? ''), 10);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > FOCUS_TIMER_MAX_CURRENT_SECONDS) {
        throw buildHttpError(400, `currentSeconds 必须在 0 到 ${FOCUS_TIMER_MAX_CURRENT_SECONDS} 之间`);
      }
      currentSeconds = parsed;
    }

    let isActive = Boolean(existing.is_active);
    if (hasIsActive) {
      isActive = body.isActive === true;
    }

    let startedAt = existing.started_at || null;
    if (hasStartedAt) {
      if (!body.startedAt) {
        startedAt = null;
      } else {
        const parsedMs = Date.parse(String(body.startedAt));
        if (!Number.isFinite(parsedMs)) {
          throw buildHttpError(400, 'startedAt 必须是有效的 ISO 时间');
        }
        startedAt = new Date(parsedMs).toISOString();
      }
    }

    if (mode === 'countdown') {
      currentSeconds = Math.min(currentSeconds, initialSeconds);
    }

    // Countup timers legitimately start at 0; only countdown needs a positive
    // remaining time to be "active". Without this guard the server silently
    // forces isActive=false every time the user presses Start in countup mode.
    if (isActive && currentSeconds <= 0 && mode === 'countdown') {
      isActive = false;
      startedAt = null;
    }

    if (!isActive) {
      startedAt = null;
    } else if (!startedAt) {
      startedAt = nowIso();
    }

    const { data: updatedRow, error: updateError } = await supabase
      .from('focus_timer_state')
      .upsert(
        {
          user_id: req.userId,
          mode,
          initial_seconds: initialSeconds,
          current_seconds: currentSeconds,
          is_active: isActive,
          started_at: startedAt,
          updated_at: nowIso(),
        },
        { onConflict: 'user_id' }
      )
      .select('*')
      .single();
    if (updateError) throw updateError;

    const liveCurrentSeconds = computeFocusTimerCurrentSeconds(updatedRow);
    return res.json({ timerState: mapFocusTimerState(updatedRow, liveCurrentSeconds) });
  })
);

router.patch(
  '/focus/stats/complete-session',
  requireAuth,
  withAsync(async (req, res) => {
    const focusMinutesRaw = Number.parseInt(String(req.body?.focusMinutes ?? ''), 10);
    if (!Number.isFinite(focusMinutesRaw) || focusMinutesRaw < 1 || focusMinutesRaw > 240) {
      throw buildHttpError(400, 'focusMinutes 必须在 1 到 240 之间');
    }
    const focusMinutes = focusMinutesRaw;

    // Read-modify-write in JS lost increments when two devices finished a session at the
    // same time; the counters and streak are now computed inside one locked transaction.
    const { data: updatedRow, error: rpcError } = await supabase.rpc('complete_focus_session', {
      p_user_id: req.userId,
      p_focus_minutes: focusMinutes,
      p_today: toDateOnly(),
    });
    if (rpcError) throw rpcError;

    return res.json({ ok: true, stats: mapFocusStats(updatedRow) });
  })
);

export default router;
