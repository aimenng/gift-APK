// @ts-check
// Shared runtime contract: plain ESM works in Node and Vite without a second build.
import { z } from 'zod';

export const WISH_TITLE_MAX_LENGTH = 200;
export const WISH_LINK_MAX_LENGTH = 2000;

/**
 * Validate an explicit http(s) URL string (already trimmed and non-empty).
 * @param {string} value
 * @returns {boolean}
 */
export const isValidHttpUrl = (value) => {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname)
      && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
};

/**
 * Normalize a user-typed wish link in the UI (adds https:// when scheme is omitted).
 * @param {string} raw
 * @returns {string | null}
 */
export const normalizeWishLinkInput = (raw) => {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (value.length > WISH_LINK_MAX_LENGTH) return null;
  const explicitScheme = /^[a-z][a-z\d+.-]*:/i.test(value);
  const hostWithPort = /^[\w.-]+:\d+(?:[/?#]|$)/.test(value);
  const withScheme = explicitScheme && !hostWithPort ? value : `https://${value}`;
  try {
    if (!isValidHttpUrl(withScheme)) return null;
    const normalized = new URL(withScheme).toString();
    // Unicode/escaping and the implicit scheme can expand a short input.
    return normalized.length <= WISH_LINK_MAX_LENGTH ? normalized : null;
  } catch {
    return null;
  }
};

const title = z
  .string({ error: '愿望标题必须是文本' })
  .trim()
  .min(1, '请输入愿望内容')
  .max(WISH_TITLE_MAX_LENGTH, '愿望标题过长');

const link = z
  .string({ error: '链接必须是文本' })
  .trim()
  .max(WISH_LINK_MAX_LENGTH, '链接过长')
  .refine((value) => !value || isValidHttpUrl(value), { error: '仅支持有效的 http/https 链接' })
  .transform((value) => value || null)
  .nullable();

const completed = z.boolean({ error: 'completed 必须是布尔值' });

export const wishCreateSchema = z.object({
  title,
  link: link.optional(),
});

export const wishPatchSchema = z
  .object({
    title: title.optional(),
    link: link.optional(),
    completed: completed.optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    error: '至少提供一个可修改字段',
  });
