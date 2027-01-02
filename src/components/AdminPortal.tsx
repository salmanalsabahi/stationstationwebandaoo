import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BellRing,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSearch,
  Flame,
  Fuel,
  Globe,
  Home,
  KeyRound,
  Layers,
  Megaphone,
  MessageSquareWarning,
  Pause,
  Pencil,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../api';
import type { AllocationPreview, AuthUser, Complaint, MobileAppConfig } from '../types';
import { StationOpsPortal } from './StationOpsPortal';
import { WorkspaceShell, type SidebarNavItem } from './WorkspaceShell';

interface AdminPortalProps {
  user: AuthUser;
  onUserUpdated?: (u: AuthUser) => void;
  companyName?: string;
  companyTagline?: string;
  nightMode: boolean;
  onToggleNightMode: () => void;
  onLogout: () => void;
}

type AdminTab =
  | 'overview'
  | 'station_ops'
  | 'allocations'
  | 'bookings'
  | 'stations'
  | 'users'
  | 'reports'
  | 'complaints'
  | 'broadcasts'
  | 'audit'
  | 'stress_test'
  | 'mobile_app'
  | 'settings';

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
  code: string | null;
  name: string;
  governorate: string;
  city: string;
  area: string;
  address: string;
  phone: string;
  pumps_car: number;
  pumps_motorcycle: number;
  status: 'pending' | 'active' | 'suspended';
  approved_at: string | null;
  staff_count?: number;
  open_allocs_count?: number;
  today_bookings_count?: number;
}

interface AdminUserRow {
  id: number;
  name: string;
  phone: string;
  role: string;
  status: string;
  no_show_count: number;
  last_login_at: string | null;
  created_at: string;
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

interface AdminAllocationRow {
  id: number;
  station_id: number;
  station_name: string;
  station_code: string | null;
  station_city: string;
  fuel_type: 'petrol' | 'diesel';
  total_liters: number;
  remaining_liters: number;
  starts_at: string;
  ends_at: string;
  status: 'draft' | 'open' | 'closed' | 'paused' | 'emergency_stopped';
  car_share_percent: number;
  max_liters_car: number;
  max_liters_motorcycle: number;
  pumps_car: number;
  pumps_motorcycle: number;
  batches_count: number;
  active_bookings_count: number;
}

interface LiveBatchRow {
  id: number;
  allocation_id: number;
  station_id: number;
  station_name: string;
  station_code: string | null;
  fuel_type: 'petrol' | 'diesel';
  vehicle_type: 'car' | 'motorcycle';
  batch_number: number;
  scheduled_at: string;
  capacity: number;
  booked_count: number;
  status: string;
}

interface ReportsData {
  range: 'today' | '7d' | '30d';
  dateFrom: string;
  dateTo: string;
  kpis: {
    totalBookings: number;
    completedBookings: number;
    fuelingCount: number;
    fueledLiters: number;
    noShowCount: number;
    expiredCount: number;
    cancelledCount: number;
    complaintsCount: number;
  };
  fairness: {
    plannedCarPercent: number;
    plannedMotoPercent: number;
    actualCarLiters: number;
    actualMotoLiters: number;
    actualCarPercent: number;
    actualMotoPercent: number;
    totalFueledLiters: number;
  };
  statusBreakdown: Array<{
    status: string;
    label: string;
    count: number;
    percent: number;
  }>;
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
  targetTab: string;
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

interface GlobalSearchResult {
  query: string;
  bookings: Array<Record<string, unknown>>;
  users: AdminUserRow[];
  stations: AdminStation[];
}

const ROLE_AR: Record<string, string> = {
  admin: 'إدارة النظام',
  support: 'دعم ومراجع شكاوى',
  station_manager: 'مدير محطة',
  station_staff: 'موظف محطة',
  driver: 'سائق',
};

const USER_STATUS_AR: Record<string, { label: string; cls: string }> = {
  active: { label: 'نشط', cls: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' },
  restricted: { label: 'مقيّد مؤقتاً', cls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300' },
  suspended: { label: 'موقوف', cls: 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300' },
};

const STATION_STATUS_AR: Record<string, { label: string; cls: string }> = {
  active: { label: 'نشطة', cls: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' },
  pending: { label: 'مسودة', cls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300' },
  suspended: { label: 'موقوفة', cls: 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300' },
};

const ALLOC_STATUS_AR: Record<string, { label: string; cls: string }> = {
  open: { label: 'مفتوحة', cls: 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' },
  paused: { label: 'متوقفة مؤقتاً', cls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300' },
  emergency_stopped: { label: 'إيقاف طارئ', cls: 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300' },
  closed: { label: 'مغلقة', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300' },
  draft: { label: 'مسودة', cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300' },
};

const BOOKING_STATUS_AR: Record<string, { label: string; cls: string }> = {
  waiting: { label: 'قيد التأكيد', cls: 'text-slate-700 dark:text-slate-200' },
  booked: { label: 'محجوز', cls: 'text-slate-700 dark:text-slate-200' },
  called: { label: 'تم النداء', cls: 'text-amber-700 dark:text-amber-300' },
  arrived: { label: 'تم التحقق', cls: 'text-sky-700 dark:text-sky-300' },
  completed: { label: 'مكتمل', cls: 'text-emerald-700 dark:text-emerald-400' },
  no_show: { label: 'لم يحضر', cls: 'text-red-700 dark:text-red-400' },
  cancelled: { label: 'ملغي', cls: 'text-slate-500 dark:text-slate-400' },
  waitlisted: { label: 'قائمة انتظار', cls: 'text-amber-700 dark:text-amber-400' },
  expired: { label: 'منتهي', cls: 'text-slate-400 dark:text-slate-500' },
};

const AUDIENCE_AR: Record<string, string> = {
  all: 'الجميع (السائقون والمحطات)',
  drivers: 'السائقون فقط',
  stations: 'موظفو ومديرو المحطات فقط',
};

function formatDateTimeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultWindowInputs() {
  const now = new Date();
  const end = new Date(now.getTime() + 4 * 60 * 60 * 1000);
  const toLocal = (d: Date) => {
    const off = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - off).toISOString().slice(0, 16);
  };
  return { start: toLocal(now), end: toLocal(end) };
}

export function AdminPortal({
  user,
  onUserUpdated,
  companyName,
  companyTagline,
  nightMode,
  onToggleNightMode,
  onLogout,
}: AdminPortalProps) {
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState<AdminTab>(isAdmin ? 'overview' : 'complaints');
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Global top search
  const [globalQuery, setGlobalQuery] = useState('');
  const [globalSearchRes, setGlobalSearchRes] = useState<GlobalSearchResult | null>(null);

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
  const [appConfig, setAppConfig] = useState<MobileAppConfig>({
    googlePlayUrl: '',
    appStoreUrl: '',
    apkUrl: '',
    huaweiUrl: '',
    latestVersion: '1.0.0',
    latestBuild: 1,
    forceUpdate: false,
    releaseNotes: '',
    webBannerEnabled: true,
    policyTerms: '',
  });
  const [appSaving, setAppSaving] = useState(false);

  // Stations state + Create Station Mode
  const [stations, setStations] = useState<AdminStation[]>([]);
  const [stationCreateMode, setStationCreateMode] = useState(false);
  const [stationSearchInput, setStationSearchInput] = useState('');
  const [stationStatusFilter, setStationStatusFilter] = useState<'all' | 'active' | 'pending' | 'suspended'>('all');
  const [appliedStationSearch, setAppliedStationSearch] = useState('');
  const [appliedStationStatus, setAppliedStationStatus] = useState<'all' | 'active' | 'pending' | 'suspended'>('all');
  const [confirmDeleteStationId, setConfirmDeleteStationId] = useState<number | null>(null);

  // Create station form (matching image_85b136b4.png)
  const [stName, setStName] = useState('');
  const [stCode, setStCode] = useState('');
  const [stStatus, setStStatus] = useState<'pending' | 'active' | 'suspended'>('active');
  const [stPhone, setStPhone] = useState('');
  const [stGovernorate, setStGovernorate] = useState('');
  const [stCity, setStCity] = useState('');
  const [stArea, setStArea] = useState('');
  const [stAddress, setStAddress] = useState('');
  const [stPumpsCar, setStPumpsCar] = useState(2);
  const [stPumpsMoto, setStPumpsMoto] = useState(1);

  // Users & Roles state (matching image_57a2b5ed.png)
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [activeAdminCount, setActiveAdminCount] = useState<number>(1);
  const [vehiclesList, setVehiclesList] = useState<AdminVehicleRow[]>([]);
  const [createUserExpanded, setCreateUserExpanded] = useState(false);
  const [userSearchInput, setUserSearchInput] = useState('');
  const [userRoleInput, setUserRoleInput] = useState('all');
  const [userStatusInput, setUserStatusInput] = useState('all');
  const [appliedUserSearch, setAppliedUserSearch] = useState('');
  const [appliedUserRole, setAppliedUserRole] = useState('all');
  const [appliedUserStatus, setAppliedUserStatus] = useState('all');
  const [userDrafts, setUserDrafts] = useState<Record<number, { role: string; status: string; stationId: string }>>({});
  const [savingUserId, setSavingUserId] = useState<number | null>(null);

  // Create user form
  const [uName, setUName] = useState('');
  const [uPhone, setUPhone] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState<'station_manager' | 'station_staff' | 'support' | 'driver' | 'admin'>('station_manager');
  const [uStationId, setUStationId] = useState<string>('');

  // Station Ops override
  const [selectedOpsStationId, setSelectedOpsStationId] = useState<number>(1);

  // Allocations & Batches state (matching image_eb5a7b13.png)
  const [allocationsList, setAllocationsList] = useState<AdminAllocationRow[]>([]);
  const [liveBatches, setLiveBatches] = useState<LiveBatchRow[]>([]);
  const [allocCreateOpen, setAllocCreateOpen] = useState(false);
  const [allocSearchInput, setAllocSearchInput] = useState('');
  const [allocStationInput, setAllocStationInput] = useState('0');
  const [allocFuelInput, setAllocFuelInput] = useState('all');
  const [allocStatusInput, setAllocStatusInput] = useState('all');
  const [appliedAllocFilter, setAppliedAllocFilter] = useState({ q: '', stationId: '0', fuelType: 'all', status: 'all' });

  // Create Allocation form
  const winDefaults = useMemo(() => defaultWindowInputs(), []);
  const [newAllocStationId, setNewAllocStationId] = useState('');
  const [newAllocFuel, setNewAllocFuel] = useState<'petrol' | 'diesel'>('petrol');
  const [newAllocLiters, setNewAllocLiters] = useState(12000);
  const [newAllocCarShare, setNewAllocCarShare] = useState(75);
  const [newAllocMaxCar, setNewAllocMaxCar] = useState(40);
  const [newAllocMaxMoto, setNewAllocMaxMoto] = useState(12);
  const [newAllocPumpsCar, setNewAllocPumpsCar] = useState(2);
  const [newAllocPumpsMoto, setNewAllocPumpsMoto] = useState(1);
  const [newAllocStartsAt, setNewAllocStartsAt] = useState(winDefaults.start);
  const [newAllocEndsAt, setNewAllocEndsAt] = useState(winDefaults.end);
  const [newAllocPreview, setNewAllocPreview] = useState<AllocationPreview | null>(null);

  // Reports & Fairness state (matching image_bc6c1cf6.png)
  const [reportRangeInput, setReportRangeInput] = useState<'today' | '7d' | '30d'>('7d');
  const [reportStationInput, setReportStationInput] = useState('0');
  const [reportData, setReportData] = useState<ReportsData | null>(null);
  const [reportLoading, setReportLoading] = useState(false);

  // Broadcast & Direct User Notification form
  const [bcTitle, setBcTitle] = useState('');
  const [bcMessage, setBcMessage] = useState('');
  const [bcAudience, setBcAudience] = useState<'all' | 'drivers' | 'stations' | 'single'>('all');
  const [bcTargetUserId, setBcTargetUserId] = useState('');
  const [bcUserSearch, setBcUserSearch] = useState('');
  const [bcSeverity, setBcSeverity] = useState<'info' | 'urgent'>('info');
  const [bcSending, setBcSending] = useState(false);

  // Bookings search + status filter
  const [searchQuery, setSearchQuery] = useState('');
  const [bookingStatusFilter, setBookingStatusFilter] = useState<string>('all');
  const [bookingsResult, setBookingsResult] = useState<Array<Record<string, unknown>>>([]);
  const [notifyingBookingId, setNotifyingBookingId] = useState<number | null>(null);

  // Complaints
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [complaintFilter, setComplaintFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});

  // Settings, Self Profile, Company Identity & Audit
  const [settings, setSettings] = useState<SettingRow[]>([]);
  const [companySettings, setCompanySettings] = useState({
    company_name: companyName || 'شركة النفط اليمنية',
    company_tagline: companyTagline || 'رقابة الوقود وإدارة النظام',
    company_support_phone: '',
    company_address: '',
  });
  const [savingCompany, setSavingCompany] = useState(false);
  const [selfName, setSelfName] = useState(user.name);
  const [selfPhone, setSelfPhone] = useState(user.phone);
  const [selfCurrentPassword, setSelfCurrentPassword] = useState('');
  const [selfNewPassword, setSelfNewPassword] = useState('');
  const [selfConfirmPassword, setSelfConfirmPassword] = useState('');
  const [savingSelfProfile, setSavingSelfProfile] = useState(false);

  // Full User Edit Panel
  const [editingUserRow, setEditingUserRow] = useState<AdminUserRow | null>(null);
  const [editUserName, setEditUserName] = useState('');
  const [editUserPhone, setEditUserPhone] = useState('');
  const [editUserPassword, setEditUserPassword] = useState('');
  const [editUserRole, setEditUserRole] = useState('driver');
  const [editUserStatus, setEditUserStatus] = useState('active');
  const [editUserStationId, setEditUserStationId] = useState('');
  const [savingEditUser, setSavingEditUser] = useState(false);

  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [auditSearch, setAuditSearch] = useState('');

  const loadReports = useCallback(async (range: 'today' | '7d' | '30d', stationId: string) => {
    setReportLoading(true);
    try {
      const res = await apiRequest<ReportsData & { ok: true }>(
        `/api/v1/admin/reports?range=${encodeURIComponent(range)}&stationId=${encodeURIComponent(stationId)}`
      );
      setReportData(res);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تحميل التقرير.' });
    } finally {
      setReportLoading(false);
    }
  }, []);

  const loadAllocations = useCallback(async (flt: typeof appliedAllocFilter) => {
    const res = await apiRequest<{ ok: true; allocations: AdminAllocationRow[]; liveBatches: LiveBatchRow[] }>(
      `/api/v1/admin/allocations?q=${encodeURIComponent(flt.q)}&stationId=${encodeURIComponent(flt.stationId)}&fuelType=${encodeURIComponent(flt.fuelType)}&status=${encodeURIComponent(flt.status)}`
    );
    setAllocationsList(res.allocations);
    setLiveBatches(res.liveBatches);
  }, []);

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
      if (stRes.stations.length > 0) {
        if (!uStationId) setUStationId(String(stRes.stations[0].id));
        if (!newAllocStationId) {
          setNewAllocStationId(String(stRes.stations[0].id));
          setNewAllocPumpsCar(stRes.stations[0].pumps_car || 2);
          setNewAllocPumpsMoto(stRes.stations[0].pumps_motorcycle || 1);
        }
        setSelectedOpsStationId((prev) =>
          stRes.stations.some((s) => s.id === prev) ? prev : stRes.stations[0].id
        );
      }
      setComplaints(cpRes.complaints);

      if (tab === 'users' || (tab === 'broadcasts' && usersList.length === 0)) {
        const uRes = await apiRequest<{
          ok: true;
          users: AdminUserRow[];
          activeAdminCount: number;
          vehicles: AdminVehicleRow[];
        }>('/api/v1/admin/users');
        setUsersList(uRes.users);
        setActiveAdminCount(uRes.activeAdminCount);
        setVehiclesList(uRes.vehicles);
        if (!bcTargetUserId && uRes.users.length > 0) {
          const firstDriver = uRes.users.find((u) => u.role === 'driver') ?? uRes.users[0];
          setBcTargetUserId(String(firstDriver.id));
        }
        const drafts: Record<number, { role: string; status: string; stationId: string }> = {};
        for (const u of uRes.users) {
          drafts[u.id] = {
            role: u.role,
            status: u.status,
            stationId: u.station_id ? String(u.station_id) : stRes.stations[0] ? String(stRes.stations[0].id) : '',
          };
        }
        setUserDrafts(drafts);
      } else if (tab === 'allocations') {
        await loadAllocations(appliedAllocFilter);
      } else if (tab === 'reports') {
        await loadReports(reportRangeInput, reportStationInput);
      } else if (tab === 'bookings') {
        const bRes = await apiRequest<{ ok: true; bookings: Array<Record<string, unknown>> }>(
          `/api/v1/admin/bookings?q=${encodeURIComponent(searchQuery)}`
        );
        setBookingsResult(bRes.bookings);
      } else if (tab === 'settings' && isAdmin) {
        const sRes = await apiRequest<{ ok: true; settings: SettingRow[] }>('/api/v1/admin/settings');
        const mapByKey = new Map(sRes.settings.map((r) => [r.key, r.value]));
        setCompanySettings({
          company_name: mapByKey.get('company_name') || 'شركة النفط اليمنية',
          company_tagline: mapByKey.get('company_tagline') || 'رقابة الوقود وإدارة النظام',
          company_support_phone: mapByKey.get('company_support_phone') || '',
          company_address: mapByKey.get('company_address') || '',
        });
        setSettings(sRes.settings.filter((row) => !row.key.startsWith('app_') && !row.key.startsWith('company_')));
      } else if (tab === 'mobile_app' && isAdmin) {
        const appRes = await apiRequest<{ ok: true; config: MobileAppConfig }>('/api/v1/app-config');
        setAppConfig(appRes.config);
      } else if (tab === 'audit') {
        const aRes = await apiRequest<{ ok: true; logs: AuditLogRow[] }>('/api/v1/admin/audit-logs');
        setAuditLogs(aRes.logs);
      }
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تحميل بيانات الإدارة.' });
    } finally {
      setRefreshing(false);
    }
  }, [
    tab,
    searchQuery,
    isAdmin,
    uStationId,
    newAllocStationId,
    appliedAllocFilter,
    loadAllocations,
    loadReports,
    reportRangeInput,
    reportStationInput,
  ]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  useEffect(() => {
    setSelfName(user.name);
    setSelfPhone(user.phone);
  }, [user.name, user.phone]);

  useEffect(() => {
    setMsg(null);
  }, [tab]);

  useEffect(() => {
    if (!msg || msg.type !== 'ok') return;
    const timer = window.setTimeout(() => setMsg(null), 6000);
    return () => window.clearTimeout(timer);
  }, [msg]);

  useEffect(() => {
    if (tab !== 'overview' && tab !== 'allocations' && tab !== 'broadcasts') return;
    const timer = window.setInterval(() => {
      loadTabData();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [tab, loadTabData]);

  const handleGlobalSearchSubmit = async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      setGlobalSearchRes(null);
      return;
    }
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; bookings: Array<Record<string, unknown>>; users: AdminUserRow[]; stations: AdminStation[] }>(
        `/api/v1/admin/search?q=${encodeURIComponent(trimmed)}`
      );
      setGlobalSearchRes({ query: trimmed, bookings: res.bookings, users: res.users, stations: res.stations });
      setSearchQuery(trimmed);
      setTab('bookings');
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تنفيذ البحث العام.' });
    }
  };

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
        body: {
          name: stName,
          code: stCode,
          status: stStatus,
          phone: stPhone,
          governorate: stGovernorate,
          city: stCity || stGovernorate,
          area: stArea,
          address: stAddress,
          pumpsCar: stPumpsCar,
          pumpsMotorcycle: stPumpsMoto,
        },
      });
      setStName('');
      setStCode('');
      setStStatus('active');
      setStPhone('');
      setStGovernorate('');
      setStCity('');
      setStArea('');
      setStAddress('');
      setStPumpsCar(2);
      setStPumpsMoto(1);
      setStationCreateMode(false);
      setMsg({ type: 'ok', text: 'تم حفظ بيانات المحطة واعتمادها في النظام بنجاح.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إضافة المحطة.' });
    }
  };

  const handleToggleStation = async (id: number, status: 'active' | 'suspended' | 'pending') => {
    setMsg(null);
    try {
      await apiRequest(`/api/v1/admin/stations/${id}/status`, { method: 'PATCH', body: { status } });
      setMsg({ type: 'ok', text: 'تم تحديث حالة المحطة.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تحديث حالة المحطة.' });
    }
  };

  const handleDeleteStation = async (id: number) => {
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; message: string }>(`/api/v1/admin/stations/${id}`, {
        method: 'DELETE',
      });
      setConfirmDeleteStationId(null);
      setMsg({ type: 'ok', text: res.message });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر حذف المحطة.' });
    }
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
      setCreateUserExpanded(false);
      setMsg({ type: 'ok', text: 'تم إنشاء الحساب وربطه بنجاح.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إنشاء الحساب.' });
    }
  };

  const handleSaveUserRow = async (targetUser: AdminUserRow) => {
    const draft = userDrafts[targetUser.id];
    if (!draft) return;
    setMsg(null);
    setSavingUserId(targetUser.id);
    try {
      const res = await apiRequest<{ ok: true; user?: AuthUser; message?: string }>(`/api/v1/admin/users/${targetUser.id}`, {
        method: 'PATCH',
        body: {
          role: draft.role,
          status: draft.status,
          stationId:
            draft.role === 'station_manager' || draft.role === 'station_staff'
              ? Number(draft.stationId || stations[0]?.id || 0)
              : undefined,
        },
      });
      if (res.user) {
        onUserUpdated?.(res.user);
      }
      setMsg({ type: 'ok', text: res.message || `تم حفظ تحديثات حساب ${targetUser.name}.` });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر حفظ تعديلات المستخدم.' });
    } finally {
      setSavingUserId(null);
    }
  };

  const openUserEditor = (u: AdminUserRow) => {
    setEditingUserRow(u);
    setEditUserName(u.name);
    setEditUserPhone(u.phone);
    setEditUserPassword('');
    setEditUserRole(u.role);
    setEditUserStatus(u.status);
    setEditUserStationId(u.station_id ? String(u.station_id) : stations[0] ? String(stations[0].id) : '');
  };

  const handleSaveFullUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUserRow) return;
    setMsg(null);
    setSavingEditUser(true);
    try {
      const res = await apiRequest<{ ok: true; user?: AuthUser; message?: string }>(
        `/api/v1/admin/users/${editingUserRow.id}`,
        {
          method: 'PATCH',
          body: {
            name: editUserName,
            phone: editUserPhone,
            password: editUserPassword.trim() ? editUserPassword : undefined,
            role: editUserRole,
            status: editUserStatus,
            stationId:
              editUserRole === 'station_manager' || editUserRole === 'station_staff'
                ? Number(editUserStationId || stations[0]?.id || 0)
                : undefined,
          },
        }
      );
      if (res.user) {
        onUserUpdated?.(res.user);
      }
      setEditingUserRow(null);
      setEditUserPassword('');
      setMsg({ type: 'ok', text: res.message || 'تم تحديث بيانات الحساب بنجاح.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تحديث بيانات المستخدم.' });
    } finally {
      setSavingEditUser(false);
    }
  };

  const handleTogglePriority = async (vehicleId: number, currentFlag: number) => {
    await apiRequest(`/api/v1/admin/vehicles/${vehicleId}/priority`, {
      method: 'PATCH',
      body: { priorityFlag: currentFlag === 0 },
    });
    await loadTabData();
  };

  const handlePreviewNewAllocation = async () => {
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; plan: AllocationPreview }>('/api/v1/station/allocations/preview', {
        method: 'POST',
        body: {
          fuelType: newAllocFuel,
          totalLiters: newAllocLiters,
          carSharePercent: newAllocCarShare,
          maxLitersCar: newAllocMaxCar,
          maxLitersMotorcycle: newAllocMaxMoto,
          pumpsCar: newAllocPumpsCar,
          pumpsMotorcycle: newAllocPumpsMoto,
          startsAt: new Date(newAllocStartsAt).toISOString(),
          endsAt: new Date(newAllocEndsAt).toISOString(),
        },
      });
      setNewAllocPreview(res.plan);
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر احتساب معاينة الدفعات.' });
    }
  };

  const handleCreateCentralAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await apiRequest<{ ok: true; message?: string }>('/api/v1/station/allocations', {
        method: 'POST',
        body: {
          stationId: Number(newAllocStationId),
          fuelType: newAllocFuel,
          totalLiters: newAllocLiters,
          carSharePercent: newAllocCarShare,
          maxLitersCar: newAllocMaxCar,
          maxLitersMotorcycle: newAllocMaxMoto,
          pumpsCar: newAllocPumpsCar,
          pumpsMotorcycle: newAllocPumpsMoto,
          startsAt: new Date(newAllocStartsAt).toISOString(),
          endsAt: new Date(newAllocEndsAt).toISOString(),
        },
      });
      setAllocCreateOpen(false);
      setNewAllocPreview(null);
      setMsg({ type: 'ok', text: res.message || 'تم فتح الحصة وتوليد الدفعات بنجاح.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إنشاء الحصة.' });
    }
  };

  const handleAllocationAction = async (id: number, action: 'pause' | 'resume' | 'emergency-stop' | 'close') => {
    setMsg(null);
    try {
      await apiRequest(`/api/v1/station/allocations/${id}/${action}`, {
        method: 'POST',
        body: { reason: `إجراء إداري مركزي (${action})` },
      });
      setMsg({ type: 'ok', text: 'تم تحديث حالة الحصة بنجاح.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تنفيذ الإجراء.' });
    }
  };

  const handlePublishBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setBcSending(true);
    try {
      if (bcAudience === 'single') {
        if (!bcTargetUserId) {
          setMsg({ type: 'err', text: 'يرجى اختيار الشخص المستهدف أولاً.' });
          setBcSending(false);
          return;
        }
        const res = await apiRequest<{ ok: true; message: string }>(`/api/v1/admin/users/${bcTargetUserId}/notify`, {
          method: 'POST',
          body: {
            title: bcTitle,
            message: bcMessage,
            severity: bcSeverity,
          },
        });
        setBcTitle('');
        setBcMessage('');
        setMsg({ type: 'ok', text: res.message });
      } else {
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
      }
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إرسال الإشعار.' });
    } finally {
      setBcSending(false);
    }
  };

  const handleNotifySingleBooking = async (bookingId: number) => {
    setMsg(null);
    setNotifyingBookingId(bookingId);
    try {
      const res = await apiRequest<{ ok: true; message: string }>(`/api/v1/station/bookings/${bookingId}/notify`, {
        method: 'POST',
      });
      setMsg({ type: 'ok', text: res.message });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر إرسال إشعار الحضور.' });
    } finally {
      setNotifyingBookingId(null);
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
    setMsg(null);
    try {
      await apiRequest('/api/v1/admin/settings', {
        method: 'PUT',
        body: { settings: settings.map((s) => ({ key: s.key, value: s.value })) },
      });
      setMsg({ type: 'ok', text: 'تم حفظ قواعد العمل والتشغيل بنجاح وتطبيقها على الحجوزات القادمة.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر حفظ قواعد العمل.' });
    }
  };

  const handleSaveCompanySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setSavingCompany(true);
    try {
      await apiRequest('/api/v1/admin/settings', {
        method: 'PUT',
        body: {
          settings: [
            { key: 'company_name', value: companySettings.company_name },
            { key: 'company_tagline', value: companySettings.company_tagline },
            { key: 'company_support_phone', value: companySettings.company_support_phone },
            { key: 'company_address', value: companySettings.company_address },
          ],
        },
      });
      setMsg({ type: 'ok', text: 'تم حفظ بيانات شركة النفط اليمنية بنجاح.' });
      await loadTabData();
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر حفظ بيانات الشركة.' });
    } finally {
      setSavingCompany(false);
    }
  };

  const handleSaveSelfProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (selfNewPassword.trim() && selfNewPassword !== selfConfirmPassword) {
      setMsg({ type: 'err', text: 'كلمتا المرور الجديدتان غير متطابقتين.' });
      return;
    }
    setSavingSelfProfile(true);
    try {
      const res = await apiRequest<{ ok: true; user: AuthUser; message: string }>('/api/v1/auth/profile', {
        method: 'PUT',
        body: {
          name: selfName,
          phone: selfPhone,
          currentPassword: selfNewPassword.trim() ? selfCurrentPassword : undefined,
          newPassword: selfNewPassword.trim() ? selfNewPassword : undefined,
        },
      });
      onUserUpdated?.(res.user);
      setSelfCurrentPassword('');
      setSelfNewPassword('');
      setSelfConfirmPassword('');
      setMsg({ type: 'ok', text: res.message });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر تحديث بيانات الحساب.' });
    } finally {
      setSavingSelfProfile(false);
    }
  };

  const handleSaveAppConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setAppSaving(true);
    try {
      const res = await apiRequest<{ ok: true; config: MobileAppConfig; message: string }>(
        '/api/v1/admin/app-config',
        {
          method: 'PUT',
          body: appConfig,
        }
      );
      setAppConfig(res.config);
      setMsg({ type: 'ok', text: res.message });
    } catch (err) {
      setMsg({ type: 'err', text: err instanceof ApiError ? err.message : 'تعذر حفظ إعدادات التطبيق.' });
    } finally {
      setAppSaving(false);
    }
  };

  const handleCopyDownloadShareLink = async () => {
    const shareUrl = `${window.location.origin}/download`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setMsg({ type: 'ok', text: `تم نسخ رابط تنزيل التطبيق للمشاركة: ${shareUrl}` });
    } catch {
      setMsg({ type: 'ok', text: `انسخ رابط صفحة التنزيل للمشاركة: ${shareUrl}` });
    }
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
    const items: SidebarNavItem[] = [];
    if (isAdmin) {
      items.push(
        { id: 'overview', label: 'مركز القيادة', icon: <Home className="h-4 w-4" />, group: 'التشغيل الآن' },
        { id: 'station_ops', label: 'إدارة وتشغيل محطة', icon: <ShieldCheck className="h-4 w-4" />, group: 'التشغيل الآن' },
        { id: 'allocations', label: 'الحصص والدفعات', icon: <Layers className="h-4 w-4" />, group: 'التشغيل الآن' },
        { id: 'bookings', label: 'الحجوزات والبحث', icon: <FileSearch className="h-4 w-4" />, group: 'التشغيل الآن' },
        {
          id: 'stations',
          label: 'المحطات والموظفون',
          icon: <Building2 className="h-4 w-4" />,
          badge: stations.length > 0 ? stations.length : undefined,
          group: 'المحطات والأشخاص',
        },
        { id: 'users', label: 'المستخدمون والصلاحيات', icon: <Users className="h-4 w-4" />, group: 'المحطات والأشخاص' }
      );
    } else {
      items.push({
        id: 'bookings',
        label: 'الحجوزات والبحث',
        icon: <FileSearch className="h-4 w-4" />,
        group: 'التشغيل الآن',
      });
    }

    items.push(
      { id: 'reports', label: 'التقارير والمؤشرات', icon: <BarChart3 className="h-4 w-4" />, group: 'الرقابة والتقارير' },
      {
        id: 'complaints',
        label: 'الشكاوى والاستثناءات',
        icon: <MessageSquareWarning className="h-4 w-4" />,
        badge: openComplaintsCount > 0 ? openComplaintsCount : undefined,
        group: 'الرقابة والتقارير',
      },
      {
        id: 'broadcasts',
        label: 'التعميمات والإنذار',
        icon: <Megaphone className="h-4 w-4" />,
        badge: anomaliesCount > 0 ? anomaliesCount : undefined,
        group: 'الرقابة والتقارير',
      },
      { id: 'audit', label: 'سجل التدقيق', icon: <ClipboardList className="h-4 w-4" />, group: 'الرقابة والتقارير' }
    );

    if (isAdmin) {
      items.push(
        { id: 'stress_test', label: 'اختبار الضغط والتزامن', icon: <Flame className="h-4 w-4" />, group: 'الرقابة والتقارير' },
        { id: 'mobile_app', label: 'تطبيق الجوال والتحديثات', icon: <Smartphone className="h-4 w-4" />, group: 'الرقابة والتقارير' },
        { id: 'settings', label: 'إعدادات شركة النفط', icon: <Settings className="h-4 w-4" />, group: 'الرقابة والتقارير' }
      );
    }
    return items;
  }, [isAdmin, stations.length, openComplaintsCount, anomaliesCount]);

  const filteredStations = useMemo(() => {
    return stations.filter((s) => {
      if (appliedStationStatus !== 'all' && s.status !== appliedStationStatus) return false;
      if (appliedStationSearch.trim()) {
        const q = appliedStationSearch.trim().toLowerCase();
        return (
          s.name.toLowerCase().includes(q) ||
          (s.code || '').toLowerCase().includes(q) ||
          s.city.toLowerCase().includes(q) ||
          (s.governorate || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [stations, appliedStationSearch, appliedStationStatus]);

  const filteredUsers = useMemo(() => {
    return usersList.filter((u) => {
      if (appliedUserRole !== 'all' && u.role !== appliedUserRole) return false;
      if (appliedUserStatus !== 'all' && u.status !== appliedUserStatus) return false;
      if (appliedUserSearch.trim()) {
        const q = appliedUserSearch.trim().toLowerCase();
        return (
          u.name.toLowerCase().includes(q) ||
          u.phone.includes(q) ||
          (u.station_name || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [usersList, appliedUserRole, appliedUserStatus, appliedUserSearch]);

  const filteredBookings = useMemo(() => {
    if (bookingStatusFilter === 'all') return bookingsResult;
    return bookingsResult.filter((b) => String(b.status) === bookingStatusFilter);
  }, [bookingsResult, bookingStatusFilter]);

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

  const hourlyPoints = overview?.hourlyActivity ?? [];
  const maxHourlyLiters = Math.max(10, ...hourlyPoints.map((p) => p.liters));
  const petrolTotal = overview?.fuelBreakdown?.petrolAllocated ?? 0;
  const petrolUsed = overview?.fuelBreakdown?.petrolLiters ?? 0;
  const dieselTotal = overview?.fuelBreakdown?.dieselAllocated ?? 0;
  const dieselUsed = overview?.fuelBreakdown?.dieselLiters ?? 0;

  // Dynamic page title, description, and primary action button matching the 5 executive screens
  const pageHeader = useMemo(() => {
    if (tab === 'stations' && stationCreateMode) {
      return {
        title: 'إضافة محطة جديدة',
        desc: 'أدخل بيانات المحطة والمكان وعدد الطرمبات لاعتمادها في شبكة التوزيع.',
        actions: (
          <button
            type="button"
            onClick={() => setStationCreateMode(false)}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-sm font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ArrowRight className="h-4 w-4" />
            <span>العودة للمحطات</span>
          </button>
        ),
      };
    }
    if (tab === 'stations') {
      return {
        title: 'المحطات',
        desc: 'كل محطات الوقود المسجلة وحالتها وموظفوها وحجوزات اليوم. افتح محطة لإدارة بياناتها وموظفيها وحصصها.',
        actions: isAdmin ? (
          <button
            type="button"
            onClick={() => setStationCreateMode(true)}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 py-2 text-sm font-bold text-white cursor-pointer transition-colors"
          >
            <Plus className="h-4 w-4" />
            <span>إضافة محطة</span>
          </button>
        ) : undefined,
      };
    }
    if (tab === 'users') {
      return {
        title: 'المستخدمون',
        desc: 'حسابات السائقين وموظفي المحطات ومديريها والدعم وإدارة النظام، وأدوارهم وحالة كل حساب.',
        actions: (
          <button
            type="button"
            onClick={loadTabData}
            className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        ),
      };
    }
    if (tab === 'allocations') {
      return {
        title: 'الحصص والدفعات',
        desc: 'كل كمية وقود مخصصة لمحطة وفترتها ودفعاتها، والدفعات الجارية الآن أو المفتوحة اليوم.',
        actions: isAdmin ? (
          <button
            type="button"
            onClick={() => setAllocCreateOpen((v) => !v)}
            className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 py-2 text-sm font-bold text-white cursor-pointer transition-colors"
          >
            <Plus className="h-4 w-4" />
            <span>{allocCreateOpen ? 'إخفاء النموذج' : 'إنشاء حصة جديدة'}</span>
          </button>
        ) : undefined,
      };
    }
    if (tab === 'reports') {
      return {
        title: 'التقارير والمؤشرات',
        desc: `مؤشرات حقيقية من الحجوزات والتعبئة والشكاوى خلال ${reportRangeInput === 'today' ? 'اليوم' : reportRangeInput === '30d' ? 'آخر 30 يوماً' : 'آخر 7 أيام'}. التصدير بصيغة تفتح في Excel، وبحد أقصى 5,000 صف لكل ملف.`,
        actions: (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => handleExportCsv('reconciliation')}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-4 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>تصدير Excel (المطابقة)</span>
            </button>
            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => handleExportCsv('fueling')}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>تصدير التعبئات</span>
            </button>
          </div>
        ),
      };
    }

    const fallbackTitles: Record<string, { title: string; desc: string }> = {
      overview: {
        title: 'مركز القيادة',
        desc: 'مراقبة الصرف بالساعة، توازن الحصص بين البترول والديزل، ورصد التجاوزات والأعطال لحظياً.',
      },
      station_ops: {
        title: 'إدارة وتشغيل محطة',
        desc: 'معاينة وتشغيل حصة ودفعات أي محطة مباشرة عند الطوارئ أو التدخل الميداني.',
      },
      bookings: {
        title: 'الحجوزات والبحث',
        desc: 'بحث فوري برقم اللوحة أو الهاتف أو رمز التذكرة مع تصفية حسب مرحلة الدور.',
      },
      complaints: {
        title: 'الشكاوى والاستثناءات',
        desc: 'مراجعة بلاغات السائقين والرد الرسمي عليها ومراقبة التعبئة الاستثنائية خارج الدور.',
      },
      broadcasts: {
        title: 'التعميمات والإنذار',
        desc: 'إرسال إشعارات فورية FCM تظهر مباشرة في تطبيق السائقين والمحطات ومتابعة الإنذارات التشغيلية.',
      },
      audit: {
        title: 'سجل التدقيق',
        desc: 'توثيق زمني غير قابل للتعديل لكل القرارات التشغيلية وتعديلات الصلاحيات والحصص.',
      },
      stress_test: {
        title: 'اختبار الضغط والتزامن',
        desc: 'اختبار عملي لثبات القفل الذري عند 100 طلب متزامن ومنع التكرار وازدواج التذاكر.',
      },
      mobile_app: {
        title: 'تطبيق الجوال والتحديثات',
        desc: 'إدارة روابط تنزيل التطبيق ومشاركة رابط التحميل وتنبيه التحديث التلقائي داخل فلاتر.',
      },
      settings: {
        title: 'إعدادات شركة النفط والحساب',
        desc: 'تعديل حساب الإدارة وتغيير كلمة السر، تحديث بيانات شركة النفط اليمنية، وضبط قواعد التشغيل العامة.',
      },
    };
    const meta = fallbackTitles[tab] ?? fallbackTitles.overview;
    return {
      title: meta.title,
      desc: meta.desc,
      actions: (
        <>
          <button
            type="button"
            onClick={loadTabData}
            className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث مباشر</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="hidden sm:inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-4 py-2 text-xs font-bold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>طباعة التقرير</span>
          </button>
        </>
      ),
    };
  }, [tab, stationCreateMode, isAdmin, loadTabData, refreshing, allocCreateOpen, reportRangeInput, exportingType]);

  return (
    <WorkspaceShell
      user={user}
      roleLabel={isAdmin ? 'إدارة النظام' : 'الدعم والرقابة'}
      brandName={companySettings.company_name || companyName || 'شركة النفط اليمنية'}
      portalSubtitle={companySettings.company_tagline || companyTagline || 'رقابة الوقود وإدارة النظام'}
      navItems={navItems}
      activeNavId={tab}
      onSelectNav={(id) => {
        setMsg(null);
        setTab(id as AdminTab);
        if (id !== 'stations') setStationCreateMode(false);
      }}
      pageTitle={pageHeader.title}
      pageDescription={pageHeader.desc}
      headerActions={pageHeader.actions}
      nightMode={nightMode}
      onToggleNightMode={onToggleNightMode}
      onLogout={onLogout}
      searchValue={globalQuery}
      onSearchChange={setGlobalQuery}
      onSearchSubmit={handleGlobalSearchSubmit}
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

        {/* TAB: OVERVIEW (COMMAND CENTER) */}
        {tab === 'overview' && overview && (
          <div className="space-y-6">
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
                        <span>عادي</span>
                        <span>·</span>
                        <span className="text-amber-700 dark:text-amber-300">طوارئ 5%</span>
                        <span>·</span>
                        <span className="text-red-700 dark:text-red-400">استثناء</span>
                      </div>
                    )}
                  </div>
                </div>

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
                                    className="w-full rounded-t-sm bg-[#0D6E6E] dark:bg-[#38BDF8]"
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

                <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-[#0F242D] dark:text-white flex items-center gap-1.5">
                        <Fuel className="h-3.5 w-3.5 text-[#0D6E6E] dark:text-[#E5A93C]" />
                        بترول (بنزين)
                      </span>
                      <span className="font-mono-code tabular-nums text-slate-600 dark:text-slate-300">
                        {petrolUsed.toLocaleString('en-US')} / {petrolTotal.toLocaleString('en-US')} لتر
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0D6E6E] dark:bg-[#E5A93C] transition-all"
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
                  <span className="font-mono-code text-xs font-bold tabular-nums text-[#0D6E6E] dark:text-[#E5A93C]">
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
                          onClick={() => {
                            const mapped: AdminTab =
                              an.targetTab === 'stations_users' ? 'stations' : (an.targetTab as AdminTab);
                            setTab(mapped);
                          }}
                          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-[#0D6E6E] dark:text-[#E5A93C] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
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
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0D6E6E] dark:text-[#E5A93C] hover:underline cursor-pointer"
                    >
                      <Megaphone className="h-3.5 w-3.5" />
                      <span>إرسال تعميم رسمي للشبكة</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Unified Station Reconciliation Table */}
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
                    className="min-h-[38px] inline-flex items-center gap-2 rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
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
                  <p className="text-sm text-slate-600 dark:text-slate-300 mb-3">لم تُضف أي محطة بعد في الشبكة.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('stations');
                      setStationCreateMode(true);
                    }}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#0D6E6E] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                  >
                    <Building2 className="h-4 w-4" />
                    إضافة أول محطة
                  </button>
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
          </div>
        )}

        {/* TAB: STATIONS DIRECTORY & CREATE STATION (images 1 & 3) */}
        {tab === 'stations' && isAdmin && (
          stationCreateMode ? (
            <form
              onSubmit={handleCreateStation}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 sm:p-8 space-y-8"
            >
              {/* Section 1: بيانات المحطة */}
              <div className="space-y-4">
                <h2 className="font-display text-lg font-bold text-[#0D6E6E] dark:text-[#E5A93C] pb-2 border-b border-slate-100 dark:border-slate-800">
                  بيانات المحطة
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      اسم المحطة <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={stName}
                      onChange={(e) => setStName(e.target.value)}
                      placeholder="مثال: محطة النور"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      رمز المحطة <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={stCode}
                      onChange={(e) => setStCode(e.target.value.toUpperCase())}
                      placeholder="ST-01"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm font-mono-code text-right"
                    />
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      رمز قصير فريد يميّز المحطة في التقارير، ولا يظهر للسائقين.
                    </p>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      حالة المحطة
                    </label>
                    <select
                      value={stStatus}
                      onChange={(e) => setStStatus(e.target.value as 'pending' | 'active' | 'suspended')}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                    >
                      <option value="active">نشطة (معتمدة وتستقبل حجوزات)</option>
                      <option value="pending">مسودة</option>
                      <option value="suspended">إيقاف طارئ / موقوفة</option>
                    </select>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      المسودة لا تستقبل حجوزات. الإيقاف الطارئ للحالات الخطرة فقط.
                    </p>
                  </div>

                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      هاتف المحطة
                    </label>
                    <input
                      type="tel"
                      dir="ltr"
                      value={stPhone}
                      onChange={(e) => setStPhone(e.target.value)}
                      placeholder="77xxxxxxx"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm font-mono-code text-right"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: المكان */}
              <div className="space-y-4">
                <h2 className="font-display text-lg font-bold text-[#0D6E6E] dark:text-[#E5A93C] pb-2 border-b border-slate-100 dark:border-slate-800">
                  المكان
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      المحافظة
                    </label>
                    <input
                      type="text"
                      value={stGovernorate}
                      onChange={(e) => setStGovernorate(e.target.value)}
                      placeholder="مثال: أمانة العاصمة / عدن"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      المدينة
                    </label>
                    <input
                      type="text"
                      required
                      value={stCity}
                      onChange={(e) => setStCity(e.target.value)}
                      placeholder="صنعاء / تعز / المكلا"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      الحي أو المديرية
                    </label>
                    <input
                      type="text"
                      value={stArea}
                      onChange={(e) => setStArea(e.target.value)}
                      placeholder="مثال: التحرير"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      العنوان التفصيلي
                    </label>
                    <input
                      type="text"
                      value={stAddress}
                      onChange={(e) => setStAddress(e.target.value)}
                      placeholder="الشارع الرئيسي - جوار..."
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: الطرمبات */}
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-bold text-[#0D6E6E] dark:text-[#E5A93C] pb-2 border-b border-slate-100 dark:border-slate-800">
                    الطرمبات
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                    عدد الطرمبات يُستخدم لحساب مقاعد كل دفعة تلقائياً ما لم تُحدَّد سعة يدوية في الحصة.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      طرمبات السيارات
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={stPumpsCar}
                      onChange={(e) => setStPumpsCar(Number(e.target.value))}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm font-mono-code"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-[#0F242D] dark:text-white mb-1.5">
                      طرمبات الدراجات النارية
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={stPumpsMoto}
                      onChange={(e) => setStPumpsMoto(Number(e.target.value))}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm font-mono-code"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="submit"
                  className="min-h-[44px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-6 py-2.5 text-sm font-bold text-white cursor-pointer transition-colors"
                >
                  حفظ واعتماد المحطة
                </button>
                <button
                  type="button"
                  onClick={() => setStationCreateMode(false)}
                  className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-5">
              {/* Filter Bar matching image_f80a30ab.png */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setAppliedStationSearch(stationSearchInput);
                  setAppliedStationStatus(stationStatusFilter);
                }}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-4 sm:p-5"
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-6">
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">بحث</label>
                    <input
                      type="text"
                      value={stationSearchInput}
                      onChange={(e) => setStationSearchInput(e.target.value)}
                      placeholder="اسم المحطة أو رمزها أو المدينة"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">الحالة</label>
                    <select
                      value={stationStatusFilter}
                      onChange={(e) => setStationStatusFilter(e.target.value as typeof stationStatusFilter)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                    >
                      <option value="all">كل الحالات</option>
                      <option value="active">نشطة</option>
                      <option value="pending">مسودة</option>
                      <option value="suspended">موقوفة</option>
                    </select>
                  </div>
                  <div className="md:col-span-2 flex gap-2">
                    <button
                      type="submit"
                      className="w-full min-h-[42px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 text-sm font-bold text-white cursor-pointer"
                    >
                      تصفية
                    </button>
                  </div>
                </div>
              </form>

              {/* Station List / Empty State */}
              {filteredStations.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-12 text-center space-y-3">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border-2 border-[#0D6E6E] text-[#0D6E6E] dark:border-[#E5A93C] dark:text-[#E5A93C]">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                    {stations.length === 0 ? 'لا محطات بعد' : 'لا توجد محطات مطابقة'}
                  </h3>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {stations.length === 0
                      ? 'أضف أول محطة لبدء استقبال الحصص والحجوزات.'
                      : 'عدّل كلمات البحث أو أضف محطة جديدة.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setStationCreateMode(true)}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 py-2.5 text-sm font-bold text-white cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    <span>إضافة محطة</span>
                  </button>
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-xs text-slate-500 dark:text-slate-400">
                          <th className="py-3 px-4 text-right">الرمز والمحطة</th>
                          <th className="py-3 px-4 text-right">الموقع</th>
                          <th className="py-3 px-4 text-right">الطرمبات</th>
                          <th className="py-3 px-4 text-right">الموظفون / الحصص</th>
                          <th className="py-3 px-4 text-right">حجوزات اليوم</th>
                          <th className="py-3 px-4 text-right">الحالة</th>
                          <th className="py-3 px-4 text-right">إجراءات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredStations.map((s) => {
                          const stMeta = STATION_STATUS_AR[s.status] ?? STATION_STATUS_AR.pending;
                          return (
                            <tr key={s.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/30">
                              <td className="py-3.5 px-4">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono-code text-xs font-bold text-[#0D6E6E] dark:text-[#E5A93C]">
                                    {s.code || `ST-${String(s.id).padStart(2, '0')}`}
                                  </span>
                                  <span className="font-bold text-[#0F242D] dark:text-white">{s.name}</span>
                                </div>
                                {s.phone && (
                                  <div className="font-mono-code text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                    {s.phone}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                                <div className="font-semibold text-[#0F242D] dark:text-slate-200">
                                  {[s.governorate, s.city].filter(Boolean).join(' · ')}
                                </div>
                                <div>{[s.area, s.address].filter(Boolean).join(' — ')}</div>
                              </td>
                              <td className="py-3.5 px-4 font-mono-code text-xs tabular-nums whitespace-nowrap">
                                {s.pumps_car ?? 2} سيارات · {s.pumps_motorcycle ?? 1} دراجات
                              </td>
                              <td className="py-3.5 px-4 font-mono-code text-xs tabular-nums whitespace-nowrap">
                                {s.staff_count ?? 0} موظف · {s.open_allocs_count ?? 0} حصة مفتوحة
                              </td>
                              <td className="py-3.5 px-4 font-mono-code text-sm font-bold tabular-nums text-[#0F242D] dark:text-white">
                                {s.today_bookings_count ?? 0}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <span className={`inline-block rounded-lg px-2.5 py-1 text-xs font-semibold ${stMeta.cls}`}>
                                  {stMeta.label}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedOpsStationId(s.id);
                                      setTab('station_ops');
                                    }}
                                    className="min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs font-semibold text-[#0F242D] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    تشغيل
                                  </button>
                                  {s.status === 'active' ? (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleStation(s.id, 'suspended')}
                                      className="min-h-[34px] rounded-lg border border-amber-300 dark:border-amber-800 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
                                    >
                                      إيقاف
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleToggleStation(s.id, 'active')}
                                      className="min-h-[34px] rounded-lg bg-[#0D6E6E] px-2.5 py-1 text-xs font-semibold text-white cursor-pointer"
                                    >
                                      تفعيل
                                    </button>
                                  )}
                                  {confirmDeleteStationId === s.id ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteStation(s.id)}
                                        className="min-h-[34px] rounded-lg bg-red-700 hover:bg-red-800 px-2.5 py-1 text-xs font-bold text-white cursor-pointer"
                                      >
                                        تأكيد الحذف
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteStationId(null)}
                                        className="min-h-[34px] rounded-lg border border-slate-300 dark:border-slate-700 px-2 py-1 text-xs cursor-pointer"
                                      >
                                        إلغاء
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteStationId(s.id)}
                                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      <span>حذف</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )
        )}

        {/* TAB: USERS & ROLES (matching image_57a2b5ed.png) */}
        {tab === 'users' && isAdmin && (
          <div className="space-y-5">
            {/* Collapsible + إنشاء حساب جديد */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] overflow-hidden">
              <button
                type="button"
                onClick={() => setCreateUserExpanded((v) => !v)}
                className="w-full px-5 py-4 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 dark:hover:bg-slate-900/30 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2 font-display text-sm font-bold text-[#0D6E6E] dark:text-[#E5A93C]">
                  <UserPlus className="h-4 w-4" />
                  <span>+ إنشاء حساب جديد</span>
                </span>
                {createUserExpanded ? (
                  <ChevronUp className="h-4 w-4 text-slate-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-slate-400" />
                )}
              </button>

              {createUserExpanded && (
                <form
                  onSubmit={handleCreateUser}
                  className="border-t border-slate-100 dark:border-slate-800 p-5 space-y-4 bg-slate-50/40 dark:bg-slate-900/20"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <input
                      type="text"
                      required
                      value={uName}
                      onChange={(e) => setUName(e.target.value)}
                      placeholder="الاسم الكامل"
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
                      <option value="admin">إدارة النظام</option>
                    </select>
                    {(uRole === 'station_manager' || uRole === 'station_staff') ? (
                      <select
                        value={uStationId}
                        onChange={(e) => setUStationId(e.target.value)}
                        className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-sm bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white"
                      >
                        {stations.map((s) => (
                          <option key={s.id} value={s.id}>
                            محطة: {s.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        type="submit"
                        className="min-h-[42px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 text-sm font-bold text-white cursor-pointer"
                      >
                        إنشاء الحساب
                      </button>
                    )}
                  </div>
                  {(uRole === 'station_manager' || uRole === 'station_staff') && (
                    <button
                      type="submit"
                      className="min-h-[42px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-6 text-sm font-bold text-white cursor-pointer"
                    >
                      إنشاء الحساب وربطه بالمحطة
                    </button>
                  )}
                </form>
              )}
            </div>

            {/* Filter Bar matching image_57a2b5ed.png */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedUserSearch(userSearchInput);
                setAppliedUserRole(userRoleInput);
                setAppliedUserStatus(userStatusInput);
              }}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-4 sm:p-5"
            >
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-5">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">بحث</label>
                  <input
                    type="text"
                    value={userSearchInput}
                    onChange={(e) => setUserSearchInput(e.target.value)}
                    placeholder="الاسم أو رقم الهاتف"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                  />
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">الدور</label>
                  <select
                    value={userRoleInput}
                    onChange={(e) => setUserRoleInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                  >
                    <option value="all">كل الأدوار</option>
                    <option value="admin">إدارة النظام</option>
                    <option value="station_manager">مدير محطة</option>
                    <option value="station_staff">موظف محطة</option>
                    <option value="support">دعم ومراجع شكاوى</option>
                    <option value="driver">سائق</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">حالة الحساب</label>
                  <select
                    value={userStatusInput}
                    onChange={(e) => setUserStatusInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3.5 text-sm"
                  >
                    <option value="all">كل الحالات</option>
                    <option value="active">نشط</option>
                    <option value="restricted">مقيّد مؤقتاً</option>
                    <option value="suspended">موقوف</option>
                  </select>
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    className="w-full min-h-[42px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 text-sm font-bold text-white cursor-pointer"
                  >
                    تصفية
                  </button>
                </div>
              </div>
            </form>

            {/* Single Admin Warning Banner matching image_57a2b5ed.png */}
            {activeAdminCount <= 1 && (
              <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-4 py-3 text-sm font-medium text-amber-950 dark:text-amber-200">
                يوجد حساب إدارة نشط واحد فقط. أنشئ حساب إدارة ثانياً وفعّله، حتى لا تُقفل اللوحة إذا فُقد الوصول إلى هذا الحساب.
              </div>
            )}

            {/* Inline Full User Edit Panel */}
            {editingUserRow && (
              <form
                onSubmit={handleSaveFullUserEdit}
                className="rounded-2xl border-2 border-[#0D6E6E]/40 dark:border-[#E5A93C]/50 bg-white dark:bg-[#102630] p-5 space-y-4 shadow-sm"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                      <Pencil className="h-4 w-4 text-[#0D6E6E] dark:text-[#E5A93C]" />
                      <span>تعديل بيانات الحساب وكلمة السر: {editingUserRow.name}</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      يمكنك تعديل الاسم أو رقم الهاتف أو تعيين كلمة مرور جديدة أو تغيير الصلاحية.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingUserRow(null)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">الاسم الكامل</label>
                    <input
                      type="text"
                      required
                      value={editUserName}
                      onChange={(e) => setEditUserName(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">رقم الهاتف</label>
                    <input
                      type="tel"
                      required
                      dir="ltr"
                      value={editUserPhone}
                      onChange={(e) => setEditUserPhone(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code text-right"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      كلمة سر جديدة (اتركه فارغاً للإبقاء)
                    </label>
                    <input
                      type="password"
                      minLength={6}
                      value={editUserPassword}
                      onChange={(e) => setEditUserPassword(e.target.value)}
                      placeholder="••••••"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">الدور</label>
                    <select
                      value={editUserRole}
                      onChange={(e) => setEditUserRole(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    >
                      <option value="admin">إدارة النظام</option>
                      <option value="station_manager">مدير محطة</option>
                      <option value="station_staff">موظف محطة</option>
                      <option value="support">دعم ومراجع شكاوى</option>
                      <option value="driver">سائق</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">الحالة</label>
                    <select
                      value={editUserStatus}
                      onChange={(e) => setEditUserStatus(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    >
                      <option value="active">نشط</option>
                      <option value="restricted">مقيّد</option>
                      <option value="suspended">موقوف</option>
                    </select>
                  </div>
                  {(editUserRole === 'station_manager' || editUserRole === 'station_staff') && stations.length > 0 && (
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">المحطة المرتبطة</label>
                      <select
                        value={editUserStationId}
                        onChange={(e) => setEditUserStationId(e.target.value)}
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                      >
                        {stations.map((st) => (
                          <option key={st.id} value={st.id}>
                            {st.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={savingEditUser}
                    className="min-h-[40px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                  >
                    {savingEditUser ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingUserRow(null)}
                    className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            )}

            {/* Users Table with Inline Role & Status Save */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-xs text-slate-500 dark:text-slate-400">
                      <th className="py-3.5 px-4 text-right">الاسم والهاتف</th>
                      <th className="py-3.5 px-4 text-right">الدور</th>
                      <th className="py-3.5 px-4 text-right">الحالة</th>
                      <th className="py-3.5 px-4 text-right">آخر دخول</th>
                      <th className="py-3.5 px-4 text-right">تغيير الدور أو البيانات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredUsers.map((u) => {
                      const statusMeta = USER_STATUS_AR[u.status] ?? USER_STATUS_AR.active;
                      const draft = userDrafts[u.id] ?? {
                        role: u.role,
                        status: u.status,
                        stationId: u.station_id ? String(u.station_id) : stations[0] ? String(stations[0].id) : '',
                      };
                      const needsStation = draft.role === 'station_manager' || draft.role === 'station_staff';
                      return (
                        <tr key={u.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/30">
                          <td className="py-3.5 px-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-[#0F242D] dark:text-white">{u.name}</span>
                              {u.id === user.id && (
                                <span className="rounded-md bg-sky-50 dark:bg-sky-950/60 px-2 py-0.5 text-[11px] font-bold text-sky-700 dark:text-sky-300">
                                  حسابك
                                </span>
                              )}
                            </div>
                            <div className="font-mono-code text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {u.phone}
                              {u.station_name ? ` · ${u.station_name}` : ''}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-sm text-[#0F242D] dark:text-slate-200 whitespace-nowrap">
                            {ROLE_AR[u.role] || u.role}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span className={`inline-block rounded-lg px-2.5 py-1 text-xs font-semibold ${statusMeta.cls}`}>
                              {statusMeta.label}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-mono-code text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                            {formatDateTimeShort(u.last_login_at)}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs text-slate-500 dark:text-slate-400">الدور</span>
                              <select
                                value={draft.role}
                                onChange={(e) =>
                                  setUserDrafts((prev) => ({
                                    ...prev,
                                    [u.id]: { ...draft, role: e.target.value },
                                  }))
                                }
                                className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-[#0F242D] dark:text-white"
                              >
                                <option value="admin">إدارة النظام</option>
                                <option value="station_manager">مدير محطة</option>
                                <option value="station_staff">موظف محطة</option>
                                <option value="support">دعم</option>
                                <option value="driver">سائق</option>
                              </select>
                              <span className="text-xs text-slate-500 dark:text-slate-400">الحالة</span>
                              <select
                                value={draft.status}
                                onChange={(e) =>
                                  setUserDrafts((prev) => ({
                                    ...prev,
                                    [u.id]: { ...draft, status: e.target.value },
                                  }))
                                }
                                className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-[#0F242D] dark:text-white"
                              >
                                <option value="active">نشط</option>
                                <option value="restricted">مقيّد</option>
                                <option value="suspended">موقوف</option>
                              </select>
                              {needsStation && stations.length > 0 && (
                                <select
                                  value={draft.stationId}
                                  onChange={(e) =>
                                    setUserDrafts((prev) => ({
                                      ...prev,
                                      [u.id]: { ...draft, stationId: e.target.value },
                                    }))
                                  }
                                  className="min-h-[36px] max-w-[160px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-[#0F242D] dark:text-white"
                                >
                                  {stations.map((st) => (
                                    <option key={st.id} value={st.id}>
                                      {st.name}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <button
                                type="button"
                                disabled={savingUserId === u.id}
                                onClick={() => handleSaveUserRow(u)}
                                className="min-h-[36px] rounded-lg bg-[#0D6E6E] hover:bg-[#095959] px-3.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                              >
                                {savingUserId === u.id ? '...' : 'حفظ'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openUserEditor(u)}
                                className="min-h-[36px] inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-2.5 text-xs font-semibold text-[#0F242D] dark:text-slate-200 cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                <span>تعديل البيانات</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Emergency Priority Vehicles Registry (5%) */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-3">
              <div>
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                  المركبات وأولوية الطوارئ الموثقة (5%)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  تُمنح هذه الصفة لمركبات الإسعاف والطوارئ والجهات الحرجة لتستفيد من احتياطي الـ 5%.
                </p>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm max-h-72 overflow-y-auto">
                {vehiclesList.length === 0 ? (
                  <p className="text-slate-500 dark:text-slate-400 py-3">لا توجد مركبات مسجلة بعد.</p>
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
                        className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold cursor-pointer ${
                          v.priority_flag === 1
                            ? 'bg-[#E5A93C] text-[#0F242D] font-bold'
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
        )}

        {/* TAB: ALLOCATIONS & BATCHES (matching image_eb5a7b13.png) */}
        {tab === 'allocations' && isAdmin && (
          <div className="space-y-6">
            {/* Central Create Allocation Panel */}
            {allocCreateOpen && (
              <form
                onSubmit={handleCreateCentralAllocation}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0D6E6E] dark:text-[#E5A93C]">
                    فتح حصة وقود وتوليد الدفعات الزمنية تلقائياً
                  </h2>
                  <button
                    type="button"
                    onClick={handlePreviewNewAllocation}
                    className="min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-[#0F242D] dark:text-slate-200 cursor-pointer"
                  >
                    احتساب المعاينة قبل الفتح
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">المحطة</label>
                    <select
                      value={newAllocStationId}
                      onChange={(e) => {
                        const sid = e.target.value;
                        setNewAllocStationId(sid);
                        const st = stations.find((x) => String(x.id) === sid);
                        if (st) {
                          setNewAllocPumpsCar(st.pumps_car || 2);
                          setNewAllocPumpsMoto(st.pumps_motorcycle || 1);
                        }
                      }}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    >
                      {stations.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.code || `ST-${s.id}`})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">نوع الوقود</label>
                    <select
                      value={newAllocFuel}
                      onChange={(e) => setNewAllocFuel(e.target.value as 'petrol' | 'diesel')}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                    >
                      <option value="petrol">بترول (بنزين)</option>
                      <option value="diesel">ديزل (سولار)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">إجمالي الكمية (لتر)</label>
                    <input
                      type="number"
                      min={200}
                      step={100}
                      value={newAllocLiters}
                      onChange={(e) => setNewAllocLiters(Number(e.target.value))}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-code"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">نسبة السيارات (%)</label>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={newAllocCarShare}
                      onChange={(e) => setNewAllocCarShare(Number(e.target.value))}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-code"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">سقف السيارة (لتر)</label>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={newAllocMaxCar}
                      onChange={(e) => setNewAllocMaxCar(Number(e.target.value))}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-code"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">سقف الدراجة (لتر)</label>
                    <input
                      type="number"
                      min={4}
                      max={40}
                      value={newAllocMaxMoto}
                      onChange={(e) => setNewAllocMaxMoto(Number(e.target.value))}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-code"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">بداية الحصة</label>
                    <input
                      type="datetime-local"
                      value={newAllocStartsAt}
                      onChange={(e) => setNewAllocStartsAt(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-mono-code"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">نهاية الحصة</label>
                    <input
                      type="datetime-local"
                      value={newAllocEndsAt}
                      onChange={(e) => setNewAllocEndsAt(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-mono-code"
                    />
                  </div>
                </div>

                {newAllocPreview && (
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">دفعات السيارات</div>
                      <div className="font-mono-code font-bold text-[#0F242D] dark:text-white mt-0.5 tabular-nums">
                        {newAllocPreview.car.batchCount} دفعة ({newAllocPreview.car.totalVehicles} سيارة)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">دفعات الدراجات</div>
                      <div className="font-mono-code font-bold text-[#0F242D] dark:text-white mt-0.5 tabular-nums">
                        {newAllocPreview.motorcycle.batchCount} دفعة ({newAllocPreview.motorcycle.totalVehicles} دراجة)
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">احتياطي الطوارئ (5%)</div>
                      <div className="font-mono-code font-bold text-amber-700 dark:text-amber-300 mt-0.5 tabular-nums">
                        {newAllocPreview.emergency.reserveLiters} لتر
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">الذروة المتوقعة بالمحطة</div>
                      <div className="font-mono-code font-bold text-[#0F242D] dark:text-white mt-0.5 tabular-nums">
                        {newAllocPreview.peakAtStationEstimate} مركبة
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    className="min-h-[42px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-6 text-sm font-bold text-white cursor-pointer"
                  >
                    اعتماد وفتح الحصة الآن
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllocCreateOpen(false)}
                    className="min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-sm font-semibold cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            )}

            {/* Live & Today Batches Card matching image_eb5a7b13.png */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white">
                الدفعات الجارية والمفتوحة اليوم
              </h2>
              {liveBatches.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border-2 border-[#0D6E6E] text-[#0D6E6E] dark:border-[#E5A93C] dark:text-[#E5A93C]">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div className="font-display text-base font-bold text-[#0F242D] dark:text-white">لا دفعات جارية الآن</div>
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    الدفعات الجارية هي التي يُنادى عليها أو تُعبَّأ، إضافة إلى دفعات اليوم المفتوحة للحجز.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {liveBatches.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-[#0D6E6E] dark:text-[#E5A93C]">
                          {b.station_name}
                        </span>
                        <span className="font-mono-code text-slate-500 dark:text-slate-400">
                          {b.fuel_type === 'petrol' ? 'بترول' : 'ديزل'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="font-display font-bold text-sm text-[#0F242D] dark:text-white">
                          دفعة #{b.batch_number} · {b.vehicle_type === 'car' ? 'سيارات' : 'دراجات'}
                        </span>
                        <span className="font-mono-code text-xs font-bold tabular-nums text-[#0F242D] dark:text-white">
                          {b.booked_count} / {b.capacity}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                        <span className="tabular-nums">{formatDateTimeShort(b.scheduled_at)}</span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {b.status === 'called'
                            ? 'تم النداء'
                            : b.status === 'receiving'
                              ? 'تحت التعبئة'
                              : 'مفتوحة للحجز'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Allocations Multi-Filter Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedAllocFilter({
                  q: allocSearchInput,
                  stationId: allocStationInput,
                  fuelType: allocFuelInput,
                  status: allocStatusInput,
                });
              }}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-4 sm:p-5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
                <div className="lg:col-span-4">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">بحث بالمحطة</label>
                  <input
                    type="text"
                    value={allocSearchInput}
                    onChange={(e) => setAllocSearchInput(e.target.value)}
                    placeholder="اسم المحطة أو رمزها"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">المحطة</label>
                  <select
                    value={allocStationInput}
                    onChange={(e) => setAllocStationInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                  >
                    <option value="0">كل المحطات</option>
                    {stations.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">الوقود</label>
                  <select
                    value={allocFuelInput}
                    onChange={(e) => setAllocFuelInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                  >
                    <option value="all">كل الأنواع</option>
                    <option value="petrol">بترول</option>
                    <option value="diesel">ديزل</option>
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">الحالة</label>
                  <select
                    value={allocStatusInput}
                    onChange={(e) => setAllocStatusInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                  >
                    <option value="all">كل الحالات</option>
                    <option value="open">مفتوحة</option>
                    <option value="paused">متوقفة مؤقتاً</option>
                    <option value="emergency_stopped">إيقاف طارئ</option>
                    <option value="closed">مغلقة</option>
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <button
                    type="submit"
                    className="w-full min-h-[42px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 text-sm font-bold text-white cursor-pointer"
                  >
                    تصفية
                  </button>
                </div>
              </div>
            </form>

            {/* All Allocations Table */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white">كل الحصص</h2>
              {allocationsList.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                  لا توجد حصص مسجلة مطابقة لعوامل التصفية.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 text-right">المحطة</th>
                        <th className="py-2.5 text-right">الوقود</th>
                        <th className="py-2.5 text-right">المخصص / المتبقي</th>
                        <th className="py-2.5 text-right">الفترة</th>
                        <th className="py-2.5 text-right">الدفعات</th>
                        <th className="py-2.5 text-right">الحالة</th>
                        <th className="py-2.5 text-right">تحكم فوري</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {allocationsList.map((a) => {
                        const stMeta = ALLOC_STATUS_AR[a.status] ?? ALLOC_STATUS_AR.draft;
                        return (
                          <tr key={a.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/30">
                            <td className="py-3">
                              <div className="font-semibold text-[#0F242D] dark:text-white">{a.station_name}</div>
                              <div className="font-mono-code text-xs text-slate-500 dark:text-slate-400">
                                {a.station_code || `ST-${a.station_id}`} · {a.station_city}
                              </div>
                            </td>
                            <td className="py-3 font-semibold">{a.fuel_type === 'petrol' ? 'بترول' : 'ديزل'}</td>
                            <td className="py-3 font-mono-code tabular-nums whitespace-nowrap">
                              <span className="font-bold text-[#0F242D] dark:text-white">
                                {Number(a.remaining_liters).toLocaleString('en-US')}
                              </span>
                              <span className="text-slate-400"> / {Number(a.total_liters).toLocaleString('en-US')} لتر</span>
                            </td>
                            <td className="py-3 font-mono-code text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {formatDateTimeShort(a.starts_at)} ← {formatDateTimeShort(a.ends_at)}
                            </td>
                            <td className="py-3 font-mono-code text-xs tabular-nums">
                              {a.batches_count} دفعة ({a.active_bookings_count} نشط)
                            </td>
                            <td className="py-3 whitespace-nowrap">
                              <span className={`inline-block rounded-lg px-2.5 py-1 text-xs font-semibold ${stMeta.cls}`}>
                                {stMeta.label}
                              </span>
                            </td>
                            <td className="py-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                {a.status === 'open' && (
                                  <button
                                    type="button"
                                    onClick={() => handleAllocationAction(a.id, 'pause')}
                                    className="min-h-[32px] inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-800 px-2.5 text-xs font-semibold text-amber-800 dark:text-amber-300 cursor-pointer"
                                  >
                                    <Pause className="h-3 w-3" />
                                    إيقاف مؤقت
                                  </button>
                                )}
                                {(a.status === 'paused' || a.status === 'emergency_stopped') && (
                                  <button
                                    type="button"
                                    onClick={() => handleAllocationAction(a.id, 'resume')}
                                    className="min-h-[32px] inline-flex items-center gap-1 rounded-lg bg-[#0D6E6E] px-2.5 text-xs font-semibold text-white cursor-pointer"
                                  >
                                    <Play className="h-3 w-3" />
                                    استئناف
                                  </button>
                                )}
                                {(a.status === 'open' || a.status === 'paused') && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleAllocationAction(a.id, 'emergency-stop')}
                                      className="min-h-[32px] inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 text-xs font-semibold text-white cursor-pointer"
                                    >
                                      <ShieldOff className="h-3 w-3" />
                                      طوارئ
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleAllocationAction(a.id, 'close')}
                                      className="min-h-[32px] rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 text-xs font-semibold cursor-pointer"
                                    >
                                      إغلاق
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB: REPORTS & FAIRNESS INDICATORS (matching image_bc6c1cf6.png) */}
        {tab === 'reports' && (
          <div className="space-y-6">
            {/* Period & Station Selector Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadReports(reportRangeInput, reportStationInput);
              }}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-4 sm:p-5"
            >
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-5">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">الفترة</label>
                  <select
                    value={reportRangeInput}
                    onChange={(e) => setReportRangeInput(e.target.value as 'today' | '7d' | '30d')}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm"
                  >
                    <option value="today">اليوم</option>
                    <option value="7d">آخر 7 أيام</option>
                    <option value="30d">آخر 30 يوماً</option>
                  </select>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">المحطة</label>
                  <select
                    value={reportStationInput}
                    onChange={(e) => setReportStationInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm"
                  >
                    <option value="0">كل المحطات</option>
                    {stations.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">الفترة المحسوبة</div>
                  <div className="min-h-[42px] flex items-center font-mono-code text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    {reportData ? `${reportData.dateFrom} إلى ${reportData.dateTo}` : '...'}
                  </div>
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    disabled={reportLoading}
                    className="w-full min-h-[42px] rounded-xl bg-[#E5A93C] hover:bg-[#d89c2e] px-4 text-sm font-bold text-[#0F242D] cursor-pointer disabled:opacity-60"
                  >
                    {reportLoading ? 'جاري العرض...' : 'عرض التقرير'}
                  </button>
                </div>
              </div>
            </form>

            {reportData && (
              <>
                {/* 5 KPI Cards matching image_bc6c1cf6.png */}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 text-center sm:text-right">
                    <div className="font-mono-code text-3xl font-bold text-[#0D6E6E] dark:text-[#38BDF8] tabular-nums">
                      {reportData.kpis.totalBookings}
                    </div>
                    <div className="font-display text-sm font-bold text-[#0F242D] dark:text-white mt-1.5">حجوزات الفترة</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {reportData.kpis.completedBookings} اكتملت
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 text-center sm:text-right">
                    <div className="font-mono-code text-3xl font-bold text-[#0D6E6E] dark:text-emerald-400 tabular-nums">
                      {reportData.kpis.fuelingCount}
                    </div>
                    <div className="font-display text-sm font-bold text-[#0F242D] dark:text-white mt-1.5">عمليات تعبئة</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {reportData.kpis.fueledLiters.toLocaleString('en-US')} لتر
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 text-center sm:text-right">
                    <div className="font-mono-code text-3xl font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                      {reportData.kpis.noShowCount}
                    </div>
                    <div className="font-display text-sm font-bold text-[#0F242D] dark:text-white mt-1.5">لم يحضروا</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {reportData.kpis.expiredCount} انتهت مهلتهم
                    </div>
                  </div>

                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 text-center sm:text-right">
                    <div className="font-mono-code text-3xl font-bold text-[#0D6E6E] dark:text-slate-200 tabular-nums">
                      {reportData.kpis.cancelledCount}
                    </div>
                    <div className="font-display text-sm font-bold text-[#0F242D] dark:text-white mt-1.5">حجوزات ملغية</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">خلال الفترة المختارة</div>
                  </div>

                  <div className="col-span-2 lg:col-span-1 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 text-center sm:text-right">
                    <div className="font-mono-code text-3xl font-bold text-red-700 dark:text-red-400 tabular-nums">
                      {reportData.kpis.complaintsCount}
                    </div>
                    <div className="font-display text-sm font-bold text-[#0F242D] dark:text-white mt-1.5">شكاوى واردة</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">خلال الفترة المختارة</div>
                  </div>
                </div>

                {/* 2-Column Breakdown: Bookings by Status + Fairness Indicator */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                  <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-4">
                    <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white">
                      الحجوزات حسب الحالة
                    </h2>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                            <th className="py-2.5 text-right">الحالة</th>
                            <th className="py-2.5 text-right">العدد</th>
                            <th className="py-2.5 text-right">النسبة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {reportData.statusBreakdown.map((row) => (
                            <tr key={row.status}>
                              <td className="py-3 font-medium text-[#0F242D] dark:text-white">{row.label}</td>
                              <td className="py-3 font-mono-code tabular-nums text-[#0F242D] dark:text-slate-200">{row.count}</td>
                              <td className="py-3 font-mono-code tabular-nums text-slate-600 dark:text-slate-300">{row.percent}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-5">
                    <div>
                      <h2 className="font-display text-lg font-bold text-[#0F242D] dark:text-white">
                        مؤشر العدالة: سيارات ودراجات
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        يقارن توزيع لترات التعبئة الفعلي بمتوسط الحصص المخططة في الحصص المتداخلة مع الفترة. هو مؤشر مراجعة، لا حكم تلقائي على محطة.
                      </p>
                    </div>

                    <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <h3 className="font-display text-sm font-bold text-[#0F242D] dark:text-white">
                        التوزيع الفعلي للترات
                      </h3>
                      {reportData.fairness.totalFueledLiters === 0 ? (
                        <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                          لا توجد عمليات تعبئة في الفترة لحساب التوزيع الفعلي.
                        </p>
                      ) : (
                        <div className="space-y-4">
                          <div>
                            <div className="flex items-center justify-between text-xs mb-1.5">
                              <span className="font-semibold text-[#0F242D] dark:text-white">السيارات (فعلي مقابل مخطط)</span>
                              <span className="font-mono-code tabular-nums text-slate-600 dark:text-slate-300">
                                {reportData.fairness.actualCarPercent}% فعلي ({reportData.fairness.actualCarLiters} لتر) · المخطط {reportData.fairness.plannedCarPercent}%
                              </span>
                            </div>
                            <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#0D6E6E] dark:bg-[#38BDF8]"
                                style={{ width: `${reportData.fairness.actualCarPercent}%` }}
                              />
                            </div>
                          </div>

                          <div>
                            <div className="flex items-center justify-between text-xs mb-1.5">
                              <span className="font-semibold text-[#0F242D] dark:text-white">الدراجات النارية (فعلي مقابل مخطط)</span>
                              <span className="font-mono-code tabular-nums text-slate-600 dark:text-slate-300">
                                {reportData.fairness.actualMotoPercent}% فعلي ({reportData.fairness.actualMotoLiters} لتر) · المخطط {reportData.fairness.plannedMotoPercent}%
                              </span>
                            </div>
                            <div className="h-3 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#E5A93C]"
                                style={{ width: `${reportData.fairness.actualMotoPercent}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}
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

        {/* TAB: BOOKINGS & GLOBAL SEARCH */}
        {tab === 'bookings' && (
          <div className="space-y-5">
            {globalSearchRes && (
              <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/25 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-display text-sm font-bold text-[#0F242D] dark:text-white">
                    نتائج البحث الموحد عن: &ldquo;{globalSearchRes.query}&rdquo;
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalSearchRes(null);
                      setGlobalQuery('');
                      setSearchQuery('');
                    }}
                    className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    مسح البحث الموحد
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="rounded-xl bg-white dark:bg-[#102630] border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                    <div className="font-bold text-[#0D6E6E] dark:text-[#E5A93C]">
                      الحجوزات ({globalSearchRes.bookings.length})
                    </div>
                    {globalSearchRes.bookings.length === 0 ? (
                      <div className="text-slate-400">لا توجد حجوزات مطابقة</div>
                    ) : (
                      globalSearchRes.bookings.slice(0, 5).map((bk) => (
                        <div key={String(bk.id)} className="border-t border-slate-100 dark:border-slate-800 pt-1.5">
                          <span className="font-mono-code font-bold">{String(bk.plate_number)}</span> · {String(bk.driver_name)} ({String(bk.manual_code)})
                        </div>
                      ))
                    )}
                  </div>
                  <div className="rounded-xl bg-white dark:bg-[#102630] border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                    <div className="font-bold text-[#0D6E6E] dark:text-[#E5A93C]">
                      المستخدمون ({globalSearchRes.users.length})
                    </div>
                    {globalSearchRes.users.length === 0 ? (
                      <div className="text-slate-400">لا يوجد مستخدمون مطابقون</div>
                    ) : (
                      globalSearchRes.users.slice(0, 5).map((u) => (
                        <div key={u.id} className="border-t border-slate-100 dark:border-slate-800 pt-1.5 flex justify-between gap-2">
                          <span>{u.name} ({u.phone})</span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => {
                                setUserSearchInput(u.phone);
                                setAppliedUserSearch(u.phone);
                                setTab('users');
                              }}
                              className="text-[#0D6E6E] dark:text-[#E5A93C] font-bold cursor-pointer"
                            >
                              فتح
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  <div className="rounded-xl bg-white dark:bg-[#102630] border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
                    <div className="font-bold text-[#0D6E6E] dark:text-[#E5A93C]">
                      المحطات ({globalSearchRes.stations.length})
                    </div>
                    {globalSearchRes.stations.length === 0 ? (
                      <div className="text-slate-400">لا توجد محطات مطابقة</div>
                    ) : (
                      globalSearchRes.stations.slice(0, 5).map((st) => (
                        <div key={st.id} className="border-t border-slate-100 dark:border-slate-800 pt-1.5 flex justify-between gap-2">
                          <span>{st.name} ({st.code || st.city})</span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => {
                                setStationSearchInput(st.name);
                                setAppliedStationSearch(st.name);
                                setTab('stations');
                              }}
                              className="text-[#0D6E6E] dark:text-[#E5A93C] font-bold cursor-pointer"
                            >
                              فتح
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                  <FileSearch className="h-4 w-4 text-[#0D6E6E] dark:text-[#E5A93C]" />
                  سجل الحجوزات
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
                  ['waiting', 'قيد التأكيد'],
                  ['called', 'تم النداء'],
                  ['arrived', 'تم التحقق'],
                  ['completed', 'مكتمل'],
                  ['no_show', 'لم يحضر'],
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
                      <th className="py-2.5 text-right">الدور</th>
                      <th className="py-2.5 text-right">اللوحة</th>
                      <th className="py-2.5 text-right">السائق</th>
                      <th className="py-2.5 text-right">المحطة</th>
                      <th className="py-2.5 text-right">الرمز اليدوي</th>
                      <th className="py-2.5 text-right">الحالة</th>
                      <th className="py-2.5 text-left">نداء فردي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredBookings.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                          لا توجد حجوزات مطابقة لعوامل التصفية الحالية.
                        </td>
                      </tr>
                    ) : (
                      filteredBookings.map((b) => {
                        const rawStatus = String(b.status);
                        const bookingId = Number(b.id);
                        const canNotifySingle = ['waiting', 'booked', 'waitlisted', 'called', 'arrived'].includes(rawStatus);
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
                            <td className="py-2.5 text-left">
                              {canNotifySingle ? (
                                <button
                                  type="button"
                                  disabled={notifyingBookingId === bookingId}
                                  onClick={() => handleNotifySingleBooking(bookingId)}
                                  className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg bg-[#0D6E6E]/10 dark:bg-[#E5A93C]/15 border border-[#0D6E6E]/25 dark:border-[#E5A93C]/35 px-2.5 py-1 text-xs font-bold text-[#0D6E6E] dark:text-[#E5A93C] hover:bg-[#0D6E6E] hover:text-white dark:hover:bg-[#E5A93C] dark:hover:text-[#0F242D] transition-colors cursor-pointer disabled:opacity-50"
                                >
                                  <BellRing className="h-3.5 w-3.5" />
                                  {notifyingBookingId === bookingId ? 'جاري الإرسال...' : 'نداء للحضور'}
                                </button>
                              ) : (
                                <span className="text-xs text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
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
                    إصدار تعميم رسمي وإشعار FCM
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    يظهر فوراً في التطبيق ويرسل إشعار Push مباشرة إلى هواتف السائقين أو موظفي المحطات.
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
                      onChange={(e) => setBcAudience(e.target.value as 'all' | 'drivers' | 'stations' | 'single')}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    >
                      <option value="all">الجميع (سائقون ومحطات)</option>
                      <option value="drivers">السائقون فقط</option>
                      <option value="stations">موظفو المحطات فقط</option>
                      <option value="single">شخص محدد (إشعار فردي مباشر)</option>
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

                {bcAudience === 'single' && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-2.5">
                    <label className="block text-xs font-semibold text-[#0F242D] dark:text-white">
                      اختر العميل أو الموظف المستهدف
                    </label>
                    <input
                      type="text"
                      value={bcUserSearch}
                      onChange={(e) => setBcUserSearch(e.target.value)}
                      placeholder="ابحث بالاسم أو رقم الهاتف..."
                      className="w-full min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-xs"
                    />
                    <select
                      value={bcTargetUserId}
                      onChange={(e) => setBcTargetUserId(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-xs"
                    >
                      {usersList
                        .filter((u) => {
                          const q = bcUserSearch.trim().toLowerCase();
                          if (!q) return true;
                          return u.name.toLowerCase().includes(q) || u.phone.toLowerCase().includes(q);
                        })
                        .slice(0, 80)
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} · {u.phone} ({ROLE_AR[u.role] ?? u.role})
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={bcSending}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-5 py-2 text-sm font-bold text-white disabled:opacity-50 cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                  <span>
                    {bcSending
                      ? 'جاري الإرسال...'
                      : bcAudience === 'single'
                      ? 'إرسال الإشعار للشخص المحدد الآن'
                      : 'اعتماد وبث التعميم الآن'}
                  </span>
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
                                b.severity === 'urgent' ? 'text-red-700 dark:text-red-400' : 'text-[#0D6E6E] dark:text-[#E5A93C]'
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

        {/* TAB: COMPLAINTS & EXCEPTIONS */}
        {tab === 'complaints' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">الشكاوى الواردة</h2>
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
                <p className="text-sm text-slate-500 dark:text-slate-400 py-4">لا توجد شكاوى في هذا التصنيف.</p>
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
                          className="min-h-[40px] rounded-xl bg-[#0D6E6E] px-3 text-xs font-semibold text-white cursor-pointer"
                        >
                          رد وإغلاق
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-5 space-y-3">
              <div>
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                  الاستثناءات اليدوية خارج الدور
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  كل تعبئة تمت خارج الطابور المجدول تُوثق باللوحة والسبب والموظف.
                </p>
              </div>
              {!overview?.recentExceptions || overview.recentExceptions.length === 0 ? (
                <p className="text-sm text-emerald-700 dark:text-emerald-400 font-medium py-3">
                  لا توجد أي استثناءات يدوية خارج الدور حتى الآن.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto text-sm">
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
                          {formatDateTimeShort(ex.fueled_at)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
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
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#E5A93C] px-5 py-2 text-sm font-bold text-[#0F242D] hover:bg-[#d89c2e] disabled:opacity-50 cursor-pointer shrink-0"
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
                      {stressReport.passed ? 'النتيجة: ناجح — صفر تجاوز لسعة الدفعة' : 'النتيجة: فشل في أحد شروط التزامن'}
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

        {/* TAB: SETTINGS (YPC IDENTITY, ADMIN ACCOUNT & WORK RULES) */}
        {tab === 'settings' && isAdmin && (
          <div className="space-y-6">
            {/* Card 1: Admin Self Profile & Password Change */}
            <form
              onSubmit={handleSaveSelfProfile}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-5"
            >
              <div>
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-[#D9922B]" />
                  <span>حساب الإدارة وتغيير كلمة السر</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  عدّل اسم حسابك الإداري أو رقم الهاتف أو حدّث كلمة المرور بأمان.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">الاسم الكامل</label>
                  <input
                    type="text"
                    required
                    value={selfName}
                    onChange={(e) => setSelfName(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">رقم الهاتف</label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={selfPhone}
                    onChange={(e) => setSelfPhone(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code text-right"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/40 p-4 space-y-3">
                <div className="text-xs font-bold text-[#0F242D] dark:text-white">تغيير كلمة المرور (اختياري)</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">كلمة المرور الحالية</label>
                    <input
                      type="password"
                      value={selfCurrentPassword}
                      onChange={(e) => setSelfCurrentPassword(e.target.value)}
                      placeholder="مطلوبة عند تغيير كلمة السر"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">كلمة المرور الجديدة</label>
                    <input
                      type="password"
                      minLength={6}
                      value={selfNewPassword}
                      onChange={(e) => setSelfNewPassword(e.target.value)}
                      placeholder="6 أحرف على الأقل"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">تأكيد كلمة المرور الجديدة</label>
                    <input
                      type="password"
                      minLength={6}
                      value={selfConfirmPassword}
                      onChange={(e) => setSelfConfirmPassword(e.target.value)}
                      placeholder="أعد كتابة كلمة السر"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingSelfProfile}
                className="min-h-[44px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] disabled:opacity-60 px-6 py-2 text-sm font-bold text-white cursor-pointer"
              >
                {savingSelfProfile ? 'جارٍ الحفظ...' : 'حفظ بيانات الحساب وكلمة السر'}
              </button>
            </form>

            {/* Card 2: YPC Company Identity Settings */}
            <form
              onSubmit={handleSaveCompanySettings}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-5"
            >
              <div className="flex items-center gap-3">
                <img
                  src="/ypc-logo.png"
                  alt="شركة النفط اليمنية"
                  className="h-11 w-11 rounded-xl border border-slate-200 bg-white object-contain p-1 shrink-0"
                />
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">
                    بيانات شركة النفط اليمنية
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    تظهر هذه البيانات الرسمية في لوحة الإدارة والتطبيق والصفحات العامة.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">اسم الشركة الرسمي</label>
                  <input
                    type="text"
                    required
                    value={companySettings.company_name}
                    onChange={(e) => setCompanySettings((prev) => ({ ...prev, company_name: e.target.value }))}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">الوصف المختصر للشركة</label>
                  <input
                    type="text"
                    value={companySettings.company_tagline}
                    onChange={(e) => setCompanySettings((prev) => ({ ...prev, company_tagline: e.target.value }))}
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">رقم التواصل والدعم الرسمي</label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={companySettings.company_support_phone}
                    onChange={(e) => setCompanySettings((prev) => ({ ...prev, company_support_phone: e.target.value }))}
                    placeholder="77xxxxxxx"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code text-right"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">عنوان المقر الرئيسي</label>
                  <input
                    type="text"
                    value={companySettings.company_address}
                    onChange={(e) => setCompanySettings((prev) => ({ ...prev, company_address: e.target.value }))}
                    placeholder="مثال: صنعاء — شارع الستين"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingCompany}
                className="min-h-[44px] rounded-xl bg-[#D9922B] hover:bg-[#c58222] disabled:opacity-60 px-6 py-2 text-sm font-bold text-[#0F242D] cursor-pointer"
              >
                {savingCompany ? 'جارٍ الحفظ...' : 'حفظ بيانات شركة النفط'}
              </button>
            </form>

            {/* Card 3: Operational Work Rules */}
            <form onSubmit={handleSaveSettings} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-5">
              <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white">قواعد العمل والتشغيل العامة</h2>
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
                className="min-h-[44px] rounded-xl bg-[#0D6E6E] hover:bg-[#095959] px-6 py-2 text-sm font-bold text-white cursor-pointer"
              >
                حفظ قواعد العمل
              </button>
            </form>
          </div>
        )}

        {/* TAB: MOBILE APP & UPDATES */}
        {tab === 'mobile_app' && isAdmin && (
          <form onSubmit={handleSaveAppConfig} className="space-y-6">
            {/* Shareable Download Link & Web Visitor Prompt */}
            <div className="rounded-2xl border border-[#D9922B]/40 bg-gradient-to-bl from-[#13313D] to-[#0B1E26] text-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-base font-bold flex items-center gap-2">
                    <Globe className="h-4 w-4 text-[#E5A93C]" />
                    <span>مشاركة رابط تنزيل التطبيق وإشعار زوار الويب</span>
                  </h2>
                  <p className="text-xs text-slate-300 mt-1">
                    شارك صفحة التنزيل الرسمية مع السائقين وموظفي المحطات ليحمّلوا التطبيق مباشرة بضغطة زر.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyDownloadShareLink}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#D9922B] hover:bg-[#c58222] px-4 py-2 text-xs font-bold text-[#0F242D] cursor-pointer"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>نسخ رابط المشاركة</span>
                  </button>
                  <a
                    href="/download"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/15 px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>فتح صفحة التنزيل</span>
                  </a>
                </div>
              </div>

              <div className="rounded-xl bg-black/25 border border-white/10 px-4 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-300">رابط صفحة التنزيل العامة:</span>
                <span dir="ltr" className="font-mono-code text-xs font-semibold text-[#E5A93C] truncate">
                  {typeof window !== 'undefined' ? `${window.location.origin}/download` : '/download'}
                </span>
              </div>

              <label className="flex items-start gap-3 rounded-xl border border-white/15 bg-white/5 p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={appConfig.webBannerEnabled}
                  onChange={(e) => setAppConfig((prev) => ({ ...prev, webBannerEnabled: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-[#D9922B]"
                />
                <div>
                  <div className="text-sm font-bold text-white">إظهار رسالة تنزيل التطبيق تلقائياً لزوار موقع الويب</div>
                  <div className="text-xs text-slate-300 mt-0.5">
                    عند فتح أي عميل لموقع الويب يظهر له شريط أنيق يدعوه لتنزيل التطبيق مباشرة (بشرط إضافة رابط APK أو متجر أدناه).
                  </div>
                </div>
              </label>
            </div>

            {/* Official Store & Direct APK Links */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-5">
              <div>
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                  <Globe className="h-4 w-4 text-[#D9922B]" />
                  <span>روابط المتاجر الرسمية والتحميل المباشر</span>
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    رابط Google Play (أندرويد)
                  </label>
                  <input
                    dir="ltr"
                    type="url"
                    value={appConfig.googlePlayUrl}
                    onChange={(e) => setAppConfig((prev) => ({ ...prev, googlePlayUrl: e.target.value }))}
                    placeholder="https://play.google.com/store/apps/details?id=com.example.station"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    رابط App Store (آيفون iOS)
                  </label>
                  <input
                    dir="ltr"
                    type="url"
                    value={appConfig.appStoreUrl}
                    onChange={(e) => setAppConfig((prev) => ({ ...prev, appStoreUrl: e.target.value }))}
                    placeholder="https://apps.apple.com/app/id..."
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      رابط ملف APK المباشر (اختياري)
                    </label>
                    {appConfig.apkUrl && (
                      <a
                        href={appConfig.apkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        <span>تنزيل</span>
                      </a>
                    )}
                  </div>
                  <input
                    dir="ltr"
                    type="url"
                    value={appConfig.apkUrl}
                    onChange={(e) => setAppConfig((prev) => ({ ...prev, apkUrl: e.target.value }))}
                    placeholder="https://github.com/username/repo/releases/latest/download/app-release.apk"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    يُستخدم هذا الرابط في شريط تثبيت التطبيق لزوار الجوال وفي زر التحديث التلقائي داخل تطبيق فلاتر.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    رابط Huawei AppGallery (اختياري)
                  </label>
                  <input
                    dir="ltr"
                    type="url"
                    value={appConfig.huaweiUrl}
                    onChange={(e) => setAppConfig((prev) => ({ ...prev, huaweiUrl: e.target.value }))}
                    placeholder="https://appgallery.huawei.com/app/..."
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code"
                  />
                </div>
              </div>
            </div>

            {/* Flutter In-App Auto Update System */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#102630] p-6 space-y-5">
              <div>
                <h2 className="font-display text-base font-bold text-[#0F242D] dark:text-white flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-[#D9922B]" />
                  <span>نظام تنبيه التحديث داخل تطبيق فلاتر (Android)</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  عند رفع نسخة APK أحدث، ارفع رقم الإصدار أو رقم البناء هنا ليظهر للعملاء إشعار التحديث تلقائياً عند فتح التطبيق.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    أحدث رقم إصدار للتطبيق (Version)
                  </label>
                  <input
                    dir="ltr"
                    type="text"
                    value={appConfig.latestVersion}
                    onChange={(e) => setAppConfig((prev) => ({ ...prev, latestVersion: e.target.value }))}
                    placeholder="1.0.1"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    مثال: 1.0.1 — مطابق للجزء الأول في pubspec.yaml (الحالي 1.0.0)
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    رقم البناء الأحدث (Build Number)
                  </label>
                  <input
                    dir="ltr"
                    type="number"
                    min={1}
                    value={appConfig.latestBuild}
                    onChange={(e) =>
                      setAppConfig((prev) => ({ ...prev, latestBuild: Math.max(1, Number(e.target.value) || 1) }))
                    }
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white px-3 text-sm font-mono-code tabular-nums"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    مثال: 2 عند التحديث من 1.0.0+1 إلى 1.0.1+2
                  </p>
                </div>
              </div>

              <label className="flex items-start gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 p-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={appConfig.forceUpdate}
                  onChange={(e) => setAppConfig((prev) => ({ ...prev, forceUpdate: e.target.checked }))}
                  className="mt-0.5 h-4 w-4 accent-[#0D6E6E]"
                />
                <div>
                  <div className="text-sm font-bold text-[#0F242D] dark:text-white">تحديث إجباري (Force Update)</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    عند التفعيل لا يمكن للعميل إغلاق نافذة التحديث قبل تحميل النسخة الجديدة. اتركه مغلقاً للتحديث الاختياري.
                  </div>
                </div>
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  ملاحظات ومزايا التحديث (تظهر للعميل في نافذة التحديث)
                </label>
                <textarea
                  rows={3}
                  value={appConfig.releaseNotes}
                  onChange={(e) => setAppConfig((prev) => ({ ...prev, releaseNotes: e.target.value }))}
                  placeholder="مثال: تحسين سرعة إشعارات نداء الدفعات وإصلاحات عامة..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white p-3 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  السياسة والشروط العامة (تظهر في إعدادات تطبيق الجوال)
                </label>
                <textarea
                  rows={5}
                  value={appConfig.policyTerms}
                  onChange={(e) => setAppConfig((prev) => ({ ...prev, policyTerms: e.target.value }))}
                  placeholder="اكتب هنا سياسة الخصوصية وشروط الحجز والتعبئة المعتمدة من الشركة لتظهر للعملاء في إعدادات التطبيق..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0F242D] dark:text-white p-3 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={appSaving}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#0D6E6E] hover:bg-[#095959] disabled:opacity-60 px-6 py-2 text-sm font-bold text-white cursor-pointer"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{appSaving ? 'جارٍ الحفظ...' : 'حفظ روابط التطبيق وإعدادات التحديث'}</span>
              </button>
            </div>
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
                    <th className="py-2.5 text-right">الوقت</th>
                    <th className="py-2.5 text-right">المنفذ</th>
                    <th className="py-2.5 text-right">العملية</th>
                    <th className="py-2.5 text-right">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredAuditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {formatDateTimeShort(log.created_at)}
                      </td>
                      <td className="py-2.5 font-medium text-[#0F242D] dark:text-white">
                        {log.actor_name} <span className="text-xs text-slate-400">({ROLE_AR[log.actor_role] || log.actor_role})</span>
                      </td>
                      <td className="py-2.5 font-mono-code text-xs text-[#0D6E6E] dark:text-[#E5A93C]">{log.action}</td>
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
