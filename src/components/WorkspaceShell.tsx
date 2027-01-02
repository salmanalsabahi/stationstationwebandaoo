import React, { useState } from 'react';
import { LogOut, Menu, Moon, Search, Sun, X } from 'lucide-react';
import type { AuthUser } from '../types';

export interface SidebarNavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: string | number;
  group?: string;
}

interface WorkspaceShellProps {
  user: AuthUser;
  roleLabel: string;
  brandName?: string;
  portalSubtitle: string;
  navItems: SidebarNavItem[];
  activeNavId: string;
  onSelectNav: (id: string) => void;
  pageTitle: string;
  pageDescription?: string;
  headerActions?: React.ReactNode;
  sidebarExtra?: React.ReactNode;
  nightMode: boolean;
  onToggleNightMode?: () => void;
  onLogout: () => void;
  mobileBottomNav?: React.ReactNode;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  onSearchSubmit?: (val: string) => void;
  searchPlaceholder?: string;
  children: React.ReactNode;
}

export function WorkspaceShell({
  user,
  roleLabel,
  brandName = 'شركة النفط اليمنية',
  portalSubtitle,
  navItems,
  activeNavId,
  onSelectNav,
  pageTitle,
  pageDescription,
  headerActions,
  sidebarExtra,
  nightMode,
  onToggleNightMode,
  onLogout,
  mobileBottomNav,
  searchValue,
  onSearchChange,
  onSearchSubmit,
  searchPlaceholder = 'ابحث برقم لوحة، هاتف، رمز حجز، مستخدم أو محطة',
  children,
}: WorkspaceShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const groups: Array<{ title: string | null; items: SidebarNavItem[] }> = [];
  for (const item of navItems) {
    const groupName = item.group ?? null;
    const last = groups[groups.length - 1];
    if (last && last.title === groupName) {
      last.items.push(item);
    } else {
      groups.push({ title: groupName, items: [item] });
    }
  }

  const hasGlobalSearch = typeof onSearchChange === 'function' && typeof onSearchSubmit === 'function';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0F242D] text-slate-100 select-none">
      {/* Brand Header */}
      <div className="flex h-16 items-center justify-between gap-3 border-b border-white/10 px-5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/ypc-logo.png"
            alt={brandName}
            className="h-9 w-9 shrink-0 rounded-xl bg-white object-contain p-0.5"
          />
          <div className="min-w-0">
            <div className="font-display text-sm sm:text-base font-bold tracking-tight text-white whitespace-nowrap truncate">
              {brandName}
            </div>
            <div className="text-[11px] text-slate-300/80 whitespace-nowrap truncate">
              {portalSubtitle}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="إغلاق القائمة"
          className="lg:hidden flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation Groups */}
      <nav aria-label="القائمة الرئيسية" className="flex-1 overflow-y-auto px-3 py-5 space-y-5">
        {groups.map((grp, idx) => (
          <div key={grp.title ?? `grp-${idx}`} className="space-y-1">
            {grp.title && (
              <div className="px-3 pb-1 text-[11px] font-semibold text-slate-400">
                {grp.title}
              </div>
            )}
            {grp.items.map((item) => {
              const active = item.id === activeNavId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectNav(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full min-h-[42px] flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#E5A93C] text-[#0F242D] font-bold shadow-sm'
                      : 'text-slate-200 hover:bg-white/8 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className={`shrink-0 ${active ? 'text-[#0F242D]' : 'text-slate-400'}`}>
                      {item.icon}
                    </span>
                    <span className="truncate whitespace-nowrap">{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge !== 0 && item.badge !== '' && (
                    <span
                      className={`font-mono-code text-xs tabular-nums shrink-0 ${
                        active ? 'text-[#0F242D] font-bold' : 'text-[#E5A93C] font-semibold'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}

        {sidebarExtra && (
          <div className="pt-4 border-t border-white/10">
            {sidebarExtra}
          </div>
        )}
      </nav>

      {/* Sidebar User & Logout Footer */}
      <div className="border-t border-white/10 p-4 space-y-3 shrink-0 bg-[#0B1B22]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 font-display text-sm font-bold text-[#E5A93C]">
            {user.name.slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-white truncate">{user.name}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {roleLabel}
              {user.station_name ? ` · ${user.station_name}` : ''}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-white text-[#0F242D] hover:bg-slate-100 px-3 py-2 text-xs font-bold whitespace-nowrap transition-colors cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F5F7F8] dark:bg-[#0B171D] text-[#0F242D] dark:text-slate-100 flex">
      {/* Desktop Docked Sidebar (Right in RTL) */}
      <aside className="hidden lg:block w-[272px] shrink-0 border-l border-slate-200 dark:border-slate-800 print:hidden">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex print:hidden">
          <div className="w-[280px] max-w-[82vw] h-full shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="إغلاق القائمة"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/50 backdrop-blur-[1px]"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Executive Top Bar */}
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F242D]/95 backdrop-blur-md print:hidden">
          <div className="mx-auto flex min-h-[66px] max-w-[1400px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-2.5">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="فتح القائمة"
                className="lg:hidden flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Menu className="h-5 w-5" />
              </button>

              {hasGlobalSearch ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    onSearchSubmit!(searchValue ?? '');
                  }}
                  className="flex items-center gap-2 flex-1 max-w-xl"
                >
                  <div className="relative flex-1 min-w-0">
                    <Search className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={searchValue ?? ''}
                      onChange={(e) => onSearchChange!(e.target.value)}
                      placeholder={searchPlaceholder}
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/90 pr-10 pl-3 text-sm text-[#0F242D] dark:text-white placeholder:text-slate-400 focus:border-[#13313D] dark:focus:border-[#E5A93C] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[42px] rounded-xl bg-[#E5A93C] hover:bg-[#d89c2e] px-5 text-sm font-bold text-[#0F242D] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    بحث
                  </button>
                </form>
              ) : (
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {portalSubtitle}
                  </div>
                  <div className="font-display text-base font-bold text-[#0F242D] dark:text-white truncate">
                    {pageTitle}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {onToggleNightMode && (
                <button
                  type="button"
                  onClick={onToggleNightMode}
                  className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#0F242D] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {nightMode ? <Sun className="h-4 w-4 text-[#E5A93C]" /> : <Moon className="h-4 w-4 text-slate-600 dark:text-slate-300" />}
                  <span className="hidden sm:inline">{nightMode ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className={`flex-1 mx-auto w-full max-w-[1400px] px-4 sm:px-6 lg:px-8 py-6 space-y-6 ${mobileBottomNav ? 'pb-24 md:pb-8' : ''}`}>
          {/* Contextual Page Hero Row */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-[#0F242D] dark:text-white leading-tight">
                {pageTitle}
              </h1>
              {pageDescription && (
                <p className="text-sm text-slate-500 dark:text-slate-400 max-w-3xl">
                  {pageDescription}
                </p>
              )}
            </div>
            {headerActions && (
              <div className="flex flex-wrap items-center gap-2.5 shrink-0 print:hidden">{headerActions}</div>
            )}
          </div>

          {children}
        </main>
      </div>

      {mobileBottomNav}
    </div>
  );
}
