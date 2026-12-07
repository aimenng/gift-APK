import { Router } from 'express';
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

const router = Router();
const RANDOM_ROTATIONS = ['rotate-1', '-rotate-1'];
const MEMORY_TITLE_MAX_LENGTH = 120;
const EVENT_TITLE_MAX_LENGTH = 120;
const EVENT_SUBTITLE_MAX_LENGTH = 160;
const EVENT_TYPE_MAX_LENGTH = 32;
const MEMORY_CREATE_DEDUP_TTL_MS = 12_000;
const EVENT_CREATE_DEDUP_TTL_MS = 12_000;
const memoryCreateInFlight = new Map();
const memoryCreateRecent = new Map();
const eventCreateInFlight = new Map();
const eventCreateRecent = new Map();

const fireAndForget = (task, label) => {
  try {
    Promise.resolve(task).catch((error) => {
      console.error(`[${label}]`, error?.message || error);
    });
  } catch (error) {
    console.error(`[${label}]`, error?.message || error);
  }
};

const isPendingBindingConflict = (error) => {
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

const isLikelySupabaseNetworkError = (error) => {
  const message = String(error?.message || '').toLowerCase();
  return (
    error?.name === 'AbortError' ||
    message.includes('fetch failed') ||
    message.includes('connect timeout') ||
    message.includes('econnreset')
  );
};

const pickRandomRotation = () => RANDOM_ROTATIONS[Math.floor(Math.random() * RANDOM_ROTATIONS.length)];

const normalizeMemoryRotation = (rotation) => {
  if (typeof rotation !== 'string') return null;
  const normalized = rotation.trim();
  if (!normalized) return null;
  if (!RANDOM_ROTATIONS.includes(normalized)) {
    throw buildHttpError(400, 'rotation 参数无效');
  }
  return normalized;
};

const normalizeRequiredText = (value, fieldName, maxLength) => {
  const normalized = String(value || '').trim();
  if (!normalized) {
    throw buildHttpError(400, `${fieldName} 为必填项`);
  }
  if (normalized.length > maxLength) {
    throw buildHttpError(400, `${fieldName} 长度不能超过 ${maxLength} 个字符`);
  }
  return normalized;
};

const normalizeOptionalText = (value, fieldName, maxLength) => {
  const normalized = String(value || '').trim();
  if (!normalized) return '';
  if (normalized.length > maxLength) {
    throw buildHttpError(400, `${fieldName} 长度不能超过 ${maxLength} 个字符`);
  }
  return normalized;
};

const normalizeDateOnlyString = (value) => {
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
const parseStrictDateOnlyString = (value) => {
  const normalized = normalizeDateOnlyString(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return '';
  const parsed = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  // 2026-02-30 会被 Date 自动进位成 3 月 2 日，回读不一致就说明这个日期不存在。
  if (parsed.toISOString().slice(0, 10) !== normalized) return '';
  return normalized;
};

/** 可选日期字段：留空 = 用默认值，给了就必须是合法日期，否则 400。 */
const parseOptionalStrictDate = (value, field = 'date') => {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const parsed = parseStrictDateOnlyString(raw);
  if (!parsed) throw buildHttpError(400, `${field} 必须是 YYYY-MM-DD 格式的有效日期`);
  return parsed;
};

const buildMemoryCreateDedupKey = (userId, title, date, image) => {
  const imageDigest = crypto.createHash('sha1').update(String(image || '')).digest('hex');
  return `${userId}:${date}:${title}:${imageDigest}`;
};

const pruneRecentMemoryCreateMap = () => {
  const now = Date.now();
  for (const [key, item] of memoryCreateRecent.entries()) {
    if (now - item.at > MEMORY_CREATE_DEDUP_TTL_MS) {
      memoryCreateRecent.delete(key);
    }
  }
};

const buildEventCreateDedupKey = (userId, title, subtitle, date, type) =>
  `${userId}:${date}:${type}:${title}:${subtitle || ''}`;

const pruneRecentEventCreateMap = () => {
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
const computeYearStats = (memoriesData) => {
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

const mapWithConcurrency = async (items, limit, worker) => {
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

const parsePaginationQuery = (query) => {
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

const buildPaginationMeta = (page, limit, total) => {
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

const buildPaginationMetaWithoutCount = (page, limit, rowsLength) => {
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

const buildSharedUserIds = (userRow) => {
  const ids = [userRow?.id].filter(Boolean);
  if (userRow?.partner_id) ids.push(userRow.partner_id);
  return Array.from(new Set(ids));
};

const loadUserMapByIds = async (userIds) => {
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

const loadMemoriesByUsers = async (userIds, pagination, options = {}) => {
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

const loadYearStatsByUsers = async (userIds) => {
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

const loadEventsByUsers = async (userIds) => {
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

const PERIOD_FLOW_LEVELS = new Set(['light', 'medium', 'heavy']);
const PERIOD_MOOD_CANONICAL = new Set(['开心', '幸福', '平静', '难过', '焦虑']);
const FOCUS_TIMER_MODES = new Set(['countdown', 'countup']);
const FOCUS_TIMER_DEFAULT_INITIAL_SECONDS = 25 * 60;
const FOCUS_TIMER_MIN_INITIAL_SECONDS = 60;
const FOCUS_TIMER_MAX_INITIAL_SECONDS = 2 * 60 * 60;
const FOCUS_TIMER_MAX_CURRENT_SECONDS = 24 * 60 * 60;

const clampNonNegativeInt = (value) => {
  const parsed = Number.parseInt(String(value ?? 0), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
};

const toDateOnly = (value = new Date()) => {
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

const normalizePeriodMood = (value) => {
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

const mapFocusStats = (row) => ({
  userId: row.user_id,
  todayFocusTime: clampNonNegativeInt(row.today_focus_minutes),
  todaySessions: clampNonNegativeInt(row.today_sessions),
  streak: clampNonNegativeInt(row.streak),
  totalSessions: clampNonNegativeInt(row.total_sessions),
  lastFocusDate: row.last_focus_date || null,
  updatedAt: row.updated_at,
});

const mapFocusTimerState = (row, overrideCurrentSeconds = null) => {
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

const computeFocusTimerCurrentSeconds = (row, nowMs = Date.now()) => {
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

const ensureFocusStatsRow = async (userId) => {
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

const ensureFocusTimerStateRow = async (userId) => {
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

const mapPeriodAuthor = (authorRow) => {
  if (!authorRow) return null;
  return {
    id: authorRow.id,
    name: authorRow.name || '',
    email: authorRow.email || '',
    avatar: toAvatarUrl(authorRow.id, normalizeAvatar(authorRow.avatar)),
    gender: authorRow.gender || 'male',
  };
};

const mapPeriodEntry = (row, authorRow = null) => ({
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

const cleanupUploadedImages = async (storageKeys, label) => {
  const keys = (Array.isArray(storageKeys) ? storageKeys : []).filter(Boolean);
  if (keys.length === 0) return;
  try {
    await removeStoredMemoryImages(keys);
  } catch (error) {
    console.error(`[${label}] failed to cleanup uploaded files`, error?.message || error);
  }
};

const mapMemoryForResponse = async (row, authorRow = null) => {
  const mapped = mapMemory(row, authorRow);
  if (!mapped?.image) return mapped;
  return {
    ...mapped,
    image: await resolveMemoryImageUrl(mapped.image),
  };
};

const mapMemoriesForResponse = async (rows, authorMap = null) =>
  mapWithConcurrency(rows || [], 6, async (row) => mapMemoryForResponse(row, authorMap?.get(row.user_id)));

const createBindingRequest = async (requester, target, inviteCode) => {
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

const loadLatestPendingByRequester = async (requesterUserId) => {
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

const loadLatestPendingByTarget = async (targetUserId) => {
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

const expireStalePendingBindingsForPair = async (requesterUserId, targetUserId) => {
  const now = nowIso();
  const { error } = await supabase
    .from('binding_requests')
    .update({ status: 'expired' })
    .eq('status', 'pending')
    .lt('expires_at', now)
    .or(`requester_user_id.eq.${requesterUserId},target_user_id.eq.${targetUserId}`);
  if (error) throw error;
};

const getConnectPendingState = (requesterPending, targetPending, requesterUserId, targetUserId) => {
  const samePairPending =
    (requesterPending && requesterPending.target_user_id === targetUserId) ||
    (targetPending && targetPending.requester_user_id === requesterUserId);
  if (samePairPending) return 'same_pair';
  if (requesterPending) return 'requester_busy';
  if (targetPending) return 'target_busy';
  return 'none';
};

const expirePendingBindingsForRequester = async (requesterUserId) => {
  const now = nowIso();
  const { error } = await supabase
    .from('binding_requests')
    .update({ status: 'expired' })
    .eq('requester_user_id', requesterUserId)
    .eq('status', 'pending')
    .lt('expires_at', now);
  if (error) throw error;
};

const expirePendingBindingsForTarget = async (targetUserId) => {
  const now = nowIso();
  const { error } = await supabase
    .from('binding_requests')
    .update({ status: 'expired' })
    .eq('target_user_id', targetUserId)
    .eq('status', 'pending')
    .lt('expires_at', now);
  if (error) throw error;
};

const applyBindingAcceptance = async (bindRequest) => {
  const [requester, target] = await Promise.all([
    getUserById(bindRequest.requester_user_id),
    getUserById(bindRequest.target_user_id),
  ]);

  if (!requester || !target) {
    await supabase.from('binding_requests').update({ status: 'expired' }).eq('id', bindRequest.id);
    throw buildHttpError(404, '用户不存在');
  }

  if (
    requester.partner_id ||
    requester.bound_invitation_code ||
    target.partner_id ||
    target.bound_invitation_code
  ) {
    await supabase.from('binding_requests').update({ status: 'rejected' }).eq('id', bindRequest.id);
    throw buildHttpError(409, '至少有一个账号已绑定');
  }

  const rollbackPairBinding = async () => {
    const { error: rollbackError } = await supabase
      .from('users')
      .update({
        partner_id: null,
        bound_invitation_code: null,
      })
      .in('id', [requester.id, target.id]);
    if (rollbackError) {
      console.error('[binding-accept-rollback] failed to rollback paired users', rollbackError?.message || rollbackError);
    }
  };

  const { data: requesterUpdated, error: requesterUpdateError } = await supabase
    .from('users')
    .update({
      partner_id: target.id,
      bound_invitation_code: target.invitation_code,
    })
    .eq('id', requester.id)
    .is('partner_id', null)
    .is('bound_invitation_code', null)
    .select('*')
    .maybeSingle();
  if (requesterUpdateError) throw requesterUpdateError;
  if (!requesterUpdated) {
    await supabase.from('binding_requests').update({ status: 'rejected' }).eq('id', bindRequest.id);
    throw buildHttpError(409, '至少有一个账号已绑定');
  }

  const { data: targetUpdated, error: targetUpdateError } = await supabase
    .from('users')
    .update({
      partner_id: requester.id,
      bound_invitation_code: requester.invitation_code,
    })
    .eq('id', target.id)
    .is('partner_id', null)
    .is('bound_invitation_code', null)
    .select('*')
    .maybeSingle();
  if (targetUpdateError) {
    await rollbackPairBinding();
    throw targetUpdateError;
  }
  if (!targetUpdated) {
    await rollbackPairBinding();
    await supabase.from('binding_requests').update({ status: 'rejected' }).eq('id', bindRequest.id);
    throw buildHttpError(409, '至少有一个账号已绑定');
  }

  const { error: bindingUpdateError } = await supabase
    .from('binding_requests')
    .update({ status: 'accepted', confirmed_at: nowIso() })
    .eq('id', bindRequest.id);
  if (bindingUpdateError) {
    await rollbackPairBinding();
    throw bindingUpdateError;
  }

  const settingsSyncResults = await Promise.allSettled([
    syncConnectionSettings(requesterUpdated.id, true),
    syncConnectionSettings(targetUpdated.id, true),
  ]);
  settingsSyncResults.forEach((result, index) => {
    if (result.status === 'rejected') {
      const userId = index === 0 ? requesterUpdated.id : targetUpdated.id;
      console.error(`[binding-settings-sync] user=${userId}`, result.reason?.message || result.reason);
    }
  });

  fireAndForget(
    addNotification(
      requesterUpdated.id,
      '绑定已确认',
      `${targetUpdated.name || targetUpdated.email} 已同意你的绑定请求。`,
      'interaction'
    ),
    'notify-bind-requester'
  );
  fireAndForget(
    addNotification(
      targetUpdated.id,
      '绑定成功',
      `你已与 ${requesterUpdated.name || requesterUpdated.email} 完成绑定。`,
      'interaction'
    ),
    'notify-bind-target'
  );

  return {
    requester: requesterUpdated,
    target: targetUpdated,
  };
};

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

router.get(
  '/app/state',
  requireAuth,
  withAsync(async (req, res) => {
    const user = await getUserById(req.userId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    const sharedUserIds = buildSharedUserIds(user);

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
      loadMemoriesByUsers(sharedUserIds, pagination, { includeCount }),
      loadEventsByUsers(sharedUserIds),
      supabase.from('user_settings').select('*').eq('user_id', req.userId).maybeSingle(),
      includeYearStats ? (pagination.enabled ? loadYearStatsByUsers(sharedUserIds) : Promise.resolve(null)) : Promise.resolve(null),
      loadUserMapByIds(sharedUserIds),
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

router.patch(
  '/settings',
  requireAuth,
  withAsync(async (req, res) => {
    const { togetherDate } = req.body || {};
    if (!togetherDate) {
      throw buildHttpError(400, 'togetherDate 必填');
    }
    assertDateString(togetherDate, 'togetherDate');

    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');

    const isConnected = Boolean(user.partner_id);
    const targetUserIds = isConnected ? [req.userId, user.partner_id] : [req.userId];
    const upsertRows = targetUserIds.map((userId) => ({
      user_id: userId,
      together_date: togetherDate,
      is_connected: isConnected,
      updated_at: nowIso(),
    }));

    const { data: settingsRows, error } = await supabase
      .from('user_settings')
      .upsert(upsertRows, { onConflict: 'user_id' })
      .select('*');
    if (error) throw error;

    const selfSettings =
      (settingsRows || []).find((row) => row.user_id === req.userId) || {
        user_id: req.userId,
        together_date: togetherDate,
        is_connected: isConnected,
      };

    return res.json({ settings: mapSettings(selfSettings, user) });
  })
);

router.patch(
  '/settings/privacy',
  requireAuth,
  withAsync(async (req, res) => {
    if (typeof req.body?.fuzzyHealthMode !== 'boolean') {
      throw buildHttpError(400, 'fuzzyHealthMode 必须是布尔值');
    }

    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');

    const { data, error } = await supabase
      .from('user_settings')
      .upsert(
        {
          user_id: req.userId,
          fuzzy_health_mode: req.body.fuzzyHealthMode,
          updated_at: nowIso(),
        },
        { onConflict: 'user_id' }
      )
      .select('*')
      .single();
    if (error) throw error;

    return res.json({ settings: mapSettings(data, user) });
  })
);

// Privacy: when a partner has fuzzy health mode on, concrete mood / cycle
// values are redacted on the server (see backend/src/privacy.js). The raw value
// never leaves the backend, so a curious client cannot recover it downstream.
const loadFuzzyHealthFlags = async (userIds) => {
  const ids = (userIds || []).filter(Boolean);
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase
    .from('user_settings')
    .select('user_id,fuzzy_health_mode')
    .in('user_id', ids);
  if (error) throw error;
  return new Map((data || []).map((row) => [row.user_id, Boolean(row.fuzzy_health_mode)]));
};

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

    if (isActive && currentSeconds <= 0) {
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

router.post(
  '/settings/connect',
  requireAuth,
  withAsync(async (req, res) => {
    const startedAt = Date.now();
    const inviteCode = assertInviteCode(req.body?.inviteCode);

    const [requester, target] = await Promise.all([getUserById(req.userId), getUserByInviteCode(inviteCode)]);
    if (!requester) throw buildHttpError(404, '用户不存在');
    if (!requester.email_verified) throw buildHttpError(403, '请先完成邮箱验证');

    if (requester.partner_id || requester.bound_invitation_code) {
      throw buildHttpError(409, '你已处于绑定状态，请先解绑');
    }
    if (inviteCode === requester.invitation_code) {
      throw buildHttpError(400, '不能绑定自己的邀请码');
    }

    if (!target || !target.email_verified) {
      throw buildHttpError(404, '邀请码不存在');
    }
    if (target.partner_id || target.bound_invitation_code) {
      throw buildHttpError(409, '对方账号已绑定');
    }

    const resolvePendingState = async () => {
      const [requesterPending, targetPending] = await Promise.all([
        loadLatestPendingByRequester(req.userId),
        loadLatestPendingByTarget(target.id),
      ]);
      return getConnectPendingState(requesterPending, targetPending, req.userId, target.id);
    };

    const throwPendingStateError = (state) => {
      if (state === 'requester_busy') {
        throw buildHttpError(409, '你已有待处理的绑定请求，请先处理后再试。');
      }
      if (state === 'target_busy') {
        throw buildHttpError(409, '对方账号已有其他待处理请求，请稍后再试。');
      }
    };

    const initialPendingState = await resolvePendingState();
    if (initialPendingState === 'same_pair') {
      return res.status(202).json({
        ok: true,
        pending: true,
        message: '绑定请求已发送，请让对方在应用内确认。',
      });
    }
    if (initialPendingState !== 'none') {
      throwPendingStateError(initialPendingState);
    }

    let bindRequest;
    try {
      bindRequest = await createBindingRequest(requester, target, inviteCode);
    } catch (error) {
      if (isPendingBindingConflict(error)) {
        await expireStalePendingBindingsForPair(req.userId, target.id);
        const retryPendingState = await resolvePendingState();
        if (retryPendingState === 'same_pair') {
          return res.status(202).json({
            ok: true,
            pending: true,
            message: '绑定请求已发送，请让对方在应用内确认。',
          });
        }
        if (retryPendingState !== 'none') {
          throwPendingStateError(retryPendingState);
        }
        try {
          bindRequest = await createBindingRequest(requester, target, inviteCode);
        } catch (retryError) {
          if (isPendingBindingConflict(retryError)) {
            throw buildHttpError(409, '已存在待处理的绑定请求，请等待确认。');
          }
          throw retryError;
        }
      } else if (isLikelySupabaseNetworkError(error)) {
        const recoveryPendingState = await resolvePendingState();
        if (recoveryPendingState === 'same_pair') {
          return res.status(202).json({
            ok: true,
            pending: true,
            message: '绑定请求已送达，请让对方在应用内确认。',
          });
        }
        if (recoveryPendingState !== 'none') {
          throwPendingStateError(recoveryPendingState);
        }
        throw error;
      }
      throw error;
    }

    fireAndForget(
      addNotification(
        req.userId,
        '绑定请求已发送',
        `已向 ${target.email} 发送绑定请求。`,
        'system'
      ),
      'notify-bind-request'
    );
    fireAndForget(
      addNotification(
        target.id,
        '待处理的绑定请求',
        `${requester.name || requester.email} 想与你绑定，请在关系页面同意或拒绝。`,
        'interaction'
      ),
      'notify-bind-target-pending'
    );

    fireAndForget(ensureUserSettings(req.userId, false), 'ensure-settings-connect');

    console.info(
      `[settings/connect] requester=${req.userId} target=${target.id} request=${bindRequest.id} totalMs=${
        Date.now() - startedAt
      }`
    );

    return res.status(202).json({
      ok: true,
      pending: true,
      message: '绑定请求已发送，请让对方在应用内确认。',
    });
  })
);

router.post(
  '/settings/disconnect',
  requireAuth,
  withAsync(async (req, res) => {
    const user = await getUserById(req.userId);
    if (!user) throw buildHttpError(404, '用户不存在');

    const partner = user.partner_id ? await getUserById(user.partner_id) : null;
    const clearPayload = {
      partner_id: null,
      bound_invitation_code: null,
    };

    const targetUserIds = partner ? [user.id, partner.id] : [user.id];
    const { data: updatedUsers, error: updateError } = await supabase
      .from('users')
      .update(clearPayload)
      .in('id', targetUserIds)
      .select('*');
    if (updateError) throw updateError;

    const selfUpdated = (updatedUsers || []).find((row) => row.id === user.id);
    if (!selfUpdated) {
      throw buildHttpError(500, '更新解绑状态失败');
    }

    const settingsSyncResults = await Promise.allSettled(
      targetUserIds.map((userId) => syncConnectionSettings(userId, false))
    );
    settingsSyncResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        console.error(
          `[disconnect-settings-sync] user=${targetUserIds[index]}`,
          result.reason?.message || result.reason
        );
      }
    });

    if (partner) {
      fireAndForget(
        addNotification(
          partner.id,
          '关系已解除',
          `${user.name || user.email} 解除了绑定关系。`,
          'interaction'
        ),
        'notify-partner-disconnect'
      );
    }

    fireAndForget(
      addNotification(user.id, '已解除绑定', '你已解除当前绑定关系。', 'system'),
      'notify-self-disconnect'
    );

    const settings = await ensureUserSettings(user.id, false);
    return res.json({ settings: mapSettings(settings, selfUpdated) });
  })
);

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

router.get(
  '/notifications',
  requireAuth,
  withAsync(async (req, res) => {
    const limitRaw = Number.parseInt(String(req.query?.limit ?? ''), 10);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 200;

    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', req.userId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return res.json({ notifications: (data || []).map(mapNotification) });
  })
);

router.post(
  '/notifications',
  requireAuth,
  withAsync(async (req, res) => {
    const { title, message, type } = req.body || {};
    if (!title || !message) {
      throw buildHttpError(400, 'title 和 message 为必填项');
    }
    const notificationType = type === 'interaction' ? 'interaction' : 'system';

    const { data, error } = await supabase
      .from('notifications')
      .insert({
        user_id: req.userId,
        title: String(title).trim(),
        message: String(message).trim(),
        type: notificationType,
      })
      .select('*')
      .single();
    if (error) throw error;
    return res.status(201).json({ notification: mapNotification(data) });
  })
);

router.patch(
  '/notifications/read-all',
  requireAuth,
  withAsync(async (req, res) => {
    const { error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('user_id', req.userId)
      .eq('read', false);
    if (error) throw error;
    return res.json({ ok: true });
  })
);

router.patch(
  '/notifications/:id/read',
  requireAuth,
  withAsync(async (req, res) => {
    const { data, error } = await supabase
      .from('notifications')
      .update({ read: true })
      .eq('id', req.params.id)
      .eq('user_id', req.userId)
      .select('*')
      .single();
    if (error) throw error;
    return res.json({ notification: mapNotification(data) });
  })
);

router.delete(
  '/notifications',
  requireAuth,
  withAsync(async (req, res) => {
    const { error } = await supabase.from('notifications').delete().eq('user_id', req.userId);
    if (error) throw error;
    return res.status(204).send();
  })
);

// ═══════════════════════════════════════════════════════════════
// Private Diary
// ═══════════════════════════════════════════════════════════════
const DIARY_CONTENT_MAX_LENGTH = 10_000;

const mapDiaryEntry = (row, authorMap) => {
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

router.get(
  '/diary',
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
      .from('diary_entries')
      .select('*')
      .in('user_id', sharedIds)
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) throw error;

    // Filter: private entries are only visible to their author
    const visible = (rows || []).filter(
      (r) => !r.is_private || r.user_id === req.userId
    );

    const authorMap = await loadUserMapByIds(sharedIds);
    const entries = visible.map((r) => mapDiaryEntry(r, authorMap));
    return res.json({ entries });
  })
);

router.post(
  '/diary',
  requireAuth,
  withAsync(async (req, res) => {
    const content = normalizeRequiredText(req.body?.content, 'content', DIARY_CONTENT_MAX_LENGTH);
    const dateStr = parseOptionalStrictDate(req.body?.date, 'date');
    const entryDate = dateStr || new Date().toISOString().slice(0, 10);
    const moodRaw = typeof req.body?.mood === 'string' ? req.body.mood.trim() : '';
    const mood = moodRaw.slice(0, 20) || null;
    const isPrivate = req.body?.isPrivate !== false; // default true

    const { data, error } = await supabase
      .from('diary_entries')
      .insert({
        user_id: req.userId,
        content,
        mood,
        entry_date: entryDate,
        is_private: isPrivate,
      })
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ entry: mapDiaryEntry(data, authorMap) });
  })
);

router.patch(
  '/diary/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const entryId = req.params.id;
    const patch = {};

    if (typeof req.body?.content === 'string') {
      patch.content = normalizeRequiredText(req.body.content, 'content', DIARY_CONTENT_MAX_LENGTH);
    }
    if (typeof req.body?.mood === 'string') {
      const m = req.body.mood.trim();
      patch.mood = m.slice(0, 20) || null;
    }
    if (typeof req.body?.isPrivate === 'boolean') {
      patch.is_private = req.body.isPrivate;
    }
    if (typeof req.body?.date === 'string') {
      patch.entry_date = parseOptionalStrictDate(req.body.date, 'date');
    }

    const { data, error } = await supabase
      .from('diary_entries')
      .update({ ...patch, updated_at: nowIso() })
      .eq('id', entryId)
      .eq('user_id', req.userId)
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ entry: mapDiaryEntry(data, authorMap) });
  })
);

router.delete(
  '/diary/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const { error } = await supabase
      .from('diary_entries')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.userId);
    if (error) throw error;
    return res.status(204).send();
  })
);

// ═══════════════════════════════════════════════════════════════
// Shared Wishes
// ═══════════════════════════════════════════════════════════════
const WISH_TITLE_MAX_LENGTH = 200;
const WISH_LINK_MAX_LENGTH = 2000;
router.get(
  '/wishes/preview',
  requireAuth,
  withAsync(async (req, res) => {
    const raw = String(req.query?.url || '').trim();
    if (!raw) throw buildHttpError(400, 'url 为必填项');
    if (raw.length > WISH_LINK_MAX_LENGTH) throw buildHttpError(400, '链接过长');

    // 抓不到就返回 null，前端退回普通链接展示，不把网络问题变成报错。
    const preview = await fetchLinkPreview(raw);
    if (!preview) throw buildHttpError(400, '无法获取链接信息');

    return res.json({ preview });
  })
);

const mapWish = (row, authorMap) => {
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

router.get(
  '/wishes',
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
      .from('wishes')
      .select('*')
      .in('user_id', sharedIds)
      .order('completed', { ascending: true })
      .order('created_at', { ascending: false });
    if (error) throw error;

    const authorMap = await loadUserMapByIds(sharedIds);
    const wishes = (rows || []).map((r) => mapWish(r, authorMap));
    return res.json({ wishes });
  })
);

router.post(
  '/wishes',
  requireAuth,
  withAsync(async (req, res) => {
    const title = normalizeRequiredText(req.body?.title, 'title', WISH_TITLE_MAX_LENGTH);
    const linkRaw = typeof req.body?.link === 'string' ? req.body.link.trim() : '';
    const link = linkRaw.slice(0, WISH_LINK_MAX_LENGTH) || null;

    const { data, error } = await supabase
      .from('wishes')
      .insert({ user_id: req.userId, title, link })
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds([req.userId]);
    return res.json({ wish: mapWish(data, authorMap) });
  })
);

router.patch(
  '/wishes/:id',
  requireAuth,
  withAsync(async (req, res) => {
    const patch = {};
    if (typeof req.body?.title === 'string') {
      patch.title = normalizeRequiredText(req.body.title, 'title', WISH_TITLE_MAX_LENGTH);
    }
    if (typeof req.body?.link === 'string') {
      const l = req.body.link.trim();
      patch.link = l.slice(0, WISH_LINK_MAX_LENGTH) || null;
    }
    if (typeof req.body?.completed === 'boolean') {
      patch.completed = req.body.completed;
    }

    // Allow either partner to toggle completed (shared list)
    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id,partner_id')
      .eq('id', req.userId)
      .single();
    if (userError) throw userError;
    const sharedIds = buildSharedUserIds(user);

    const { data, error } = await supabase
      .from('wishes')
      .update({ ...patch, updated_at: nowIso() })
      .eq('id', req.params.id)
      .in('user_id', sharedIds)
      .select('*')
      .single();
    if (error) throw error;

    const authorMap = await loadUserMapByIds(sharedIds);
    return res.json({ wish: mapWish(data, authorMap) });
  })
);

router.delete(
  '/wishes/:id',
  requireAuth,
  withAsync(async (req, res) => {
    // Only the author can delete
    const { error } = await supabase
      .from('wishes')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.userId);
    if (error) throw error;
    return res.status(204).send();
  })
);

// ═══════════════════════════════════════════════════════════════
// Daily Mood
// ═══════════════════════════════════════════════════════════════
const VALID_MOODS = new Set(['happy', 'calm', 'sad', 'anxious', 'angry']);
const MOOD_NOTE_MAX_LENGTH = 500;

const mapDailyMood = (row, authorMap) => {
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

// ═══════════════════════════════════════════════════════════════
// Thumbkiss (real-time via polling)
// ═══════════════════════════════════════════════════════════════
const THUMBKISS_WINDOW_SECONDS = 30;

const mapThumbkissSession = (row) => {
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

    return res.json({ session: mapThumbkissSession(data) });
  })
);

// Poll for incoming thumbkiss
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

// Press — record timestamp for either side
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

    if (session.status === 'expired') {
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

    return res.json({ session: mapThumbkissSession(updated) });
  })
);

// Check status of a specific session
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

// ─── Web Push：PWA 通知「想你了」（Word 需求 §5.2）────────────
// 没有配 VAPID 密钥时整块功能返回 503，前端据此隐藏入口，其它接口不受影响。

router.get(
  '/push/public-key',
  withAsync(async (_req, res) => {
    if (!isPushEnabled()) {
      throw notConfiguredError();
    }
    return res.json({ publicKey: config.push.publicKey });
  })
);

router.get(
  '/push/status',
  requireAuth,
  withAsync(async (req, res) => {
    if (!isPushEnabled()) {
      return res.json({ configured: false, subscribed: false, deviceCount: 0 });
    }
    const { data, error } = await supabase
      .from('push_subscriptions')
      .select('id')
      .eq('user_id', req.userId);
    if (error) throw error;
    const deviceCount = data?.length || 0;
    return res.json({ configured: true, subscribed: deviceCount > 0, deviceCount });
  })
);

router.post(
  '/push/subscribe',
  requireAuth,
  withAsync(async (req, res) => {
    if (!isPushEnabled()) {
      throw notConfiguredError();
    }
    let subscription;
    try {
      subscription = normalizeSubscription(req.body);
    } catch (error) {
      throw buildHttpError(400, error.message);
    }

    // endpoint 是设备级唯一键：同一台设备换账号登录时必须改绑，而不是插一条新的，
    // 否则前一个账号会一直收到后一个账号的通知。
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: req.userId,
        endpoint: subscription.endpoint,
        p256dh: subscription.p256dh,
        auth: subscription.auth,
        user_agent: String(req.get('user-agent') || '').slice(0, 200) || null,
        last_seen_at: nowIso(),
      },
      { onConflict: 'endpoint' }
    );
    if (error) throw error;

    return res.json({ ok: true });
  })
);

const unsubscribeHandler = withAsync(async (req, res) => {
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

router.delete('/push/unsubscribe', requireAuth, unsubscribeHandler);
router.post('/push/unsubscribe', requireAuth, unsubscribeHandler);

router.post(
  '/push/nudge',
  requireAuth,
  withAsync(async (req, res) => {
    if (!isPushEnabled()) {
      throw notConfiguredError();
    }

    const { data: user, error: userError } = await supabase
      .from('users')
      .select('id,name,partner_id')
      .eq('id', req.userId)
      .single();
    if (userError) throw userError;
    if (!user?.partner_id) {
      throw buildHttpError(400, '尚未绑定伴侣，无法发送「想你了」');
    }

    const cooldown = checkNudgeCooldown(req.userId);
    if (!cooldown.allowed) {
      // 直接回 429，而不是 throw：错误处理器只透出 message，
      // 前端需要 retryAfterSeconds 才能显示倒计时。
      return res.status(429).json({
        error: `刚戳过啦，${cooldown.retryAfterSeconds} 秒后再试`,
        retryAfterSeconds: cooldown.retryAfterSeconds,
      });
    }

    const senderName = String(user.name || '').trim() || '你的另一半';
    const result = await sendPushToUser(user.partner_id, {
      title: '想你了',
      body: `${senderName} 想你了 💗`,
      tag: 'gifts-nudge',
      url: '/?view=timeline',
      sentAt: nowIso(),
    });

    if (result.sent > 0) markNudgeSent(req.userId);

    // 对外只暴露两种失败原因：对方没开通知 / 投递失败。内部代码不外泄。
    const reason =
      result.sent > 0
        ? undefined
        : result.skipped === 'no_subscription'
          ? 'partner_has_no_subscription'
          : result.skipped || 'delivery_failed';

    return res.json({
      delivered: result.sent > 0,
      devices: result.sent,
      pruned: result.pruned,
      failed: result.failed,
      reason,
    });
  })
);

export default router;


