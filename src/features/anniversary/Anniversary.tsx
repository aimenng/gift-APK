import { Plus, Calendar, Edit2, Trash2, AlertCircle, Leaf, Clock, Wifi, WifiOff, X } from 'lucide-react';
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { useApp, calculateRelativeDays, calculateNextOccurrence, dedupeRecentDuplicateEvents } from '@/app/AppDataContext';
import { useAuth } from '@/features/auth/AuthContext';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { PublisherBadge } from '@/shared/ui/PublisherBadge';
import { useToast } from '@/shared/ui/Toast';
import { EventType, AnniversaryEvent } from '@/shared/types';
import { getDateValidationError, getMinDate, getMaxDate } from '@/shared/utils/dateValidation';
import { EVENT_TYPE_Config, DEFAULT_CONFIG } from '@/features/anniversary/constants';
import { getNow, isSynced, onSyncChange } from '@/shared/utils/timeService';
import { enter, roll, stagger } from '@/design/motion';

// Use a consistent name for the config
const EVENT_TYPE_CONFIG = EVENT_TYPE_Config;

// Get config for event type
const getEventConfig = (type: string) => {
  return EVENT_TYPE_CONFIG[type] || DEFAULT_CONFIG;
};

/**
 * 倒数天数是这本书里的「印刷体」：衬线 + tabular-nums（DESIGN.md §3.1）。
 * 数值变化时滚动过渡，而不是原地替换（DESIGN.md §6.1）。
 */
const DayCount = ({ value }: { value: number }) => (
  <AnimatePresence mode="wait" initial={false}>
    <motion.span
      key={value}
      variants={roll}
      initial="hidden"
      animate="visible"
      exit="exit"
      className="v2-num text-[40px] leading-[1.1]"
    >
      {value}
    </motion.span>
  </AnimatePresence>
);

export const AnniversaryPage: React.FC = () => {
  const { events, addEvent, updateEvent, deleteEvent } = useApp();
  const { currentUser, partner } = useAuth();
  const { showToast } = useToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTick((t) => t + 1);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const [timeSynced, setTimeSynced] = useState(isSynced());
  useEffect(() => {
    const unsub = onSyncChange((synced) => {
      setTimeSynced(synced);
      setTick((t) => t + 1);
    });
    return unsub;
  }, []);

  // 当前标准时间（用于显示）
  const currentTimeStr = useMemo(() => {
    return getNow().format('YYYY-MM-DD HH:mm');
  }, [tick]);

  // Form State
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [date, setDate] = useState('');
  const [type, setType] = useState<EventType>('纪念日');
  const [dateError, setDateError] = useState<string | null>(null);
  const [isSavingEvent, setIsSavingEvent] = useState(false);
  const [pendingDeleteEventId, setPendingDeleteEventId] = useState<string | null>(null);
  const [deletingEventId, setDeletingEventId] = useState<string | null>(null);
  const submitLockRef = useRef(false);
  const recentSubmitRef = useRef<{ signature: string; at: number }>({ signature: '', at: 0 });

  const resetForm = useCallback(() => {
    submitLockRef.current = false;
    recentSubmitRef.current = { signature: '', at: 0 };
    setTitle('');
    setSubtitle('');
    setDate('');
    setType('纪念日');
    setEditingEvent(null);
    setDateError(null);
  }, []);

  // 关闭弹窗 = 放弃本次输入（原 Modal 的 onClose 语义）
  const closeModal = useCallback(() => {
    setIsModalOpen(false);
    resetForm();
  }, [resetForm]);

  // 原 Modal 的 Escape 关闭行为，这里原样保留
  useEffect(() => {
    if (!isModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen, closeModal]);

  // Validate date on change
  const handleDateChange = (value: string) => {
    setDate(value);
    const error = getDateValidationError(value);
    setDateError(error);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isSavingEvent) return;
    submitLockRef.current = true;
    setIsSavingEvent(true);

    try {
      const dateValidationError = getDateValidationError(date);
      if (dateValidationError) {
        setDateError(dateValidationError);
        return;
      }

      const normalizedTitle = title.trim();
      const normalizedSubtitle = subtitle.trim();
      const normalizedType = type.trim();

      if (!normalizedTitle || !date || !normalizedType) {
        // 之前是静默 return：用户清空自定义类型后点保存，界面毫无反应。
        showToast(
          !normalizedType
            ? '请选择或输入事件类型'
            : !normalizedTitle
              ? '请填写事件名称'
              : '请选择日期',
          'error'
        );
        return;
      }

      const signature = `${editingEvent || 'new'}|${normalizedTitle}|${normalizedSubtitle}|${date}|${normalizedType}`;
      const nowMs = Date.now();
      if (
        recentSubmitRef.current.signature === signature &&
        nowMs - recentSubmitRef.current.at < 8000
      ) {
        return;
      }
      recentSubmitRef.current = { signature, at: nowMs };

      const eventConfig = getEventConfig(normalizedType);
      const eventData = {
        title: normalizedTitle,
        subtitle: normalizedSubtitle,
        date,
        type: normalizedType,
        image: eventConfig.defaultImage,
      };

      if (editingEvent) {
        await updateEvent(editingEvent, eventData);
      } else {
        await addEvent(eventData);
      }

      setIsModalOpen(false);
      resetForm();
    } catch (error) {
      recentSubmitRef.current = { signature: '', at: 0 };
      console.error('Failed to save event:', error);
      showToast(
        error instanceof Error && error.message ? error.message : '保存失败，请稍后重试',
        'error'
      );
    } finally {
      submitLockRef.current = false;
      setIsSavingEvent(false);
    }
  };

  const startEdit = (event: AnniversaryEvent) => {
    setTitle(event.title);
    setSubtitle(event.subtitle || '');
    setDate(event.date);
    setType(event.type);
    setEditingEvent(event.id);
    setIsModalOpen(true);
  };

  const handleDelete = (eventId: string) => {
    setPendingDeleteEventId(eventId);
  };

  const confirmDelete = async () => {
    if (!pendingDeleteEventId) return;
    const eventId = pendingDeleteEventId;
    setDeletingEventId(eventId);
    try {
      await deleteEvent(eventId);
      setPendingDeleteEventId(null);
    } catch (error) {
      console.error('Failed to delete event:', error);
      showToast(
        error instanceof Error && error.message ? error.message : '删除失败，请稍后重试',
        'error'
      );
    } finally {
      setDeletingEventId(null);
    }
  };

  // Memoize sorted events
  const sortedEvents = useMemo(() => {
    return dedupeRecentDuplicateEvents(events).sort((a, b) => {
      const nextA = calculateNextOccurrence(a.date);
      const nextB = calculateNextOccurrence(b.date);
      return nextA - nextB;
    });
  }, [events, tick]);

  const resolvePublisher = (event: AnniversaryEvent) => {
    const isPartner = Boolean(partner?.id && event.userId && event.userId === partner.id);
    const isOwn = !event.userId || event.userId === currentUser?.id;
    const fallbackUser = isPartner ? partner : currentUser;
    const fallbackName = fallbackUser?.name || fallbackUser?.email?.split('@')[0] || (isPartner ? '对方' : '我');
    return {
      isOwn,
      tag: isPartner ? 'Ta' : '我',
      name: event.author?.name || fallbackName,
      avatar: event.author?.avatar || fallbackUser?.avatar || '',
      gender: event.author?.gender || fallbackUser?.gender || 'male',
    };
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="v2-page flex h-full w-full flex-col">
        <header className="v2-page-header shrink-0">
          <div
            className="flex size-10 items-center justify-center"
            title={timeSynced ? '时间已校准' : '使用本地时间'}
          >
            {timeSynced ? (
              <Wifi className="size-4 text-[var(--sage-500)]" strokeWidth={1.75} />
            ) : (
              <WifiOff className="size-4 text-[var(--ink-3)]" strokeWidth={1.75} />
            )}
          </div>
          <div className="flex flex-col items-center gap-0.5">
            <h2 className="v2-title text-center">纪念时刻</h2>
            <p className="v2-micro flex items-center gap-1">
              <Clock className="size-3" strokeWidth={1.75} />
              <span>{currentTimeStr}</span>
              {timeSynced && <span className="text-[var(--sage-500)]">· 已校准</span>}
            </p>
          </div>
          {/* 右侧原本是一个 title="设置" 的齿轮按钮，但它从来没有 onClick —— 点了没反应。
              这页没有任何设置功能，保留一个假控件比留白更糟。删掉按钮，占位符保留 40px
              让标题继续居中（header 是 justify-between，少一个子元素标题会往右偏）。 */}
          <span className="size-10 shrink-0" aria-hidden="true" />
        </header>

        <main className="v2-page-body flex-1 overflow-y-auto hide-scrollbar">
          <section className="v2-section">
            <p className="v2-section-title">即将到来的日子</p>

            {sortedEvents.length === 0 ? (
              <motion.div variants={enter} initial="hidden" animate="visible" className="v2-empty">
                <Calendar className="size-12 text-[var(--ink-3)]" strokeWidth={1.75} aria-hidden />
                <h3 className="v2-empty-title">还没有纪念日</h3>
                <p className="v2-empty-body">
                  点击下方按钮<br />添加你们的重要日子 🎉
                </p>
              </motion.div>
            ) : (
              <div className="flex flex-col gap-3 pb-32">
                {sortedEvents.map((event, index) => {
                  // 真实天数差：正=未来，负=过去
                  const realDiff = calculateRelativeDays(event.date);
                  // 下一次出现（用于年度循环）>= 0
                  const nextDays = calculateNextOccurrence(event.date);

                  const isOriginalPast = realDiff < 0;
                  const originalAbsDays = Math.abs(realDiff);

                  const progress =
                    nextDays === 0
                      ? 100
                      : Math.min(100, Math.max(5, Math.round((1 - nextDays / 365) * 100)));
                  const config = getEventConfig(event.type);
                  const IconComponent = config.icon;
                  const displayImage = event.image || config.defaultImage;

                  return (
                    <motion.section
                      key={event.id}
                      variants={stagger(Math.min(index, 10))}
                      initial="hidden"
                      animate="visible"
                      className="v2-card p-5"
                    >
                      <div className="flex items-start gap-4">
                        <div className="flex min-w-0 flex-1 flex-col gap-2">
                          <div className="flex items-center gap-2">
                            <span className="v2-badge">{config.label}</span>
                            {/* 显示第几年 */}
                            {isOriginalPast && originalAbsDays >= 365 && (
                              <span className="v2-micro">
                                第 {Math.floor(originalAbsDays / 365)} 年
                              </span>
                            )}
                          </div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="v2-title min-w-0 break-words">
                              {event.title}
                            </h3>
                            {(() => {
                              const publisher = resolvePublisher(event);
                              return (
                                <PublisherBadge
                                  tag={publisher.tag}
                                  name={publisher.name}
                                  avatar={publisher.avatar}
                                  gender={publisher.gender}
                                  isOwn={publisher.isOwn}
                                />
                              );
                            })()}
                          </div>
                          {event.subtitle && (
                            <p className="v2-caption line-clamp-2">{event.subtitle}</p>
                          )}
                          <p className="v2-caption">{event.date}</p>
                        </div>

                        {/* Image/Icon area */}
                        <div
                          className={`relative flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-[var(--r-md)] ${config.bgColor} ${config.iconColor}`}
                        >
                          {displayImage ? (
                            <img
                              src={displayImage}
                              alt={event.title}
                              className="absolute inset-0 size-full object-cover"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                            />
                          ) : (
                            <IconComponent className="size-8" strokeWidth={1.75} />
                          )}
                        </div>
                      </div>

                      {/* 核心信息区：一个数字一个焦点，不套框（DESIGN.md §7.2） */}
                      <div className="mt-4">
                        {nextDays === 0 ? (
                          /* === 今天 === */
                          <div className="flex flex-col gap-1">
                            <span className="v2-subtitle">🎉 就是今天！</span>
                            <span className="v2-caption">此刻值得纪念 ✨</span>
                            {isOriginalPast && (
                              <span className="v2-micro">距离原日期已 {originalAbsDays} 天</span>
                            )}
                          </div>
                        ) : (
                          /* === 非今天 === */
                          <>
                            {/* 原日期相对今天（主信息） */}
                            {isOriginalPast ? (
                              <div className="grid grid-cols-2 gap-4">
                                <div className="v2-stat">
                                  <span className="v2-stat-label">已过</span>
                                  <span className="flex items-baseline gap-1">
                                    <DayCount value={originalAbsDays} />
                                    <span className="v2-caption">天</span>
                                  </span>
                                </div>
                                <div className="v2-stat">
                                  <span className="v2-stat-label flex items-center gap-1">
                                    <Calendar className="size-3" strokeWidth={1.75} />
                                    下次
                                  </span>
                                  <span className={`flex items-baseline gap-1 ${nextDays <= 7 ? 'text-[var(--rose)]' : ''}`}>
                                    <DayCount value={nextDays} />
                                    <span className="v2-caption">
                                      天{nextDays <= 7 ? ' 🔥' : ''}
                                    </span>
                                  </span>
                                </div>
                              </div>
                            ) : (
                              /* 未来事件（一次性） */
                              <div className="v2-stat">
                                <span className="v2-stat-label">距离当天</span>
                                <span className={`flex items-baseline gap-1 ${nextDays <= 7 ? 'text-[var(--rose)]' : ''}`}>
                                  <DayCount value={nextDays} />
                                  <span className="v2-caption">
                                    天{nextDays <= 7 ? ' 🔥' : ''}
                                  </span>
                                </span>
                              </div>
                            )}
                          </>
                        )}
                      </div>

                      {/* Progress bar */}
                      <div className="mt-4 flex flex-col gap-1.5">
                        <div className="flex items-end justify-between">
                          <span className="flex items-center gap-1">
                            <Leaf className="size-3.5 text-[var(--sage-500)]" strokeWidth={1.75} />
                            <span className="v2-caption">{nextDays === 0 ? '今天' : '倒计时'}</span>
                          </span>
                          <span className="v2-micro">{progress}%</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--paper-3)]">
                          <div
                            className="h-full rounded-full bg-[var(--sage-500)] transition-all duration-700 ease-out"
                            style={{ width: `${progress}%` }}
                          />
                        </div>
                      </div>

                      {resolvePublisher(event).isOwn && (
                        <div className="mt-4 flex justify-end gap-2 border-t border-[var(--hairline)] pt-3">
                          <button
                            type="button"
                            onClick={() => startEdit(event)}
                            className="v2-icon-btn"
                            title="编辑"
                          >
                            <Edit2 className="size-4" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(event.id)}
                            disabled={Boolean(deletingEventId)}
                            className="v2-icon-btn"
                            title="删除"
                          >
                            <Trash2 className="size-4 text-[var(--danger)]" strokeWidth={1.75} />
                          </button>
                        </div>
                      )}
                    </motion.section>
                  );
                })}
              </div>
            )}
          </section>
        </main>

        <div className="absolute right-4 bottom-24 z-20">
          <button
            type="button"
            onClick={() => {
              resetForm();
              setIsModalOpen(true);
            }}
            className="v2-btn v2-btn-primary shadow-[var(--shadow-float)]"
          >
            <Plus className="size-5" strokeWidth={1.75} />
            <span>添加纪念日</span>
          </button>
        </div>

        {isModalOpen && (
          <div className="fixed inset-0 z-[100]">
            <div className="v2-modal-backdrop" onClick={closeModal} />
            <div
              className="v2-modal v2-page"
              role="dialog"
              aria-modal="true"
              aria-label={editingEvent ? '编辑纪念日' : '添加新纪念日'}
            >
              <div className="v2-modal-handle" />
              <div className="v2-modal-header">
                <h3 className="v2-title">{editingEvent ? '编辑纪念日' : '添加新纪念日'}</h3>
                <button
                  type="button"
                  onClick={closeModal}
                  className="v2-icon-btn"
                  aria-label="关闭"
                >
                  <X className="size-5" strokeWidth={1.75} />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
                <div className="v2-modal-body flex flex-col gap-4">
                  {/* Event Type Selector with Icons */}
                  <div>
                    <label className="v2-caption mb-2 block">选择类型</label>
                    <div className="grid grid-cols-4 gap-2">
                      {Object.entries(EVENT_TYPE_CONFIG).filter(([key]) => !['anniversary', 'birthday', 'trip'].includes(key)).map(([key, config]) => {
                        const IconComponent = config.icon;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setType(key as EventType)}
                            className={`flex flex-col items-center gap-1 rounded-[var(--r-sm)] p-2 transition-colors ${type === key
                              ? 'bg-[var(--sage-50)] ring-2 ring-[var(--sage-500)]'
                              : 'bg-[var(--paper-2)] hover:bg-[var(--paper-3)]'
                              }`}
                          >
                            <div className={`flex size-8 items-center justify-center rounded-full ${config.bgColor} ${config.iconColor}`}>
                              <IconComponent className="size-4" strokeWidth={1.75} />
                            </div>
                            <span className={`text-[11px] leading-[1.4] ${type === key ? 'font-semibold text-[var(--ink)]' : 'text-[var(--ink-2)]'}`}>{key}</span>
                          </button>
                        );
                      })}
                    </div>
                    {/* Custom type input */}
                    <div className="mt-2">
                      <input
                        type="text"
                        required
                        value={type}
                        onChange={(e) => setType(e.target.value)}
                        placeholder="或输入自定义类型"
                        className="v2-input"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="v2-caption mb-1 block">事件名称</label>
                    <input
                      type="text"
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="例如：结婚纪念日"
                      className="v2-input"
                    />
                  </div>
                  <div>
                    <label className="v2-caption mb-1 block">副标题（可选）</label>
                    <input
                      type="text"
                      value={subtitle}
                      onChange={(e) => setSubtitle(e.target.value)}
                      placeholder="例如：最重要的一天"
                      className="v2-input"
                    />
                  </div>
                  <div>
                    <label className="v2-caption mb-1 block">日期</label>
                    <input
                      type="date"
                      required
                      value={date}
                      onChange={(e) => handleDateChange(e.target.value)}
                      min={getMinDate()}
                      max={getMaxDate()}
                      className="v2-input"
                    />
                    {dateError && (
                      <p className="v2-field-error flex items-center gap-1">
                        <AlertCircle className="size-3" strokeWidth={1.75} />
                        {dateError}
                      </p>
                    )}
                  </div>
                </div>

                <div className="v2-modal-footer">
                  <button
                    type="submit"
                    disabled={isSavingEvent}
                    className="v2-btn v2-btn-primary w-full"
                  >
                    {isSavingEvent ? '保存中...' : editingEvent ? '保存修改' : '保存纪念日'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <ConfirmDialog
          isOpen={Boolean(pendingDeleteEventId)}
          title="确定要删除这个纪念日吗？"
          description="删除后将无法恢复，请确认是否继续。"
          confirmText="确认删除"
          cancelText="先保留"
          confirmTone="danger"
          loading={Boolean(deletingEventId)}
          onCancel={() => setPendingDeleteEventId(null)}
          onConfirm={confirmDelete}
        />
      </div>
    </MotionConfig>
  );
};
