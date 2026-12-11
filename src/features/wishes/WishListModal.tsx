import React, { useEffect, useLayoutEffect, useState, useCallback, useRef } from 'react';
import { motion } from 'framer-motion';
import { stagger } from '@/design/motion';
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
    <div className="v2-modal-backdrop" onClick={onClose}>
      <div
        className="v2-modal v2-page"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="愿望清单"
      >
        <div className="v2-modal-handle" aria-hidden />

        <header className="v2-modal-header">
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="size-5 shrink-0 text-[var(--sage-500)]" strokeWidth={1.75} aria-hidden />
            <h2 className="v2-title truncate">愿望清单</h2>
            <span className="v2-caption shrink-0">{pending.length} 个待实现</span>
          </div>
          <button type="button" onClick={onClose} className="v2-icon-btn" aria-label="关闭">
            <X className="size-5" />
          </button>
        </header>

        <div className="v2-modal-body">
          {loading && <p className="v2-caption py-8 text-center">加载中...</p>}

          {!loading && wishes.length === 0 && (
            <div className="v2-empty">
              <Sparkles className="size-10 text-[var(--ink-3)]" strokeWidth={1.5} aria-hidden />
              <p className="v2-empty-body">还没有愿望，添加第一个吧</p>
            </div>
          )}

          <div className="flex flex-col gap-5">
            {pending.length > 0 && (
              <section>
                <h3 className="v2-micro mb-2">待完成 ({pending.length})</h3>
                <div className="flex flex-col gap-3">
                  {pending.map((wish, index) => (
                    <WishItem
                      key={wish.id}
                      wish={wish}
                      index={index}
                      disabled={saving}
                      currentUserId={currentUser?.id}
                      onToggle={() => handleToggle(wish.id, wish.completed)}
                      onDelete={() => handleDelete(wish.id, wish.userId)}
                    />
                  ))}
                </div>
              </section>
            )}

            {done.length > 0 && (
              <section>
                <h3 className="v2-micro mb-2">已完成 ({done.length})</h3>
                <div className="flex flex-col gap-3">
                  {done.map((wish, index) => (
                    <WishItem
                      key={wish.id}
                      wish={wish}
                      index={index}
                      disabled={saving}
                      currentUserId={currentUser?.id}
                      onToggle={() => handleToggle(wish.id, wish.completed)}
                      onDelete={() => handleDelete(wish.id, wish.userId)}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>

        {currentUser?.id && (
          <footer className="v2-modal-footer flex-col items-stretch">
            <input
              value={title}
              disabled={saving}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="想一起做的事..."
              maxLength={WISH_TITLE_MAX_LENGTH}
              className="v2-input"
              onKeyDown={(e) => e.key === 'Enter' && !saving && handleAdd()}
            />
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <input
                  value={link}
                  disabled={saving}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder="粘贴小红书 / 抖音 / 地图链接（可选）"
                  maxLength={WISH_LINK_MAX_LENGTH}
                  inputMode="url"
                  className="v2-input !pr-9"
                />
                {previewLoading && (
                  <Loader2
                    className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-[var(--ink-3)]"
                    aria-hidden
                  />
                )}
              </div>
              <button
                type="button"
                onClick={handleAdd}
                disabled={saving || !title.trim()}
                className="v2-btn v2-btn-primary shrink-0"
              >
                <Plus className="size-4" aria-hidden />
                添加
              </button>
            </div>
            {draftPreview && (
              <div className="flex items-center gap-2 rounded-[var(--r-sm)] bg-[var(--paper-3)] px-2 py-1.5">
                {draftPreview.image ? (
                  <img
                    src={draftPreview.image}
                    alt=""
                    className="size-9 shrink-0 rounded-[var(--r-sm)] bg-[var(--paper-2)] object-cover"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                ) : (
                  <img src={draftPreview.favicon} alt="" className="size-4 shrink-0" referrerPolicy="no-referrer" />
                )}
                <div className="min-w-0">
                  <p className="v2-caption truncate">{draftPreview.title}</p>
                  <p className="v2-micro truncate">{draftPreview.host}</p>
                </div>
              </div>
            )}
          </footer>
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
        className="v2-caption mt-1 inline-flex items-center gap-1"
        style={{ color: 'var(--sage-600)' }}
      >
        <Link2 className="size-3" aria-hidden />
        打开链接
        <ExternalLink className="size-2.5" aria-hidden />
      </a>
    );
  }

  return (
    <a
      href={normalizeWishLinkInput(preview.url) || safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-2 flex items-stretch gap-2 overflow-hidden rounded-[var(--r-sm)] bg-[var(--paper-3)] transition-opacity active:opacity-80"
    >
      {preview.image && (
        <img
          src={preview.image}
          alt=""
          loading="lazy"
          className="size-16 shrink-0 bg-[var(--paper-2)] object-cover"
          referrerPolicy="no-referrer"
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).style.display = 'none';
          }}
        />
      )}
      <div className="min-w-0 flex-1 px-2 py-1.5">
        <p className="v2-caption !leading-tight line-clamp-2">{preview.title}</p>
        <p className="v2-micro mt-0.5 truncate">{preview.host}</p>
      </div>
    </a>
  );
};

const WishItem: React.FC<{
  wish: Wish;
  index: number;
  disabled: boolean;
  currentUserId?: string;
  onToggle: () => void;
  onDelete: () => void;
}> = ({ wish, index, disabled, currentUserId, onToggle, onDelete }) => (
  <motion.article
    className={`v2-card p-4 ${wish.completed ? 'opacity-60' : ''}`}
    variants={stagger(index)}
    initial="hidden"
    animate="visible"
  >
    <div className="flex items-start gap-3">
      {/* 44px hit area around the 24px tick, so the row keeps its original geometry. */}
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-label={wish.completed ? `把「${wish.title}」标记为未完成` : `把「${wish.title}」标记为已完成`}
        className="-ml-[10px] -mr-[10px] -mt-2 -mb-[10px] flex size-11 shrink-0 items-center justify-center"
      >
        <span
          className={`flex size-6 items-center justify-center rounded-full border transition-colors ${
            wish.completed
              ? 'border-[var(--sage-500)] bg-[var(--sage-500)] text-white'
              : 'border-[var(--ink-3)] hover:border-[var(--sage-500)]'
          }`}
        >
          {wish.completed && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
        </span>
      </button>

      <div className="min-w-0 flex-1">
        <p className={`v2-subtitle break-words ${wish.completed ? 'line-through' : ''}`}>{wish.title}</p>
        {wish.author && (
          <p className="v2-micro mt-1">{wish.author.name || wish.author.email}</p>
        )}
        {wish.link && <WishCardPreview link={wish.link} />}
      </div>

      {wish.userId === currentUserId && (
        <button
          type="button"
          disabled={disabled}
          onClick={onDelete}
          className="v2-btn v2-btn-ghost !min-h-0 !px-2"
          aria-label={`删除愿望「${wish.title}」`}
        >
          <Trash2 className="size-4 text-[var(--danger)]" aria-hidden />
        </button>
      )}
    </div>
  </motion.article>
);
