/** memories 领域路由（从 appRoutes.js 拆出，逻辑未改） */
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
  '/memories',
  requireAuth,
  withAsync(async (req, res) => {
    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');
    const sharedUserIds = buildSharedUserIds(user);

    const pagination = parsePaginationQuery(req.query);
    const includeYearStats =
      !pagination.enabled || String(req.query?.includeYearStats || '').trim() === '1';
    const includeCount = String(req.query?.includeCount || '').trim() !== '0';

    const [memoriesResult, yearStats, authorMap] = await Promise.all([
      loadMemoriesByUsers(sharedUserIds, pagination, { includeCount }),
      includeYearStats ? loadYearStatsByUsers(sharedUserIds) : Promise.resolve(null),
      loadUserMapByIds(sharedUserIds),
    ]);

    const mappedMemories = await mapMemoriesForResponse(memoriesResult.rows || [], authorMap);

    const response = {
      memories: mappedMemories,
      memoryPagination: memoriesResult.pagination,
    };

    if (includeYearStats) {
      response.yearStats = yearStats || [];
    }

    return res.json(response);
  })
);

router.post(
  '/memories',
  requireAuth,
  withAsync(async (req, res) => {
    const { title, date, image, rotation } = req.body || {};
    if (!title || !date || !image) {
      throw buildHttpError(400, 'title、date、image 为必填项');
    }

    const normalizedTitle = normalizeRequiredText(title, 'title', MEMORY_TITLE_MAX_LENGTH);
    const normalizedDate = normalizeDateOnlyString(date);
    assertDateString(normalizedDate, 'date');
    const normalizedRotation = normalizeMemoryRotation(rotation);

    validateMemoryImageInput(image);

    pruneRecentMemoryCreateMap();
    const dedupKey = buildMemoryCreateDedupKey(req.userId, normalizedTitle, normalizedDate, image);
    const recent = memoryCreateRecent.get(dedupKey);
    if (recent && Date.now() - recent.at <= MEMORY_CREATE_DEDUP_TTL_MS) {
      return res.status(200).json({ memory: recent.memory, deduped: true });
    }

    if (memoryCreateInFlight.has(dedupKey)) {
      const inFlightMemory = await memoryCreateInFlight.get(dedupKey);
      return res.status(200).json({ memory: inFlightMemory, deduped: true });
    }

    const createMemoryTask = (async () => {
      let imageValue = image;
      let uploadedStorageKey = null;
      try {
        const persisted = await persistMemoryImageDetailed(image, req.userId);
        imageValue = persisted.image;
        uploadedStorageKey = persisted.storageKey;
      } catch (error) {
        if (error?.status) {
          throw error;
        }
        console.warn('[memory-image-upload] fallback to inline image:', error?.message || error);
      }

      const memoryPayload = {
        user_id: req.userId,
        title: normalizedTitle,
        date: normalizedDate,
        image: imageValue,
        rotation: normalizedRotation || pickRandomRotation(),
      };

      try {
        const { data, error } = await supabase.from('memories').insert(memoryPayload).select('*').single();
        if (error) throw error;
        return await mapMemoryForResponse(data);
      } catch (error) {
        await cleanupUploadedImages([uploadedStorageKey], 'memory-create-cleanup');
        throw error;
      }
    })();

    memoryCreateInFlight.set(dedupKey, createMemoryTask);
    try {
      const createdMemory = await createMemoryTask;
      memoryCreateRecent.set(dedupKey, { at: Date.now(), memory: createdMemory });
      return res.status(201).json({ memory: createdMemory });
    } finally {
      memoryCreateInFlight.delete(dedupKey);
    }
  })
);

router.post(
  '/memories/batch',
  requireAuth,
  withAsync(async (req, res) => {
    const items = Array.isArray(req.body?.memories) ? req.body.memories : [];
    if (items.length === 0) {
      throw buildHttpError(400, 'memories 为必填项');
    }
    if (items.length > 30) {
      throw buildHttpError(400, '单次最多上传 30 张图片');
    }

    const uploadedStorageKeys = [];
    let rows = [];

    try {
      // Keep concurrency conservative to reduce Supabase storage timeout probability on mobile networks.
      rows = await mapWithConcurrency(items, 2, async (item, index) => {
        const title = normalizeRequiredText(item?.title, 'title', MEMORY_TITLE_MAX_LENGTH);
        const date = normalizeDateOnlyString(item?.date);
        const image = String(item?.image || '');
        const rotation = normalizeMemoryRotation(item?.rotation);
        if (!title || !date || !image) {
          throw buildHttpError(400, `第 ${index + 1} 项缺少 title/date/image`);
        }
        assertDateString(date, 'date');

        validateMemoryImageInput(image);

        let imageValue = image;
        try {
          const persisted = await persistMemoryImageDetailed(image, req.userId);
          imageValue = persisted.image;
          if (persisted.storageKey) {
            uploadedStorageKeys.push(persisted.storageKey);
          }
        } catch (error) {
          if (error?.status) {
            throw error;
          }
          console.warn('[memory-image-upload-batch] fallback to inline image:', error?.message || error);
        }

        return {
          user_id: req.userId,
          title,
          date,
          image: imageValue,
          rotation: rotation || pickRandomRotation(),
        };
      });
    } catch (error) {
      await cleanupUploadedImages(uploadedStorageKeys, 'memory-batch-preprocess-cleanup');
      throw error;
    }

    try {
      const { data, error } = await supabase.from('memories').insert(rows).select('*');
      if (error) throw error;
      const mappedMemories = await mapMemoriesForResponse(data || []);
      return res.status(201).json({
        memories: mappedMemories,
      });
    } catch (error) {
      await cleanupUploadedImages(uploadedStorageKeys, 'memory-batch-create-cleanup');
      throw error;
    }
  })
);

router.patch(
  '/memories/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const payload = {};
    const { title, date, image, rotation } = req.body || {};

    const { data: existingMemory, error: existingError } = await supabase
      .from('memories')
      .select('id,user_id,image')
      .eq('id', req.params.id)
      .eq('user_id', req.userId)
      .maybeSingle();
    if (existingError) throw existingError;
    if (!existingMemory) throw buildHttpError(404, '回忆不存在');

    if (typeof title === 'string') {
      payload.title = normalizeRequiredText(title, 'title', MEMORY_TITLE_MAX_LENGTH);
    }
    if (typeof date === 'string') {
      const normalizedDate = normalizeDateOnlyString(date);
      assertDateString(normalizedDate, 'date');
      payload.date = normalizedDate;
    }
    let uploadedStorageKey = null;
    if (typeof image === 'string') {
      validateMemoryImageInput(image);
      try {
        const persisted = await persistMemoryImageDetailed(image, req.userId);
        payload.image = persisted.image;
        uploadedStorageKey = persisted.storageKey;
      } catch (error) {
        if (error?.status) {
          throw error;
        }
        console.warn('[memory-image-update] fallback to inline image:', error?.message || error);
        payload.image = image;
      }
    }
    if (typeof rotation === 'string') {
      const normalizedRotation = normalizeMemoryRotation(rotation);
      if (!normalizedRotation) {
        throw buildHttpError(400, 'rotation 参数无效');
      }
      payload.rotation = normalizedRotation;
    }
    if (Object.keys(payload).length === 0) throw buildHttpError(400, '没有可更新的字段');

    const previousStorageKey = extractStorageKeyFromImage(existingMemory.image);

    try {
      const { data, error } = await supabase
        .from('memories')
        .update(payload)
        .eq('id', req.params.id)
        .eq('user_id', req.userId)
        .select('*')
        .single();

      if (error) throw error;
      const nextStorageKey = extractStorageKeyFromImage(data.image);
      if (previousStorageKey && previousStorageKey !== nextStorageKey) {
        fireAndForget(
          cleanupUploadedImages([previousStorageKey], 'memory-update-previous-image-cleanup'),
          'memory-update-previous-image-cleanup'
        );
      }
      return res.json({ memory: await mapMemoryForResponse(data) });
    } catch (error) {
      await cleanupUploadedImages([uploadedStorageKey], 'memory-update-cleanup');
      throw error;
    }
  })
);

router.delete(
  '/memories/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const { data: existingMemory, error: existingError } = await supabase
      .from('memories')
      .select('id,image')
      .eq('id', req.params.id)
      .eq('user_id', req.userId)
      .maybeSingle();
    if (existingError) throw existingError;
    if (!existingMemory) throw buildHttpError(404, '回忆不存在');

    const previousStorageKey = extractStorageKeyFromImage(existingMemory.image);

    const { error } = await supabase.from('memories').delete().eq('id', req.params.id).eq('user_id', req.userId);
    if (error) throw error;
    await cleanupUploadedImages([previousStorageKey], 'memory-delete-cleanup');
    return res.status(204).send();
  })
);

export default router;
