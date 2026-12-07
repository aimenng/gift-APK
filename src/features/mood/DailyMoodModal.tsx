import React, { useEffect, useState, useCallback } from 'react';
import { Smile, Meh, Frown, Heart, Zap, X, ChevronLeft, ChevronRight, Trash2, HeartHandshake, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { apiGet, apiPost, apiDelete } from '@/shared/utils/apiClient';
import { useToast } from '@/shared/ui/Toast';
import type { DailyMood } from '@/shared/types';

interface DailyMoodModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MOODS = [
  { key: 'happy', label: '开心', icon: Smile, color: 'text-yellow-500', bg: 'bg-yellow-50 dark:bg-yellow-900/20', activeBg: 'bg-yellow-100 ring-2 ring-yellow-400 dark:bg-yellow-900/40' },
  { key: 'calm', label: '平静', icon: Heart, color: 'text-emerald-500', bg: 'bg-emerald-50 dark:bg-emerald-900/20', activeBg: 'bg-emerald-100 ring-2 ring-emerald-400 dark:bg-emerald-900/40' },
  { key: 'sad', label: '难过', icon: Frown, color: 'text-blue-500', bg: 'bg-blue-50 dark:bg-blue-900/20', activeBg: 'bg-blue-100 ring-2 ring-blue-400 dark:bg-blue-900/40' },
  { key: 'anxious', label: '焦虑', icon: Meh, color: 'text-purple-500', bg: 'bg-purple-50 dark:bg-purple-900/20', activeBg: 'bg-purple-100 ring-2 ring-purple-400 dark:bg-purple-900/40' },
  { key: 'angry', label: '生气', icon: Zap, color: 'text-red-500', bg: 'bg-red-50 dark:bg-red-900/20', activeBg: 'bg-red-100 ring-2 ring-red-400 dark:bg-red-900/40' },
];

/** 对方开启模糊模式后，服务端把负面情绪换成这个值：只说「需要照顾」，不透露细节。 */
const CARE_NEEDED = 'care_needed';
const CARE_MOOD_INFO = {
  key: CARE_NEEDED,
  label: '需要照顾',
  icon: HeartHandshake,
  color: 'text-rose-500',
  bg: 'bg-rose-50 dark:bg-rose-900/20',
  activeBg: 'bg-rose-100 ring-2 ring-rose-300 dark:bg-rose-900/40',
};

const toDateKey = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const DailyMoodModal: React.FC<DailyMoodModalProps> = ({ isOpen, onClose }) => {
  const { currentUser, partner } = useAuth();
  const { showToast } = useToast();
  const [entries, setEntries] = useState<DailyMood[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const dateKey = toDateKey(selectedDate);
  const myEntry = entries.find((e) => e.date === dateKey && e.userId === currentUser?.id);
  const partnerEntry = partner
    ? entries.find((e) => e.date === dateKey && e.userId === partner.id)
    : null;

  const loadEntries = useCallback(async () => {
    if (!currentUser?.id) return;
    setLoading(true);
    try {
      const result = await apiGet<{ entries: DailyMood[] }>('/mood');
      setEntries(result.entries || []);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, [currentUser?.id]);

  useEffect(() => {
    if (isOpen) loadEntries();
  }, [isOpen, loadEntries]);

  // Sync the note input with the persisted note for the selected day.
  // Only fires on date change or when the persisted note itself changes, so it
  // never clobbers what the user is currently typing.
  const persistedNote = myEntry?.note || '';
  const lastSyncedRef = React.useRef({ dateKey: '', note: '' });
  useEffect(() => {
    const synced = lastSyncedRef.current;
    if (synced.dateKey === dateKey && synced.note === persistedNote) return;
    lastSyncedRef.current = { dateKey, note: persistedNote };
    setNote(persistedNote);
  }, [dateKey, persistedNote]);

  const handleSelectMood = async (moodKey: string) => {
    if (!currentUser?.id) return;
    setSaving(true);
    try {
      await apiPost('/mood', { mood: moodKey, note: note.trim() || null, date: dateKey });
      await loadEntries();
      showToast('心情已记录', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNote = async () => {
    if (!currentUser?.id || !myEntry) return;
    setSaving(true);
    try {
      await apiPost('/mood', { mood: myEntry.mood, note: note.trim() || null, date: dateKey });
      await loadEntries();
      showToast('备注已保存', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!myEntry) return;
    try {
      await apiDelete(`/mood/${dateKey}`);
      setEntries((prev) => prev.filter((e) => e.id !== myEntry.id));
      showToast('已删除', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败', 'error');
    }
  };

  const shiftDate = (delta: number) => {
    const d = new Date(selectedDate);
    d.setDate(d.getDate() + delta);
    setSelectedDate(d);
  };

  if (!isOpen) return null;

  const getMoodInfo = (key: string) =>
    key === CARE_NEEDED ? CARE_MOOD_INFO : MOODS.find((m) => m.key === key);

  // Recent 7 days overview
  const recentDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = toDateKey(d);
    const myMood = entries.find((e) => e.date === key && e.userId === currentUser?.id);
    const partnerMood = partner ? entries.find((e) => e.date === key && e.userId === partner.id) : null;
    return { date: d, key, myMood, partnerMood };
  }).reverse();

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm animate-fade-in" onClick={onClose}>
      <div
        className="w-full max-w-lg max-h-[85vh] overflow-hidden rounded-t-3xl sm:rounded-3xl bg-[var(--eye-bg-primary)] shadow-2xl border border-[var(--eye-border)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--eye-border)]">
          <h2 className="text-lg font-bold text-[var(--eye-text-primary)]">每日心情</h2>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-black/5 dark:hover:bg-white/10">
            <X className="w-5 h-5 text-[var(--eye-text-secondary)]" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {/* Date selector */}
          <div className="flex items-center justify-between">
            <button onClick={() => shiftDate(-1)} className="p-2 rounded-full hover:bg-black/5">
              <ChevronLeft className="w-5 h-5 text-[var(--eye-text-secondary)]" />
            </button>
            <span className="text-sm font-semibold text-[var(--eye-text-primary)]">
              {selectedDate.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}
            </span>
            <button onClick={() => shiftDate(1)} className="p-2 rounded-full hover:bg-black/5">
              <ChevronRight className="w-5 h-5 text-[var(--eye-text-secondary)]" />
            </button>
          </div>

          {/* Mood selector */}
          {currentUser?.id ? (
            <div className="grid grid-cols-5 gap-2">
              {MOODS.map((m) => {
                const Icon = m.icon;
                const isActive = myEntry?.mood === m.key;
                return (
                  <button
                    key={m.key}
                    onClick={() => !saving && handleSelectMood(m.key)}
                    disabled={saving}
                    className={`flex flex-col items-center gap-1 py-3 rounded-2xl transition-all ${isActive ? m.activeBg : m.bg} ${m.color} disabled:opacity-50`}
                  >
                    <Icon className="w-6 h-6" />
                    <span className="text-[11px] font-medium">{m.label}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-center text-sm text-[var(--eye-text-secondary)] py-4">请先登录</p>
          )}

          {/* Note input */}
          {myEntry && (
            <div className="flex items-center gap-2">
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={myEntry.note || '想说点什么？（可选）'}
                maxLength={500}
                className="flex-1 rounded-xl px-3 py-2 text-sm bg-[var(--eye-bg-secondary)] border border-[var(--eye-border)] text-[var(--eye-text-primary)] placeholder:text-[var(--eye-text-secondary)] focus:outline-none focus:ring-2 focus:ring-primary/30"
                onKeyDown={(e) => e.key === 'Enter' && !saving && handleSaveNote()}
              />
              <button
                onClick={handleSaveNote}
                disabled={saving || !note.trim() || note.trim() === (myEntry.note || '')}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-primary text-white disabled:opacity-40 active:scale-95 transition-all shrink-0"
              >
                保存
              </button>
            </div>
          )}

          {/* Today's summary */}
          {(myEntry || partnerEntry) && (
            <div className="space-y-2">
              {myEntry && (
                <div className="flex items-center justify-between rounded-2xl p-3 bg-[var(--eye-bg-secondary)] border border-[var(--eye-border)]">
                  <div className="flex items-center gap-2">
                    {(() => {
                      const info = getMoodInfo(myEntry.mood);
                      if (!info) return null;
                      const Icon = info.icon;
                      return <Icon className={`w-5 h-5 ${info.color}`} />;
                    })()}
                    <span className="text-sm text-[var(--eye-text-primary)]">我的心情：{getMoodInfo(myEntry.mood)?.label}</span>
                  </div>
                  <button onClick={handleDelete} className="p-1 rounded-full hover:bg-red-50 dark:hover:bg-red-900/20">
                    <Trash2 className="w-3.5 h-3.5 text-red-400" />
                  </button>
                </div>
              )}
              {partnerEntry && (
                <div
                  className={`flex items-center gap-2 rounded-2xl p-3 border ${
                    partnerEntry.fuzzy
                      ? 'bg-rose-50/60 border-rose-200/60 dark:bg-rose-900/15 dark:border-rose-800/40'
                      : 'bg-[var(--eye-bg-secondary)] border-[var(--eye-border)]'
                  }`}
                >
                  {(() => {
                    const info = getMoodInfo(partnerEntry.mood);
                    if (!info) return null;
                    const Icon = info.icon;
                    return <Icon className={`w-5 h-5 ${info.color}`} />;
                  })()}
                  <span className="text-sm text-[var(--eye-text-primary)] flex-1">
                    {partner?.name || '对方'}的心情：{getMoodInfo(partnerEntry.mood)?.label}
                    {partnerEntry.fuzzy && (
                      <span className="ml-1 text-[11px] text-[var(--eye-text-secondary)]">
                        （对方开启了模糊模式）
                      </span>
                    )}
                  </span>
                  {partnerEntry.mood === CARE_NEEDED && (
                    <button
                      onClick={() => showToast('已经记下了，记得去关心一下 TA', 'success')}
                      className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-500 text-white active:scale-95 transition-transform shrink-0"
                    >
                      去关心
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Recent 7 days */}
          <div>
            <p className="text-xs font-bold text-[var(--eye-text-secondary)] uppercase tracking-wide mb-2">最近 7 天</p>
            <div className="grid grid-cols-7 gap-1">
              {recentDays.map((day) => {
                const myMoodInfo = day.myMood ? getMoodInfo(day.myMood.mood) : null;
                const partnerMoodInfo = day.partnerMood ? getMoodInfo(day.partnerMood.mood) : null;
                return (
                  <div key={day.key} className="flex flex-col items-center gap-1 py-2 rounded-xl bg-[var(--eye-bg-secondary)]">
                    <span className="text-[10px] text-[var(--eye-text-secondary)]">
                      {day.date.getDate()}
                    </span>
                    {myMoodInfo ? (
                      (() => {
                        const Icon = myMoodInfo.icon;
                        return <Icon className={`w-4 h-4 ${myMoodInfo.color}`} />;
                      })()
                    ) : (
                      <div className="w-4 h-4 rounded-full border border-dashed border-[var(--eye-border)]" />
                    )}
                    {partner && (
                      partnerMoodInfo ? (
                        (() => {
                          const Icon = partnerMoodInfo.icon;
                          return <Icon className={`w-3 h-3 ${partnerMoodInfo.color} opacity-90`} />;
                        })()
                      ) : (
                        <div className="w-3 h-3 rounded-full border border-dashed border-[var(--eye-border)]" />
                      )
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
