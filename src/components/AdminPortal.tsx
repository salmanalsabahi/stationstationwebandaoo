import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  FileSearch,
  Flame,
  MessageSquareWarning,
  Printer,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import type { AuthUser, Complaint } from '../types';
import { StationOpsPortal } from './StationOpsPortal';

interface AdminPortalProps {
  user: AuthUser;
}

type AdminTab = 'overview' | 'stations_users' | 'station_ops' | 'bookings' | 'complaints' | 'settings' | 'audit';

interface StressTestReport {
  passed: boolean;
  totalRequests: number;
  seatWinners: number;
  waitlisted: number;
  rejected: number;
  batchCapacity: number;
  finalBookedCount: number;
  idempotencyRetriesTested: number;
  idempotencyConsistent: boolean;
  duplicatePlateAttempts: number;
  duplicatePlateBlocked: number;
  elapsedMs: number;
}

interface AdminStation {
  id: number;
  name: string;
  city: string;
  area: string;
  address: string;
  status: 'pending' | 'active' | 'suspended';
  approved_at: string | null;
}

interface AdminUserRow {
  id: number;
  name: string;
  phone: string;
  role: string;
  status: string;
  no_show_count: number;
  station_id: number | null;
  station_name: string | null;
}

interface AdminVehicleRow {
  id: number;
  type: 'car' | 'motorcycle';
  plate_number: string;
  fuel_type: string;
  priority_flag: number;
  owner_name: string;
  owner_phone: string;
}

interface SettingRow {
  key: string;
  value: string;
  label: string;
  updated_at: string;
}

interface AuditLogRow {
  id: number;
  actor_name: string;
  actor_role: string;
  action: string;
  entity: string;
  entity_id: number | null;
  details: string | null;
  created_at: string;
}

export function AdminPortal({ user }: AdminPortalProps) {
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState<AdminTab>(isAdmin ? 'overview' : 'complaints');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Overview
  const [overview, setOverview] = useState<{
    counts: Record<string, number>;
    peakBatch: { peak_batch: number; total_batches: number };
    repeatPlates: Array<{ plate_number: string; fills: number; total_liters: number }>;
    stationSummaries: Array<{
      id: number;
      name: string;
      city: string;
      status: string;
      open_allocs: number;
      allocated_liters: number;
      remaining_liters: number;
      regular_liters: number;
      emergency_liters: number;
      exception_liters: number;
      fueled_liters: number;
      exceptions_count: number;
    }>;
    recentExceptions: Array<{
      id: number;
      plate_number: string;
      liters: number;
      exception_reason: string | null;
      fueled_at: string;
      station_name: string;
      staff_name: string;
    }>;
  } | null>(null);
  const [exportingType, setExportingType] = useState<'fueling' | 'reconciliation' | 'audit' | 'complaints' | null>(null);
  const [stressLoading, setStressLoading] = useState(false);
  const [stressReport, setStressReport] = useState<StressTestReport | null>(null);

  // Stations & Users
  const [stations, setStations] = useState<AdminStation[]>([]);
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [vehiclesList, setVehiclesList] = useState<AdminVehicleRow[]>([]);
  const [selectedOpsStationId, setSelectedOpsStationId] = useState<number>(1);

  // Forms
  const [stName, setStName] = useState('');
  const [stCity, setStCity] = useState('');
  const [stArea, setStArea] = useState('');
  const [stAddress, setStAddress] = useState('');

  const [uName, setUName] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState<'station_manager' | 'station_staff' | 'support' | 'driver' | 'admin'>('station_manager');
  const [uStationId, setUStationId] = useState<string>('');

  // Bookings search
  const [searchQuery, setSearchQuery] = useState('');
  const [bookingsResult, setBookingsResult] = useState<Array<Record<string, unknown>>>([]);

  // Complaints
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});

  // Settings & Audit
  const [settings, setSettings] = useState<SettingRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);

  const loadTabData = useCallback(async () => {
    try {
      const [ovRes, stRes, cpRes] = await Promise.all([
        apiRequest<NonNullable<typeof overview> & { ok: true }>('/api/v1/admin/overview'),
        apiRequest<{ ok: true; stations: AdminStation[] }>('/api/v1/admin/stations'),
        apiRequest<{ ok: true; complaints: Complaint[] }>('/api/v1/admin/complaints'),
      ]);
      setOverview(ovRes);
      setStations(stRes.stations);
      if (stRes.stations.length > 0 && !uStationId) {
        setUStationId(String(stRes.stations[0].id));
        setSelectedOpsStationId(stRes.stations[0].id);
      }
      setComplaints(cpRes.complaints);

      if (tab === 'stations_users') {
        const uRes = await apiRequest<{ ok: true; users: AdminUserRow[]; vehicles: AdminVehicleRow[] }>('/api/v1/admin/users');
        setUsersList(uRes.users);
        setVehiclesList(uRes.vehicles);
      } else if (tab === 'bookings') {
        const bRes = await apiRequest<{ ok: true; bookings: Array<Record<string, unknown>> }>(
          `/api/v1/admin/bookings?q=${encodeURIComponent(searchQuery)}`
        );
        setBookingsResult(bRes.bookings);
      } else if (tab === 'settings' && isAdmin) {
        const sRes = await apiRequest<{ ok: true; settings: SettingRow[] }>('/api/v1/admin/settings');
        setSettings(sRes.settings);
      } else if (tab === 'audit') {
        const aRes = await apiRequest<{ ok: true; logs: AuditLogRow[] }>('/api/v1/admin/audit-logs');
        setAuditLogs(aRes.logs);
      }
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تحميل بيانات الإدارة.' });
    }
  }, [tab, searchQuery, isAdmin, uStationId]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  const handleRunScheduler = async () => {
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; stats: { batchesCalled: number; noShowsMarked: number; allocationsClosed: number } }>(
        '/api/v1/admin/scheduler/run',
        { method: 'POST' }
      );
      setMsg({
        type: 'ok',
        text: `تم تشغيل المجدول: نداء ${res.stats.batchesCalled} دفعة · تسجيل ${res.stats.noShowsMarked} غياب · إغلاق ${res.stats.allocationsClosed} حصة.`,
      });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تشغيل المجدول.' });
    }
  };

  const handleCreateStation = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiRequest('/api/v1/admin/stations', {
        method: 'POST',
        body: { name: stName, city: stCity, area: stArea, address: stAddress },
      });
      setStName('');
      setStCity('');
      setStArea('');
      setStAddress('');
      setMsg({ type: 'ok', text: 'تمت إضافة واعتماد المحطة بنجاح.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إضافة المحطة.' });
    }
  };

  const handleToggleStation = async (id: number, status: 'active' | 'suspended') => {
    await apiRequest(`/api/v1/admin/stations/${id}/status`, { method: 'PATCH', body: { status } });
    await loadTabData();
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await apiRequest('/api/v1/admin/users', {
        method: 'POST',
        body: {
          name: uName,
          phone: uPhone,
          password: uPass,
          role: uRole,
          stationId: uRole === 'station_manager' || uRole === 'station_staff' ? Number(uStationId) : undefined,
        },
      });
      setUName('');
      setUPhone('');
      setUPass('');
      setMsg({ type: 'ok', text: 'تم إنشاء الحساب وربطه بنجاح.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إنشاء الحساب.' });
    }
  };

  const handleToggleUserStatus = async (id: number, status: 'active' | 'suspended') => {
    try {
      await apiRequest(`/api/v1/admin/users/${id}/status`, { method: 'PATCH', body: { status } });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تحديث الحساب.' });
    }
  };

  const handleTogglePriority = async (vehicleId: number, currentFlag: number) => {
    await apiRequest(`/api/v1/admin/vehicles/${vehicleId}/priority`, {
      method: 'PATCH',
      body: { priorityFlag: currentFlag === 0 },
    });
    await loadTabData();
  };

  const handleUpdateComplaint = async (id: number, status: 'in_review' | 'resolved') => {
    await apiRequest(`/api/v1/admin/complaints/${id}`, {
      method: 'PATCH',
      body: { status, reply: replyDrafts[id] ?? '' },
    });
    setMsg({ type: 'ok', text: 'تم تحديث الشكوى.' });
    await loadTabData();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/v1/admin/settings', {
      method: 'PUT',
      body: { settings: settings.map((s) => ({ key: s.key, value: s.value })) },
    });
    setMsg({ type: 'ok', text: 'تم حفظ الإعدادات العامة بنجاح.' });
    await loadTabData();
  };

  const handleExportCsv = async (type: 'fueling' | 'reconciliation' | 'audit' | 'complaints') => {
    setMsg(null);
    setExportingType(type);
    try {
      const res = await apiRequest<{ ok: true; filename: string; csv: string }>(`/api/v1/admin/export/${type}`);
      const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = res.filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setMsg({ type: 'ok', text: `تم تصدير الملف (${res.filename}) بنجاح.` });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تصدير الملف.' });
    } finally {
      setExportingType(null);
    }
  };

  const handleRunStressTest = async () => {
    setMsg(null);
    setStressLoading(true);
    try {
      const res = await apiRequest<{ ok: true; report: StressTestReport }>('/api/v1/admin/stress-test', {
        method: 'POST',
      });
      setStressReport(res.report);
      setMsg({
        type: res.report.passed ? 'ok' : 'err',
        text: res.report.passed
          ? `نجح اختبار الـ 100 طلب المتزامن (${res.report.elapsedMs}ms): فائز واحد بالمقعد الأخير دون أي تجاوز.`
          : 'فشل أحد معايير اختبار التزامن — راجع التقرير التفصيلي أدناه.',
      });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تشغيل اختبار الضغط.' });
    } finally {
      setStressLoading(false);
    }
  };

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode; adminOnly?: boolean }> = [
    { id: 'overview', label: 'التقارير والمؤشرات', icon: <Activity className="h-4 w-4" /> },
    { id: 'stations_users', label: 'المحطات والموظفون', icon: <Building2 className="h-4 w-4" />, adminOnly: true },
    { id: 'station_ops', label: 'إدارة وتشغيل محطة', icon: <ShieldCheck className="h-4 w-4" />, adminOnly: true },
    { id: 'bookings', label: 'البحث في الحجوزات', icon: <Search className="h-4 w-4" /> },
    { id: 'complaints', label: 'الشكاوى والمراجعة', icon: <MessageSquareWarning className="h-4 w-4" /> },
    { id: 'settings', label: 'الإعدادات العامة', icon: <Settings className="h-4 w-4" />, adminOnly: true },
    { id: 'audit', label: 'سجل التدقيق', icon: <ClipboardList className="h-4 w-4" /> },
  ];

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Sidebar */}
        <aside className="lg:col-span-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-3 space-y-1 print:hidden">
          <div className="px-3 py-2 text-xs font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 mb-2">
            {isAdmin ? 'رقابة شركة النفط وإدارة النظام' : 'لوحة الدعم ومراجعة الشكاوى'}
          </div>
          {navItems
            .filter((item) => !item.adminOnly || isAdmin)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors cursor-pointer ${
                  tab === item.id
                    ? 'bg-[#13313D] dark:bg-[#D9922B] text-white dark:text-[#0F242D]'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}

          {isAdmin && (
            <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={handleRunScheduler}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Clock className="h-4 w-4 text-[#D9922B]" />
                تشغيل دورة المجدول الآن
              </button>
            </div>
          )}
        </aside>

        {/* Main Workspace */}
        <div className="lg:col-span-9 space-y-6">
          {msg && (
            <div
              role="status"
              className={`rounded-2xl border p-4 text-sm font-medium ${
                msg.type === 'ok'
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                  : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-900 dark:text-red-200'
              }`}
            >
              {msg.text}
            </div>
          )}

          {/* TAB: OVERVIEW */}
          {tab === 'overview' && overview && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">أقصى تجمع في الدفعة</div>
                  <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-1 tabular-nums">
                    {overview.peakBatch.peak_batch} مركبة
                  </div>
                  <div className="text-xs text-emerald-700 dark:text-emerald-400 mt-1">بدل طوابير عشوائية</div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">الحجوزات المكتملة / الكلي</div>
                  <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-1 tabular-nums">
                    {overview.counts.completedBookings} / {overview.counts.totalBookings}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    حصص مفتوحة: {overview.counts.openAllocations} · العادي: {overview.counts.regularFueledLiters ?? 0} لتر
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">الشكاوى وحلّها</div>
                  <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-1 tabular-nums">
                    {overview.counts.resolvedComplaints ?? 0} محلولة / {overview.counts.openComplaints ?? 0} مفتوحة
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    {overview.counts.noShowBookings} غياب · {overview.counts.cancelledBookings} ملغي
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">استثناءات خارج الدور</div>
                  <div className="font-mono-code text-2xl font-bold text-red-700 dark:text-red-400 mt-1 tabular-nums">
                    {overview.counts.manualExceptions} ({overview.counts.manualExceptionLiters ?? 0} لتر)
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">مسجلة بأسباب مكتوبة</div>
                </div>
                <div className="col-span-2 md:col-span-1 rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-5">
                  <div className="text-xs font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                    <ShieldAlert className="h-3.5 w-3.5 text-[#D9922B]" />
                    حصة الطوارئ (5%)
                  </div>
                  <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-1 tabular-nums">
                    {overview.counts.emergencyPriorityLiters ?? 0} لتر
                  </div>
                  <div className="text-xs text-amber-900/80 dark:text-amber-200/80 mt-1 tabular-nums">
                    {overview.counts.emergencyPriorityFills ?? 0} تعبئة · احتياطي {overview.counts.emergencyReserveTotal ?? 0} لتر
                  </div>
                </div>
              </div>

              {/* Unified Daily Quantity Reconciliation Table */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                      جدول مطابقة الكميات اليومية المعتمد لشركة النفط
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      يربط الكمية المعتمدة في الحصة بما صُرف فعلياً على الطرمبات (العادي + طوارئ 5% + الاستثناءات) مع المتبقي والتطابق.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 print:hidden">
                    <button
                      type="button"
                      disabled={exportingType !== null}
                      onClick={() => handleExportCsv('reconciliation')}
                      className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-3.5 py-2 text-xs font-semibold text-white dark:text-[#0F242D] hover:bg-[#0D232C] disabled:opacity-50 cursor-pointer"
                    >
                      <Download className="h-4 w-4" />
                      {exportingType === 'reconciliation' ? 'جاري التصدير...' : 'مطابقة الكميات (CSV)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Printer className="h-4 w-4" />
                      طباعة التقرير الرسمي
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 text-right">المحطة</th>
                        <th className="py-2.5 text-right">المعتمد (لتر)</th>
                        <th className="py-2.5 text-right">العادي (لتر)</th>
                        <th className="py-2.5 text-right">طوارئ 5%</th>
                        <th className="py-2.5 text-right">استثناءات يدوية</th>
                        <th className="py-2.5 text-right">إجمالي المصروف</th>
                        <th className="py-2.5 text-right">المتبقي</th>
                        <th className="py-2.5 text-right">التطابق</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {overview.stationSummaries.map((s) => {
                        const allocated = Number(s.allocated_liters ?? 0);
                        const fueled = Number(s.fueled_liters ?? 0);
                        const remaining = Number(s.remaining_liters ?? 0);
                        const diff = Math.round((allocated - fueled - remaining) * 10) / 10;
                        const balanced = Math.abs(diff) < 1;

                        return (
                          <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                            <td className="py-3 font-semibold text-[#0F242D] dark:text-white whitespace-nowrap">
                              {s.name}{' '}
                              <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                                · {s.city} ({s.open_allocs} مفتوحة)
                              </span>
                            </td>
                            <td className="py-3 font-mono-code tabular-nums">{allocated.toLocaleString('en-US')}</td>
                            <td className="py-3 font-mono-code tabular-nums">{Number(s.regular_liters ?? 0).toLocaleString('en-US')}</td>
                            <td className="py-3 font-mono-code tabular-nums text-amber-700 dark:text-amber-400">
                              {Number(s.emergency_liters ?? 0).toLocaleString('en-US')}
                            </td>
                            <td className="py-3 font-mono-code tabular-nums text-red-700 dark:text-red-400">
                              {Number(s.exception_liters ?? 0).toLocaleString('en-US')} ({s.exceptions_count})
                            </td>
                            <td className="py-3 font-mono-code font-bold tabular-nums">{fueled.toLocaleString('en-US')}</td>
                            <td className="py-3 font-mono-code tabular-nums">{remaining.toLocaleString('en-US')}</td>
                            <td
                              className={`py-3 text-xs font-bold tabular-nums whitespace-nowrap ${
                                balanced ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {balanced ? 'متطابق ✓' : `فارق ${diff} لتر`}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* CSV Exports Bar */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 flex flex-wrap items-center justify-between gap-4 print:hidden">
                <div>
                  <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                    التقارير الرسمية القابلة للتصدير (Excel / CSV)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    تصدير رسمي بترميز عربي متوافق مع Excel للتدقيق ومراجعة تكرار اللوحات والشكاوى.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={exportingType !== null}
                    onClick={() => handleExportCsv('fueling')}
                    className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    {exportingType === 'fueling' ? 'جاري التصدير...' : 'سجل التعبئات التفصيلي (CSV)'}
                  </button>
                  <button
                    type="button"
                    disabled={exportingType !== null}
                    onClick={() => handleExportCsv('audit')}
                    className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    {exportingType === 'audit' ? 'جاري التصدير...' : 'سجل التدقيق غير القابل للتعديل (CSV)'}
                  </button>
                  <button
                    type="button"
                    disabled={exportingType !== null}
                    onClick={() => handleExportCsv('complaints')}
                    className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    {exportingType === 'complaints' ? 'جاري التصدير...' : 'تقرير الشكاوى وحلّها (CSV)'}
                  </button>
                </div>
              </div>

              {/* 100-Request Concurrent Stress Test Panel */}
              {isAdmin && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4 print:hidden">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                        <Flame className="h-5 w-5 text-[#D9922B]" />
                        اختبار الضغط والتزامن — محاكاة 100 طلب على آخر مقعد
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        ينشئ بيئة اختبار معزولة بدفعة سعتها 10 فيها 9 محجوزين، ويطلق 100 طلب متزامن مع فحص Idempotency ومنع تكرار اللوحة ثم ينظف بيانات الاختبار تلقائياً.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={stressLoading}
                      onClick={handleRunStressTest}
                      className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#D9922B] px-5 py-2 text-sm font-bold text-[#0F242D] hover:bg-[#c48222] disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <Flame className="h-4 w-4" />
                      {stressLoading ? 'جاري تشغيل 100 طلب...' : 'تشغيل اختبار الضغط الآن'}
                    </button>
                  </div>

                  {stressReport && (
                    <div
                      className={`rounded-xl border p-4 space-y-3 ${
                        stressReport.passed
                          ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30'
                          : 'border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-bold text-[#0F242D] dark:text-white">
                          {stressReport.passed ? (
                            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
                          )}
                          <span>
                            {stressReport.passed
                              ? 'النتيجة: ناجح — صفر تجاوز لسعة الدفعة'
                              : 'النتيجة: فشل في أحد شروط التزامن'}
                          </span>
                        </div>
                        <span className="font-mono-code text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                          زمن التنفيذ: {stressReport.elapsedMs} ms
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/80 dark:border-slate-700">
                          <div className="text-slate-500 dark:text-slate-400">فائزو المقعد الأخير</div>
                          <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white tabular-nums mt-0.5">
                            {stressReport.seatWinners} / 1
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/80 dark:border-slate-700">
                          <div className="text-slate-500 dark:text-slate-400">الإشغال النهائي</div>
                          <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white tabular-nums mt-0.5">
                            {stressReport.finalBookedCount} / {stressReport.batchCapacity}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/80 dark:border-slate-700">
                          <div className="text-slate-500 dark:text-slate-400">قائمة الانتظار</div>
                          <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white tabular-nums mt-0.5">
                            {stressReport.waitlisted}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/80 dark:border-slate-700">
                          <div className="text-slate-500 dark:text-slate-400">مرفوض عند الامتلاء</div>
                          <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white tabular-nums mt-0.5">
                            {stressReport.rejected}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/80 dark:border-slate-700">
                          <div className="text-slate-500 dark:text-slate-400">ثبات Idempotency (×10)</div>
                          <div className="font-mono-code text-base font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {stressReport.idempotencyConsistent ? 'متطابق ✓' : 'مختلف ✗'}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/70 p-2.5 border border-slate-200/80 dark:border-slate-700">
                          <div className="text-slate-500 dark:text-slate-400">صد تكرار اللوحة (×5)</div>
                          <div className="font-mono-code text-base font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                            {stressReport.duplicatePlateBlocked} / {stressReport.duplicatePlateAttempts}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Immediate Out-of-Queue Exceptions Monitor */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                  <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-1">
                    الاستثناءات اليدوية خارج الدور (ظهور فوري لشركة النفط)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                    كل تعبئة تمت خارج الطابور المجدول تُسجل باللوحة والكمية والسبب والموظف المنفذ.
                  </p>
                  {!overview.recentExceptions || overview.recentExceptions.length === 0 ? (
                    <p className="text-sm text-emerald-700 dark:text-emerald-400 font-medium">
                      لا توجد أي استثناءات يدوية خارج الدور حتى الآن.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto text-sm">
                      {overview.recentExceptions.map((ex) => (
                        <div key={ex.id} className="py-3 flex items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono-code font-bold text-[#0F242D] dark:text-white">{ex.plate_number}</span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                · {ex.station_name} · الموظف: {ex.staff_name}
                              </span>
                            </div>
                            <div className="text-xs text-red-700 dark:text-red-300 mt-1">
                              السبب: {ex.exception_reason}
                            </div>
                          </div>
                          <div className="text-left shrink-0">
                            <div className="font-mono-code font-bold text-[#0F242D] dark:text-white tabular-nums">
                              {ex.liters} لتر
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {new Date(ex.fueled_at).toLocaleTimeString('ar-YE', { hour: '2-digit', minute: '2-digit' })}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                  <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3">مراقبة تكرار اللوحات المستفيدة</h3>
                  {overview.repeatPlates.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400">لا توجد عمليات تعبئة مسجلة بعد.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                            <th className="py-2 text-right">رقم اللوحة</th>
                            <th className="py-2 text-right">مرات التعبئة</th>
                            <th className="py-2 text-right">إجمالي اللترات</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {overview.repeatPlates.map((rp) => (
                            <tr key={rp.plate_number}>
                              <td className="py-2.5 font-mono-code font-semibold text-[#0F242D] dark:text-white">{rp.plate_number}</td>
                              <td className="py-2.5 font-mono-code tabular-nums">{rp.fills}</td>
                              <td className="py-2.5 font-mono-code tabular-nums">{rp.total_liters}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* TAB: STATIONS & USERS */}
          {tab === 'stations_users' && isAdmin && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={handleCreateStation} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-3">
                  <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-[#13313D] dark:text-[#E5A93C]" />
                    إضافة واعتماد محطة جديدة
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      value={stName}
                      onChange={(e) => setStName(e.target.value)}
                      placeholder="اسم المحطة"
                      className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                    <input
                      type="text"
                      required
                      value={stCity}
                      onChange={(e) => setStCity(e.target.value)}
                      placeholder="المدينة (صنعاء / عدن / تعز...)"
                      className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={stArea}
                      onChange={(e) => setStArea(e.target.value)}
                      placeholder="المديرية / المنطقة"
                      className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                    <input
                      type="text"
                      value={stAddress}
                      onChange={(e) => setStAddress(e.target.value)}
                      placeholder="العنوان"
                      className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[42px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-5 py-2 text-sm font-semibold text-white dark:text-[#0F242D] cursor-pointer"
                  >
                    اعتماد المحطة
                  </button>
                </form>

                <form onSubmit={handleCreateUser} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-3">
                  <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#13313D] dark:text-[#E5A93C]" />
                    إنشاء حساب موظف محطة / مدير / دعم
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      value={uName}
                      onChange={(e) => setUName(e.target.value)}
                      placeholder="الاسم"
                      className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                    <input
                      type="tel"
                      required
                      dir="ltr"
                      value={uPhone}
                      onChange={(e) => setUPhone(e.target.value)}
                      placeholder="رقم الهاتف"
                      className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code text-right"
                    />
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={uPass}
                      onChange={(e) => setUPass(e.target.value)}
                      placeholder="كلمة المرور (6+ أحرف)"
                      className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                    <select
                      value={uRole}
                      onChange={(e) => setURole(e.target.value as typeof uRole)}
                      className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-sm bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white"
                    >
                      <option value="station_manager">مدير محطة</option>
                      <option value="station_staff">موظف محطة</option>
                      <option value="support">دعم ومراجع شكاوى</option>
                      <option value="driver">سائق</option>
                      <option value="admin">إدارة نظام</option>
                    </select>
                  </div>
                  {(uRole === 'station_manager' || uRole === 'station_staff') && (
                    <select
                      value={uStationId}
                      onChange={(e) => setUStationId(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-sm bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white"
                    >
                      {stations.map((s) => (
                        <option key={s.id} value={s.id}>
                          ربط بمحطة: {s.name} ({s.city})
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="submit"
                    className="min-h-[42px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-5 py-2 text-sm font-semibold text-white dark:text-[#0F242D] cursor-pointer"
                  >
                    إنشاء الحساب
                  </button>
                </form>
              </div>

              {/* Stations List */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3">المحطات المسجلة</h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {stations.map((s) => (
                    <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-[#0F242D] dark:text-white">
                          {s.name} · {s.city} ({s.area})
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">{s.address}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-semibold ${s.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                          {s.status === 'active' ? 'معتمدة' : s.status === 'pending' ? 'بانتظار الاعتماد' : 'موقوفة'}
                        </span>
                        {s.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => handleToggleStation(s.id, 'suspended')}
                            className="min-h-[36px] rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 px-3 py-1 text-xs font-semibold text-red-800 dark:text-red-300 cursor-pointer"
                          >
                            إيقاف
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleToggleStation(s.id, 'active')}
                            className="min-h-[36px] rounded-lg bg-emerald-700 px-3 py-1 text-xs font-semibold text-white cursor-pointer"
                          >
                            تفعيل
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Users & Priority Vehicles */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                  <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3">الحسابات</h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm max-h-80 overflow-y-auto">
                    {usersList.map((u) => (
                      <div key={u.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-[#0F242D] dark:text-white">
                            {u.name} <span className="font-mono-code text-xs text-slate-500 dark:text-slate-400">({u.phone})</span>
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {u.role} {u.station_name ? `· ${u.station_name}` : ''}
                          </div>
                        </div>
                        {u.id !== user.id && (
                          <button
                            type="button"
                            onClick={() => handleToggleUserStatus(u.id, u.status === 'suspended' ? 'active' : 'suspended')}
                            className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                              u.status === 'suspended'
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                                : 'bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-900'
                            }`}
                          >
                            {u.status === 'suspended' ? 'تفعيل' : 'إيقاف'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                  <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3">
                    المركبات وأولوية الطوارئ الموثقة (5%)
                  </h3>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm max-h-80 overflow-y-auto">
                    {vehiclesList.length === 0 ? (
                      <p className="text-slate-500 dark:text-slate-400">لا توجد مركبات مسجلة بعد.</p>
                    ) : (
                      vehiclesList.map((v) => (
                        <div key={v.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-mono-code font-bold text-[#0F242D] dark:text-white">{v.plate_number}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {v.owner_name} · {v.type === 'car' ? 'سيارة' : 'دراجة'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleTogglePriority(v.id, v.priority_flag)}
                            className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                              v.priority_flag === 1
                                ? 'bg-[#D9922B] text-[#0F242D]'
                                : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {v.priority_flag === 1 ? 'طوارئ موثقة ✓' : 'منح صفة طوارئ'}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: DIRECT STATION OPS */}
          {tab === 'station_ops' && isAdmin && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-4 flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-semibold text-[#0F242D] dark:text-white">اختر المحطة لإدارتها وتشغيلها مباشرة:</span>
                <select
                  value={selectedOpsStationId}
                  onChange={(e) => setSelectedOpsStationId(Number(e.target.value))}
                  className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-sm bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white font-semibold"
                >
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — {s.city}
                    </option>
                  ))}
                </select>
              </div>
              <StationOpsPortal user={user} overrideStationId={selectedOpsStationId} />
            </div>
          )}

          {/* TAB: BOOKINGS SEARCH */}
          {tab === 'bookings' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                  <FileSearch className="h-4 w-4 text-[#13313D] dark:text-[#E5A93C]" />
                  البحث برقم اللوحة أو الهاتف أو رمز الحجز
                </h3>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث..."
                  className="min-h-[42px] w-full sm:w-64 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-2 text-right">الدور</th>
                      <th className="py-2 text-right">اللوحة</th>
                      <th className="py-2 text-right">السائق</th>
                      <th className="py-2 text-right">المحطة</th>
                      <th className="py-2 text-right">الرمز</th>
                      <th className="py-2 text-right">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {bookingsResult.map((b) => (
                      <tr key={String(b.id)}>
                        <td className="py-2.5 font-mono-code tabular-nums">#{String(b.queue_number)}</td>
                        <td className="py-2.5 font-mono-code font-bold text-[#0F242D] dark:text-white">{String(b.plate_number)}</td>
                        <td className="py-2.5">
                          {String(b.driver_name)} <span className="text-xs text-slate-500 dark:text-slate-400">({String(b.driver_phone)})</span>
                        </td>
                        <td className="py-2.5">{String(b.station_name)}</td>
                        <td className="py-2.5 font-mono-code">{String(b.manual_code)}</td>
                        <td className="py-2.5 font-semibold">{String(b.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB: COMPLAINTS */}
          {tab === 'complaints' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white">إدارة ومراجعة الشكاوى</h3>
                <button
                  type="button"
                  disabled={exportingType !== null}
                  onClick={() => handleExportCsv('complaints')}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  تصدير CSV
                </button>
              </div>
              {complaints.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400">لا توجد شكاوى مسجلة.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 space-y-4">
                  {complaints.map((c) => (
                    <div key={c.id} className="pt-4 first:pt-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                        <span>
                          {c.driver_name} ({c.driver_phone}) · {c.station_name || 'عامة'}
                        </span>
                        <span className="font-semibold text-[#0F242D] dark:text-white">{c.status}</span>
                      </div>
                      <p className="text-sm text-slate-800 dark:text-slate-200">{c.message}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={replyDrafts[c.id] ?? c.reply ?? ''}
                          onChange={(e) => setReplyDrafts((d) => ({ ...d, [c.id]: e.target.value }))}
                          placeholder="اكتب الرد..."
                          className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => handleUpdateComplaint(c.id, 'in_review')}
                          className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-[#0F242D] dark:text-slate-200 cursor-pointer"
                        >
                          قيد المراجعة
                        </button>
                        <button
                          type="button"
                          onClick={() => handleUpdateComplaint(c.id, 'resolved')}
                          className="min-h-[40px] rounded-xl bg-emerald-700 px-3 text-xs font-semibold text-white cursor-pointer"
                        >
                          رد وإغلاق
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB: SETTINGS */}
          {tab === 'settings' && isAdmin && (
            <form onSubmit={handleSaveSettings} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
              <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white">الإعدادات العامة لقواعد العمل</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {settings.map((s) => (
                  <div key={s.key}>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{s.label}</label>
                    <input
                      type="text"
                      value={s.value}
                      onChange={(e) =>
                        setSettings((prev) =>
                          prev.map((row) => (row.key === s.key ? { ...row, value: e.target.value } : row))
                        )
                      }
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code"
                    />
                  </div>
                ))}
              </div>
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-6 py-2 text-sm font-semibold text-white dark:text-[#0F242D] cursor-pointer"
              >
                حفظ الإعدادات
              </button>
            </form>
          )}

          {/* TAB: AUDIT LOGS */}
          {tab === 'audit' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white">سجل التدقيق (غير قابل للتعديل)</h3>
                <button
                  type="button"
                  disabled={exportingType !== null}
                  onClick={() => handleExportCsv('audit')}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  تصدير CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-2 text-right">الوقت</th>
                      <th className="py-2 text-right">المنفذ</th>
                      <th className="py-2 text-right">العملية</th>
                      <th className="py-2 text-right">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                          {new Date(log.created_at).toLocaleString('ar-YE')}
                        </td>
                        <td className="py-2.5 font-medium text-[#0F242D] dark:text-white">
                          {log.actor_name} <span className="text-xs text-slate-400">({log.actor_role})</span>
                        </td>
                        <td className="py-2.5 font-mono-code text-xs text-[#13313D] dark:text-[#E5A93C]">{log.action}</td>
                        <td className="py-2.5 text-slate-700 dark:text-slate-300">{log.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
