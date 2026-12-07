import crypto from 'crypto';
import { config } from './config.js';

/**
 * 头像不再跟着 JSON 走。
 *
 * 之前 users.avatar 是 base64 data URL（一张 100~170KB），而 /api/app/state 会把
 * 每条回忆、每个纪念日的 author 都嵌一份完整用户对象 —— 7 个纪念日 + 2 条回忆
 * 就等于同一张头像被塞了 9 遍，一个请求 1.47MB，解析它够手机卡一下。
 *
 * 现在：小头像（<= 4KB，多数是预设像素头像）继续内联；大头像换成
 * `/api/avatars/<userId>?v=<内容指纹>&t=<签名>`，由独立路由按字节下发，
 * 带一年 immutable 缓存 —— 第一次之后浏览器直接命中本地缓存，JSON 里只剩几十字节。
 */

const INLINE_AVATAR_LIMIT = 4096;
const TOKEN_SALT = 'gifts-avatar-v1';

export const avatarVersion = (avatar) =>
  crypto.createHash('sha1').update(String(avatar)).digest('hex').slice(0, 10);

const signAvatar = (userId, version) =>
  crypto
    .createHmac('sha256', config.jwtSecret || TOKEN_SALT)
    .update(`${TOKEN_SALT}:${userId}:${version}`)
    .digest('base64url')
    .slice(0, 24);

export const verifyAvatarToken = (userId, version, token) => {
  if (!userId || !version || !token) return false;
  const expected = signAvatar(userId, version);
  const given = String(token);
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
};

/**
 * data URL -> 可缓存的 URL；其余（空值、http(s)、`storage:` 引用）原样返回。
 * 幂等：已经是 `/api/avatars/...` 的字符串不会再被处理第二次。
 */
export const toAvatarUrl = (userId, avatar) => {
  const value = typeof avatar === 'string' ? avatar : '';
  if (!value || !userId) return value;
  if (!value.startsWith('data:')) return value;
  if (value.length <= INLINE_AVATAR_LIMIT) return value;

  const version = avatarVersion(value);
  return `/api/avatars/${userId}?v=${version}&t=${signAvatar(userId, version)}`;
};

/** `data:image/png;base64,xxxx` -> { mime, buffer }，不是 data URL 时返回 null。 */
export const parseDataUrl = (value) => {
  if (typeof value !== 'string' || !value.startsWith('data:')) return null;
  const commaIndex = value.indexOf(',');
  if (commaIndex === -1) return null;
  const header = value.slice(5, commaIndex);
  const payload = value.slice(commaIndex + 1);
  if (!/;base64$/i.test(header)) return null;
  const mime = header.replace(/;base64$/i, '').trim() || 'application/octet-stream';
  try {
    return { mime, buffer: Buffer.from(payload, 'base64') };
  } catch {
    return null;
  }
};
