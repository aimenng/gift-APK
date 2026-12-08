import { apiGet } from '@/shared/utils/apiClient';
import { captureAuthSession, isAuthSessionCurrent } from '@/shared/utils/authToken';
import { normalizeWishLinkInput } from '../../../shared/contracts/wishes.js';

export interface WishLinkPreview {
  url: string;
  host: string;
  title: string;
  description: string;
  image: string;
  favicon: string;
}

const createCache = () => ({
  session: captureAuthSession(),
  previews: new Map<string, WishLinkPreview>(),
  pending: new Map<string, Promise<WishLinkPreview | null>>(),
});
let cache = createCache();
const currentCache = () => {
  if (!isAuthSessionCurrent(cache.session)) cache = createCache();
  return cache;
};

export const readWishPreview = (url: string): WishLinkPreview | null =>
  currentCache().previews.get(url) ?? null;

export const fetchWishPreview = async (raw: string): Promise<WishLinkPreview | null> => {
  const url = normalizeWishLinkInput(raw);
  if (!url) return null;
  const owner = currentCache();
  if (!owner.session.token) return null;
  const cached = owner.previews.get(url);
  if (cached) return cached;
  const pending = owner.pending.get(url);
  if (pending) return pending;

  const task = (async () => {
    try {
      const result = await apiGet<{ preview: WishLinkPreview | null }>(`/wishes/preview?url=${encodeURIComponent(url)}`);
      if (!isAuthSessionCurrent(owner.session)) return null;
      const preview = result.preview;
      if (preview) {
        // Cache successful metadata only; network failures remain retryable.
        if (owner.previews.size >= 128) owner.previews.delete(owner.previews.keys().next().value!);
        owner.previews.set(url, preview);
      }
      return preview;
    } catch {
      return null;
    } finally {
      // Old work only ever touches its own session's map.
      owner.pending.delete(url);
    }
  })();
  owner.pending.set(url, task);
  return task;
};
