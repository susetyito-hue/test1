import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';

// Signing key stored in env or randomly generated per process memory
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24; // 24 jam

export type UserRole = 'admin' | 'viewer';

export interface SessionUser {
  id: number;
  username: string;
  nama: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  user?: SessionUser;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function signToken(user: SessionUser): string {
  const payload = {
    id: user.id,
    username: user.username,
    nama: user.nama,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): SessionUser | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!data || typeof data.exp !== 'number' || Date.now() > data.exp) return null;
    if (data.role !== 'admin' && data.role !== 'viewer') return null;
    return {
      id: Number(data.id),
      username: String(data.username),
      nama: String(data.nama),
      role: data.role,
    };
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
    return;
  }
  const token = header.slice(7).trim();
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Sesi Anda sudah berakhir. Silakan login kembali.' });
    return;
  }
  req.user = user;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Akses ini khusus untuk akun Admin.' });
    return;
  }
  next();
}

const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILS = 12;
const loginFailures = new Map<string, number[]>();

export function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const recent = (loginFailures.get(ip) || []).filter((ts) => ts >= now - LOGIN_WINDOW_MS);
  loginFailures.set(ip, recent);
  return recent.length < LOGIN_MAX_FAILS;
}

export function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const recent = (loginFailures.get(ip) || []).filter((ts) => ts >= now - LOGIN_WINDOW_MS);
  recent.push(now);
  loginFailures.set(ip, recent);
}

export function clearLoginFailures(ip: string): void {
  loginFailures.delete(ip);
}

