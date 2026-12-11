/** thumbkiss 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
import { notifyChangeSoon } from '../../notify.js';
const { RANDOM_ROTATIONS, MEMORY_TITLE_MAX_LENGTH, EVENT_TITLE_MAX_LENGTH, EVENT_SUBTITLE_MAX_LENGTH, EVENT_TYPE_MAX_LENGTH, MEMORY_CREATE_DEDUP_TTL_MS, EVENT_CREATE_DEDUP_TTL_MS, memoryCreateInFlight, memoryCreateRecent, eventCreateInFlight, eventCreateRecent, fireAndForget, isPendingBindingConflict, isLikelySupabaseNetworkError, pickRandomRotation, normalizeMemoryRotation, normalizeRequiredText, normalizeOptionalText, normalizeDateOnlyString, parseStrictDateOnlyString, parseOptionalStrictDate, buildMemoryCreateDedupKey, pruneRecentMemoryCreateMap, buildEventCreateDedupKey, pruneRecentEventCreateMap, computeYearStats, mapWithConcurrency, parsePaginationQuery, buildPaginationMeta, buildPaginationMetaWithoutCount, buildSharedUserIds, loadUserMapByIds, loadMemoriesByUsers, loadYearStatsByUsers, loadEventsByUsers, PERIOD_FLOW_LEVELS, PERIOD_MOOD_CANONICAL, FOCUS_TIMER_MODES, FOCUS_TIMER_DEFAULT_INITIAL_SECONDS, FOCUS_TIMER_MIN_INITIAL_SECONDS, FOCUS_TIMER_MAX_INITIAL_SECONDS, FOCUS_TIMER_MAX_CURRENT_SECONDS, clampNonNegativeInt, toDateOnly, normalizePeriodMood, mapFocusStats, mapFocusTimerState, computeFocusTimerCurrentSeconds, ensureFocusStatsRow, ensureFocusTimerStateRow, mapPeriodAuthor, mapPeriodEntry, cleanupUploadedImages, mapMemoryForResponse, mapMemoriesForResponse, createBindingRequest, loadLatestPendingByRequester, loadLatestPendingByTarget, expireStalePendingBindingsForPair, getConnectPendingState, expirePendingBindingsForRequester, expirePendingBindingsForTarget, applyBindingAcceptance, loadFuzzyHealthFlags, DIARY_CONTENT_MAX_LENGTH, mapDiaryEntry, WISH_TITLE_MAX_LENGTH, WISH_LINK_MAX_LENGTH, mapWish, VALID_MOODS, MOOD_NOTE_MAX_LENGTH, mapDailyMood, THUMBKISS_WINDOW_SECONDS, mapThumbkissSession, unsubscribeHandler } = __services;

const router = Router();

router.post(
  '/thumbkiss/initiate',
  requireAuth,
  withAsync(async (req, res) => {
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id,partner_id')
      .eq('id', req.userId)
      .single();
    if (userError) throw userError;
    if (!user?.partner_id) {
      throw buildHttpError(400, '尚未绑定伴侣，无法发起 Thumbkiss');
    }

    // Reuse an active session between this pair (either direction) so both
    // sides converge on the same sessionId when they press at the same time.
    const { data: active, error: activeError } = await supabase
      .from('thumbkiss_sessions')
      .select('*')
      .or(
        `and(initiator_id.eq.${req.userId},receiver_id.eq.${user.partner_id}),and(initiator_id.eq.${user.partner_id},receiver_id.eq.${req.userId})`
      )
      .in('status', ['pending', 'connected'])
      .gte('expires_at', nowIso())
      .order('created_at', { ascending: false })
      .limit(1);
    if (activeError) throw activeError;
    if (active && active.length > 0) {
      return res.json({ session: mapThumbkissSession(active[0]) });
    }

    // Expire any stale pending sessions initiated by me
    await supabase
      .from('thumbkiss_sessions')
      .update({ status: 'expired' })
      .eq('initiator_id', req.userId)
      .in('status', ['pending', 'connected']);

    const { data, error } = await supabase
      .from('thumbkiss_sessions')
      .insert({
        initiator_id: req.userId,
        receiver_id: user.partner_id,
        status: 'pending',
        expires_at: new Date(Date.now() + THUMBKISS_WINDOW_SECONDS * 1000).toISOString(),
      })
      .select('*')
      .single();
    if (error) throw error;

    // The partner is waiting on this; without a feed event they would only see
    // it on their next poll, which is most of the press window.
    notifyChangeSoon({
      userId: req.userId,
      table: 'thumbkiss_sessions',
      action: 'insert',
      recordId: data?.id ?? null,
    });

    return res.json({ session: mapThumbkissSession(data) });
  })
);

router.get(
  '/thumbkiss/pending',
  requireAuth,
  withAsync(async (req, res) => {
    const { data: rows, error } = await supabase
      .from('thumbkiss_sessions')
      .select('*')
      .eq('receiver_id', req.userId)
      .in('status', ['pending', 'connected'])
      .is('receiver_pressed_at', null)
      .gte('expires_at', nowIso())
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) throw error;

    return res.json({ session: rows && rows.length > 0 ? mapThumbkissSession(rows[0]) : null });
  })
);

router.post(
  '/thumbkiss/:id/press',
  requireAuth,
  withAsync(async (req, res) => {
    const { data: session, error: fetchError } = await supabase
      .from('thumbkiss_sessions')
      .select('*')
      .eq('id', req.params.id)
      .single();
    if (fetchError) throw fetchError;
    if (!session) throw buildHttpError(404, 'Thumbkiss 会话不存在');

    const isParticipant = session.initiator_id === req.userId || session.receiver_id === req.userId;
    if (!isParticipant) {
      throw buildHttpError(403, '无权访问该 Thumbkiss 会话');
    }

    if (session.status === 'expired') {
      throw buildHttpError(400, 'Thumbkiss 会话已过期');
    }

    // 时间已过但状态还没翻转的会话同样视为过期（与 GET /thumbkiss/:id 的自动过期一致）。
    if (
      (session.status === 'pending' || session.status === 'connected') &&
      new Date(session.expires_at) < new Date()
    ) {
      await supabase
        .from('thumbkiss_sessions')
        .update({ status: 'expired' })
        .eq('id', req.params.id);
      throw buildHttpError(400, 'Thumbkiss 会话已过期');
    }

    const now = nowIso();
    const patch = {};
    let bothPressed = false;

    if (session.initiator_id === req.userId && !session.initiator_pressed_at) {
      patch.initiator_pressed_at = now;
    } else if (session.receiver_id === req.userId && !session.receiver_pressed_at) {
      patch.receiver_pressed_at = now;
    }

    // Check if both have pressed (considering the patch we're about to apply)
    const initiatorPressed = patch.initiator_pressed_at || session.initiator_pressed_at;
    const receiverPressed = patch.receiver_pressed_at || session.receiver_pressed_at;
    bothPressed = Boolean(initiatorPressed && receiverPressed);

    if (bothPressed) {
      patch.status = 'completed';
      patch.completed_at = now;
    } else if (initiatorPressed || receiverPressed) {
      patch.status = 'connected';
    }

    const { data: updated, error: updateError } = await supabase
      .from('thumbkiss_sessions')
      .update(patch)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (updateError) throw updateError;

    notifyChangeSoon({
      userId: req.userId,
      table: 'thumbkiss_sessions',
      action: 'update',
      recordId: req.params.id,
      payload: { status: updated?.status ?? null },
    });

    return res.json({ session: mapThumbkissSession(updated) });
  })
);

router.get(
  '/thumbkiss/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const { data: session, error } = await supabase
      .from('thumbkiss_sessions')
      .select('*')
      .eq('id', req.params.id)
      .or(`initiator_id.eq.${req.userId},receiver_id.eq.${req.userId}`)
      .single();
    if (error) throw error;

    // Auto-expire if past expires_at and still pending/connected
    if (
      session &&
      (session.status === 'pending' || session.status === 'connected') &&
      new Date(session.expires_at) < new Date()
    ) {
      const { data: expired, error: expError } = await supabase
        .from('thumbkiss_sessions')
        .update({ status: 'expired' })
        .eq('id', req.params.id)
        .select('*')
        .single();
      if (expError) throw expError;
      return res.json({ session: mapThumbkissSession(expired) });
    }

    return res.json({ session: mapThumbkissSession(session) });
  })
);

export default router;
