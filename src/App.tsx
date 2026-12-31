import React, { useEffect, useState } from 'react';
import { LogOut, Moon, Sun } from 'lucide-react';
import { apiRequest, setAuthToken } from './api';
import { AdminPortal } from './components/AdminPortal';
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

  if (bootStatus.loading) {
    return (
      <div className="min-h-screen bg-[#F6F8F9] dark:bg-[#0B171D] flex items-center justify-center text-sm text-slate-600 dark:text-slate-300">
        جاري تهيئة نظام دورك...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsAdminBootstrap={bootStatus.needsAdminBootstrap}
        hasEnvPasscode={bootStatus.hasEnvPasscode}
        onAuthenticated={(u) => {
          setBootStatus((prev) => ({ ...prev, needsAdminBootstrap: false }));
          setUser(u);
        }}
      />
    );
  }

  const roleLabel =
    user.role === 'admin'
      ? 'إدارة النظام'
      : user.role === 'support'
      ? 'الدعم والشكاوى'
      : user.role === 'station_manager'
      ? 'مدير محطة'
      : user.role === 'station_staff'
      ? 'موظف محطة'
      : 'سائق';

  return (
    <div className="min-h-screen bg-[#F6F8F9] dark:bg-[#0B171D] text-[#0F242D] dark:text-slate-100 flex flex-col transition-colors">
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F242D]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-8 px-4">
          <div className="font-display text-lg font-bold text-[#13313D] dark:text-[#E5A93C] whitespace-nowrap shrink-0">
            دورك
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 truncate">
            <span className="font-semibold text-[#0F242D] dark:text-white">{user.name}</span>
            <span aria-hidden="true">·</span>
            <span>{roleLabel}</span>
            {user.station_name && (
              <>
                <span aria-hidden="true">·</span>
                <span>{user.station_name}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(user.role === 'station_staff' || user.role === 'station_manager' || user.role === 'admin') && (
              <button
                type="button"
                onClick={() => setNightMode((v) => !v)}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                title={nightMode ? 'التبديل للوضع النهاري الساطع' : 'التبديل للوضع الليلي'}
              >
                {nightMode ? <Sun className="h-3.5 w-3.5 text-[#E5A93C]" /> : <Moon className="h-3.5 w-3.5" />}
                <span>{nightMode ? 'نهاري ساطع' : 'ليلي'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              تسجيل الخروج
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {user.role === 'driver' && <DriverPortal user={user} />}
        {(user.role === 'station_staff' || user.role === 'station_manager') && (
          <StationOpsPortal user={user} nightMode={nightMode} onToggleNightMode={() => setNightMode((v) => !v)} />
        )}
        {(user.role === 'admin' || user.role === 'support') && <AdminPortal user={user} />}
      </main>
    </div>
  );
}
