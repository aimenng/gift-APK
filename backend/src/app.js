import cors from 'cors';
import express from 'express';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import authRoutes from './routes/authRoutes.js';
import appRoutes from './routes/appRoutes.js';
import { parseDataUrl, verifyAvatarToken } from './avatarUrl.js';
import { config, requireConfig } from './config.js';
import { supabase } from './supabaseClient.js';

requireConfig();

const app = express();

// Vercel sits behind a reverse proxy — trust it so express-rate-limit
// can read the real client IP from X-Forwarded-For.
if (process.env.VERCEL) {
  app.set('trust proxy', 1);
}

app.use(
  cors({
    origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((x) => x.trim()),
    credentials: false,
  })
);
app.use(compression());
// Private responses (including authentication errors) must never enter a shared cache.
// Content-addressed avatar bytes explicitly opt in to immutable caching below.
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('Pragma', 'no-cache');
  next();
});
app.use(express.json({ limit: config.bodyLimit }));
app.use((req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', () => {
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs >= 400) {
      console.info(`[api-slow] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${elapsedMs}ms)`);
    }
  });
  next();
});

const buildLimiter = (windowMs, max, message) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: message },
  });

const apiRateLimiter = buildLimiter(config.rateLimitWindowMs, config.rateLimitApiMax, '请求过于频繁，请稍后再试');
const authRateLimiter = buildLimiter(config.rateLimitWindowMs, config.rateLimitAuthMax, '认证请求过于频繁，请稍后再试');
const sensitiveAuthLimiter = buildLimiter(
  config.rateLimitWindowMs,
  config.rateLimitSensitiveMax,
  '敏感操作过于频繁，请 1 分钟后再试'
);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'gifts-backend',
    time: new Date().toISOString(),
  });
});

app.get('/', (_req, res) => {
  res.status(200).send(
    `Backend is running. Frontend dev server: ${config.frontendUrl || 'http://localhost:5173'}`
  );
});

/**
 * 头像字节。URL 里带内容指纹（v）+ HMAC 签名（t），所以：
 *  - <img src> 不需要 Authorization 头也能取；
 *  - 签名挡住拿 userId 直接扫图的路子；
 *  - 内容一变 v 就变，配合一年 immutable 缓存也不会看到旧图。
 */
app.get('/api/avatars/:userId', async (req, res, next) => {
  try {
    const { userId } = req.params;
    const version = String(req.query.v || '');
    const token = String(req.query.t || '');
    if (!verifyAvatarToken(userId, version, token)) {
      return res.status(403).json({ error: '头像地址无效' });
    }

    const { data, error } = await supabase
      .from('users')
      .select('id,avatar')
      .eq('id', userId)
      .maybeSingle();
    if (error) return next(error);
    if (!data) return res.status(404).json({ error: '用户不存在' });

    const parsed = parseDataUrl(data.avatar || '');
    if (!parsed) return res.status(404).json({ error: '该用户没有可提供的头像' });

    res.set('Content-Type', parsed.mime);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('X-Content-Type-Options', 'nosniff');
    return res.send(parsed.buffer);
  } catch (error) {
    return next(error);
  }
});

app.use('/api', apiRateLimiter);
app.use('/api/auth', authRateLimiter);
app.use('/api/auth/login', sensitiveAuthLimiter);
app.use('/api/auth/register/request-code', sensitiveAuthLimiter);
app.use('/api/auth/register/verify', sensitiveAuthLimiter);
app.use('/api/auth/password/request-reset-code', sensitiveAuthLimiter);
app.use('/api/auth/password/reset', sensitiveAuthLimiter);

app.use('/api/auth', authRoutes);
app.use('/api', appRoutes);

app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});

// PostgREST/Postgres errors carry a `code` but no HTTP status, so without this map they
// all fall through to a misleading 500.
const HTTP_STATUS_BY_DB_CODE = {
  PGRST116: 404, // .single() matched no row — the record is gone or belongs to someone else
  PGRST102: 404,
  23505: 409, // unique violation
  23503: 409, // foreign key violation
  23502: 400, // not-null violation
  22001: 400, // value too long for column
};

const DB_CODE_MESSAGES = {
  PGRST116: '记录不存在或无权访问',
  23505: '内容重复，请稍后重试',
  23503: '关联数据不存在，请刷新后重试',
  23502: '缺少必填内容',
  22001: '内容过长，请精简后重试',
};

app.use((error, _req, res, _next) => {
  const dbCode = String(error?.code || '');
  const mappedStatus = HTTP_STATUS_BY_DB_CODE[dbCode];
  const status = error.status || mappedStatus || 500;
  const rawMessage = typeof error.message === 'string' ? error.message : 'Internal server error';
  let message = rawMessage;

  if (typeof message === 'string' && message.includes("Could not find the table 'public.focus_stats'")) {
    message = '数据库缺少 focus_stats 表，请先执行 backend/supabase/migration_20260210_focus_stats_cloud.sql';
  }

  if (typeof message === 'string' && message.includes("Could not find the table 'public.focus_timer_state'")) {
    message = '数据库缺少 focus_timer_state 表，请先执行 backend/supabase/migration_20260213_focus_timer_state.sql';
  }

  if (typeof message === 'string' && message.includes('complete_focus_session')) {
    message =
      '数据库缺少 complete_focus_session 函数，请先执行 backend/supabase/migration_20261024_focus_session_atomic.sql';
  }

  if (typeof message === 'string' && message.includes('consume_verification_attempt')) {
    message =
      '数据库缺少 consume_verification_attempt 函数，请先执行 backend/supabase/migration_20261024_atomic_verification_attempts.sql';
  }

  if (
    typeof message === 'string' &&
    message.includes("Could not find the 'token_version' column of 'users'")
  ) {
    message =
      '数据库缺少 users.token_version 字段，请先执行 backend/supabase/migration_20260211_token_version.sql';
  }

  if (
    typeof message === 'string' &&
    message.includes('Could not find the') &&
    message.includes("column of 'users'")
  ) {
    message = '数据库缺少 users 新字段，请先执行 backend/supabase/migration_20260209_email_binding.sql';
  }

  if (typeof message === 'string' && message.includes("Could not find the table 'public.email_verifications'")) {
    message = '数据库缺少 email_verifications 表，请先执行 backend/supabase/migration_20260209_email_binding.sql';
  }

  if (typeof message === 'string' && message.includes("Could not find the table 'public.binding_requests'")) {
    message = '数据库缺少 binding_requests 表，请先执行 backend/supabase/migration_20260209_email_binding.sql';
  }

  if (typeof message === 'string' && message.includes("Could not find the table 'public.period_tracker_entries'")) {
    message = '数据库缺少 period_tracker_entries 表，请先执行 backend/supabase/migration_20260210_period_tracker_sync.sql';
  }

  if (
    typeof message === 'string' &&
    message.includes('duplicate key value violates unique constraint "users_email_key"')
  ) {
    message = '该邮箱已完成注册，请直接登录。';
  }

  if (
    typeof message === 'string' &&
    (message.toLowerCase().includes('fetch failed') || message.toLowerCase().includes('connect timeout'))
  ) {
    message = '后端与数据库通信异常，请稍后重试';
  }

  // Raw PostgREST/Postgres text is useless to users and leaks schema details, so swap in a
  // generic one — but only when none of the specific rewrites above already matched.
  if (!error.status && mappedStatus && message === rawMessage && DB_CODE_MESSAGES[dbCode]) {
    message = DB_CODE_MESSAGES[dbCode];
  }

  // expected=true 的是「预期内的降级」（例如没配 VAPID 的 503），不该打整条栈。
  if (status >= 500 && !error.expected) {
    console.error('[Backend Error]', error);
    // None of the known-issue rewrites matched, so `message` is still raw driver text that
    // can leak table and column names. It is logged above; the client gets a generic one.
    if (message === rawMessage) {
      message = '服务器内部错误，请稍后重试';
    }
  }

  res.status(status).json({ error: message });
});

export default app;
