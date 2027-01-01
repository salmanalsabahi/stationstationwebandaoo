import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  FileSearch,
  Flame,
  Fuel,
  Megaphone,
  MessageSquareWarning,
  Printer,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import type { AuthUser, Complaint } from '../types';
import { StationOpsPortal } from './StationOpsPortal';
import { WorkspaceShell, type SidebarNavItem } from './WorkspaceShell';

interface AdminPortalProps {
  user: AuthUser;
  nightMode: boolean;
  onToggleNightMode: () => void;
  onLogout: () => void;
}

type AdminTab =
  | 'overview'
  | 'broadcasts'
  | 'stations_users'
  | 'station_ops'
  | 'bookings'
  | 'complaints'
  | 'stress_test'
  | 'settings'
  | 'audit';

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

interface HourlyPoint {
  bucketKey: string;
  hourLabel: string;
  liters: number;
  regularLiters: number;
  emergencyLiters: number;
  exceptionLiters: number;
  fills: number;
}

interface AnomalyItem {
  id: string;
  level: 'high' | 'medium';
  title: string;
  detail: string;
  targetTab: AdminTab;
}

interface BroadcastRow {
  id: number;
  title: string;
  message: string;
  audience: 'all' | 'drivers' | 'stations';
  severity: 'info' | 'urgent';
  active: number;
  created_at: string;
  creator_name: string | null;
}

const ROLE_AR: Record<string, string> = {
  admin: 'إدارة شركة النفط',
  support: 'دعم ومراجع شكاوى',
  station_manager: 'مدير محطة',
  station_staff: 'موظف محطة',
  driver: 'سائق / عميل',
};

const BOOKING_STATUS_AR: Record<string, { label: string; cls: string }> = {
  booked: { label: 'محجوز', cls: 'text-slate-700 dark:text-slate-200' },
  called: { label: 'تم النداء', cls: 'text-amber-700 dark:text-amber-300' },
  arrived: { label: 'تم التحقق', cls: 'text-sky-700 dark:text-sky-300' },
  completed: { label: 'مكتمل', cls: 'text-emerald-700 dark:text-emerald-400' },
  no_show: { label: 'تغيب', cls: 'text-red-700 dark:text-red-400' },
  cancelled: { label: 'ملغي', cls: 'text-slate-500 dark:text-slate-400' },
  waitlisted: { label: 'قائمة انتظار', cls: 'text-amber-700 dark:text-amber-400' },
};

const AUDIENCE_AR: Record<string, string> = {
  all: 'الجميع (السائقون والمحطات)',
  drivers: 'السائقون فقط',
  stations: 'موظفو ومديرو المحطات فقط',
};

const TAB_TITLES: Record<AdminTab, { title: string; desc: string }> = {
  overview: {
    title: 'مركز القيادة والمطابقة اليومية',
    desc: 'مراقبة الصرف بالساعة، توازن الحصص بين البترول والديزل، ورصد التجاوزات والأعطال لحظياً.',
  },
  broadcasts: {
    title: 'التعميمات الرسمية ورادار التنبيهات',
    desc: 'إرسال توجيهات فورية تظهر مباشرة في تطبيق السائقين والمحطات ومتابعة الإنذارات التشغيلية.',
  },
  stations_users: {
    title: 'شبكة المحطات والصلاحيات',
    desc: 'اعتماد المحطات، تأسيس حسابات المديرين والموظفين، ومنح صفة أولوية الطوارئ (5%).',
  },
  station_ops: {
    title: 'الإشراف التشغيلي المباشر لمحطة',
    desc: 'معاينة وتشغيل حصة ودفعات أي محطة مباشرة عند الطوارئ أو التدخل الميداني.',
  },
  bookings: {
    title: 'سجل الحجوزات والتتبع الشامل',
    desc: 'بحث فوري برقم اللوحة أو الهاتف أو رمز التذكرة مع تصفية حسب مرحلة الدور.',
  },
  complaints: {
    title: 'مركز الشكاوى وجودة الخدمة',
    desc: 'مراجعة بلاغات السائقين والرد الرسمي عليها وتصدير تقارير الأداء.',
  },
  stress_test: {
    title: 'مختبر الموثوقية والتزامن',
    desc: 'اختبار عملي لثبات القفل الذري عند 100 طلب متزامن ومنع التكرار وازدواج التذاكر.',
  },
  settings: {
    title: 'قواعد العمل والتشغيل العامة',
    desc: 'ضبط سقوف التعبئة ومهل الوصول وساعات المنع ونسبة احتياطي الطوارئ على مستوى الشبكة.',
  },
  audit: {
    title: 'سجل التدقيق غير القابل للتعديل',
    desc: 'توثيق زمني كامل لكل القرارات التشغيلية وتعديلات الحصص والتعبئة الاستثنائية.',
  },
};

export function AdminPortal({ user, nightMode, onToggleNightMode, onLogout }: AdminPortalProps) {
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState<AdminTab>(isAdmin ? 'overview' : 'complaints');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Overview state
  const [overview, setOverview] = useState<{
    counts: Record<string, number>;
    peakBatch: { peak_batch: number; total_batches: number };
    fuelBreakdown?: {
      petrolAllocated: number;
      dieselAllocated: number;
      petrolLiters: number;
      dieselLiters: number;
    };
    hourlyActivity?: HourlyPoint[];
    anomalies?: AnomalyItem[];
    repeatPlates: Array<{ plate_number: string; fills: number; total_liters: number }>;
    stationSummaries: Array<{
      id: number;
      name: string;
      city: string;
      status: string;
      open_allocs: number;
      emergency_stopped_count?: number;
      allocated_liters: number;
      remaining_liters: number;
      petrol_remaining?: number;
      diesel_remaining?: number;
      regular_liters: number;
      emergency_liters: number;
      exception_liters: number;
      fueled_liters: number;
      exceptions_count: number;
      completed_fills?: number;
      no_show_count?: number;
      active_waiting_count?: number;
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
    broadcasts?: BroadcastRow[];
  } | null>(null);

  const [hoveredHour, setHoveredHour] = useState<HourlyPoint | null>(null);
  const [exportingType, setExportingType] = useState<'fueling' | 'reconciliation' | 'audit' | 'complaints' | null>(null);
  const [stressLoading, setStressLoading] = useState(false);
  const [stressReport, setStressReport] = useState<StressTestReport | null>(null);

  // Stations & Users state
  const [stations, setStations] = useState<AdminStation[]>([]);
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [vehiclesList, setVehiclesList] = useState<AdminVehicleRow[]>([]);
  const [selectedOpsStationId, setSelectedOpsStationId] = useState<number>(1);
  const [userSearch, setUserSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');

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

  // Broadcast form
  const [bcTitle, setBcTitle] = useState('');
  const [bcMessage, setBcMessage] = useState('');
  const [bcAudience, setBcAudience] = useState<'all' | 'drivers' | 'stations'>('all');
  const [bcSeverity, setBcSeverity] = useState<'info' | 'urgent'>('info');
  const [bcSending, setBcSending] = useState(false);

  // Bookings search + status filter
  const [searchQuery, setSearchQuery] = useState('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>('all');
  const [bookingsResult, setBookingsResult] = useState<Array<Record<string, unknown>>>([]);

  // Complaints
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [complaintFilter, setComplaintFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});

  // Settings & Audit
  const [settings, setSettings] = useState<SettingRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [auditSearch, setAuditSearch] = useState('');

  const loadTabData = useCallback(async () => {
    setRefreshing(true);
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
    } finally {
      setRefreshing(false);
    }
  }, [tab, searchQuery, isAdmin, uStationId]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  // Automatic 30-second live telemetry polling on Overview / Broadcasts
  useEffect(() => {
    if (tab !== 'overview' && tab !== 'broadcasts') return;
    const timer = window.setInterval(() => {
      loadTabData();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [tab, loadTabData]);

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

  const handlePublishBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setBcSending(true);
    try {
      const res = await apiRequest<{ ok: true; notifiedCount: number }>('/api/v1/admin/broadcast', {
        method: 'POST',
        body: {
          title: bcTitle,
          message: bcMessage,
          audience: bcAudience,
          severity: bcSeverity,
        },
      });
      setBcTitle('');
      setBcMessage('');
      setMsg({
        type: 'ok',
        text: `تم بث التعميم الرسمي بنجاح وإرسال تنبيه مباشر إلى ${res.notifiedCount} مستخدم.`,
      });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر نشر التعميم.' });
    } finally {
      setBcSending(false);
    }
  };

  const handleDeactivateBroadcast = async (id: number) => {
    await apiRequest(`/api/v1/admin/broadcast/${id}/deactivate`, { method: 'PATCH' });
    setMsg({ type: 'ok', text: 'تم إيقاف عرض التعميم من الشريط المثبت.' });
    await loadTabData();
  };

  const handleUpdateComplaint = async (id: number, status: 'in_review' | 'resolved') => {
    await apiRequest(`/api/v1/admin/complaints/${id}`, {
      method: 'PATCH',
      body: { status, reply: replyDrafts[id] ?? '' },
    });
    setMsg({ type: 'ok', text: 'تم تحديث حالة الشكوى وحفظ الرد.' });
    await loadTabData();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/v1/admin/settings', {
      method: 'PUT',
      body: { settings: settings.map((s) => ({ key: s.key, value: s.value })) },
    });
    setMsg({ type: 'ok', text: 'تم حفظ الإعدادات العامة بنجاح وتطبيقها على الحجوزات القادمة.' });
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

  const anomaliesCount = overview?.anomalies?.length ?? 0;
  const openComplaintsCount = overview?.counts.openComplaints ?? 0;

  const navItems: SidebarNavItem[] = useMemo(() => {
    const items: SidebarNavItem[] = [
      {
        id: 'overview',
        label: 'التقارير والمطابقة',
        icon: <Activity className="h-4 w-4" />,
        group: 'القيادة والرقابة',
      },
      {
        id: 'broadcasts',
        label: 'التعميمات والإنذار',
        icon: <Megaphone className="h-4 w-4" />,
        badge: anomaliesCount > 0 ? anomaliesCount : undefined,
        group: 'القيادة والرقابة',
      },
      {
        id: 'audit',
        label: 'سجل التدقيق',
        icon: <ClipboardList className="h-4 w-4" />,
        group: 'القيادة والرقابة',
      },
    ];

    if (isAdmin) {
      items.push(
        {
          id: 'stations_users',
          label: 'المحطات والموظفون',
          icon: <Building2 className="h-4 w-4" />,
          badge: stations.length > 0 ? stations.length : undefined,
          group: 'الشبكة والتشغيل',
        },
        {
          id: 'station_ops',
          label: 'إدارة وتشغيل محطة',
          icon: <ShieldCheck className="h-4 w-4" />,
          group: 'الشبكة والتشغيل',
        }
      );
    }

    items.push(
      {
        id: 'bookings',
        label: 'تتبع الحجوزات',
        icon: <Search className="h-4 w-4" />,
        group: 'الشبكة والتشغيل',
      },
      {
        id: 'complaints',
        label: 'الشكاوى والمراجعة',
        icon: <MessageSquareWarning className="h-4 w-4" />,
        badge: openComplaintsCount > 0 ? openComplaintsCount : undefined,
        group: 'الجودة والموثوقية',
      }
    );

    if (isAdmin) {
      items.push(
        {
          id: 'stress_test',
          label: 'اختبار الضغط والتزامن',
          icon: <Flame className="h-4 w-4" />,
          group: 'الجودة والموثوقية',
        },
        {
          id: 'settings',
          label: 'قواعد العمل العامة',
          icon: <Settings className="h-4 w-4" />,
          group: 'الجودة والموثوقية',
        }
      );
    }
    return items;
  }, [isAdmin, anomaliesCount, openComplaintsCount, stations.length]);

  const hourlyPoints = overview?.hourlyActivity ?? [];
  const maxHourlyLiters = Math.max(10, ...hourlyPoints.map((p) => p.liters));

  const filteredBookings = useMemo(() => {
    if (bookingStatusFilter === 'all') return bookingsResult;
    return bookingsResult.filter((b) => String(b.status) === bookingStatusFilter);
  }, [bookingsResult, bookingStatusFilter]);

  const filteredUsers = useMemo(() => {
    return usersList.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (userSearch.trim()) {
        const q = userSearch.trim().toLowerCase();
        return (
          u.name.toLowerCase().includes(q) ||
          u.phone.includes(q) ||
          (u.station_name || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [usersList, roleFilter, userSearch]);

  const filteredComplaints = useMemo(() => {
    if (complaintFilter === 'all') return complaints;
    if (complaintFilter === 'resolved') return complaints.filter((c) => c.status === 'resolved');
    return complaints.filter((c) => c.status !== 'resolved');
  }, [complaints, complaintFilter]);

  const filteredAuditLogs = useMemo(() => {
    if (!auditSearch.trim()) return auditLogs;
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter(
      (log) =>
        log.actor_name.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        (log.details || '').toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const petrolTotal = overview?.fuelBreakdown?.petrolAllocated ?? 0;
  const petrolUsed = overview?.fuelBreakdown?.petrolLiters ?? 0;
  const dieselTotal = overview?.fuelBreakdown?.dieselAllocated ?? 0;
  const dieselUsed = overview?.fuelBreakdown?.dieselLiters ?? 0;

  const currentHeader = TAB_TITLES[tab];

  return (
    <WorkspaceShell
      user={user}
      roleLabel={isAdmin ? 'إدارة شركة النفط' : 'الدعم والرقابة'}
      portalSubtitle="شركة النفط اليمنية · نظام دورك"
      navItems={navItems}
      activeNavId={tab}
      onSelectNav={(id) => setTab(id as AdminTab)}
      pageTitle={currentHeader.title}
      pageDescription={currentHeader.desc}
      nightMode={nightMode}
      onToggleNightMode={onToggleNightMode}
      onLogout={onLogout}
      sidebarExtra={
        isAdmin ? (
          <button
            type="button"
            onClick={handleRunScheduler}
            className="w-full min-h-[42px] flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-white/10 whitespace-nowrap cursor-pointer"
          >
            <Clock className="h-4 w-4 text-[#E5A93C]" />
            <span>تشغيل المجدول الآن</span>
          </button>
        ) : undefined
      }
      headerActions={
        <>
          <button
            type="button"
            onClick={loadTabData}
            className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث مباشر</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="hidden sm:inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#13313D] dark:bg-[#E5A93C] px-4 py-2 text-xs font-bold text-white dark:text-[#0F242D] hover:opacity-95 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>طباعة التقرير</span>
          </button>
        </>
      }
    >
      <div className="space-y-6">
        {msg && (
          <div
            role="status"
            className={`rounded-2xl border p-4 text-sm font-medium flex items-center justify-between gap-3 ${
              msg.type === 'ok'
                ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-red-900 dark:text-red-200'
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

        {/* TAB: OVERVIEW */}
        {tab === 'overview' && overview && (
          <div className="space-y-6">
            {/* Primary KPI Row */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                <div className="text-xs text-slate-500 dark:text-slate-400">المحطات والحصص المفتوحة</div>
                <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-1.5 tabular-nums">
                  {overview.counts.activeStations} / {overview.counts.openAllocations}
                </div>
                <div className="text-xs text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                  أقصى دفعة: {overview.peakBatch.peak_batch} مركبة
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                <div className="text-xs text-slate-500 dark:text-slate-400">إنجاز الحجوزات الفعلي</div>
                <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-1.5 tabular-nums">
                  {overview.counts.completedBookings} / {overview.counts.totalBookings}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  {overview.counts.totalBookings > 0
                    ? `نسبة الإتمام ${Math.round((overview.counts.completedBookings / overview.counts.totalBookings) * 100)}%`
                    : 'لا حجوزات بعد'}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                <div className="text-xs text-slate-500 dark:text-slate-400">المصروف العادي</div>
                <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-1.5 tabular-nums">
                  {(overview.counts.regularFueledLiters ?? 0).toLocaleString('en-US')} لتر
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  {overview.counts.noShowBookings} غياب · {overview.counts.cancelledBookings} ملغي
                </div>
              </div>

              <div className="rounded-2xl border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/60 dark:bg-amber-950/25 p-5">
                <div className="text-xs font-semibold text-amber-900 dark:text-amber-300">حصة الطوارئ (5%)</div>
                <div className="font-mono-code text-2xl font-bold text-[#0F242D] dark:text-white mt-1.5 tabular-nums">
                  {(overview.counts.emergencyPriorityLiters ?? 0).toLocaleString('en-US')} لتر
                </div>
                <div className="text-xs text-amber-900/80 dark:text-amber-200/80 mt-1 tabular-nums">
                  {overview.counts.emergencyPriorityFills ?? 0} تعبئة · احتياطي {overview.counts.emergencyReserveTotal ?? 0}
                </div>
              </div>

              <div className="col-span-2 lg:col-span-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                <div className="text-xs text-slate-500 dark:text-slate-400">الاستثناءات والشكاوى</div>
                <div className="font-mono-code text-2xl font-bold text-red-700 dark:text-red-400 mt-1.5 tabular-nums">
                  {overview.counts.manualExceptions} / {overview.counts.openComplaints ?? 0}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                  {overview.counts.manualExceptionLiters ?? 0} لتر يدوي · {overview.counts.resolvedComplaints ?? 0} شكوى محلولة
                </div>
              </div>
            </div>

            {/* Visual Analytics Row: 12-Hour Pump Throughput SVG + Fuel Breakdown + Anomaly Radar */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
              {/* Interactive 12-Hour Pump Throughput Chart */}
              <div className="xl:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 flex flex-col justify-between">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                      حركة الصرف على الطرمبات (آخر 12 ساعة)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      توزيع اللترات بين الصرف العادي وطوارئ 5% والاستثناءات اليدوية
                    </p>
                  </div>
                  <div className="text-left text-xs tabular-nums">
                    {hoveredHour ? (
                      <div className="font-semibold text-[#13313D] dark:text-[#E5A93C]">
                        الساعة {hoveredHour.hourLabel} · {hoveredHour.liters} لتر ({hoveredHour.fills} مركبة)
                      </div>
                    ) : (
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>عادي (أزرق نفطي)</span>
                        <span>·</span>
                        <span className="text-amber-700 dark:text-amber-300">طوارئ 5%</span>
                        <span>·</span>
                        <span className="text-red-700 dark:text-red-400">استثناء</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* SVG Stacked Bar Chart */}
                <div className="w-full pt-2">
                  <div className="grid grid-cols-12 gap-2 items-end h-44 border-b border-slate-200 dark:border-slate-800 pb-2">
                    {hourlyPoints.map((pt) => {
                      const regH = Math.round((pt.regularLiters / maxHourlyLiters) * 100);
                      const emgH = Math.round((pt.emergencyLiters / maxHourlyLiters) * 100);
                      const excH = Math.round((pt.exceptionLiters / maxHourlyLiters) * 100);
                      const isHovered = hoveredHour?.bucketKey === pt.bucketKey;
                      return (
                        <button
                          key={pt.bucketKey}
                          type="button"
                          onMouseEnter={() => setHoveredHour(pt)}
                          onMouseLeave={() => setHoveredHour(null)}
                          onFocus={() => setHoveredHour(pt)}
                          className={`group flex flex-col items-center justify-end h-full rounded-t-lg transition-colors cursor-pointer ${
                            isHovered ? 'bg-slate-100/80 dark:bg-white/5' : ''
                          }`}
                          aria-label={`الساعة ${pt.hourLabel}: ${pt.liters} لتر`}
                        >
                          <div className="w-full max-w-[26px] flex flex-col-reverse justify-start items-stretch gap-[1px] h-[142px]">
                            {pt.liters === 0 ? (
                              <div className="h-[3px] w-full rounded-full bg-slate-200 dark:bg-slate-800" />
                            ) : (
                              <>
                                {pt.regularLiters > 0 && (
                                  <div
                                    style={{ height: `${Math.max(6, regH)}%` }}
                                    className="w-full rounded-t-sm bg-[#13313D] dark:bg-[#38BDF8]"
                                  />
                                )}
                                {pt.emergencyLiters > 0 && (
                                  <div
                                    style={{ height: `${Math.max(5, emgH)}%` }}
                                    className="w-full bg-[#D9922B]"
                                  />
                                )}
                                {pt.exceptionLiters > 0 && (
                                  <div
                                    style={{ height: `${Math.max(5, excH)}%` }}
                                    className="w-full rounded-t-sm bg-red-600 dark:bg-red-500"
                                  />
                                )}
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-12 gap-2 pt-2">
                    {hourlyPoints.map((pt, idx) => (
                      <div
                        key={pt.bucketKey}
                        className="text-center font-mono-code text-[10px] text-slate-500 dark:text-slate-400 tabular-nums"
                      >
                        {idx % 2 === 0 ? pt.hourLabel : ''}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Fuel Type Split (Petrol vs Diesel) */}
                <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-[#0F242D] dark:text-white flex items-center gap-1.5">
                        <Fuel className="h-3.5 w-3.5 text-[#13313D] dark:text-[#E5A93C]" />
                        بترول (بنزين)
                      </span>
                      <span className="font-mono-code tabular-nums text-slate-600 dark:text-slate-300">
                        {petrolUsed.toLocaleString('en-US')} / {petrolTotal.toLocaleString('en-US')} لتر
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#13313D] dark:bg-[#E5A93C] transition-all"
                        style={{
                          width: `${petrolTotal > 0 ? Math.min(100, Math.round((petrolUsed / petrolTotal) * 100)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-[#0F242D] dark:text-white flex items-center gap-1.5">
                        <Fuel className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                        ديزل (سولار)
                      </span>
                      <span className="font-mono-code tabular-nums text-slate-600 dark:text-slate-300">
                        {dieselUsed.toLocaleString('en-US')} / {dieselTotal.toLocaleString('en-US')} لتر
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-700 dark:bg-emerald-500 transition-all"
                        style={{
                          width: `${dieselTotal > 0 ? Math.min(100, Math.round((dieselUsed / dieselTotal) * 100)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Anomaly & Integrity Radar */}
              <div className="xl:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 flex flex-col">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                      رادار النزاهة والإنذارات المبكرة
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      رصد تلقائي للتوقفات الطارئة، التعبئة اليدوية، وتأخر الدفعات
                    </p>
                  </div>
                  <span className="font-mono-code text-xs font-bold tabular-nums text-[#13313D] dark:text-[#E5A93C]">
                    {anomaliesCount} تنبيه
                  </span>
                </div>

                {!overview.anomalies || overview.anomalies.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/50">
                    <CheckCircle2 className="h-8 w-8 text-emerald-700 dark:text-emerald-400 mb-2" />
                    <div className="font-semibold text-sm text-emerald-950 dark:text-emerald-200">
                      جميع المحطات والطرمبات تعمل بانضباط كامل
                    </div>
                    <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80 mt-1">
                      لا توجد توقفات طارئة نشطة أو دفعات متأخرة أو شكاوى مفتوحة الآن.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 flex-1 overflow-y-auto max-h-72">
                    {overview.anomalies.map((an) => (
                      <div key={an.id} className="py-3 first:pt-1 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            {an.level === 'high' ? (
                              <ShieldAlert className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />
                            ) : (
                              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                            )}
                            <span className="text-sm font-semibold text-[#0F242D] dark:text-white">
                              {an.title}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 pr-6">
                            {an.detail}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTab(an.targetTab)}
                          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-[#13313D] dark:text-[#E5A93C] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <span>معاينة</span>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-3 mt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 print:hidden">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    التعميمات النشطة: {(overview.broadcasts ?? []).filter((b) => b.active === 1).length}
                  </span>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setTab('broadcasts')}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#13313D] dark:text-[#E5A93C] hover:underline cursor-pointer"
                    >
                      <Megaphone className="h-3.5 w-3.5" />
                      <span>إرسال تعميم رسمي للشبكة</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Unified Daily Quantity Reconciliation & Live Station Readiness */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                    جدول مطابقة الكميات وجاهزية المحطات الموحد
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    يربط المعتمد والمصروف الفعلي (العادي + طوارئ 5% + الاستثناءات) بالرصيد المتبقي وحالة الطابور لكل محطة.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 print:hidden">
                  <button
                    type="button"
                    disabled={exportingType !== null}
                    onClick={() => handleExportCsv('reconciliation')}
                    className="min-h-[38px] inline-flex items-center gap-2 rounded-xl bg-[#13313D] dark:bg-[#D9922B] px-3.5 py-1.5 text-xs font-semibold text-white dark:text-[#0F242D] disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {exportingType === 'reconciliation' ? 'جاري التصدير...' : 'تصدير المطابقة (CSV)'}
                  </button>
                  <button
                    type="button"
                    disabled={exportingType !== null}
                    onClick={() => handleExportCsv('fueling')}
                    className="min-h-[38px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    سجل التعبئات
                  </button>
                </div>
              </div>

              {overview.stationSummaries.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center">
                  <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">
                    لم تُضف أي محطة بعد في الشبكة.
                  </p>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setTab('stations_users')}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#13313D] dark:bg-[#E5A93C] px-4 py-2 text-xs font-bold text-white dark:text-[#0F242D] cursor-pointer"
                    >
                      <Building2 className="h-4 w-4" />
                      إضافة واعتماد أول محطة
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 text-right">المحطة</th>
                        <th className="py-2.5 text-right">بالانتظار / إتمام</th>
                        <th className="py-2.5 text-right">المعتمد</th>
                        <th className="py-2.5 text-right">العادي</th>
                        <th className="py-2.5 text-right">طوارئ 5%</th>
                        <th className="py-2.5 text-right">استثناءات</th>
                        <th className="py-2.5 text-right">المتبقي (بترول / ديزل)</th>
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
                            <td className="py-3 whitespace-nowrap">
                              <div className="font-semibold text-[#0F242D] dark:text-white">{s.name}</div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {s.city} · {s.open_allocs} مفتوحة
                                {Number(s.emergency_stopped_count ?? 0) > 0 ? ' · إيقاف طارئ' : ''}
                              </div>
                            </td>
                            <td className="py-3 font-mono-code text-xs tabular-nums whitespace-nowrap">
                              <span className="font-bold text-[#0F242D] dark:text-white">
                                {s.active_waiting_count ?? 0} بالدور
                              </span>
                              <span className="text-slate-400"> / {s.completed_fills ?? 0} تام</span>
                            </td>
                            <td className="py-3 font-mono-code tabular-nums">{allocated.toLocaleString('en-US')}</td>
                            <td className="py-3 font-mono-code tabular-nums">{Number(s.regular_liters ?? 0).toLocaleString('en-US')}</td>
                            <td className="py-3 font-mono-code tabular-nums text-amber-700 dark:text-amber-400">
                              {Number(s.emergency_liters ?? 0).toLocaleString('en-US')}
                            </td>
                            <td className="py-3 font-mono-code tabular-nums text-red-700 dark:text-red-400">
                              {Number(s.exception_liters ?? 0).toLocaleString('en-US')} ({s.exceptions_count})
                            </td>
                            <td className="py-3 font-mono-code text-xs tabular-nums whitespace-nowrap">
                              <div className="font-bold text-[#0F242D] dark:text-white">{remaining.toLocaleString('en-US')} لتر</div>
                              <div className="text-slate-500 dark:text-slate-400">
                                ب {Number(s.petrol_remaining ?? 0).toLocaleString('en-US')} · د {Number(s.diesel_remaining ?? 0).toLocaleString('en-US')}
                              </div>
                            </td>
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
              )}
            </div>

            {/* Out-of-Queue Exceptions & Repeat Plates */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5">
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-1">
                  الاستثناءات اليدوية خارج الدور
                </h2>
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
                              · {ex.station_name} · {ex.staff_name}
                            </span>
                          </div>
                          <div className="text-xs text-red-700 dark:text-red-300 mt-1">السبب: {ex.exception_reason}</div>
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
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-1">
                  مراقبة تكرار اللوحات المستفيدة
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                  أعلى اللوحات تكراراً في التعبئة لمراجعة الالتزام بسقف الاستهلاك وفترة المنع.
                </p>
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

        {/* TAB: BROADCASTS & ALERTS */}
        {tab === 'broadcasts' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {isAdmin && (
              <form
                onSubmit={handlePublishBroadcast}
                className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4"
              >
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                    <Megaphone className="h-4 w-4 text-[#D9922B]" />
                    إصدار تعميم رسمي للشبكة
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    يظهر فوراً كشريط عاجل في تطبيق فلاتر لدى السائقين أو موظفي المحطات ويرسل إشعاراً داخل التطبيق.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">عنوان التعميم</label>
                  <input
                    type="text"
                    required
                    value={bcTitle}
                    onChange={(e) => setBcTitle(e.target.value)}
                    placeholder="مثال: مواعيد الضخ المسائية أو تنبيه هام للسائقين"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">نص الرسالة</label>
                  <textarea
                    required
                    rows={3}
                    value={bcMessage}
                    onChange={(e) => setBcMessage(e.target.value)}
                    placeholder="اكتب التوجيه الرسمي بوضوح..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white p-3 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">الفئة المستهدفة</label>
                    <select
                      value={bcAudience}
                      onChange={(e) => setBcAudience(e.target.value as 'all' | 'drivers' | 'stations')}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    >
                      <option value="all">الجميع (سائقون ومحطات)</option>
                      <option value="drivers">السائقون فقط</option>
                      <option value="stations">موظفو المحطات فقط</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">مستوى الأهمية</label>
                    <select
                      value={bcSeverity}
                      onChange={(e) => setBcSeverity(e.target.value as 'info' | 'urgent')}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    >
                      <option value="info">توجيه رسمي</option>
                      <option value="urgent">تنبيه عاجل</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={bcSending}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#13313D] dark:bg-[#E5A93C] px-5 py-2 text-sm font-bold text-white dark:text-[#0F242D] disabled:opacity-50 cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                  <span>{bcSending ? 'جاري النشر...' : 'اعتماد وبث التعميم الآن'}</span>
                </button>
              </form>
            )}

            <div className={`${isAdmin ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-6`}>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-3">
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">سجل التعميمات الصادرة</h2>
                {!overview?.broadcasts || overview.broadcasts.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">لم تُصدر أي تعميمات رسمية حتى الآن.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {overview.broadcasts.map((b) => (
                      <div key={b.id} className="py-3.5 first:pt-1 flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 max-w-xl">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-xs font-bold ${
                                b.severity === 'urgent' ? 'text-red-700 dark:text-red-400' : 'text-[#13313D] dark:text-[#E5A93C]'
                              }`}
                            >
                              {b.severity === 'urgent' ? 'عاجل' : 'توجيه'}
                            </span>
                            <span className="font-semibold text-sm text-[#0F242D] dark:text-white">{b.title}</span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              · {AUDIENCE_AR[b.audience] || b.audience}
                            </span>
                          </div>
                          <p className="text-sm text-slate-700 dark:text-slate-300">{b.message}</p>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {new Date(b.created_at).toLocaleString('ar-YE')} · {b.active === 1 ? 'ظاهر الآن في التطبيقات' : 'مؤرشف'}
                          </div>
                        </div>
                        {isAdmin && b.active === 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeactivateBroadcast(b.id)}
                            className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            إيقاف العرض
                          </button>
                        )}
                      </div>
                    ))}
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
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-[#13313D] dark:text-[#E5A93C]" />
                  إضافة واعتماد محطة جديدة
                </h2>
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
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#13313D] dark:text-[#E5A93C]" />
                  إنشاء حساب موظف محطة / مدير / دعم
                </h2>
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
              <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3">المحطات المسجلة</h2>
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
                      <span
                        className={`text-xs font-semibold ${
                          s.status === 'active' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {s.status === 'active' ? 'معتمدة' : s.status === 'pending' ? 'بانتظار الاعتماد' : 'موقوفة'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedOpsStationId(s.id);
                          setTab('station_ops');
                        }}
                        className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-semibold text-[#0F242D] dark:text-slate-200 cursor-pointer"
                      >
                        تشغيل مباشر
                      </button>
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
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                    الحسابات ({filteredUsers.length})
                  </h2>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="بحث بالاسم أو الهاتف..."
                      className="min-h-[36px] w-40 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-2.5"
                    />
                    <select
                      value={roleFilter}
                      onChange={(e) => setRoleFilter(e.target.value)}
                      className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs px-2"
                    >
                      <option value="all">كل الأدوار</option>
                      <option value="station_manager">مديرو المحطات</option>
                      <option value="station_staff">موظفو المحطات</option>
                      <option value="driver">السائقون</option>
                      <option value="support">الدعم</option>
                    </select>
                  </div>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm max-h-80 overflow-y-auto">
                  {filteredUsers.map((u) => (
                    <div key={u.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#0F242D] dark:text-white">
                          {u.name} <span className="font-mono-code text-xs text-slate-500 dark:text-slate-400">({u.phone})</span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {ROLE_AR[u.role] || u.role} {u.station_name ? `· ${u.station_name}` : ''}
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
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white mb-3">
                  المركبات وأولوية الطوارئ الموثقة (5%)
                </h2>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm max-h-80 overflow-y-auto">
                  {vehiclesList.length === 0 ? (
                    <p className="text-slate-500 dark:text-slate-400">لا توجد مركبات مسجلة بعد.</p>
                  ) : (
                    vehiclesList.map((v) => (
                      <div key={v.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-mono-code font-bold text-[#0F242D] dark:text-white">{v.plate_number}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {v.owner_name} · {v.type === 'car' ? 'سيارة' : 'دراجة'} ·{' '}
                            {v.fuel_type === 'petrol' ? 'بترول' : 'ديزل'}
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
              <span className="text-sm font-semibold text-[#0F242D] dark:text-white">
                اختر المحطة لإدارتها وتشغيلها مباشرة:
              </span>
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
            <StationOpsPortal
              user={user}
              overrideStationId={selectedOpsStationId}
              nightMode={nightMode}
              onToggleNightMode={onToggleNightMode}
            />
          </div>
        )}

        {/* TAB: BOOKINGS SEARCH */}
        {tab === 'bookings' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                <FileSearch className="h-4 w-4 text-[#13313D] dark:text-[#E5A93C]" />
                البحث برقم اللوحة أو الهاتف أو رمز الحجز
              </h2>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باللوحة أو الهاتف أو الرمز..."
                className="min-h-[42px] w-full sm:w-72 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-900/60 p-1">
              {[
                ['all', 'الكل'],
                ['booked', 'محجوز'],
                ['called', 'تم النداء'],
                ['arrived', 'تم التحقق'],
                ['completed', 'مكتمل'],
                ['no_show', 'تغيب'],
                ['waitlisted', 'انتظار'],
              ].map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setBookingStatusFilter(val)}
                  className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    bookingStatusFilter === val
                      ? 'bg-white dark:bg-[#102630] text-[#0F242D] dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:text-[#0F242D] dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-2 text-right">الدور</th>
                    <th className="py-2 text-right">اللوحة</th>
                    <th className="py-2 text-right">السائق</th>
                    <th className="py-2 text-right">المحطة</th>
                    <th className="py-2 text-right">الرمز اليدوي</th>
                    <th className="py-2 text-right">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredBookings.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                        لا توجد حجوزات مطابقة لعوامل التصفية الحالية.
                      </td>
                    </tr>
                  ) : (
                    filteredBookings.map((b) => {
                      const rawStatus = String(b.status);
                      const statusMeta = BOOKING_STATUS_AR[rawStatus] || {
                        label: rawStatus,
                        cls: 'text-slate-700 dark:text-slate-200',
                      };
                      return (
                        <tr key={String(b.id)}>
                          <td className="py-2.5 font-mono-code tabular-nums">#{String(b.queue_number)}</td>
                          <td className="py-2.5 font-mono-code font-bold text-[#0F242D] dark:text-white">{String(b.plate_number)}</td>
                          <td className="py-2.5">
                            {String(b.driver_name)} <span className="text-xs text-slate-500 dark:text-slate-400">({String(b.driver_phone)})</span>
                          </td>
                          <td className="py-2.5">{String(b.station_name)}</td>
                          <td className="py-2.5 font-mono-code">{String(b.manual_code)}</td>
                          <td className={`py-2.5 font-semibold ${statusMeta.cls}`}>{statusMeta.label}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: COMPLAINTS */}
        {tab === 'complaints' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">إدارة ومراجعة الشكاوى</h2>
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1">
                  {(
                    [
                      ['all', 'الكل'],
                      ['open', 'مفتوحة'],
                      ['resolved', 'محلولة'],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setComplaintFilter(val)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                        complaintFilter === val
                          ? 'bg-white dark:bg-[#102630] text-[#0F242D] dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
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
            {filteredComplaints.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">لا توجد شكاوى في هذا التصنيف.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 space-y-4">
                {filteredComplaints.map((c) => (
                  <div key={c.id} className="pt-4 first:pt-0 space-y-2">
                    <div className="flex flex-wrap items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>
                        {c.driver_name} ({c.driver_phone}) · {c.station_name || 'عامة'}
                      </span>
                      <span
                        className={`font-semibold ${
                          c.status === 'resolved' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {c.status === 'resolved' ? 'تم الحل ✓' : c.status === 'in_review' ? 'قيد المراجعة' : 'مفتوحة'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-800 dark:text-slate-200">{c.message}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={replyDrafts[c.id] ?? c.reply ?? ''}
                        onChange={(e) => setReplyDrafts((d) => ({ ...d, [c.id]: e.target.value }))}
                        placeholder="اكتب الرد الرسمي..."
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

        {/* TAB: STRESS TEST */}
        {tab === 'stress_test' && isAdmin && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                  <Flame className="h-5 w-5 text-[#D9922B]" />
                  اختبار الضغط والتزامن — محاكاة 100 طلب على آخر مقعد
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-2xl">
                  ينشئ بيئة اختبار معزولة بدفعة سعتها 10 فيها 9 محجوزين، ويطلق 100 طلب متزامن مع فحص Idempotency ومنع تكرار اللوحة ثم ينظف بيانات الاختبار تلقائياً دون التأثير على بيانات المحطات الحقيقية.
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
                className={`rounded-xl border p-4 space-y-4 ${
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
                  <div className="rounded-lg bg-white/85 dark:bg-slate-900/70 p-3 border border-slate-200/80 dark:border-slate-700">
                    <div className="text-slate-500 dark:text-slate-400">فائزو المقعد الأخير</div>
                    <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white tabular-nums mt-0.5">
                      {stressReport.seatWinners} / 1
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/85 dark:bg-slate-900/70 p-3 border border-slate-200/80 dark:border-slate-700">
                    <div className="text-slate-500 dark:text-slate-400">الإشغال النهائي</div>
                    <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white tabular-nums mt-0.5">
                      {stressReport.finalBookedCount} / {stressReport.batchCapacity}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/85 dark:bg-slate-900/70 p-3 border border-slate-200/80 dark:border-slate-700">
                    <div className="text-slate-500 dark:text-slate-400">قائمة الانتظار</div>
                    <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white tabular-nums mt-0.5">
                      {stressReport.waitlisted}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/85 dark:bg-slate-900/70 p-3 border border-slate-200/80 dark:border-slate-700">
                    <div className="text-slate-500 dark:text-slate-400">مرفوض عند الامتلاء</div>
                    <div className="font-mono-code text-base font-bold text-[#0F242D] dark:text-white tabular-nums mt-0.5">
                      {stressReport.rejected}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/85 dark:bg-slate-900/70 p-3 border border-slate-200/80 dark:border-slate-700">
                    <div className="text-slate-500 dark:text-slate-400">ثبات Idempotency (×10)</div>
                    <div className="font-mono-code text-base font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {stressReport.idempotencyConsistent ? 'متطابق ✓' : 'مختلف ✗'}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/85 dark:bg-slate-900/70 p-3 border border-slate-200/80 dark:border-slate-700">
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

        {/* TAB: SETTINGS */}
        {tab === 'settings' && isAdmin && (
          <form onSubmit={handleSaveSettings} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
            <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">الإعدادات العامة لقواعد العمل</h2>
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
              <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">سجل التدقيق (غير قابل للتعديل)</h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="تصفية بالمنفذ أو العملية..."
                  className="min-h-[38px] w-48 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs"
                />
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
                  {filteredAuditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString('ar-YE')}
                      </td>
                      <td className="py-2.5 font-medium text-[#0F242D] dark:text-white">
                        {log.actor_name} <span className="text-xs text-slate-400">({ROLE_AR[log.actor_role] || log.actor_role})</span>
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
    </WorkspaceShell>
  );
}
