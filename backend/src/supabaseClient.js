import { createClient } from '@supabase/supabase-js';
import { config, requireConfig } from './config.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const withTimeout = (promise, timeoutMs, timeoutMessage) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });

const isRetriableNetworkError = (error) => {
  const message = String(error?.message || error || '').toLowerCase();
  if (error?.name === 'AbortError') return true;
  if (message.includes('und_err_connect_timeout')) return true;
  if (message.includes('connect timeout error')) return true;
  if (message.includes('fetch failed')) return true;
  if (message.includes('econnreset')) return true;
  if (message.includes('terminated')) return true;
  if (message.includes('body timeout')) return true;
  if (message.includes('supabase_body_timeout')) return true;
  return false;
};

const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Response 的构造器拒绝给这些状态码塞 body（哪怕是空字符串）。PostgREST 的 DELETE
// 默认就回 204，所以这里必须保留"没有 body"的语义，否则每次删除都会在重新包装响应
// 时炸成 500 —— 而库里那行其实已经删掉了，客户端看到一个失败却查不到痕迹。
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

const robustFetch = async (url, options = {}) => {
  const method = String(options?.method || 'GET').toUpperCase();
  const isIdempotent = IDEMPOTENT_METHODS.has(method);
  const maxAttempts = isIdempotent ? config.supabaseReadMaxAttempts : config.supabaseWriteMaxAttempts;
  const timeoutMs = isIdempotent ? config.supabaseReadTimeoutMs : config.supabaseWriteTimeoutMs;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    const onAbort = () => controller.abort();

    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener('abort', onAbort, { once: true });
    }

    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      const bodyText = await withTimeout(
        response.text(),
        timeoutMs,
        `SUPABASE_BODY_TIMEOUT_${timeoutMs}`
      );
      if (NULL_BODY_STATUSES.has(response.status)) {
        return new Response(null, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      }
      return new Response(bodyText, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } catch (error) {
      if (attempt === maxAttempts || !isRetriableNetworkError(error)) {
        throw error;
      }
      await sleep(250 * attempt);
    } finally {
      clearTimeout(timeout);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onAbort);
      }
    }
  }

  throw new Error('Unexpected fetch retry state');
};

// This module is evaluated while `app.js` is still being imported, i.e. before its own
// requireConfig() call. Validate here so a missing backend/.env reports the real cause
// instead of supabase-js's opaque "supabaseUrl is required.".
requireConfig();

export const supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
  global: {
    fetch: robustFetch,
  },
});
