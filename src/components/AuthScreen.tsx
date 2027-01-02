import React, { useState } from 'react';
import { ShieldCheck, Fuel, UserPlus, LogIn, LockKeyhole } from 'lucide-react';
import { apiRequest, ApiError, setAuthToken } from '../api';
import type { AuthUser } from '../types';

interface AuthScreenProps {
  needsAdminBootstrap: boolean;
  hasEnvPasscode: boolean;
  onAuthenticated: (user: AuthUser) => void;
}

export function AuthScreen({ needsAdminBootstrap, hasEnvPasscode, onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'bootstrap'>(needsAdminBootstrap ? 'bootstrap' : 'login');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'bootstrap') {
        const res = await apiRequest<{ ok: true; token: string; user: AuthUser }>('/api/v1/auth/bootstrap-admin', {
          method: 'POST',
          body: { name, phone, password, passcode: hasEnvPasscode ? passcode : undefined },
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'register') {
        const res = await apiRequest<{ ok: true; token: string; user: AuthUser }>('/api/v1/auth/register', {
          method: 'POST',
          body: { name, phone, password },
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiRequest<{ ok: true; token: string; user: AuthUser }>('/api/v1/auth/login', {
          method: 'POST',
          body: { phone, password },
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('تعذر إتمام الطلب، تحقق من الاتصال.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8F9] flex flex-col justify-center py-8 px-4">
      <div className="mx-auto w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Info & Trust Column */}
        <div className="lg:col-span-6 rounded-3xl bg-[#13313D] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-3 mb-8">
              <img
                src="/ypc-logo.png"
                alt="شركة النفط اليمنية"
                className="h-12 w-12 shrink-0 rounded-xl bg-white object-contain p-0.5 shadow-sm"
              />
              <div>
                <div className="font-display text-xl font-bold tracking-tight text-white">شركة النفط اليمنية</div>
                <div className="text-xs text-[#E5A93C] font-medium">نظام تنظيم طوابير الوقود</div>
              </div>
            </div>

            <h1 className="font-display text-3xl lg:text-4xl font-bold leading-snug text-balance mb-4">
              انتظر بأمان بعيداً عن المحطة، ولا تتحرك إلا عند نداء دفعتك.
            </h1>
            <p className="text-slate-300 text-base leading-relaxed mb-8">
              ينقل نظام شركة النفط اليمنية الطابور من الشارع إلى هاتفك عبر دفعات زمنية صغيرة، مع ربط كل حجز برقم اللوحة وتحقق فوري عند المحطة لمنع الازدحام والواسطة.
            </p>

            <div className="space-y-4 border-t border-white/10 pt-6 text-sm text-slate-200">
              <div className="flex items-start gap-3">
                <ShieldCheck className="h-5 w-5 text-[#E5A93C] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">خصوصية وأمان ميداني</div>
                  <div className="text-slate-300 text-xs mt-0.5">لا يجمع النظام موقعك الجغرافي ولا يعرض كميات المخزون أو أعداد المنتظرين علناً.</div>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Fuel className="h-5 w-5 text-[#E5A93C] shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">عدالة قابلة للتحقق</div>
                  <div className="text-slate-300 text-xs mt-0.5">حجز نشط واحد لكل لوحة وحساب، مساران منفصلان للسيارات والدراجات، ولا أولوية مدفوعة.</div>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-white/10 text-xs text-slate-400">
            سائقون · موظفو المحطات · إدارة النظام
          </div>
        </div>

        {/* Auth Form Column */}
        <div className="lg:col-span-6 rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 flex flex-col justify-center">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl mb-6">
            {needsAdminBootstrap && (
              <button
                type="button"
                onClick={() => { setMode('bootstrap'); setError(null); }}
                className={`flex-1 min-h-[44px] px-3 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                  mode === 'bootstrap' ? 'bg-white text-[#0F242D] shadow-sm' : 'text-slate-600 hover:text-[#0F242D]'
                }`}
              >
                تأسيس الإدارة
              </button>
            )}
            <button
              type="button"
              onClick={() => { setMode('login'); setError(null); }}
              className={`flex-1 min-h-[44px] px-3 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                mode === 'login' ? 'bg-white text-[#0F242D] shadow-sm' : 'text-slate-600 hover:text-[#0F242D]'
              }`}
            >
              تسجيل الدخول
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(null); }}
              className={`flex-1 min-h-[44px] px-3 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-colors ${
                mode === 'register' ? 'bg-white text-[#0F242D] shadow-sm' : 'text-slate-600 hover:text-[#0F242D]'
              }`}
            >
              تسجيل سائق جديد
            </button>
          </div>

          {mode === 'bootstrap' && (
            <div className="mb-5 rounded-2xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-950">
              <div className="font-semibold flex items-center gap-2">
                <LockKeyhole className="h-4 w-4 text-amber-700" />
                الخطوة الأولى: تأسيس حساب إدارة النظام
              </div>
              <p className="text-xs text-amber-900 mt-1">
                لم يُنشأ حساب الإدارة بعد. أدخل بيانات صاحب المشروع لفتح لوحة الإدارة وإضافة موظفي المحطات والحصص.
              </p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {(mode === 'register' || mode === 'bootstrap') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">الاسم الكامل</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: أحمد محمد الصباحي"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#13313D] focus:outline-none focus:ring-2 focus:ring-[#13313D]/15"
                />
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">رقم الهاتف</label>
              <input
                type="tel"
                required
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="77xxxxxxx"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-right font-mono-code focus:border-[#13313D] focus:outline-none focus:ring-2 focus:ring-[#13313D]/15"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">كلمة المرور</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="6 أحرف على الأقل"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#13313D] focus:outline-none focus:ring-2 focus:ring-[#13313D]/15"
              />
            </div>

            {mode === 'bootstrap' && hasEnvPasscode && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">رمز التأسيس (ADMIN_PASSCODE)</label>
                <input
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#13313D] focus:outline-none focus:ring-2 focus:ring-[#13313D]/15"
                />
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-800">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[48px] rounded-xl bg-[#13313D] hover:bg-[#0D232C] disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {mode === 'bootstrap' ? (
                <>
                  <LockKeyhole className="h-4 w-4" />
                  {loading ? 'جاري التأسيس...' : 'إنشاء حساب الإدارة والبدء'}
                </>
              ) : mode === 'register' ? (
                <>
                  <UserPlus className="h-4 w-4" />
                  {loading ? 'جاري التسجيل...' : 'إنشاء حساب سائق'}
                </>
              ) : (
                <>
                  <LogIn className="h-4 w-4" />
                  {loading ? 'جاري الدخول...' : 'دخول إلى الحساب'}
                </>
              )}
            </button>
          </form>

          <p className="mt-5 text-xs text-slate-500 leading-relaxed text-center">
            {mode === 'login'
              ? 'حسابات موظفي ومديري المحطات تُنشأ من لوحة الإدارة لضمان عدم انتحال صفة المحطات.'
              : mode === 'register'
              ? 'بعد التسجيل يمكنك إضافة مركبتك (سيارة أو دراجة) وحجز دورك فوراً.'
              : 'هذا النموذج يظهر مرة واحدة فقط عند التشغيل الأول.'}
          </p>
        </div>
      </div>
    </div>
  );
}
