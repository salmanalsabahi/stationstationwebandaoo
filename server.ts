import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  createNotification,
  dbAll,
  dbGet,
  dbInfo,
  dbRun,
  getSettingNumber,
  getSettingString,
  initDatabase,
  runInTransaction,
  upsertSetting,
  writeAuditLog,
} from './server/db.ts';
import { isFcmConfigured } from './server/fcm.ts';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  createSession,
  hashPassword,
  loadUserWithStation,
  recordLoginFailure,
  requireAuth,
  requireRoles,
  revokeSession,
  revokeUserSessions,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import {
  calculateAllocationPlan,
  callBatch,
  cancelDriverBooking,
  completeFueling,
  createDriverBooking,
  createFuelAllocation,
  DomainError,
  getBookingDetailById,
  getPlateCooldownEndMs,
  normalizePlate,
  setAllocationControlState,
  verifyArrival,
} from './server/queueEngine.ts';
import { runSchedulerCycle } from './server/scheduler.ts';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// CORS support for Flutter mobile & external clients
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

function handleRouteError(res: Response, err: unknown): void {
  if (err instanceof DomainError) {
    res.status(err.status).json({ ok: false, code: err.code, message: err.message });
    return;
  }
  const msg = err instanceof Error ? err.message : '';
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (msg.includes('UNIQUE constraint failed') || code === 'ER_DUP_ENTRY' || msg.includes('Duplicate entry')) {
    res.status(409).json({ ok: false, code: 'CONFLICT', message: 'البيانات مسجلة مسبقاً في النظام.' });
    return;
  }
  console.error('Unhandled API error:', err);
  res.status(500).json({ ok: false, code: 'SERVER_ERROR', message: 'حدث خطأ غير متوقع في السيرفر.' });
}

function cleanPhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\s\-()]/g, '').trim();
}

// ---------------------------------------------------------------------------
// Health Check
// ---------------------------------------------------------------------------

app.get('/api/v1/health', async (_req: Request, res: Response) => {
  try {
    await dbGet('SELECT 1 as ok');
    const info = dbInfo();
    res.json({ ok: true, dbEngine: info.engine, database: info.database, fcmConfigured: isFcmConfigured() });
  } catch (err) {
    handleRouteError(res, err);
  }
});

async function loadMobileAppConfig() {
  const [
    googlePlayUrl,
    appStoreUrl,
    apkUrl,
    huaweiUrl,
    latestVersion,
    latestBuild,
    forceUpdateRaw,
    releaseNotes,
    webBannerRaw,
    policyTerms,
    companyName,
    companyTagline,
    companySupportPhone,
    companyAddress,
  ] = await Promise.all([
    getSettingString('app_google_play_url', ''),
    getSettingString('app_app_store_url', ''),
    getSettingString('app_apk_url', ''),
    getSettingString('app_huawei_url', ''),
    getSettingString('app_latest_version', '1.0.0'),
    getSettingNumber('app_latest_build', 1),
    getSettingString('app_force_update', '0'),
    getSettingString('app_release_notes', ''),
    getSettingString('app_web_banner_enabled', '1'),
    getSettingString('app_policy_terms', ''),
    getSettingString('company_name', 'شركة النفط اليمنية'),
    getSettingString('company_tagline', 'رقابة الوقود وإدارة النظام'),
    getSettingString('company_support_phone', ''),
    getSettingString('company_address', ''),
  ]);

  return {
    googlePlayUrl: googlePlayUrl.trim(),
    appStoreUrl: appStoreUrl.trim(),
    apkUrl: apkUrl.trim(),
    huaweiUrl: huaweiUrl.trim(),
    latestVersion: latestVersion.trim() || '1.0.0',
    latestBuild: Number.isFinite(latestBuild) && latestBuild > 0 ? Math.floor(latestBuild) : 1,
    forceUpdate: forceUpdateRaw.trim() === '1' || forceUpdateRaw.trim().toLowerCase() === 'true',
    releaseNotes: releaseNotes.trim(),
    webBannerEnabled: webBannerRaw.trim() !== '0' && webBannerRaw.trim().toLowerCase() !== 'false',
    policyTerms: policyTerms.trim(),
    companyName: companyName.trim() || 'شركة النفط اليمنية',
    companyTagline: companyTagline.trim() || 'رقابة الوقود وإدارة النظام',
    companySupportPhone: companySupportPhone.trim(),
    companyAddress: companyAddress.trim(),
  };
}

app.get('/api/v1/app-config', async (_req: Request, res: Response) => {
  try {
    const config = await loadMobileAppConfig();
    res.json({ ok: true, config });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// ---------------------------------------------------------------------------
// Auth & Bootstrap
// ---------------------------------------------------------------------------

app.get('/api/v1/auth/status', async (_req: Request, res: Response) => {
  try {
    const adminCount = await dbGet<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'`);
    const stationsCount = await dbGet<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM stations`);
    res.json({
      ok: true,
      needsAdminBootstrap: Number(adminCount?.cnt ?? 0) === 0,
      hasEnvPasscode: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0),
      stationsCount: Number(stationsCount?.cnt ?? 0),
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/auth/bootstrap-admin', async (req: Request, res: Response) => {
  try {
    const { name, phone, password, passcode } = req.body ?? {};
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();

    if (envPasscode) {
      if (typeof passcode !== 'string' || passcode.length !== envPasscode.length) {
        throw new DomainError(403, 'INVALID_PASSCODE', 'رمز تأسيس الإدارة غير صحيح.');
      }
      const validPasscode = crypto.timingSafeEqual(Buffer.from(passcode), Buffer.from(envPasscode));
      if (!validPasscode) {
        throw new DomainError(403, 'INVALID_PASSCODE', 'رمز تأسيس الإدارة غير صحيح.');
      }
    }

    const cleanedPhone = cleanPhone(phone);
    if (typeof name !== 'string' || name.trim().length < 2) {
      throw new DomainError(400, 'INVALID_NAME', 'يرجى إدخال اسم صحيح.');
    }
    if (!/^[0-9+]{7,15}$/.test(cleanedPhone)) {
      throw new DomainError(400, 'INVALID_PHONE', 'يرجى إدخال رقم هاتف صحيح (7 إلى 15 رقماً).');
    }
    if (typeof password !== 'string' || password.length < 6) {
      throw new DomainError(400, 'WEAK_PASSWORD', 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
    }

    const tokenData = await runInTransaction(async () => {
      const existingAdmin = await dbGet(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`);
      if (existingAdmin) {
        throw new DomainError(409, 'ALREADY_BOOTSTRAPPED', 'تم تأسيس حساب إدارة النظام مسبقاً.');
      }

      const existingPhone = await dbGet(`SELECT id FROM users WHERE phone = ?`, cleanedPhone);
      if (existingPhone) {
        throw new DomainError(409, 'PHONE_EXISTS', 'رقم الهاتف مسجل مسبقاً.');
      }

      const passwordHash = hashPassword(password);
      const nowIso = new Date().toISOString();
      const insert = await dbRun(
        `INSERT INTO users (name, phone, password_hash, role, status, created_at) VALUES (?, ?, ?, 'admin', 'active', ?)`,
        name.trim(),
        cleanedPhone,
        passwordHash,
        nowIso
      );

      const userId = Number(insert.lastInsertRowid);
      const token = await createSession(userId);
      const user = await loadUserWithStation(userId);

      await writeAuditLog({
        actorId: userId,
        actorName: name.trim(),
        actorRole: 'admin',
        action: 'BOOTSTRAP_ADMIN',
        entity: 'user',
        entityId: userId,
        details: 'تأسيس حساب إدارة النظام الأول',
      });

      return { token, user };
    });

    res.status(201).json({ ok: true, token: tokenData.token, user: tokenData.user });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/auth/register', async (req: Request, res: Response) => {
  try {
    const { name, phone, password } = req.body ?? {};
    const cleanedPhone = cleanPhone(phone);

    if (typeof name !== 'string' || name.trim().length < 2) {
      throw new DomainError(400, 'INVALID_NAME', 'يرجى إدخال الاسم الكامل.');
    }
    if (!/^[0-9+]{7,15}$/.test(cleanedPhone)) {
      throw new DomainError(400, 'INVALID_PHONE', 'يرجى إدخال رقم هاتف صحيح.');
    }
    if (typeof password !== 'string' || password.length < 6) {
      throw new DomainError(400, 'WEAK_PASSWORD', 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
    }

    const existing = await dbGet(`SELECT id FROM users WHERE phone = ?`, cleanedPhone);
    if (existing) {
      throw new DomainError(409, 'PHONE_EXISTS', 'رقم الهاتف مسجل مسبقاً، يرجى تسجيل الدخول.');
    }

    const passwordHash = hashPassword(password);
    const nowIso = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO users (name, phone, password_hash, role, status, created_at) VALUES (?, ?, ?, 'driver', 'active', ?)`,
      name.trim(),
      cleanedPhone,
      passwordHash,
      nowIso
    );

    const userId = Number(result.lastInsertRowid);
    const token = await createSession(userId);
    const user = await loadUserWithStation(userId);

    await writeAuditLog({
      actorId: userId,
      actorName: name.trim(),
      actorRole: 'driver',
      action: 'REGISTER_DRIVER',
      entity: 'user',
      entityId: userId,
      details: `تسجيل سائق جديد (${cleanedPhone})`,
    });

    res.status(201).json({ ok: true, token, user });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/auth/login', async (req: Request, res: Response) => {
  try {
    const { phone, password } = req.body ?? {};
    const cleanedPhone = cleanPhone(phone);

    if (!cleanedPhone || typeof password !== 'string') {
      throw new DomainError(400, 'MISSING_CREDENTIALS', 'يرجى إدخال رقم الهاتف وكلمة المرور.');
    }

    const rateCheck = checkLoginRateLimit(cleanedPhone);
    if (!rateCheck.allowed) {
      throw new DomainError(
        429,
        'TOO_MANY_ATTEMPTS',
        `تم تجاوز محاولات الدخول المسموحة. حاول بعد ${rateCheck.retryAfterSec} ثانية.`
      );
    }

    const row = await dbGet<{ id: number; password_hash: string; status: string }>(
      `SELECT id, password_hash, status FROM users WHERE phone = ?`,
      cleanedPhone
    );

    if (!row || !verifyPassword(password, row.password_hash)) {
      recordLoginFailure(cleanedPhone);
      throw new DomainError(401, 'INVALID_CREDENTIALS', 'رقم الهاتف أو كلمة المرور غير صحيحة.');
    }

    if (row.status === 'suspended') {
      throw new DomainError(403, 'ACCOUNT_SUSPENDED', 'تم إيقاف هذا الحساب من قبل الإدارة.');
    }

    clearLoginFailures(cleanedPhone);
    await dbRun(`UPDATE users SET last_login_at = ? WHERE id = ?`, new Date().toISOString(), row.id);
    const token = await createSession(row.id);
    const user = await loadUserWithStation(row.id);

    res.json({ ok: true, token, user });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/auth/logout', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    if (req.authToken) {
      await revokeSession(req.authToken);
    }
    res.json({ ok: true, message: 'تم تسجيل الخروج بنجاح.' });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({ ok: true, user: req.user });
});

app.put('/api/v1/auth/profile', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { name, phone, currentPassword, newPassword } = req.body ?? {};
    const userId = req.user!.id;

    const currentUser = await dbGet<{ id: number; name: string; phone: string; password_hash: string }>(
      `SELECT id, name, phone, password_hash FROM users WHERE id = ?`,
      userId
    );
    if (!currentUser) {
      throw new DomainError(404, 'USER_NOT_FOUND', 'المستخدم غير موجود.');
    }

    const nextName = typeof name === 'string' && name.trim().length > 0 ? name.trim() : currentUser.name;
    if (nextName.length < 2 || nextName.length > 80) {
      throw new DomainError(400, 'INVALID_NAME', 'يجب أن يكون الاسم بين حرفين و80 حرفاً.');
    }

    const nextPhone = typeof phone === 'string' && phone.trim().length > 0 ? cleanPhone(phone) : currentUser.phone;
    if (!/^[0-9+]{7,15}$/.test(nextPhone)) {
      throw new DomainError(400, 'INVALID_PHONE', 'يرجى إدخال رقم هاتف صحيح (7 إلى 15 رقماً).');
    }

    if (nextPhone !== currentUser.phone) {
      const duplicate = await dbGet(`SELECT id FROM users WHERE phone = ? AND id != ?`, nextPhone, userId);
      if (duplicate) {
        throw new DomainError(409, 'PHONE_EXISTS', 'رقم الهاتف مستخدم لحساب آخر بالفعل.');
      }
    }

    const wantsPasswordChange = typeof newPassword === 'string' && newPassword.trim().length > 0;
    let nextPasswordHash = currentUser.password_hash;

    if (wantsPasswordChange) {
      if (typeof currentPassword !== 'string' || !currentPassword) {
        throw new DomainError(400, 'CURRENT_PASSWORD_REQUIRED', 'يرجى إدخال كلمة المرور الحالية لتأكيد التغيير.');
      }
      if (!verifyPassword(currentPassword, currentUser.password_hash)) {
        throw new DomainError(401, 'INVALID_CURRENT_PASSWORD', 'كلمة المرور الحالية غير صحيحة.');
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        throw new DomainError(400, 'WEAK_PASSWORD', 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.');
      }
      nextPasswordHash = hashPassword(newPassword);
    }

    await runInTransaction(async () => {
      await dbRun(
        `UPDATE users SET name = ?, phone = ?, password_hash = ? WHERE id = ?`,
        nextName,
        nextPhone,
        nextPasswordHash,
        userId
      );

      if (wantsPasswordChange && req.authToken) {
        await dbRun(`DELETE FROM sessions WHERE user_id = ? AND token != ?`, userId, req.authToken);
      }

      await writeAuditLog({
        actorId: userId,
        actorName: nextName,
        actorRole: req.user!.role,
        action: 'UPDATE_SELF_PROFILE',
        entity: 'user',
        entityId: userId,
        details: wantsPasswordChange
          ? `تحديث بيانات الحساب وتغيير كلمة المرور (${nextPhone})`
          : `تحديث بيانات الحساب (${nextName} · ${nextPhone})`,
      });
    });

    const updatedUser = await loadUserWithStation(userId);
    res.json({
      ok: true,
      user: updatedUser,
      message: wantsPasswordChange
        ? 'تم تحديث بيانات الحساب وتغيير كلمة المرور بنجاح.'
        : 'تم حفظ تحديثات الحساب بنجاح.',
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// ---------------------------------------------------------------------------
// Driver: Vehicles, Safe Stations Projection, Bookings, Notifications, Complaints
// ---------------------------------------------------------------------------

app.get('/api/v1/vehicles', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const rows = await dbAll(
      `SELECT id, type, plate_number, fuel_type, priority_flag, cooldown_until, created_at
       FROM vehicles WHERE user_id = ? ORDER BY id DESC`,
      req.user!.id
    );
    res.json({ ok: true, vehicles: rows });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/vehicles', requireAuth, requireRoles('driver', 'admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const { type, plateNumber, fuelType } = req.body ?? {};
    if (type !== 'car' && type !== 'motorcycle') {
      throw new DomainError(400, 'INVALID_VEHICLE_TYPE', 'نوع المركبة يجب أن يكون سيارة أو دراجة نارية.');
    }
    if (fuelType !== 'petrol' && fuelType !== 'diesel') {
      throw new DomainError(400, 'INVALID_FUEL_TYPE', 'نوع الوقود يجب أن يكون بترول أو ديزل.');
    }
    if (typeof plateNumber !== 'string' || plateNumber.trim().length < 2 || plateNumber.trim().length > 24) {
      throw new DomainError(400, 'INVALID_PLATE', 'يرجى إدخال رقم لوحة صحيح.');
    }

    const normalized = normalizePlate(plateNumber);
    const existing = await dbGet(`SELECT id FROM vehicles WHERE plate_number = ?`, normalized);
    if (existing) {
      throw new DomainError(409, 'PLATE_EXISTS', 'رقم اللوحة هذا مسجل مسبقاً في النظام ولا يمكن تكراره.');
    }

    const inheritedCooldownMs = await getPlateCooldownEndMs(normalized);
    const inheritedCooldownIso = inheritedCooldownMs ? new Date(inheritedCooldownMs).toISOString() : null;

    const nowIso = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO vehicles (user_id, type, plate_number, fuel_type, cooldown_until, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      req.user!.id,
      type,
      normalized,
      fuelType,
      inheritedCooldownIso,
      nowIso
    );

    const vehicle = await dbGet(
      `SELECT id, type, plate_number, fuel_type, priority_flag, cooldown_until, created_at FROM vehicles WHERE id = ?`,
      Number(result.lastInsertRowid)
    );

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'ADD_VEHICLE',
      entity: 'vehicle',
      entityId: Number(result.lastInsertRowid),
      details: `إضافة مركبة ${type === 'car' ? 'سيارة' : 'دراجة'} بلوحة ${normalized}`,
    });

    res.status(201).json({ ok: true, vehicle });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.delete('/api/v1/vehicles/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const vehicleId = Number(req.params.id);
    const vehicle = await dbGet<{ id: number; user_id: number; plate_number: string; cooldown_until: string | null }>(
      `SELECT id, user_id, plate_number, cooldown_until FROM vehicles WHERE id = ?`,
      vehicleId
    );

    if (!vehicle || vehicle.user_id !== req.user!.id) {
      throw new DomainError(404, 'VEHICLE_NOT_FOUND', 'المركبة غير موجودة.');
    }

    const active = await dbGet(
      `SELECT id FROM bookings WHERE vehicle_id = ? AND status IN ('waiting', 'waitlisted', 'called', 'arrived') LIMIT 1`,
      vehicleId
    );
    if (active) {
      throw new DomainError(409, 'VEHICLE_HAS_ACTIVE_BOOKING', 'لا يمكن حذف مركبة لها حجز نشط حالياً.');
    }

    const cooldownEndMs = await getPlateCooldownEndMs(vehicle.plate_number, vehicle.cooldown_until);
    if (cooldownEndMs) {
      const remainingHrs = Math.max(1, Math.ceil((cooldownEndMs - Date.now()) / (1000 * 60 * 60)));
      throw new DomainError(
        409,
        'VEHICLE_IN_COOLDOWN_DELETE_BLOCKED',
        `لا يمكن حذف مركبة خلال فترة المنع بعد التعبئة. متبقي تقريباً ${remainingHrs} ساعة.`
      );
    }

    await dbRun(`DELETE FROM vehicles WHERE id = ?`, vehicleId);
    res.json({ ok: true, message: 'تم حذف المركبة.' });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// Privacy-safe public projection: NEVER exposes exact liters or waiting counts!
app.get('/api/v1/stations', requireAuth, async (_req: AuthedRequest, res: Response) => {
  try {
    const stations = await dbAll<{ id: number; name: string; city: string; area: string; address: string }>(
      `SELECT id, name, city, area, address FROM stations WHERE status = 'active' ORDER BY id ASC`
    );

    const waitlistEnabled = (await getSettingNumber('waitlist_enabled', 1)) === 1;
    const rules = {
      maxLitersCar: await getSettingNumber('max_liters_car', 40),
      maxLitersMotorcycle: await getSettingNumber('max_liters_motorcycle', 12),
      gracePeriodMinutes: await getSettingNumber('grace_period_minutes', 20),
      cooldownHours: await getSettingNumber('cooldown_hours', 72),
      emergencyPriorityPercent: await getSettingNumber('emergency_priority_percent', 5),
    };

    const projected = await Promise.all(
      stations.map(async (st) => {
        const allocs = await dbAll<{
          id: number;
          fuel_type: 'petrol' | 'diesel';
          status: string;
          max_liters_car: number;
          max_liters_motorcycle: number;
        }>(
          `SELECT id, fuel_type, status, max_liters_car, max_liters_motorcycle
           FROM fuel_allocations
           WHERE station_id = ? AND status IN ('open', 'paused', 'emergency_stopped')
           ORDER BY id DESC`,
          st.id
        );

        const laneProjection = async (fuelType: 'petrol' | 'diesel') => {
          const alloc = allocs.find((a) => a.fuel_type === fuelType);
          if (!alloc) {
            return { fuelType, publicState: 'غير متاحة حاليًا', canBook: false, waitlistOnly: false };
          }
          if (alloc.status === 'paused' || alloc.status === 'emergency_stopped') {
            return {
              fuelType,
              publicState: 'موقوفة مؤقتًا',
              canBook: false,
              waitlistOnly: false,
              maxLitersCar: alloc.max_liters_car,
              maxLitersMotorcycle: alloc.max_liters_motorcycle,
            };
          }
          const openBatch = await dbGet(
            `SELECT id FROM batches WHERE allocation_id = ? AND status IN ('open_for_booking', 'scheduled') AND booked_count < capacity LIMIT 1`,
            alloc.id
          );
          if (openBatch) {
            return {
              fuelType,
              publicState: 'الحجز متاح',
              canBook: true,
              waitlistOnly: false,
              maxLitersCar: alloc.max_liters_car,
              maxLitersMotorcycle: alloc.max_liters_motorcycle,
            };
          }
          return {
            fuelType,
            publicState: 'اكتملت الدفعة',
            canBook: waitlistEnabled,
            waitlistOnly: waitlistEnabled,
            maxLitersCar: alloc.max_liters_car,
            maxLitersMotorcycle: alloc.max_liters_motorcycle,
          };
        };

        const petrol = await laneProjection('petrol');
        const diesel = await laneProjection('diesel');

        let overallState = 'غير متاحة حاليًا';
        if (petrol.publicState === 'الحجز متاح' || diesel.publicState === 'الحجز متاح') {
          overallState = 'الحجز متاح';
        } else if (petrol.publicState === 'موقوفة مؤقتًا' || diesel.publicState === 'موقوفة مؤقتًا') {
          overallState = 'موقوفة مؤقتًا';
        } else if (petrol.publicState === 'اكتملت الدفعة' || diesel.publicState === 'اكتملت الدفعة') {
          overallState = 'اكتملت الدفعة';
        }

        return {
          ...st,
          overallState,
          fuels: [petrol, diesel].filter((f) => f.publicState !== 'غير متاحة حاليًا'),
        };
      })
    );

    res.json({ ok: true, stations: projected, rules });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/bookings', requireAuth, requireRoles('driver', 'admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const stationId = Number(req.body?.stationId);
    const vehicleId = Number(req.body?.vehicleId);
    const idempotencyKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : undefined;

    if (!Number.isInteger(stationId) || !Number.isInteger(vehicleId)) {
      throw new DomainError(400, 'INVALID_INPUT', 'يرجى تحديد المحطة والمركبة بشكل صحيح.');
    }

    const result = await createDriverBooking({
      user: req.user!,
      stationId,
      vehicleId,
      idempotencyKey,
    });

    res.status(result.status).json(result.body);
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/bookings/active', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const row = await dbGet<{ id: number }>(
      `SELECT id FROM bookings
       WHERE user_id = ? AND status IN ('waiting', 'waitlisted', 'called', 'arrived')
       ORDER BY id DESC LIMIT 1`,
      req.user!.id
    );

    res.json({ ok: true, booking: row ? await getBookingDetailById(row.id) : null });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/bookings', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const rows = await dbAll(
      `SELECT bk.id, bk.queue_number, bk.status, bk.qr_token, bk.manual_code, bk.created_at, bk.completed_at, bk.cancel_reason,
              s.name as station_name, s.city as station_city,
              v.plate_number, v.type as vehicle_type, v.fuel_type,
              b.batch_number, b.scheduled_at,
              fr.liters as fueled_liters
       FROM bookings bk
       JOIN stations s ON s.id = bk.station_id
       JOIN vehicles v ON v.id = bk.vehicle_id
       LEFT JOIN batches b ON b.id = bk.batch_id
       LEFT JOIN fueling_records fr ON fr.booking_id = bk.id
       WHERE bk.user_id = ?
       ORDER BY bk.id DESC LIMIT 30`,
      req.user!.id
    );

    res.json({ ok: true, bookings: rows });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/bookings/:id/cancel', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const bookingId = Number(req.params.id);
    const out = await cancelDriverBooking(req.user!, bookingId);
    res.json(out);
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/notifications', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const rows = await dbAll(
      `SELECT id, type, title, body, related_booking_id, read_at, created_at
       FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40`,
      req.user!.id
    );
    const unreadCount = await dbGet<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND read_at IS NULL`,
      req.user!.id
    );

    res.json({ ok: true, notifications: rows, unreadCount: Number(unreadCount?.cnt ?? 0) });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/notifications/read-all', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    await dbRun(
      `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`,
      new Date().toISOString(),
      req.user!.id
    );
    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/notifications/device-token', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const platform =
      req.body?.platform === 'ios' || req.body?.platform === 'web' ? String(req.body.platform) : 'android';

    if (rawToken.length < 20 || rawToken.length > 300) {
      throw new DomainError(400, 'INVALID_DEVICE_TOKEN', 'رمز الجهاز للإشعارات غير صالح.');
    }

    const nowIso = new Date().toISOString();
    const existing = await dbGet<{ id: number }>(
      `SELECT id FROM user_device_tokens WHERE token = ?`,
      rawToken
    );

    if (existing) {
      await dbRun(
        `UPDATE user_device_tokens SET user_id = ?, platform = ?, updated_at = ? WHERE id = ?`,
        req.user!.id,
        platform,
        nowIso,
        existing.id
      );
    } else {
      await dbRun(
        `INSERT INTO user_device_tokens (user_id, token, platform, updated_at) VALUES (?, ?, ?, ?)`,
        req.user!.id,
        rawToken,
        platform,
        nowIso
      );
    }

    res.json({ ok: true, fcmConfigured: isFcmConfigured() });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.delete('/api/v1/notifications/device-token', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const rawToken =
      typeof req.body?.token === 'string'
        ? req.body.token.trim()
        : typeof req.query.token === 'string'
          ? req.query.token.trim()
          : '';
    if (rawToken) {
      await dbRun(
        `DELETE FROM user_device_tokens WHERE token = ? AND user_id = ?`,
        rawToken,
        req.user!.id
      );
    }
    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/broadcasts', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const role = req.user!.role;
    const rows = await dbAll<{
      id: number;
      title: string;
      message: string;
      audience: string;
      severity: string;
      created_at: string;
    }>(
      `SELECT id, title, message, audience, severity, created_at
       FROM broadcasts
       WHERE active = 1
       ORDER BY id DESC
       LIMIT 10`
    );
    const filtered = rows.filter((b) => {
      if (b.audience === 'all' || role === 'admin' || role === 'support') return true;
      if (b.audience === 'drivers') return role === 'driver';
      if (b.audience === 'stations') return role === 'station_staff' || role === 'station_manager';
      return true;
    });
    res.json({ ok: true, broadcasts: filtered });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/complaints', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const rows = await dbAll(
      `SELECT c.id, c.message, c.status, c.reply, c.created_at, c.updated_at,
              s.name as station_name, bk.manual_code as booking_code
       FROM complaints c
       LEFT JOIN stations s ON s.id = c.station_id
       LEFT JOIN bookings bk ON bk.id = c.booking_id
       WHERE c.user_id = ?
       ORDER BY c.id DESC LIMIT 20`,
      req.user!.id
    );
    res.json({ ok: true, complaints: rows });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/complaints', requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const { stationId, bookingId, message } = req.body ?? {};
    if (typeof message !== 'string' || message.trim().length < 5) {
      throw new DomainError(400, 'INVALID_COMPLAINT', 'يرجى كتابة تفاصيل الشكوى (5 أحرف على الأقل).');
    }

    const parsedStationId = stationId ? Number(stationId) : null;
    const parsedBookingId = bookingId ? Number(bookingId) : null;

    if (parsedBookingId) {
      const ownsBooking = await dbGet(
        `SELECT id FROM bookings WHERE id = ? AND user_id = ?`,
        parsedBookingId,
        req.user!.id
      );
      if (!ownsBooking) {
        throw new DomainError(403, 'FORBIDDEN_BOOKING', 'الحجز المحدد لا يتبع حسابك.');
      }
    }

    const nowIso = new Date().toISOString();
    const result = await dbRun(
      `INSERT INTO complaints (user_id, station_id, booking_id, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
      req.user!.id,
      parsedStationId,
      parsedBookingId,
      message.trim(),
      nowIso,
      nowIso
    );

    res.status(201).json({ ok: true, id: Number(result.lastInsertRowid), message: 'تم استلام شكواك وسيتم مراجعتها.' });
  } catch (err) {
    handleRouteError(res, err);
  }
});

// ---------------------------------------------------------------------------
// Station Staff & Station Manager Operations
// ---------------------------------------------------------------------------

function resolveTargetStationId(req: AuthedRequest): number {
  if (req.user!.role === 'admin' && req.query.stationId) {
    return Number(req.query.stationId);
  }
  if (!req.user!.station_id) {
    throw new DomainError(403, 'NO_STATION_LINKED', 'هذا الحساب غير مرتبط بأي محطة معتمدة.');
  }
  return req.user!.station_id;
}

app.get(
  '/api/v1/station/overview',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const stationId = resolveTargetStationId(req);
      const station = await dbGet(`SELECT * FROM stations WHERE id = ?`, stationId);
      if (!station) throw new DomainError(404, 'STATION_NOT_FOUND', 'المحطة غير موجودة.');

      const allocations = await dbAll<Record<string, unknown>>(
        `SELECT * FROM fuel_allocations
         WHERE station_id = ?
         ORDER BY CASE WHEN status IN ('open', 'paused', 'emergency_stopped') THEN 0 ELSE 1 END, id DESC
         LIMIT 5`,
        stationId
      );

      const activeAlloc = allocations.find((a) => ['open', 'paused', 'emergency_stopped'].includes(String(a.status))) ?? allocations[0] ?? null;

      let batches: unknown[] = [];
      let activeBatchBookings: unknown[] = [];
      let fuelingRecords: unknown[] = [];

      if (activeAlloc) {
        batches = await dbAll(
          `SELECT * FROM batches WHERE allocation_id = ? ORDER BY vehicle_type ASC, batch_number ASC`,
          Number(activeAlloc.id)
        );

        activeBatchBookings = await dbAll(
          `SELECT bk.id, bk.queue_number, bk.status, bk.manual_code, bk.qr_token, bk.called_at, bk.arrived_at,
                  bk.is_emergency_priority,
                  v.plate_number, v.type as vehicle_type, v.fuel_type, v.priority_flag,
                  u.name as driver_name,
                  b.batch_number, b.grace_ends_at
           FROM bookings bk
           JOIN vehicles v ON v.id = bk.vehicle_id
           JOIN users u ON u.id = bk.user_id
           LEFT JOIN batches b ON b.id = bk.batch_id
           WHERE bk.allocation_id = ? AND bk.status IN ('called', 'arrived', 'no_show')
           ORDER BY bk.is_emergency_priority DESC, CASE bk.status WHEN 'arrived' THEN 0 WHEN 'called' THEN 1 ELSE 2 END, bk.queue_number ASC
           LIMIT 100`,
          Number(activeAlloc.id)
        );

        fuelingRecords = await dbAll(
          `SELECT fr.*, u.name as staff_name
           FROM fueling_records fr
           JOIN users u ON u.id = fr.station_staff_id
           WHERE fr.allocation_id = ?
           ORDER BY fr.id DESC LIMIT 30`,
          Number(activeAlloc.id)
        );
      }

      const defaults = {
        batchDurationMinutes: await getSettingNumber('batch_duration_minutes', 15),
        maxLitersCar: await getSettingNumber('max_liters_car', 40),
        maxLitersMotorcycle: await getSettingNumber('max_liters_motorcycle', 12),
        carSharePercent: await getSettingNumber('default_car_share_percent', 75),
      };

      res.json({
        ok: true,
        station,
        allocations,
        activeAllocation: activeAlloc,
        batches,
        activeBatchBookings,
        fuelingRecords,
        defaults,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/allocations/preview',
  requireAuth,
  requireRoles('station_manager', 'station_staff', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const b = req.body ?? {};
      const plan = await calculateAllocationPlan({
        fuelType: b.fuelType === 'diesel' ? 'diesel' : 'petrol',
        totalLiters: Number(b.totalLiters),
        carSharePercent: Number(b.carSharePercent ?? 75),
        maxLitersCar: Number(b.maxLitersCar ?? (await getSettingNumber('max_liters_car', 40))),
        maxLitersMotorcycle: Number(b.maxLitersMotorcycle ?? (await getSettingNumber('max_liters_motorcycle', 12))),
        pumpsCar: Number(b.pumpsCar ?? 2),
        pumpsMotorcycle: Number(b.pumpsMotorcycle ?? 1),
        avgMinutesCar: Number(b.avgMinutesCar ?? 3),
        avgMinutesMotorcycle: Number(b.avgMinutesMotorcycle ?? 2),
        batchDurationMinutes: Number(b.batchDurationMinutes ?? (await getSettingNumber('batch_duration_minutes', 15))),
        safetyCapPerBatch: Number(b.safetyCapPerBatch ?? 12),
        startsAt: String(b.startsAt),
        endsAt: String(b.endsAt),
      });
      res.json({ ok: true, plan });
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/allocations',
  requireAuth,
  requireRoles('station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const stationId =
        req.user!.role === 'admin' && req.body?.stationId ? Number(req.body.stationId) : resolveTargetStationId(req);
      const b = req.body ?? {};
      const out = await createFuelAllocation(req.user!, stationId, {
        fuelType: b.fuelType === 'diesel' ? 'diesel' : 'petrol',
        totalLiters: Number(b.totalLiters),
        carSharePercent: Number(b.carSharePercent ?? 75),
        maxLitersCar: Number(b.maxLitersCar ?? (await getSettingNumber('max_liters_car', 40))),
        maxLitersMotorcycle: Number(b.maxLitersMotorcycle ?? (await getSettingNumber('max_liters_motorcycle', 12))),
        pumpsCar: Number(b.pumpsCar ?? 2),
        pumpsMotorcycle: Number(b.pumpsMotorcycle ?? 1),
        avgMinutesCar: Number(b.avgMinutesCar ?? 3),
        avgMinutesMotorcycle: Number(b.avgMinutesMotorcycle ?? 2),
        batchDurationMinutes: Number(b.batchDurationMinutes ?? (await getSettingNumber('batch_duration_minutes', 15))),
        safetyCapPerBatch: Number(b.safetyCapPerBatch ?? 12),
        startsAt: String(b.startsAt),
        endsAt: String(b.endsAt),
      });
      res.status(201).json({ ok: true, ...out, message: 'تم فتح الحصة وتوليد الدفعات بنجاح.' });
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/allocations/:id/pause',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const out = await setAllocationControlState(req.user!, Number(req.params.id), 'pause', req.body?.reason);
      res.json(out);
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/allocations/:id/resume',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const out = await setAllocationControlState(req.user!, Number(req.params.id), 'resume', req.body?.reason);
      res.json(out);
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/allocations/:id/emergency-stop',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const out = await setAllocationControlState(req.user!, Number(req.params.id), 'emergency_stop', req.body?.reason);
      res.json(out);
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/allocations/:id/close',
  requireAuth,
  requireRoles('station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const out = await setAllocationControlState(req.user!, Number(req.params.id), 'close', req.body?.reason);
      res.json(out);
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/batches/:id/call',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const out = await callBatch(req.user!, Number(req.params.id));
      res.json({ ...out, message: 'تم نداء الدفعة وإشعار السائقين بالتحرك.' });
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.get(
  '/api/v1/station/batches/current',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const stationId = resolveTargetStationId(req);
      const rows = await dbAll(
        `SELECT bk.id, bk.queue_number, bk.status, bk.manual_code, bk.called_at, bk.arrived_at,
                v.plate_number, v.type as vehicle_type, u.name as driver_name, b.batch_number
         FROM bookings bk
         JOIN vehicles v ON v.id = bk.vehicle_id
         JOIN users u ON u.id = bk.user_id
         JOIN batches b ON b.id = bk.batch_id
         WHERE bk.station_id = ? AND bk.status IN ('called', 'arrived', 'no_show')
         ORDER BY bk.queue_number ASC`,
        stationId
      );
      res.json({ ok: true, bookings: rows });
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/bookings/verify',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const { code, plateNumber } = req.body ?? {};
      if (typeof code !== 'string' || !code.trim() || typeof plateNumber !== 'string' || !plateNumber.trim()) {
        throw new DomainError(400, 'MISSING_VERIFY_FIELDS', 'يرجى إدخال رمز QR/اليدوي ورقم اللوحة معاً.');
      }
      const out = await verifyArrival({ actor: req.user!, code, plateNumber });
      res.json(out);
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/bookings/:id/fuel',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const idempotencyKey = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].trim() : undefined;
      const out = await completeFueling({
        actor: req.user!,
        bookingId: Number(req.params.id),
        liters: Number(req.body?.liters),
        isManualException: Boolean(req.body?.isManualException),
        exceptionReason: req.body?.exceptionReason,
        idempotencyKey,
      });
      res.status(out.status).json(out.body);
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/bookings/:id/notify',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const bookingId = Number(req.params.id);
      if (!Number.isFinite(bookingId) || bookingId <= 0) {
        throw new DomainError(400, 'INVALID_BOOKING', 'معرف الحجز غير صالح.');
      }
      const booking = await dbGet<{
        id: number;
        user_id: number;
        station_id: number;
        status: string;
        queue_number: number;
        manual_code: string;
        plate_number: string;
        station_name: string;
        driver_name: string;
      }>(
        `SELECT bk.id, bk.user_id, bk.station_id, bk.status, bk.queue_number, bk.manual_code,
                v.plate_number, s.name as station_name, u.name as driver_name
         FROM bookings bk
         JOIN vehicles v ON v.id = bk.vehicle_id
         JOIN stations s ON s.id = bk.station_id
         JOIN users u ON u.id = bk.user_id
         WHERE bk.id = ?`,
        bookingId
      );
      if (!booking) {
        throw new DomainError(404, 'BOOKING_NOT_FOUND', 'الحجز غير موجود.');
      }
      if (req.user!.role !== 'admin' && req.user!.station_id !== booking.station_id) {
        throw new DomainError(403, 'FORBIDDEN', 'لا تملك صلاحية تنبيه سائق في محطة أخرى.');
      }
      if (['completed', 'cancelled', 'expired', 'no_show'].includes(booking.status)) {
        throw new DomainError(400, 'BOOKING_INACTIVE', 'لا يمكن إرسال نداء حضور لحجز منتهٍ أو مكتمل.');
      }

      const customMsg = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      const title = 'شركة النفط اليمنية · نداء خاص — توجه للمحطة الآن';
      const body =
        customMsg ||
        `المركبة ${booking.plate_number} في ${booking.station_name} (دور #${booking.queue_number} · الرمز ${booking.manual_code}): حان دورك للتعبئة، يرجى الحضور إلى المحطة الآن.`;

      await createNotification({
        userId: booking.user_id,
        type: 'batch_called',
        title,
        body,
        relatedBookingId: booking.id,
      });

      await writeAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'NOTIFY_SINGLE_DRIVER',
        entity: 'booking',
        entityId: booking.id,
        details: `تنبيه حضور فردي للسائق ${booking.driver_name} (${booking.plate_number})`,
      });

      res.json({
        ok: true,
        message: `تم إرسال إشعار الحضور المباشر إلى ${booking.driver_name} (${booking.plate_number}).`,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

app.post(
  '/api/v1/station/manual-exception',
  requireAuth,
  requireRoles('station_staff', 'station_manager', 'admin'),
  async (req: AuthedRequest, res: Response) => {
    try {
      const { allocationId, plateNumber, liters, reason } = req.body ?? {};
      if (!allocationId || typeof plateNumber !== 'string' || !plateNumber.trim() || typeof reason !== 'string' || reason.trim().length < 5) {
        throw new DomainError(400, 'INVALID_EXCEPTION', 'التعبئة الاستثنائية تتطلب رقم اللوحة والكمية وسبباً مكتوباً واضحاً.');
      }
      const numLiters = Number(liters);
      if (!Number.isFinite(numLiters) || numLiters <= 0) {
        throw new DomainError(400, 'INVALID_LITERS', 'يرجى إدخال كمية صحيحة.');
      }

      await runInTransaction(async () => {
        const alloc = await dbGet<{ id: number; station_id: number; remaining_liters: number }>(
          `SELECT id, station_id, remaining_liters FROM fuel_allocations WHERE id = ?`,
          Number(allocationId)
        );

        if (!alloc) throw new DomainError(404, 'ALLOCATION_NOT_FOUND', 'الحصة غير موجودة.');
        if (req.user!.role !== 'admin' && req.user!.station_id !== alloc.station_id) {
          throw new DomainError(403, 'STATION_MISMATCH', 'الحصة تتبع محطة أخرى.');
        }

        const cleanPlate = normalizePlate(plateNumber);
        const nowIso = new Date().toISOString();
        const cooldownHours = Math.max(0, await getSettingNumber('cooldown_hours', 72));
        const cooldownUntil = new Date(Date.now() + cooldownHours * 60 * 60 * 1000).toISOString();

        await dbRun(
          `INSERT INTO fueling_records (
            booking_id, allocation_id, station_id, station_staff_id, plate_number, liters, fueled_at, is_manual_exception, exception_reason
          ) VALUES (NULL, ?, ?, ?, ?, ?, ?, 1, ?)`,
          alloc.id,
          alloc.station_id,
          req.user!.id,
          cleanPlate,
          numLiters,
          nowIso,
          reason.trim()
        );

        await dbRun(
          `UPDATE vehicles SET cooldown_until = ? WHERE plate_number = ?`,
          cooldownUntil,
          cleanPlate
        );

        await dbRun(
          `UPDATE fuel_allocations SET remaining_liters = CASE WHEN remaining_liters > ? THEN remaining_liters - ? ELSE 0 END WHERE id = ?`,
          numLiters,
          numLiters,
          alloc.id
        );

        await writeAuditLog({
          actorId: req.user!.id,
          actorName: req.user!.name,
          actorRole: req.user!.role,
          action: 'MANUAL_FUEL_EXCEPTION',
          entity: 'fuel_allocation',
          entityId: alloc.id,
          details: `تعبئة استثنائية خارج الحجز للوحة ${cleanPlate} (${numLiters} لتر) — السبب: ${reason.trim()}`,
        });
      });

      res.status(201).json({ ok: true, message: 'تم تسجيل الاستثناء في سجل التدقيق وخصم الكمية.' });
    } catch (err) {
      handleRouteError(res, err);
    }
  }
);

// ---------------------------------------------------------------------------
// Admin & Support Console (/api/v1/admin/*)
// ---------------------------------------------------------------------------

app.get('/api/v1/admin/overview', requireAuth, requireRoles('admin', 'support'), async (_req: AuthedRequest, res: Response) => {
  try {
    const getCount = async (sql: string): Promise<number> => {
      const row = await dbGet<{ c: number }>(sql);
      return Number(row?.c ?? 0);
    };

    const counts = {
      activeStations: await getCount(`SELECT COUNT(*) as c FROM stations WHERE status = 'active'`),
      openAllocations: await getCount(`SELECT COUNT(*) as c FROM fuel_allocations WHERE status = 'open'`),
      totalBookings: await getCount(`SELECT COUNT(*) as c FROM bookings`),
      completedBookings: await getCount(`SELECT COUNT(*) as c FROM bookings WHERE status = 'completed'`),
      noShowBookings: await getCount(`SELECT COUNT(*) as c FROM bookings WHERE status = 'no_show'`),
      cancelledBookings: await getCount(`SELECT COUNT(*) as c FROM bookings WHERE status = 'cancelled'`),
      manualExceptions: await getCount(`SELECT COUNT(*) as c FROM fueling_records WHERE is_manual_exception = 1`),
      manualExceptionLiters: await getCount(`SELECT COALESCE(ROUND(SUM(liters), 1), 0) as c FROM fueling_records WHERE is_manual_exception = 1`),
      regularFueledLiters: await getCount(`SELECT COALESCE(ROUND(SUM(liters), 1), 0) as c FROM fueling_records WHERE is_manual_exception = 0 AND is_emergency_priority = 0`),
      emergencyPriorityFills: await getCount(`SELECT COUNT(*) as c FROM fueling_records WHERE is_emergency_priority = 1`),
      emergencyPriorityLiters: await getCount(`SELECT COALESCE(ROUND(SUM(liters), 1), 0) as c FROM fueling_records WHERE is_emergency_priority = 1`),
      emergencyReserveTotal: await getCount(`SELECT COALESCE(ROUND(SUM(emergency_reserve_liters), 1), 0) as c FROM fuel_allocations WHERE status IN ('open', 'paused', 'emergency_stopped')`),
      openComplaints: await getCount(`SELECT COUNT(*) as c FROM complaints WHERE status != 'resolved'`),
      resolvedComplaints: await getCount(`SELECT COUNT(*) as c FROM complaints WHERE status = 'resolved'`),
    };

    const peakBatch = (await dbGet<{ peak_batch: number; total_batches: number }>(
      `SELECT COALESCE(MAX(capacity), 0) as peak_batch, COUNT(*) as total_batches FROM batches`
    )) ?? { peak_batch: 0, total_batches: 0 };

    const repeatPlates = await dbAll(
      `SELECT plate_number, COUNT(*) as fills, ROUND(SUM(liters), 1) as total_liters
       FROM fueling_records
       GROUP BY plate_number
       HAVING COUNT(*) >= 1
       ORDER BY fills DESC, total_liters DESC
       LIMIT 10`
    );

    const stationSummaries = await dbAll<{
      id: number;
      name: string;
      city: string;
      status: string;
      open_allocs: number;
      emergency_stopped_count: number;
      allocated_liters: number;
      remaining_liters: number;
      petrol_remaining: number;
      diesel_remaining: number;
      regular_liters: number;
      emergency_liters: number;
      exception_liters: number;
      fueled_liters: number;
      exceptions_count: number;
      completed_fills: number;
      no_show_count: number;
      active_waiting_count: number;
    }>(
      `SELECT s.id, s.name, s.city, s.status,
              (SELECT COUNT(*) FROM fuel_allocations fa WHERE fa.station_id = s.id AND fa.status = 'open') as open_allocs,
              (SELECT COUNT(*) FROM fuel_allocations fa WHERE fa.station_id = s.id AND fa.status = 'emergency_stopped') as emergency_stopped_count,
              (SELECT COALESCE(SUM(fa.total_liters), 0) FROM fuel_allocations fa WHERE fa.station_id = s.id) as allocated_liters,
              (SELECT COALESCE(SUM(fa.remaining_liters), 0) FROM fuel_allocations fa WHERE fa.station_id = s.id) as remaining_liters,
              (SELECT COALESCE(SUM(fa.remaining_liters), 0) FROM fuel_allocations fa WHERE fa.station_id = s.id AND fa.fuel_type = 'petrol' AND fa.status IN ('open', 'paused')) as petrol_remaining,
              (SELECT COALESCE(SUM(fa.remaining_liters), 0) FROM fuel_allocations fa WHERE fa.station_id = s.id AND fa.fuel_type = 'diesel' AND fa.status IN ('open', 'paused')) as diesel_remaining,
              (SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) FROM fueling_records fr WHERE fr.station_id = s.id AND fr.is_emergency_priority = 0 AND fr.is_manual_exception = 0) as regular_liters,
              (SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) FROM fueling_records fr WHERE fr.station_id = s.id AND fr.is_emergency_priority = 1) as emergency_liters,
              (SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) FROM fueling_records fr WHERE fr.station_id = s.id AND fr.is_manual_exception = 1) as exception_liters,
              (SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) FROM fueling_records fr WHERE fr.station_id = s.id) as fueled_liters,
              (SELECT COUNT(*) FROM fueling_records fr WHERE fr.station_id = s.id AND fr.is_manual_exception = 1) as exceptions_count,
              (SELECT COUNT(*) FROM fueling_records fr WHERE fr.station_id = s.id) as completed_fills,
              (SELECT COUNT(*) FROM bookings bk JOIN fuel_allocations fa2 ON fa2.id = bk.allocation_id WHERE fa2.station_id = s.id AND bk.status = 'no_show') as no_show_count,
              (SELECT COUNT(*) FROM bookings bk JOIN fuel_allocations fa3 ON fa3.id = bk.allocation_id WHERE fa3.station_id = s.id AND bk.status IN ('waiting', 'booked', 'called', 'arrived', 'waitlisted')) as active_waiting_count
       FROM stations s ORDER BY s.id ASC`
    );

    const fuelBreakdown = {
      petrolAllocated: await getCount(`SELECT COALESCE(ROUND(SUM(total_liters), 1), 0) as c FROM fuel_allocations WHERE fuel_type = 'petrol'`),
      dieselAllocated: await getCount(`SELECT COALESCE(ROUND(SUM(total_liters), 1), 0) as c FROM fuel_allocations WHERE fuel_type = 'diesel'`),
      petrolLiters: await getCount(
        `SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) as c
         FROM fueling_records fr
         JOIN fuel_allocations fa ON fa.id = fr.allocation_id
         WHERE fa.fuel_type = 'petrol'`
      ),
      dieselLiters: await getCount(
        `SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) as c
         FROM fueling_records fr
         JOIN fuel_allocations fa ON fa.id = fr.allocation_id
         WHERE fa.fuel_type = 'diesel'`
      ),
    };

    const cutoffIso = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
    const recentRecords = await dbAll<{
      liters: number;
      is_manual_exception: number;
      is_emergency_priority: number;
      fueled_at: string;
    }>(
      `SELECT liters, is_manual_exception, is_emergency_priority, fueled_at
       FROM fueling_records
       WHERE fueled_at >= ?
       ORDER BY id DESC
       LIMIT 2000`,
      cutoffIso
    );

    const nowMs = Date.now();
    const hourlyBuckets = Array.from({ length: 12 }, (_, idx) => {
      const slotMs = nowMs - (11 - idx) * 60 * 60 * 1000;
      const d = new Date(slotMs);
      const bucketKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}T${String(d.getUTCHours()).padStart(2, '0')}`;
      const hourLabel = `${String(d.getHours()).padStart(2, '0')}:00`;
      return {
        bucketKey,
        hourLabel,
        liters: 0,
        regularLiters: 0,
        emergencyLiters: 0,
        exceptionLiters: 0,
        fills: 0,
      };
    });
    const bucketMap = new Map(hourlyBuckets.map((b) => [b.bucketKey, b]));
    for (const rec of recentRecords) {
      const parsed = new Date(rec.fueled_at);
      if (Number.isNaN(parsed.getTime())) continue;
      const key = `${parsed.getUTCFullYear()}-${String(parsed.getUTCMonth() + 1).padStart(2, '0')}-${String(parsed.getUTCDate()).padStart(2, '0')}T${String(parsed.getUTCHours()).padStart(2, '0')}`;
      const bucket = bucketMap.get(key);
      if (!bucket) continue;
      const l = Number(rec.liters || 0);
      bucket.liters = Math.round((bucket.liters + l) * 10) / 10;
      bucket.fills += 1;
      if (Number(rec.is_manual_exception) === 1) {
        bucket.exceptionLiters = Math.round((bucket.exceptionLiters + l) * 10) / 10;
      } else if (Number(rec.is_emergency_priority) === 1) {
        bucket.emergencyLiters = Math.round((bucket.emergencyLiters + l) * 10) / 10;
      } else {
        bucket.regularLiters = Math.round((bucket.regularLiters + l) * 10) / 10;
      }
    }

    const overdueBatches = await getCount(
      `SELECT COUNT(*) as c FROM batches WHERE status = 'called' AND grace_ends_at IS NOT NULL AND grace_ends_at < '${new Date().toISOString()}'`
    );

    const anomalies: Array<{
      id: string;
      level: 'high' | 'medium';
      title: string;
      detail: string;
      targetTab: 'overview' | 'stations_users' | 'complaints' | 'bookings';
    }> = [];

    for (const s of stationSummaries) {
      if (Number(s.emergency_stopped_count) > 0) {
        anomalies.push({
          id: `emg-${s.id}`,
          level: 'high',
          title: `إيقاف طارئ نشط في ${s.name}`,
          detail: `توقفت الحصة مؤقتاً في ${s.name} (${s.city}) — يلزم مراجعة السبب أو إعادة التشغيل.`,
          targetTab: 'stations_users',
        });
      }
      if (Number(s.exceptions_count) > 0) {
        anomalies.push({
          id: `exc-${s.id}`,
          level: Number(s.exceptions_count) >= 3 ? 'high' : 'medium',
          title: `${s.exceptions_count} تعبئة استثنائية خارج الدور في ${s.name}`,
          detail: `إجمالي ${s.exception_liters} لتر صُرفت خارج الطابور المجدول — راجع الأسباب في سجل الاستثناءات.`,
          targetTab: 'overview',
        });
      }
    }

    if (overdueBatches > 0) {
      anomalies.push({
        id: 'overdue-batches',
        level: 'medium',
        title: `${overdueBatches} دفعة تجاوزت مهلة الوصول`,
        detail: 'يُنصح بتشغيل دورة المجدول لتحويل المتأخرين إلى غياب وفتح المقاعد لقائمة الانتظار.',
        targetTab: 'overview',
      });
    }

    if (counts.openComplaints > 0) {
      anomalies.push({
        id: 'open-complaints',
        level: counts.openComplaints >= 3 ? 'high' : 'medium',
        title: `${counts.openComplaints} شكوى مفتوحة بانتظار المراجعة`,
        detail: 'معالجة شكاوى السائقين سريعاً يرفع ثقة المستفيدين ويوضح التزام المحطات.',
        targetTab: 'complaints',
      });
    }

    const recentExceptions = await dbAll(
      `SELECT fr.id, fr.plate_number, fr.liters, fr.exception_reason, fr.fueled_at,
              s.name as station_name, u.name as staff_name
       FROM fueling_records fr
       JOIN stations s ON s.id = fr.station_id
       JOIN users u ON u.id = fr.station_staff_id
       WHERE fr.is_manual_exception = 1
       ORDER BY fr.id DESC LIMIT 20`
    );

    const broadcasts = await dbAll(
      `SELECT b.id, b.title, b.message, b.audience, b.severity, b.active, b.created_at, u.name as creator_name
       FROM broadcasts b
       LEFT JOIN users u ON u.id = b.created_by
       ORDER BY b.id DESC LIMIT 8`
    );

    res.json({
      ok: true,
      counts,
      peakBatch,
      fuelBreakdown,
      hourlyActivity: hourlyBuckets,
      anomalies,
      repeatPlates,
      stationSummaries,
      recentExceptions,
      broadcasts,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/admin/broadcast', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const { title, message, audience, severity } = req.body ?? {};
    if (typeof title !== 'string' || title.trim().length < 2 || typeof message !== 'string' || message.trim().length < 2) {
      throw new DomainError(400, 'INVALID_BROADCAST', 'يرجى إدخال عنوان التعميم ونص الرسالة بشكل واضح.');
    }
    const validAudience = audience === 'drivers' || audience === 'stations' ? audience : 'all';
    const validSeverity = severity === 'urgent' ? 'urgent' : 'info';
    const nowIso = new Date().toISOString();

    const insertRes = await dbRun(
      `INSERT INTO broadcasts (title, message, audience, severity, active, created_by, created_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      title.trim(),
      message.trim(),
      validAudience,
      validSeverity,
      req.user!.id,
      nowIso
    );

    const roleCondition =
      validAudience === 'drivers'
        ? `role = 'driver'`
        : validAudience === 'stations'
          ? `role IN ('station_staff', 'station_manager')`
          : `role IN ('driver', 'station_staff', 'station_manager')`;
    const targetUsers = await dbAll<{ id: number }>(
      `SELECT id FROM users WHERE status = 'active' AND ${roleCondition} LIMIT 500`
    );
    for (const u of targetUsers) {
      await createNotification({
        userId: u.id,
        type: validSeverity === 'urgent' ? 'official_urgent' : 'official_broadcast',
        title: `شركة النفط اليمنية · ${title.trim()}`,
        body: message.trim(),
      });
    }

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'PUBLISH_BROADCAST',
      entity: 'broadcast',
      entityId: insertRes.lastInsertRowid,
      details: `نشر تعميم (${validAudience}/${validSeverity}): ${title.trim()}`,
    });

    res.status(201).json({ ok: true, id: insertRes.lastInsertRowid, notifiedCount: targetUsers.length });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.patch('/api/v1/admin/broadcast/:id/deactivate', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    await dbRun(`UPDATE broadcasts SET active = 0 WHERE id = ?`, id);
    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/admin/users/:id/notify', requireAuth, requireRoles('admin', 'support'), async (req: AuthedRequest, res: Response) => {
  try {
    const targetUserId = Number(req.params.id);
    const { title, message, severity } = req.body ?? {};
    if (!Number.isFinite(targetUserId) || targetUserId <= 0) {
      throw new DomainError(400, 'INVALID_USER', 'معرف المستخدم غير صالح.');
    }
    if (typeof title !== 'string' || title.trim().length < 2 || typeof message !== 'string' || message.trim().length < 2) {
      throw new DomainError(400, 'INVALID_NOTIFICATION', 'يرجى كتابة عنوان ونص الإشعار بشكل واضح.');
    }
    const targetUser = await dbGet<{ id: number; name: string; status: string }>(
      `SELECT id, name, status FROM users WHERE id = ?`,
      targetUserId
    );
    if (!targetUser) {
      throw new DomainError(404, 'USER_NOT_FOUND', 'المستخدم غير موجود.');
    }

    await createNotification({
      userId: targetUser.id,
      type: severity === 'urgent' ? 'official_urgent' : 'direct_notice',
      title: title.trim(),
      body: message.trim(),
    });

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'NOTIFY_SINGLE_USER',
      entity: 'user',
      entityId: targetUser.id,
      details: `إشعار فردي مباشر إلى ${targetUser.name}: ${title.trim()}`,
    });

    res.status(201).json({
      ok: true,
      message: `تم إرسال الإشعار المباشر إلى ${targetUser.name} بنجاح.`,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/stations', requireAuth, requireRoles('admin', 'support'), async (_req: AuthedRequest, res: Response) => {
  try {
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const rows = await dbAll(
      `SELECT s.*,
              (SELECT COUNT(*) FROM station_staff ss WHERE ss.station_id = s.id) as staff_count,
              (SELECT COUNT(*) FROM fuel_allocations fa WHERE fa.station_id = s.id AND fa.status = 'open') as open_allocs_count,
              (SELECT COUNT(*) FROM bookings bk WHERE bk.station_id = s.id AND bk.created_at LIKE ?) as today_bookings_count
       FROM stations s
       ORDER BY s.id DESC`,
      `${todayPrefix}%`
    );
    res.json({ ok: true, stations: rows });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/admin/stations', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const {
      name,
      code,
      status,
      phone,
      governorate,
      city,
      area,
      address,
      pumpsCar,
      pumpsMotorcycle,
    } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim()) {
      throw new DomainError(400, 'INVALID_STATION', 'يرجى إدخال اسم المحطة.');
    }
    const resolvedCity = String(city ?? '').trim() || String(governorate ?? '').trim();
    if (!resolvedCity) {
      throw new DomainError(400, 'INVALID_STATION_CITY', 'يرجى إدخال المحافظة أو المدينة.');
    }
    const validStatus = status === 'pending' || status === 'suspended' ? status : 'active';
    const cleanCode = typeof code === 'string' && code.trim() ? code.trim().toUpperCase().slice(0, 32) : '';
    if (cleanCode) {
      const dupCode = await dbGet(`SELECT id FROM stations WHERE code = ?`, cleanCode);
      if (dupCode) {
        throw new DomainError(409, 'STATION_CODE_EXISTS', 'رمز المحطة مستخدم مسبقاً لمحطة أخرى.');
      }
    }

    const carPumpsNum = Math.max(1, Math.min(20, Math.round(Number(pumpsCar ?? 2) || 2)));
    const motoPumpsNum = Math.max(0, Math.min(20, Math.round(Number(pumpsMotorcycle ?? 1) || 0)));
    const nowIso = new Date().toISOString();

    const result = await dbRun(
      `INSERT INTO stations (code, name, governorate, city, area, address, phone, pumps_car, pumps_motorcycle, status, approved_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      cleanCode || null,
      name.trim(),
      String(governorate ?? '').trim(),
      resolvedCity,
      String(area ?? '').trim(),
      String(address ?? '').trim(),
      cleanPhone(phone),
      carPumpsNum,
      motoPumpsNum,
      validStatus,
      validStatus === 'active' ? nowIso : null,
      nowIso
    );

    const stationId = Number(result.lastInsertRowid);
    if (!cleanCode) {
      await dbRun(`UPDATE stations SET code = ? WHERE id = ?`, `ST-${String(stationId).padStart(2, '0')}`, stationId);
    }

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'CREATE_STATION',
      entity: 'station',
      entityId: stationId,
      details: `إضافة محطة ${name.trim()} (${cleanCode || `ST-${String(stationId).padStart(2, '0')}`}) — الحالة: ${validStatus}`,
    });

    res.status(201).json({ ok: true, id: stationId });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.patch('/api/v1/admin/stations/:id/status', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const stationId = Number(req.params.id);
    const { status } = req.body ?? {};
    if (!['pending', 'active', 'suspended'].includes(status)) {
      throw new DomainError(400, 'INVALID_STATUS', 'حالة المحطة غير صالحة.');
    }
    const nowIso = new Date().toISOString();
    await dbRun(
      `UPDATE stations SET status = ?, approved_at = CASE WHEN ? = 'active' THEN COALESCE(approved_at, ?) ELSE approved_at END WHERE id = ?`,
      status,
      status,
      nowIso,
      stationId
    );

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'UPDATE_STATION_STATUS',
      entity: 'station',
      entityId: stationId,
      details: `تغيير حالة المحطة إلى ${status}`,
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.delete('/api/v1/admin/stations/:id', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const stationId = Number(req.params.id);
    if (!Number.isFinite(stationId) || stationId <= 0) {
      throw new DomainError(400, 'INVALID_STATION_ID', 'معرف المحطة غير صالح.');
    }

    const station = await dbGet<{ id: number; name: string; city: string }>(
      `SELECT id, name, city FROM stations WHERE id = ?`,
      stationId
    );
    if (!station) {
      throw new DomainError(404, 'STATION_NOT_FOUND', 'المحطة غير موجودة.');
    }

    await runInTransaction(async () => {
      await dbRun(
        `DELETE FROM waitlist_entries WHERE allocation_id IN (SELECT id FROM fuel_allocations WHERE station_id = ?)`,
        stationId
      );
      await dbRun(`DELETE FROM fueling_records WHERE station_id = ?`, stationId);
      await dbRun(
        `UPDATE notifications SET related_booking_id = NULL WHERE related_booking_id IN (SELECT id FROM bookings WHERE station_id = ?)`,
        stationId
      );
      await dbRun(`DELETE FROM bookings WHERE station_id = ?`, stationId);
      await dbRun(
        `DELETE FROM batches WHERE allocation_id IN (SELECT id FROM fuel_allocations WHERE station_id = ?)`,
        stationId
      );
      await dbRun(`DELETE FROM fuel_allocations WHERE station_id = ?`, stationId);
      await dbRun(`DELETE FROM station_staff WHERE station_id = ?`, stationId);
      await dbRun(`UPDATE complaints SET station_id = NULL WHERE station_id = ?`, stationId);
      await dbRun(`DELETE FROM stations WHERE id = ?`, stationId);
    });

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'DELETE_STATION',
      entity: 'station',
      entityId: stationId,
      details: `حذف المحطة: ${station.name} (${station.city})`,
    });

    res.json({ ok: true, message: 'تم حذف المحطة وجميع بياناتها المرتبطة بنجاح.' });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/users', requireAuth, requireRoles('admin', 'support'), async (_req: AuthedRequest, res: Response) => {
  try {
    const users = await dbAll<{ role: string; status: string } & Record<string, unknown>>(
      `SELECT u.id, u.name, u.phone, u.role, u.status, u.no_show_count, u.restricted_until, u.last_login_at, u.created_at,
              ss.station_id, s.name as station_name
       FROM users u
       LEFT JOIN station_staff ss ON ss.user_id = u.id
       LEFT JOIN stations s ON s.id = ss.station_id
       ORDER BY u.id DESC LIMIT 200`
    );

    const activeAdminCount = users.filter((u) => u.role === 'admin' && u.status === 'active').length;

    const vehicles = await dbAll(
      `SELECT v.*, u.name as owner_name, u.phone as owner_phone
       FROM vehicles v
       JOIN users u ON u.id = v.user_id
       ORDER BY v.id DESC LIMIT 200`
    );

    res.json({ ok: true, users, activeAdminCount, vehicles });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/admin/users', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const { name, phone, password, role, stationId } = req.body ?? {};
    const cleanedPhone = cleanPhone(phone);
    if (!['driver', 'station_staff', 'station_manager', 'support', 'admin'].includes(role)) {
      throw new DomainError(400, 'INVALID_ROLE', 'الدور المطلوب غير صالح.');
    }
    if (typeof name !== 'string' || name.trim().length < 2) {
      throw new DomainError(400, 'INVALID_NAME', 'يرجى إدخال الاسم.');
    }
    if (!/^[0-9+]{7,15}$/.test(cleanedPhone)) {
      throw new DomainError(400, 'INVALID_PHONE', 'رقم الهاتف غير صالح.');
    }
    if (typeof password !== 'string' || password.length < 6) {
      throw new DomainError(400, 'WEAK_PASSWORD', 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
    }
    if ((role === 'station_staff' || role === 'station_manager') && !stationId) {
      throw new DomainError(400, 'STATION_REQUIRED', 'يجب ربط موظف أو مدير المحطة بمحطة محددة.');
    }

    const userId = await runInTransaction(async () => {
      const existing = await dbGet(`SELECT id FROM users WHERE phone = ?`, cleanedPhone);
      if (existing) throw new DomainError(409, 'PHONE_EXISTS', 'رقم الهاتف مسجل مسبقاً.');

      const passwordHash = hashPassword(password);
      const nowIso = new Date().toISOString();
      const insert = await dbRun(
        `INSERT INTO users (name, phone, password_hash, role, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)`,
        name.trim(),
        cleanedPhone,
        passwordHash,
        role,
        nowIso
      );
      const newId = Number(insert.lastInsertRowid);

      if (role === 'station_staff' || role === 'station_manager') {
        await dbRun(
          `INSERT INTO station_staff (station_id, user_id, staff_role, created_at) VALUES (?, ?, ?, ?)`,
          Number(stationId),
          newId,
          role === 'station_manager' ? 'manager' : 'staff',
          nowIso
        );
      }

      await writeAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'CREATE_USER',
        entity: 'user',
        entityId: newId,
        details: `إنشاء حساب ${role} (${name.trim()} — ${cleanedPhone})`,
      });

      return newId;
    });

    res.status(201).json({ ok: true, id: userId });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.patch('/api/v1/admin/users/:id', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const targetId = Number(req.params.id);
    const { name, phone, password, role, status, stationId } = req.body ?? {};
    const existing = await dbGet<{ id: number; name: string; phone: string; role: string; status: string }>(
      `SELECT id, name, phone, role, status FROM users WHERE id = ?`,
      targetId
    );
    if (!existing) {
      throw new DomainError(404, 'USER_NOT_FOUND', 'المستخدم غير موجود.');
    }

    const nextName = typeof name === 'string' && name.trim().length > 0 ? name.trim() : existing.name;
    if (nextName.length < 2 || nextName.length > 80) {
      throw new DomainError(400, 'INVALID_NAME', 'يجب أن يكون الاسم بين حرفين و80 حرفاً.');
    }

    const nextPhone = typeof phone === 'string' && phone.trim().length > 0 ? cleanPhone(phone) : existing.phone;
    if (!/^[0-9+]{7,15}$/.test(nextPhone)) {
      throw new DomainError(400, 'INVALID_PHONE', 'يرجى إدخال رقم هاتف صحيح (7 إلى 15 رقماً).');
    }
    if (nextPhone !== existing.phone) {
      const dupPhone = await dbGet(`SELECT id FROM users WHERE phone = ? AND id != ?`, nextPhone, targetId);
      if (dupPhone) {
        throw new DomainError(409, 'PHONE_EXISTS', 'رقم الهاتف مستخدم لحساب آخر بالفعل.');
      }
    }

    const hasNewPassword = typeof password === 'string' && password.trim().length > 0;
    if (hasNewPassword && (password.length < 6 || password.length > 128)) {
      throw new DomainError(400, 'WEAK_PASSWORD', 'كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
    }

    const nextRole = role ?? existing.role;
    const nextStatus = status ?? existing.status;

    if (!['driver', 'station_staff', 'station_manager', 'support', 'admin'].includes(nextRole)) {
      throw new DomainError(400, 'INVALID_ROLE', 'الدور المطلوب غير صالح.');
    }
    if (!['active', 'restricted', 'suspended'].includes(nextStatus)) {
      throw new DomainError(400, 'INVALID_STATUS', 'الحالة غير صالحة.');
    }
    if (targetId === req.user!.id && (nextStatus !== 'active' || nextRole !== 'admin')) {
      throw new DomainError(400, 'CANNOT_LOCK_SELF', 'لا يمكنك إيقاف حسابك الحالي أو سحب صلاحية الإدارة من نفسك.');
    }

    if (existing.role === 'admin' && existing.status === 'active' && (nextRole !== 'admin' || nextStatus !== 'active')) {
      const adminRow = await dbGet<{ c: number }>(`SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND status = 'active'`);
      if (Number(adminRow?.c ?? 0) <= 1) {
        throw new DomainError(400, 'LAST_ADMIN_PROTECTED', 'لا يمكن تعديل أو إيقاف حساب الإدارة النشط الوحيد حتى لا تُقفل اللوحة.');
      }
    }

    if ((nextRole === 'station_staff' || nextRole === 'station_manager') && !stationId) {
      const existingStaff = await dbGet<{ station_id: number }>(`SELECT station_id FROM station_staff WHERE user_id = ?`, targetId);
      if (!existingStaff) {
        throw new DomainError(400, 'STATION_REQUIRED', 'يجب ربط موظف أو مدير المحطة بمحطة محددة.');
      }
    }

    await runInTransaction(async () => {
      if (hasNewPassword) {
        const nextHash = hashPassword(password);
        await dbRun(
          `UPDATE users SET name = ?, phone = ?, password_hash = ?, role = ?, status = ?, restricted_until = CASE WHEN ? = 'active' THEN NULL ELSE restricted_until END WHERE id = ?`,
          nextName,
          nextPhone,
          nextHash,
          nextRole,
          nextStatus,
          nextStatus,
          targetId
        );
        if (targetId === req.user!.id && req.authToken) {
          await dbRun(`DELETE FROM sessions WHERE user_id = ? AND token != ?`, targetId, req.authToken);
        } else {
          await revokeUserSessions(targetId);
        }
      } else {
        await dbRun(
          `UPDATE users SET name = ?, phone = ?, role = ?, status = ?, restricted_until = CASE WHEN ? = 'active' THEN NULL ELSE restricted_until END WHERE id = ?`,
          nextName,
          nextPhone,
          nextRole,
          nextStatus,
          nextStatus,
          targetId
        );
      }

      if (nextRole === 'station_staff' || nextRole === 'station_manager') {
        const staffRole = nextRole === 'station_manager' ? 'manager' : 'staff';
        const curStaff = await dbGet<{ id: number; station_id: number }>(`SELECT id, station_id FROM station_staff WHERE user_id = ?`, targetId);
        const resolvedStationId = stationId ? Number(stationId) : curStaff?.station_id;
        if (curStaff && resolvedStationId) {
          await dbRun(`UPDATE station_staff SET station_id = ?, staff_role = ? WHERE user_id = ?`, resolvedStationId, staffRole, targetId);
        } else if (resolvedStationId) {
          await dbRun(
            `INSERT INTO station_staff (station_id, user_id, staff_role, created_at) VALUES (?, ?, ?, ?)`,
            resolvedStationId,
            targetId,
            staffRole,
            new Date().toISOString()
          );
        }
      } else {
        await dbRun(`DELETE FROM station_staff WHERE user_id = ?`, targetId);
      }

      if (nextStatus === 'suspended') {
        await revokeUserSessions(targetId);
      }

      await writeAuditLog({
        actorId: req.user!.id,
        actorName: req.user!.name,
        actorRole: req.user!.role,
        action: 'UPDATE_USER_ACCESS',
        entity: 'user',
        entityId: targetId,
        details: `تحديث بيانات/صلاحية ${nextName} (${nextPhone}) إلى الدور (${nextRole}) والحالة (${nextStatus})${hasNewPassword ? ' + تغيير كلمة المرور' : ''}`,
      });
    });

    const updatedSelf = targetId === req.user!.id ? await loadUserWithStation(targetId) : undefined;
    res.json({ ok: true, user: updatedSelf, message: 'تم حفظ تعديلات الحساب بنجاح.' });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.patch('/api/v1/admin/users/:id/status', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const targetId = Number(req.params.id);
    const { status } = req.body ?? {};
    if (!['active', 'restricted', 'suspended'].includes(status)) {
      throw new DomainError(400, 'INVALID_STATUS', 'الحالة غير صالحة.');
    }
    if (targetId === req.user!.id && status === 'suspended') {
      throw new DomainError(400, 'CANNOT_SUSPEND_SELF', 'لا يمكنك إيقاف حسابك الحالي.');
    }
    await dbRun(
      `UPDATE users SET status = ?, restricted_until = CASE WHEN ? = 'active' THEN NULL ELSE restricted_until END WHERE id = ?`,
      status,
      status,
      targetId
    );
    if (status === 'suspended') {
      await revokeUserSessions(targetId);
    }
    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'UPDATE_USER_STATUS',
      entity: 'user',
      entityId: targetId,
      details: `تغيير حالة الحساب إلى ${status}`,
    });
    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.patch('/api/v1/admin/vehicles/:id/priority', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const vehicleId = Number(req.params.id);
    const flag = req.body?.priorityFlag ? 1 : 0;
    await dbRun(`UPDATE vehicles SET priority_flag = ? WHERE id = ?`, flag, vehicleId);
    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'UPDATE_VEHICLE_PRIORITY',
      entity: 'vehicle',
      entityId: vehicleId,
      details: flag ? 'منح صفة أولوية طوارئ موثقة' : 'إلغاء صفة أولوية الطوارئ',
    });
    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/allocations', requireAuth, requireRoles('admin', 'support'), async (req: AuthedRequest, res: Response) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const stationId = Number(req.query.stationId || 0);
    const fuelType = typeof req.query.fuelType === 'string' ? req.query.fuelType : 'all';
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';

    const where: string[] = [];
    const params: unknown[] = [];

    if (q) {
      where.push(`(s.name LIKE ? OR COALESCE(s.code, '') LIKE ? OR s.city LIKE ?)`);
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (stationId > 0) {
      where.push(`fa.station_id = ?`);
      params.push(stationId);
    }
    if (fuelType === 'petrol' || fuelType === 'diesel') {
      where.push(`fa.fuel_type = ?`);
      params.push(fuelType);
    }
    if (['draft', 'open', 'paused', 'closed', 'emergency_stopped'].includes(status)) {
      where.push(`fa.status = ?`);
      params.push(status);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const allocations = await dbAll(
      `SELECT fa.*, s.name as station_name, s.code as station_code, s.city as station_city,
              (SELECT COUNT(*) FROM batches b WHERE b.allocation_id = fa.id) as batches_count,
              (SELECT COUNT(*) FROM bookings bk WHERE bk.allocation_id = fa.id AND bk.status IN ('waiting', 'called', 'arrived', 'waitlisted')) as active_bookings_count
       FROM fuel_allocations fa
       JOIN stations s ON s.id = fa.station_id
       ${whereSql}
       ORDER BY fa.id DESC
       LIMIT 120`,
      ...params
    );

    const todayPrefix = new Date().toISOString().slice(0, 10);
    const liveBatches = await dbAll(
      `SELECT b.*, fa.fuel_type, fa.station_id, s.name as station_name, s.code as station_code
       FROM batches b
       JOIN fuel_allocations fa ON fa.id = b.allocation_id
       JOIN stations s ON s.id = fa.station_id
       WHERE fa.status IN ('open', 'paused')
         AND (b.status IN ('called', 'receiving', 'open_for_booking') OR b.scheduled_at LIKE ?)
       ORDER BY CASE b.status WHEN 'receiving' THEN 0 WHEN 'called' THEN 1 WHEN 'open_for_booking' THEN 2 ELSE 3 END, b.scheduled_at ASC
       LIMIT 40`,
      `${todayPrefix}%`
    );

    res.json({ ok: true, allocations, liveBatches });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/reports', requireAuth, requireRoles('admin', 'support'), async (req: AuthedRequest, res: Response) => {
  try {
    const range = req.query.range === 'today' || req.query.range === '30d' ? req.query.range : '7d';
    const stationId = Number(req.query.stationId || 0);

    const now = new Date();
    const daysBack = range === 'today' ? 0 : range === '30d' ? 29 : 6;
    const fromDate = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
    const dateFrom = fromDate.toISOString().slice(0, 10);
    const dateTo = now.toISOString().slice(0, 10);
    const fromIso = `${dateFrom}T00:00:00.000Z`;

    const stationFilterBookings = stationId > 0 ? ` AND station_id = ?` : '';
    const stationFilterAlloc = stationId > 0 ? ` AND station_id = ?` : '';
    const bParams: unknown[] = stationId > 0 ? [fromIso, stationId] : [fromIso];

    const bookingsRows = await dbAll<{ status: string }>(
      `SELECT status FROM bookings WHERE created_at >= ?${stationFilterBookings}`,
      ...bParams
    );

    const statusCounts: Record<string, number> = {};
    for (const row of bookingsRows) {
      statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
    }

    const fuelingAgg = await dbGet<{ fills: number; liters: number }>(
      `SELECT COUNT(*) as fills, COALESCE(ROUND(SUM(liters), 1), 0) as liters
       FROM fueling_records
       WHERE fueled_at >= ?${stationFilterBookings}`,
      ...bParams
    );

    const complaintsAgg = await dbGet<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM complaints WHERE created_at >= ?${stationFilterBookings}`,
      ...bParams
    );

    const vehicleFuelRows = await dbAll<{ vehicle_type: string | null; liters: number }>(
      `SELECT v.type as vehicle_type, COALESCE(ROUND(SUM(fr.liters), 1), 0) as liters
       FROM fueling_records fr
       LEFT JOIN bookings bk ON bk.id = fr.booking_id
       LEFT JOIN vehicles v ON v.id = bk.vehicle_id
       WHERE fr.fueled_at >= ?${stationId > 0 ? ' AND fr.station_id = ?' : ''}
       GROUP BY v.type`,
      ...bParams
    );

    let actualCarLiters = 0;
    let actualMotoLiters = 0;
    for (const row of vehicleFuelRows) {
      if (row.vehicle_type === 'motorcycle') {
        actualMotoLiters += Number(row.liters || 0);
      } else {
        actualCarLiters += Number(row.liters || 0);
      }
    }
    const totalVehicleLiters = actualCarLiters + actualMotoLiters;
    const actualCarPercent = totalVehicleLiters > 0 ? Math.round((actualCarLiters / totalVehicleLiters) * 100) : 0;
    const actualMotoPercent = totalVehicleLiters > 0 ? 100 - actualCarPercent : 0;

    const plannedRow = await dbGet<{ avg_car: number }>(
      `SELECT COALESCE(ROUND(AVG(car_share_percent), 0), 75) as avg_car
       FROM fuel_allocations
       WHERE (ends_at >= ? OR created_at >= ?)${stationFilterAlloc}`,
      ...(stationId > 0 ? [fromIso, fromIso, stationId] : [fromIso, fromIso])
    );
    const plannedCarPercent = Number(plannedRow?.avg_car ?? 75);
    const plannedMotoPercent = Math.max(0, 100 - plannedCarPercent);

    const totalBookings = bookingsRows.length;
    const statusOrder: Array<{ status: string; label: string }> = [
      { status: 'waiting', label: 'قيد التأكيد' },
      { status: 'called', label: 'مؤكد / تم النداء' },
      { status: 'arrived', label: 'حاضر عند الطرمبة' },
      { status: 'completed', label: 'مكتمل التعبئة' },
      { status: 'no_show', label: 'لم يحضر' },
      { status: 'cancelled', label: 'ملغي' },
      { status: 'waitlisted', label: 'قائمة الانتظار' },
      { status: 'expired', label: 'منتهي الصلاحية' },
    ];

    const statusBreakdown = statusOrder.map((st) => {
      const count = statusCounts[st.status] ?? 0;
      const percent = totalBookings > 0 ? Math.round((count / totalBookings) * 100) : 0;
      return { status: st.status, label: st.label, count, percent };
    });

    res.json({
      ok: true,
      range,
      dateFrom,
      dateTo,
      kpis: {
        totalBookings,
        completedBookings: statusCounts.completed ?? 0,
        fuelingCount: Number(fuelingAgg?.fills ?? 0),
        fueledLiters: Number(fuelingAgg?.liters ?? 0),
        noShowCount: statusCounts.no_show ?? 0,
        expiredCount: statusCounts.expired ?? 0,
        cancelledCount: statusCounts.cancelled ?? 0,
        complaintsCount: Number(complaintsAgg?.cnt ?? 0),
      },
      fairness: {
        plannedCarPercent,
        plannedMotoPercent,
        actualCarLiters: Math.round(actualCarLiters * 10) / 10,
        actualMotoLiters: Math.round(actualMotoLiters * 10) / 10,
        actualCarPercent,
        actualMotoPercent,
        totalFueledLiters: Math.round(totalVehicleLiters * 10) / 10,
      },
      statusBreakdown,
    });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/search', requireAuth, requireRoles('admin', 'support'), async (req: AuthedRequest, res: Response) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.json({ ok: true, bookings: [], users: [], stations: [] });
      return;
    }
    const like = `%${q}%`;
    const [bookings, users, stations] = await Promise.all([
      dbAll(
        `SELECT bk.id, bk.queue_number, bk.status, bk.manual_code, bk.created_at,
                u.name as driver_name, u.phone as driver_phone,
                v.plate_number, v.type as vehicle_type, v.fuel_type,
                s.name as station_name, b.batch_number
         FROM bookings bk
         JOIN users u ON u.id = bk.user_id
         JOIN vehicles v ON v.id = bk.vehicle_id
         JOIN stations s ON s.id = bk.station_id
         LEFT JOIN batches b ON b.id = bk.batch_id
         WHERE v.plate_number LIKE ? OR u.phone LIKE ? OR bk.manual_code LIKE ? OR u.name LIKE ?
         ORDER BY bk.id DESC LIMIT 20`,
        like,
        like,
        like,
        like
      ),
      dbAll(
        `SELECT u.id, u.name, u.phone, u.role, u.status, u.last_login_at, s.name as station_name
         FROM users u
         LEFT JOIN station_staff ss ON ss.user_id = u.id
         LEFT JOIN stations s ON s.id = ss.station_id
         WHERE u.name LIKE ? OR u.phone LIKE ?
         ORDER BY u.id DESC LIMIT 15`,
        like,
        like
      ),
      dbAll(
        `SELECT id, code, name, governorate, city, area, status
         FROM stations
         WHERE name LIKE ? OR COALESCE(code, '') LIKE ? OR city LIKE ? OR governorate LIKE ?
         ORDER BY id DESC LIMIT 15`,
        like,
        like,
        like,
        like
      ),
    ]);
    res.json({ ok: true, bookings, users, stations });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/bookings', requireAuth, requireRoles('admin', 'support'), async (req: AuthedRequest, res: Response) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    let rows;
    if (q) {
      const like = `%${q}%`;
      rows = await dbAll(
        `SELECT bk.id, bk.queue_number, bk.status, bk.manual_code, bk.qr_token, bk.created_at, bk.completed_at,
                u.name as driver_name, u.phone as driver_phone,
                v.plate_number, v.type as vehicle_type, v.fuel_type,
                s.name as station_name, b.batch_number
         FROM bookings bk
         JOIN users u ON u.id = bk.user_id
         JOIN vehicles v ON v.id = bk.vehicle_id
         JOIN stations s ON s.id = bk.station_id
         LEFT JOIN batches b ON b.id = bk.batch_id
         WHERE v.plate_number LIKE ? OR u.phone LIKE ? OR bk.manual_code LIKE ? OR u.name LIKE ? OR s.name LIKE ?
         ORDER BY bk.id DESC LIMIT 80`,
        like,
        like,
        like,
        like,
        like
      );
    } else {
      rows = await dbAll(
        `SELECT bk.id, bk.queue_number, bk.status, bk.manual_code, bk.qr_token, bk.created_at, bk.completed_at,
                u.name as driver_name, u.phone as driver_phone,
                v.plate_number, v.type as vehicle_type, v.fuel_type,
                s.name as station_name, b.batch_number
         FROM bookings bk
         JOIN users u ON u.id = bk.user_id
         JOIN vehicles v ON v.id = bk.vehicle_id
         JOIN stations s ON s.id = bk.station_id
         LEFT JOIN batches b ON b.id = bk.batch_id
         ORDER BY bk.id DESC LIMIT 80`
      );
    }
    res.json({ ok: true, bookings: rows });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/complaints', requireAuth, requireRoles('admin', 'support'), async (_req: AuthedRequest, res: Response) => {
  try {
    const rows = await dbAll(
      `SELECT c.*, u.name as driver_name, u.phone as driver_phone, s.name as station_name, bk.manual_code as booking_code
       FROM complaints c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN stations s ON s.id = c.station_id
       LEFT JOIN bookings bk ON bk.id = c.booking_id
       ORDER BY CASE c.status WHEN 'open' THEN 0 WHEN 'in_review' THEN 1 ELSE 2 END, c.id DESC LIMIT 100`
    );
    res.json({ ok: true, complaints: rows });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.patch('/api/v1/admin/complaints/:id', requireAuth, requireRoles('admin', 'support'), async (req: AuthedRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { status, reply } = req.body ?? {};
    if (!['open', 'in_review', 'resolved'].includes(status)) {
      throw new DomainError(400, 'INVALID_STATUS', 'حالة الشكوى غير صالحة.');
    }
    await dbRun(
      `UPDATE complaints SET status = ?, reply = ?, replied_by = ?, updated_at = ? WHERE id = ?`,
      status,
      typeof reply === 'string' ? reply.trim() : null,
      req.user!.id,
      new Date().toISOString(),
      id
    );

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'REPLY_COMPLAINT',
      entity: 'complaint',
      entityId: id,
      details: `تحديث الشكوى إلى ${status}`,
    });

    res.json({ ok: true });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/settings', requireAuth, requireRoles('admin'), async (_req: AuthedRequest, res: Response) => {
  try {
    const rows = await dbAll(`SELECT \`key\`, value, label, updated_at FROM settings ORDER BY \`key\` ASC`);
    res.json({ ok: true, settings: rows });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.put('/api/v1/admin/settings', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const updates = req.body?.settings;
    if (!Array.isArray(updates)) {
      throw new DomainError(400, 'INVALID_SETTINGS', 'صيغة الإعدادات غير صحيحة.');
    }
    const allowedUpsertLabels: Record<string, string> = {
      company_name: 'اسم الشركة الرسمي الظاهر في التطبيق واللوحة',
      company_tagline: 'الوصف المختصر للشركة',
      company_support_phone: 'رقم التواصل والدعم الرسمي للشركة',
      company_address: 'عنوان المقر الرئيسي للشركة',
    };
    const nowIso = new Date().toISOString();
    for (const item of updates) {
      if (typeof item.key === 'string' && (typeof item.value === 'string' || typeof item.value === 'number')) {
        if (allowedUpsertLabels[item.key]) {
          await upsertSetting(item.key, String(item.value).trim(), allowedUpsertLabels[item.key]);
        } else {
          await dbRun(
            `UPDATE settings SET value = ?, updated_at = ? WHERE \`key\` = ?`,
            String(item.value),
            nowIso,
            item.key
          );
        }
      }
    }
    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'UPDATE_SETTINGS',
      entity: 'settings',
      entityId: null,
      details: 'تحديث الإعدادات العامة وهوية شركة النفط اليمنية',
    });
    res.json({ ok: true, message: 'تم حفظ الإعدادات بنجاح.' });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.put('/api/v1/admin/app-config', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const body = req.body ?? {};
    const validateOptionalUrl = (val: unknown, fieldName: string): string => {
      if (typeof val !== 'string') return '';
      const trimmed = val.trim();
      if (!trimmed) return '';
      if (!/^https?:\/\/.+/i.test(trimmed)) {
        throw new DomainError(400, 'INVALID_URL', `يجب أن يبدأ رابط ${fieldName} بـ https:// أو http://`);
      }
      return trimmed;
    };

    const googlePlayUrl = validateOptionalUrl(body.googlePlayUrl, 'Google Play');
    const appStoreUrl = validateOptionalUrl(body.appStoreUrl, 'App Store');
    const apkUrl = validateOptionalUrl(body.apkUrl, 'APK المباشر');
    const huaweiUrl = validateOptionalUrl(body.huaweiUrl, 'Huawei AppGallery');

    const latestVersion = typeof body.latestVersion === 'string' && body.latestVersion.trim()
      ? body.latestVersion.trim()
      : '1.0.0';
    const latestBuildNum = Math.max(1, Math.floor(Number(body.latestBuild) || 1));
    const forceUpdate = Boolean(body.forceUpdate);
    const webBannerEnabled = body.webBannerEnabled !== false;
    const releaseNotes = typeof body.releaseNotes === 'string' ? body.releaseNotes.trim() : '';
    const policyTerms = typeof body.policyTerms === 'string' ? body.policyTerms.trim() : '';

    await Promise.all([
      upsertSetting('app_google_play_url', googlePlayUrl, 'رابط تطبيق الأندرويد على Google Play'),
      upsertSetting('app_app_store_url', appStoreUrl, 'رابط تطبيق الآيفون على App Store'),
      upsertSetting('app_apk_url', apkUrl, 'رابط ملف التحميل المباشر APK'),
      upsertSetting('app_huawei_url', huaweiUrl, 'رابط متجر Huawei AppGallery'),
      upsertSetting('app_latest_version', latestVersion, 'أحدث رقم إصدار لتطبيق الجوال'),
      upsertSetting('app_latest_build', String(latestBuildNum), 'أحدث رقم بناء (Build Number) لتطبيق الجوال'),
      upsertSetting('app_force_update', forceUpdate ? '1' : '0', 'تحديث إجباري داخل تطبيق فلاتر (1/0)'),
      upsertSetting('app_release_notes', releaseNotes, 'ملاحظات ومزايا التحديث الجديد'),
      upsertSetting('app_web_banner_enabled', webBannerEnabled ? '1' : '0', 'إظهار شريط تنزيل التطبيق لزوار موقع الويب (1/0)'),
      upsertSetting('app_policy_terms', policyTerms, 'السياسة والشروط العامة لاستخدام تطبيق شركة النفط اليمنية'),
    ]);

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'UPDATE_MOBILE_APP_CONFIG',
      entity: 'settings',
      entityId: null,
      details: `تحديث روابط تنزيل التطبيق وإصدار التحديث (${latestVersion}+${latestBuildNum}${forceUpdate ? ' إجباري' : ''})`,
    });

    const config = await loadMobileAppConfig();
    res.json({ ok: true, config, message: 'تم حفظ روابط التطبيق وإعدادات التحديث بنجاح.' });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.get('/api/v1/admin/audit-logs', requireAuth, requireRoles('admin', 'support'), async (_req: AuthedRequest, res: Response) => {
  try {
    const rows = await dbAll(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 120`);
    res.json({ ok: true, logs: rows });
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/admin/scheduler/run', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  try {
    const stats = await runSchedulerCycle();
    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'MANUAL_SCHEDULER_RUN',
      entity: 'system',
      entityId: null,
      details: `نداء دفعات: ${stats.batchesCalled} | غياب: ${stats.noShowsMarked} | إغلاق حصص: ${stats.allocationsClosed}`,
    });
    res.json({ ok: true, stats });
  } catch (err) {
    handleRouteError(res, err);
  }
});

function toSafeCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const escapeCell = (raw: unknown): string => {
    let str = raw === null || raw === undefined ? '' : String(raw);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  };
  const lines = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))];
  return '\uFEFF' + lines.join('\r\n');
}

app.get('/api/v1/admin/export/:type', requireAuth, requireRoles('admin', 'support'), async (req: AuthedRequest, res: Response) => {
  try {
    const type = req.params.type;
    const dateStamp = new Date().toISOString().slice(0, 10);

    if (type === 'fueling') {
      const rows = await dbAll<Record<string, unknown>>(
        `SELECT fr.id, fr.fueled_at, s.name as station_name, fr.plate_number, fr.liters,
                fr.is_emergency_priority, fr.is_manual_exception, fr.exception_reason, u.name as staff_name
         FROM fueling_records fr
         JOIN stations s ON s.id = fr.station_id
         JOIN users u ON u.id = fr.station_staff_id
         ORDER BY fr.id DESC`
      );

      const csv = toSafeCsv(
        ['المعرف', 'التاريخ والوقت', 'المحطة', 'رقم اللوحة', 'الكمية (لتر)', 'أولوية طوارئ 5%', 'استثناء يدوي', 'سبب الاستثناء', 'الموظف'],
        rows.map((r) => [
          r.id,
          r.fueled_at,
          r.station_name,
          r.plate_number,
          r.liters,
          r.is_emergency_priority ? 'نعم' : 'لا',
          r.is_manual_exception ? 'نعم' : 'لا',
          r.exception_reason ?? '',
          r.staff_name,
        ])
      );
      res.json({ ok: true, filename: `dawrak-fueling-${dateStamp}.csv`, csv });
      return;
    }

    if (type === 'audit') {
      const rows = await dbAll<Record<string, unknown>>(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 1000`);
      const csv = toSafeCsv(
        ['المعرف', 'الوقت', 'المنفذ', 'الدور', 'العملية', 'الكيان', 'رقم السجل', 'التفاصيل'],
        rows.map((r) => [r.id, r.created_at, r.actor_name, r.actor_role, r.action, r.entity, r.entity_id ?? '', r.details ?? ''])
      );
      res.json({ ok: true, filename: `dawrak-audit-${dateStamp}.csv`, csv });
      return;
    }

    if (type === 'complaints') {
      const rows = await dbAll<Record<string, unknown>>(
        `SELECT c.id, c.created_at, u.name as driver_name, u.phone, s.name as station_name, c.status, c.message, c.reply
         FROM complaints c
         JOIN users u ON u.id = c.user_id
         LEFT JOIN stations s ON s.id = c.station_id
         ORDER BY c.id DESC`
      );
      const csv = toSafeCsv(
        ['المعرف', 'التاريخ', 'السائق', 'الهاتف', 'المحطة', 'الحالة', 'الشكوى', 'الرد'],
        rows.map((r) => [r.id, r.created_at, r.driver_name, r.phone, r.station_name ?? 'عامة', r.status, r.message, r.reply ?? ''])
      );
      res.json({ ok: true, filename: `dawrak-complaints-${dateStamp}.csv`, csv });
      return;
    }

    if (type === 'reconciliation') {
      const rows = await dbAll<Record<string, unknown>>(
        `SELECT s.id, s.name, s.city, s.status,
                (SELECT COALESCE(SUM(fa.total_liters), 0) FROM fuel_allocations fa WHERE fa.station_id = s.id) as allocated_liters,
                (SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) FROM fueling_records fr WHERE fr.station_id = s.id AND fr.is_emergency_priority = 0 AND fr.is_manual_exception = 0) as regular_liters,
                (SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) FROM fueling_records fr WHERE fr.station_id = s.id AND fr.is_emergency_priority = 1) as emergency_liters,
                (SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) FROM fueling_records fr WHERE fr.station_id = s.id AND fr.is_manual_exception = 1) as exception_liters,
                (SELECT COALESCE(ROUND(SUM(fr.liters), 1), 0) FROM fueling_records fr WHERE fr.station_id = s.id) as fueled_liters,
                (SELECT COALESCE(SUM(fa.remaining_liters), 0) FROM fuel_allocations fa WHERE fa.station_id = s.id) as remaining_liters,
                (SELECT COUNT(*) FROM fueling_records fr WHERE fr.station_id = s.id AND fr.is_manual_exception = 1) as exceptions_count
         FROM stations s ORDER BY s.id ASC`
      );

      const csv = toSafeCsv(
        ['المحطة', 'المدينة', 'الكمية المعتمدة (لتر)', 'المصروف العادي (لتر)', 'طوارئ 5% (لتر)', 'الاستثناءات اليدوية (لتر)', 'إجمالي المصروف (لتر)', 'المتبقي في الحصة (لتر)', 'عدد الاستثناءات'],
        rows.map((r) => [
          r.name,
          r.city,
          r.allocated_liters,
          r.regular_liters,
          r.emergency_liters,
          r.exception_liters,
          r.fueled_liters,
          r.remaining_liters,
          r.exceptions_count,
        ])
      );
      res.json({ ok: true, filename: `dawrak-reconciliation-${dateStamp}.csv`, csv });
      return;
    }

    throw new DomainError(400, 'UNKNOWN_EXPORT_TYPE', 'نوع التصدير المطلوب غير مدعوم.');
  } catch (err) {
    handleRouteError(res, err);
  }
});

app.post('/api/v1/admin/stress-test', requireAuth, requireRoles('admin'), async (req: AuthedRequest, res: Response) => {
  const startedAt = Date.now();
  const tag = `STRESS_${Date.now()}`;
  let testStationId = 0;
  const testUserIds: number[] = [];

  try {
    // 1. Setup isolated test station, allocation, batch (capacity=10, booked=9 => 1 seat left!), and 100 test drivers+vehicles
    const setup = await runInTransaction(async () => {
      const nowIso = new Date().toISOString();
      const stRes = await dbRun(
        `INSERT INTO stations (name, city, area, address, status, approved_at, created_at)
         VALUES (?, 'اختبار', 'تجريبي', 'بيئة معزولة', 'active', ?, ?)`,
        `محطة اختبار الضغط ${tag}`,
        nowIso,
        nowIso
      );
      testStationId = Number(stRes.lastInsertRowid);

      const now = new Date();
      const later = new Date(now.getTime() + 2 * 60 * 60 * 1000);
      const allocRes = await dbRun(
        `INSERT INTO fuel_allocations (
          station_id, fuel_type, total_liters, remaining_liters, starts_at, ends_at, status,
          car_share_percent, max_liters_car, max_liters_motorcycle, pumps_car, pumps_motorcycle,
          avg_minutes_car, avg_minutes_motorcycle, batch_duration_minutes, safety_cap_per_batch,
          emergency_percent, emergency_reserve_liters, emergency_used_liters, created_by, created_at
        ) VALUES (?, 'petrol', 400, 400, ?, ?, 'open', 100, 40, 12, 2, 1, 3, 2, 15, 10, 0, 0, 0, ?, ?)`,
        testStationId,
        now.toISOString(),
        later.toISOString(),
        req.user!.id,
        nowIso
      );
      const allocId = Number(allocRes.lastInsertRowid);

      const batchRes = await dbRun(
        `INSERT INTO batches (allocation_id, vehicle_type, batch_number, scheduled_at, capacity, booked_count, status)
         VALUES (?, 'car', 1, ?, 10, 9, 'open_for_booking')`,
        allocId,
        later.toISOString()
      );
      const batchId = Number(batchRes.lastInsertRowid);

      const drivers: Array<{ userId: number; vehicleId: number; plate: string }> = [];
      const dummyHash = hashPassword('StressTest123!');

      for (let i = 0; i < 100; i += 1) {
        const uRes = await dbRun(
          `INSERT INTO users (name, phone, password_hash, role, status, created_at) VALUES (?, ?, ?, 'driver', 'active', ?)`,
          `سائق اختبار ${i}`,
          `999${String(Date.now()).slice(-5)}${String(i).padStart(3, '0')}`,
          dummyHash,
          nowIso
        );
        const uId = Number(uRes.lastInsertRowid);
        testUserIds.push(uId);
        const plate = `${tag}-${i}`;
        const vRes = await dbRun(
          `INSERT INTO vehicles (user_id, type, plate_number, fuel_type, created_at) VALUES (?, 'car', ?, 'petrol', ?)`,
          uId,
          plate,
          nowIso
        );
        drivers.push({ userId: uId, vehicleId: Number(vRes.lastInsertRowid), plate });
      }

      return { allocId, batchId, drivers };
    });

    // 2. Fire 100 concurrent booking attempts for the single remaining seat!
    let seatWinners = 0;
    let waitlisted = 0;
    let rejected = 0;

    await Promise.all(
      setup.drivers.map(async (d, idx) => {
        try {
          const r = await createDriverBooking({
            user: {
              id: d.userId,
              name: `سائق اختبار ${idx}`,
              phone: '',
              role: 'driver',
              status: 'active',
              restricted_until: null,
              no_show_count: 0,
              station_id: null,
              station_name: null,
            },
            stationId: testStationId,
            vehicleId: d.vehicleId,
            idempotencyKey: `${tag}-IDEMP-${idx}`,
          });
          const bkStatus = r.body?.booking?.status;
          if (bkStatus === 'waiting') seatWinners += 1;
          else if (bkStatus === 'waitlisted') waitlisted += 1;
        } catch {
          rejected += 1;
        }
      })
    );

    // 3. Test 10 Idempotency-Key retries for the winning driver (must return identical booking without creating duplicates)
    const winner = setup.drivers[0];
    const winnerKey = `${tag}-IDEMP-0`;
    let idempotencyConsistent = true;
    let firstResponseId: number | null = null;
    for (let r = 0; r < 10; r += 1) {
      const retryRes = await createDriverBooking({
        user: {
          id: winner.userId,
          name: 'سائق اختبار 0',
          phone: '',
          role: 'driver',
          status: 'active',
          restricted_until: null,
          no_show_count: 0,
          station_id: null,
          station_name: null,
        },
        stationId: testStationId,
        vehicleId: winner.vehicleId,
        idempotencyKey: winnerKey,
      });
      const bkId = Number(retryRes.body?.booking?.id ?? 0);
      if (firstResponseId === null) firstResponseId = bkId;
      else if (bkId !== firstResponseId) idempotencyConsistent = false;
    }

    // 4. Test 5 duplicate plate attempts without idempotency key (must all be blocked!)
    let duplicatePlateBlocked = 0;
    for (let d = 0; d < 5; d += 1) {
      try {
        await createDriverBooking({
          user: {
            id: winner.userId,
            name: 'سائق اختبار 0',
            phone: '',
            role: 'driver',
            status: 'active',
            restricted_until: null,
            no_show_count: 0,
            station_id: null,
            station_name: null,
          },
          stationId: testStationId,
          vehicleId: winner.vehicleId,
          idempotencyKey: `${tag}-DUP-${d}`,
        });
      } catch {
        duplicatePlateBlocked += 1;
      }
    }

    const batchAfter = (await dbGet<{
      capacity: number;
      booked_count: number;
      status: string;
    }>(`SELECT capacity, booked_count, status FROM batches WHERE id = ?`, setup.batchId))!;

    const elapsedMs = Date.now() - startedAt;
    const passed =
      seatWinners === 1 &&
      Number(batchAfter.booked_count) === 10 &&
      Number(batchAfter.booked_count) <= Number(batchAfter.capacity) &&
      idempotencyConsistent &&
      duplicatePlateBlocked === 5;

    await writeAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      actorRole: req.user!.role,
      action: 'RUN_CONCURRENCY_STRESS_TEST',
      entity: 'system',
      entityId: null,
      details: `اختبار 100 طلب متزامن على آخر مقعد: فائز=${seatWinners}، انتظار=${waitlisted}، مرفوض=${rejected}، النتيجة=${passed ? 'ناجح' : 'فشل'} (${elapsedMs}ms)`,
    });

    res.json({
      ok: true,
      report: {
        passed,
        totalRequests: 100,
        seatWinners,
        waitlisted,
        rejected,
        batchCapacity: batchAfter.capacity,
        finalBookedCount: batchAfter.booked_count,
        idempotencyRetriesTested: 10,
        idempotencyConsistent,
        duplicatePlateAttempts: 5,
        duplicatePlateBlocked,
        elapsedMs,
      },
    });
  } catch (err) {
    handleRouteError(res, err);
  } finally {
    // Clean up all isolated stress-test data
    try {
      await runInTransaction(async () => {
        if (testStationId) {
          await dbRun(`DELETE FROM stations WHERE id = ?`, testStationId);
        }
        if (testUserIds.length > 0) {
          for (const uid of testUserIds) {
            await dbRun(`DELETE FROM users WHERE id = ?`, uid);
          }
        }
        await dbRun(`DELETE FROM idempotency_keys WHERE \`key\` LIKE ?`, `${tag}%`);
      });
    } catch {
      // ignore cleanup error
    }
  }
});

// ---------------------------------------------------------------------------
// Database Auto-Init, Background Cron Loop & Frontend Mounting
// ---------------------------------------------------------------------------

async function startServer() {
  await initDatabase();

  let schedulerRunning = false;
  setInterval(async () => {
    if (schedulerRunning) return;
    schedulerRunning = true;
    try {
      await runSchedulerCycle();
    } catch (err) {
      console.error('Scheduler cycle failed:', err);
    } finally {
      schedulerRunning = false;
    }
  }, 30_000);

  const PORT = Number(process.env.PORT) || 3000;
  const distDir = path.resolve(process.cwd(), 'dist');

  if (process.env.NODE_ENV === 'production' && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    const info = dbInfo();
    console.log(`Dawrak server running on http://0.0.0.0:${PORT} (DB: ${info.engine})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
