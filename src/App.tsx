import { useEffect, useState } from 'react';
import { apiRequest, setAuthToken } from './api';
import { AdminPortal } from './components/AdminPortal';
import { AppDownloadBanner, AppDownloadPage, usePublicAppConfig } from './components/AppDownloadBanner';
import { AuthScreen } from './components/AuthScreen';
import { DriverPortal } from './components/DriverPortal';
import { StationOpsPortal } from './components/StationOpsPortal';
import type { AuthUser } from './types';

export default function App() {
  const [bootStatus, setBootStatus] = useState<{
    loading: boolean;
    needsAdminBootstrap: boolean;
    hasEnvPasscode: boolean;
  }>({
    loading: true,
    needsAdminBootstrap: false,
    hasEnvPasscode: false,
  });

  const [user, setUser] = useState<AuthUser | null>(null);
  const [nightMode, setNightMode] = useState(false);
  const [isDownloadRoute, setIsDownloadRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname === '/download' || window.location.search.includes('download=1');
  });

  const { config: publicAppConfig, loading: appConfigLoading } = usePublicAppConfig();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', nightMode);
  }, [nightMode]);

  useEffect(() => {
    apiRequest<{ ok: true; needsAdminBootstrap: boolean; hasEnvPasscode: boolean }>('/api/v1/auth/status')
      .then((res) => {
        setBootStatus({
          loading: false,
          needsAdminBootstrap: res.needsAdminBootstrap,
          hasEnvPasscode: res.hasEnvPasscode,
        });
      })
      .catch(() => {
        setBootStatus({ loading: false, needsAdminBootstrap: false, hasEnvPasscode: false });
      });
  }, []);

  const handleLogout = async () => {
    await apiRequest('/api/v1/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    const status = await apiRequest<{ ok: true; needsAdminBootstrap: boolean; hasEnvPasscode: boolean }>(
      '/api/v1/auth/status'
    ).catch(() => null);
    if (status) {
      setBootStatus({
        loading: false,
        needsAdminBootstrap: status.needsAdminBootstrap,
        hasEnvPasscode: status.hasEnvPasscode,
      });
    }
  };

  if (isDownloadRoute) {
    return (
      <AppDownloadPage
        config={publicAppConfig}
        loading={appConfigLoading}
        onBackToLogin={() => {
          window.history.replaceState({}, '', '/');
          setIsDownloadRoute(false);
        }}
      />
    );
  }

  if (bootStatus.loading) {
    return (
      <div className="min-h-screen bg-[#F5F7F8] dark:bg-[#0B171D] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
          <img
            src="/ypc-logo.png"
            alt="شركة النفط اليمنية"
            className="h-12 w-12 rounded-xl bg-white object-contain p-1 shadow-sm"
          />
          <span>جاري تهيئة نظام شركة النفط اليمنية...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen
          needsAdminBootstrap={bootStatus.needsAdminBootstrap}
          hasEnvPasscode={bootStatus.hasEnvPasscode}
          onAuthenticated={(u) => {
            setBootStatus((prev) => ({ ...prev, needsAdminBootstrap: false }));
            setUser(u);
          }}
        />
        <AppDownloadBanner config={publicAppConfig} />
      </>
    );
  }

  const toggleNightMode = () => setNightMode((v) => !v);

  if (user.role === 'driver') {
    return (
      <>
        <DriverPortal
          user={user}
          nightMode={nightMode}
          onToggleNightMode={toggleNightMode}
          onLogout={handleLogout}
        />
        <AppDownloadBanner config={publicAppConfig} />
      </>
    );
  }

  if (user.role === 'station_staff' || user.role === 'station_manager') {
    return (
      <StationOpsPortal
        user={user}
        nightMode={nightMode}
        onToggleNightMode={toggleNightMode}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <AdminPortal
      user={user}
      onUserUpdated={setUser}
      companyName={publicAppConfig?.companyName}
      companyTagline={publicAppConfig?.companyTagline}
      nightMode={nightMode}
      onToggleNightMode={toggleNightMode}
      onLogout={handleLogout}
    />
  );
}
