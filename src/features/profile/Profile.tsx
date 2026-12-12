import React, { useState } from 'react';
import { motion, MotionConfig } from 'framer-motion';
import {
  Bell,
  BellRing,
  BookHeart,
  BrushCleaning,
  Copy,
  Edit2,
  Grid,
  HelpCircle,
  Heart,
  HeartPulse,
  Link2,
  Mail,
  MessageSquare,
  Palette,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Smile,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { IMAGES } from '@/shared/constants';
import { ThemeToggle } from '@/shared/ui/ThemeToggle';
import { calculateDaysTogether, useApp } from '@/app/AppDataContext';
import { useAuth } from '@/features/auth/AuthContext';
import { LoveTimer } from '@/shared/ui/LoveTimer';
import { useToast } from '@/shared/ui/Toast';
import { PeriodTracker } from '@/features/period/PeriodTracker';
import { PixelAvatarShowcase } from '@/features/avatar/PixelAvatar';
import { AnimatedAvatarShowcase } from '@/features/avatar/AnimatedAvatar';
import { DiaryModal } from '@/features/diary/DiaryModal';
import { WishListModal } from '@/features/wishes/WishListModal';
import { DailyMoodModal } from '@/features/mood/DailyMoodModal';
import { ThumbkissModal } from '@/features/thumbkiss/ThumbkissModal';
import { PushNudgeModal } from '@/features/push/PushNudgeModal';
import { copyText } from '@/shared/utils/clipboard';
import { enter, stagger } from '@/design/motion';

// Set VITE_DEVELOPER_EMAIL in the Vercel dashboard or .env.production.local. VITE_* values
// end up in the client bundle, so committing the address would publish it again.
const DEVELOPER_EMAIL = import.meta.env.VITE_DEVELOPER_EMAIL || '';

interface ProfilePageProps {
  onNavigateToAuth: () => void;
  onEditProfile: () => void;
  onManageConnection: () => void;
}

import { SettingsCard } from '@/features/profile/components/SettingsCard';
import { V2Dialog } from '@/features/profile/components/V2Dialog';
import { formatNotificationDateTime } from '@/features/profile/formatNotificationDateTime';

export const ProfilePage: React.FC<ProfilePageProps> = ({
  onNavigateToAuth,
  onEditProfile,
  onManageConnection,
}) => {
  const {
    inviteCode,
    boundInviteCode,
    togetherDate,
    updateTogetherDate,
    fuzzyHealthMode,
    updateFuzzyHealthMode,
    isConnected,
    pendingBindingRequests,
    refreshPendingBindingRequests,
    respondBindingRequest,
  } = useApp();
  const { currentUser, partner, unreadCount, notifications, markAsRead, markAllAsRead, clearNotifications } = useAuth();
  const { showToast } = useToast();

  const [showNotifications, setShowNotifications] = useState(false);
  const [isDateModalOpen, setIsDateModalOpen] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [showPeriodTracker, setShowPeriodTracker] = useState(false);
  const [showPixelAvatar, setShowPixelAvatar] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [showAnimatedAvatar, setShowAnimatedAvatar] = useState(false);
  const [showDiary, setShowDiary] = useState(false);
  const [showWishes, setShowWishes] = useState(false);
  const [showMood, setShowMood] = useState(false);
  const [showThumbkiss, setShowThumbkiss] = useState(false);
  const [showNudge, setShowNudge] = useState(false);
  const [markAllReadBusy, setMarkAllReadBusy] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [tempDate, setTempDate] = useState(togetherDate);
  const [bindingActionBusyId, setBindingActionBusyId] = useState<string | null>(null);
  const effectiveInviteCode = inviteCode || currentUser?.invitationCode || '';
  const inviteCodeReady = !currentUser || Boolean(effectiveInviteCode);

  const daysTogether = calculateDaysTogether(togetherDate);
  const currentUserGender = currentUser?.gender === 'female' ? 'female' : 'male';
  const currentAvatar =
    currentUser?.avatar ||
    (currentUserGender === 'female' ? IMAGES.AVATAR_FEMALE : IMAGES.AVATAR_MALE);
  const partnerFallbackGender = currentUserGender === 'female' ? 'male' : 'female';
  const partnerAvatar =
    partner?.avatar ||
    (partner?.gender === 'female'
      ? IMAGES.AVATAR_FEMALE
      : partner?.gender === 'male'
        ? IMAGES.AVATAR_MALE
        : partnerFallbackGender === 'female'
          ? IMAGES.AVATAR_FEMALE
          : IMAGES.AVATAR_MALE);

  const onEditDate = () => {
    setTempDate(togetherDate);
    setIsDateModalOpen(true);
  };

  const saveDate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tempDate) return;
    try {
      await updateTogetherDate(tempDate);
      setIsDateModalOpen(false);
      showToast('已更新纪念日', 'success');
    } catch (error: any) {
      showToast(error?.message || '更新失败，请稍后重试', 'error');
    }
  };

  const handleToggleFuzzyMode = async () => {
    const next = !fuzzyHealthMode;
    try {
      await updateFuzzyHealthMode(next);
      showToast(next ? '已开启模糊健康模式' : '已关闭模糊健康模式', next ? 'success' : 'love');
    } catch (error: any) {
      showToast(error?.message || '设置失败，请稍后重试', 'error');
    }
  };

  const handleCopyCode = async () => {
    if (!effectiveInviteCode) return;
    const copied = await copyText(effectiveInviteCode);
    if (copied) {
      showToast('邀请码已复制', 'love');
    } else {
      showToast('复制失败，请手动记录邀请码', 'error');
    }
  };

  const handleNotificationClick = () => {
    setShowNotifications(true);
    refreshPendingBindingRequests();
  };

  const handleMarkAllRead = async () => {
    if (markAllReadBusy || unreadCount <= 0) return;
    setMarkAllReadBusy(true);
    try {
      const ok = await markAllAsRead();
      showToast(ok ? '全部消息已标记为已读' : '标记失败，请稍后重试', ok ? 'success' : 'error');
    } finally {
      setMarkAllReadBusy(false);
    }
  };

  const handleClearNotifications = async () => {
    const ok = await clearNotifications();
    if (!ok) {
      showToast('清空失败，请稍后重试', 'error');
    }
  };

  const handleFeedbackClick = () => {
    setShowFeedback(true);
  };

  const handleOpenPeriodTracker = () => {
    if (!currentUser) {
      showToast('请先登录账号后再使用该功能', 'error');
      return;
    }
    setShowPeriodTracker(true);
  };

  const handleSendFeedback = () => {
    if (!feedbackText.trim()) {
      showToast('请输入反馈内容', 'error');
      return;
    }
    if (!DEVELOPER_EMAIL) {
      showToast('未配置反馈邮箱，请到项目仓库提 issue', 'error');
      return;
    }
    const subject = encodeURIComponent('【Gifts应用反馈】来自用户');
    const body = encodeURIComponent(feedbackText);
    // window.open is popup-blocked in most WebViews and returns null even on success,
    // so navigate instead and don't claim the mail client actually opened.
    window.location.href = `mailto:${DEVELOPER_EMAIL}?subject=${subject}&body=${body}`;
    showToast(`如未自动打开邮件，请发送至 ${DEVELOPER_EMAIL}`, 'success');
    setFeedbackText('');
    setShowFeedback(false);
  };

  const handleBindingRequestAction = async (requestId: string, action: 'accept' | 'reject') => {
    if (bindingActionBusyId) return;
    setBindingActionBusyId(requestId);
    try {
      const result = await respondBindingRequest(requestId, action);
      if (!result.ok) {
        showToast(result.message || '处理失败，请稍后重试', 'error');
        return;
      }
      showToast(result.message || (action === 'accept' ? '已同意绑定请求' : '已拒绝绑定请求'), 'success');
    } finally {
      setBindingActionBusyId(null);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="v2-page flex h-full min-h-full w-full flex-col">
        <header className="v2-page-header pt-safe-top">
          <div className="w-10" />
          <h2 className="v2-title flex-1 text-center">我的</h2>
          <button onClick={onNavigateToAuth} className="v2-icon-btn relative">
            <Settings className="size-5" strokeWidth={1.75} />
            {!currentUser && (
              <span
                className="absolute right-2 top-2 size-2 rounded-[var(--r-full)] border-2"
                style={{ background: 'var(--amber)', borderColor: 'var(--paper)' }}
              />
            )}
          </button>
        </header>

        <main className="flex-1 w-full overflow-y-auto hide-scrollbar">
          <div className="mx-auto flex w-full max-w-md flex-col items-center px-[var(--page-gutter)] pb-32 pt-2">
            {/* ── 头像对 + 名字 + 计时 ── */}
            <div className="relative flex w-full flex-col items-center justify-center pb-1 pt-4">
              <button
                onClick={currentUser ? onEditProfile : onNavigateToAuth}
                className="v2-icon-btn absolute right-0 top-4 z-40"
              >
                <Edit2 className="size-4" strokeWidth={1.75} />
              </button>

              <div className="relative mb-3 flex h-20 w-full items-center justify-center">
                <div className="absolute left-1/2 z-10 -translate-x-[calc(50%+20px)]">
                  <div
                    className="v2-avatar v2-avatar-lg"
                    style={{
                      backgroundImage: `url('${currentAvatar}')`,
                      boxShadow: '0 0 0 2px var(--paper), var(--shadow-card)',
                    }}
                  />
                </div>
                <motion.span
                  animate={{ opacity: [0.55, 1, 0.55] }}
                  transition={{ duration: 2.4, ease: 'easeInOut', repeat: Infinity }}
                  className="z-30 flex size-8 items-center justify-center rounded-[var(--r-full)] text-white"
                  style={{ background: 'var(--rose)', boxShadow: 'var(--shadow-card)' }}
                >
                  <Heart className="size-4 fill-current" />
                </motion.span>
                <div className="absolute left-1/2 z-20 -translate-x-[calc(50%-20px)]">
                  <div
                    className="v2-avatar v2-avatar-lg"
                    style={{
                      backgroundImage: `url('${partnerAvatar}')`,
                      boxShadow: '0 0 0 2px var(--paper), var(--shadow-card)',
                    }}
                  />
                </div>
              </div>

              <h3 className="v2-title mb-3 max-w-full break-words text-center">
                {currentUser?.name || (currentUser?.email ? currentUser.email.split('@')[0] : '情侣主页')}
              </h3>

              <div className="w-full px-8">
                <LoveTimer startDate={togetherDate} size="small" />
              </div>
              <p className="v2-caption mt-2">
                已在一起 <span className="v2-num">{daysTogether}</span> 天
              </p>
            </div>

            <div className="mt-6 flex w-full flex-col gap-3">
              {/* ── 主题切换 ── */}
              <motion.section
                variants={stagger(0)}
                initial="hidden"
                animate="visible"
                className="v2-card w-full p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--sage-50)] text-[var(--sage-500)]">
                      <Palette className="size-5" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="v2-subtitle">主题切换</p>
                      <p className="v2-caption mt-1 line-clamp-2 break-words leading-snug">
                        护眼模式已启用，可按需切换明暗主题
                      </p>
                    </div>
                  </div>
                  <ThemeToggle className="shrink-0" scale={16} />
                </div>
              </motion.section>

              {/* ── 在一起的时间 ── */}
              <motion.section
                variants={stagger(1)}
                initial="hidden"
                animate="visible"
                className="v2-card w-full p-4"
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--rose-soft)] text-[var(--rose)]">
                      <Heart className="size-5 fill-current" />
                    </span>
                    <div className="min-w-0">
                      <p className="v2-subtitle">在一起的时间</p>
                      <p className="v2-caption mt-1 truncate">记录关系开始日期</p>
                    </div>
                  </div>
                  <button onClick={onEditDate} className="v2-icon-btn shrink-0">
                    <Edit2 className="size-4" strokeWidth={1.75} />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-[var(--r-sm)] bg-[var(--paper-3)] px-3 py-3">
                  <span className="v2-caption">开始日期</span>
                  <span className="v2-subtitle tabular-nums">{togetherDate}</span>
                </div>
              </motion.section>

              {/* ── 模糊健康模式 ── */}
              <motion.section
                variants={stagger(2)}
                initial="hidden"
                animate="visible"
                className="v2-card w-full p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--sage-50)] text-[var(--sage-500)]">
                      <ShieldCheck className="size-5" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0">
                      <p className="v2-subtitle">模糊健康模式</p>
                      <p className="v2-caption mt-1">
                        开启后对方只看到「需要照顾」，看不到具体情绪和经期细节
                      </p>
                    </div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={fuzzyHealthMode}
                    aria-label="模糊健康模式"
                    onClick={handleToggleFuzzyMode}
                    className={`v2-toggle ${fuzzyHealthMode ? 'is-on' : ''}`}
                  />
                </div>
                <p className="v2-caption mt-2 leading-relaxed">
                  情绪与经期细节由服务端隐去，只保留一个「需要照顾」的信号给对方。
                </p>
              </motion.section>

              {/* ── 邀请码绑定状态 ── */}
              <motion.section
                variants={stagger(3)}
                initial="hidden"
                animate="visible"
                className="v2-card w-full p-4"
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  <p className="v2-subtitle">邀请码绑定状态</p>
                  <span
                    className="v2-badge shrink-0"
                    style={
                      isConnected
                        ? undefined
                        : { background: 'var(--amber-soft)', color: 'var(--ink-2)' }
                    }
                  >
                    {isConnected ? '已绑定' : '未绑定'}
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  <div className="rounded-[var(--r-sm)] bg-[var(--paper-3)] p-3">
                    <p className="v2-micro mb-1">我的邀请码（唯一）</p>
                    <div className="flex items-center justify-between gap-2">
                      <p className="v2-subtitle break-all pr-2 tabular-nums tracking-[0.14em]">
                        {effectiveInviteCode || '生成中'}
                      </p>
                      <button
                        onClick={handleCopyCode}
                        disabled={!effectiveInviteCode}
                        className="v2-icon-btn shrink-0"
                      >
                        <Copy className="size-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                  <div className="rounded-[var(--r-sm)] bg-[var(--paper-3)] p-3">
                    <p className="v2-micro mb-1">我绑定的邀请码（对方）</p>
                    <p className="v2-subtitle break-all tabular-nums tracking-[0.14em]">
                      {boundInviteCode || '暂无'}
                    </p>
                  </div>
                  <button onClick={onManageConnection} className="v2-btn v2-btn-primary w-full">
                    <Link2 className="size-4" strokeWidth={1.75} />
                    {isConnected ? '管理绑定关系' : '去绑定邀请码'}
                  </button>
                  {!inviteCodeReady && (
                    <p className="v2-caption">
                      邀请码仍在同步中，不影响应用使用；可先继续浏览，稍后再绑定。
                    </p>
                  )}
                </div>
              </motion.section>

              {/* ── 我的：精简两格（通知 + 更多功能） ── */}
              <motion.div
                variants={stagger(4)}
                initial="hidden"
                animate="visible"
                className="grid grid-cols-2 items-stretch gap-3"
              >
                <SettingsCard
                  icon={<Bell className="size-5" strokeWidth={1.75} />}
                  title="通知提醒"
                  subtitle={unreadCount > 0 ? `${unreadCount} 条未读消息` : '暂无新消息'}
                  dot={unreadCount > 0}
                  onClick={handleNotificationClick}
                />

                {!showMore && (
                  <SettingsCard
                    icon={<Grid className="size-5" strokeWidth={1.75} />}
                    title="更多功能"
                    subtitle="探索无限可能"
                    onClick={() => setShowMore(true)}
                  />
                )}
              </motion.div>

              {/* ── 更多功能：网格 ── */}
              {showMore && (
                <motion.section
                  variants={enter}
                  initial="hidden"
                  animate="visible"
                  className="v2-card w-full p-4"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="v2-subtitle">更多功能</h3>
                    <button onClick={() => setShowMore(false)} className="v2-icon-btn">
                      <X className="size-4" strokeWidth={1.75} />
                    </button>
                  </div>

                  {/* 情侣互动 */}
                  <p className="v2-section-title">情侣互动</p>
                  <div className="grid grid-cols-2 gap-2">
                    <FeatureTile icon={Heart} label="经期 & 情绪" desc="同步身体状态" onClick={handleOpenPeriodTracker} />
                    <FeatureTile icon={Smile} label="每日心情" desc="同步情绪状态" onClick={() => setShowMood(true)} />
                    <FeatureTile icon={HeartPulse} label="拇指之吻" desc="同步按下感受心跳" onClick={() => setShowThumbkiss(true)} />
                    <FeatureTile icon={BellRing} label="想你了" desc="对方手机会弹通知" onClick={() => setShowNudge(true)} />
                  </div>

                  <div className="v2-divider my-3" />

                  {/* 记录与回忆 */}
                  <p className="v2-section-title">记录与回忆</p>
                  <div className="grid grid-cols-2 gap-2">
                    <FeatureTile icon={BookHeart} label="日记本" desc="记录每日心情" onClick={() => setShowDiary(true)} />
                    <FeatureTile icon={Sparkles} label="愿望清单" desc="想一起做的事" onClick={() => setShowWishes(true)} />
                  </div>

                  <div className="v2-divider my-3" />

                  {/* 形象展示 */}
                  <p className="v2-section-title">形象展示</p>
                  <div className="grid grid-cols-2 gap-2">
                    <FeatureTile thumb="/avatars/pixel/daily.png" label="像素小兰" desc="四个造型 · 24 色像素画" badge="特典" onClick={() => setShowPixelAvatar(true)} />
                    <FeatureTile thumb="/avatars/anime/plush.png" label="动画小兰" desc="同一组造型 · 手绘动画风" badge="新" onClick={() => setShowAnimatedAvatar(true)} />
                  </div>

                  <div className="v2-divider my-3" />

                  {/* 帮助反馈 */}
                  <div className="grid grid-cols-2 gap-2">
                    <FeatureTile icon={HelpCircle} label="帮助反馈" desc="联系我们" onClick={handleFeedbackClick} />
                  </div>
                </motion.section>
              )}
            </div>
          </div>
        </main>

        {showNotifications && (
          <V2Dialog
            ariaLabel="消息中心"
            onClose={() => setShowNotifications(false)}
            className="z-[60]"
            panelClassName="h-[80vh]"
          >
            <div className="v2-modal-header">
              <div className="flex min-w-0 items-center gap-2">
                <Bell className="size-5 shrink-0 text-[var(--sage-500)]" strokeWidth={1.75} />
                <h3 className="v2-title truncate">消息中心</h3>
                {unreadCount > 0 && <span className="v2-badge v2-badge-danger">{unreadCount}</span>}
                {pendingBindingRequests.length > 0 && (
                  <span className="v2-badge shrink-0">待确认 {pendingBindingRequests.length}</span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  onClick={() => void handleMarkAllRead()}
                  disabled={markAllReadBusy || unreadCount === 0}
                  className="flex items-center gap-1 rounded-[var(--r-full)] px-2.5 py-1.5 text-[13px] text-[var(--ink-2)] transition-colors hover:bg-[var(--paper-3)] disabled:cursor-not-allowed disabled:opacity-45"
                  title="一键标记已读"
                  aria-label="一键标记所有消息为已读"
                >
                  <BrushCleaning className="size-3.5" strokeWidth={1.75} />
                  已读
                </button>
                <button
                  onClick={handleClearNotifications}
                  className="flex items-center gap-1 rounded-[var(--r-full)] px-2.5 py-1.5 text-[13px] transition-colors hover:bg-[var(--paper-3)]"
                  style={{ color: 'var(--danger)' }}
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                  清空
                </button>
                <button onClick={() => setShowNotifications(false)} className="v2-icon-btn">
                  <X className="size-5" strokeWidth={1.75} />
                </button>
              </div>
            </div>

            <div className="v2-modal-body hide-scrollbar flex flex-col gap-3">
              {pendingBindingRequests.length === 0 && notifications.length === 0 ? (
                <div className="v2-empty">
                  <Bell className="size-10 text-[var(--ink-3)]" strokeWidth={1.5} aria-hidden />
                  <p className="v2-empty-body">暂无新消息</p>
                </div>
              ) : (
                <>
                  {pendingBindingRequests.map((request) => (
                    <div key={request.id} className="v2-card p-4">
                      <div className="mb-2 flex items-start justify-between">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-[var(--r-full)] bg-[var(--sage-50)] text-[var(--sage-500)]">
                            <Link2 className="size-3" strokeWidth={1.75} />
                          </span>
                          <span className="v2-subtitle truncate">绑定请求待确认</span>
                        </div>
                        <span className="v2-micro ml-2 whitespace-nowrap">
                          {formatNotificationDateTime(request.createdAt)}
                        </span>
                      </div>
                      <p className="v2-caption leading-relaxed">
                        <span className="font-medium text-[var(--ink)]">
                          {request.requester.name || request.requester.email}
                        </span>{' '}
                        想与你绑定，邀请码：{request.inviteCode}
                      </p>
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleBindingRequestAction(request.id, 'reject')}
                          disabled={Boolean(bindingActionBusyId)}
                          className="v2-btn v2-btn-secondary w-full"
                          style={{ color: 'var(--danger)' }}
                        >
                          拒绝
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBindingRequestAction(request.id, 'accept')}
                          disabled={Boolean(bindingActionBusyId)}
                          className="v2-btn v2-btn-primary w-full"
                        >
                          同意
                        </button>
                      </div>
                    </div>
                  ))}

                  {notifications.map((notification) => (
                    <div
                      key={notification.id}
                      onClick={() => markAsRead(notification.id)}
                      className={`v2-card v2-card-interactive p-4 ${notification.read ? 'opacity-60' : ''}`}
                    >
                      <div className="mb-2 flex items-start justify-between">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-[var(--r-full)] bg-[var(--sage-50)] text-[var(--sage-500)]">
                            <Shield className="size-3" strokeWidth={1.75} />
                          </span>
                          <span className="v2-subtitle truncate">{notification.title}</span>
                        </div>
                        <span className="v2-micro ml-2 whitespace-nowrap">
                          {formatNotificationDateTime(notification.createdAt)}
                        </span>
                      </div>
                      <p className="v2-caption line-clamp-3 leading-relaxed">{notification.message}</p>
                      {!notification.read && (
                        <div className="mt-2 flex justify-end">
                          <span className="v2-micro" style={{ color: 'var(--sage-700)' }}>
                            点击标记已读
                          </span>
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          </V2Dialog>
        )}

        {isDateModalOpen && (
          <V2Dialog
            ariaLabel="设置开始日期"
            onClose={() => setIsDateModalOpen(false)}
            closeOnBackdrop
            closeOnEscape
            className="z-[100]"
          >
            <div className="v2-modal-header">
              <h3 className="v2-title">设置开始日期</h3>
              <button onClick={() => setIsDateModalOpen(false)} className="v2-icon-btn">
                <X className="size-5" strokeWidth={1.75} />
              </button>
            </div>
            <div className="v2-modal-body">
              <form onSubmit={saveDate} className="flex flex-col gap-4">
                <div>
                  <label className="v2-caption mb-2 block">选择你们在一起的那一天</label>
                  <input
                    type="date"
                    value={tempDate}
                    onChange={(e) => setTempDate(e.target.value)}
                    required
                    className="v2-input"
                  />
                </div>
                <p className="v2-caption">我们会从这一天开始计算你们在一起的时光。</p>
                <button type="submit" className="v2-btn v2-btn-primary w-full">
                  保存设置
                </button>
              </form>
            </div>
          </V2Dialog>
        )}

        <PeriodTracker isOpen={showPeriodTracker} onClose={() => setShowPeriodTracker(false)} />
        <PixelAvatarShowcase isOpen={showPixelAvatar} onClose={() => setShowPixelAvatar(false)} />
        <AnimatedAvatarShowcase isOpen={showAnimatedAvatar} onClose={() => setShowAnimatedAvatar(false)} />
        <DiaryModal isOpen={showDiary} onClose={() => setShowDiary(false)} />
        <WishListModal isOpen={showWishes} onClose={() => setShowWishes(false)} />
        <DailyMoodModal isOpen={showMood} onClose={() => setShowMood(false)} />
        <ThumbkissModal isOpen={showThumbkiss} onClose={() => setShowThumbkiss(false)} />
        <PushNudgeModal isOpen={showNudge} onClose={() => setShowNudge(false)} />

        {/* Feedback Modal */}
        {showFeedback && (
          <V2Dialog
            ariaLabel="帮助与反馈"
            onClose={() => setShowFeedback(false)}
            closeOnBackdrop
            className="z-[100]"
          >
            <div className="v2-modal-header">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--sage-50)] text-[var(--sage-500)]">
                <MessageSquare className="size-5" strokeWidth={1.75} />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="v2-title">帮助与反馈</h3>
                <p className="v2-caption">我们会认真对待每一条反馈</p>
              </div>
              <button
                onClick={() => setShowFeedback(false)}
                aria-label="关闭"
                className="v2-icon-btn shrink-0"
              >
                <X className="size-5" strokeWidth={1.75} />
              </button>
            </div>

            <div className="v2-modal-body flex flex-col gap-4">
              {/* Email display */}
              <div className="flex items-center gap-3 rounded-[var(--r-sm)] bg-[var(--paper-3)] p-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--sage-50)] text-[var(--sage-500)]">
                  <Mail className="size-4" strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="v2-micro">开发者邮箱</p>
                  <p className="v2-subtitle truncate">{DEVELOPER_EMAIL || '未配置'}</p>
                </div>
                {DEVELOPER_EMAIL && (
                  <button
                    onClick={async () => {
                      const copied = await copyText(DEVELOPER_EMAIL);
                      showToast(copied ? '邮箱已复制' : '复制失败，请手动记录邮箱', copied ? 'success' : 'error');
                    }}
                    className="v2-icon-btn shrink-0"
                  >
                    <Copy className="size-4" strokeWidth={1.75} />
                  </button>
                )}
              </div>

              {/* Feedback textarea */}
              <textarea
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="请描述你遇到的问题或建议..."
                rows={4}
                className="v2-input !min-h-[120px] !py-3 resize-none"
              />

              {/* Send button */}
              <button onClick={handleSendFeedback} className="v2-btn v2-btn-primary w-full">
                <Send className="size-4" strokeWidth={1.75} />
                发送反馈邮件
              </button>

              {/* Direct mailto link */}
              {DEVELOPER_EMAIL && (
                <a
                  href={`mailto:${DEVELOPER_EMAIL}?subject=${encodeURIComponent('【Gifts应用反馈】')}`}
                  className="v2-btn v2-btn-ghost w-full"
                >
                  或直接打开邮箱客户端发送
                </a>
              )}
            </div>
          </V2Dialog>
        )}
      </div>
    </MotionConfig>
  );
};

/* ── FeatureTile：更多功能里的网格单元格 ── */
function FeatureTile({
  icon: Icon,
  thumb,
  label,
  desc,
  badge,
  onClick,
}: {
  /** 不传 thumb 时必传。 */
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  /** 传了就用这张图当图标（形象入口用真实形象而不是通用图标）。 */
  thumb?: string;
  label: string;
  desc: string;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="relative flex items-center gap-3 rounded-[var(--r-sm)] bg-[var(--paper-3)] p-3 text-left transition-colors hover:bg-[var(--sage-50)]"
    >
      {thumb ? (
        <img
          src={thumb}
          alt=""
          aria-hidden="true"
          className="size-9 shrink-0 rounded-[var(--r-sm)] object-cover object-top"
          style={{ border: '1px solid var(--hairline)' }}
        />
      ) : Icon ? (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--sage-50)] text-[var(--sage-500)]">
          <Icon className="size-[18px]" strokeWidth={1.75} />
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium leading-tight text-[var(--ink)]">
          {label}
        </span>
        <span className="mt-0.5 block truncate text-[13px] leading-tight text-[var(--ink-2)]">
          {desc}
        </span>
      </span>
      {badge && <span className="v2-badge absolute -right-1.5 -top-1.5">{badge}</span>}
    </button>
  );
}
