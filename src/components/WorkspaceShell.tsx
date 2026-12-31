import React, { useState } from 'react';
import { LogOut, Menu, Moon, Sun, X } from 'lucide-react';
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
  children: React.ReactNode;
}

export function WorkspaceShell({
  user,
  roleLabel,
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
  children,
}: WorkspaceShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Group items by optional group label while preserving order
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

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0F242D] text-slate-100 select-none">
      {/* Brand Header */}
      <div className="flex h-16 items-center justify-between gap-3 border-b border-white/10 px-5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#E5A93C] font-display text-base font-bold text-[#0F242D]">
            د
          </div>
          <div className="min-w-0">
            <div className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap truncate">
              نظام دورك
            </div>
            <div className="text-[11px] text-slate-400 whitespace-nowrap truncate">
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
      <nav aria-label="القائمة الرئيسية" className="flex-1 overflow-y-auto px-3 py-5 space-y-6">
        {groups.map((grp, idx) => (
          <div key={grp.title ?? `grp-${idx}`} className="space-y-1">
            {grp.title && (
              <div className="px-3 pb-1.5 text-[11px] font-semibold text-slate-400/90">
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
                      ? 'bg-[#E5A93C] text-[#0F242D] font-bold'
                      : 'text-slate-300 hover:bg-white/8 hover:text-white'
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

      {/* Sidebar User & Utilities Footer */}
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

        <div className="flex items-center gap-2">
          {onToggleNightMode && (
            <button
              type="button"
              onClick={onToggleNightMode}
              className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap cursor-pointer"
            >
              {nightMode ? <Sun className="h-3.5 w-3.5 text-[#E5A93C]" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{nightMode ? 'النهاري' : 'الليلي'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-red-500/20 hover:border-red-400/40 hover:text-red-200 whitespace-nowrap cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>خروج</span>
          </button>
        </div>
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
        {/* Clean Contextual Top Workspace Header */}
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F242D]/95 backdrop-blur-md print:hidden">
          <div className="mx-auto flex min-h-[64px] max-w-[1400px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 py-2.5">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="فتح القائمة"
                className="lg:hidden flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  <span>{portalSubtitle}</span>
                  <span aria-hidden="true">/</span>
                  <span className="font-medium text-[#13313D] dark:text-[#E5A93C] truncate">{pageTitle}</span>
                </div>
                <h1 className="font-display text-lg sm:text-xl font-bold text-[#0F242D] dark:text-white truncate">
                  {pageTitle}
                </h1>
              </div>
            </div>

            {headerActions && (
              <div className="flex items-center gap-2.5 shrink-0">{headerActions}</div>
            )}
          </div>
          {pageDescription && (
            <div className="border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-[#0C1D24] px-4 sm:px-6 lg:px-8 py-2">
              <p className="mx-auto max-w-[1400px] text-xs text-slate-600 dark:text-slate-300">
                {pageDescription}
              </p>
            </div>
          )}
        </header>

        {/* Main Viewport */}
        <main className={`flex-1 mx-auto w-full max-w-[1400px] px-4 sm:px-6 lg:px-8 py-6 ${mobileBottomNav ? 'pb-24 md:pb-8' : ''}`}>
          {children}
        </main>
      </div>

      {mobileBottomNav}
    </div>
  );
}
