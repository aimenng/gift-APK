import React, { Suspense, useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { Heart } from 'lucide-react';
import { Layout } from '@/app/Layout';
import { BottomNav } from '@/app/BottomNav';
import { LandingPage } from '@/features/auth/Landing';
import { CuteLoadingScreen } from '@/shared/ui/CuteLoadingScreen';
import { View } from '@/shared/types';
import { AppProvider } from '@/app/AppDataContext';
import { AuthProvider } from '@/features/auth/AuthContext';
import { useAuth } from '@/features/auth/AuthContext';
import { ErrorBoundary } from '@/app/ErrorBoundary';
import { ToastProvider } from '@/shared/ui/Toast';
import { syncTime } from '@/shared/utils/timeService';
import { archiveLegacyLocalDataOnce } from '@/shared/utils/cloudStorageCleanup';

/**
 * Vercel Analytics / Speed Insights 只有项目里真正开了才会下发脚本。
 * 面板上已经开了 Analytics，所以默认开启；要关给部署加 VITE_ENABLE_VERCEL_INSIGHTS=false。
 * Speed Insights 是单独开关（面板上还没开），显式打开才不会每页 404。
 */
const VERCEL_INSIGHTS_ENABLED = import.meta.env.VITE_ENABLE_VERCEL_INSIGHTS !== 'false';
const VERCEL_SPEED_INSIGHTS_ENABLED = import.meta.env.VITE_ENABLE_SPEED_INSIGHTS === 'true';

/**
 * 首屏只留落地页；其余页面按需下载。
 *
 * 之前 8 个页面全部在入口 import，任何一个人（哪怕是第一次打开封面、还没登录）
 * 都要先付整包的下载与解析成本。拆开之后，封面能更早出图，登录后进时间轴时
 * 才去取那部分代码——落地页到时间轴之间隔着「登录」这一次交互，足够把包取回来。
 */
const HomePage = React.lazy(() =>
  import('@/features/home/Home').then((m) => ({ default: m.HomePage }))
);
const TimelinePage = React.lazy(() =>
  import('@/features/timeline/Timeline').then((m) => ({ default: m.TimelinePage }))
);
const ConnectionPage = React.lazy(() =>
  import('@/features/connection/Connection').then((m) => ({ default: m.ConnectionPage }))
);
const FocusPage = React.lazy(() => import('@/features/focus/Focus').then((m) => ({ default: m.FocusPage })));
const AnniversaryPage = React.lazy(() =>
  import('@/features/anniversary/Anniversary').then((m) => ({ default: m.AnniversaryPage }))
);
const ProfilePage = React.lazy(() =>
  import('@/features/profile/Profile').then((m) => ({ default: m.ProfilePage }))
);
const AuthPage = React.lazy(() => import('@/features/auth/Auth').then((m) => ({ default: m.AuthPage })));
const EditProfilePage = React.lazy(() =>
  import('@/features/profile/EditProfile').then((m) => ({ default: m.EditProfilePage }))
);

/** 空闲时预取下一步最可能用到的页面，让点击到渲染之间没有白屏。 */
const prefetchLikelyNextPages = () => {
  const load = () => {
    void import('@/features/auth/Auth');
    void import('@/features/timeline/Timeline');
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(load, { timeout: 2500 });
    return;
  }
  window.setTimeout(load, 1200);
};

type BootSplashState = 'visible' | 'hiding' | 'hidden';

// 遮罩的职责是盖住「首帧到可用」的空档，不是表演。原先 880ms + 360ms 约 1.24s，
// 在已经把首屏包拆小之后显得过长；缩到 0.52s + 0.32s，并允许点一下直接跳过。
const BOOT_SPLASH_VISIBLE_MS = 520;
const BOOT_SPLASH_FADE_MS = 320;

const StartupTransition: React.FC<{ state: Exclude<BootSplashState, 'hidden'> }> = ({ state }) => (
  <div
    className={`startup-overlay ${state === 'hiding' ? 'startup-overlay-exit' : 'startup-overlay-enter'}`}
    aria-hidden="true"
  >
    <div className="startup-bloom startup-bloom-left" />
    <div className="startup-bloom startup-bloom-right" />

    <div className="startup-content">
      <div className="startup-emblem-wrap">
        <div className="startup-emblem-ring" />
        <div className="startup-emblem-core">
          <Heart className="startup-heart-icon" />
        </div>
      </div>

      <p className="startup-title">GIFTS</p>
      <p className="startup-subtitle">正在进入你们的小世界...</p>

      <div className="startup-progress" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  </div>
);

const AppContent: React.FC = () => {
  const { currentUser } = useAuth();
  const [currentView, setCurrentView] = useState<View>(View.LANDING);
  const [transitioning, setTransitioning] = useState(false);
  const [displayView, setDisplayView] = useState<View>(View.LANDING);
  // 登录页从哪来的：封面进来的（第一次用）还是「我的 → 账号与安全」进来的（切账号）
  const [authOrigin, setAuthOrigin] = useState<'landing' | 'profile'>('profile');
  // 登录/注册成功后由 Auth 页标记，等 currentUser 真正落地再决定去哪，
  // 避免在还没拿到用户信息时用旧闭包判断「有没有伴侣」。
  const [awaitingAuthRoute, setAwaitingAuthRoute] = useState(false);

  const navigateTo = (view: View) => {
    if (view === currentView) return;
    setTransitioning(true);
    setTimeout(() => {
      setCurrentView(view);
      setDisplayView(view);
      setTransitioning(false);
    }, 80);
  };

  useEffect(() => {
    if (!awaitingAuthRoute || !currentUser) return;
    setAwaitingAuthRoute(false);
    navigateTo(currentUser.boundInvitationCode ? View.HOME : View.CONNECTION);
    // navigateTo 每次渲染都是新函数，故意不放进依赖，避免重复跳转
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaitingAuthRoute, currentUser]);

  const renderView = () => {
    const viewToRender = displayView;

    if (viewToRender === View.LANDING) {
      return (
        <LandingPage
          onEnter={() => {
            if (currentUser) {
              navigateTo(View.HOME);
              return;
            }
            setAuthOrigin('landing');
            navigateTo(View.ACCOUNT_SECURITY);
          }}
        />
      );
    }

    if (viewToRender === View.ACCOUNT_SECURITY) {
      return (
        <AuthPage
          onBack={() => navigateTo(authOrigin === 'landing' ? View.LANDING : View.PROFILE)}
          onAuthenticated={() => setAwaitingAuthRoute(true)}
        />
      );
    }

    if (viewToRender === View.EDIT_PROFILE) {
      return <EditProfilePage onBack={() => navigateTo(View.PROFILE)} />;
    }

    switch (viewToRender) {
      case View.CONNECTION:
        return (
          <ConnectionPage
            onComplete={() => navigateTo(View.HOME)}
            onLogin={() => navigateTo(View.ACCOUNT_SECURITY)}
            onBack={() => navigateTo(View.PROFILE)}
          />
        );
      case View.HOME:
        return (
          <HomePage
            onOpenWall={() => navigateTo(View.TIMELINE)}
            onOpenAnniversary={() => navigateTo(View.ANNIVERSARY)}
            onOpenProfile={() => navigateTo(View.PROFILE)}
          />
        );
      case View.TIMELINE:
        return <TimelinePage />;
      case View.FOCUS:
        return <FocusPage />;
      case View.ANNIVERSARY:
        return <AnniversaryPage />;
      case View.PROFILE:
        return (
          <ProfilePage
            onNavigateToAuth={() => {
              setAuthOrigin('profile');
              navigateTo(View.ACCOUNT_SECURITY);
            }}
            onEditProfile={() => navigateTo(View.EDIT_PROFILE)}
            onManageConnection={() => navigateTo(View.CONNECTION)}
          />
        );
      default:
        return <TimelinePage />;
    }
  };

  const showNav =
    currentView !== View.LANDING &&
    currentView !== View.CONNECTION &&
    currentView !== View.ACCOUNT_SECURITY &&
    currentView !== View.EDIT_PROFILE;

  return (
    <Layout>
      <div
        key={displayView}
        className={transitioning ? 'page-transition-exit' : 'page-transition-enter'}
        style={{ display: 'contents' }}
      >
        <Suspense fallback={<CuteLoadingScreen show text="正在打开你们的小世界..." />}>
          {renderView()}
        </Suspense>
      </div>
      {showNav && <BottomNav currentView={currentView} onChangeView={navigateTo} />}
    </Layout>
  );
};

const App: React.FC = () => {
  const [bootSplashState, setBootSplashState] = useState<BootSplashState>('visible');

  useEffect(() => {
    archiveLegacyLocalDataOnce();
    syncTime();
    const interval = setInterval(() => syncTime(), 10 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const visibleMs = prefersReducedMotion ? 240 : BOOT_SPLASH_VISIBLE_MS;
    const fadeMs = prefersReducedMotion ? 120 : BOOT_SPLASH_FADE_MS;

    const beginHide = () => setBootSplashState((prev) => (prev === 'visible' ? 'hiding' : prev));

    const fadeTimer = window.setTimeout(beginHide, visibleMs);
    const hideTimer = window.setTimeout(() => {
      setBootSplashState('hidden');
    }, visibleMs + fadeMs);

    // 急着用的人点一下就走——遮罩不该拦住任何操作。
    const skip = () => {
      beginHide();
      window.setTimeout(() => setBootSplashState('hidden'), fadeMs);
    };
    window.addEventListener('pointerdown', skip, { once: true, passive: true });
    window.addEventListener('keydown', skip, { once: true });

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
      window.removeEventListener('pointerdown', skip);
      window.removeEventListener('keydown', skip);
    };
  }, []);

  useEffect(() => {
    if (bootSplashState === 'hidden') prefetchLikelyNextPages();
  }, [bootSplashState]);

  return (
    <ErrorBoundary>
      <AppProvider>
        <AuthProvider>
          <ToastProvider>
            <AppContent />
            {bootSplashState !== 'hidden' && <StartupTransition state={bootSplashState} />}
            {VERCEL_INSIGHTS_ENABLED && <Analytics />}
            {VERCEL_SPEED_INSIGHTS_ENABLED && <SpeedInsights />}
          </ToastProvider>
        </AuthProvider>
      </AppProvider>
    </ErrorBoundary>
  );
};

export default App;
