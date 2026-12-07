/** bindings 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
  '/bindings/pending',
  requireAuth,
  withAsync(async (req, res) => {
    fireAndForget(expirePendingBindingsForTarget(req.userId), 'expire-target-pending-bindings');

    const { data: pendingRows, error: pendingError } = await supabase
      .from('binding_requests')
      .select('id,requester_user_id,invite_code,created_at,expires_at')
      .eq('target_user_id', req.userId)
      .eq('status', 'pending')
      .gte('expires_at', nowIso())
      .order('created_at', { ascending: false })
      .limit(30);
    if (pendingError) throw pendingError;

    const dedupedRows = [];
    const seenRequesterIds = new Set();
    for (const row of pendingRows || []) {
      if (seenRequesterIds.has(row.requester_user_id)) continue;
      seenRequesterIds.add(row.requester_user_id);
      dedupedRows.push(row);
    }

    const requesterIds = Array.from(new Set(dedupedRows.map((x) => x.requester_user_id)));
    let requesterMap = new Map();
    if (requesterIds.length > 0) {
      const { data: requesterRows, error: requesterError } = await supabase
        .from('users')
        .select('id,name,email,invitation_code')
        .in('id', requesterIds);
      if (requesterError) throw requesterError;
      requesterMap = new Map((requesterRows || []).map((row) => [row.id, row]));
    }

    const requests = dedupedRows
      .map((row) => {
        const requester = requesterMap.get(row.requester_user_id);
        if (!requester) return null;
        return {
          id: row.id,
          inviteCode: row.invite_code,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
          requester: {
            id: requester.id,
            name: requester.name || '',
            email: requester.email,
            invitationCode: requester.invitation_code || '',
          },
        };
      })
      .filter(Boolean);

    return res.json({ requests });
  })
);

router.post(
  '/bindings/:id/respond',
  requireAuth,
  withAsync(async (req, res) => {
    const requestId = String(req.params?.id || '').trim();
    const action = String(req.body?.action || '')
      .trim()
      .toLowerCase();

    if (!requestId) throw buildHttpError(400, '缺少请求ID');
    if (!['accept', 'reject'].includes(action)) {
      throw buildHttpError(400, 'action 仅支持 accept 或 reject');
    }

    const { data: bindRequest, error: bindRequestError } = await supabase
      .from('binding_requests')
      .select('*')
      .eq('id', requestId)
      .eq('target_user_id', req.userId)
      .eq('status', 'pending')
      .maybeSingle();
    if (bindRequestError) throw bindRequestError;
    if (!bindRequest) {
      throw buildHttpError(404, '绑定请求不存在或已处理');
    }

    if (new Date(bindRequest.expires_at).getTime() < Date.now()) {
      await supabase.from('binding_requests').update({ status: 'expired' }).eq('id', bindRequest.id);
      throw buildHttpError(400, '绑定请求已过期');
    }

    if (action === 'reject') {
      const { error: rejectError } = await supabase
        .from('binding_requests')
        .update({ status: 'rejected', confirmed_at: nowIso() })
        .eq('id', bindRequest.id);
      if (rejectError) throw rejectError;

      const [requester, target] = await Promise.all([
        getUserById(bindRequest.requester_user_id),
        getUserById(bindRequest.target_user_id),
      ]);

      if (requester && target) {
        fireAndForget(
          addNotification(
            requester.id,
            '绑定请求被拒绝',
            `${target.name || target.email} 已拒绝你的绑定请求。`,
            'interaction'
          ),
          'notify-bind-reject-requester'
        );
      }

      const currentUser = await getUserById(req.userId);
      const settings = await ensureUserSettings(req.userId, Boolean(currentUser?.partner_id));

      return res.json({
        ok: true,
        action,
        message: '已拒绝绑定请求',
        settings: mapSettings(settings, currentUser),
      });
    }

    const { target } = await applyBindingAcceptance(bindRequest);
    const settings = await ensureUserSettings(target.id, true);

    return res.json({
      ok: true,
      action,
      message: '已同意绑定请求',
      settings: mapSettings(settings, target),
    });
  })
);

export default router;
