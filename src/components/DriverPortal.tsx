import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Car,
  CheckCircle2,
  Clock,
  Fuel,
  History,
  LogOut,
  MapPin,
  MessageSquareWarning,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sun,
  Trash2,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  apiRequest,
  ApiError,
  generateIdempotencyKey,
  loadOfflineBookingReceipt,
  saveOfflineBookingReceipt,
} from '../api';
import type {
  AppNotification,
  AuthUser,
  BookingDetail,
  Complaint,
  PublicBookingRules,
  PublicStation,
  Vehicle,
} from '../types';
import { QrDisplay } from './QrDisplay';

interface DriverPortalProps {
  user: AuthUser;
  nightMode?: boolean;
  onToggleNightMode?: () => void;
  onLogout?: () => void;
}

const STATUS_META: Record<
  string,
  { headline: string; sub: string; bg: string; border: string; text: string }
> = {
  waiting: {
    headline: 'لا تتحرك الآن — انتظر نداء دفعتك',
    sub: 'حجزك مثبت. ابقَ بعيداً عن المحطة حتى تصلك رسالة «تحرك الآن».',
    bg: 'bg-[#13313D]',
    border: 'border-[#13313D]',
    text: 'text-white',
  },
  waitlisted: {
    headline: 'أنت في قائمة الانتظار',
    sub: 'الدفعات مكتملة حالياً؛ ستُرقّى تلقائياً ويصلك إشعار فور تحرر مقعد.',
    bg: 'bg-amber-900',
    border: 'border-amber-900',
    text: 'text-white',
  },
  called: {
    headline: 'تحرك الآن — حان دور دفعتك',
    sub: 'توجه إلى المحطة وأبرز رمز QR ورقم اللوحة للموظف ضمن مدة السماح.',
    bg: 'bg-emerald-700',
    border: 'border-emerald-700',
    text: 'text-white',
  },
  arrived: {
    headline: 'تم التحقق عند المحطة — جاري التعبئة',
    sub: 'طابق الموظف رمزك ولوحتك. سيتم تسجيل الكمية وإغلاق الحجز بعد التعبئة.',
    bg: 'bg-sky-800',
    border: 'border-sky-800',
    text: 'text-white',
  },
};

export function DriverPortal({ user, nightMode, onToggleNightMode, onLogout }: DriverPortalProps) {
  const [tab, setTab] = useState<'my_booking' | 'stations' | 'vehicles' | 'history'>('my_booking');
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [stations, setStations] = useState<PublicStation[]>([]);
  const [rules, setRules] = useState<PublicBookingRules | null>(null);
  const [activeBooking, setActiveBooking] = useState<BookingDetail | null>(null);
  const [history, setHistory] = useState<BookingDetail[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [complaints, setComplaints] = useState<Complaint[]>([]);

  const [selectedVehicleId, setSelectedVehicleId] = useState<number | ''>('');
  const [pendingStationId, setPendingStationId] = useState<number | null>(null);
  const [isOfflineCache, setIsOfflineCache] = useState(false);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Add vehicle form
  const [vType, setVType] = useState<'car' | 'motorcycle'>('car');
  const [vPlate, setVPlate] = useState('');
  const [vFuel, setVFuel] = useState<'petrol' | 'diesel'>('petrol');

  // Complaint form
  const [compMessage, setCompMessage] = useState('');
  const [compStationId, setCompStationId] = useState<string>('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [vRes, sRes, abRes, hRes, nRes, cRes] = await Promise.all([
        apiRequest<{ ok: true; vehicles: Vehicle[] }>('/api/v1/vehicles'),
        apiRequest<{ ok: true; stations: PublicStation[]; rules?: PublicBookingRules }>('/api/v1/stations'),
        apiRequest<{ ok: true; booking: BookingDetail | null }>('/api/v1/bookings/active'),
        apiRequest<{ ok: true; bookings: BookingDetail[] }>('/api/v1/bookings'),
        apiRequest<{ ok: true; notifications: AppNotification[]; unreadCount: number }>('/api/v1/notifications'),
        apiRequest<{ ok: true; complaints: Complaint[] }>('/api/v1/complaints'),
      ]);
      setVehicles(vRes.vehicles);
      if (vRes.vehicles.length > 0 && !selectedVehicleId) {
        setSelectedVehicleId(vRes.vehicles[0].id);
      }
      setStations(sRes.stations);
      if (sRes.rules) {
        setRules(sRes.rules);
      }
      setActiveBooking(abRes.booking);
      saveOfflineBookingReceipt(abRes.booking);
      setHistory(hRes.bookings);
      setNotifications(nRes.notifications);
      setUnreadCount(nRes.unreadCount);
      setComplaints(cRes.complaints);
      setIsOfflineCache(false);
      setOfflineSavedAt(null);
    } catch {
      const cached = loadOfflineBookingReceipt();
      if (cached) {
        setActiveBooking(cached.booking);
        setIsOfflineCache(true);
        setOfflineSavedAt(cached.savedAt);
      }
    } finally {
      setLoading(false);
    }
  }, [selectedVehicleId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    setActionMsg(null);
  }, [tab]);

  useEffect(() => {
    if (!actionMsg || actionMsg.type !== 'ok') return;
    const timer = window.setTimeout(() => setActionMsg(null), 6000);
    return () => window.clearTimeout(timer);
  }, [actionMsg]);

  const handleBook = async (stationId: number) => {
    setActionMsg(null);
    const vehicleId = Number(selectedVehicleId || vehicles[0]?.id);
    if (!vehicleId) {
      setActionMsg({ type: 'err', text: 'يرجى إضافة مركبة (سيارة أو دراجة) أولاً قبل الحجز.' });
      setTab('vehicles');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: true; message: string; booking: BookingDetail }>('/api/v1/bookings', {
        method: 'POST',
        body: { stationId, vehicleId },
        idempotencyKey: generateIdempotencyKey(),
      });
      setActiveBooking(res.booking);
      saveOfflineBookingReceipt(res.booking);
      setPendingStationId(null);
      setActionMsg({ type: 'ok', text: res.message });
      setTab('my_booking');
      await loadAll();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'تعذر إرسال الحجز، تحقق من الاتصال.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelBooking = async (bookingId: number) => {
    setActionMsg(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: true; message: string }>(`/api/v1/bookings/${bookingId}/cancel`, {
        method: 'POST',
      });
      setActionMsg({ type: 'ok', text: res.message });
      saveOfflineBookingReceipt(null);
      await loadAll();
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'تعذر إلغاء الحجز.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionMsg(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: true; vehicle: Vehicle }>('/api/v1/vehicles', {
        method: 'POST',
        body: { type: vType, plateNumber: vPlate, fuelType: vFuel },
      });
      setVPlate('');
      setSelectedVehicleId(res.vehicle.id);
      setActionMsg({ type: 'ok', text: `تمت إضافة المركبة (${res.vehicle.plate_number}) بنجاح.` });
      await loadAll();
    } catch (err) {
      setActionMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إضافة المركبة.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteVehicle = async (id: number) => {
    setActionMsg(null);
    try {
      await apiRequest(`/api/v1/vehicles/${id}`, { method: 'DELETE' });
      await loadAll();
    } catch (err) {
      setActionMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر حذف المركبة.' });
    }
  };

  const handleSubmitComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionMsg(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ ok: true; message: string }>('/api/v1/complaints', {
        method: 'POST',
        body: {
          stationId: compStationId ? Number(compStationId) : activeBooking?.station_id ?? null,
          bookingId: activeBooking?.id ?? null,
          message: compMessage,
        },
      });
      setCompMessage('');
      setActionMsg({ type: 'ok', text: res.message });
      await loadAll();
    } catch (err) {
      setActionMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إرسال الشكوى.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkNotificationsRead = async () => {
    await apiRequest('/api/v1/notifications/read-all', { method: 'POST' }).catch(() => {});
    setUnreadCount(0);
    setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at || new Date().toISOString() })));
  };

  const selectedVehicle = vehicles.find((v) => v.id === Number(selectedVehicleId)) || vehicles[0] || null;
  const activeMeta = activeBooking ? STATUS_META[activeBooking.status] : null;
  const isEmergencyPaused =
    activeBooking && (activeBooking.allocation_status === 'emergency_stopped' || activeBooking.allocation_status === 'paused');

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-24 pt-6 md:pb-10">
      {/* Desktop Segmented Navigation & Refresh */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="hidden md:flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-1">
          <button
            type="button"
            onClick={() => setTab('my_booking')}
            className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'my_booking'
                ? 'bg-white dark:bg-[#102630] text-[#0F242D] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#0F242D] dark:hover:text-white'
            }`}
          >
            حجزي الحالي
          </button>
          <button
            type="button"
            onClick={() => setTab('stations')}
            className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'stations'
                ? 'bg-white dark:bg-[#102630] text-[#0F242D] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#0F242D] dark:hover:text-white'
            }`}
          >
            المحطات المتاحة
          </button>
          <button
            type="button"
            onClick={() => setTab('vehicles')}
            className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'vehicles'
                ? 'bg-white dark:bg-[#102630] text-[#0F242D] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#0F242D] dark:hover:text-white'
            }`}
          >
            مركباتي ({vehicles.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('history');
              if (unreadCount > 0) handleMarkNotificationsRead();
            }}
            className={`min-h-[40px] rounded-lg px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'history'
                ? 'bg-white dark:bg-[#102630] text-[#0F242D] dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-[#0F242D] dark:hover:text-white'
            }`}
          >
            الإشعارات والسجل {unreadCount > 0 ? `(${unreadCount})` : ''}
          </button>
        </div>

        <div className="flex items-center gap-3 mr-auto md:mr-0">
          {user.status === 'restricted' && user.restricted_until && (
            <div className="text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2">
              حجزك مقيد مؤقتاً حتى {new Date(user.restricted_until).toLocaleDateString('ar-YE')}
            </div>
          )}
          <button
            type="button"
            onClick={loadAll}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#102630] px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث الحالة
          </button>
          {onToggleNightMode && (
            <button
              type="button"
              onClick={onToggleNightMode}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#102630] px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              {nightMode ? <Sun className="h-4 w-4 text-[#E5A93C]" /> : <Moon className="h-4 w-4" />}
            </button>
          )}
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              خروج
            </button>
          )}
        </div>
      </div>

      {isOfflineCache && (
        <div className="mb-5 flex items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <WifiOff className="h-5 w-5 text-amber-700 shrink-0" />
          <div>
            <div className="font-semibold">لا يوجد اتصال بالسيرفر — وضع العرض المحلي</div>
            <div className="text-xs text-amber-900 mt-0.5">
              يُعرض رمز QR والحجز المحفوظ محلياً بتاريخ{' '}
              {offlineSavedAt ? new Date(offlineSavedAt).toLocaleTimeString('ar-YE') : ''}. قد تكون حالة النداء غير محدثة.
            </div>
          </div>
        </div>
      )}

      {actionMsg && (
        <div
          role="status"
          className={`mb-5 rounded-2xl border p-4 text-sm font-medium flex items-center justify-between gap-3 ${
            actionMsg.type === 'ok'
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-900 dark:text-red-200'
          }`}
        >
          <span>{actionMsg.text}</span>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            className="text-xs font-semibold opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* 3-Step Driver Journey Guide (Always Clear & Simple) */}
      <div className="mb-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-4">
        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-3">
          مسارك في 3 خطوات بسيطة
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => setTab('vehicles')}
            className={`min-h-[54px] flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-right transition-colors cursor-pointer ${
              vehicles.length > 0
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20'
                : tab === 'vehicles'
                ? 'border-[#13313D] dark:border-[#D9922B] bg-slate-50 dark:bg-slate-900'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
            }`}
          >
            <span className="font-mono-code text-sm font-bold text-[#13313D] dark:text-[#E5A93C] shrink-0">01.</span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#0F242D] dark:text-white flex items-center gap-1.5">
                أضف لوحتك
                {vehicles.length > 0 && <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {vehicles.length > 0 ? `${vehicles.length} مركبة مسجلة` : 'سجّل السيارة أو الدراجة'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTab('stations')}
            className={`min-h-[54px] flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-right transition-colors cursor-pointer ${
              activeBooking
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20'
                : tab === 'stations'
                ? 'border-[#13313D] dark:border-[#D9922B] bg-slate-50 dark:bg-slate-900'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
            }`}
          >
            <span className="font-mono-code text-sm font-bold text-[#13313D] dark:text-[#E5A93C] shrink-0">02.</span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#0F242D] dark:text-white flex items-center gap-1.5">
                احجز محطة
                {activeBooking && <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {activeBooking ? activeBooking.station_name : 'اختر محطة واعرف القواعد'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTab('my_booking')}
            className={`min-h-[54px] flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-right transition-colors cursor-pointer ${
              activeBooking?.status === 'called' || activeBooking?.status === 'arrived'
                ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40'
                : tab === 'my_booking'
                ? 'border-[#13313D] dark:border-[#D9922B] bg-slate-50 dark:bg-slate-900'
                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
            }`}
          >
            <span className="font-mono-code text-sm font-bold text-[#13313D] dark:text-[#E5A93C] shrink-0">03.</span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#0F242D] dark:text-white">
                انتظر رسالة «تحرك الآن»
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {activeBooking
                  ? activeBooking.status === 'called'
                    ? 'حان دورك — توجّه للمحطة الآن'
                    : activeBooking.status === 'arrived'
                    ? 'تم التحقق عند المحطة'
                    : 'ابقَ بعيداً حتى نداء دفعتك'
                  : 'تظهر حالة دورك هنا لحظياً'}
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* TAB 1: MY ACTIVE BOOKING */}
      {tab === 'my_booking' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-5">
            {activeBooking ? (
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] overflow-hidden">
                {/* One-Glance Status Banner */}
                <div
                  className={`p-6 ${
                    isEmergencyPaused
                      ? 'bg-red-700 text-white'
                      : activeMeta?.bg + ' ' + activeMeta?.text
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="text-xs opacity-85 mb-1">
                        {activeBooking.station_name} · {activeBooking.station_city}
                      </div>
                      <h2 className="font-display text-2xl font-bold leading-snug">
                        {activeBooking.allocation_status === 'emergency_stopped'
                          ? 'إيقاف طارئ في المحطة — لا تتحركوا'
                          : activeBooking.allocation_status === 'paused'
                          ? 'المحطة موقوفة مؤقتاً — انتظر الإشعار'
                          : activeMeta?.headline}
                      </h2>
                      <p className="mt-2 text-sm opacity-90">
                        {activeBooking.allocation_status === 'emergency_stopped'
                          ? 'تم تجميد الدفعات فوراً للحفاظ على السلامة. لن تفقد دورك وسيُعلن عن الاستئناف لاحقاً.'
                          : activeMeta?.sub}
                      </p>
                    </div>
                    {activeBooking.status === 'called' && !isEmergencyPaused ? (
                      <CheckCircle2 className="h-9 w-9 shrink-0 text-emerald-200" />
                    ) : isEmergencyPaused ? (
                      <ShieldAlert className="h-9 w-9 shrink-0 text-red-200" />
                    ) : (
                      <Clock className="h-9 w-9 shrink-0 text-amber-300" />
                    )}
                  </div>
                </div>

                {/* Key Metrics & 4-Stage Live Progress */}
                <div className="p-6">
                  {/* Live 4-Stage Booking Progress Bar */}
                  {(() => {
                    const st = activeBooking.status;
                    const stepIndex =
                      st === 'completed'
                        ? 4
                        : st === 'arrived'
                        ? 3
                        : st === 'called'
                        ? 2
                        : 1;
                    const stages = [
                      {
                        num: '1',
                        title: st === 'waitlisted' ? 'قائمة انتظار' : 'تم الحجز',
                        time: activeBooking.created_at,
                        done: stepIndex >= 1,
                        current: stepIndex === 1,
                      },
                      {
                        num: '2',
                        title: 'نداء الدفعة',
                        time: activeBooking.called_at,
                        done: stepIndex >= 2,
                        current: stepIndex === 2,
                      },
                      {
                        num: '3',
                        title: 'تم التحقق',
                        time: activeBooking.arrived_at,
                        done: stepIndex >= 3,
                        current: stepIndex === 3,
                      },
                      {
                        num: '4',
                        title: 'تمت التعبئة',
                        time: activeBooking.completed_at,
                        done: stepIndex >= 4,
                        current: stepIndex === 4,
                      },
                    ];

                    return (
                      <div className="mb-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4">
                        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-3">
                          <span className="font-semibold text-[#0F242D] dark:text-white">مسار تقدم الحجز لحظياً</span>
                          {activeBooking.grace_ends_at && st === 'called' && (
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                              مهلة الوصول حتى{' '}
                              {new Date(activeBooking.grace_ends_at).toLocaleTimeString('ar-YE', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          {stages.map((s) => (
                            <div
                              key={s.num}
                              className={`rounded-xl border px-3 py-2.5 ${
                                s.current
                                  ? 'border-[#13313D] dark:border-[#D9922B] bg-white dark:bg-[#102630]'
                                  : s.done
                                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30'
                                  : 'border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-900/30 opacity-65'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 text-xs">
                                <span className="font-mono-code font-bold text-slate-400">{s.num}</span>
                                {s.done && (
                                  <CheckCircle2
                                    className={`h-3.5 w-3.5 ${
                                      s.current
                                        ? 'text-[#13313D] dark:text-[#E5A93C]'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  />
                                )}
                              </div>
                              <div className="text-xs font-bold text-[#0F242D] dark:text-white mt-1">{s.title}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                                {s.time
                                  ? new Date(s.time).toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit' })
                                  : 'بانتظار الدور'}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {activeBooking.is_emergency_priority === 1 && (
                    <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-950 dark:text-amber-200">
                      <ShieldAlert className="h-4 w-4 text-[#D9922B] shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold">مسار أولوية الطوارئ الموثقة ({activeBooking.emergency_percent ?? 5}%)</span>
                        <span className="block mt-0.5 opacity-90">
                          تم قبول الحجز ضمن حصة الطوارئ المعلنة والموثقة دون المساس بأدوار السائقين الآخرين.
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 border-b border-slate-100 dark:border-slate-800 pb-5">
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">رقم الدور</div>
                      <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-0.5 tabular-nums">
                        #{activeBooking.queue_number}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {activeBooking.status === 'waitlisted' ? 'ترتيب الانتظار' : 'رقم الدفعة'}
                      </div>
                      <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-0.5 tabular-nums">
                        {activeBooking.status === 'waitlisted'
                          ? `#${activeBooking.waitlist_position ?? '-'}`
                          : activeBooking.is_emergency_priority === 1
                          ? 'مسار طوارئ'
                          : `دفعة ${activeBooking.batch_number ?? '-'}`}
                      </div>
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <div className="text-xs text-slate-500 dark:text-slate-400">الوقت التقريبي</div>
                      <div className="text-base font-semibold text-[#0F242D] dark:text-white mt-1 tabular-nums">
                        {activeBooking.is_emergency_priority === 1
                          ? 'تعبئة فورية ضمن الطوارئ'
                          : activeBooking.scheduled_at
                          ? `حوالي ${new Date(activeBooking.scheduled_at).toLocaleTimeString('ar-YE', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : 'قائمة انتظار'}
                      </div>
                    </div>
                  </div>

                  <div className="py-5 space-y-2 text-sm text-slate-700 dark:text-slate-300 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">المركبة واللوحة</span>
                      <span className="font-mono-code font-semibold text-[#0F242D] dark:text-white">
                        {activeBooking.plate_number} ({activeBooking.vehicle_type === 'car' ? 'سيارة' : 'دراجة'})
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">الوقود والسقف الأقصى</span>
                      <span className="font-semibold text-[#0F242D] dark:text-white tabular-nums">
                        {activeBooking.fuel_type === 'petrol' ? 'بترول' : 'ديزل'} · حتى{' '}
                        {activeBooking.vehicle_type === 'car'
                          ? activeBooking.max_liters_car
                          : activeBooking.max_liters_motorcycle}{' '}
                        لتر
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">عنوان المحطة</span>
                      <span className="text-slate-800 dark:text-slate-200">{activeBooking.station_address || activeBooking.station_area}</span>
                    </div>
                  </div>

                  {['waiting', 'waitlisted', 'called'].includes(activeBooking.status) && (
                    <div className="pt-5 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        إذا تعذر حضورك، ألغِ الحجز لتحرير المقعد لغيرك دون مخالفة.
                      </span>
                      <button
                        type="button"
                        disabled={submitting || isOfflineCache}
                        onClick={() => handleCancelBooking(activeBooking.id)}
                        className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-4 py-2 text-sm font-semibold text-red-800 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="h-4 w-4" />
                        إلغاء حجزي
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-8 text-center">
                <Fuel className="mx-auto h-10 w-10 text-[#13313D] dark:text-[#E5A93C] mb-3" />
                <h2 className="font-display text-xl font-bold text-[#0F242D] dark:text-white">لا يوجد لديك حجز نشط حالياً</h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                  {vehicles.length === 0
                    ? 'أضف مركبتك (سيارة أو دراجة) أولاً برقم اللوحة ثم اختر المحطة المناسبة لحجز دورك.'
                    : 'اختر محطة متاحة لحجز دورك وانتظر بعيداً عن المحطة حتى تصلك رسالة التحرك.'}
                </p>
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  {vehicles.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => setTab('vehicles')}
                      className="min-h-[44px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-6 py-2.5 text-sm font-semibold text-white dark:text-[#0F242D] hover:bg-[#0D232C] cursor-pointer"
                    >
                      إضافة مركبة الآن
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setTab('stations')}
                      className="min-h-[44px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-6 py-2.5 text-sm font-semibold text-white dark:text-[#0F242D] hover:bg-[#0D232C] cursor-pointer"
                    >
                      تصفح المحطات المتاحة
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* QR Code & Quick Notices */}
          <div className="lg:col-span-5 space-y-5">
            {activeBooking ? (
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6">
                <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-1">بطاقة التحقق عند المحطة</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                  محفوظة محلياً للعمل بدون إنترنت. الحجز مرتبط باللوحة ولا يُقبل التحويل لمركبة أخرى.
                </p>
                <QrDisplay
                  qrToken={activeBooking.qr_token}
                  manualCode={activeBooking.manual_code}
                  plateNumber={activeBooking.plate_number}
                  signature={activeBooking.qr_signature}
                />
              </div>
            ) : (
              <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6">
                <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3">قواعد الحجز العادل</h3>
                <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                  <li>· حجز نشط واحد فقط لكل لوحة ولكل حساب في الوقت نفسه.</li>
                  <li>· لا تتحرك نحو المحطة قبل وصول رسالة «تحرك الآن».</li>
                  <li>· يتحقق الموظف من اللوحة فعلياً قبل التعبئة.</li>
                  <li>· تبدأ فترة منع بعد التعبئة لمنع الاحتكار وإعادة البيع.</li>
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: STATIONS */}
      {tab === 'stations' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-[#0F242D] dark:text-white">المركبة المختارة للحجز</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">يظهر فقط نوع الوقود المطابق لمركبتك، دون عرض أرقام المخزون.</div>
            </div>
            {vehicles.length > 0 ? (
              <select
                value={selectedVehicle?.id ?? ''}
                onChange={(e) => {
                  setSelectedVehicleId(Number(e.target.value));
                  setPendingStationId(null);
                }}
                className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-sm font-semibold text-[#0F242D] dark:text-white"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plate_number} — {v.type === 'car' ? 'سيارة' : 'دراجة'} ({v.fuel_type === 'petrol' ? 'بترول' : 'ديزل'})
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={() => setTab('vehicles')}
                className="min-h-[44px] rounded-xl bg-[#D9922B] px-4 py-2 text-sm font-semibold text-[#0F242D] cursor-pointer"
              >
                أضف مركبة أولاً
              </button>
            )}
          </div>

          {/* Transparent Rules Summary Before Booking */}
          {rules && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-[#102630] p-4 sm:p-5">
              <div className="text-xs font-bold text-[#0F242D] dark:text-white mb-3">
                قواعد التعبئة والالتزام قبل تأكيد الحجز
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">السقف الأقصى المسموح</div>
                  <div className="font-mono-code font-bold text-[#0F242D] dark:text-white mt-0.5 tabular-nums">
                    {selectedVehicle
                      ? `حتى ${selectedVehicle.type === 'car' ? rules.maxLitersCar : rules.maxLitersMotorcycle} لتر (${selectedVehicle.type === 'car' ? 'للسيارة' : 'للدراجة'})`
                      : `سيارة ${rules.maxLitersCar} لتر · دراجة ${rules.maxLitersMotorcycle} لتر`}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">مدة السماح للوصول بعد النداء</div>
                  <div className="font-mono-code font-bold text-[#0F242D] dark:text-white mt-0.5 tabular-nums">
                    {rules.gracePeriodMinutes} دقيقة من نداء الدفعة
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">فترة المنع بعد التعبئة</div>
                  <div className="font-mono-code font-bold text-[#0F242D] dark:text-white mt-0.5 tabular-nums">
                    {rules.cooldownHours} ساعة لكل لوحة وحساب
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {stations.map((st) => {
              const matchingFuel = selectedVehicle
                ? st.fuels.find((f) => f.fuelType === selectedVehicle.fuel_type)
                : st.fuels[0];
              const isConfirmingThis = pendingStationId === st.id && Boolean(selectedVehicle) && Boolean(matchingFuel);
              const capLiters =
                selectedVehicle?.type === 'car'
                  ? matchingFuel?.maxLitersCar ?? rules?.maxLitersCar ?? 40
                  : matchingFuel?.maxLitersMotorcycle ?? rules?.maxLitersMotorcycle ?? 12;

              return (
                <div key={st.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 flex flex-col justify-between gap-5">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-slate-400" />
                      <span>{st.city}</span>
                      <span>·</span>
                      <span>{st.area}</span>
                    </div>
                    <h3 className="font-display text-lg font-bold text-[#0F242D] dark:text-white mt-1.5">{st.name}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{st.address}</p>

                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2 text-sm">
                      {st.fuels.length === 0 ? (
                        <div className="text-slate-500 dark:text-slate-400 font-medium">غير متاحة حاليًا</div>
                      ) : (
                        st.fuels.map((f) => (
                          <div key={f.fuelType} className="flex items-center justify-between">
                            <span className="text-slate-600 dark:text-slate-300">{f.fuelType === 'petrol' ? 'بترول' : 'ديزل'}</span>
                            <span
                              className={`font-semibold ${
                                f.publicState === 'الحجز متاح'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : f.publicState === 'اكتملت الدفعة'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-red-700 dark:text-red-400'
                              }`}
                            >
                              {f.publicState}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {isConfirmingThis && selectedVehicle && matchingFuel ? (
                    <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 p-3.5 space-y-3">
                      <div className="text-xs font-bold text-[#0F242D] dark:text-white">
                        مراجعة شروط الحجز قبل التأكيد
                      </div>
                      <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-200 tabular-nums">
                        <li>· اللوحة: <span className="font-mono-code font-bold">{selectedVehicle.plate_number}</span></li>
                        <li>· السقف المسموح: حتى {capLiters} لتر</li>
                        <li>· مهلة الوصول بعد النداء: {rules?.gracePeriodMinutes ?? 20} دقيقة</li>
                        <li>· المنع بعد التعبئة: {rules?.cooldownHours ?? 72} ساعة</li>
                        <li>· ابقَ بعيداً عن المحطة حتى تصلك رسالة «تحرك الآن»</li>
                      </ul>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleBook(st.id)}
                          className="min-h-[44px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] text-white dark:text-[#0F242D] text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {submitting ? 'جاري التأكيد...' : 'تأكيد الحجز الآن'}
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => setPendingStationId(null)}
                          className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                        >
                          تراجع
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={submitting || !selectedVehicle || !matchingFuel || !matchingFuel.canBook || Boolean(activeBooking)}
                      onClick={() => setPendingStationId(st.id)}
                      className="w-full min-h-[46px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] hover:bg-[#0D232C] disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white dark:text-[#0F242D] text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      {activeBooking
                        ? 'لديك حجز نشط حالياً'
                        : !matchingFuel
                        ? 'الوقود غير متاح لمركبتك'
                        : matchingFuel.waitlistOnly
                        ? 'دخول قائمة الانتظار'
                        : matchingFuel.canBook
                        ? 'احجز دوري'
                        : matchingFuel.publicState}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: VEHICLES */}
      {tab === 'vehicles' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6">
            <h3 className="font-display text-lg font-bold text-[#0F242D] dark:text-white mb-4">إضافة مركبة جديدة</h3>
            <form onSubmit={handleAddVehicle} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">نوع المركبة</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setVType('car')}
                    className={`min-h-[44px] rounded-xl border text-sm font-semibold cursor-pointer ${
                      vType === 'car'
                        ? 'border-[#13313D] bg-[#13313D] text-white dark:border-[#D9922B] dark:bg-[#D9922B] dark:text-[#0F242D]'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    سيارة
                  </button>
                  <button
                    type="button"
                    onClick={() => setVType('motorcycle')}
                    className={`min-h-[44px] rounded-xl border text-sm font-semibold cursor-pointer ${
                      vType === 'motorcycle'
                        ? 'border-[#13313D] bg-[#13313D] text-white dark:border-[#D9922B] dark:bg-[#D9922B] dark:text-[#0F242D]'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    دراجة نارية
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">رقم اللوحة</label>
                <input
                  type="text"
                  required
                  value={vPlate}
                  onChange={(e) => setVPlate(e.target.value)}
                  placeholder="مثال: أ ب ج 4821"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 py-2 text-sm font-mono-code focus:border-[#13313D] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">نوع الوقود</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setVFuel('petrol')}
                    className={`min-h-[44px] rounded-xl border text-sm font-semibold cursor-pointer ${
                      vFuel === 'petrol'
                        ? 'border-[#D9922B] bg-[#D9922B] text-[#0F242D]'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    بترول
                  </button>
                  <button
                    type="button"
                    onClick={() => setVFuel('diesel')}
                    className={`min-h-[44px] rounded-xl border text-sm font-semibold cursor-pointer ${
                      vFuel === 'diesel'
                        ? 'border-[#D9922B] bg-[#D9922B] text-[#0F242D]'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    ديزل
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] text-white dark:text-[#0F242D] text-sm font-semibold hover:bg-[#0D232C] cursor-pointer"
              >
                حفظ المركبة
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 space-y-3">
            <h3 className="font-display text-lg font-bold text-[#0F242D] dark:text-white">المركبات المسجلة</h3>
            {vehicles.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 text-sm text-slate-500 dark:text-slate-400">
                لا توجد مركبات مسجلة بعد.
              </div>
            ) : (
              vehicles.map((v) => {
                const inCooldown = v.cooldown_until && new Date(v.cooldown_until).getTime() > Date.now();
                return (
                  <div
                    key={v.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-4 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="h-11 w-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#13313D] dark:text-[#E5A93C] flex items-center justify-center shrink-0">
                        <Car className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white">{v.plate_number}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {v.type === 'car' ? 'سيارة' : 'دراجة نارية'} · {v.fuel_type === 'petrol' ? 'بترول' : 'ديزل'}
                          {v.priority_flag === 1 ? ' · أولوية طوارئ موثقة' : ''}
                        </div>
                        {inCooldown && (
                          <div className="text-xs text-amber-700 dark:text-amber-400 font-medium mt-1">
                            فترة منع بعد التعبئة حتى {new Date(v.cooldown_until!).toLocaleString('ar-YE')}
                          </div>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteVehicle(v.id)}
                      aria-label="حذف المركبة"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 4: NOTIFICATIONS, HISTORY & COMPLAINTS */}
      {tab === 'history' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 space-y-6">
            {/* Notifications */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white">الإشعارات</h3>
                {notifications.length > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkNotificationsRead}
                    className="text-xs font-semibold text-[#13313D] dark:text-[#E5A93C] hover:underline cursor-pointer"
                  >
                    تعليم الكل كمقروء
                  </button>
                )}
              </div>
              {notifications.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">لا توجد إشعارات بعد.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
                  {notifications.map((n) => (
                    <div key={n.id} className="py-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#0F242D] dark:text-white">{n.title}</span>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {new Date(n.created_at).toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{n.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Past Bookings */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
              <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-4">سجل الحجوزات والتعبئة</h3>
              {history.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">لم تقم بأي حجوزات سابقة.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {history.map((bk) => (
                    <div key={bk.id} className="py-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-[#0F242D] dark:text-white">
                          {bk.station_name} · <span className="font-mono-code">{bk.plate_number}</span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          دور #{bk.queue_number} · {new Date(bk.created_at).toLocaleDateString('ar-YE')}
                          {bk.fueled_liters ? ` · ${bk.fueled_liters} لتر` : ''}
                          {bk.is_emergency_priority === 1 ? ' · طوارئ موثقة' : ''}
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">{translateBookingStatus(bk.status)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Complaints */}
          <div className="lg:col-span-6 space-y-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
              <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3 flex items-center gap-2">
                <MessageSquareWarning className="h-5 w-5 text-[#D9922B]" />
                تقديم شكوى أو بلاغ مخالفة
              </h3>
              <form onSubmit={handleSubmitComplaint} className="space-y-3">
                <select
                  value={compStationId}
                  onChange={(e) => setCompStationId(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 py-2 text-sm"
                >
                  <option value="">اختر المحطة (اختياري)</option>
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — {s.city}
                    </option>
                  ))}
                </select>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={compMessage}
                  onChange={(e) => setCompMessage(e.target.value)}
                  placeholder="صف المشكلة أو أي مخالفة للنظام في المحطة..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white p-3 text-sm focus:border-[#13313D] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-5 py-2 text-sm font-semibold text-white dark:text-[#0F242D] hover:bg-[#0D232C] cursor-pointer"
                >
                  إرسال الشكوى
                </button>
              </form>
            </div>

            {complaints.length > 0 && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3">شكاواي السابقة</h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {complaints.map((c) => (
                    <div key={c.id} className="py-3">
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                        <span>{c.station_name || 'شكوى عامة'}</span>
                        <span className="font-semibold text-[#0F242D] dark:text-white">
                          {c.status === 'resolved' ? 'مغلقة' : c.status === 'in_review' ? 'قيد المراجعة' : 'مفتوحة'}
                        </span>
                      </div>
                      <p className="text-sm text-slate-800 dark:text-slate-200 mt-1">{c.message}</p>
                      {c.reply && (
                        <div className="mt-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5 text-xs text-slate-700 dark:text-slate-300">
                          رد الدعم: {c.reply}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar */}
      <nav
        aria-label="التنقل الرئيسي للسائق"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F242D]/95 backdrop-blur-md grid grid-cols-4 items-center"
      >
        <button
          type="button"
          onClick={() => setTab('my_booking')}
          className={`flex flex-col items-center justify-center h-full ${
            tab === 'my_booking' ? 'text-[#13313D] dark:text-[#E5A93C] font-bold' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Clock className="h-5 w-5" />
          <span className="text-[11px] mt-1">حجزي</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('stations')}
          className={`flex flex-col items-center justify-center h-full ${
            tab === 'stations' ? 'text-[#13313D] dark:text-[#E5A93C] font-bold' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Fuel className="h-5 w-5" />
          <span className="text-[11px] mt-1">المحطات</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('vehicles')}
          className={`flex flex-col items-center justify-center h-full ${
            tab === 'vehicles' ? 'text-[#13313D] dark:text-[#E5A93C] font-bold' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Car className="h-5 w-5" />
          <span className="text-[11px] mt-1">مركباتي</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('history');
            if (unreadCount > 0) handleMarkNotificationsRead();
          }}
          className={`flex flex-col items-center justify-center h-full relative ${
            tab === 'history' ? 'text-[#13313D] dark:text-[#E5A93C] font-bold' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <div className="relative">
            {unreadCount > 0 ? <Bell className="h-5 w-5 text-[#D9922B]" /> : <History className="h-5 w-5" />}
          </div>
          <span className="text-[11px] mt-1">السجل{unreadCount > 0 ? ` (${unreadCount})` : ''}</span>
        </button>
      </nav>
    </div>
  );
}

function translateBookingStatus(status: string): string {
  const map: Record<string, string> = {
    waiting: 'منتظر',
    waitlisted: 'قائمة انتظار',
    called: 'مُنادى',
    arrived: 'واصل',
    completed: 'مكتمل',
    no_show: 'غائب',
    cancelled: 'ملغي',
    expired: 'منتهي',
  };
  return map[status] ?? status;
}
