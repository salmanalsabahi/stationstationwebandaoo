import React, { useEffect, useMemo, useState } from 'react';
import { Download, Smartphone, X, ExternalLink, ArrowRight, CheckCircle2, Sparkles } from 'lucide-react';
import { apiRequest } from '../api';
import type { MobileAppConfig } from '../types';

const DISMISS_STORAGE_KEY = 'dawrak_web_app_banner_dismissed';

export function usePublicAppConfig() {
  const [config, setConfig] = useState<MobileAppConfig | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    apiRequest<{ ok: true; config: MobileAppConfig }>('/api/v1/app-config')
      .then((res) => {
        if (active) {
          setConfig(res.config);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { config, loading };
}

function getBestDownloadUrl(config: MobileAppConfig): { url: string; label: string } | null {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  const isIOS = /iphone|ipad|ipod/.test(ua);

  if (isIOS && config.appStoreUrl) {
    return { url: config.appStoreUrl, label: 'تنزيل من App Store' };
  }
  if (config.apkUrl) {
    return { url: config.apkUrl, label: 'تنزيل تطبيق الأندرويد (APK)' };
  }
  if (config.googlePlayUrl) {
    return { url: config.googlePlayUrl, label: 'تنزيل من Google Play' };
  }
  if (config.appStoreUrl) {
    return { url: config.appStoreUrl, label: 'تنزيل من App Store' };
  }
  if (config.huaweiUrl) {
    return { url: config.huaweiUrl, label: 'تنزيل من AppGallery' };
  }
  return null;
}

export function AppDownloadBanner({ config }: { config: MobileAppConfig | null }) {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(DISMISS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const bestTarget = useMemo(() => (config ? getBestDownloadUrl(config) : null), [config]);

  if (!config || !config.webBannerEnabled || !bestTarget || dismissed) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed bottom-4 inset-x-4 z-50 mx-auto max-w-2xl rounded-2xl border border-[#D9922B]/50 bg-[#0F242D]/95 text-white shadow-2xl backdrop-blur-md p-3.5 sm:p-4"
    >
      <div className="flex items-center gap-3">
        <img
          src="/ypc-logo.png"
          alt={config.companyName || 'شركة النفط اليمنية'}
          className="h-11 w-11 shrink-0 rounded-xl bg-white object-contain p-0.5"
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-sm font-bold text-white">
              تطبيق {config.companyName || 'شركة النفط اليمنية'} للجوال
            </span>
            <span className="font-mono-code text-[11px] font-semibold text-[#E5A93C] tabular-nums">
              v{config.latestVersion}
            </span>
          </div>
          <p className="text-xs text-slate-300 mt-0.5 line-clamp-2">
            نزّل التطبيق على هاتفك لاستقبال إشعارات نداء الدور الفورية وعرض تذكرة QR بدون انقطاع.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={bestTarget.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#D9922B] hover:bg-[#c58222] px-3.5 py-2.5 text-xs font-bold text-[#0F242D] transition-colors whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            <span>تنزيل التطبيق</span>
          </a>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="إغلاق إشعار تنزيل التطبيق"
            className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function AppDownloadPage({
  config,
  loading,
  onBackToLogin,
}: {
  config: MobileAppConfig | null;
  loading: boolean;
  onBackToLogin: () => void;
}) {
  const hasAnyLink = Boolean(
    config && (config.apkUrl || config.googlePlayUrl || config.appStoreUrl || config.huaweiUrl)
  );

  return (
    <div dir="rtl" className="min-h-screen bg-[#F5F7F8] dark:bg-[#0B171D] flex flex-col justify-center py-10 px-4">
      <div className="mx-auto w-full max-w-xl">
        <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] shadow-xl overflow-hidden">
          <div className="bg-gradient-to-bl from-[#13313D] to-[#0B1E26] p-7 text-white">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <img
                  src="/ypc-logo.png"
                  alt={config?.companyName || 'شركة النفط اليمنية'}
                  className="h-12 w-12 shrink-0 rounded-2xl bg-white object-contain p-1 shadow-sm"
                />
                <div>
                  <h1 className="font-display text-2xl font-bold">
                    تنزيل تطبيق {config?.companyName || 'شركة النفط اليمنية'}
                  </h1>
                  <p className="text-xs text-slate-300 mt-0.5">النسخة الرسمية للسائقين وطاقم المحطات</p>
                </div>
              </div>
              {config && (
                <div className="rounded-xl border border-[#E5A93C]/40 bg-[#E5A93C]/15 px-3 py-1.5 text-center">
                  <div className="text-[10px] text-amber-200">أحدث إصدار</div>
                  <div className="font-mono-code text-sm font-bold text-[#E5A93C] tabular-nums">
                    v{config.latestVersion}
                  </div>
                </div>
              )}
            </div>
            <p className="text-sm text-slate-200 mt-5 leading-relaxed">
              احجز دورك في المحطة، تابع إشعارات «تحرك الآن» الفورية على هاتفك، واحتفظ بتذكرة QR للتحقق السريع عند المضخة.
            </p>
          </div>

          <div className="p-6 space-y-5">
            {loading ? (
              <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                جاري تحميل روابط التنزيل...
              </div>
            ) : !hasAnyLink ? (
              <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-5 text-center text-sm text-amber-900 dark:text-amber-200">
                لم يتم نشر رابط تنزيل التطبيق بعد من لوحة الإدارة. يمكنك استخدام منصة الويب حالياً أو التواصل مع الدعم.
              </div>
            ) : (
              <div className="space-y-3">
                {config?.apkUrl && (
                  <a
                    href={config.apkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 w-full rounded-2xl bg-[#0D6E6E] hover:bg-[#095959] text-white px-5 py-4 transition-colors shadow-sm"
                  >
                    <div className="flex items-center gap-3">
                      <Download className="h-5 w-5 text-[#E5A93C]" />
                      <div>
                        <div className="font-bold text-sm">تحميل مباشر للأندرويد (APK)</div>
                        <div className="text-xs text-teal-100">تثبيت مباشر وسريع على هواتف أندرويد</div>
                      </div>
                    </div>
                    <ExternalLink className="h-4 w-4 opacity-80" />
                  </a>
                )}

                {config?.googlePlayUrl && (
                  <a
                    href={config.googlePlayUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0F242D] dark:text-white px-5 py-3.5 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <Smartphone className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                      <div>
                        <div className="font-bold text-sm">متجر Google Play</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">لأجهزة أندرويد</div>
                      </div>
                    </div>
                    <ExternalLink className="h-4 w-4 text-slate-400" />
                  </a>
                )}

                {config?.appStoreUrl && (
                  <a
                    href={config.appStoreUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0F242D] dark:text-white px-5 py-3.5 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <Smartphone className="h-5 w-5 text-sky-600 dark:text-sky-400" />
                      <div>
                        <div className="font-bold text-sm">متجر App Store</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">لأجهزة آيفون iOS</div>
                      </div>
                    </div>
                    <ExternalLink className="h-4 w-4 text-slate-400" />
                  </a>
                )}

                {config?.huaweiUrl && (
                  <a
                    href={config.huaweiUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0F242D] dark:text-white px-5 py-3.5 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <Smartphone className="h-5 w-5 text-red-600 dark:text-red-400" />
                      <div>
                        <div className="font-bold text-sm">متجر Huawei AppGallery</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">لأجهزة هواوي</div>
                      </div>
                    </div>
                    <ExternalLink className="h-4 w-4 text-slate-400" />
                  </a>
                )}
              </div>
            )}

            {config?.releaseNotes && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#0D6E6E] dark:text-[#E5A93C]">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>ملاحظات الإصدار ({config.latestVersion})</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {config.releaseNotes}
                </p>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>اتصال مباشر ومشفّر مع نظام {config?.companyName || 'شركة النفط اليمنية'}</span>
              </div>
              <button
                type="button"
                onClick={onBackToLogin}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D6E6E] dark:text-[#E5A93C] hover:underline cursor-pointer"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span>الدخول عبر الويب</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
