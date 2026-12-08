import React, { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react';
import { useViewScope } from '@/shared/hooks/useViewScope';
import { fetchWishPreview, readWishPreview, type WishLinkPreview } from './wishPreview';
export { fetchWishPreview } from './wishPreview';
import { Sparkles, Plus, Trash2, X, Check, Link2, ExternalLink, Loader2 } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/shared/utils/apiClient';
import { useToast } from '@/shared/ui/Toast';
import type { Wish } from '@/shared/types';
import {
  WISH_LINK_MAX_LENGTH,
  WISH_TITLE_MAX_LENGTH,
  normalizeWishLinkInput,
  wishCreateSchema,
  wishPatchSchema,
} from '../../../shared/contracts/wishes.js';

interface WishListModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

export const WishListModal: React.FC<WishListModalProps> = ({ isOpen, onClose }) => {
  const { currentUser, partner } = useAuth();
  const { showToast } = useToast();
  const [wishes, setWishes] = useState<Wish[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [link, setLink] = useState('');
  const [draftPreview, setDraftPreview] = useState<WishLinkPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const savingRef = useRef<(() => boolean) | null>(null);
  const captureView = useViewScope(isOpen && Boolean(currentUser?.id), `${currentUser?.id}:${partner?.id}`);
  const loadEpoch = useRef(0);

  const resetComposer = useCallback(() => {
    setTitle('');
    setLink('');
    setDraftPreview(null);
    setPreviewLoading(false);
  }, []);

  const loadWishes = useCallback(async () => {
    if (!currentUser?.id) return;
    const isCurrent = captureView();
    const epoch = ++loadEpoch.current;
    setLoading(true);
    try {
      const result = await apiGet<{ wishes: Wish[] }>('/wishes');
      if (isCurrent() && epoch === loadEpoch.current) setWishes(result.wishes || []);
    } catch (error) {
      if (isCurrent() && epoch === loadEpoch.current && !isAbortError(error)) {
        showToast('愿望清单加载失败，请稍后重试', 'error');
      }
    } finally {
      if (isCurrent() && epoch === loadEpoch.current) setLoading(false);
    }
  }, [currentUser?.id, partner?.id, showToast, captureView]);

  useLayoutEffect(() => {
    savingRef.current = null;
    setSaving(false);
    setLoading(false);
    setWishes([]);
    resetComposer();
    if (isOpen) void loadWishes();
    return () => {
      loadEpoch.current += 1;
    };
  }, [isOpen, loadWishes, resetComposer]);

  // Resolve a preview as soon as the pasted link looks like a URL, and prefill
  // the title from the page metadata (the "Pinterest card" behaviour from the
  // design doc) without ever overwriting something the user already typed.
  useEffect(() => {
    if (!isOpen) return;
    const url = normalizeWishLinkInput(link);
    if (!url) {
      setDraftPreview(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    const isCurrent = captureView();
    setPreviewLoading(true);
    const timer = setTimeout(async () => {
      const preview = await fetchWishPreview(url);
      if (cancelled || !isCurrent()) return;
      setPreviewLoading(false);
      setDraftPreview(preview);
      if (preview?.title) {
        setTitle((prev) => (prev.trim() ? prev : preview.title.slice(0, WISH_TITLE_MAX_LENGTH)));
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, link, currentUser?.id, partner?.id, captureView]);

  const handleAdd = async () => {
    if (savingRef.current || !isOpen || !currentUser?.id) return;
    const rawLink = link.trim();
    const normalizedLink = rawLink ? normalizeWishLinkInput(rawLink) : null;
    if (rawLink && !normalizedLink) {
      showToast('请输入有效的 http/https 链接', 'error');
      return;
    }
    const parsed = wishCreateSchema.safeParse({
      title,
      link: normalizedLink,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || '请检查愿望内容', 'error');
      return;
    }
    const isCurrent = captureView();
    savingRef.current = isCurrent;
    setSaving(true);
    try {
      await apiPost('/wishes', parsed.data);
      if (!isCurrent()) return;
      resetComposer();
      await loadWishes();
      if (isCurrent()) showToast('愿望已添加', 'success');
    } catch (err) {
      if (isCurrent() && !isAbortError(err)) {
        showToast(err instanceof Error ? err.message : '添加失败', 'error');
      }
    } finally {
      if (savingRef.current === isCurrent) {
        savingRef.current = null;
        setSaving(false);
      }
    }
  };

  const updateWish = async (request: () => Promise<void>) => {
    if (savingRef.current || !isOpen || !currentUser?.id) return;
    const isCurrent = captureView();
    savingRef.current = isCurrent;
    setSaving(true);
    try { await request(); }
    catch (err) {
      if (isCurrent() && !isAbortError(err)) showToast(err instanceof Error ? err.message : '操作失败', 'error');
    } finally {
      if (savingRef.current === isCurrent) { savingRef.current = null; setSaving(false); }
    }
  };

  const handleToggle = (id: string, completed: boolean) => updateWish(async () => {
    const isCurrent = captureView();
    const parsed = wishPatchSchema.safeParse({ completed: !completed });
    if (!parsed.success) return;
    const result = await apiPatch<{ wish: Wish }>(`/wishes/${id}`, parsed.data);
    if (!isCurrent()) return;
    loadEpoch.current += 1;
    setLoading(false);
    setWishes((prev) => prev.map((w) => w.id === id ? result.wish : w));
  });

  const handleDelete = (id: string, userId?: string) => {
    if (userId !== currentUser?.id) { showToast('只有作者可以删除', 'error'); return; }
    return updateWish(async () => {
      const isCurrent = captureView();
      await apiDelete(`/wishes/${id}`);
      if (!isCurrent()) return;
      loadEpoch.current += 1;
      setLoading(false);
      setWishes((prev) => prev.filter((w) => w.id !== id));
      showToast('已删除', 'success');
    });
  };

  if (!isOpen) return null;

  const pending = wishes.filter((w) => !w.completed);
  const done = wishes.filter((w) => w.completed);

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm animate-fade-in" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[85vh] overflow-hidden rounded-t-3xl sm:rounded-3xl bg-[var(--eye-bg-primary)] shadow-2xl border border-[var(--eye-border)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--eye-border)]">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary" />
            <h2 className="text-lg font-bold text-[var(--eye-text-primary)]">愿望清单</h2>
            <span className="text-xs text-[var(--eye-text-secondary)]">{pending.length} 个待实现</span>
          </div>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10">
            <X className="w-5 h-5 text-[var(--eye-text-secondary)]" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {loading && <p className="text-center text-sm text-[var(--eye-text-secondary)] py-4">加载中...</p>}

          {!loading && wishes.length === 0 && (
            <div className="text-center py-12">
              <Sparkles className="w-10 h-10 mx-auto text-[var(--eye-text-secondary)] mb-3 opacity-40" />
              <p className="text-sm text-[var(--eye-text-secondary)]">还没有愿望，添加第一个吧</p>
            </div>
          )}

          {pending.length > 0 && (
            <p className="text-xs font-bold text-[var(--eye-text-secondary)] uppercase tracking-wide pt-1">待完成 ({pending.length})</p>
          )}
          {pending.map((wish) => (
            <WishItem
              key={wish.id}
              wish={wish}
              disabled={saving}
              currentUserId={currentUser?.id}
              onToggle={() => handleToggle(wish.id, wish.completed)}
              onDelete={() => handleDelete(wish.id, wish.userId)}
            />
          ))}

          {done.length > 0 && (
            <p className="text-xs font-bold text-[var(--eye-text-secondary)] uppercase tracking-wide pt-3">已完成 ({done.length})</p>
          )}
          {done.map((wish) => (
            <WishItem
              key={wish.id}
              wish={wish}
              disabled={saving}
              currentUserId={currentUser?.id}
              onToggle={() => handleToggle(wish.id, wish.completed)}
              onDelete={() => handleDelete(wish.id, wish.userId)}
            />
          ))}
        </div>

        {currentUser?.id && (
          <div className="px-4 py-3 border-t border-[var(--eye-border)] space-y-2">
            <input
              value={title}
              disabled={saving}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="想一起做的事..."
              maxLength={WISH_TITLE_MAX_LENGTH}
              className="w-full rounded-xl px-3 py-2 text-sm bg-[var(--eye-bg-secondary)] border border-[var(--eye-border)] text-[var(--eye-text-primary)] placeholder:text-[var(--eye-text-secondary)] focus:outline-none focus:ring-2 focus:ring-primary/30"
              onKeyDown={(e) => e.key === 'Enter' && !saving && handleAdd()}
            />
            <div className="flex items-center gap-2">
              <div className="flex-1 relative">
                <input
                  value={link}
                  disabled={saving}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder="粘贴小红书 / 抖音 / 地图链接（可选）"
                  maxLength={WISH_LINK_MAX_LENGTH}
                  inputMode="url"
                  className="w-full rounded-xl px-3 py-2 pr-8 text-sm bg-[var(--eye-bg-secondary)] border border-[var(--eye-border)] text-[var(--eye-text-primary)] placeholder:text-[var(--eye-text-secondary)] focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                {previewLoading && (
                  <Loader2 className="w-3.5 h-3.5 absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-[var(--eye-text-secondary)]" />
                )}
              </div>
              <button
                onClick={handleAdd}
                disabled={saving || !title.trim()}
                className="flex items-center gap-1 px-4 py-2 rounded-xl text-sm font-bold bg-primary text-white disabled:opacity-50 active:scale-95 transition-all"
              >
                <Plus className="w-4 h-4" />
                添加
              </button>
            </div>
            {draftPreview && (
              <div className="flex items-center gap-2 rounded-xl px-2 py-1.5 bg-[var(--eye-bg-secondary)] border border-[var(--eye-border)]">
                {draftPreview.image ? (
                  <img
                    src={draftPreview.image}
                    alt=""
                    className="w-9 h-9 rounded-lg object-cover bg-black/5 shrink-0"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                ) : (
                  <img src={draftPreview.favicon} alt="" className="w-4 h-4 shrink-0" referrerPolicy="no-referrer" />
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-[var(--eye-text-primary)] truncate">{draftPreview.title}</p>
                  <p className="text-[10px] text-[var(--eye-text-secondary)] truncate">{draftPreview.host}</p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

const WishCardPreview: React.FC<{ link: string }> = ({ link }) => {
  const safeHref = normalizeWishLinkInput(link);
  const [preview, setPreview] = useState<WishLinkPreview | null>(() => safeHref ? readWishPreview(safeHref) : null);

  useEffect(() => {
    if (!safeHref) {
      setPreview(null);
      return;
    }
    setPreview(readWishPreview(safeHref));
    let cancelled = false;
    fetchWishPreview(safeHref).then((result) => {
      if (!cancelled) setPreview(result);
    });
    return () => {
      cancelled = true;
    };
  }, [safeHref]);

  if (!safeHref) return null;

  if (!preview) {
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-1 text-[11px] text-primary hover:underline mt-1"
      >
        <Link2 className="w-3 h-3" />
        打开链接
        <ExternalLink className="w-2.5 h-2.5" />
      </a>
    );
  }

  return (
    <a
      href={normalizeWishLinkInput(preview.url) || safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-1.5 flex items-stretch gap-2 rounded-xl overflow-hidden border border-[var(--eye-border)] bg-[var(--eye-bg-primary)] active:opacity-80 transition-opacity"
    >
      {preview.image && (
        <img
          src={preview.image}
          alt=""
          loading="lazy"
          className="w-16 h-16 object-cover bg-black/5 shrink-0"
          referrerPolicy="no-referrer"
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).style.display = 'none';
          }}
        />
      )}
      <div className="min-w-0 flex-1 px-2 py-1.5">
        <p className="text-[11px] font-bold text-[var(--eye-text-primary)] line-clamp-2 leading-tight">
          {preview.title}
        </p>
        <p className="text-[10px] text-[var(--eye-text-secondary)] truncate mt-0.5">{preview.host}</p>
      </div>
    </a>
  );
};

const WishItem: React.FC<{
  wish: Wish;
  disabled: boolean;
  currentUserId?: string;
  onToggle: () => void;
  onDelete: () => void;
}> = ({ wish, disabled, currentUserId, onToggle, onDelete }) => (
  <div className={`flex items-start gap-3 rounded-2xl p-3 bg-[var(--eye-bg-secondary)] border border-[var(--eye-border)] ${wish.completed ? 'opacity-60' : ''}`}>
    <button
      onClick={onToggle}
      disabled={disabled}
      className={`mt-0.5 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all shrink-0 ${
        wish.completed
          ? 'bg-primary border-primary text-white'
          : 'border-[var(--eye-text-secondary)] hover:border-primary'
      }`}
    >
      {wish.completed && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
    </button>
    <div className="flex-1 min-w-0">
      <p className={`text-sm text-[var(--eye-text-primary)] ${wish.completed ? 'line-through' : ''}`}>
        {wish.title}
      </p>
      <div className="flex items-center gap-2">
        {wish.author && (
          <span className="text-[11px] text-[var(--eye-text-secondary)]">
            {wish.author.name || wish.author.email}
          </span>
        )}
      </div>
      {wish.link && <WishCardPreview link={wish.link} />}
    </div>
    {wish.userId === currentUserId && (
      <button disabled={disabled} onClick={onDelete} className="p-1 rounded-full hover:bg-red-50 dark:hover:bg-red-900/20 shrink-0">
        <Trash2 className="w-3.5 h-3.5 text-red-400" />
      </button>
    )}
  </div>
);
