import { addDays, toDateKey } from '@/shared/utils/dateKey';
import React, { useLayoutEffect, useState, useCallback, useRef } from 'react';
import { useViewScope } from '@/shared/hooks/useViewScope';
import { diaryCreateSchema, diaryPatchSchema } from '../../../shared/contracts/diary.js';
import { BookHeart, Lock, Unlock, Plus, Trash2, X, ChevronLeft, ChevronRight, Pencil, Check } from 'lucide-react';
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
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm animate-fade-in" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[85vh] overflow-hidden rounded-t-3xl sm:rounded-3xl bg-[var(--eye-bg-primary)] shadow-2xl border border-[var(--eye-border)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--eye-border)]">
          <div className="flex items-center gap-2">
            <BookHeart className="w-5 h-5 text-primary" />
            <h2 className="text-lg font-bold text-[var(--eye-text-primary)]">日记本</h2>
          </div>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10">
            <X className="w-5 h-5 text-[var(--eye-text-secondary)]" />
          </button>
        </div>

        {/* Date selector */}
        <div className="flex items-center justify-between px-4 py-2 bg-[var(--eye-bg-secondary)]">
          <button onClick={() => shiftDate(-1)} className="p-2 rounded-full hover:bg-black/5">
            <ChevronLeft className="w-5 h-5 text-[var(--eye-text-secondary)]" />
          </button>
          <span className="text-sm font-semibold text-[var(--eye-text-primary)]">
            {selectedDate.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })}
          </span>
          <button onClick={() => shiftDate(1)} className="p-2 rounded-full hover:bg-black/5">
            <ChevronRight className="w-5 h-5 text-[var(--eye-text-secondary)]" />
          </button>
        </div>

        {/* Entries for this day */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {loading && <p className="text-center text-sm text-[var(--eye-text-secondary)] py-4">加载中...</p>}

          {!loading && dayEntries.length === 0 && (
            <p className="text-center text-sm text-[var(--eye-text-secondary)] py-8">今天还没有日记</p>
          )}

          {dayEntries.map((entry) => (
            <div
              key={entry.id}
              className={`rounded-2xl p-4 bg-[var(--eye-bg-secondary)] border relative ${
                editingId === entry.id ? 'border-primary ring-1 ring-primary/30' : 'border-[var(--eye-border)]'
              }`}
            >
              <div className="flex items-start justify-between mb-2">
                <div className="flex items-center gap-2">
                  {entry.isPrivate ? (
                    <Lock className="w-3.5 h-3.5 text-[var(--eye-text-secondary)]" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 text-primary" />
                  )}
                  <span className="text-xs text-[var(--eye-text-secondary)]">
                    {entry.author?.name || '我'}
                    {entry.mood && ` · ${entry.mood}`}
                  </span>
                </div>
                {entry.userId === currentUser?.id && (
                  <div className="flex items-center gap-1">
                    <button
                      disabled={saving}
                      onClick={() => startEdit(entry)}
                      aria-label="编辑这篇日记"
                      className="p-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[var(--eye-text-secondary)]" />
                    </button>
                    <button
                      disabled={saving}
                      onClick={() => handleDelete(entry.id)}
                      aria-label="删除这篇日记"
                      className="p-1 rounded-full hover:bg-red-50 dark:hover:bg-red-900/20"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-red-400" />
                    </button>
                  </div>
                )}
              </div>
              <p className="text-sm text-[var(--eye-text-primary)] whitespace-pre-wrap leading-relaxed">
                {entry.content}
              </p>
            </div>
          ))}
        </div>

        {/* Write area */}
        {canWrite && (
          <div className="px-4 py-3 border-t border-[var(--eye-border)] space-y-2 bg-[var(--eye-bg-primary)]">
            <textarea
              value={content}
              disabled={saving}
              onChange={(e) => setContent(e.target.value)}
              placeholder={editingId ? '修改这篇日记…' : '写下今天的心情...'}
              maxLength={10000}
              className="w-full min-h-[80px] rounded-xl p-3 text-sm bg-[var(--eye-bg-secondary)] border border-[var(--eye-border)] text-[var(--eye-text-primary)] placeholder:text-[var(--eye-text-secondary)] resize-none focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            <div className="flex items-center gap-2 flex-wrap">
              {MOOD_OPTIONS.map((m) => (
                <button
                  key={m || 'none'}
                  onClick={() => setMood(m)}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-all ${
                    mood === m
                      ? 'bg-primary text-white'
                      : 'bg-[var(--eye-bg-secondary)] text-[var(--eye-text-secondary)] border border-[var(--eye-border)]'
                  }`}
                >
                  {m || '不选'}
                </button>
              ))}
              <button
                onClick={() => setIsPrivate(!isPrivate)}
                className={`flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition-all ${
                  isPrivate
                    ? 'bg-gray-100 dark:bg-gray-700 text-gray-500'
                    : 'bg-primary/10 text-primary border border-primary/20'
                }`}
              >
                {isPrivate ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                {isPrivate ? '仅自己可见' : '共享给对方'}
              </button>
              {editingId && (
                <button
                  onClick={resetComposer}
                  className="ml-auto px-3 py-1.5 rounded-full text-xs font-medium bg-[var(--eye-bg-secondary)] text-[var(--eye-text-secondary)] border border-[var(--eye-border)] active:scale-95 transition-all"
                >
                  取消
                </button>
              )}
              <button
                onClick={handleSave}
                disabled={saving || !content.trim()}
                className={`${editingId ? '' : 'ml-auto'} flex items-center gap-1 px-4 py-1.5 rounded-full text-xs font-bold bg-primary text-white disabled:opacity-50 active:scale-95 transition-all`}
              >
                {editingId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {editingId ? '保存修改' : '保存'}
              </button>
            </div>
          </div>
        )}

        {!canWrite && (
          <div className="px-4 py-3 border-t border-[var(--eye-border)]">
            <p className="text-xs text-[var(--eye-text-secondary)] text-center">请先登录后写日记</p>
          </div>
        )}
      </div>
    </div>
  );
};
