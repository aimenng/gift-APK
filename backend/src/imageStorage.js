import crypto from 'node:crypto';
import { config } from './config.js';
import { supabase } from './supabaseClient.js';
import { buildHttpError } from './helpers.js';

const DATA_URL_RE = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/;
const STORAGE_REF_PREFIX = 'storage:';
const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};
const ALLOWED_INLINE_IMAGE_MIMES = new Set(Object.keys(MIME_TO_EXT));
const EXTERNAL_IMAGE_MAX_LENGTH = 2048;
const EXTERNAL_IMAGE_ALLOWED_PREFIXES = ['/api/images/', '/api/avatars/', 'https://'];

let bucketReadyPromise = null;
const signedUrlCache = new Map();
const SIGNED_URL_CACHE_MAX_ENTRIES = 8000;
const SIGNED_URL_CACHE_SAFETY_MS = 30 * 1000;

const pruneSignedUrlCache = () => {
  const now = Date.now();
  for (const [key, value] of signedUrlCache.entries()) {
    if (!value?.url || !value?.expiresAt || value.expiresAt <= now) {
      signedUrlCache.delete(key);
    }
  }
  while (signedUrlCache.size > SIGNED_URL_CACHE_MAX_ENTRIES) {
    const oldestKey = signedUrlCache.keys().next().value;
    if (!oldestKey) break;
    signedUrlCache.delete(oldestKey);
  }
};

const getCachedSignedUrl = (storageKey) => {
  if (!storageKey) return null;
  const hit = signedUrlCache.get(storageKey);
  if (!hit?.url || !hit?.expiresAt) return null;
  if (hit.expiresAt <= Date.now()) {
    signedUrlCache.delete(storageKey);
    return null;
  }
  return hit.url;
};

const saveSignedUrlCache = (storageKey, deliveryUrl, ttlSeconds) => {
  if (!storageKey || !deliveryUrl) return;
  const ttlMs = Math.max(5_000, Number(ttlSeconds || 0) * 1000 - SIGNED_URL_CACHE_SAFETY_MS);
  signedUrlCache.set(storageKey, {
    url: deliveryUrl,
    expiresAt: Date.now() + ttlMs,
  });
  pruneSignedUrlCache();
};

const normalizeErrorMessage = (error) => String(error?.message || error || '').toLowerCase();

const extractStorageKeyFromRef = (value) => {
  if (typeof value !== 'string') return null;
  if (!value.startsWith(STORAGE_REF_PREFIX)) return null;
  const key = value.slice(STORAGE_REF_PREFIX.length).trim();
  return key || null;
};

const buildDeliveryUrlForKey = async (key) => {
  if (!key || !config.imageBucket) return null;

  if (config.imageBucketPublic) {
    const { data } = supabase.storage.from(config.imageBucket).getPublicUrl(key);
    return data?.publicUrl || null;
  }

  const { data, error } = await supabase.storage
    .from(config.imageBucket)
    .createSignedUrl(key, config.imageSignedUrlTtlSeconds);
  if (error) throw error;
  return data?.signedUrl || null;
};

const ensureBucketReady = async () => {
  if (!config.imageStorageEnabled || !config.imageBucket) return false;
  if (bucketReadyPromise) return bucketReadyPromise;

  bucketReadyPromise = (async () => {
    const bucketName = config.imageBucket;
    const { data: bucket, error } = await supabase.storage.getBucket(bucketName);

    if (error) {
      const message = normalizeErrorMessage(error);
      const notFound =
        message.includes('not found') || message.includes('does not exist') || message.includes('404');

      if (!notFound) {
        throw error;
      }

      const { error: createError } = await supabase.storage.createBucket(bucketName, {
        public: config.imageBucketPublic,
        fileSizeLimit: '20MB',
      });
      if (createError) {
        const createMessage = normalizeErrorMessage(createError);
        const duplicate =
          createMessage.includes('already exists') || createMessage.includes('duplicate');
        if (!duplicate) {
          throw createError;
        }
      }
      return true;
    }

    if (bucket && bucket.public !== config.imageBucketPublic) {
      const { error: updateError } = await supabase.storage.updateBucket(bucketName, {
        public: config.imageBucketPublic,
      });
      if (updateError) throw updateError;
    }

    return true;
  })();

  return bucketReadyPromise;
};

const parseDataUrl = (image) => {
  if (typeof image !== 'string') return null;
  const match = image.match(DATA_URL_RE);
  if (!match) return null;
  return {
    mime: String(match[1] || '').toLowerCase(),
    base64: match[2] || '',
  };
};

const ensureDataUrlSizeWithinLimit = (parsed) => {
  if (!parsed) return;
  const bytes = Buffer.byteLength(parsed.base64 || '', 'base64');
  if (bytes <= 0) {
    throw buildHttpError(400, '图片内容为空');
  }
  if (bytes > config.maxImageBytes) {
    const maxMb = Math.floor(config.maxImageBytes / (1024 * 1024));
    throw buildHttpError(413, `图片过大，单张图片最大支持 ${maxMb}MB`);
  }
};

export const validateMemoryImageInput = (image) => {
  if (typeof image !== 'string' || !image.trim()) {
    throw buildHttpError(400, 'image is required');
  }
  const value = image.trim();
  const parsed = parseDataUrl(value);
  if (parsed) {
    // 只有这几种栅格格式会落库/上传。image/svg+xml 之类可以在浏览器里执行脚本，
    // 绝不能以原始 content-type 写进（可能是公共的）图片桶。
    if (!ALLOWED_INLINE_IMAGE_MIMES.has(parsed.mime)) {
      throw buildHttpError(400, `不支持的图片格式：${parsed.mime}`);
    }
    ensureDataUrlSizeWithinLimit(parsed);
    return;
  }
  // 非 data URL 之前完全不校验：任意外链（追踪像素、钓鱼图）都能写进回忆并渲染出来。
  if (value.startsWith(STORAGE_REF_PREFIX)) return;
  if (value.length > EXTERNAL_IMAGE_MAX_LENGTH) {
    throw buildHttpError(400, `image 过长（≤${EXTERNAL_IMAGE_MAX_LENGTH} 字符）`);
  }
  if (!EXTERNAL_IMAGE_ALLOWED_PREFIXES.some((prefix) => value.startsWith(prefix))) {
    throw buildHttpError(400, 'image 必须是 data URL、storage: 引用、站内图片路径或 https 链接');
  }
};

// 回忆墙的模糊占位图：客户端把原图缩到 ~20px 宽再压成 JPEG data URL 传上来，
// 用来在原图加载完之前占住版位。必须比原图小两个数量级，所以单独限长，
// 不走 ensureDataUrlSizeWithinLimit（那是给 10MB 原图用的）。
export const MEMORY_BLUR_MAX_LENGTH = 4096;

export const validateMemoryBlurInput = (blur) => {
  if (blur === undefined || blur === null) return null;
  if (typeof blur !== 'string') {
    throw buildHttpError(400, 'imageBlur 必须是字符串');
  }
  const value = blur.trim();
  if (!value) return null;
  if (value.length > MEMORY_BLUR_MAX_LENGTH) {
    throw buildHttpError(400, `imageBlur 过长（≤${MEMORY_BLUR_MAX_LENGTH} 字符）`);
  }
  const parsed = parseDataUrl(value);
  if (!parsed) {
    throw buildHttpError(400, 'imageBlur 必须是 data URL');
  }
  if (!ALLOWED_INLINE_IMAGE_MIMES.has(parsed.mime)) {
    throw buildHttpError(400, `不支持的占位图格式：${parsed.mime}`);
  }
  return value;
};

export const toStorageRef = (storageKey) => {
  if (!storageKey) return '';
  return `${STORAGE_REF_PREFIX}${storageKey}`;
};

export const extractStorageKeyFromPublicUrl = (url) => {
  if (typeof url !== 'string' || !config.imageBucket) return null;
  const marker = `/storage/v1/object/public/${config.imageBucket}/`;
  const index = url.indexOf(marker);
  if (index < 0) return null;
  const rawKey = url.slice(index + marker.length).split('?')[0];
  return rawKey ? decodeURIComponent(rawKey) : null;
};

export const extractStorageKeyFromImage = (image) =>
  extractStorageKeyFromRef(image) || extractStorageKeyFromPublicUrl(image);

export const resolveMemoryImageUrl = async (image) => {
  if (typeof image !== 'string' || !image) return '';
  if (!config.imageStorageEnabled || !config.imageBucket) return image;

  const storageKey = extractStorageKeyFromImage(image);
  if (!storageKey) return image;

  const cached = getCachedSignedUrl(storageKey);
  if (cached) return cached;

  try {
    const resolved = await buildDeliveryUrlForKey(storageKey);
    if (resolved) {
      saveSignedUrlCache(
        storageKey,
        resolved,
        config.imageBucketPublic ? 24 * 60 * 60 : config.imageSignedUrlTtlSeconds
      );
    }
    return resolved || image;
  } catch (error) {
    console.warn('[memory-image-resolve] fallback to raw image value:', error?.message || error);
    return image;
  }
};

export const removeStoredMemoryImages = async (keys) => {
  if (!config.imageStorageEnabled || !config.imageBucket) return;
  const validKeys = (Array.isArray(keys) ? keys : []).filter(Boolean);
  if (validKeys.length === 0) return;
  const { error } = await supabase.storage.from(config.imageBucket).remove(validKeys);
  if (error) throw error;
  validKeys.forEach((key) => signedUrlCache.delete(key));
};

export const persistMemoryImageDetailed = async (image, userId) => {
  const parsed = parseDataUrl(image);
  if (!parsed) {
    return { image, uploaded: false, storageKey: null };
  }

  // 纵深防御：即使调用方忘了先 validate，这里也不允许把可执行格式按原样 content-type 上传。
  if (!ALLOWED_INLINE_IMAGE_MIMES.has(parsed.mime)) {
    throw buildHttpError(400, `不支持的图片格式：${parsed.mime}`);
  }

  ensureDataUrlSizeWithinLimit(parsed);

  if (!config.imageStorageEnabled || !config.imageBucket) {
    return { image, uploaded: false, storageKey: null };
  }

  const ext = MIME_TO_EXT[parsed.mime] || 'jpg';
  const bytes = Buffer.from(parsed.base64, 'base64');
  if (!bytes.length) {
    throw buildHttpError(400, '图片内容为空');
  }

  await ensureBucketReady();

  const key = `memories/${userId}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
  const { error: uploadError } = await supabase.storage.from(config.imageBucket).upload(key, bytes, {
    contentType: parsed.mime,
    upsert: false,
    cacheControl: '31536000',
  });

  if (uploadError) throw uploadError;

  const imageValue = toStorageRef(key);
  return {
    image: imageValue || image,
    uploaded: true,
    storageKey: key,
  };
};

export const persistMemoryImage = async (image, userId) => {
  const result = await persistMemoryImageDetailed(image, userId);
  return result.image;
};

export const persistAvatarImageDetailed = async (avatar, userId) => {
  const parsed = parseDataUrl(avatar);
  if (!parsed) {
    return { avatar, uploaded: false, storageKey: null };
  }

  ensureDataUrlSizeWithinLimit(parsed);

  if (!config.imageStorageEnabled || !config.imageBucket) {
    return { avatar, uploaded: false, storageKey: null };
  }

  const ext = MIME_TO_EXT[parsed.mime] || 'jpg';
  const bytes = Buffer.from(parsed.base64, 'base64');
  if (!bytes.length) {
    throw buildHttpError(400, '头像内容为空');
  }

  await ensureBucketReady();

  const key = `avatars/${userId}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
  const { error: uploadError } = await supabase.storage.from(config.imageBucket).upload(key, bytes, {
    contentType: parsed.mime,
    upsert: false,
    cacheControl: '31536000',
  });

  if (uploadError) throw uploadError;

  const avatarValue = toStorageRef(key);
  return {
    avatar: avatarValue || avatar,
    uploaded: true,
    storageKey: key,
  };
};
