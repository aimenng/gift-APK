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
  assertInviteCode,
  buildHttpError,
  ensureUserSettings,
  getUserByInviteCode,
  nowIso,
  syncConnectionSettings,
  todayInShanghai,
  withAsync,
} from '../../helpers.js';
import { config } from '../../config.js';
import {
  extractStorageKeyFromImage,
  persistMemoryImageDetailed,
  removeStoredMemoryImages,
  resolveMemoryImageUrl,
  validateMemoryBlurInput,
  validateMemoryImageInput,
} from '../../imageStorage.js';
import * as __services from '../../services/appServices.js';
import { notifyChangeSoon } from '../../notify.js';
import { loadCoupleMemberIds, resolveCouple } from '../../couple.js';
const { RANDOM_ROTATIONS, MEMORY_TITLE_MAX_LENGTH, EVENT_TITLE_MAX_LENGTH, EVENT_SUBTITLE_MAX_LENGTH, EVENT_TYPE_MAX_LENGTH, MEMORY_CREATE_DEDUP_TTL_MS, EVENT_CREATE_DEDUP_TTL_MS, memoryCreateInFlight, memoryCreateRecent, eventCreateInFlight, eventCreateRecent, fireAndForget, isPendingBindingConflict, isLikelySupabaseNetworkError, pickRandomRotation, normalizeMemoryRotation, normalizeRequiredText, normalizeOptionalText, normalizeDateOnlyString, parseStrictDateOnlyString, parseOptionalStrictDate, buildMemoryCreateDedupKey, pruneRecentMemoryCreateMap, buildEventCreateDedupKey, pruneRecentEventCreateMap, computeYearStats, mapWithConcurrency, parsePaginationQuery, buildPaginationMeta, buildPaginationMetaWithoutCount, buildSharedUserIds, loadUserMapByIds, loadMemoriesByUsers, loadYearStatsByUsers, loadEventsByUsers, loadMemoriesByCouple, loadYearStatsByCouple, loadEventsByCouple, PERIOD_FLOW_LEVELS, PERIOD_MOOD_CANONICAL, FOCUS_TIMER_MODES, FOCUS_TIMER_DEFAULT_INITIAL_SECONDS, FOCUS_TIMER_MIN_INITIAL_SECONDS, FOCUS_TIMER_MAX_INITIAL_SECONDS, FOCUS_TIMER_MAX_CURRENT_SECONDS, clampNonNegativeInt, toDateOnly, normalizePeriodMood, mapFocusStats, mapFocusTimerState, computeFocusTimerCurrentSeconds, ensureFocusStatsRow, ensureFocusTimerStateRow, mapPeriodAuthor, mapPeriodEntry, cleanupUploadedImages, mapMemoryForResponse, mapMemoriesForResponse, createBindingRequest, loadLatestPendingByRequester, loadLatestPendingByTarget, expireStalePendingBindingsForPair, getConnectPendingState, expirePendingBindingsForRequester, expirePendingBindingsForTarget, applyBindingAcceptance, loadFuzzyHealthFlags, DIARY_CONTENT_MAX_LENGTH, mapDiaryEntry, WISH_TITLE_MAX_LENGTH, WISH_LINK_MAX_LENGTH, mapWish, VALID_MOODS, MOOD_NOTE_MAX_LENGTH, mapDailyMood, THUMBKISS_WINDOW_SECONDS, mapThumbkissSession, unsubscribeHandler } = __services;

const router = Router();

// 批量上传原先没有幂等保护：前端在 413 时会把一批拆成两半重试，网络抖动下用户
// 连点两次「上传」就会得到两套重复回忆。单张上传有 memoryCreateInFlight/memoryCreateRecent，
// 批量这里按 userId + 内容指纹去重。
const MEMORY_BATCH_DEDUP_TTL_MS = 60_000;
const memoryBatchInFlight = new Map();
const memoryBatchRecent = new Map();

const pruneRecentMemoryBatchMap = () => {
  const now = Date.now();
  for (const [key, entry] of memoryBatchRecent) {
    if (now - entry.at > MEMORY_BATCH_DEDUP_TTL_MS) memoryBatchRecent.delete(key);
  }
};

const buildMemoryBatchDedupKey = (userId, items) => {
  const hash = crypto.createHash('sha256');
  hash.update(String(userId));
  for (const item of items) {
    hash.update('\u0000');
    hash.update(String(item?.title ?? ''));
    hash.update('\u0001');
    hash.update(String(item?.date ?? ''));
    hash.update('\u0001');
    hash.update(String(item?.rotation ?? ''));
    hash.update('\u0001');
    hash.update(String(item?.image ?? ''));
  }
  return hash.digest('hex');
};

router.get(
  '/memories',
  requireAuth,
  withAsync(async (req, res) => {
    const { coupleId } = await resolveCouple(req.userId);
    const memberIds = await loadCoupleMemberIds(coupleId);

    const pagination = parsePaginationQuery(req.query);
    const includeYearStats =
      !pagination.enabled || String(req.query?.includeYearStats || '').trim() === '1';
    const includeCount = String(req.query?.includeCount || '').trim() !== '0';

    const [memoriesResult, yearStats, authorMap] = await Promise.all([
      loadMemoriesByCouple(coupleId, pagination, { includeCount }),
      includeYearStats ? loadYearStatsByCouple(coupleId) : Promise.resolve(null),
      loadUserMapByIds(memberIds),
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

// 那年今日：同一个 MM-DD、但不是今天的那些回忆。
//
// 为什么不用 SQL like：memories.date 是 text，历史上允许过 "2026/1/2" 这种写法，
// 库里到底存的什么格式不该由这个接口去猜。先把 (id, date) 这对轻字段整对拉出来
// 在内存里按严格日期解析筛选，再按 id 取完整行——两条查询都只用 eq/in，
// 真实 PostgREST 和测试 mock 行为一致。
const ON_THIS_DAY_MAX = 24;

router.get(
  '/memories/on-this-day',
  requireAuth,
  withAsync(async (req, res) => {
    const { coupleId } = await resolveCouple(req.userId);
    const memberIds = await loadCoupleMemberIds(coupleId);

    const requested = String(req.query?.date ?? '').trim();
    const target = requested ? parseOptionalStrictDate(requested, 'date') : todayInShanghai();
    const monthDay = target.slice(5);

    const { data: dateRows, error: dateError } = await supabase
      .from('memories')
      .select('id,date')
      .eq('couple_id', coupleId);
    if (dateError) throw dateError;

    const matches = (dateRows || [])
      .map((row) => ({ id: row.id, date: parseStrictDateOnlyString(row.date) }))
      .filter((row) => row.date && row.date !== target && row.date.slice(5) === monthDay)
      .sort((left, right) => (left.date < right.date ? 1 : left.date > right.date ? -1 : 0))
      .slice(0, ON_THIS_DAY_MAX);

    if (matches.length === 0) {
      return res.json({ date: target, memories: [] });
    }

    const ids = matches.map((row) => row.id);
    const [rowsResult, authorMap] = await Promise.all([
      supabase.from('memories').select('*').eq('couple_id', coupleId).in('id', ids),
      loadUserMapByIds(memberIds),
    ]);
    if (rowsResult.error) throw rowsResult.error;

    const mapped = await mapMemoriesForResponse(rowsResult.data || [], authorMap);
    // .in 不保证顺序，按筛选出来的日期倒序排回去。
    const rank = new Map(ids.map((id, index) => [id, index]));
    mapped.sort((left, right) => (rank.get(left.id) ?? 0) - (rank.get(right.id) ?? 0));

    return res.json({ date: target, memories: mapped });
  })
);

router.post(
  '/memories',
  requireAuth,
  withAsync(async (req, res) => {
    const { title, date, image, imageBlur, rotation } = req.body || {};
    if (!title || !date || !image) {
      throw buildHttpError(400, 'title、date、image 为必填项');
    }

    const normalizedTitle = normalizeRequiredText(title, 'title', MEMORY_TITLE_MAX_LENGTH);
    // memories.date 也是 text 列，数据库不会拦 "2026-02-30"；写进去前端就算出 NaN 天。
    const normalizedDate = parseStrictDateOnlyString(date);
    if (!normalizedDate) {
      throw buildHttpError(400, 'date 必须是 YYYY-MM-DD 格式的真实日期');
    }
    const normalizedRotation = normalizeMemoryRotation(rotation);

    validateMemoryImageInput(image);
    const normalizedBlur = validateMemoryBlurInput(imageBlur);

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
        image_blur: normalizedBlur,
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
      notifyChangeSoon({
        userId: req.userId,
        table: 'memories',
        action: 'insert',
        recordId: createdMemory?.id ?? null,
      });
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

    pruneRecentMemoryBatchMap();
    const dedupKey = buildMemoryBatchDedupKey(req.userId, items);
    const recentBatch = memoryBatchRecent.get(dedupKey);
    if (recentBatch && Date.now() - recentBatch.at <= MEMORY_BATCH_DEDUP_TTL_MS) {
      return res.status(200).json({ memories: recentBatch.memories, deduped: true });
    }
    const inFlightBatch = memoryBatchInFlight.get(dedupKey);
    if (inFlightBatch) {
      const inFlightMemories = await inFlightBatch;
      return res.status(200).json({ memories: inFlightMemories, deduped: true });
    }

    const createBatchTask = (async () => {
    const uploadedStorageKeys = [];
    let rows = [];

    try {
      // Keep concurrency conservative to reduce Supabase storage timeout probability on mobile networks.
      rows = await mapWithConcurrency(items, 2, async (item, index) => {
        const title = normalizeRequiredText(item?.title, 'title', MEMORY_TITLE_MAX_LENGTH);
        const date = parseStrictDateOnlyString(item?.date);
        const image = item?.image;
        const rotation = normalizeMemoryRotation(item?.rotation);
        if (!date) {
          throw buildHttpError(400, `第 ${index + 1} 项 date 必须是 YYYY-MM-DD 格式的真实日期`);
        }
        if (!title || !image) {
          throw buildHttpError(400, `第 ${index + 1} 项缺少 title/date/image`);
        }

        validateMemoryImageInput(image);
        const itemBlur = validateMemoryBlurInput(item?.imageBlur);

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
          image_blur: itemBlur,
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
      return await mapMemoriesForResponse(data || []);
    } catch (error) {
      await cleanupUploadedImages(uploadedStorageKeys, 'memory-batch-create-cleanup');
      throw error;
    }
    })();

    memoryBatchInFlight.set(dedupKey, createBatchTask);
    try {
      const memories = await createBatchTask;
      memoryBatchRecent.set(dedupKey, { at: Date.now(), memories });
      notifyChangeSoon({
        userId: req.userId,
        table: 'memories',
        action: 'insert',
        recordId: memories?.[0]?.id ?? null,
        payload: { count: memories?.length ?? 0 },
      });
      return res.status(201).json({ memories });
    } finally {
      memoryBatchInFlight.delete(dedupKey);
    }
  })
);

router.patch(
  '/memories/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const payload = {};
    const { title, date, image, imageBlur, rotation } = req.body || {};

    const { data: existingMemory, error: existingError } = await supabase
      .from('memories')
      .select('id,user_id,image')
      .eq('id', req.params.id)
      .eq('user_id', req.userId)
      .maybeSingle();
    if (existingError) throw existingError;
    if (!existingMemory) throw buildHttpError(404, '回忆不存在');

    if (title !== undefined) {
      payload.title = normalizeRequiredText(title, 'title', MEMORY_TITLE_MAX_LENGTH);
    }
    if (date !== undefined) {
      const normalizedDate = parseStrictDateOnlyString(date);
      if (!normalizedDate) {
        throw buildHttpError(400, 'date 必须是 YYYY-MM-DD 格式的真实日期');
      }
      payload.date = normalizedDate;
    }
    let uploadedStorageKey = null;
    if (image !== undefined) {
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
      // 换了图却没给新的占位图：旧模糊图和新图对不上，必须清掉，
      // 否则原图加载完之前会先闪一张不相干的图。
      if (imageBlur === undefined) {
        payload.image_blur = null;
      }
    }
    if (imageBlur !== undefined) {
      payload.image_blur = validateMemoryBlurInput(imageBlur);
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
      notifyChangeSoon({
        userId: req.userId,
        table: 'memories',
        action: 'update',
        recordId: data?.id ?? req.params.id,
      });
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
    notifyChangeSoon({
      userId: req.userId,
      table: 'memories',
      action: 'delete',
      recordId: req.params.id,
    });
    return res.status(204).send();
  })
);

export default router;
