import { addDays, toDateKey } from '@/shared/utils/dateKey';
import React, { useLayoutEffect, useState, useCallback, useRef } from 'react';
import { useViewScope } from '@/shared/hooks/useViewScope';
import { diaryCreateSchema, diaryPatchSchema } from '../../../shared/contracts/diary.js';
import { BookHeart, Lock, Unlock, Plus, Trash2, X, ChevronLeft, ChevronRight, Pencil, Check } from 'lucide-react';
import { motion } from 'framer-motion';
import { stagger } from '@/design/motion';
import { useAuth } from '@/features/auth/AuthContext';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/shared/utils/apiClient';
import { useToast } from '@/shared/ui/Toast';
import { getNow } from '@/shared/utils/timeService';
import type { DiaryEntry } from '@/shared/types';

interface DiaryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MOOD_OPTIONS = ['开心', '平静', '难过', '焦虑', '生气', ''];

export const DiaryModal: React.FC<DiaryModalProps> = ({ isOpen, onClose }) => {
  const { currentUser, partner } = useAuth();
  const { showToast } = useToast();
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [content, setContent] = useState('');
  const [mood, setMood] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const savingRef = useRef<(() => boolean) | null>(null);
  const loadEpoch = useRef(0);

  const dateKey = toDateKey(selectedDate);
  const identity = currentUser?.id + ":" + partner?.id;
  const captureView = useViewScope(isOpen && Boolean(currentUser?.id), identity);
  const captureAction = useViewScope(isOpen && Boolean(currentUser?.id), identity + ":" + dateKey);
  useLayoutEffect(() => { savingRef.current = null; setSaving(false); }, [isOpen, identity, dateKey]);
  const dayEntries = entries.filter((e) => e.date === dateKey);

  const loadEntries = useCallback(async () => {
    if (!currentUser?.id) return;
    const isCurrent = captureView();
    const epoch = ++loadEpoch.current;
    setLoading(true);
    try {
      const result = await apiGet<{ entries: DiaryEntry[] }>('/diary');
      if (isCurrent() && epoch === loadEpoch.current) setEntries(result.entries || []);
    } catch (error) {
      if (isCurrent() && epoch === loadEpoch.current && !(error instanceof Error && error.name === 'AbortError')) {
        showToast('日记加载失败，请稍后重试', 'error');
      }
    } finally {
      if (isCurrent() && epoch === loadEpoch.current) setLoading(false);
    }
  }, [currentUser?.id, partner?.id, showToast, captureView]);

  useLayoutEffect(() => {
    setEntries([]);
    setLoading(false);
    resetComposer();
    if (isOpen) void loadEntries();
    return () => { loadEpoch.current += 1; };
  }, [isOpen, loadEntries]);

  const resetComposer = () => {
    setContent('');
    setMood('');
    setIsPrivate(true);
    setEditingId(null);
  };

  const handleSave = async () => {
    if (savingRef.current || !currentUser?.id || !isOpen) return;
    const parsed = (editingId ? diaryPatchSchema : diaryCreateSchema).safeParse({
      content, mood: mood || null, isPrivate, ...(editingId ? {} : { date: dateKey }),
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || '请检查日记内容', 'error');
      return;
    }
    const isCurrent = captureAction();
    savingRef.current = isCurrent;
    setSaving(true);
    try {
      if (editingId) {
        const result = await apiPatch<{ entry: DiaryEntry }>(`/diary/${editingId}`, parsed.data);
        if (!isCurrent()) return;
        loadEpoch.current += 1;
        setLoading(false);
        const updated = result.entry;
        setEntries((prev) => prev.map((e) => (e.id === editingId ? updated : e)));
        showToast('已保存修改', 'success');
      } else {
        await apiPost('/diary', parsed.data);
        if (!isCurrent()) return;
        await loadEntries();
        if (!isCurrent()) return;
        showToast('日记已保存', 'success');
      }
      resetComposer();
    } catch (err) {
      if (isCurrent() && !(err instanceof Error && err.name === 'AbortError')) showToast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      if (savingRef.current === isCurrent) { savingRef.current = null; setSaving(false); }
    }
  };

  const startEdit = (entry: DiaryEntry) => {
    setEditingId(entry.id);
    setContent(entry.content);
    setMood(entry.mood || '');
    setIsPrivate(entry.isPrivate !== false);
    if (entry.date !== dateKey) setSelectedDate(new Date(`${entry.date}T00:00:00`));
  };

  const handleDelete = async (id: string) => {
    if (savingRef.current) return;
    const isCurrent = captureAction();
    savingRef.current = isCurrent;
    setSaving(true);
    try {
      await apiDelete(`/diary/${id}`);
      if (!isCurrent()) return;
      loadEpoch.current += 1;
      setLoading(false);
      setEntries((prev) => prev.filter((e) => e.id !== id));
      if (editingId === id) resetComposer();
      showToast('已删除', 'success');
    } catch (err) {
      if (isCurrent() && !(err instanceof Error && err.name === 'AbortError')) showToast(err instanceof Error ? err.message : '删除失败', 'error');
    } finally {
      if (savingRef.current === isCurrent) { savingRef.current = null; setSaving(false); }
    }
  };

  const shiftDate = (delta: number) => {
    setSelectedDate(addDays(selectedDate, delta));
  };

  if (!isOpen) return null;

  const canWrite = Boolean(currentUser?.id);

  return (
    <div className="v2-modal-backdrop" onClick={onClose}>
      <div
        className="v2-modal v2-page"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="日记本"
      >
        <div className="v2-modal-handle" aria-hidden />

        {/* Header */}
        <header className="v2-modal-header">
          <div className="flex min-w-0 items-center gap-2">
            <BookHeart className="size-5 shrink-0 text-[var(--sage-500)]" strokeWidth={1.75} aria-hidden />
            <h2 className="v2-title truncate">日记本</h2>
          </div>
          <button type="button" onClick={onClose} className="v2-icon-btn" aria-label="关闭">
            <X className="size-5" />
          </button>
        </header>

        {/* Date selector */}
        <div className="flex flex-none items-center justify-between px-[var(--page-gutter)] pb-3">
          <button
            type="button"
            onClick={() => shiftDate(-1)}
            className="v2-icon-btn"
            aria-label="前一天"
          >
            <ChevronLeft className="size-5" />
          </button>
          <span className="v2-subtitle">
            {selectedDate.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })}
          </span>
          <button
            type="button"
            onClick={() => shiftDate(1)}
            className="v2-icon-btn"
            aria-label="后一天"
          >
            <ChevronRight className="size-5" />
          </button>
        </div>

        {/* Entries for this day */}
        <div className="v2-modal-body space-y-3">
          {loading && <p role="status" className="v2-caption py-4 text-center">加载中...</p>}

          {!loading && dayEntries.length === 0 && (
            <div className="v2-empty">
              <p className="v2-empty-body">今天还没有日记</p>
            </div>
          )}

          {dayEntries.map((entry, index) => (
            <motion.article
              key={entry.id}
              variants={stagger(index)}
              initial="hidden"
              animate="visible"
              className={`v2-card p-4 ${editingId === entry.id ? '!border-[var(--sage-500)]' : ''}`}
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {entry.isPrivate ? (
                    <Lock className="size-3.5 shrink-0 text-[var(--ink-3)]" aria-hidden />
                  ) : (
                    <Unlock className="size-3.5 shrink-0 text-[var(--sage-500)]" aria-hidden />
                  )}
                  <span className="v2-micro truncate">
                    {entry.author?.name || '我'}
                    {entry.mood && ` · ${entry.mood}`}
                  </span>
                </div>
                {entry.userId === currentUser?.id && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => startEdit(entry)}
                      aria-label="编辑这篇日记"
                      className="v2-icon-btn !size-8 disabled:opacity-50"
                    >
                      <Pencil className="size-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleDelete(entry.id)}
                      aria-label="删除这篇日记"
                      className="v2-icon-btn !size-8 disabled:opacity-50"
                    >
                      <Trash2 className="size-3.5 text-[var(--danger)]" aria-hidden />
                    </button>
                  </div>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words text-[var(--text-body)]">
                {entry.content}
              </p>
            </motion.article>
          ))}
        </div>

        {/* Write area */}
        {canWrite && (
          <div className="v2-modal-footer flex-col items-stretch">
            <textarea
              value={content}
              disabled={saving}
              onChange={(e) => setContent(e.target.value)}
              placeholder={editingId ? '修改这篇日记…' : '写下今天的心情...'}
              maxLength={10000}
              className="v2-input !min-h-[80px] !py-3 resize-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              {MOOD_OPTIONS.map((m) => (
                <button
                  key={m || 'none'}
                  type="button"
                  onClick={() => setMood(m)}
                  className={`v2-chip ${mood === m ? 'is-active' : ''}`}
                >
                  {m || '不选'}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setIsPrivate(!isPrivate)}
                className={`v2-chip ${isPrivate ? '' : 'is-active'}`}
              >
                {isPrivate ? <Lock className="size-3" aria-hidden /> : <Unlock className="size-3" aria-hidden />}
                {isPrivate ? '仅自己可见' : '共享给对方'}
              </button>
            </div>
            <div className="flex items-center gap-2">
              {editingId && (
                <button
                  type="button"
                  onClick={resetComposer}
                  className="v2-btn v2-btn-secondary flex-1"
                >
                  取消
                </button>
              )}
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !content.trim()}
                className="v2-btn v2-btn-primary flex-1"
              >
                {editingId ? <Check className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
                {editingId ? '保存修改' : '保存'}
              </button>
            </div>
          </div>
        )}

        {!canWrite && (
          <div className="v2-modal-footer justify-center">
            <p className="v2-caption">请先登录后写日记</p>
          </div>
        )}
      </div>
    </div>
  );
};
