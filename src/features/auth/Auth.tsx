import React, { useEffect, useRef, useState } from 'react';
import { MotionConfig, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  Shield,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { CuteLoadingScreen } from '@/shared/ui/CuteLoadingScreen';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { enter } from '@/design/motion';

interface AuthPageProps {
  onBack: () => void;
  /**
   * 登录 / 注册成功之后要去哪。
   * 没登录的人从封面进来是为了「开始用」，不该被扔回账号安全页；
   * 已登录的人在「我的 → 账号与安全」里切账号，成功后回到原处，所以这里给可选。
   */
  onAuthenticated?: () => void;
}

type RegisterStep = 'form' | 'verify';
type ResetStep = 'none' | 'request' | 'verify';

export const AuthPage: React.FC<AuthPageProps> = ({ onBack, onAuthenticated }) => {
  const {
    currentUser,
    login,
    requestRegisterCode,
    verifyRegisterCode,
    requestPasswordResetCode,
    resetPasswordWithCode,
    logout,
    lastError,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<'login' | 'register'>('login');
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // No default on purpose: the backend used to hardcode every new account to 'male',
  // which silently locked the period tracker for female users.
  const [gender, setGender] = useState<'male' | 'female' | null>(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [registerStep, setRegisterStep] = useState<RegisterStep>('form');
  const [resetStep, setResetStep] = useState<ResetStep>('none');
  const [resetCode, setResetCode] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resendCountdown, setResendCountdown] = useState(0);
  const [resetResendCountdown, setResetResendCountdown] = useState(0);
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirmPassword, setShowRegConfirmPassword] = useState(false);
  const [showResetNewPassword, setShowResetNewPassword] = useState(false);
  const [showResetConfirmNewPassword, setShowResetConfirmNewPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showSlowLoader, setShowSlowLoader] = useState(false);
  const [loadingText, setLoadingText] = useState('正在处理中...');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (resendCountdown <= 0) return;
    const timer = window.setTimeout(() => setResendCountdown((x) => x - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCountdown]);

  useEffect(() => {
    if (resetResendCountdown <= 0) return;
    const timer = window.setTimeout(() => setResetResendCountdown((x) => x - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resetResendCountdown]);

  useEffect(() => {
    if (lastError) setError(lastError);
  }, [lastError]);

  useEffect(() => {
    if (!submitting) {
      setShowSlowLoader(false);
      return;
    }
    const timer = window.setTimeout(() => setShowSlowLoader(true), 380);
    return () => window.clearTimeout(timer);
  }, [submitting]);

  const navigateTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (navigateTimerRef.current != null) window.clearTimeout(navigateTimerRef.current);
    },
    []
  );

  // Both success paths delay navigation so the confirmation message stays visible. The
  // timer must be cancellable, or it fires after unmount and navigates anyway.
  const scheduleNavigateBack = () => {
    if (navigateTimerRef.current != null) window.clearTimeout(navigateTimerRef.current);
    navigateTimerRef.current = window.setTimeout(() => {
      navigateTimerRef.current = null;
      (onAuthenticated ?? onBack)();
    }, 400);
  };

  const resetForm = () => {
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setGender(null);
    setVerificationCode('');
    setRegisterStep('form');
    setResetStep('none');
    setResetCode('');
    setResetPassword('');
    setResetConfirmPassword('');
    setResendCountdown(0);
    setResetResendCountdown(0);
    setError('');
    setSuccess('');
    setSubmitting(false);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!email || !password) {
      setError('请输入邮箱和密码');
      return;
    }

    setLoadingText('正在登录并同步数据...');
    setSubmitting(true);
    try {
      const ok = await login(email, password);
      if (!ok) {
        setError('邮箱或密码错误，或邮箱尚未验证');
        return;
      }
      setSuccess('登录成功，正在同步数据...');
      setSwitchingAccount(false);
      scheduleNavigateBack();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!email || !password || !confirmPassword) {
      setError('请填写完整信息');
      return;
    }
    if (password.length < 6) {
      setError('密码至少 6 位');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }
    if (!gender) {
      setError('请选择性别');
      return;
    }

    setLoadingText('正在发送验证码...');
    setSubmitting(true);
    try {
      const result = await requestRegisterCode(email, password);
      if (!result.ok) {
        setError(result.message || '验证码发送失败');
        return;
      }
      setRegisterStep('verify');
      setSuccess(result.message || '验证码已发送');
      setResendCountdown(60);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!verificationCode || verificationCode.length !== 6) {
      setError('请输入 6 位验证码');
      return;
    }

    setLoadingText('正在验证注册信息...');
    setSubmitting(true);
    try {
      const ok = await verifyRegisterCode(email, verificationCode, password, gender);
      if (!ok) {
        setError('验证码错误或已过期，请重试');
        return;
      }
      setSuccess('注册完成，已自动登录');
      setSwitchingAccount(false);
      scheduleNavigateBack();
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendCode = async () => {
    if (resendCountdown > 0 || submitting) return;
    setError('');
    setSuccess('');
    setLoadingText('正在重新发送验证码...');
    setSubmitting(true);
    try {
      const result = await requestRegisterCode(email, password);
      if (!result.ok) {
        setError(result.message || '发送失败');
        return;
      }
      setSuccess('验证码已重新发送');
      setResendCountdown(60);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestResetCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!email) {
      setError('请输入邮箱地址');
      return;
    }

    setLoadingText('正在发送重置验证码...');
    setSubmitting(true);
    try {
      const result = await requestPasswordResetCode(email);
      if (!result.ok) {
        setError(result.message || '发送失败');
        return;
      }
      setResetStep('verify');
      setResetResendCountdown(60);
      setSuccess(result.message || '验证码已发送');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');

    if (!resetCode || resetCode.length !== 6) {
      setError('请输入 6 位验证码');
      return;
    }
    if (resetPassword.length < 6) {
      setError('新密码至少 6 位');
      return;
    }
    if (resetPassword !== resetConfirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }

    setLoadingText('正在重置密码...');
    setSubmitting(true);
    try {
      const ok = await resetPasswordWithCode(email, resetCode, resetPassword);
      if (!ok) {
        setError('重置失败，请检查验证码后重试');
        return;
      }

      setSuccess('密码已重置，请使用新密码登录');
      setPassword(resetPassword);
      setResetStep('none');
      setResetCode('');
      setResetPassword('');
      setResetConfirmPassword('');
      setResetResendCountdown(0);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendResetCode = async () => {
    if (resetResendCountdown > 0 || submitting) return;
    setError('');
    setSuccess('');
    setLoadingText('正在重新发送重置验证码...');
    setSubmitting(true);
    try {
      const result = await requestPasswordResetCode(email);
      if (!result.ok) {
        setError(result.message || '发送失败');
        return;
      }
      setSuccess('验证码已重新发送');
      setResetResendCountdown(60);
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setShowLogoutConfirm(false);
    await logout();
    resetForm();
  };

  const handleSwitchAccount = async () => {
    await logout();
    resetForm();
    setActiveTab('login');
    setShowForm(true);
    setSwitchingAccount(true);
  };

  if (currentUser && !switchingAccount) {
    return (
      <MotionConfig reducedMotion="user">
        <motion.div
          variants={enter}
          initial="hidden"
          animate="visible"
          className="v2-page flex h-full w-full flex-col overflow-y-auto hide-scrollbar"
        >
          <header className="v2-page-header">
            <div className="flex items-center gap-3">
              <button onClick={onBack} className="v2-icon-btn">
                <ArrowLeft className="size-5" strokeWidth={1.75} aria-hidden />
              </button>
              <h1 className="v2-title">账号与安全</h1>
            </div>
          </header>

          <div className="v2-page-body flex flex-1 flex-col">
            <div className="mb-8 flex flex-col items-center">
              <div className="mb-4 flex size-20 items-center justify-center rounded-full bg-[var(--sage-100)] text-[var(--sage-500)]">
                <Shield className="size-10" strokeWidth={1.75} aria-hidden />
              </div>
              <h2 className="v2-title">已登录</h2>
              <p className="v2-caption mt-1">{currentUser.email}</p>
            </div>

            <div className="w-full space-y-4">
              <section className="v2-card p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="v2-caption">我的邀请码</span>
                  <span className="v2-badge">唯一</span>
                </div>
                <p className="font-mono text-lg font-semibold tracking-widest text-[var(--ink)]">
                  {currentUser.invitationCode || '生成中'}
                </p>
              </section>

              <section className="v2-card p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="v2-caption">已绑定的邀请码</span>
                  <span
                    className={`v2-badge ${
                      currentUser.boundInvitationCode ? '' : '!bg-[var(--paper-3)] !text-[var(--ink)]'
                    }`}
                  >
                    {currentUser.boundInvitationCode ? '已绑定' : '未绑定'}
                  </span>
                </div>
                <p className="font-mono text-lg font-semibold tracking-widest text-[var(--ink)]">
                  {currentUser.boundInvitationCode || '暂无'}
                </p>
              </section>

              <section>
                <h3 className="v2-section-title">账号信息</h3>
                <div className="v2-list">
                  <div className="v2-row">
                    <span className="v2-row-label">注册时间</span>
                    <span className="v2-row-value">
                      {new Date(currentUser.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="v2-row">
                    <span className="v2-row-label">登录方式</span>
                    <span className="v2-row-value">邮箱 + 密码</span>
                  </div>
                </div>
              </section>

              <button onClick={onBack} className="v2-btn v2-btn-primary w-full">
                进入应用
              </button>

              <button onClick={handleSwitchAccount} className="v2-btn v2-btn-secondary w-full">
                <RefreshCw className="size-4" strokeWidth={1.75} aria-hidden />
                切换账号
              </button>

              <button
                onClick={() => setShowLogoutConfirm(true)}
                className="v2-btn v2-btn-secondary w-full !text-[var(--danger)]"
              >
                <LogOut className="size-5" strokeWidth={1.75} aria-hidden />
                退出登录
              </button>
            </div>
          </div>

          <ConfirmDialog
            isOpen={showLogoutConfirm}
            title="确定要退出登录吗？"
            description="退出后仍可使用原邮箱重新登录并恢复云端数据。"
            cancelText="我再看看"
            confirmText="退出登录"
            confirmTone="danger"
            onCancel={() => setShowLogoutConfirm(false)}
            onConfirm={handleLogout}
          />
        </motion.div>
      </MotionConfig>
    );
  }

  if (!showForm && !switchingAccount) {
    return (
      <MotionConfig reducedMotion="user">
        <motion.div
          variants={enter}
          initial="hidden"
          animate="visible"
          className="v2-page flex h-full w-full flex-col overflow-y-auto hide-scrollbar"
        >
          <header className="v2-page-header">
            <button onClick={onBack} className="v2-icon-btn">
              <ArrowLeft className="size-5" strokeWidth={1.75} aria-hidden />
            </button>
          </header>

          <div className="v2-page-body flex flex-1 flex-col items-center justify-center pb-20">
            <div className="v2-empty">
              <div className="mb-2 flex size-24 items-center justify-center rounded-full bg-[var(--sage-100)] text-[var(--sage-500)]">
                <Shield className="size-12" strokeWidth={1.75} aria-hidden />
              </div>
              <h1 className="text-[24px] font-semibold leading-tight tracking-tight text-[var(--ink)]">
                登录保护你的回忆
              </h1>
              <p className="v2-caption max-w-[260px]">
                登录后数据会保存到云端，换设备也不会丢失
              </p>
            </div>

            <button
              onClick={() => {
                setActiveTab('login');
                setShowForm(true);
              }}
              className="v2-btn v2-btn-primary mb-4 w-full max-w-xs"
            >
              <LogIn className="size-5" strokeWidth={1.75} aria-hidden />
              立即登录
            </button>

            <button
              onClick={() => {
                setActiveTab('register');
                setShowForm(true);
                setRegisterStep('form');
              }}
              className="v2-btn v2-btn-secondary w-full max-w-xs"
            >
              <UserPlus className="size-[18px]" strokeWidth={1.75} aria-hidden />
              注册新账号
            </button>
          </div>
        </motion.div>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        variants={enter}
        initial="hidden"
        animate="visible"
        className="v2-page flex h-full w-full flex-col overflow-y-auto hide-scrollbar"
      >
        <header className="v2-page-header">
          <button
            onClick={() => {
              // setSwitchingAccount(false) does not change the value read on the next line,
              // so the previous `showForm && !switchingAccount` test always fell through to
              // onBack() and threw the user out of the page instead of back to the account
              // screen. Branch on the current values instead.
              if (switchingAccount || showForm) {
                setSwitchingAccount(false);
                setShowForm(false);
                resetForm();
                return;
              }
              onBack();
            }}
            className="v2-icon-btn"
          >
            <ArrowLeft className="size-5" strokeWidth={1.75} aria-hidden />
          </button>

          <div className="v2-segmented flex-1">
            <button
              onClick={() => {
                setActiveTab('login');
                resetForm();
              }}
              className={`v2-segmented-item ${activeTab === 'login' ? 'is-active' : ''}`}
            >
              登录
            </button>
            <button
              onClick={() => {
                setActiveTab('register');
                resetForm();
              }}
              className={`v2-segmented-item ${activeTab === 'register' ? 'is-active' : ''}`}
            >
              注册
            </button>
          </div>
          <div className="w-10" aria-hidden />
        </header>

        <div className="v2-page-body flex flex-1 flex-col">
          {switchingAccount && (
            <div className="mb-4 flex items-center gap-2 rounded-[var(--r-sm)] bg-[var(--sage-50)] p-3 text-[13px] text-[var(--ink-2)]">
              <RefreshCw
                className="size-4 shrink-0 text-[var(--sage-500)]"
                strokeWidth={1.75}
                aria-hidden
              />
              <span>已退出原账号，请登录新账号</span>
            </div>
          )}

          <h2 className="v2-title mb-2">
            {activeTab === 'register' ? '创建账号' : '欢迎回来'}
          </h2>
          <p className="v2-caption mb-8">
            {activeTab === 'register'
              ? registerStep === 'form'
                ? '先发送验证码到你的邮箱，验证后完成注册'
                : `验证码已发送到 ${email}`
              : resetStep === 'request'
                ? '输入注册邮箱，我们会发送重置验证码'
                : resetStep === 'verify'
                  ? `验证码已发送到 ${email}，请设置新密码`
                  : '登录以恢复你的云端数据和绑定信息'}
          </p>

          {error && (
            <p role="alert" className="v2-field-error mb-6 flex items-center gap-2">
              <AlertCircle className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
              {error}
            </p>
          )}

          {success && (
            <p className="v2-caption mb-6 flex items-center gap-2 !text-[var(--success)]">
              <Check className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
              {success}
            </p>
          )}

          {activeTab === 'login' ? (
            resetStep === 'none' ? (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1">
                  <label className="v2-caption ml-1 font-medium">邮箱地址</label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--ink-3)]"
                      strokeWidth={1.75}
                      aria-hidden
                    />
                    <input
                      type="email"
                      name="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="example@email.com"
                      className="v2-input !pl-10"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="v2-caption ml-1 font-medium">密码</label>
                  <div className="relative">
                    <Lock
                      className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--ink-3)]"
                      strokeWidth={1.75}
                      aria-hidden
                    />
                    <input
                      type={showLoginPassword ? 'text' : 'password'}
                      name="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="至少 6 位"
                      className="v2-input !pl-10 !pr-12"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword(!showLoginPassword)}
                      className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-[var(--ink-3)] transition-colors hover:text-[var(--ink)]"
                    >
                      {showLoginPassword ? (
                        <EyeOff className="size-5" strokeWidth={1.75} aria-hidden />
                      ) : (
                        <Eye className="size-5" strokeWidth={1.75} aria-hidden />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setResetStep('request');
                      setError('');
                      setSuccess('');
                    }}
                    className="v2-btn v2-btn-ghost !min-h-0 !px-2 !text-[var(--sage-500)]"
                  >
                    忘记密码？
                  </button>
                </div>

                <div className="pt-1">
                  <button type="submit" disabled={submitting} className="v2-btn v2-btn-primary w-full">
                    {submitting ? '登录中...' : '立即登录'}
                  </button>
                </div>
              </form>
            ) : resetStep === 'request' ? (
              <form onSubmit={handleRequestResetCode} className="space-y-4">
                <div className="space-y-1">
                  <label className="v2-caption ml-1 font-medium">邮箱地址</label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--ink-3)]"
                      strokeWidth={1.75}
                      aria-hidden
                    />
                    <input
                      type="email"
                      name="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="example@email.com"
                      className="v2-input !pl-10"
                    />
                  </div>
                </div>

                <div className="pt-3">
                  <button type="submit" disabled={submitting} className="v2-btn v2-btn-primary w-full">
                    {submitting ? '发送中...' : '发送重置验证码'}
                  </button>
                </div>

                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setResetStep('none');
                      setError('');
                      setSuccess('');
                    }}
                    className="v2-btn v2-btn-ghost !min-h-0 !px-2"
                  >
                    返回登录
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleResetPassword} className="space-y-4">
                <div className="space-y-1">
                  <label className="v2-caption ml-1 font-medium">邮箱验证码</label>
                  <input
                    type="text"
                    maxLength={6}
                    inputMode="numeric"
                    name="resetCode"
                    autoComplete="one-time-code"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="请输入 6 位验证码"
                    className="v2-input text-center !font-mono tracking-[0.25em]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="v2-caption ml-1 font-medium">新密码</label>
                  <div className="relative">
                    <Lock
                      className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--ink-3)]"
                      strokeWidth={1.75}
                      aria-hidden
                    />
                    <input
                      type={showResetNewPassword ? 'text' : 'password'}
                      name="resetPassword"
                      autoComplete="new-password"
                      value={resetPassword}
                      onChange={(e) => setResetPassword(e.target.value)}
                      placeholder="至少 6 位"
                      className="v2-input !pl-10 !pr-12"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetNewPassword(!showResetNewPassword)}
                      className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-[var(--ink-3)] transition-colors hover:text-[var(--ink)]"
                    >
                      {showResetNewPassword ? (
                        <EyeOff className="size-5" strokeWidth={1.75} aria-hidden />
                      ) : (
                        <Eye className="size-5" strokeWidth={1.75} aria-hidden />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="v2-caption ml-1 font-medium">确认新密码</label>
                  <div className="relative">
                    <Lock
                      className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--ink-3)]"
                      strokeWidth={1.75}
                      aria-hidden
                    />
                    <input
                      type={showResetConfirmNewPassword ? 'text' : 'password'}
                      name="resetConfirmPassword"
                      autoComplete="new-password"
                      value={resetConfirmPassword}
                      onChange={(e) => setResetConfirmPassword(e.target.value)}
                      placeholder="再次输入新密码"
                      className="v2-input !pl-10 !pr-12"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetConfirmNewPassword(!showResetConfirmNewPassword)}
                      className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-[var(--ink-3)] transition-colors hover:text-[var(--ink)]"
                    >
                      {showResetConfirmNewPassword ? (
                        <EyeOff className="size-5" strokeWidth={1.75} aria-hidden />
                      ) : (
                        <Eye className="size-5" strokeWidth={1.75} aria-hidden />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={handleResendResetCode}
                    disabled={resetResendCountdown > 0 || submitting}
                    className="v2-btn v2-btn-ghost !min-h-0 !px-2 !text-[var(--sage-500)]"
                  >
                    {resetResendCountdown > 0 ? `${resetResendCountdown}s 后可重发` : '重新发送验证码'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setResetStep('request');
                      setResetCode('');
                      setResetPassword('');
                      setResetConfirmPassword('');
                      setError('');
                    }}
                    className="v2-btn v2-btn-ghost !min-h-0 !px-2"
                  >
                    返回上一步
                  </button>
                </div>

                <div className="pt-1">
                  <button type="submit" disabled={submitting} className="v2-btn v2-btn-primary w-full">
                    {submitting ? '重置中...' : '确认重置密码'}
                  </button>
                </div>
              </form>
            )
          ) : registerStep === 'form' ? (
            <form onSubmit={handleRequestCode} className="space-y-4">
              <div className="space-y-1">
                <label className="v2-caption ml-1 font-medium">邮箱地址</label>
                <div className="relative">
                  <Mail
                    className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--ink-3)]"
                    strokeWidth={1.75}
                    aria-hidden
                  />
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="example@email.com"
                    className="v2-input !pl-10"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="v2-caption ml-1 font-medium">密码</label>
                <div className="relative">
                  <Lock
                    className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--ink-3)]"
                    strokeWidth={1.75}
                    aria-hidden
                  />
                  <input
                    type={showRegPassword ? 'text' : 'password'}
                    name="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 6 位"
                    className="v2-input !pl-10 !pr-12"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegPassword(!showRegPassword)}
                    className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-[var(--ink-3)] transition-colors hover:text-[var(--ink)]"
                  >
                    {showRegPassword ? (
                      <EyeOff className="size-5" strokeWidth={1.75} aria-hidden />
                    ) : (
                      <Eye className="size-5" strokeWidth={1.75} aria-hidden />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="v2-caption ml-1 font-medium">确认密码</label>
                <div className="relative">
                  <Lock
                    className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-[var(--ink-3)]"
                    strokeWidth={1.75}
                    aria-hidden
                  />
                  <input
                    type={showRegConfirmPassword ? 'text' : 'password'}
                    name="confirmPassword"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="再次输入密码"
                    className="v2-input !pl-10 !pr-12"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRegConfirmPassword(!showRegConfirmPassword)}
                    className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center text-[var(--ink-3)] transition-colors hover:text-[var(--ink)]"
                  >
                    {showRegConfirmPassword ? (
                      <EyeOff className="size-5" strokeWidth={1.75} aria-hidden />
                    ) : (
                      <Eye className="size-5" strokeWidth={1.75} aria-hidden />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label className="v2-caption ml-1 font-medium">性别</label>
                <div className="v2-segmented">
                  <button
                    type="button"
                    onClick={() => setGender('male')}
                    className={`v2-segmented-item flex items-center justify-center gap-2 !min-h-12 ${
                      gender === 'male' ? 'is-active' : ''
                    }`}
                  >
                    <span>男生</span>
                    {gender === 'male' && <Check className="size-4" strokeWidth={1.75} aria-hidden />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setGender('female')}
                    className={`v2-segmented-item flex items-center justify-center gap-2 !min-h-12 ${
                      gender === 'female' ? 'is-active' : ''
                    }`}
                  >
                    <span>女生</span>
                    {gender === 'female' && <Check className="size-4" strokeWidth={1.75} aria-hidden />}
                  </button>
                </div>
                <p className="v2-caption ml-1 pt-1">
                  影响默认头像，以及是否开启经期记录。之后可在「编辑资料」里修改。
                </p>
              </div>

              <div className="pt-4">
                <button type="submit" disabled={submitting} className="v2-btn v2-btn-primary w-full">
                  {submitting ? '发送中...' : '发送验证码'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleVerifyCode} className="space-y-4">
              <div className="space-y-1">
                <label className="v2-caption ml-1 font-medium">邮箱验证码</label>
                <input
                  type="text"
                  maxLength={6}
                  inputMode="numeric"
                  name="verificationCode"
                  autoComplete="one-time-code"
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="请输入 6 位验证码"
                  className="v2-input text-center !font-mono tracking-[0.25em]"
                />
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleResendCode}
                  disabled={resendCountdown > 0 || submitting}
                  className="v2-btn v2-btn-ghost !min-h-0 !px-2 !text-[var(--sage-500)]"
                >
                  {resendCountdown > 0 ? `${resendCountdown}s 后可重发` : '重新发送验证码'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRegisterStep('form');
                    setVerificationCode('');
                    setError('');
                  }}
                  className="v2-btn v2-btn-ghost !min-h-0 !px-2"
                >
                  返回上一步
                </button>
              </div>

              <div className="pt-4">
                <button type="submit" disabled={submitting} className="v2-btn v2-btn-primary w-full">
                  {submitting ? '验证中...' : '验证并完成注册'}
                </button>
              </div>
            </form>
          )}
        </div>
        <CuteLoadingScreen show={showSlowLoader} text={loadingText} />
      </motion.div>
    </MotionConfig>
  );
};
