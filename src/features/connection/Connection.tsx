import { normalizeInviteCodeInput } from '@/shared/utils/inviteCode';
import React, { useEffect, useMemo, useState } from 'react';
import { MotionConfig, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Copy,
  Link2,
  Loader2,
  LogOut,
  Mail,
  Shield,
  Unlink2,
} from 'lucide-react';
import { useApp } from '@/app/AppDataContext';
import { useAuth } from '@/features/auth/AuthContext';
import { IMAGES } from '@/shared/constants';
import { useToast } from '@/shared/ui/Toast';
import { CuteLoadingScreen } from '@/shared/ui/CuteLoadingScreen';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { copyText } from '@/shared/utils/clipboard';
import { enter } from '@/design/motion';

interface ConnectionProps {
  onComplete: () => void;
  onLogin: () => void;
  onBack: () => void;
}

export const ConnectionPage: React.FC<ConnectionProps> = ({ onComplete, onLogin, onBack }) => {
  const {
    connect,
    disconnect,
    inviteCode: appInviteCode,
    boundInviteCode,
    isConnected,
    pendingBindingRequests,
    refreshPendingBindingRequests,
    respondBindingRequest,
  } = useApp();
  const { currentUser, partner, logout } = useAuth();
  const { showToast } = useToast();

  const [inviteCodeInput, setInviteCodeInput] = useState('');
  const [error, setError] = useState('');
  const [expandedManage, setExpandedManage] = useState(!isConnected);
  const [busyAction, setBusyAction] = useState<
    'connect' | 'disconnect' | 'logout' | 'accept' | 'reject' | null
  >(null);
  const [showSlowLoader, setShowSlowLoader] = useState(false);
  const [loadingText, setLoadingText] = useState('正在处理中...');
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);

  const displayInviteCode = currentUser?.invitationCode || appInviteCode;
  const inviteCodeReady = !currentUser || Boolean(displayInviteCode);
  const normalizedInviteCodeInput = normalizeInviteCodeInput(inviteCodeInput);

  useEffect(() => {
    if (!currentUser) return;
    refreshPendingBindingRequests();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id]);

  // The initial useState(!isConnected) only reads the first render, so a binding
  // that arrives later (accepting a request, or the partner's write arriving
  // through the change feed) left the panel stuck open on the connect form.
  useEffect(() => {
    setExpandedManage(!isConnected);
  }, [isConnected]);

  useEffect(() => {
    if (!busyAction) {
      setShowSlowLoader(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSlowLoader(true), 320);
    return () => window.clearTimeout(timer);
  }, [busyAction]);

  const connectionStatusText = useMemo(() => {
    if (currentUser && !displayInviteCode) return '账号初始化中，邀请码将自动生成';
    if (partner && isConnected) return `已与 ${partner.name || '对方'} 连接`;
    if (currentUser) return '尚未绑定，随时可连接';
    return '登录后可绑定邀请码';
  }, [currentUser, displayInviteCode, isConnected, partner]);

  const handleJoin = async () => {
    if (!currentUser) {
      setError('请先登录账号后再绑定邀请码');
      return;
    }
    if (busyAction) return;
    if (isConnected) {
      setError('请先解除当前绑定，再绑定新的邀请码');
      return;
    }

    setError('');
    setLoadingText('正在发送绑定请求...');
    setBusyAction('connect');

    try {
      const result = await connect(normalizedInviteCodeInput);
      if (result.ok) {
        showToast(result.message || '绑定请求已发送', 'success');
        if (!result.pending) {
          onComplete();
        } else {
          setInviteCodeInput('');
        }
      } else {
        setError(result.message || '邀请码格式不正确');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const requestDisconnect = () => {
    if (!isConnected) return;
    setShowDisconnectConfirm(true);
  };

  const handleDisconnect = async () => {
    if (!isConnected) return;
    if (busyAction) return;
    setShowDisconnectConfirm(false);

    setLoadingText('正在解除绑定...');
    setBusyAction('disconnect');
    try {
      await disconnect();
      setExpandedManage(true);
      setError('');
      setInviteCodeInput('');
      showToast('已解除绑定，现在可以绑定新的邀请码', 'success');
    } catch (error: any) {
      setError(error?.message || '解绑失败，请稍后重试');
    } finally {
      setBusyAction(null);
    }
  };
  const handleLogout = async () => {
    if (busyAction) return;
    setLoadingText('正在退出登录...');
    setBusyAction('logout');
    try {
      await logout();
      showToast('已退出登录', 'success');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRespondBindingRequest = async (requestId: string, action: 'accept' | 'reject') => {
    if (busyAction) return;
    setError('');
    setLoadingText(action === 'accept' ? '正在确认绑定...' : '正在拒绝请求...');
    setBusyAction(action);
    try {
      const result = await respondBindingRequest(requestId, action);
      if (!result.ok) {
        setError(result.message || '处理失败，请稍后重试');
        return;
      }
      showToast(result.message || (action === 'accept' ? '已同意绑定请求' : '已拒绝绑定请求'), 'success');
      if (action === 'accept') {
        onComplete();
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyInviteCode = async () => {
    if (!displayInviteCode) {
      showToast('邀请码仍在生成中，请稍后重试', 'error');
      return;
    }
    const copied = await copyText(displayInviteCode);
    showToast(copied ? '邀请码已复制' : '复制失败，请手动记录邀请码', copied ? 'love' : 'error');
  };

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        variants={enter}
        initial="hidden"
        animate="visible"
        className="v2-page flex h-full w-full flex-col overflow-y-auto hide-scrollbar"
      >
        <header className="v2-page-header">
          <button onClick={onBack} className="v2-icon-btn" title="返回">
            <ArrowLeft className="size-5" strokeWidth={1.75} aria-hidden />
          </button>

          <div className="text-center">
            <h1 className="v2-title">关系绑定</h1>
            <p className="v2-caption mt-0.5">{connectionStatusText}</p>
          </div>

          <button
            onClick={onLogin}
            className="v2-btn v2-btn-secondary !min-h-0 !h-10 !px-3 !text-[13px]"
            title="账号设置"
          >
            账号
          </button>
        </header>

        <div className="v2-page-body flex flex-1 flex-col">
          <section className="v2-card p-4">
            {currentUser ? (
              <div className="flex items-center gap-3">
                <div
                  className="v2-avatar v2-avatar-md"
                  style={{ backgroundImage: `url('${currentUser.avatar || IMAGES.COFFEE}')` }}
                />

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
                    {currentUser.name || currentUser.email.split('@')[0]}
                  </p>
                  <p className="v2-caption truncate">{currentUser.email}</p>
                </div>

                <button
                  onClick={handleLogout}
                  disabled={Boolean(busyAction)}
                  className="v2-icon-btn"
                  title="退出登录"
                >
                  <LogOut className="size-4" strokeWidth={1.75} aria-hidden />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[var(--sage-100)] text-[var(--sage-500)]">
                  <Shield className="size-5" strokeWidth={1.75} aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold text-[var(--ink)]">登录后开启关系绑定</p>
                  <p className="v2-caption">支持邮箱验证码注册、登录与重置密码</p>
                </div>
                <button
                  onClick={onLogin}
                  className="v2-btn v2-btn-primary !min-h-0 !h-10 !px-3 !text-[13px]"
                >
                  登录
                </button>
              </div>
            )}
          </section>

          <section className="v2-card mt-3 p-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="v2-subtitle">邀请码状态</p>
              <span
                className={`v2-badge ${isConnected ? '' : '!bg-[var(--paper-3)] !text-[var(--ink)]'}`}
              >
                {isConnected ? '已绑定' : '未绑定'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-[var(--r-sm)] bg-[var(--paper)] p-3">
                <p className="v2-micro mb-1">我的邀请码</p>
                <p className="font-mono text-[15px] font-semibold tracking-[0.16em] text-[var(--ink)]">
                  {displayInviteCode || '生成中...'}
                </p>
              </div>
              <div className="rounded-[var(--r-sm)] bg-[var(--paper)] p-3">
                <p className="v2-micro mb-1">已绑定邀请码</p>
                <p className="font-mono text-[15px] font-semibold tracking-[0.16em] text-[var(--ink)]">
                  {boundInviteCode || '暂无'}
                </p>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                onClick={handleCopyInviteCode}
                disabled={!displayInviteCode}
                className="v2-btn v2-btn-secondary w-full !min-h-0 !h-10 !px-3 !text-[13px]"
              >
                <Copy className="size-4" strokeWidth={1.75} aria-hidden />
                复制邀请码
              </button>
              <button
                onClick={requestDisconnect}
                disabled={!isConnected}
                className="v2-btn v2-btn-secondary w-full !min-h-0 !h-10 !px-3 !text-[13px] !text-[var(--danger)]"
              >
                <Unlink2 className="size-4" strokeWidth={1.75} aria-hidden />
                解除绑定
              </button>
            </div>
          </section>

          {currentUser && pendingBindingRequests.length > 0 && (
            <section className="v2-card mt-3 space-y-3 p-4">
              <div className="flex items-center justify-between">
                <p className="v2-subtitle">待你确认的绑定请求</p>
                <span className="v2-badge">{pendingBindingRequests.length}</span>
              </div>

              {pendingBindingRequests.map((request) => (
                <div key={request.id} className="rounded-[var(--r-sm)] bg-[var(--paper)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold text-[var(--ink)]">
                        {request.requester.name || request.requester.email}
                      </p>
                      <p className="v2-caption truncate">{request.requester.email}</p>
                    </div>
                    <span className="v2-micro whitespace-nowrap">
                      {new Date(request.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <div className="v2-caption mt-2">
                    对方输入的邀请码：<span className="font-mono tracking-[0.15em]">{request.inviteCode}</span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleRespondBindingRequest(request.id, 'reject')}
                      disabled={Boolean(busyAction)}
                      className="v2-btn v2-btn-secondary w-full !min-h-0 !h-10 !px-3 !text-[13px] !text-[var(--danger)]"
                    >
                      拒绝
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRespondBindingRequest(request.id, 'accept')}
                      disabled={Boolean(busyAction)}
                      className="v2-btn v2-btn-primary w-full !min-h-0 !h-10 !px-3 !text-[13px]"
                    >
                      同意绑定
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}

          <section className="mt-3">
            <button
              onClick={() => setExpandedManage((x) => !x)}
              className="v2-btn v2-btn-secondary w-full !min-h-0 !h-11"
            >
              <Link2 className="size-4 text-[var(--sage-500)]" strokeWidth={1.75} aria-hidden />
              {expandedManage ? '收起更换绑定面板' : '展开更换绑定面板'}
              <ChevronDown
                className={`size-4 transition-transform ${expandedManage ? 'rotate-180' : ''}`}
                strokeWidth={1.75}
                aria-hidden
              />
            </button>

            {expandedManage && (
              <div className="v2-card mt-2 p-4">
                <div className="mb-3 flex items-start gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-[var(--r-sm)] bg-[var(--sage-100)] text-[var(--sage-500)]">
                    <Mail className="size-5" strokeWidth={1.75} aria-hidden />
                  </div>
                  <div>
                    <p className="v2-subtitle">绑定新的邀请码</p>
                    <p className="v2-caption mt-0.5">
                      输入对方邀请码后，会在对方应用的消息中心显示确认请求
                    </p>
                  </div>
                </div>

                {isConnected && (
                  <div className="mb-3 rounded-[var(--r-sm)] bg-[var(--amber-soft)] p-3 text-[13px] text-[var(--ink)]">
                    你当前已绑定，请先点击上方“解除绑定”，再绑定下一个邀请码。
                  </div>
                )}

                {!inviteCodeReady && currentUser && (
                  <div className="mb-3 rounded-[var(--r-sm)] bg-[var(--sage-50)] p-3 text-[13px] text-[var(--ink)]">
                    账号信息仍在同步中，你仍可直接发起绑定请求；邀请码将自动补齐。
                  </div>
                )}

                <div className="relative">
                  <input
                    className="v2-input text-center !pr-12 !font-mono placeholder:font-sans disabled:opacity-50"
                    placeholder={isConnected ? '请先解除绑定' : '输入邀请码'}
                    type="text"
                    value={inviteCodeInput}
                    disabled={isConnected || Boolean(busyAction)}
                    onChange={(e) => {
                      setInviteCodeInput(normalizeInviteCodeInput(e.target.value));
                      setError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !busyAction) handleJoin();
                    }}
                  />

                  <button
                    onClick={handleJoin}
                    className="v2-icon-btn absolute right-2 top-2 !size-8 !text-[var(--sage-500)] disabled:opacity-50"
                    disabled={!normalizedInviteCodeInput || isConnected || Boolean(busyAction)}
                    title="发送请求"
                  >
                    {busyAction === 'connect' ? (
                      <Loader2 className="size-4 animate-spin" strokeWidth={1.75} aria-hidden />
                    ) : (
                      <ArrowRight className="size-4" strokeWidth={1.75} aria-hidden />
                    )}
                  </button>
                </div>

                {error && (
                  <p role="alert" className="v2-field-error flex items-center gap-2">
                    <AlertCircle className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
                    <span>{error}</span>
                  </p>
                )}

                {!currentUser && (
                  <button onClick={onLogin} className="v2-btn v2-btn-primary mt-3 w-full">
                    先去登录账号
                  </button>
                )}
              </div>
            )}
          </section>

          {!partner && (
            <section className="mt-3">
              <button onClick={onComplete} className="v2-btn v2-btn-ghost w-full !min-h-0 !h-11">
                暂不绑定，先进入应用
              </button>
            </section>
          )}
        </div>

        <ConfirmDialog
          isOpen={showDisconnectConfirm}
          title="确认解除当前绑定关系吗？"
          description="解绑后你们将停止关系同步，后续可以重新绑定。"
          confirmText="确认解绑"
          cancelText="先不解绑"
          confirmTone="danger"
          loading={busyAction === 'disconnect'}
          onCancel={() => setShowDisconnectConfirm(false)}
          onConfirm={handleDisconnect}
        />
        <CuteLoadingScreen show={showSlowLoader} text={loadingText} />
      </motion.div>
    </MotionConfig>
  );
};
