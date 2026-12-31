import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { dbGet, dbRun } from './db.ts';

export type UserRole = 'driver' | 'station_staff' | 'station_manager' | 'admin' | 'support';

export interface AuthUser {
  id: number;
  name: string;
  phone: string;
  role: UserRole;
  status: 'active' | 'restricted' | 'suspended';
  restricted_until: string | null;
  no_show_count: number;
  station_id: number | null;
  station_name: string | null;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  authToken?: string;
}

const QR_SIGNING_SECRET = process.env.QR_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

const loginAttempts = new Map<string, { count: number; lockedUntil: number }>();

export function checkLoginRateLimit(phone: string): { allowed: boolean; retryAfterSec?: number } {
  const entry = loginAttempts.get(phone);
  if (!entry) return { allowed: true };
  if (entry.lockedUntil > Date.now()) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.lockedUntil - Date.now()) / 1000) };
  }
  return { allowed: true };
}

export function recordLoginFailure(phone: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(phone);
  if (!entry || entry.lockedUntil <= now) {
    const nextCount = (entry && entry.lockedUntil === 0 ? entry.count : 0) + 1;
    if (nextCount >= 5) {
      loginAttempts.set(phone, { count: nextCount, lockedUntil: now + 5 * 60 * 1000 });
    } else {
      loginAttempts.set(phone, { count: nextCount, lockedUntil: 0 });
    }
  }
}

export function clearLoginFailures(phone: string): void {
  loginAttempts.delete(phone);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(hashHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export async function createSession(userId: number): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await dbRun(
    `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    token,
    userId,
    expiresAt,
    nowIso
  );
  return token;
}

export async function revokeSession(token: string): Promise<void> {
  await dbRun(`DELETE FROM sessions WHERE token = ?`, token);
}

export async function revokeUserSessions(userId: number): Promise<void> {
  await dbRun(`DELETE FROM sessions WHERE user_id = ?`, userId);
}

export function signQrPayload(qrToken: string, plateNumber: string, manualCode: string): string {
  return crypto
    .createHmac('sha256', QR_SIGNING_SECRET)
    .update(`${qrToken}|${plateNumber}|${manualCode}`)
    .digest('hex')
    .slice(0, 24);
}

export function verifyQrSignature(qrToken: string, plateNumber: string, manualCode: string, signature: string): boolean {
  const expected = signQrPayload(qrToken, plateNumber, manualCode);
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(signature, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export async function loadUserWithStation(userId: number): Promise<AuthUser | null> {
  const userRow = await dbGet<Omit<AuthUser, 'station_id' | 'station_name'>>(
    `SELECT id, name, phone, role, status, restricted_until, no_show_count FROM users WHERE id = ?`,
    userId
  );

  if (!userRow) return null;

  const staffRow = await dbGet<{ station_id: number; station_name: string }>(
    `SELECT s.id as station_id, s.name as station_name
     FROM station_staff ss
     JOIN stations s ON s.id = ss.station_id
     WHERE ss.user_id = ?
     LIMIT 1`,
    userId
  );

  return {
    ...userRow,
    station_id: staffRow ? staffRow.station_id : null,
    station_name: staffRow ? staffRow.station_name : null,
  };
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', message: 'يرجى تسجيل الدخول للمتابعة.' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', message: 'رمز الجلسة غير صالح.' });
      return;
    }

    const sessionRow = await dbGet<{ user_id: number; expires_at: string }>(
      `SELECT user_id, expires_at FROM sessions WHERE token = ?`,
      token
    );

    if (!sessionRow) {
      res.status(401).json({ ok: false, code: 'SESSION_EXPIRED', message: 'انتهت الجلسة، يرجى تسجيل الدخول مجدداً.' });
      return;
    }

    if (new Date(sessionRow.expires_at).getTime() <= Date.now()) {
      await revokeSession(token);
      res.status(401).json({ ok: false, code: 'SESSION_EXPIRED', message: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول.' });
      return;
    }

    const user = await loadUserWithStation(sessionRow.user_id);
    if (!user || user.status === 'suspended') {
      await revokeSession(token);
      res.status(403).json({ ok: false, code: 'ACCOUNT_SUSPENDED', message: 'تم إيقاف هذا الحساب من قبل الإدارة.' });
      return;
    }

    req.user = user;
    req.authToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', message: 'يرجى تسجيل الدخول.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ ok: false, code: 'FORBIDDEN', message: 'ليس لديك صلاحية تنفيذ هذه العملية.' });
      return;
    }
    next();
  };
}
