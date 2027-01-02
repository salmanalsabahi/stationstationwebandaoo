import crypto from 'node:crypto';
import {
  dbAll,
  dbGet,
  dbRun,
  isMysql,
  createNotification,
  getSettingNumber,
  runInTransaction,
  writeAuditLog,
} from './db.ts';
import { signQrPayload, type AuthUser } from './auth.ts';

export class DomainError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface AllocationPreviewInput {
  fuelType: 'petrol' | 'diesel';
  totalLiters: number;
  carSharePercent: number;
  maxLitersCar: number;
  maxLitersMotorcycle: number;
  pumpsCar: number;
  pumpsMotorcycle: number;
  avgMinutesCar: number;
  avgMinutesMotorcycle: number;
  batchDurationMinutes: number;
  safetyCapPerBatch: number;
  startsAt: string;
  endsAt: string;
}

export interface LanePlan {
  liters: number;
  totalVehicles: number;
  batchCapacity: number;
  batchCount: number;
  batches: Array<{
    batchNumber: number;
    scheduledAt: string;
    capacity: number;
  }>;
}

export interface AllocationPreviewResult {
  car: LanePlan;
  motorcycle: LanePlan;
  emergency: {
    percent: number;
    reserveLiters: number;
    estimatedVehicles: number;
  };
  totalBatches: number;
  peakAtStationEstimate: number;
}

export function normalizePlate(raw: string): string {
  return raw
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[\u0640\u200B-\u200F\uFEFF]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

export async function getPlateCooldownEndMs(
  plateNumber: string,
  vehicleCooldownUntil?: string | null
): Promise<number | null> {
  const cleanPlate = normalizePlate(plateNumber);
  const rawTrimmed = plateNumber.trim();
  const cooldownHours = Math.max(0, await getSettingNumber('cooldown_hours', 72));
  const nowMs = Date.now();

  let maxCooldownMs = 0;
  if (vehicleCooldownUntil) {
    const parsed = new Date(vehicleCooldownUntil).getTime();
    if (Number.isFinite(parsed) && parsed > maxCooldownMs) {
      maxCooldownMs = parsed;
    }
  }

  if (cooldownHours > 0) {
    const lastFueling = await dbGet<{ fueled_at: string }>(
      `SELECT fueled_at FROM fueling_records
       WHERE plate_number = ? OR plate_number = ?
       ORDER BY id DESC
       LIMIT 1`,
      cleanPlate,
      rawTrimmed
    );
    if (lastFueling?.fueled_at) {
      const fueledMs = new Date(lastFueling.fueled_at).getTime();
      if (Number.isFinite(fueledMs)) {
        const recordCooldownMs = fueledMs + cooldownHours * 60 * 60 * 1000;
        if (recordCooldownMs > maxCooldownMs) {
          maxCooldownMs = recordCooldownMs;
        }
      }
    }
  }

  return maxCooldownMs > nowMs ? maxCooldownMs : null;
}

export async function calculateAllocationPlan(input: AllocationPreviewInput): Promise<AllocationPreviewResult> {
  const startMs = new Date(input.startsAt).getTime();
  const endMs = new Date(input.endsAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new DomainError(400, 'INVALID_TIME_WINDOW', 'وقت انتهاء الحصة يجب أن يكون بعد وقت البدء.');
  }

  const emergencyPercent = Math.min(20, Math.max(0, await getSettingNumber('emergency_priority_percent', 5)));
  const emergencyReserveLiters = Math.floor((input.totalLiters * emergencyPercent) / 100);
  const regularLiters = Math.max(0, input.totalLiters - emergencyReserveLiters);

  const carLiters = Math.floor((regularLiters * input.carSharePercent) / 100);
  const motoLiters = regularLiters - carLiters;

  const totalCars = Math.floor(carLiters / Math.max(1, input.maxLitersCar));
  const totalMotos = Math.floor(motoLiters / Math.max(1, input.maxLitersMotorcycle));

  const carRawCap = Math.max(1, input.pumpsCar * Math.floor(input.batchDurationMinutes / Math.max(1, input.avgMinutesCar)));
  const motoRawCap = Math.max(
    1,
    input.pumpsMotorcycle * Math.floor(input.batchDurationMinutes / Math.max(1, input.avgMinutesMotorcycle))
  );

  const carBatchCap = Math.min(input.safetyCapPerBatch, carRawCap);
  const motoBatchCap = Math.min(input.safetyCapPerBatch, motoRawCap);

  const buildLaneBatches = (total: number, cap: number) => {
    const list: Array<{ batchNumber: number; scheduledAt: string; capacity: number }> = [];
    let remaining = total;
    let index = 1;
    while (remaining > 0) {
      const scheduledMs = startMs + (index - 1) * input.batchDurationMinutes * 60 * 1000;
      const batchCap = Math.min(cap, remaining);
      list.push({
        batchNumber: index,
        scheduledAt: new Date(scheduledMs).toISOString(),
        capacity: batchCap,
      });
      remaining -= batchCap;
      index += 1;
    }
    return list;
  };

  const carBatches = buildLaneBatches(totalCars, carBatchCap);
  const motoBatches = buildLaneBatches(totalMotos, motoBatchCap);

  return {
    car: {
      liters: carLiters,
      totalVehicles: totalCars,
      batchCapacity: carBatchCap,
      batchCount: carBatches.length,
      batches: carBatches,
    },
    motorcycle: {
      liters: motoLiters,
      totalVehicles: totalMotos,
      batchCapacity: motoBatchCap,
      batchCount: motoBatches.length,
      batches: motoBatches,
    },
    emergency: {
      percent: emergencyPercent,
      reserveLiters: emergencyReserveLiters,
      estimatedVehicles: Math.floor(emergencyReserveLiters / Math.max(1, input.maxLitersCar)),
    },
    totalBatches: carBatches.length + motoBatches.length,
    peakAtStationEstimate: Math.min(totalCars + totalMotos, carBatchCap + motoBatchCap),
  };
}

export async function createFuelAllocation(
  actor: AuthUser,
  stationId: number,
  input: AllocationPreviewInput
) {
  const plan = await calculateAllocationPlan(input);
  if (plan.totalBatches === 0) {
    throw new DomainError(400, 'EMPTY_ALLOCATION', 'الكمية المدخلة لا تكفي لفتح دفعة واحدة على الأقل.');
  }

  return runInTransaction(async () => {
    const station = await dbGet<{ id: number; name: string; status: string }>(
      `SELECT id, name, status FROM stations WHERE id = ?`,
      stationId
    );

    if (!station) {
      throw new DomainError(404, 'STATION_NOT_FOUND', 'المحطة غير موجودة.');
    }
    if (station.status !== 'active') {
      throw new DomainError(400, 'STATION_NOT_ACTIVE', 'المحطة غير معتمدة أو موقوفة حالياً.');
    }

    const existingOpen = await dbGet<{ id: number }>(
      `SELECT id FROM fuel_allocations
       WHERE station_id = ? AND fuel_type = ? AND status IN ('open', 'paused', 'emergency_stopped')`,
      stationId,
      input.fuelType
    );

    if (existingOpen) {
      throw new DomainError(
        409,
        'ALLOCATION_EXISTS',
        'توجد حصة مفتوحة أو معلقة حالياً لنفس نوع الوقود في هذه المحطة. أغلقها أولاً.'
      );
    }

    const nowIso = new Date().toISOString();
    const allocResult = await dbRun(
      `INSERT INTO fuel_allocations (
        station_id, fuel_type, total_liters, remaining_liters, starts_at, ends_at,
        status, car_share_percent, max_liters_car, max_liters_motorcycle,
        pumps_car, pumps_motorcycle, avg_minutes_car, avg_minutes_motorcycle,
        batch_duration_minutes, safety_cap_per_batch,
        emergency_percent, emergency_reserve_liters, emergency_used_liters,
        created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      stationId,
      input.fuelType,
      input.totalLiters,
      input.totalLiters,
      new Date(input.startsAt).toISOString(),
      new Date(input.endsAt).toISOString(),
      input.carSharePercent,
      input.maxLitersCar,
      input.maxLitersMotorcycle,
      input.pumpsCar,
      input.pumpsMotorcycle,
      input.avgMinutesCar,
      input.avgMinutesMotorcycle,
      input.batchDurationMinutes,
      input.safetyCapPerBatch,
      plan.emergency.percent,
      plan.emergency.reserveLiters,
      actor.id,
      nowIso
    );

    const allocationId = Number(allocResult.lastInsertRowid);
    const batchSql = `
      INSERT INTO batches (allocation_id, vehicle_type, batch_number, scheduled_at, capacity, booked_count, status)
      VALUES (?, ?, ?, ?, ?, 0, 'open_for_booking')
    `;

    for (const b of plan.car.batches) {
      await dbRun(batchSql, allocationId, 'car', b.batchNumber, b.scheduledAt, b.capacity);
    }
    for (const b of plan.motorcycle.batches) {
      await dbRun(batchSql, allocationId, 'motorcycle', b.batchNumber, b.scheduledAt, b.capacity);
    }

    await writeAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'OPEN_ALLOCATION',
      entity: 'fuel_allocation',
      entityId: allocationId,
      details: `فتح حصة ${input.fuelType === 'petrol' ? 'بترول' : 'ديزل'} (${input.totalLiters} لتر) — ${plan.totalBatches} دفعة`,
    });

    return { allocationId, plan };
  });
}

async function checkIdempotency(userId: number, key: string | undefined, endpoint: string) {
  if (!key) return null;
  const existing = await dbGet<{ response_status: number; response_body: string }>(
    `SELECT response_status, response_body FROM idempotency_keys WHERE \`key\` = ? AND user_id = ? AND endpoint = ?`,
    key,
    userId,
    endpoint
  );
  if (!existing) return null;
  return {
    status: existing.response_status,
    body: JSON.parse(existing.response_body),
  };
}

async function saveIdempotency(
  userId: number,
  key: string | undefined,
  endpoint: string,
  status: number,
  body: unknown
): Promise<void> {
  if (!key) return;
  const sql = isMysql
    ? `INSERT IGNORE INTO idempotency_keys (\`key\`, user_id, endpoint, response_status, response_body, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    : `INSERT OR IGNORE INTO idempotency_keys (\`key\`, user_id, endpoint, response_status, response_body, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`;
  await dbRun(sql, key, userId, endpoint, status, JSON.stringify(body), new Date().toISOString());
}

export async function createDriverBooking(params: {
  user: AuthUser;
  stationId: number;
  vehicleId: number;
  idempotencyKey?: string;
}) {
  const endpoint = 'POST /api/v1/bookings';
  const cached = await checkIdempotency(params.user.id, params.idempotencyKey, endpoint);
  if (cached) return cached;

  const forUpdate = isMysql ? ' FOR UPDATE' : '';

  return runInTransaction(async () => {
    const cachedInside = await checkIdempotency(params.user.id, params.idempotencyKey, endpoint);
    if (cachedInside) return cachedInside;

    const nowIso = new Date().toISOString();
    const freshUser = await dbGet<{ id: number; name: string; status: string; restricted_until: string | null }>(
      `SELECT id, name, status, restricted_until FROM users WHERE id = ?`,
      params.user.id
    );

    if (!freshUser || freshUser.status === 'suspended') {
      throw new DomainError(403, 'USER_SUSPENDED', 'الحساب موقوف حالياً.');
    }
    if (freshUser.restricted_until && new Date(freshUser.restricted_until).getTime() > Date.now()) {
      throw new DomainError(
        403,
        'USER_RESTRICTED',
        `تم تقييد الحجز مؤقتاً بسبب تكرار الغياب حتى ${new Date(freshUser.restricted_until).toLocaleString('ar-YE')}.`
      );
    }

    const vehicle = await dbGet<{
      id: number;
      user_id: number;
      type: 'car' | 'motorcycle';
      plate_number: string;
      fuel_type: 'petrol' | 'diesel';
      priority_flag: number;
      cooldown_until: string | null;
    }>(
      `SELECT id, user_id, type, plate_number, fuel_type, priority_flag, cooldown_until FROM vehicles WHERE id = ?`,
      params.vehicleId
    );

    if (!vehicle || vehicle.user_id !== params.user.id) {
      throw new DomainError(404, 'VEHICLE_NOT_FOUND', 'المركبة غير موجودة أو لا تتبع حسابك.');
    }

    const cooldownEndMs = await getPlateCooldownEndMs(vehicle.plate_number, vehicle.cooldown_until);
    if (cooldownEndMs) {
      const remainingHrs = Math.max(1, Math.ceil((cooldownEndMs - Date.now()) / (1000 * 60 * 60)));
      throw new DomainError(
        409,
        'VEHICLE_IN_COOLDOWN',
        `هذه اللوحة في فترة المنع بعد آخر تعبئة. متبقي تقريباً ${remainingHrs} ساعة قبل إمكانية الحجز مجدداً.`
      );
    }

    const activeBooking = await dbGet<{ id: number }>(
      `SELECT id FROM bookings
       WHERE (vehicle_id = ? OR user_id = ?) AND status IN ('waiting', 'waitlisted', 'called', 'arrived')
       LIMIT 1`,
      vehicle.id,
      params.user.id
    );

    if (activeBooking) {
      throw new DomainError(
        409,
        'ACTIVE_BOOKING_EXISTS',
        'يوجد حجز نشط بالفعل لحسابك أو لهذه اللوحة. لا يمكن امتلاك أكثر من حجز نشط واحد.'
      );
    }

    const station = await dbGet<{ id: number; name: string; status: string }>(
      `SELECT id, name, status FROM stations WHERE id = ?`,
      params.stationId
    );

    if (!station || station.status !== 'active') {
      throw new DomainError(400, 'STATION_UNAVAILABLE', 'المحطة غير متاحة للحجز حالياً.');
    }

    const allocation = await dbGet<{
      id: number;
      fuel_type: 'petrol' | 'diesel';
      remaining_liters: number;
      max_liters_car: number;
      max_liters_motorcycle: number;
      emergency_percent: number;
      emergency_reserve_liters: number;
      emergency_used_liters: number;
      status: string;
      ends_at: string;
    }>(
      `SELECT id, fuel_type, remaining_liters, max_liters_car, max_liters_motorcycle,
              emergency_percent, emergency_reserve_liters, emergency_used_liters, status, ends_at
       FROM fuel_allocations
       WHERE station_id = ? AND fuel_type = ? AND status = 'open'
       ORDER BY id DESC LIMIT 1${forUpdate}`,
      params.stationId,
      vehicle.fuel_type
    );

    if (!allocation) {
      throw new DomainError(
        404,
        'NO_OPEN_ALLOCATION',
        `لا توجد حصة مفتوحة حالياً لنوع الوقود (${vehicle.fuel_type === 'petrol' ? 'بترول' : 'ديزل'}) في هذه المحطة.`
      );
    }

    if (new Date(allocation.ends_at).getTime() <= Date.now() || allocation.remaining_liters <= 0) {
      throw new DomainError(409, 'ALLOCATION_ENDED', 'انتهت الحصة الحالية في هذه المحطة.');
    }

    const qrToken = `DWK-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const manualCode = String(crypto.randomInt(100000, 999999));
    const qrSignature = signQrPayload(qrToken, vehicle.plate_number, manualCode);

    // Verified Emergency Priority (5% declared reserve)
    if (vehicle.priority_flag === 1 && allocation.emergency_reserve_liters > 0) {
      const vehicleCap = vehicle.type === 'car' ? allocation.max_liters_car : allocation.max_liters_motorcycle;
      const pendingReserveRow = await dbGet<{ pending_liters: number }>(
        `SELECT COALESCE(SUM(CASE WHEN v.type = 'car' THEN ? ELSE ? END), 0) as pending_liters
         FROM bookings bk
         JOIN vehicles v ON v.id = bk.vehicle_id
         WHERE bk.allocation_id = ? AND bk.is_emergency_priority = 1 AND bk.status IN ('called', 'arrived')`,
        allocation.max_liters_car,
        allocation.max_liters_motorcycle,
        allocation.id
      );

      const committedEmergencyLiters =
        Number(allocation.emergency_used_liters) + Number(pendingReserveRow?.pending_liters ?? 0);
      if (committedEmergencyLiters + vehicleCap <= allocation.emergency_reserve_liters) {
        const currentBatch = await dbGet<{ id: number; batch_number: number }>(
          `SELECT id, batch_number FROM batches
           WHERE allocation_id = ? AND vehicle_type = ? AND status != 'closed' AND status != 'frozen'
           ORDER BY batch_number ASC LIMIT 1`,
          allocation.id,
          vehicle.type
        );

        const queueCountRow = await dbGet<{ cnt: number }>(
          `SELECT COUNT(*) as cnt FROM bookings WHERE allocation_id = ?`,
          allocation.id
        );
        const queueNumber = Number(queueCountRow?.cnt ?? 0) + 1;

        const insertRes = await dbRun(
          `INSERT INTO bookings (
            user_id, vehicle_id, station_id, allocation_id, batch_id,
            queue_number, status, qr_token, manual_code, qr_signature, called_at, is_emergency_priority, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'called', ?, ?, ?, ?, 1, ?)`,
          params.user.id,
          vehicle.id,
          station.id,
          allocation.id,
          currentBatch?.id ?? null,
          queueNumber,
          qrToken,
          manualCode,
          qrSignature,
          nowIso,
          nowIso
        );

        const bookingId = Number(insertRes.lastInsertRowid);

        await createNotification({
          userId: params.user.id,
          type: 'emergency_priority_called',
          title: 'أولوية طوارئ موثقة — تحرك الآن',
          body: `تم تخصيص دور فوري للمركبة ${vehicle.plate_number} ضمن حصة الطوارئ المعلنة (${allocation.emergency_percent}%) في ${station.name}.`,
          relatedBookingId: bookingId,
        });

        await writeAuditLog({
          actorId: params.user.id,
          actorName: params.user.name,
          actorRole: params.user.role,
          action: 'CREATE_EMERGENCY_BOOKING',
          entity: 'booking',
          entityId: bookingId,
          details: `حجز أولوية طوارئ موثقة (حصة ${allocation.emergency_percent}%) للوحة ${vehicle.plate_number} في ${station.name}`,
        });

        const responseBody = {
          ok: true,
          message: `تم تثبيت الحجز ضمن حصة الطوارئ الموثقة (${allocation.emergency_percent}%). يمكنك التحرك للمحطة الآن.`,
          booking: await getBookingDetailById(bookingId),
        };
        await saveIdempotency(params.user.id, params.idempotencyKey, endpoint, 201, responseBody);
        return { status: 201, body: responseBody };
      }
    }

    const availableBatch = await dbGet<{
      id: number;
      batch_number: number;
      scheduled_at: string;
      capacity: number;
      booked_count: number;
    }>(
      `SELECT id, batch_number, scheduled_at, capacity, booked_count
       FROM batches
       WHERE allocation_id = ? AND vehicle_type = ? AND status IN ('open_for_booking', 'scheduled') AND booked_count < capacity
       ORDER BY batch_number ASC
       LIMIT 1${forUpdate}`,
      allocation.id,
      vehicle.type
    );

    if (availableBatch) {
      const nextCount = Number(availableBatch.booked_count) + 1;
      const nextBatchStatus = nextCount >= availableBatch.capacity ? 'full' : 'open_for_booking';
      await dbRun(`UPDATE batches SET booked_count = ?, status = ? WHERE id = ?`, nextCount, nextBatchStatus, availableBatch.id);

      const queueCountRow = await dbGet<{ cnt: number }>(
        `SELECT COUNT(*) as cnt FROM bookings WHERE allocation_id = ?`,
        allocation.id
      );
      const queueNumber = Number(queueCountRow?.cnt ?? 0) + 1;

      const insertRes = await dbRun(
        `INSERT INTO bookings (
          user_id, vehicle_id, station_id, allocation_id, batch_id,
          queue_number, status, qr_token, manual_code, qr_signature, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?)`,
        params.user.id,
        vehicle.id,
        station.id,
        allocation.id,
        availableBatch.id,
        queueNumber,
        qrToken,
        manualCode,
        qrSignature,
        nowIso
      );

      const bookingId = Number(insertRes.lastInsertRowid);

      await createNotification({
        userId: params.user.id,
        type: 'booking_confirmed',
        title: 'شركة النفط اليمنية · تم تأكيد الحجز — لا تتحرك الآن',
        body: `تم تثبيت دورك رقم ${queueNumber} في ${station.name} (الدفعة ${availableBatch.batch_number}). انتظر بعيداً عن المحطة حتى تصلك رسالة «تحرك الآن».`,
        relatedBookingId: bookingId,
      });

      await writeAuditLog({
        actorId: params.user.id,
        actorName: params.user.name,
        actorRole: params.user.role,
        action: 'CREATE_BOOKING',
        entity: 'booking',
        entityId: bookingId,
        details: `حجز لوحة ${vehicle.plate_number} في ${station.name} — دفعة ${availableBatch.batch_number}`,
      });

      const responseBody = {
        ok: true,
        message: 'تم تثبيت حجزك بنجاح. لا تتحرك الآن وانتظر نداء دفعتك.',
        booking: await getBookingDetailById(bookingId),
      };
      await saveIdempotency(params.user.id, params.idempotencyKey, endpoint, 201, responseBody);
      return { status: 201, body: responseBody };
    }

    const waitlistEnabled = (await getSettingNumber('waitlist_enabled', 1)) === 1;
    const waitlistMax = await getSettingNumber('waitlist_max', 40);

    if (!waitlistEnabled) {
      throw new DomainError(409, 'BATCHES_FULL', 'اكتملت جميع الدفعات المتاحة في هذه الحصة.');
    }

    const currentWaitlistRow = await dbGet<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM waitlist_entries WHERE allocation_id = ? AND vehicle_type = ? AND status = 'active'`,
      allocation.id,
      vehicle.type
    );
    const currentWaitlistCount = Number(currentWaitlistRow?.cnt ?? 0);

    if (currentWaitlistCount >= waitlistMax) {
      throw new DomainError(409, 'WAITLIST_FULL', 'اكتملت الدفعات وقائمة الانتظار لهذه الحصة.');
    }

    const nextPosition = currentWaitlistCount + 1;
    const queueCountRow = await dbGet<{ cnt: number }>(
      `SELECT COUNT(*) as cnt FROM bookings WHERE allocation_id = ?`,
      allocation.id
    );
    const queueNumber = Number(queueCountRow?.cnt ?? 0) + 1;

    const insertRes = await dbRun(
      `INSERT INTO bookings (
        user_id, vehicle_id, station_id, allocation_id, batch_id,
        queue_number, status, qr_token, manual_code, qr_signature, created_at
      ) VALUES (?, ?, ?, ?, NULL, ?, 'waitlisted', ?, ?, ?, ?)`,
      params.user.id,
      vehicle.id,
      station.id,
      allocation.id,
      queueNumber,
      qrToken,
      manualCode,
      qrSignature,
      nowIso
    );

    const bookingId = Number(insertRes.lastInsertRowid);

    await dbRun(
      `INSERT INTO waitlist_entries (booking_id, allocation_id, vehicle_type, position, status, created_at)
       VALUES (?, ?, ?, ?, 'active', ?)`,
      bookingId,
      allocation.id,
      vehicle.type,
      nextPosition,
      nowIso
    );

    await createNotification({
      userId: params.user.id,
      type: 'waitlisted',
      title: 'تم إدراجك في قائمة الانتظار',
      body: `الدفعات مكتملة حالياً في ${station.name}. ترتيبك في قائمة الانتظار: ${nextPosition}. ستُرقّى تلقائياً إذا تحرر مقعد.`,
      relatedBookingId: bookingId,
    });

    await writeAuditLog({
      actorId: params.user.id,
      actorName: params.user.name,
      actorRole: params.user.role,
      action: 'CREATE_WAITLIST_BOOKING',
      entity: 'booking',
      entityId: bookingId,
      details: `إدراج لوحة ${vehicle.plate_number} في قائمة الانتظار #${nextPosition} — ${station.name}`,
    });

    const responseBody = {
      ok: true,
      message: `الدفعات مكتملة، تم تسجيلك في قائمة الانتظار (المركز ${nextPosition}).`,
      booking: await getBookingDetailById(bookingId),
    };
    await saveIdempotency(params.user.id, params.idempotencyKey, endpoint, 201, responseBody);
    return { status: 201, body: responseBody };
  });
}

export async function promoteNextWaitlistEntry(batchId: number): Promise<void> {
  const forUpdate = isMysql ? ' FOR UPDATE' : '';
  const batch = await dbGet<{
    id: number;
    allocation_id: number;
    vehicle_type: 'car' | 'motorcycle';
    batch_number: number;
    scheduled_at: string;
    capacity: number;
    booked_count: number;
    status: string;
    grace_ends_at: string | null;
    alloc_status: string;
    station_name: string;
  }>(
    `SELECT b.id, b.allocation_id, b.vehicle_type, b.batch_number, b.scheduled_at, b.capacity, b.booked_count, b.status, b.grace_ends_at,
            fa.status as alloc_status, s.name as station_name
     FROM batches b
     JOIN fuel_allocations fa ON fa.id = b.allocation_id
     JOIN stations s ON s.id = fa.station_id
     WHERE b.id = ?${forUpdate}`,
    batchId
  );

  if (!batch || batch.alloc_status !== 'open') return;
  if (batch.status === 'closed' || batch.status === 'frozen') return;

  // PDF rule: if batch is already called and less than 5 minutes remain in grace period, keep seat empty
  if (batch.status === 'called' || batch.status === 'receiving') {
    if (!batch.grace_ends_at) return;
    const msRemaining = new Date(batch.grace_ends_at).getTime() - Date.now();
    if (msRemaining < 5 * 60 * 1000) {
      return;
    }
  }

  const nextEntry = await dbGet<{ entry_id: number; booking_id: number; user_id: number; queue_number: number }>(
    `SELECT we.id as entry_id, we.booking_id, bk.user_id, bk.queue_number
     FROM waitlist_entries we
     JOIN bookings bk ON bk.id = we.booking_id
     WHERE we.allocation_id = ? AND we.vehicle_type = ? AND we.status = 'active' AND bk.status = 'waitlisted'
     ORDER BY we.position ASC
     LIMIT 1${forUpdate}`,
    batch.allocation_id,
    batch.vehicle_type
  );

  if (!nextEntry) {
    const newCount = Math.max(0, Number(batch.booked_count) - 1);
    const nextStatus = batch.status === 'full' ? 'open_for_booking' : batch.status;
    await dbRun(`UPDATE batches SET booked_count = ?, status = ? WHERE id = ?`, newCount, nextStatus, batch.id);
    return;
  }

  const targetBookingStatus = batch.status === 'called' || batch.status === 'receiving' ? 'called' : 'waiting';
  const calledAt = targetBookingStatus === 'called' ? new Date().toISOString() : null;

  await dbRun(`UPDATE waitlist_entries SET status = 'promoted' WHERE id = ?`, nextEntry.entry_id);
  await dbRun(
    `UPDATE bookings SET batch_id = ?, status = ?, called_at = COALESCE(?, called_at) WHERE id = ?`,
    batch.id,
    targetBookingStatus,
    calledAt,
    nextEntry.booking_id
  );

  await createNotification({
    userId: nextEntry.user_id,
    type: targetBookingStatus === 'called' ? 'batch_called' : 'waitlist_promoted',
    title: targetBookingStatus === 'called' ? 'تمت ترقيتك ونداء دفعتك — تحرك الآن' : 'تمت ترقيتك من قائمة الانتظار',
    body:
      targetBookingStatus === 'called'
        ? `تحرر مقعد في الدفعة ${batch.batch_number} بمحطة ${batch.station_name}، والدفعة مُنادية الآن. تحرك إلى المحطة فوراً.`
        : `تحرر مقعد وتم تثبيت حجزك في الدفعة ${batch.batch_number} بمحطة ${batch.station_name}. انتظر حتى يصلك نداء «تحرك الآن».`,
    relatedBookingId: nextEntry.booking_id,
  });

  await writeAuditLog({
    actorId: null,
    actorName: 'النظام التلقائي',
    actorRole: 'system',
    action: 'PROMOTE_WAITLIST',
    entity: 'booking',
    entityId: nextEntry.booking_id,
    details: `ترقية الحجز #${nextEntry.booking_id} إلى الدفعة ${batch.batch_number}`,
  });
}

export async function cancelDriverBooking(user: AuthUser, bookingId: number) {
  return runInTransaction(async () => {
    const booking = await dbGet<{ id: number; user_id: number; batch_id: number | null; status: string }>(
      `SELECT id, user_id, batch_id, status FROM bookings WHERE id = ?`,
      bookingId
    );

    if (!booking || booking.user_id !== user.id) {
      throw new DomainError(404, 'BOOKING_NOT_FOUND', 'الحجز غير موجود.');
    }
    if (!['waiting', 'waitlisted', 'called'].includes(booking.status)) {
      throw new DomainError(409, 'CANNOT_CANCEL', 'لا يمكن إلغاء هذا الحجز في حالته الحالية.');
    }

    await dbRun(`UPDATE bookings SET status = 'cancelled', cancel_reason = 'إلغاء من السائق' WHERE id = ?`, booking.id);

    if (booking.status === 'waitlisted') {
      await dbRun(`UPDATE waitlist_entries SET status = 'cancelled' WHERE booking_id = ?`, booking.id);
    } else if (booking.batch_id) {
      await promoteNextWaitlistEntry(booking.batch_id);
    }

    await createNotification({
      userId: user.id,
      type: 'booking_cancelled',
      title: 'تم إلغاء الحجز',
      body: 'تم إلغاء حجزك وتحرير المقعد دون أي مخالفة.',
      relatedBookingId: booking.id,
    });

    await writeAuditLog({
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: 'CANCEL_BOOKING',
      entity: 'booking',
      entityId: booking.id,
      details: 'إلغاء طوعي من السائق',
    });

    return { ok: true, message: 'تم إلغاء الحجز بنجاح وتحرير المقعد.' };
  });
}

export async function assertStaffBelongsToStation(user: AuthUser, stationId: number): Promise<void> {
  if (user.role === 'admin') return;
  const link = await dbGet<{ id: number }>(
    `SELECT id FROM station_staff WHERE user_id = ? AND station_id = ?`,
    user.id,
    stationId
  );
  if (!link) {
    throw new DomainError(403, 'STATION_MISMATCH', 'هذا الإجراء خاص بمحطة أخرى لا تتبع صلاحياتك.');
  }
}

export async function callBatch(actor: AuthUser, batchId: number) {
  return runInTransaction(async () => {
    const batch = await dbGet<{
      id: number;
      allocation_id: number;
      vehicle_type: 'car' | 'motorcycle';
      batch_number: number;
      status: string;
      station_id: number;
      alloc_status: string;
      station_name: string;
    }>(
      `SELECT b.*, fa.station_id, fa.status as alloc_status, s.name as station_name
       FROM batches b
       JOIN fuel_allocations fa ON fa.id = b.allocation_id
       JOIN stations s ON s.id = fa.station_id
       WHERE b.id = ?`,
      batchId
    );

    if (!batch) {
      throw new DomainError(404, 'BATCH_NOT_FOUND', 'الدفعة غير موجودة.');
    }
    if ((actor.role as string) !== 'system') {
      await assertStaffBelongsToStation(actor, batch.station_id);
    }

    if (batch.alloc_status !== 'open') {
      throw new DomainError(409, 'ALLOCATION_NOT_OPEN', 'لا يمكن نداء دفعة والحصة موقوفة أو مغلقة.');
    }

    if (['called', 'receiving', 'closed'].includes(batch.status)) {
      throw new DomainError(409, 'BATCH_ALREADY_CALLED', 'تم نداء هذه الدفعة أو إغلاقها مسبقاً.');
    }

    const graceMinutes = await getSettingNumber('grace_period_minutes', 20);
    const nowIso = new Date().toISOString();
    const graceEndsIso = new Date(Date.now() + graceMinutes * 60 * 1000).toISOString();

    await dbRun(
      `UPDATE batches SET status = 'called', called_at = ?, grace_ends_at = ? WHERE id = ?`,
      nowIso,
      graceEndsIso,
      batch.id
    );

    const waitingBookings = await dbAll<{ id: number; user_id: number }>(
      `SELECT id, user_id FROM bookings WHERE batch_id = ? AND status = 'waiting'`,
      batch.id
    );

    await dbRun(
      `UPDATE bookings SET status = 'called', called_at = ? WHERE batch_id = ? AND status = 'waiting'`,
      nowIso,
      batch.id
    );

    for (const bk of waitingBookings) {
      await createNotification({
        userId: bk.user_id,
        type: 'batch_called',
        title: 'تحرك الآن — حان دور دفعتك',
        body: `تم نداء الدفعة ${batch.batch_number} في ${batch.station_name}. لديك ${graceMinutes} دقيقة للوصول قبل فقدان الدور.`,
        relatedBookingId: bk.id,
      });
    }

    await writeAuditLog({
      actorId: actor.id || null,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'CALL_BATCH',
      entity: 'batch',
      entityId: batch.id,
      details: `نداء الدفعة ${batch.batch_number} (${batch.vehicle_type === 'car' ? 'سيارات' : 'دراجات'}) — ${waitingBookings.length} سائق`,
    });

    return { ok: true, calledCount: waitingBookings.length, graceEndsAt: graceEndsIso };
  });
}

export async function setAllocationControlState(
  actor: AuthUser,
  allocationId: number,
  action: 'pause' | 'resume' | 'emergency_stop' | 'close',
  reason?: string
) {
  return runInTransaction(async () => {
    const alloc = await dbGet<{ id: number; station_id: number; status: string; station_name: string }>(
      `SELECT fa.*, s.name as station_name
       FROM fuel_allocations fa
       JOIN stations s ON s.id = fa.station_id
       WHERE fa.id = ?`,
      allocationId
    );

    if (!alloc) {
      throw new DomainError(404, 'ALLOCATION_NOT_FOUND', 'الحصة غير موجودة.');
    }

    await assertStaffBelongsToStation(actor, alloc.station_id);

    if (action === 'pause') {
      await dbRun(`UPDATE fuel_allocations SET status = 'paused' WHERE id = ?`, alloc.id);
      const affected = await dbAll<{ id: number; user_id: number }>(
        `SELECT id, user_id FROM bookings WHERE allocation_id = ? AND status IN ('waiting', 'waitlisted', 'called')`,
        alloc.id
      );
      for (const bk of affected) {
        await createNotification({
          userId: bk.user_id,
          type: 'station_paused',
          title: 'توقف مؤقت في المحطة',
          body: `تم إيقاف المناداة مؤقتاً في ${alloc.station_name}${reason ? `: ${reason}` : '.'} حجزك محفوظ وسيتم إشعارك عند الاستئناف.`,
          relatedBookingId: bk.id,
        });
      }
      await writeAuditLog({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'PAUSE_ALLOCATION',
        entity: 'fuel_allocation',
        entityId: alloc.id,
        details: reason || 'إيقاف مؤقت للمحطة',
      });
      return { ok: true, status: 'paused', message: 'تم الإيقاف المؤقت للحصة وإشعار المنتظرين.' };
    }

    if (action === 'emergency_stop') {
      await dbRun(`UPDATE fuel_allocations SET status = 'emergency_stopped' WHERE id = ?`, alloc.id);
      await dbRun(
        `UPDATE batches SET status = 'frozen' WHERE allocation_id = ? AND status IN ('open_for_booking', 'scheduled', 'full', 'called', 'receiving')`,
        alloc.id
      );

      const affected = await dbAll<{ id: number; user_id: number }>(
        `SELECT id, user_id FROM bookings WHERE allocation_id = ? AND status IN ('waiting', 'waitlisted', 'called')`,
        alloc.id
      );
      for (const bk of affected) {
        await createNotification({
          userId: bk.user_id,
          type: 'emergency_stop',
          title: 'إيقاف طارئ — لا تتحركوا',
          body: `إشعار عاجل من ${alloc.station_name}: تم تفعيل الإيقاف الطارئ. لا تتحرك نحو المحطة حتى إشعار رسمي بالاستئناف.${reason ? ` (${reason})` : ''}`,
          relatedBookingId: bk.id,
        });
      }

      await writeAuditLog({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'EMERGENCY_STOP',
        entity: 'fuel_allocation',
        entityId: alloc.id,
        details: reason || 'تفعيل زر الإيقاف الطارئ',
      });

      return { ok: true, status: 'emergency_stopped', message: 'تم تفعيل الإيقاف الطارئ وإرسال تنبيه فوري للجميع.' };
    }

    if (action === 'resume') {
      if (alloc.status === 'emergency_stopped' && actor.role === 'station_staff') {
        throw new DomainError(
          403,
          'REQUIRES_MANAGER_OR_ADMIN',
          'استئناف العمل بعد الإيقاف الطارئ يتطلب صلاحية مدير المحطة أو إدارة النظام.'
        );
      }
      await dbRun(`UPDATE fuel_allocations SET status = 'open' WHERE id = ?`, alloc.id);
      await dbRun(
        `UPDATE batches
         SET status = CASE WHEN booked_count >= capacity THEN 'full' ELSE 'open_for_booking' END
         WHERE allocation_id = ? AND status = 'frozen'`,
        alloc.id
      );

      const affected = await dbAll<{ id: number; user_id: number }>(
        `SELECT id, user_id FROM bookings WHERE allocation_id = ? AND status IN ('waiting', 'waitlisted', 'called')`,
        alloc.id
      );
      for (const bk of affected) {
        await createNotification({
          userId: bk.user_id,
          type: 'station_resumed',
          title: 'تم استئناف العمل في المحطة',
          body: `عادت ${alloc.station_name} للعمل حسب جدول الدفعات. راقب حالة حجزك قبل التحرك.`,
          relatedBookingId: bk.id,
        });
      }

      await writeAuditLog({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'RESUME_ALLOCATION',
        entity: 'fuel_allocation',
        entityId: alloc.id,
        details: reason || 'استئناف تشغيل الحصة',
      });
      return { ok: true, status: 'open', message: 'تم استئناف الحصة وإعادة فتح الدفعات المجمدة.' };
    }

    // close
    await dbRun(`UPDATE fuel_allocations SET status = 'closed' WHERE id = ?`, alloc.id);
    await dbRun(`UPDATE batches SET status = 'closed' WHERE allocation_id = ? AND status != 'closed'`, alloc.id);

    const remaining = await dbAll<{ id: number; user_id: number }>(
      `SELECT id, user_id FROM bookings WHERE allocation_id = ? AND status IN ('waiting', 'waitlisted', 'called')`,
      alloc.id
    );

    await dbRun(
      `UPDATE bookings SET status = 'expired', cancel_reason = 'انتهت الحصة أو أغلقتها المحطة'
       WHERE allocation_id = ? AND status IN ('waiting', 'waitlisted', 'called')`,
      alloc.id
    );
    await dbRun(`UPDATE waitlist_entries SET status = 'expired' WHERE allocation_id = ? AND status = 'active'`, alloc.id);

    for (const bk of remaining) {
      await createNotification({
        userId: bk.user_id,
        type: 'allocation_closed',
        title: 'انتهت الحصة الحالية',
        body: `أُغلقت الحصة في ${alloc.station_name}${reason ? ` (${reason})` : ''}. يمكنك الحجز في حصة جديدة عند توفرها.`,
        relatedBookingId: bk.id,
      });
    }

    await writeAuditLog({
      actorId: actor.id,
      actorName: actor.name,
      actorRole: actor.role,
      action: 'CLOSE_ALLOCATION',
      entity: 'fuel_allocation',
      entityId: alloc.id,
      details: reason || 'إغلاق الحصة',
    });

    return { ok: true, status: 'closed', message: 'تم إغلاق الحصة وإنهاء الحجوزات المتبقية.' };
  });
}

export async function verifyArrival(params: {
  actor: AuthUser;
  code: string;
  plateNumber: string;
}) {
  return runInTransaction(async () => {
    const cleanCode = params.code.trim().toUpperCase();
    const cleanPlate = normalizePlate(params.plateNumber);

    const booking = await dbGet<{
      id: number;
      station_id: number;
      batch_id: number | null;
      status: string;
      plate_number: string;
      vehicle_cooldown_until: string | null;
      vehicle_type: 'car' | 'motorcycle';
      driver_name: string;
      driver_phone: string;
      batch_number: number | null;
      alloc_status: string;
    }>(
      `SELECT bk.*, v.plate_number, v.cooldown_until as vehicle_cooldown_until, v.type as vehicle_type,
              u.name as driver_name, u.phone as driver_phone,
              b.batch_number, fa.status as alloc_status
       FROM bookings bk
       JOIN vehicles v ON v.id = bk.vehicle_id
       JOIN users u ON u.id = bk.user_id
       LEFT JOIN batches b ON b.id = bk.batch_id
       JOIN fuel_allocations fa ON fa.id = bk.allocation_id
       WHERE bk.qr_token = ? OR bk.manual_code = ?
       LIMIT 1`,
      cleanCode,
      cleanCode
    );

    if (!booking) {
      throw new DomainError(404, 'CODE_NOT_FOUND', 'رمز QR أو الرمز اليدوي غير صحيح.');
    }

    await assertStaffBelongsToStation(params.actor, booking.station_id);

    if (booking.alloc_status !== 'open') {
      throw new DomainError(409, 'ALLOCATION_PAUSED', 'الحصة موقوفة أو مغلقة حالياً، لا يمكن استقبال مركبات.');
    }

    if (normalizePlate(booking.plate_number) !== cleanPlate) {
      await writeAuditLog({
        actorId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'PLATE_MISMATCH_BLOCKED',
        entity: 'booking',
        entityId: booking.id,
        details: `محاولة مطابقة بلوحة غير مطابقة (${cleanPlate} مقابل ${booking.plate_number})`,
      });
      throw new DomainError(
        400,
        'PLATE_MISMATCH',
        `رقم اللوحة المدخل لا يطابق اللوحة المسجلة في الحجز (${booking.plate_number}). الحجز غير قابل للتحويل.`
      );
    }

    const activeCooldownMs = await getPlateCooldownEndMs(booking.plate_number, booking.vehicle_cooldown_until);
    if (activeCooldownMs) {
      const remainingHrs = Math.max(1, Math.ceil((activeCooldownMs - Date.now()) / (1000 * 60 * 60)));
      throw new DomainError(
        409,
        'VEHICLE_IN_COOLDOWN',
        `هذه اللوحة في فترة المنع بعد تعبئة حديثة. متبقي تقريباً ${remainingHrs} ساعة قبل إمكانية التعبئة مجدداً.`
      );
    }

    if (booking.status === 'arrived') {
      return {
        ok: true,
        message: 'تم تأكيد وصول هذه المركبة مسبقاً وهي جاهزة للتعبئة.',
        booking: await getBookingDetailById(booking.id),
      };
    }

    if (booking.status !== 'called') {
      throw new DomainError(
        409,
        'INVALID_BOOKING_STATE',
        booking.status === 'waiting'
          ? 'لم يحن نداء دفعة هذا السائق بعد.'
          : `لا يمكن قبول الحجز لأن حالته الحالية: ${booking.status}.`
      );
    }

    const nowIso = new Date().toISOString();
    await dbRun(`UPDATE bookings SET status = 'arrived', arrived_at = ? WHERE id = ?`, nowIso, booking.id);
    if (booking.batch_id) {
      await dbRun(`UPDATE batches SET status = 'receiving' WHERE id = ? AND status = 'called'`, booking.batch_id);
    }

    await writeAuditLog({
      actorId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'VERIFY_ARRIVAL',
      entity: 'booking',
      entityId: booking.id,
      details: `تحقق من وصول اللوحة ${booking.plate_number}`,
    });

    return {
      ok: true,
      message: 'تم التحقق من الرمز ومطابقة اللوحة بنجاح.',
      booking: await getBookingDetailById(booking.id),
    };
  });
}

export async function completeFueling(params: {
  actor: AuthUser;
  bookingId: number;
  liters: number;
  isManualException?: boolean;
  exceptionReason?: string;
  idempotencyKey?: string;
}) {
  const endpoint = `POST /api/v1/station/bookings/${params.bookingId}/fuel`;
  const cached = await checkIdempotency(params.actor.id, params.idempotencyKey, endpoint);
  if (cached) return cached;

  return runInTransaction(async () => {
    const cachedInside = await checkIdempotency(params.actor.id, params.idempotencyKey, endpoint);
    if (cachedInside) return cachedInside;

    const booking = await dbGet<{
      id: number;
      user_id: number;
      vehicle_id: number;
      station_id: number;
      allocation_id: number;
      status: string;
      is_emergency_priority: number;
      vehicle_type: 'car' | 'motorcycle';
      plate_number: string;
      max_liters_car: number;
      max_liters_motorcycle: number;
      remaining_liters: number;
      emergency_used_liters: number;
      station_name: string;
    }>(
      `SELECT bk.*, v.type as vehicle_type, v.plate_number, fa.max_liters_car, fa.max_liters_motorcycle,
              fa.remaining_liters, fa.emergency_used_liters, s.name as station_name
       FROM bookings bk
       JOIN vehicles v ON v.id = bk.vehicle_id
       JOIN fuel_allocations fa ON fa.id = bk.allocation_id
       JOIN stations s ON s.id = bk.station_id
       WHERE bk.id = ?`,
      params.bookingId
    );

    if (!booking) {
      throw new DomainError(404, 'BOOKING_NOT_FOUND', 'الحجز غير موجود.');
    }

    await assertStaffBelongsToStation(params.actor, booking.station_id);

    if (!['arrived', 'called'].includes(booking.status)) {
      throw new DomainError(409, 'NOT_READY_FOR_FUELING', 'يجب التحقق من وصول المركبة أولاً أو أن الحجز مكتمل مسبقاً.');
    }

    const cap = booking.vehicle_type === 'car' ? booking.max_liters_car : booking.max_liters_motorcycle;
    if (!Number.isFinite(params.liters) || params.liters <= 0) {
      throw new DomainError(400, 'INVALID_LITERS', 'يرجى إدخال كمية تعبئة صحيحة.');
    }
    if (params.liters > cap && (!params.isManualException || !params.exceptionReason?.trim())) {
      throw new DomainError(
        400,
        'EXCEEDS_MAX_LITERS',
        `الكمية تتجاوز السقف المسموح (${cap} لتر). التجاوز يتطلب تسجيل استثناء مع سبب مكتوب.`
      );
    }

    const nowIso = new Date().toISOString();
    const cooldownHours = await getSettingNumber('cooldown_hours', 72);
    const cooldownUntil = new Date(Date.now() + cooldownHours * 60 * 60 * 1000).toISOString();

    await dbRun(
      `UPDATE bookings SET status = 'completed', completed_at = ?, arrived_at = COALESCE(arrived_at, ?) WHERE id = ?`,
      nowIso,
      nowIso,
      booking.id
    );

    await dbRun(
      `INSERT INTO fueling_records (
        booking_id, allocation_id, station_id, station_staff_id, plate_number, liters, fueled_at,
        is_manual_exception, exception_reason, is_emergency_priority
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      booking.id,
      booking.allocation_id,
      booking.station_id,
      params.actor.id,
      booking.plate_number,
      params.liters,
      nowIso,
      params.isManualException ? 1 : 0,
      params.exceptionReason?.trim() || null,
      booking.is_emergency_priority ? 1 : 0
    );

    const newRemaining = Math.max(0, Number(booking.remaining_liters) - params.liters);
    const newEmergencyUsed = booking.is_emergency_priority
      ? Number(booking.emergency_used_liters) + params.liters
      : Number(booking.emergency_used_liters);

    await dbRun(
      `UPDATE fuel_allocations SET remaining_liters = ?, emergency_used_liters = ? WHERE id = ?`,
      newRemaining,
      newEmergencyUsed,
      booking.allocation_id
    );

    await dbRun(`UPDATE vehicles SET cooldown_until = ? WHERE id = ?`, cooldownUntil, booking.vehicle_id);

    await createNotification({
      userId: booking.user_id,
      type: 'fueling_completed',
      title: 'اكتملت التعبئة بنجاح',
      body: `تم تسجيل تعبئة ${params.liters} لتر للوحة ${booking.plate_number} في ${booking.station_name}. تبدأ فترة المنع لمدة ${cooldownHours} ساعة.`,
      relatedBookingId: booking.id,
    });

    await writeAuditLog({
      actorId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: params.isManualException ? 'FUELING_WITH_EXCEPTION' : 'COMPLETE_FUELING',
      entity: 'booking',
      entityId: booking.id,
      details: `تعبئة ${params.liters} لتر للوحة ${booking.plate_number}${params.exceptionReason ? ` — سبب الاستثناء: ${params.exceptionReason}` : ''}`,
    });

    const responseBody = {
      ok: true,
      message: `تم تأكيد تعبئة ${params.liters} لتر وإغلاق الحجز.`,
      booking: await getBookingDetailById(booking.id),
    };
    await saveIdempotency(params.actor.id, params.idempotencyKey, endpoint, 200, responseBody);
    return { status: 200, body: responseBody };
  });
}

export async function getBookingDetailById(bookingId: number) {
  return dbGet(
    `SELECT bk.id, bk.queue_number, bk.status, bk.qr_token, bk.manual_code, bk.qr_signature,
            bk.is_emergency_priority, bk.called_at, bk.arrived_at, bk.completed_at, bk.cancel_reason, bk.created_at,
            s.id as station_id, s.name as station_name, s.city as station_city, s.area as station_area, s.address as station_address,
            v.id as vehicle_id, v.type as vehicle_type, v.plate_number, v.fuel_type, v.priority_flag,
            b.id as batch_id, b.batch_number, b.scheduled_at, b.grace_ends_at, b.status as batch_status,
            fa.status as allocation_status, fa.max_liters_car, fa.max_liters_motorcycle, fa.emergency_percent,
            we.position as waitlist_position,
            fr.liters as fueled_liters
     FROM bookings bk
     JOIN stations s ON s.id = bk.station_id
     JOIN vehicles v ON v.id = bk.vehicle_id
     JOIN fuel_allocations fa ON fa.id = bk.allocation_id
     LEFT JOIN batches b ON b.id = bk.batch_id
     LEFT JOIN waitlist_entries we ON we.booking_id = bk.id AND we.status = 'active'
     LEFT JOIN fueling_records fr ON fr.booking_id = bk.id
     WHERE bk.id = ?`,
    bookingId
  );
}
