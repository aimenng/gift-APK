/**
 * Time capsules — write something now, read it on a future date.
 *
 * The whole point of a capsule is that it cannot be read early, so this screen
 * never pretends to know what is inside a locked one: the server withholds
 * `content` and `image` until `unlockAt`, and the UI renders the countdown
 * instead. If a locked capsule ever shows text here, the backend is leaking.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Hourglass, Lock, LockOpen, Plus, Trash2, X } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/shared/utils/apiClient';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/shared/ui/Toast';
import { useChangeFeed } from '@/lib/realtime';
import { SPRING } from '@/design/motion';
import { getDateValidationError } from '@/shared/utils/dateValidation';
import type { TimeCapsule } from '@/shared/types';

const TITLE_MAX = 100;
const CONTENT_MAX = 5000;
/** Mirrors MAX_LOCK_DAYS in backend/src/routes/app/capsules.js. */
const MAX_LOCK_DAYS = 3650;

interface CapsuleModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

/** Add whole days to a YYYY-MM-DD string without letting the local zone shift it. */
const addDays = (dateStr: string, days: number): string => {
  const parsed = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return dateStr;
  return new Date(parsed + days * 86_400_000).toISOString().slice(0, 10);
};

export const CapsuleModal: React.FC<CapsuleModalProps> = ({ isOpen, onClose }) => {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const [capsules, setCapsules] = useState<TimeCapsule[]>([]);
  const [serverToday, setServerToday] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [composing, setComposing] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [unlockAt, setUnlockAt] = useState('');
  const loadEpoch = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const epoch = ++loadEpoch.current;
    setLoading(true);
    try {
      const result = await apiGet<{ today: string; capsules: TimeCapsule[] }>('/capsules');
      if (!mountedRef.current || epoch !== loadEpoch.current) return;
      setCapsules(result.capsules || []);
      setServerToday(result.today || null);
    } catch (error) {
      if (mountedRef.current && epoch === loadEpoch.current && !isAbortError(error)) {
        showToast(error instanceof Error ? error.message : '时光胶囊加载失败', 'error');
      }
    } finally {
      if (mountedRef.current && epoch === loadEpoch.current) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!isOpen) return;
    void load();
    return () => {
      loadEpoch.current += 1;
    };
  }, [isOpen, load]);

  // A partner writing, opening or deleting a capsule must show up here without
  // the user pulling to refresh.
  useChangeFeed({
    enabled: isOpen,
    tables: ['time_capsules'],
    onEvents: () => {
      void load();
    },
  });

  const resetComposer = () => {
    setTitle('');
    setContent('');
    setUnlockAt('');
    setComposing(false);
  };

  // "Tomorrow" is derived from the server's Shanghai date, not the phone's,
  // so a user travelling west of Beijing cannot pick a date the server rejects.
  const minUnlockAt = serverToday ? addDays(serverToday, 1) : undefined;
  const maxUnlockAt = serverToday ? addDays(serverToday, MAX_LOCK_DAYS) : undefined;

  const handleCreate = async () => {
    if (saving) return;
    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    if (!trimmedTitle) {
      showToast('给胶囊起个名字吧', 'error');
      return;
    }
    if (!trimmedContent) {
      showToast('写点什么留给未来的你们吧', 'error');
      return;
    }
    const dateError = getDateValidationError(unlockAt);
    if (dateError) {
      showToast(dateError, 'error');
      return;
    }
    if (minUnlockAt && unlockAt < minUnlockAt) {
      showToast('开启日期必须是未来的某一天', 'error');
      return;
    }

    setSaving(true);
    try {
      await apiPost('/capsules', {
        title: trimmedTitle,
        content: trimmedContent,
        unlockAt,
      });
      if (!mountedRef.current) return;
      resetComposer();
      await load();
      if (mountedRef.current) showToast('胶囊已封存', 'love');
    } catch (error) {
      if (mountedRef.current && !isAbortError(error)) {
        showToast(error instanceof Error ? error.message : '封存失败', 'error');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleOpen = async (id: string) => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await apiPost<{ capsule: TimeCapsule }>(`/capsules/${id}/open`, {});
      if (!mountedRef.current) return;
      setCapsules((prev) => prev.map((item) => (item.id === id ? result.capsule : item)));
      showToast('胶囊已开启', 'love');
    } catch (error) {
      if (mountedRef.current && !isAbortError(error)) {
        showToast(error instanceof Error ? error.message : '开启失败', 'error');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (saving) return;
    setSaving(true);
    try {
      await apiDelete(`/capsules/${id}`);
      if (!mountedRef.current) return;
      setCapsules((prev) => prev.filter((item) => item.id !== id));
      showToast('胶囊已丢弃', 'success');
    } catch (error) {
      if (mountedRef.current && !isAbortError(error)) {
        showToast(error instanceof Error ? error.message : '删除失败', 'error');
      }
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const { locked, ready } = useMemo(
    () => ({
      locked: capsules.filter((capsule) => !capsule.unlocked),
      ready: capsules.filter((capsule) => capsule.unlocked),
    }),
    [capsules]
  );

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <div
        className="v2-page v2-sheet flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-5 py-4"
          style={{ borderBottom: '1px solid var(--hairline)' }}
        >
          <div className="flex items-center gap-2">
            <Hourglass className="size-5 text-[var(--sage-500)]" strokeWidth={1.75} aria-hidden />
            <h2 className="v2-title">时光胶囊</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="v2-btn v2-btn-ghost !min-h-0 !px-2"
            aria-label="关闭"
          >
            <X className="size-5" />
          </button>
        </div>

        {/*
          composing 且一个胶囊都没有时，这个容器里没有任何子节点，只会剩下 py-4 的
          32px 空带夹在标题栏和表单之间，看上去像渲染坏了。空态本来就是「去写一个」
          的引导，表单已经打开时不必再占位。
        */}
        {(loading || capsules.length > 0 || !composing) && (
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading && capsules.length === 0 && (
            <p className="v2-caption py-8 text-center">正在取回胶囊…</p>
          )}

          {!loading && capsules.length === 0 && !composing && (
            <div className="py-12 text-center">
              <Hourglass
                className="mx-auto mb-3 size-10 text-[var(--ink-3)]"
                strokeWidth={1.5}
                aria-hidden
              />
              <p className="v2-caption">还没有胶囊。写一封给未来的信吧。</p>
            </div>
          )}

          {ready.length > 0 && (
            <section className="mb-5">
              <h3 className="v2-micro mb-2">可以开启 ({ready.length})</h3>
              <div className="flex flex-col gap-3">
                {ready.map((capsule) => (
                  <CapsuleCard
                    key={capsule.id}
                    capsule={capsule}
                    canDelete={capsule.authorId === currentUser?.id}
                    disabled={saving}
                    onOpen={() => handleOpen(capsule.id)}
                    onDelete={() => handleDelete(capsule.id)}
                  />
                ))}
              </div>
            </section>
          )}

          {locked.length > 0 && (
            <section>
              <h3 className="v2-micro mb-2">封存中 ({locked.length})</h3>
              <div className="flex flex-col gap-3">
                {locked.map((capsule) => (
                  <CapsuleCard
                    key={capsule.id}
                    capsule={capsule}
                    canDelete={capsule.authorId === currentUser?.id}
                    disabled={saving}
                    onOpen={() => handleOpen(capsule.id)}
                    onDelete={() => handleDelete(capsule.id)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
        )}

        <div
          className="px-5 py-4"
          style={
            loading || capsules.length > 0 || !composing
              ? { borderTop: '1px solid var(--hairline)' }
              : undefined
          }
        >
          {composing ? (
            <div className="flex flex-col gap-3">
              <input
                className="v2-input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="胶囊的名字"
                maxLength={TITLE_MAX}
                disabled={saving}
              />
              <textarea
                className="v2-input !min-h-[120px] !py-3"
                value={content}
                onChange={(event) => setContent(event.target.value)}
                placeholder="写给未来的你们…"
                maxLength={CONTENT_MAX}
                disabled={saving}
              />
              <label className="v2-micro" htmlFor="capsule-unlock-at">
                哪一天开启
              </label>
              <input
                id="capsule-unlock-at"
                type="date"
                className="v2-input"
                value={unlockAt}
                min={minUnlockAt}
                max={maxUnlockAt}
                onChange={(event) => setUnlockAt(event.target.value)}
                disabled={saving}
              />
              <div className="flex gap-3">
                <button
                  type="button"
                  className="v2-btn v2-btn-secondary flex-1"
                  onClick={resetComposer}
                  disabled={saving}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="v2-btn v2-btn-primary flex-1"
                  onClick={handleCreate}
                  disabled={saving}
                >
                  封存
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="v2-btn v2-btn-primary w-full"
              onClick={() => setComposing(true)}
              disabled={!currentUser?.id}
            >
              <Plus className="size-4" aria-hidden />
              写一个新胶囊
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const CapsuleCard: React.FC<{
  capsule: TimeCapsule;
  canDelete: boolean;
  disabled: boolean;
  onOpen: () => void;
  onDelete: () => void;
}> = ({ capsule, canDelete, disabled, onOpen, onDelete }) => {
  const opened = Boolean(capsule.openedAt);

  return (
    <motion.article
      className="v2-card p-4"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.soft}
    >
      <div className="flex items-start gap-3">
        {capsule.unlocked ? (
          <LockOpen className="mt-0.5 size-4 shrink-0 text-[var(--sage-500)]" aria-hidden />
        ) : (
          <Lock className="mt-0.5 size-4 shrink-0 text-[var(--ink-3)]" aria-hidden />
        )}

        <div className="min-w-0 flex-1">
          <h4 className="v2-subtitle break-words">{capsule.title}</h4>
          <p className="v2-caption">
            {capsule.unlocked
              ? opened
                ? `已于 ${capsule.unlockAt} 开启`
                : `${capsule.unlockAt} 到期，可以拆开了`
              : `还有 ${capsule.daysRemaining} 天 · ${capsule.unlockAt}`}
          </p>
          {capsule.authorName && (
            <p className="v2-micro mt-1">来自 {capsule.authorName}</p>
          )}

          {capsule.unlocked && opened && (
            <motion.div
              className="mt-3"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={SPRING.pop}
            >
              {capsule.image && (
                <img
                  src={capsule.image}
                  alt=""
                  loading="lazy"
                  className="mb-3 w-full rounded-[var(--r-sm)] object-cover"
                />
              )}
              <p className="whitespace-pre-wrap break-words text-[var(--text-body)]">
                {capsule.content}
              </p>
            </motion.div>
          )}
        </div>

        {canDelete && (
          <button
            type="button"
            onClick={onDelete}
            disabled={disabled}
            className="v2-btn v2-btn-ghost !min-h-0 !px-2"
            aria-label={`删除胶囊「${capsule.title}」`}
          >
            <Trash2 className="size-4 text-[var(--danger)]" />
          </button>
        )}
      </div>

      {capsule.unlocked && !opened && (
        <button
          type="button"
          onClick={onOpen}
          disabled={disabled}
          className="v2-btn v2-btn-primary mt-3 w-full"
        >
          拆开看看
        </button>
      )}
    </motion.article>
  );
};
