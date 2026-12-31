import { dbAll, dbGet, dbRun, createNotification, getSettingNumber, runInTransaction, writeAuditLog } from './db.ts';
import { callBatch, promoteNextWaitlistEntry } from './queueEngine.ts';
import type { AuthUser } from './auth.ts';

const SYSTEM_ACTOR: AuthUser = {
  id: 0,
  name: 'المجدول التلقائي',
  phone: 'system',
  role: 'admin',
  status: 'active',
  restricted_until: null,
  no_show_count: 0,
  station_id: null,
  station_name: null,
};

export interface SchedulerCycleStats {
  batchesCalled: number;
  noShowsMarked: number;
  allocationsClosed: number;
  cleanedRows: number;
}

export async function runSchedulerCycle(): Promise<SchedulerCycleStats> {
  const nowIso = new Date().toISOString();
  let batchesCalled = 0;
  let noShowsMarked = 0;
  let allocationsClosed = 0;
  let cleanedRows = 0;

  // 1. Call due batches in open allocations
  const dueBatches = await dbAll<{ id: number }>(
    `SELECT b.id
     FROM batches b
     JOIN fuel_allocations fa ON fa.id = b.allocation_id
     WHERE fa.status = 'open'
       AND b.status IN ('open_for_booking', 'scheduled', 'full')
       AND b.scheduled_at <= ?
     ORDER BY b.scheduled_at ASC`,
    nowIso
  );

  for (const row of dueBatches) {
    try {
      await callBatch(SYSTEM_ACTOR, row.id);
      batchesCalled += 1;
    } catch {
      // Ignore if batch already called or transitioned concurrently
    }
  }

  // 2. Mark no-shows for called bookings past grace_ends_at
  const expiredCalledBookings = await dbAll<{
    id: number;
    user_id: number;
    batch_id: number;
    no_show_count: number;
    station_name: string;
  }>(
    `SELECT bk.id, bk.user_id, bk.batch_id, u.no_show_count, s.name as station_name
     FROM bookings bk
     JOIN batches b ON b.id = bk.batch_id
     JOIN fuel_allocations fa ON fa.id = bk.allocation_id
     JOIN stations s ON s.id = bk.station_id
     JOIN users u ON u.id = bk.user_id
     WHERE fa.status = 'open'
       AND bk.status = 'called'
       AND b.grace_ends_at IS NOT NULL
       AND b.grace_ends_at <= ?`,
    nowIso
  );

  const noShowLimit = await getSettingNumber('no_show_limit', 3);

  for (const bk of expiredCalledBookings) {
    await runInTransaction(async () => {
      const current = await dbGet<{ status: string }>(`SELECT status FROM bookings WHERE id = ?`, bk.id);
      if (!current || current.status !== 'called') return;

      await dbRun(`UPDATE bookings SET status = 'no_show', cancel_reason = 'انتهاء مدة السماح دون حضور' WHERE id = ?`, bk.id);

      const nextNoShows = Number(bk.no_show_count) + 1;
      if (nextNoShows >= noShowLimit) {
        const restrictUntil = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
        await dbRun(
          `UPDATE users SET no_show_count = ?, status = 'restricted', restricted_until = ? WHERE id = ?`,
          nextNoShows,
          restrictUntil,
          bk.user_id
        );
      } else {
        await dbRun(`UPDATE users SET no_show_count = ? WHERE id = ?`, nextNoShows, bk.user_id);
      }

      await createNotification({
        userId: bk.user_id,
        type: 'no_show',
        title: 'فوات الدور بسبب انتهاء مدة السماح',
        body: `تم تسجيل غياب لحجزك في ${bk.station_name} لعدم الوصول ضمن مدة السماح.${
          nextNoShows >= noShowLimit ? ' تم تقييد الحجز مؤقتاً لمدة 72 ساعة بسبب تكرار الغياب.' : ''
        }`,
        relatedBookingId: bk.id,
      });

      await writeAuditLog({
        actorId: null,
        actorName: 'المجدول التلقائي',
        actorRole: 'system',
        action: 'MARK_NO_SHOW',
        entity: 'booking',
        entityId: bk.id,
        details: `تجاوز مدة السماح (${nextNoShows}/${noShowLimit})`,
      });

      await promoteNextWaitlistEntry(bk.batch_id);
      noShowsMarked += 1;
    });
  }

  // 3. Close finished batches whose grace period has ended
  await dbRun(
    `UPDATE batches SET status = 'closed'
     WHERE status IN ('called', 'receiving') AND grace_ends_at IS NOT NULL AND grace_ends_at <= ?
       AND NOT EXISTS (SELECT 1 FROM bookings bk WHERE bk.batch_id = batches.id AND bk.status IN ('called', 'arrived'))`,
    nowIso
  );

  // 4. Close allocations whose ends_at has passed
  const endedAllocs = await dbAll<{ id: number; station_name: string }>(
    `SELECT fa.id, s.name as station_name
     FROM fuel_allocations fa
     JOIN stations s ON s.id = fa.station_id
     WHERE fa.status IN ('open', 'paused') AND fa.ends_at <= ?`,
    nowIso
  );

  for (const alloc of endedAllocs) {
    await runInTransaction(async () => {
      await dbRun(`UPDATE fuel_allocations SET status = 'closed' WHERE id = ?`, alloc.id);
      await dbRun(`UPDATE batches SET status = 'closed' WHERE allocation_id = ?`, alloc.id);

      const pending = await dbAll<{ id: number; user_id: number }>(
        `SELECT id, user_id FROM bookings WHERE allocation_id = ? AND status IN ('waiting', 'waitlisted', 'called')`,
        alloc.id
      );

      await dbRun(
        `UPDATE bookings SET status = 'expired', cancel_reason = 'انتهاء ساعات عمل الحصة'
         WHERE allocation_id = ? AND status IN ('waiting', 'waitlisted', 'called')`,
        alloc.id
      );
      await dbRun(`UPDATE waitlist_entries SET status = 'expired' WHERE allocation_id = ? AND status = 'active'`, alloc.id);

      for (const bk of pending) {
        await createNotification({
          userId: bk.user_id,
          type: 'allocation_expired',
          title: 'انتهت ساعات الحصة',
          body: `انتهى وقت الحصة الحالية في ${alloc.station_name}. يمكنك الحجز عند فتح حصة قادمة.`,
          relatedBookingId: bk.id,
        });
      }

      allocationsClosed += 1;
    });
  }

  // 5. Cleanup expired sessions & old idempotency keys (> 24h)
  const delSessions = await dbRun(`DELETE FROM sessions WHERE expires_at <= ?`, nowIso);
  const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const delKeys = await dbRun(`DELETE FROM idempotency_keys WHERE created_at <= ?`, cutoff24h);
  cleanedRows = Number(delSessions.changes) + Number(delKeys.changes);

  return { batchesCalled, noShowsMarked, allocationsClosed, cleanedRows };
}
