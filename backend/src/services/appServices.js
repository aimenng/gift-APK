/**
 * appRoutes 的共享逻辑：文本/日期校验、分页、去重、用户关系、映射与绑定流程。
 * 从 appRoutes.js 原样搬出，供各领域路由复用。
 */
import crypto from 'node:crypto';
import { requireAuth } from '../auth.js';
import { mapEvent, mapMemory, mapNotification, mapSettings, normalizeAvatar } from '../mappers.js';
import { toAvatarUrl } from '../avatarUrl.js';
import { fetchLinkPreview } from '../linkPreview.js';
import {
  checkNudgeCooldown,
  isPushEnabled,
  markNudgeSent,
  normalizeSubscription,
  notConfiguredError,
  sendPushToUser,
} from '../push.js';
import { redactMoodEntry, redactPeriodEntry } from '../privacy.js';
import { supabase } from '../supabaseClient.js';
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
} from '../helpers.js';
import { config } from '../config.js';
import {
  extractStorageKeyFromImage,
  persistMemoryImageDetailed,
  removeStoredMemoryImages,
  resolveMemoryImageUrl,
  validateMemoryImageInput,
} from '../imageStorage.js';

export const RANDOM_ROTATIONS = ['rotate-1', '-rotate-1'];
export const MEMORY_TITLE_MAX_LENGTH = 120;
export const EVENT_TITLE_MAX_LENGTH = 120;
export const EVENT_SUBTITLE_MAX_LENGTH = 160;
export const EVENT_TYPE_MAX_LENGTH = 32;
export const MEMORY_CREATE_DEDUP_TTL_MS = 12_000;
export const EVENT_CREATE_DEDUP_TTL_MS = 12_000;
export const memoryCreateInFlight = new Map();
export const memoryCreateRecent = new Map();
export const eventCreateInFlight = new Map();
export const eventCreateRecent = new Map();

// 注意：`export { x } from '...'` 只对外暴露，不在本模块作用域里绑定 x。
// 本文件内部（第 762 行附近）也要调用 fireAndForget，所以必须先 import 再 re-export。
import { fireAndForget } from '../asyncUtil.js';

export { fireAndForget };

export const isPendingBindingConflict = (error) => {
  const code = String(error?.code || '');
  const message = String(error?.message || '').toLowerCase();
  const details = String(error?.details || '').toLowerCase();
  if (code !== '23505') return false;
  return (
    message.includes('idx_binding_requests_requester_pending_unique') ||
    message.includes('idx_binding_requests_target_pending_unique') ||
    details.includes('requester_user_id') ||
    details.includes('target_user_id')
  );
};

export const isLikelySupabaseNetworkError = (error) => {
  const message = String(error?.message || '').toLowerCase();
  return (
    error?.name === 'AbortError' ||
    message.includes('fetch failed') ||
    message.includes('connect timeout') ||
    message.includes('econnreset')
  );
};

export const pickRandomRotation = () => RANDOM_ROTATIONS[Math.floor(Math.random() * RANDOM_ROTATIONS.length)];

export const normalizeMemoryRotation = (rotation) => {
  if (typeof rotation !== 'string') return null;
  const normalized = rotation.trim();
  if (!normalized) return null;
  if (!RANDOM_ROTATIONS.includes(normalized)) {
    throw buildHttpError(400, 'rotation 参数无效');
  }
  return normalized;
};

export const normalizeRequiredText = (value, fieldName, maxLength) => {
  if (value === undefined || value === null) {
    throw buildHttpError(400, `${fieldName} 为必填项`);
  }
  // 数字/对象/数组一律拒掉：String({a:1}) 会变成 "[object Object]" 落库。
  if (typeof value !== 'string') {
    throw buildHttpError(400, `${fieldName} 必须是字符串`);
  }
  const normalized = value.trim();
  if (!normalized) {
    throw buildHttpError(400, `${fieldName} 为必填项`);
  }
  if (normalized.length > maxLength) {
    throw buildHttpError(400, `${fieldName} 长度不能超过 ${maxLength} 个字符`);
  }
  return normalized;
};

export const normalizeOptionalText = (value, fieldName, maxLength) => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw buildHttpError(400, `${fieldName} 必须是字符串`);
  }
  const normalized = value.trim();
  if (!normalized) return '';
  if (normalized.length > maxLength) {
    throw buildHttpError(400, `${fieldName} 长度不能超过 ${maxLength} 个字符`);
  }
  return normalized;
};

export const normalizeDateOnlyString = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';

  const ymdMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymdMatch) {
    const year = ymdMatch[1];
    const month = ymdMatch[2].padStart(2, '0');
    const day = ymdMatch[3].padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    return toDateOnly(new Date(parsed));
  }

  return raw;
};

/**
 * 严格版：只接受真正存在的 YYYY-MM-DD。
 *
 * normalizeDateOnlyString 对无法解析的输入会原样返回——那是给 memories 这种"日期
 * 就是一段人写的文字"的旧字段用的。但 daily_mood_entries.entry_date / diary_entries
 * .entry_date 是 Postgres 的 date 列：把 "not-a-date" 或 "2026-02-30" 塞进去，数据库
 * 会抛类型错误，客户端只能看到一个 500，无法知道是自己参数写错了。所以新路由一律
 * 走这里，解析不出来就干净地回 400。
 */
export const parseStrictDateOnlyString = (value) => {
  const raw = String(value ?? '').trim();
  // 形状先卡死。normalizeDateOnlyString 的正则是前缀匹配（结尾没有 $），
  // "2026-12-22T00:00:00Z" 会被它悄悄截成 "2026-12-22"，后面那两道校验全都
  // 拦不住——调用方按契约只该传 YYYY-MM-DD，尾部带时间戳说明客户端把别的字段
  // 写进来了，静默截断等于把错误参数当合法输入收下，还让"库里存的值"和
  // "请求里写的值"对不上。允许的宽松度只有分隔符和补零：2026/1/2 仍然合法。
  if (!/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(raw)) return '';
  const normalized = normalizeDateOnlyString(raw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return '';
  const parsed = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  // 2026-02-30 会被 Date 自动进位成 3 月 2 日，回读不一致就说明这个日期不存在。
  if (parsed.toISOString().slice(0, 10) !== normalized) return '';
  return normalized;
};

/** 可选日期字段：留空 = 用默认值，给了就必须是合法日期，否则 400。 */
export const parseOptionalStrictDate = (value, field = 'date') => {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const parsed = parseStrictDateOnlyString(raw);
  if (!parsed) throw buildHttpError(400, `${field} 必须是 YYYY-MM-DD 格式的有效日期`);
  return parsed;
};

export const buildMemoryCreateDedupKey = (userId, title, date, image) => {
  const imageDigest = crypto.createHash('sha1').update(String(image || '')).digest('hex');
  return `${userId}:${date}:${title}:${imageDigest}`;
};

export const pruneRecentMemoryCreateMap = () => {
  const now = Date.now();
  for (const [key, item] of memoryCreateRecent.entries()) {
    if (now - item.at > MEMORY_CREATE_DEDUP_TTL_MS) {
      memoryCreateRecent.delete(key);
    }
  }
};

export const buildEventCreateDedupKey = (userId, title, subtitle, date, type) =>
  `${userId}:${date}:${type}:${title}:${subtitle || ''}`;

export const pruneRecentEventCreateMap = () => {
  const now = Date.now();
  for (const [key, item] of eventCreateRecent.entries()) {
    if (now - item.at > EVENT_CREATE_DEDUP_TTL_MS) {
      eventCreateRecent.delete(key);
    }
  }
};

/**
 * Compute per-year statistics from a list of memory rows.
 * Returns an array of { year, count, coverMemoryId } sorted newest-first.
 */
export const computeYearStats = (memoriesData) => {
  const groups = {};
  for (const m of memoriesData) {
    const year = (m.date || '').slice(0, 4);
    if (!year) continue;
    if (!groups[year]) {
      groups[year] = { year, count: 0, coverMemoryId: m.id };
    }
    groups[year].count++;
  }
  return Object.values(groups).sort((a, b) => (b.year || '').localeCompare(a.year || ''));
};

export const mapWithConcurrency = async (items, limit, worker) => {
  if (!Array.isArray(items) || items.length === 0) return [];

  const results = new Array(items.length);
  let cursor = 0;
  let aborted = false;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      if (aborted) return;
      const index = cursor;
      cursor += 1;
      try {
        // eslint-disable-next-line no-await-in-loop
        results[index] = await worker(items[index], index);
      } catch (error) {
        aborted = true;
        throw error;
      }
    }
  });

  // Promise.all would reject on the first failure while sibling runners are still
  // mid-upload; the caller's cleanup would then run before they record their storage
  // keys, leaving orphaned objects in the bucket forever. Stop handing out new work as
  // soon as one fails, but wait for every runner to settle before throwing.
  const settled = await Promise.allSettled(runners);
  const failure = settled.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;

  return results;
};

export const parsePaginationQuery = (query) => {
  const hasPageOrLimit = query?.page != null || query?.limit != null;

  const pageRaw = Number.parseInt(String(query?.page ?? ''), 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;

  const limitRaw = Number.parseInt(String(query?.limit ?? ''), 10);
  const requestedLimit =
    Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : config.memoryPageDefaultLimit;
  const limit = Math.min(requestedLimit, config.memoryPageMaxLimit);

  return {
    enabled: hasPageOrLimit,
    page,
    limit,
    from: (page - 1) * limit,
    to: page * limit - 1,
  };
};

export const buildPaginationMeta = (page, limit, total) => {
  const totalSafe = Math.max(0, Number(total) || 0);
  const totalPages = totalSafe > 0 ? Math.ceil(totalSafe / limit) : 1;
  return {
    page,
    limit,
    total: totalSafe,
    totalPages,
    hasMore: page < totalPages,
  };
};

export const buildPaginationMetaWithoutCount = (page, limit, rowsLength) => {
  const hasMore = rowsLength >= limit;
  const totalPages = page + (hasMore ? 1 : 0);
  return {
    page,
    limit,
    total: page * limit + (hasMore ? 1 : 0),
    totalPages,
    hasMore,
  };
};

export const buildSharedUserIds = (userRow) => {
  const ids = [userRow?.id].filter(Boolean);
  if (userRow?.partner_id) ids.push(userRow.partner_id);
  return Array.from(new Set(ids));
};

export const loadUserMapByIds = async (userIds) => {
  const ids = Array.isArray(userIds) ? userIds.filter(Boolean) : [];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase
    .from('users')
    .select('id,name,email,avatar,gender')
    .in('id', ids);
  if (error) throw error;
  const rowsWithResolvedAvatar = await mapWithConcurrency(data || [], 6, async (row) => ({
    ...row,
    avatar: await resolveMemoryImageUrl(normalizeAvatar(row.avatar)),
  }));
  return new Map(rowsWithResolvedAvatar.map((row) => [row.id, row]));
};

export const loadMemoriesByUsers = async (userIds, pagination, options = {}) => {
  const includeCount = options.includeCount !== false;
  const ids = Array.isArray(userIds) ? userIds.filter(Boolean) : [];
  if (ids.length === 0) {
    return {
      rows: [],
      pagination: buildPaginationMeta(1, config.memoryPageDefaultLimit, 0),
    };
  }

  if (pagination?.enabled) {
    const query = (includeCount
      ? supabase.from('memories').select('*', { count: 'exact' })
      : supabase.from('memories').select('*'))
      .in('user_id', ids)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(pagination.from, pagination.to);
    const { data, error, count } = await query;
    if (error) throw error;
    const rows = data || [];
    const paginationMeta = includeCount
      ? buildPaginationMeta(pagination.page, pagination.limit, count ?? rows.length)
      : buildPaginationMetaWithoutCount(pagination.page, pagination.limit, rows.length);
    return {
      rows,
      pagination: paginationMeta,
    };
  }

  const { data, error } = await supabase
    .from('memories')
    .select('*')
    .in('user_id', ids)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  if (error) throw error;

  const rows = data || [];
  return {
    rows,
    pagination: buildPaginationMeta(1, rows.length || config.memoryPageDefaultLimit, rows.length),
  };
};

export const loadYearStatsByUsers = async (userIds) => {
  const ids = Array.isArray(userIds) ? userIds.filter(Boolean) : [];
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('memories')
    .select('id,date')
    .in('user_id', ids)
    .order('date', { ascending: false })
    .order('id', { ascending: false });
  if (error) throw error;
  return computeYearStats(data || []);
};

export const loadEventsByUsers = async (userIds) => {
  const ids = Array.isArray(userIds) ? userIds.filter(Boolean) : [];
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .in('user_id', ids)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
};

// ─── 2.0: couple-scoped reads ───────────────────────────────────────────────
// The user_id variants above stitch the pair at read time and are what 1.0
// did; they stay until every route is converted. New code reads by couple_id,
// which is the tenant boundary the migration established. Both return the same
// rows once the migration has backfilled couple_id, so converting a route is
// a pure refactor and not a behaviour change — keep the ordering identical
// (created_at desc, id desc) for that reason.
export const loadMemoriesByCouple = async (coupleId, pagination, options = {}) => {
  const includeCount = options.includeCount !== false;
  if (!coupleId) {
    return {
      rows: [],
      pagination: buildPaginationMeta(1, config.memoryPageDefaultLimit, 0),
    };
  }

  if (pagination?.enabled) {
    const query = (includeCount
      ? supabase.from('memories').select('*', { count: 'exact' })
      : supabase.from('memories').select('*'))
      .eq('couple_id', coupleId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(pagination.from, pagination.to);
    const { data, error, count } = await query;
    if (error) throw error;
    const rows = data || [];
    const paginationMeta = includeCount
      ? buildPaginationMeta(pagination.page, pagination.limit, count ?? rows.length)
      : buildPaginationMetaWithoutCount(pagination.page, pagination.limit, rows.length);
    return {
      rows,
      pagination: paginationMeta,
    };
  }

  const { data, error } = await supabase
    .from('memories')
    .select('*')
    .eq('couple_id', coupleId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false });
  if (error) throw error;

  const rows = data || [];
  return {
    rows,
    pagination: buildPaginationMeta(1, rows.length || config.memoryPageDefaultLimit, rows.length),
  };
};

export const loadYearStatsByCouple = async (coupleId) => {
  if (!coupleId) return [];
  const { data, error } = await supabase
    .from('memories')
    .select('id,date')
    .eq('couple_id', coupleId)
    .order('date', { ascending: false })
    .order('id', { ascending: false });
  if (error) throw error;
  return computeYearStats(data || []);
};

export const loadEventsByCouple = async (coupleId) => {
  if (!coupleId) return [];
  const { data, error } = await supabase
    .from('events')
    .select('*')
    .eq('couple_id', coupleId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
};

export const PERIOD_FLOW_LEVELS = new Set(['light', 'medium', 'heavy']);
export const PERIOD_MOOD_CANONICAL = new Set(['开心', '幸福', '平静', '难过', '焦虑']);
export const FOCUS_TIMER_MODES = new Set(['countdown', 'countup']);
export const FOCUS_TIMER_DEFAULT_INITIAL_SECONDS = 25 * 60;
export const FOCUS_TIMER_MIN_INITIAL_SECONDS = 60;
export const FOCUS_TIMER_MAX_INITIAL_SECONDS = 2 * 60 * 60;
export const FOCUS_TIMER_MAX_CURRENT_SECONDS = 24 * 60 * 60;

export const clampNonNegativeInt = (value) => {
  const parsed = Number.parseInt(String(value ?? 0), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
};

export const toDateOnly = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  try {
    // en-CA renders exactly YYYY-MM-DD for the requested zone.
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: config.appTimezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(safeDate);
  } catch {
    return safeDate.toISOString().slice(0, 10);
  }
};

export const normalizePeriodMood = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (PERIOD_MOOD_CANONICAL.has(raw)) return raw;

  // Compatibility: handle historical mojibake and partial legacy values.
  if (
    raw.includes('\u5f00') || raw.includes('\u5fc3') ||
    raw.includes('\u5bee') || raw.includes('\u8e47') || raw.includes('\u7035')
  ) {
    return '开心';
  }
  if (
    raw.includes('\u5e78') || raw.includes('\u798f') ||
    raw.includes('\u9a9e\u54e5') || raw.includes('\u6960\u70b2\u645c')
  ) {
    return '幸福';
  }
  if (
    raw.includes('\u5e73') || raw.includes('\u9759') ||
    raw.includes('\u9a9e\u62bd') || raw.includes('\u6960\u70b4\u5a0a')
  ) {
    return '平静';
  }
  if (
    raw.includes('\u96be') || raw.includes('\u8fc7') ||
    raw.includes('\u95c5') || raw.includes('\u95c3') || raw.includes('\u95c2')
  ) {
    return '难过';
  }
  if (
    raw.includes('\u7126') || raw.includes('\u8651') ||
    raw.includes('\u9412') || raw.includes('\u95bb')
  ) {
    return '焦虑';
  }
  return null;
};

export const mapFocusStats = (row) => ({
  userId: row.user_id,
  todayFocusTime: clampNonNegativeInt(row.today_focus_minutes),
  todaySessions: clampNonNegativeInt(row.today_sessions),
  streak: clampNonNegativeInt(row.streak),
  totalSessions: clampNonNegativeInt(row.total_sessions),
  lastFocusDate: row.last_focus_date || null,
  updatedAt: row.updated_at,
});

export const mapFocusTimerState = (row, overrideCurrentSeconds = null) => {
  const currentSecondsRaw =
    overrideCurrentSeconds == null
      ? clampNonNegativeInt(row.current_seconds)
      : clampNonNegativeInt(overrideCurrentSeconds);

  return {
    userId: row.user_id,
    mode: FOCUS_TIMER_MODES.has(String(row.mode || '')) ? row.mode : 'countdown',
    initialSeconds: Math.max(
      FOCUS_TIMER_MIN_INITIAL_SECONDS,
      Math.min(
        FOCUS_TIMER_MAX_INITIAL_SECONDS,
        clampNonNegativeInt(row.initial_seconds) || FOCUS_TIMER_DEFAULT_INITIAL_SECONDS
      )
    ),
    currentSeconds: Math.min(FOCUS_TIMER_MAX_CURRENT_SECONDS, currentSecondsRaw),
    isActive: Boolean(row.is_active),
    startedAt: row.started_at || null,
    updatedAt: row.updated_at,
  };
};

export const computeFocusTimerCurrentSeconds = (row, nowMs = Date.now()) => {
  const currentBase = clampNonNegativeInt(row.current_seconds);
  if (!row?.is_active) return currentBase;

  const startedAtMs = Date.parse(String(row.started_at || ''));
  if (!Number.isFinite(startedAtMs)) return currentBase;
  const diffSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));

  if (row.mode === 'countdown') {
    return Math.max(0, currentBase - diffSeconds);
  }

  return Math.min(FOCUS_TIMER_MAX_CURRENT_SECONDS, currentBase + diffSeconds);
};

export const ensureFocusStatsRow = async (userId) => {
  const { data: existing, error: selectError } = await supabase
    .from('focus_stats')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (selectError) throw selectError;
  if (existing) return existing;

  const { data: created, error: createError } = await supabase
    .from('focus_stats')
    .insert({
      user_id: userId,
      today_focus_minutes: 0,
      today_sessions: 0,
      streak: 0,
      total_sessions: 0,
      last_focus_date: null,
    })
    .select('*')
    .single();
  if (createError) throw createError;
  return created;
};

export const ensureFocusTimerStateRow = async (userId) => {
  const { data: existing, error: selectError } = await supabase
    .from('focus_timer_state')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (selectError) throw selectError;
  if (existing) return existing;

  const { data: created, error: createError } = await supabase
    .from('focus_timer_state')
    .insert({
      user_id: userId,
      mode: 'countdown',
      initial_seconds: FOCUS_TIMER_DEFAULT_INITIAL_SECONDS,
      current_seconds: FOCUS_TIMER_DEFAULT_INITIAL_SECONDS,
      is_active: false,
      started_at: null,
      updated_at: nowIso(),
    })
    .select('*')
    .single();
  if (createError) throw createError;
  return created;
};

export const mapPeriodAuthor = (authorRow) => {
  if (!authorRow) return null;
  return {
    id: authorRow.id,
    name: authorRow.name || '',
    email: authorRow.email || '',
    avatar: toAvatarUrl(authorRow.id, normalizeAvatar(authorRow.avatar)),
    gender: authorRow.gender || 'male',
  };
};

export const mapPeriodEntry = (row, authorRow = null) => ({
  id: row.id,
  date: row.entry_date,
  userId: row.user_id,
  isPeriod: Boolean(row.is_period),
  mood: normalizePeriodMood(row.mood),
  flow: row.flow || null,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  author: mapPeriodAuthor(authorRow),
});

export const cleanupUploadedImages = async (storageKeys, label) => {
  const keys = (Array.isArray(storageKeys) ? storageKeys : []).filter(Boolean);
  if (keys.length === 0) return;
  try {
    await removeStoredMemoryImages(keys);
  } catch (error) {
    console.error(`[${label}] failed to cleanup uploaded files`, error?.message || error);
  }
};

export const mapMemoryForResponse = async (row, authorRow = null) => {
  const mapped = mapMemory(row, authorRow);
  if (!mapped?.image) return mapped;
  return {
    ...mapped,
    image: await resolveMemoryImageUrl(mapped.image),
  };
};

export const mapMemoriesForResponse = async (rows, authorMap = null) =>
  mapWithConcurrency(rows || [], 6, async (row) => mapMemoryForResponse(row, authorMap?.get(row.user_id)));

export const createBindingRequest = async (requester, target, inviteCode) => {
  const expiresAt = addHoursIso(config.bindingRequestTtlHours);

  const { data, error } = await supabase
    .from('binding_requests')
    .insert({
      requester_user_id: requester.id,
      target_user_id: target.id,
      invite_code: inviteCode,
      status: 'pending',
      expires_at: expiresAt,
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
};

export const loadLatestPendingByRequester = async (requesterUserId) => {
  const { data, error } = await supabase
    .from('binding_requests')
    .select('id,requester_user_id,target_user_id,expires_at,created_at')
    .eq('requester_user_id', requesterUserId)
    .eq('status', 'pending')
    .gte('expires_at', nowIso())
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] || null;
};

export const loadLatestPendingByTarget = async (targetUserId) => {
  const { data, error } = await supabase
    .from('binding_requests')
    .select('id,requester_user_id,target_user_id,expires_at,created_at')
    .eq('target_user_id', targetUserId)
    .eq('status', 'pending')
    .gte('expires_at', nowIso())
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] || null;
};

export const expireStalePendingBindingsForPair = async (requesterUserId, targetUserId) => {
  const now = nowIso();
  const { error } = await supabase
    .from('binding_requests')
    .update({ status: 'expired' })
    .eq('status', 'pending')
    .lt('expires_at', now)
    .or(`requester_user_id.eq.${requesterUserId},target_user_id.eq.${targetUserId}`);
  if (error) throw error;
};

export const getConnectPendingState = (requesterPending, targetPending, requesterUserId, targetUserId) => {
  const samePairPending =
    (requesterPending && requesterPending.target_user_id === targetUserId) ||
    (targetPending && targetPending.requester_user_id === requesterUserId);
  if (samePairPending) return 'same_pair';
  if (requesterPending) return 'requester_busy';
  if (targetPending) return 'target_busy';
  return 'none';
};

export const expirePendingBindingsForRequester = async (requesterUserId) => {
  const now = nowIso();
  const { error } = await supabase
    .from('binding_requests')
    .update({ status: 'expired' })
    .eq('requester_user_id', requesterUserId)
    .eq('status', 'pending')
    .lt('expires_at', now);
  if (error) throw error;
};

export const expirePendingBindingsForTarget = async (targetUserId) => {
  const now = nowIso();
  const { error } = await supabase
    .from('binding_requests')
    .update({ status: 'expired' })
    .eq('target_user_id', targetUserId)
    .eq('status', 'pending')
    .lt('expires_at', now);
  if (error) throw error;
};

// Compatibility export while remaining route imports are progressively slimmed.
export const applyBindingAcceptance = async (request) => {
  const { respondToBindingRequest } = await import('./bindingLifecycle.js');
  return respondToBindingRequest(request.id, request.target_user_id, 'accept');
};

// Privacy: when a partner has fuzzy health mode on, concrete mood / cycle
// values are redacted on the server (see backend/src/privacy.js). The raw value
// never leaves the backend, so a curious client cannot recover it downstream.
export const loadFuzzyHealthFlags = async (userIds) => {
  const ids = (userIds || []).filter(Boolean);
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase
    .from('user_settings')
    .select('user_id,fuzzy_health_mode')
    .in('user_id', ids);
  if (error) throw error;
  return new Map((data || []).map((row) => [row.user_id, Boolean(row.fuzzy_health_mode)]));
};

// ═══════════════════════════════════════════════════════════════
// Private Diary
// ═══════════════════════════════════════════════════════════════
export const DIARY_CONTENT_MAX_LENGTH = 10_000;

export const mapDiaryEntry = (row, authorMap) => {
  if (!row) return null;
  const author = authorMap?.get(row.user_id) || null;
  return {
    id: row.id,
    content: row.content,
    mood: row.mood || null,
    date: row.entry_date,
    // 默认私密：字段缺失/null 时按私密处理，宁可少给别人看。
    isPrivate: row.is_private !== false,
    userId: row.user_id,
    author: author
      ? { id: author.id, name: author.name, email: author.email, avatar: toAvatarUrl(author.id, author.avatar), gender: author.gender }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

// ═══════════════════════════════════════════════════════════════
// Shared Wishes
// ═══════════════════════════════════════════════════════════════
export const WISH_TITLE_MAX_LENGTH = 200;
export const WISH_LINK_MAX_LENGTH = 2000;

export const mapWish = (row, authorMap) => {
  if (!row) return null;
  const author = authorMap?.get(row.user_id) || null;
  return {
    id: row.id,
    title: row.title,
    link: row.link || null,
    completed: Boolean(row.completed),
    userId: row.user_id,
    author: author
      ? { id: author.id, name: author.name, email: author.email, avatar: toAvatarUrl(author.id, author.avatar), gender: author.gender }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

// ═══════════════════════════════════════════════════════════════
// Daily Mood
// ═══════════════════════════════════════════════════════════════
export const VALID_MOODS = new Set(['happy', 'calm', 'sad', 'anxious', 'angry']);
export const MOOD_NOTE_MAX_LENGTH = 500;

export const mapDailyMood = (row, authorMap) => {
  if (!row) return null;
  const author = authorMap?.get(row.user_id) || null;
  return {
    id: row.id,
    mood: row.mood,
    note: row.note || null,
    date: row.entry_date,
    userId: row.user_id,
    author: author
      ? { id: author.id, name: author.name, email: author.email, avatar: toAvatarUrl(author.id, author.avatar), gender: author.gender }
      : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

// ═══════════════════════════════════════════════════════════════
// Thumbkiss (real-time via polling)
// ═══════════════════════════════════════════════════════════════
export const THUMBKISS_WINDOW_SECONDS = 30;

export const mapThumbkissSession = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    initiatorId: row.initiator_id,
    receiverId: row.receiver_id,
    status: row.status,
    initiatorPressedAt: row.initiator_pressed_at || null,
    receiverPressedAt: row.receiver_pressed_at || null,
    completedAt: row.completed_at || null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
};

// Initiate a thumbkiss — sends to partner

// Poll for incoming thumbkiss

// Press — record timestamp for either side

// Check status of a specific session

// ─── Web Push：PWA 通知「想你了」（Word 需求 §5.2）────────────
// 没有配 VAPID 密钥时整块功能返回 503，前端据此隐藏入口，其它接口不受影响。

export const unsubscribeHandler = withAsync(async (req, res) => {
  const endpoint = String(req.body?.endpoint || '').trim();
  if (!endpoint) throw buildHttpError(400, 'endpoint 不能为空');

  // 只删自己的订阅：别的账号把同一 endpoint 绑定了，也不该被我删掉。
  const { error } = await supabase
    .from('push_subscriptions')
    .delete()
    .eq('user_id', req.userId)
    .eq('endpoint', endpoint);
  if (error) throw error;

  return res.json({ ok: true });
});
