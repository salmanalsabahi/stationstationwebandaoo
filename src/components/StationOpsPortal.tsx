import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  BellRing,
  Calculator,
  Camera,
  CheckCircle2,
  Fuel,
  LogOut,
  Megaphone,
  Moon,
  PauseCircle,
  PlayCircle,
  PlusCircle,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sun,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import {
  apiRequest,
  ApiError,
  generateIdempotencyKey,
  loadStaffOfflineQueue,
  saveStaffOfflineQueue,
} from '../api';
import type {
  Allocation,
  AllocationPreview,
  AuthUser,
  Batch,
  FuelingRecord,
  QueuedStaffAction,
  StationBookingItem,
} from '../types';
import { QrCameraScanner } from './QrCameraScanner';

interface StationOpsPortalProps {
  user: AuthUser;
  overrideStationId?: number;
  nightMode?: boolean;
  onToggleNightMode?: () => void;
  onLogout?: () => void;
}

export function StationOpsPortal({ user, overrideStationId, nightMode, onToggleNightMode, onLogout }: StationOpsPortalProps) {
  const [station, setStation] = useState<{ id: number; name: string; city: string; area: string } | null>(null);
  const [activeAlloc, setActiveAlloc] = useState<Allocation | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [bookings, setBookings] = useState<StationBookingItem[]>([]);
  const [fuelingRecords, setFuelingRecords] = useState<FuelingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Emergency Stop quick confirm
  const [confirmEmergency, setConfirmEmergency] = useState(false);
  const [stopReason, setStopReason] = useState('');

  // Verify & Fuel inputs + Camera Scanner + Voice Plate Spotlight
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyPlate, setVerifyPlate] = useState('');
  const [showCamera, setShowCamera] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [spotlightPlate, setSpotlightPlate] = useState<{ plate: string; statusLabel: string } | null>(null);
  const [fuelLiters, setFuelLiters] = useState('35');
  const [fuelBookingId, setFuelBookingId] = useState<number | null>(null);

  // Manual exception form
  const [showExceptionForm, setShowExceptionForm] = useState(false);
  const [exPlate, setExPlate] = useState('');
  const [exLiters, setExLiters] = useState('20');
  const [exReason, setExReason] = useState('');

  // Offline simulation & queue
  const [simulateOffline, setSimulateOffline] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<QueuedStaffAction[]>(() => loadStaffOfflineQueue());

  // Manager: Open Allocation form
  const [showAllocForm, setShowAllocForm] = useState(false);
  const [allocFuelType, setAllocFuelType] = useState<'petrol' | 'diesel'>('petrol');
  const [allocLiters, setAllocLiters] = useState('4000');
  const [allocCarShare, setAllocCarShare] = useState('75');
  const [allocMaxCar, setAllocMaxCar] = useState('40');
  const [allocMaxMoto, setAllocMaxMoto] = useState('12');
  const [allocPumpsCar, setAllocPumpsCar] = useState('2');
  const [allocPumpsMoto, setAllocPumpsMoto] = useState('1');
  const [allocAvgCar, setAllocAvgCar] = useState('3');
  const [allocAvgMoto, setAllocAvgMoto] = useState('2');
  const [allocBatchMin, setAllocBatchMin] = useState('15');
  const [allocSafetyCap, setAllocSafetyCap] = useState('10');
  const [allocDurationHrs, setAllocDurationHrs] = useState('4');
  const [previewPlan, setPreviewPlan] = useState<AllocationPreview | null>(null);

  const canManageAllocation = user.role === 'station_manager' || user.role === 'admin';

  const speakPlate = useCallback(
    (plate: string, prefix = 'اللوحة') => {
      if (!voiceEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const spaced = plate.split('').join(' ');
        const utterance = new SpeechSynthesisUtterance(`${prefix}: ${spaced}`);
        utterance.lang = 'ar-SA';
        utterance.rate = 0.9;
        window.speechSynthesis.speak(utterance);
      } catch {
        // ignore speech synthesis error
      }
    },
    [voiceEnabled]
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const qs = overrideStationId ? `?stationId=${overrideStationId}` : '';
      const res = await apiRequest<{
        ok: true;
        station: { id: number; name: string; city: string; area: string };
        activeAllocation: Allocation | null;
        batches: Batch[];
        activeBatchBookings: StationBookingItem[];
        fuelingRecords: FuelingRecord[];
      }>(`/api/v1/station/overview${qs}`);
      setStation(res.station);
      setActiveAlloc(res.activeAllocation);
      setBatches(res.batches);
      setBookings(res.activeBatchBookings);
      setFuelingRecords(res.fuelingRecords);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تحميل بيانات المحطة.' });
    } finally {
      setLoading(false);
    }
  }, [overrideStationId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!msg || msg.type !== 'ok') return;
    const timer = window.setTimeout(() => setMsg(null), 6000);
    return () => window.clearTimeout(timer);
  }, [msg]);

  const enqueueOfflineAction = (action: Omit<QueuedStaffAction, 'id' | 'createdAt'>) => {
    const next: QueuedStaffAction[] = [
      ...offlineQueue,
      { ...action, id: generateIdempotencyKey(), createdAt: new Date().toISOString() },
    ];
    setOfflineQueue(next);
    saveStaffOfflineQueue(next);
  };

  const handleSyncOfflineQueue = async () => {
    if (offlineQueue.length === 0) return;
    setMsg(null);
    const remaining: QueuedStaffAction[] = [];
    let synced = 0;
    const errors: string[] = [];

    for (const item of offlineQueue) {
      try {
        if (item.type === 'verify') {
          await apiRequest('/api/v1/station/bookings/verify', {
            method: 'POST',
            body: item.payload,
          });
        } else {
          await apiRequest(`/api/v1/station/bookings/${item.payload.bookingId}/fuel`, {
            method: 'POST',
            body: { liters: item.payload.liters },
            idempotencyKey: item.idempotencyKey,
          });
        }
        synced += 1;
      } catch (err) {
        const errText = err instanceof ApiError ? err.message : 'فشل الاتصال';
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          errors.push(`${item.label}: مرفوض من السيرفر (${errText})`);
        } else {
          remaining.push(item);
        }
      }
    }

    setOfflineQueue(remaining);
    saveStaffOfflineQueue(remaining);
    setMsg({
      type: errors.length > 0 ? 'err' : 'ok',
      text: `تمت مزامنة ${synced} عملية.${errors.length > 0 ? ' ملاحظات: ' + errors.join(' | ') : ''}`,
    });
    await loadOverview();
  };

  const parseCodeInput = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as { t?: string; p?: string };
        if (parsed.t) {
          if (parsed.p && !verifyPlate) setVerifyPlate(parsed.p);
          return parsed.t;
        }
      } catch {
        // fallback
      }
    }
    return trimmed;
  };

  const handleVerifyArrival = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const cleanCode = parseCodeInput(verifyCode);

    if (simulateOffline || !navigator.onLine) {
      enqueueOfflineAction({
        type: 'verify',
        payload: { code: cleanCode, plateNumber: verifyPlate },
        idempotencyKey: generateIdempotencyKey(),
        label: `تحقق وصول (${verifyPlate})`,
      });
      setSpotlightPlate({ plate: verifyPlate, statusLabel: 'محفوظ للمزامنة المحلية' });
      speakPlate(verifyPlate, 'تم الحفظ محلياً للوحة');
      setMsg({ type: 'ok', text: 'تم حفظ التحقق في قائمة الانتظار المحلية للمزامنة عند عودة الإنترنت.' });
      setVerifyCode('');
      setVerifyPlate('');
      return;
    }

    try {
      const res = await apiRequest<{ ok: true; message: string; booking: { id: number; plate_number: string } }>(
        '/api/v1/station/bookings/verify',
        {
          method: 'POST',
          body: { code: cleanCode, plateNumber: verifyPlate },
        }
      );
      setFuelBookingId(res.booking.id);
      setSpotlightPlate({ plate: res.booking.plate_number, statusLabel: 'تمت المطابقة — جاهز للتعبئة' });
      speakPlate(res.booking.plate_number, 'تمت مطابقة اللوحة');
      setMsg({ type: 'ok', text: res.message });
      setVerifyCode('');
      setVerifyPlate('');
      await loadOverview();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'فشل التحقق.' });
    }
  };

  const handleCompleteFuel = async (bookingId: number) => {
    setMsg(null);
    const idemp = generateIdempotencyKey();
    const litersNum = Number(fuelLiters);

    if (simulateOffline || !navigator.onLine) {
      enqueueOfflineAction({
        type: 'fuel',
        payload: { bookingId, liters: litersNum },
        idempotencyKey: idemp,
        label: `تعبئة حجز #${bookingId} (${litersNum} لتر)`,
      });
      setMsg({ type: 'ok', text: 'تم حفظ التعبئة محلياً وستُزامن تلقائياً عند الاتصال.' });
      setFuelBookingId(null);
      return;
    }

    try {
      const res = await apiRequest<{ ok: true; message: string }>(`/api/v1/station/bookings/${bookingId}/fuel`, {
        method: 'POST',
        body: { liters: litersNum },
        idempotencyKey: idemp,
      });
      setMsg({ type: 'ok', text: res.message });
      setFuelBookingId(null);
      setSpotlightPlate(null);
      await loadOverview();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تسجيل التعبئة.' });
    }
  };

  const handleAllocationAction = async (action: 'pause' | 'resume' | 'emergency-stop' | 'close') => {
    if (!activeAlloc) return;
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; message: string }>(
        `/api/v1/station/allocations/${activeAlloc.id}/${action}`,
        {
          method: 'POST',
          body: { reason: stopReason || undefined },
        }
      );
      setMsg({ type: 'ok', text: res.message });
      setConfirmEmergency(false);
      setStopReason('');
      await loadOverview();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تنفيذ الإجراء.' });
    }
  };

  const handleCallBatch = async (batchId: number) => {
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; message: string }>(`/api/v1/station/batches/${batchId}/call`, {
        method: 'POST',
      });
      setMsg({ type: 'ok', text: res.message });
      await loadOverview();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر نداء الدفعة.' });
    }
  };

  const handleNotifySingleDriver = async (bookingId: number) => {
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; message: string }>(`/api/v1/station/bookings/${bookingId}/notify`, {
        method: 'POST',
      });
      setMsg({ type: 'ok', text: res.message });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إرسال نداء الحضور.' });
    }
  };

  const handlePreviewAllocation = async () => {
    setMsg(null);
    const now = new Date();
    const ends = new Date(now.getTime() + Number(allocDurationHrs) * 60 * 60 * 1000);
    try {
      const res = await apiRequest<{ ok: true; plan: AllocationPreview }>('/api/v1/station/allocations/preview', {
        method: 'POST',
        body: {
          fuelType: allocFuelType,
          totalLiters: Number(allocLiters),
          carSharePercent: Number(allocCarShare),
          maxLitersCar: Number(allocMaxCar),
          maxLitersMotorcycle: Number(allocMaxMoto),
          pumpsCar: Number(allocPumpsCar),
          pumpsMotorcycle: Number(allocPumpsMoto),
          avgMinutesCar: Number(allocAvgCar),
          avgMinutesMotorcycle: Number(allocAvgMoto),
          batchDurationMinutes: Number(allocBatchMin),
          safetyCapPerBatch: Number(allocSafetyCap),
          startsAt: now.toISOString(),
          endsAt: ends.toISOString(),
        },
      });
      setPreviewPlan(res.plan);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر حساب الدفعات.' });
    }
  };

  const handlePublishAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const now = new Date();
    const ends = new Date(now.getTime() + Number(allocDurationHrs) * 60 * 60 * 1000);
    try {
      const res = await apiRequest<{ ok: true; message: string }>('/api/v1/station/allocations', {
        method: 'POST',
        body: {
          stationId: station?.id,
          fuelType: allocFuelType,
          totalLiters: Number(allocLiters),
          carSharePercent: Number(allocCarShare),
          maxLitersCar: Number(allocMaxCar),
          maxLitersMotorcycle: Number(allocMaxMoto),
          pumpsCar: Number(allocPumpsCar),
          pumpsMotorcycle: Number(allocPumpsMoto),
          avgMinutesCar: Number(allocAvgCar),
          avgMinutesMotorcycle: Number(allocAvgMoto),
          batchDurationMinutes: Number(allocBatchMin),
          safetyCapPerBatch: Number(allocSafetyCap),
          startsAt: now.toISOString(),
          endsAt: ends.toISOString(),
        },
      });
      setMsg({ type: 'ok', text: res.message });
      setShowAllocForm(false);
      setPreviewPlan(null);
      await loadOverview();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر فتح الحصة.' });
    }
  };

  const handleSubmitManualException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAlloc) return;
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; message: string }>('/api/v1/station/manual-exception', {
        method: 'POST',
        body: {
          allocationId: activeAlloc.id,
          plateNumber: exPlate,
          liters: Number(exLiters),
          reason: exReason,
        },
      });
      setMsg({ type: 'ok', text: res.message });
      setShowExceptionForm(false);
      setExPlate('');
      setExReason('');
      await loadOverview();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تسجيل الاستثناء.' });
    }
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 space-y-6">
      {/* Top Station Header + Daylight/Night + Offline Bar */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            تشغيل المحطة · {station ? `${station.city} - ${station.area}` : 'جاري التحميل'}
          </div>
          <h1 className="font-display text-2xl font-bold text-[#0F242D] dark:text-white mt-0.5">
            {station?.name ?? 'لوحة موظف المحطة'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onToggleNightMode && (
            <button
              type="button"
              onClick={onToggleNightMode}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              {nightMode ? <Sun className="h-4 w-4 text-[#E5A93C]" /> : <Moon className="h-4 w-4" />}
              {nightMode ? 'الوضع النهاري الساطع' : 'الوضع الليلي'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              voiceEnabled
                ? 'border-[#13313D] dark:border-[#E5A93C] bg-slate-50 dark:bg-slate-900 text-[#13313D] dark:text-[#E5A93C]'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400'
            }`}
          >
            {voiceEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            {voiceEnabled ? 'نطق اللوحة: مفعّل' : 'نطق اللوحة: صامت'}
          </button>

          <button
            type="button"
            onClick={() => setSimulateOffline((v) => !v)}
            className={`min-h-[44px] inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              simulateOffline
                ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <WifiOff className="h-4 w-4" />
            {simulateOffline ? 'انقطاع النت: محاكاة مفعّلة' : 'العمل المحلي'}
          </button>

          {offlineQueue.length > 0 && (
            <button
              type="button"
              onClick={handleSyncOfflineQueue}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#D9922B] px-4 py-2 text-xs font-bold text-[#0F242D] cursor-pointer"
            >
              مزامنة المعلق ({offlineQueue.length})
            </button>
          )}

          {canManageAllocation && (
            <button
              type="button"
              onClick={() => setShowAllocForm((v) => !v)}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-4 py-2 text-sm font-semibold text-white dark:text-[#0F242D] hover:opacity-95 cursor-pointer"
            >
              <PlusCircle className="h-4 w-4" />
              فتح حصة جديدة
            </button>
          )}

          <button
            type="button"
            onClick={loadOverview}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>

          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              خروج
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div
          role="status"
          className={`rounded-2xl border p-4 text-sm font-medium flex items-center justify-between gap-3 ${
            msg.type === 'ok'
              ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-100'
              : 'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-100'
          }`}
        >
          <span>{msg.text}</span>
          <button
            type="button"
            onClick={() => setMsg(null)}
            className="text-xs font-semibold opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* 4-Stage Sequential Operational Workflow Guide */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
            تسلسل العمل اليومي في المحطة (شاشة واحدة متدرجة)
          </span>
          <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">
            قاعدة إلزامية: لا تعبئة خارج النظام دون تسجيل لوحة وكمية وسبب
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <a
            href="#stage-1"
            className="min-h-[54px] flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 hover:border-[#13313D] dark:hover:border-[#D9922B]"
          >
            <span className="font-mono-code text-sm font-bold text-[#13313D] dark:text-[#E5A93C] shrink-0">01.</span>
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#0F242D] dark:text-white">فتح الحصة / الإيقاف الطارئ</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {activeAlloc
                  ? activeAlloc.status === 'open'
                    ? 'حصة مفتوحة الآن'
                    : activeAlloc.status === 'emergency_stopped'
                    ? 'إيقاف طارئ مفعّل'
                    : 'حصة موقوفة/مغلقة'
                  : 'بانتظار فتح الحصة'}
              </div>
            </div>
          </a>

          <a
            href="#stage-2"
            className="min-h-[54px] flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 hover:border-[#13313D] dark:hover:border-[#D9922B]"
          >
            <span className="font-mono-code text-sm font-bold text-[#13313D] dark:text-[#E5A93C] shrink-0">02.</span>
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#0F242D] dark:text-white">نداء الدفعة</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {batches.length > 0 ? `${batches.length} دفعة مجدولة` : 'لا توجد دفعات بعد'}
              </div>
            </div>
          </a>

          <a
            href="#stage-3"
            className="min-h-[54px] flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 hover:border-[#13313D] dark:hover:border-[#D9922B]"
          >
            <span className="font-mono-code text-sm font-bold text-[#13313D] dark:text-[#E5A93C] shrink-0">03.</span>
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#0F242D] dark:text-white">مسح QR ومطابقة اللوحة</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                في الدفعة الحالية: {bookings.length} مركبة
              </div>
            </div>
          </a>

          <a
            href="#stage-4"
            className="min-h-[54px] flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 hover:border-[#13313D] dark:hover:border-[#D9922B]"
          >
            <span className="font-mono-code text-sm font-bold text-[#13313D] dark:text-[#E5A93C] shrink-0">04.</span>
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#0F242D] dark:text-white">الكمية الفعلية والاستثناء</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                مسجلة: {fuelingRecords.length} عملية تعبئة
              </div>
            </div>
          </a>
        </div>
      </div>

      {/* High-Contrast Plate Match Spotlight (for Sun / Night quick verification) */}
      {spotlightPlate && (
        <div className="rounded-3xl border-2 border-[#D9922B] bg-[#0F242D] text-white p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-[#E5A93C] font-semibold">{spotlightPlate.statusLabel}</div>
            <div className="font-mono-code text-4xl sm:text-5xl font-bold tracking-wider mt-1 text-white">
              {spotlightPlate.plate}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => speakPlate(spotlightPlate.plate)}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-xl bg-[#D9922B] px-4 py-2 text-sm font-bold text-[#0F242D] cursor-pointer"
            >
              <Volume2 className="h-5 w-5" />
              إعادة نطق اللوحة
            </button>
            <button
              type="button"
              onClick={() => setSpotlightPlate(null)}
              className="min-h-[46px] rounded-xl border border-white/25 px-4 py-2 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              إخفاء
            </button>
          </div>
        </div>
      )}

      {/* Manager: Open Allocation Form */}
      {showAllocForm && canManageAllocation && (
        <form
          onSubmit={handlePublishAllocation}
          className="rounded-3xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#11242D] p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
            <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white">
              إدخال حصة وقود جديدة وحساب الدفعات (شامل حصة الطوارئ 5%)
            </h2>
            <button
              type="button"
              onClick={() => setShowAllocForm(false)}
              className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 cursor-pointer"
            >
              إغلاق
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">نوع الوقود</label>
              <select
                value={allocFuelType}
                onChange={(e) => setAllocFuelType(e.target.value as 'petrol' | 'diesel')}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
              >
                <option value="petrol">بترول</option>
                <option value="diesel">ديزل</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">الكمية المخصصة للحجز (لتر)</label>
              <input
                type="number"
                min={100}
                value={allocLiters}
                onChange={(e) => setAllocLiters(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">نسبة حصة السيارات (%)</label>
              <input
                type="number"
                min={10}
                max={95}
                value={allocCarShare}
                onChange={(e) => setAllocCarShare(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">ساعات عمل الحصة</label>
              <input
                type="number"
                min={1}
                max={24}
                value={allocDurationHrs}
                onChange={(e) => setAllocDurationHrs(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">سقف السيارة (لتر)</label>
              <input
                type="number"
                min={5}
                value={allocMaxCar}
                onChange={(e) => setAllocMaxCar(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">سقف الدراجة (لتر)</label>
              <input
                type="number"
                min={2}
                value={allocMaxMoto}
                onChange={(e) => setAllocMaxMoto(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">طرمبات السيارات / الدراجات</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={1}
                  value={allocPumpsCar}
                  onChange={(e) => setAllocPumpsCar(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
                />
                <input
                  type="number"
                  min={1}
                  value={allocPumpsMoto}
                  onChange={(e) => setAllocPumpsMoto(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
                />
              </div>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">مدة الدفعة (د) / سقف أمان</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={5}
                  value={allocBatchMin}
                  onChange={(e) => setAllocBatchMin(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
                />
                <input
                  type="number"
                  min={2}
                  value={allocSafetyCap}
                  onChange={(e) => setAllocSafetyCap(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 font-mono-code"
                />
              </div>
            </div>
          </div>

          {previewPlan && (
            <div className="rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-4 grid grid-cols-2 sm:grid-cols-5 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">مسار السيارات</div>
                <div className="font-bold tabular-nums mt-0.5">
                  {previewPlan.car.totalVehicles} سيارة · {previewPlan.car.batchCount} دفعة
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  سعة الدفعة: {previewPlan.car.batchCapacity}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">مسار الدراجات</div>
                <div className="font-bold tabular-nums mt-0.5">
                  {previewPlan.motorcycle.totalVehicles} دراجة · {previewPlan.motorcycle.batchCount} دفعة
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  سعة الدفعة: {previewPlan.motorcycle.batchCapacity}
                </div>
              </div>
              <div>
                <div className="text-xs text-amber-800 dark:text-amber-300">حصة الطوارئ ({previewPlan.emergency.percent}%)</div>
                <div className="font-mono-code font-bold text-amber-900 dark:text-amber-200 tabular-nums mt-0.5">
                  {previewPlan.emergency.reserveLiters} لتر
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  ~{previewPlan.emergency.estimatedVehicles} مركبة إسعاف/خدمة
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">إجمالي الدفعات</div>
                <div className="font-mono-code text-xl font-bold tabular-nums mt-0.5">{previewPlan.totalBatches}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">أقصى تجمع متوقع</div>
                <div className="font-mono-code text-xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  ~{previewPlan.peakAtStationEstimate} مركبة
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={handlePreviewAllocation}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-5 py-2 text-sm font-semibold cursor-pointer"
            >
              <Calculator className="h-4 w-4" />
              معاينة الحساب والدفعات
            </button>
            <button
              type="submit"
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-6 py-2 text-sm font-semibold text-white dark:text-[#0F242D] cursor-pointer"
            >
              اعتماد ونشر الحصة
            </button>
          </div>
        </form>
      )}

      {/* STAGE 01: ALLOCATION OR EMERGENCY STOP */}
      <section id="stage-1" className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
            <span className="font-mono-code text-[#D9922B]">01.</span>
            فتح الحصة أو الإيقاف الطارئ
          </h2>
        </div>

        {!activeAlloc ? (
          <div className="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-10 text-center">
            <Fuel className="mx-auto h-10 w-10 text-slate-400 mb-3" />
            <h3 className="font-display text-xl font-bold">لا توجد حصة نشطة في هذه المحطة حالياً</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              {canManageAllocation ? 'اضغط «فتح حصة جديدة» أعلاه لإدخال الكمية وتوليد الدفعات.' : 'بانتظار فتح الحصة من مدير المحطة.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-8 rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-6 flex flex-col justify-between gap-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    الحصة النشطة #{activeAlloc.id} · {activeAlloc.fuel_type === 'petrol' ? 'بترول' : 'ديزل'}
                  </div>
                  <div className="mt-1 flex items-baseline gap-3">
                    <span className="font-mono-code text-3xl font-bold tabular-nums">
                      {activeAlloc.remaining_liters.toLocaleString('en-US')}
                    </span>
                    <span className="text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                      لتر متبقي من أصل {activeAlloc.total_liters.toLocaleString('en-US')} لتر
                    </span>
                  </div>
                  <div className="mt-2 inline-flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                    <ShieldCheck className="h-4 w-4" />
                    <span className="tabular-nums">
                      حصة الطوارئ الموثقة ({activeAlloc.emergency_percent}%): المصروف {activeAlloc.emergency_used_liters} من أصل{' '}
                      {activeAlloc.emergency_reserve_liters} لتر
                    </span>
                  </div>
                </div>
                <div
                  className={`rounded-xl px-4 py-2 text-sm font-bold border ${
                    activeAlloc.status === 'open'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-700'
                      : activeAlloc.status === 'paused'
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-700'
                      : activeAlloc.status === 'emergency_stopped'
                      ? 'bg-red-100 dark:bg-red-950/80 text-red-900 dark:text-red-200 border-red-300 dark:border-red-700'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {activeAlloc.status === 'open'
                    ? 'مفتوحة وتستقبل'
                    : activeAlloc.status === 'paused'
                    ? 'موقوفة مؤقتاً'
                    : activeAlloc.status === 'emergency_stopped'
                    ? 'إيقاف طارئ'
                    : 'مغلقة'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                {activeAlloc.status === 'open' && (
                  <button
                    type="button"
                    onClick={() => handleAllocationAction('pause')}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 px-4 py-2 text-sm font-semibold text-amber-950 dark:text-amber-200 cursor-pointer"
                  >
                    <PauseCircle className="h-4 w-4" />
                    إيقاف مؤقت
                  </button>
                )}
                {(activeAlloc.status === 'paused' || activeAlloc.status === 'emergency_stopped') && (
                  <button
                    type="button"
                    onClick={() => handleAllocationAction('resume')}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    <PlayCircle className="h-4 w-4" />
                    استئناف التشغيل
                  </button>
                )}
                {canManageAllocation && activeAlloc.status !== 'closed' && (
                  <button
                    type="button"
                    onClick={() => handleAllocationAction('close')}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 mr-auto cursor-pointer"
                  >
                    إغلاق الحصة
                  </button>
                )}
              </div>
            </div>

            {/* Big Emergency Stop Card */}
            <div className="lg:col-span-4 rounded-3xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-6 flex flex-col justify-between gap-4">
              <div>
                <div className="font-display text-base font-bold text-red-950 dark:text-red-200 flex items-center gap-2">
                  <AlertOctagon className="h-5 w-5 text-red-700 dark:text-red-400" />
                  الإيقاف الطارئ الفوري
                </div>
                <p className="text-xs text-red-900 dark:text-red-300 mt-1 leading-relaxed">
                  يجمد جميع الدفعات فوراً ويرسل تنبيه «لا تتحركوا» لجميع المنتظرين.
                </p>
              </div>

              {!confirmEmergency ? (
                <button
                  type="button"
                  disabled={activeAlloc.status === 'emergency_stopped' || activeAlloc.status === 'closed'}
                  onClick={() => setConfirmEmergency(true)}
                  className="w-full min-h-[56px] rounded-2xl bg-red-700 hover:bg-red-800 disabled:opacity-45 text-white font-display text-lg font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <AlertOctagon className="h-6 w-6" />
                  إيقاف طارئ الآن
                </button>
              ) : (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={stopReason}
                    onChange={(e) => setStopReason(e.target.value)}
                    placeholder="السبب (اختياري: عطل طرمبة / طارئ)"
                    className="w-full min-h-[42px] rounded-xl border border-red-300 dark:border-red-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleAllocationAction('emergency-stop')}
                      className="min-h-[44px] rounded-xl bg-red-700 text-white text-sm font-bold cursor-pointer"
                    >
                      تأكيد الإيقاف
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmEmergency(false)}
                      className="min-h-[44px] rounded-xl border border-red-300 dark:border-red-700 bg-white dark:bg-slate-900 text-red-900 dark:text-red-200 text-sm font-semibold cursor-pointer"
                    >
                      تراجع
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {activeAlloc && (
        <>
          {/* STAGE 02: CALL BATCH & ACTIVE QUEUE */}
          <section id="stage-2" className="space-y-4">
            <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
              <span className="font-mono-code text-[#D9922B]">02.</span>
              نداء الدفعة ومتابعة الواصلين
            </h2>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-6 rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-6">
                <h3 className="font-display text-base font-bold mb-4">جدول الدفعات (السيارات والدراجات)</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 text-right font-medium">الدفعة</th>
                        <th className="py-2.5 text-right font-medium">المسار</th>
                        <th className="py-2.5 text-right font-medium">الموعد</th>
                        <th className="py-2.5 text-right font-medium">الإشغال</th>
                        <th className="py-2.5 text-right font-medium">الحالة</th>
                        <th className="py-2.5 text-left font-medium">إجراء</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {batches.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                          <td className="py-3 font-mono-code font-semibold tabular-nums">#{b.batch_number}</td>
                          <td className="py-3">{b.vehicle_type === 'car' ? 'سيارات' : 'دراجات'}</td>
                          <td className="py-3 tabular-nums text-slate-600 dark:text-slate-300">
                            {new Date(b.scheduled_at).toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit' })}
                          </td>
                          <td className="py-3 font-mono-code tabular-nums">
                            {b.booked_count} / {b.capacity}
                          </td>
                          <td className="py-3 text-xs font-semibold">{translateBatchStatus(b.status)}</td>
                          <td className="py-3 text-left">
                            {['open_for_booking', 'scheduled', 'full'].includes(b.status) && (
                              <button
                                type="button"
                                onClick={() => handleCallBatch(b.id)}
                                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#13313D] dark:bg-[#D9922B] px-3 py-1.5 text-xs font-semibold text-white dark:text-[#0F242D] cursor-pointer"
                              >
                                <Megaphone className="h-3.5 w-3.5" />
                                نداء الآن
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="lg:col-span-6 rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-6">
                <h3 className="font-display text-base font-bold mb-4">
                  قائمة الدفعة المناداة والواصلين ({bookings.length})
                </h3>
                {bookings.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    لا توجد مركبات مناداة حالياً. اضغط «نداء الآن» للدفعة الجاهزة عند الاستعداد.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
                    {bookings.map((bk) => (
                      <div key={bk.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-code text-base font-bold">{bk.plate_number}</span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              · دور #{bk.queue_number} · {bk.is_emergency_priority === 1 ? 'حصة طوارئ 5%' : `دفعة ${bk.batch_number ?? '-'}`} · رمز{' '}
                              <span className="font-mono-code">{bk.manual_code}</span>
                            </span>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {bk.driver_name} · {bk.vehicle_type === 'car' ? 'سيارة' : 'دراجة'}
                            {bk.is_emergency_priority === 1 ? ' · أولوية طوارئ موثقة' : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-semibold ${
                              bk.status === 'arrived'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : bk.status === 'called'
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {bk.status === 'arrived' ? 'واصل ومطابق' : bk.status === 'called' ? 'مُنادى' : 'غائب'}
                          </span>
                          {bk.status === 'called' && (
                            <button
                              type="button"
                              onClick={() => handleNotifySingleDriver(bk.id)}
                              className="min-h-[38px] inline-flex items-center gap-1 rounded-lg bg-amber-500/15 border border-amber-500/40 px-2.5 py-1.5 text-xs font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                            >
                              <BellRing className="h-3.5 w-3.5" />
                              إشعار حضور
                            </button>
                          )}
                          {bk.status === 'called' && (
                            <button
                              type="button"
                              onClick={() => {
                                setVerifyCode(bk.manual_code);
                                setVerifyPlate(bk.plate_number);
                                setSpotlightPlate({ plate: bk.plate_number, statusLabel: 'تجهيز المطابقة البصرية' });
                                speakPlate(bk.plate_number);
                              }}
                              className="min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                            >
                              تجهيز للخطوة 03
                            </button>
                          )}
                          {(bk.status === 'arrived' || bk.status === 'called') && (
                            <button
                              type="button"
                              onClick={() => {
                                setFuelBookingId(bk.id);
                                setFuelLiters(
                                  String(bk.vehicle_type === 'car' ? activeAlloc.max_liters_car : activeAlloc.max_liters_motorcycle)
                                );
                              }}
                              className="min-h-[38px] rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 cursor-pointer"
                            >
                              تعبئة (خطوة 04)
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* STAGE 03 & STAGE 04 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* STAGE 03: CAMERA QR SCAN & PLATE VERIFICATION */}
            <section id="stage-3" className="lg:col-span-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                <span className="font-mono-code text-[#D9922B]">03.</span>
                مسح QR بالكاميرا ومطابقة اللوحة
              </h2>

              {showCamera && (
                <QrCameraScanner
                  onDetected={({ code, plate }) => {
                    setVerifyCode(code);
                    if (plate) {
                      setVerifyPlate(plate);
                      setSpotlightPlate({ plate, statusLabel: 'تم مسح QR بالكاميرا — طابق اللوحة فعلياً' });
                      speakPlate(plate, 'قراءة اللوحة');
                    }
                    setShowCamera(false);
                  }}
                  onClose={() => setShowCamera(false)}
                />
              )}

              <form
                onSubmit={handleVerifyArrival}
                className="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-bold flex items-center gap-2">
                    <ScanLine className="h-5 w-5 text-[#13313D] dark:text-[#E5A93C]" />
                    التحقق من QR واللوحة فعلياً
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowCamera((v) => !v)}
                    className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[#D9922B] px-3.5 py-1.5 text-xs font-bold text-[#0F242D] cursor-pointer"
                  >
                    <Camera className="h-4 w-4" />
                    {showCamera ? 'إغلاق الكاميرا' : 'مسح بالكاميرا'}
                  </button>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    رمز QR أو الرمز اليدوي (6 أرقام)
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    placeholder="482910 أو DWK-..."
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-base font-mono-code text-right focus:border-[#13313D] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    تأكيد رقم اللوحة فعلياً على المركبة
                  </label>
                  <input
                    type="text"
                    required
                    value={verifyPlate}
                    onChange={(e) => setVerifyPlate(e.target.value)}
                    placeholder="اقرأ اللوحة على المركبة وأدخلها"
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-base font-mono-code focus:border-[#13313D] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full min-h-[48px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] hover:opacity-95 text-white dark:text-[#0F242D] font-semibold text-sm cursor-pointer"
                >
                  مطابقة وتأكيد الوصول
                </button>
              </form>
            </section>

            {/* STAGE 04: ACTUAL FUELING & NO FUELING OUTSIDE SYSTEM */}
            <section id="stage-4" className="lg:col-span-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                <span className="font-mono-code text-[#D9922B]">04.</span>
                تسجيل الكمية الفعلية وقاعدة «لا تعبئة خارج النظام»
              </h2>

              {fuelBookingId ? (
                <div className="rounded-3xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 p-6 space-y-4">
                  <div className="font-display text-base font-bold text-emerald-950 dark:text-emerald-100 flex items-center gap-2">
                    <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
                    تأكيد التعبئة للحجز #{fuelBookingId}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-emerald-900 dark:text-emerald-200 mb-1">
                      الكمية المعبأة فعلياً (لتر)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step="0.5"
                      value={fuelLiters}
                      onChange={(e) => setFuelLiters(e.target.value)}
                      className="w-full min-h-[46px] rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-lg font-mono-code font-bold"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleCompleteFuel(fuelBookingId)}
                      className="flex-1 min-h-[48px] rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-sm cursor-pointer"
                    >
                      تسجيل الكمية وإغلاق الحجز
                    </button>
                    <button
                      type="button"
                      onClick={() => setFuelBookingId(null)}
                      className="min-h-[48px] rounded-xl border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-emerald-900 dark:text-emerald-200 cursor-pointer"
                    >
                      إلغاء التحديد
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-6 text-sm text-slate-600 dark:text-slate-300">
                  أكمل مطابقة QR واللوحة في <span className="font-bold text-[#0F242D] dark:text-white">الخطوة 03</span> أو اختر مركبة من قائمة الدفعة في <span className="font-bold text-[#0F242D] dark:text-white">الخطوة 02</span> لتسجيل كمية التعبئة الفعلية هنا.
                </div>
              )}

              {/* Rule: No Fueling Outside System */}
              <div className="rounded-3xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-display text-sm font-bold text-amber-950 dark:text-amber-200">
                      قاعدة «لا تعبئة خارج النظام»
                    </div>
                    <p className="text-xs text-amber-900/90 dark:text-amber-200/85 mt-0.5 leading-relaxed">
                      أي تعبئة استثنائية خارج الدور لا تمر إلا بتسجيل اللوحة والكمية وسبب مكتوب يظهر فوراً لإدارة شركة النفط.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowExceptionForm((v) => !v)}
                    className="min-h-[42px] rounded-xl bg-amber-900 dark:bg-[#D9922B] px-4 py-2 text-xs font-bold text-white dark:text-[#0F242D] cursor-pointer shrink-0"
                  >
                    {showExceptionForm ? 'إخفاء نموذج الاستثناء' : 'تسجيل استثناء خارج الدور'}
                  </button>
                </div>

                {showExceptionForm && (
                  <form onSubmit={handleSubmitManualException} className="pt-3 border-t border-amber-200 dark:border-amber-800 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        required
                        value={exPlate}
                        onChange={(e) => setExPlate(e.target.value)}
                        placeholder="رقم اللوحة الإلزامي"
                        className="min-h-[44px] rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-code"
                      />
                      <input
                        type="number"
                        required
                        min={1}
                        value={exLiters}
                        onChange={(e) => setExLiters(e.target.value)}
                        placeholder="الكمية الفعلية باللتر"
                        className="min-h-[44px] rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-code"
                      />
                    </div>
                    <input
                      type="text"
                      required
                      minLength={5}
                      value={exReason}
                      onChange={(e) => setExReason(e.target.value)}
                      placeholder="السبب المكتوب (يظهر فوراً لإدارة شركة النفط)"
                      className="w-full min-h-[44px] rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    />
                    <button
                      type="submit"
                      className="min-h-[44px] rounded-xl bg-amber-900 px-5 py-2 text-sm font-semibold text-white cursor-pointer"
                    >
                      اعتماد وحفظ الاستثناء وإبلاغ شركة النفط
                    </button>
                  </form>
                )}
              </div>

              {fuelingRecords.length > 0 && (
                <div className="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#11242D] p-5">
                  <h3 className="font-display text-base font-bold mb-3">آخر التعبئات المسجلة ({fuelingRecords.length})</h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {fuelingRecords.slice(0, 8).map((fr) => (
                      <div key={fr.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono-code font-semibold">{fr.plate_number}</span>
                          {fr.is_emergency_priority === 1 && (
                            <span className="mr-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                              (طوارئ 5%)
                            </span>
                          )}
                          {fr.is_manual_exception === 1 && (
                            <span className="mr-2 text-xs font-semibold text-red-700 dark:text-red-300">
                              (استثناء خارج الدور: {fr.exception_reason})
                            </span>
                          )}
                        </div>
                        <span className="font-mono-code font-semibold text-emerald-800 dark:text-emerald-400 tabular-nums">
                          {fr.liters} لتر
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function translateBatchStatus(status: string): string {
  const map: Record<string, string> = {
    scheduled: 'مجدولة',
    open_for_booking: 'مفتوحة للحجز',
    full: 'ممتلئة',
    called: 'مُناداة',
    receiving: 'قيد الاستقبال',
    closed: 'مغلقة',
    frozen: 'مجمدة (إيقاف)',
  };
  return map[status] ?? status;
}
