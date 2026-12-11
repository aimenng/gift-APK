import { addDays, toDateKey } from '@/shared/utils/dateKey';
import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { moodUpsertSchema, MOOD_NOTE_MAX_LENGTH } from '../../../shared/contracts/mood.js';
import { useViewScope } from '@/shared/hooks/useViewScope';
import { Smile, Meh, Frown, Heart, Zap, X, ChevronLeft, ChevronRight, Trash2, CircleDot, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { apiGet, apiPost, apiDelete } from '@/shared/utils/apiClient';
import { useToast } from '@/shared/ui/Toast';
import type { DailyMood } from '@/shared/types';

interface DailyMoodModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const MOODS = [
  { key: 'happy', label: '开心', icon: Smile, tone: 'var(--amber)' },
  { key: 'calm', label: '平静', icon: Heart, tone: 'var(--sage-500)' },
  { key: 'sad', label: '难过', icon: Frown, tone: 'var(--ink-2)' },
  { key: 'anxious', label: '焦虑', icon: Meh, tone: 'var(--ink-2)' },
  { key: 'angry', label: '生气', icon: Zap, tone: 'var(--danger)' },
];

/**
 * 对方开启模糊模式后，服务端把负面情绪换成这个值：只说「需要照顾」，不透露细节。
 * 界面只画一个普通圆点，不编造细节（与首页 MoodToday 保持同一套视觉）。
 */
const CARE_NEEDED = 'care_needed';
const CARE_MOOD_INFO = {
  key: CARE_NEEDED,
  label: '需要照顾',
  icon: CircleDot,
  tone: 'var(--rose)',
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

  const identity = currentUser?.id + ':' + partner?.id;
  const captureView = useViewScope(isOpen && Boolean(currentUser?.id), identity);
  const captureAction = useViewScope(isOpen && Boolean(currentUser?.id), identity + ':' + dateKey);
  const pendingWrite = useRef<(() => boolean) | null>(null);
  const loadEpoch = useRef(0);
  const lastSyncedRef = useRef({ identity: '', dateKey: '', note: '' });

  const loadEntries = useCallback(async () => {
    if (!currentUser?.id) return;
    const isCurrent = captureView();
    const epoch = ++loadEpoch.current;
    setLoading(true);
    try {
      const result = await apiGet<{ entries: DailyMood[] }>('/mood');
      if (isCurrent() && epoch === loadEpoch.current) setEntries(result.entries || []);
    } catch (error) {
      if (isCurrent() && epoch === loadEpoch.current && !(error instanceof Error && error.name === 'AbortError')) {
        showToast('心情加载失败，请稍后重试', 'error');
      }
    } finally {
      if (isCurrent() && epoch === loadEpoch.current) setLoading(false);
    }
  }, [currentUser?.id, partner?.id, showToast, captureView]);

  useLayoutEffect(() => {
    setEntries([]);
    setNote('');
    setLoading(false);
    lastSyncedRef.current = { identity: '', dateKey: '', note: '' };
    if (isOpen) void loadEntries();
    return () => { loadEpoch.current += 1; };
  }, [isOpen, loadEntries]);
  useLayoutEffect(() => {
    pendingWrite.current = null;
    setSaving(false);
  }, [isOpen, identity, dateKey]);

  const persistedNote = myEntry?.note || '';
  useEffect(() => {
    const previous = lastSyncedRef.current;
    setNote((draft) => previous.identity !== identity || previous.dateKey !== dateKey || draft === previous.note ? persistedNote : draft);
    lastSyncedRef.current = { identity, dateKey, note: persistedNote };
  }, [identity, dateKey, persistedNote]);

  const saveMood = async (moodKey: string, message: string) => {
    if (!currentUser?.id || !isOpen || pendingWrite.current) return;
    const parsed = moodUpsertSchema.safeParse({ mood: moodKey, note, date: dateKey });
    if (!parsed.success) { showToast(parsed.error.issues[0]?.message || '请检查心情内容', 'error'); return; }
    const isCurrent = captureAction();
    pendingWrite.current = isCurrent;
    setSaving(true);
    try {
      const result = await apiPost<{ entry: DailyMood }>('/mood', parsed.data);
      if (!isCurrent()) return;
      loadEpoch.current += 1;
      setLoading(false);
      setEntries((prev) => [result.entry, ...prev.filter((e) => e.id !== result.entry.id && !(e.userId === result.entry.userId && e.date === result.entry.date))]);
      setNote(result.entry.note || '');
      showToast(message, 'success');
    } catch (error) {
      if (isCurrent() && !(error instanceof Error && error.name === 'AbortError')) showToast(error instanceof Error ? error.message : '保存失败', 'error');
    } finally {
      if (pendingWrite.current === isCurrent) { pendingWrite.current = null; setSaving(false); }
    }
  };
  const handleSelectMood = (moodKey: string) => saveMood(moodKey, '心情已记录');
  const handleSaveNote = () => myEntry && saveMood(myEntry.mood, '备注已保存');

  const handleDelete = async () => {
    if (!myEntry || pendingWrite.current) return;
    const isCurrent = captureAction();
    pendingWrite.current = isCurrent;
    setSaving(true);
    try {
      await apiDelete(`/mood/${dateKey}`);
      if (!isCurrent()) return;
      loadEpoch.current += 1;
      setLoading(false);
      setEntries((prev) => prev.filter((e) => e.id !== myEntry.id));
      setNote('');
      showToast('已删除', 'success');
    } catch (error) {
      if (isCurrent() && !(error instanceof Error && error.name === 'AbortError')) showToast(error instanceof Error ? error.message : '删除失败', 'error');
    } finally {
      if (pendingWrite.current === isCurrent) { pendingWrite.current = null; setSaving(false); }
    }
  };

  const shiftDate = (delta: number) => {
    setSelectedDate(addDays(selectedDate, delta));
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
    <div className="v2-modal-backdrop" onClick={onClose}>
      <div
        className="v2-modal v2-page"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="每日心情"
      >
        <div className="v2-modal-handle" aria-hidden />

        <header className="v2-modal-header">
          <div className="flex min-w-0 items-center gap-2">
            <Smile className="size-5 shrink-0 text-[var(--sage-500)]" strokeWidth={1.75} aria-hidden />
            <h2 className="v2-title truncate">每日心情</h2>
          </div>
          <button type="button" onClick={onClose} className="v2-icon-btn" aria-label="关闭">
            <X className="size-5" />
          </button>
        </header>

        <div className="v2-modal-body space-y-4">
          {loading && <p role="status" className="v2-caption py-4 text-center">加载中...</p>}

          {/* Date selector */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              className="v2-icon-btn"
              aria-label="前一天"
            >
              <ChevronLeft className="size-5" />
            </button>
            <span className="v2-subtitle">
              {selectedDate.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}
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

          {/* Mood selector */}
          {currentUser?.id ? (
            <div className="grid grid-cols-5 gap-2">
              {MOODS.map((m) => {
                const Icon = m.icon;
                const isActive = myEntry?.mood === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => !saving && handleSelectMood(m.key)}
                    disabled={saving || loading}
                    aria-pressed={isActive}
                    className={`flex flex-col items-center gap-1 rounded-[var(--r-md)] border py-3 disabled:opacity-50 ${
                      isActive
                        ? 'border-[var(--sage-300)] bg-[var(--sage-100)]'
                        : 'border-[var(--hairline)] bg-[var(--paper-2)]'
                    }`}
                  >
                    <span
                      className="flex size-9 items-center justify-center rounded-full"
                      style={{ background: 'var(--paper-3)', color: m.tone }}
                    >
                      <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                    </span>
                    <span className="text-[11px] font-medium text-[var(--ink-2)]">{m.label}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="v2-caption py-4 text-center">请先登录</p>
          )}

          {/* Note input */}
          {myEntry && (
            <div className="flex items-center gap-2">
              <input
                value={note}
                disabled={saving}
                onChange={(e) => setNote(e.target.value)}
                placeholder={myEntry.note || '想说点什么？（可选）'}
                maxLength={MOOD_NOTE_MAX_LENGTH}
                className="v2-input min-w-0 flex-1"
                onKeyDown={(e) => e.key === 'Enter' && !saving && handleSaveNote()}
              />
              <button
                type="button"
                onClick={handleSaveNote}
                disabled={saving || loading || note.trim() === (myEntry.note || '').trim()}
                className="v2-btn v2-btn-primary shrink-0"
              >
                保存
              </button>
            </div>
          )}

          {/* Today's summary */}
          {(myEntry || partnerEntry) && (
            <div className="space-y-2">
              {myEntry && (
                <div className="v2-card flex items-center justify-between gap-2 p-3">
                  <div className="flex min-w-0 items-center gap-2">
                    {(() => {
                      const info = getMoodInfo(myEntry.mood);
                      if (!info) return null;
                      const Icon = info.icon;
                      return (
                        <span
                          className="flex size-9 shrink-0 items-center justify-center rounded-full"
                          style={{ background: 'var(--paper-3)', color: info.tone }}
                        >
                          <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                        </span>
                      );
                    })()}
                    <span className="truncate text-[var(--text-body)]">我的心情：{getMoodInfo(myEntry.mood)?.label}</span>
                  </div>
                  <button
                    type="button"
                    disabled={saving || loading}
                    onClick={handleDelete}
                    className="v2-btn v2-btn-ghost !min-h-0 !px-2"
                    aria-label="删除今天的心情"
                  >
                    <Trash2 className="size-4 text-[var(--danger)]" aria-hidden />
                  </button>
                </div>
              )}
              {partnerEntry && (
                <div
                  className="v2-card flex items-center gap-2 p-3"
                  style={partnerEntry.fuzzy ? { background: 'var(--rose-soft)' } : undefined}
                >
                  {(() => {
                    const info = getMoodInfo(partnerEntry.mood);
                    if (!info) return null;
                    const Icon = info.icon;
                    return (
                      <span
                        className="flex size-9 shrink-0 items-center justify-center rounded-full"
                        style={{ background: 'var(--paper-3)', color: info.tone }}
                      >
                        <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                      </span>
                    );
                  })()}
                  <span className="min-w-0 flex-1 text-[var(--text-body)]">
                    {partner?.name || '对方'}的心情：{getMoodInfo(partnerEntry.mood)?.label}
                    {partnerEntry.fuzzy && (
                      <span className="v2-micro ml-1">
                        （对方开启了模糊模式）
                      </span>
                    )}
                  </span>
                  {partnerEntry.mood === CARE_NEEDED && (
                    <button
                      type="button"
                      onClick={() => showToast('已经记下了，记得去关心一下 TA', 'success')}
                      className="v2-chip shrink-0 font-semibold"
                      style={{ background: 'var(--rose)', borderColor: 'transparent', color: '#fff' }}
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
            <p className="v2-micro mb-2">最近 7 天</p>
            <div className="grid grid-cols-7 gap-1">
              {recentDays.map((day) => {
                const myMoodInfo = day.myMood ? getMoodInfo(day.myMood.mood) : null;
                const partnerMoodInfo = day.partnerMood ? getMoodInfo(day.partnerMood.mood) : null;
                return (
                  <div key={day.key} className="flex flex-col items-center gap-1 rounded-[var(--r-sm)] bg-[var(--paper-2)] py-2">
                    <span className="v2-micro">
                      {day.date.getDate()}
                    </span>
                    {myMoodInfo ? (
                      (() => {
                        const Icon = myMoodInfo.icon;
                        return <Icon className="size-4" style={{ color: myMoodInfo.tone }} strokeWidth={1.75} aria-hidden />;
                      })()
                    ) : (
                      <span className="size-4 rounded-full border border-dashed border-[var(--hairline)]" />
                    )}
                    {partner && (
                      partnerMoodInfo ? (
                        (() => {
                          const Icon = partnerMoodInfo.icon;
                          return <Icon className="size-3 opacity-90" style={{ color: partnerMoodInfo.tone }} strokeWidth={1.75} aria-hidden />;
                        })()
                      ) : (
                        <span className="size-3 rounded-full border border-dashed border-[var(--hairline)]" />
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
