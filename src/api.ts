import type { BookingDetail, QueuedStaffAction } from './types';

let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idemp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    idempotencyKey?: string;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (memoryAuthToken) {
    headers.Authorization = `Bearer ${memoryAuthToken}`;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof data.code === 'string' ? data.code : 'REQUEST_FAILED',
      typeof data.message === 'string' ? data.message : 'تعذر الاتصال بالسيرفر.'
    );
  }
  return data as T;
}

const OFFLINE_BOOKING_KEY = 'dawrak_offline_booking_receipt_v1';
const STAFF_QUEUE_KEY = 'dawrak_staff_offline_queue_v1';

export function saveOfflineBookingReceipt(booking: BookingDetail | null): void {
  try {
    if (!booking) {
      localStorage.removeItem(OFFLINE_BOOKING_KEY);
      return;
    }
    localStorage.setItem(
      OFFLINE_BOOKING_KEY,
      JSON.stringify({ savedAt: new Date().toISOString(), booking })
    );
  } catch {
    // ignore storage errors
  }
}

export function loadOfflineBookingReceipt(): { savedAt: string; booking: BookingDetail } | null {
  try {
    const raw = localStorage.getItem(OFFLINE_BOOKING_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as { savedAt: string; booking: BookingDetail };
  } catch {
    return null;
  }
}

export function loadStaffOfflineQueue(): QueuedStaffAction[] {
  try {
    const raw = localStorage.getItem(STAFF_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStaffOfflineQueue(queue: QueuedStaffAction[]): void {
  try {
    localStorage.setItem(STAFF_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore
  }
}
