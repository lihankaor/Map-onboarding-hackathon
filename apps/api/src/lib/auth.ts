/**
 * Xác thực POC. MM: tài khoản nội bộ (vai trò, chi nhánh lấy từ bảng staff, thay cho IAM ngân hàng).
 * MA: số điện thoại + mật khẩu, khóa sau 5 lần sai (NFR-03). Token ký HMAC, hết hạn sau 8 giờ.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { AppError, rule, type Actor, type StaffRole } from '@map/core';
import type { Deps } from './deps.js';

interface TokenBody { sub: string; kind: 'STAFF' | 'MA'; exp: number }

export function signToken(d: Deps, sub: string, kind: 'STAFF' | 'MA') {
  const body: TokenBody = { sub, kind, exp: d.clock.now().getTime() + 8 * 3_600_000 };
  const p = Buffer.from(JSON.stringify(body)).toString('base64url');
  const s = createHmac('sha256', d.config.tokenSecret).update(p).digest('base64url');
  return `${p}.${s}`;
}

export function verifyToken(d: Deps, token: string): TokenBody | null {
  const [p, s] = token.split('.');
  if (!p || !s) return null;
  const exp = createHmac('sha256', d.config.tokenSecret).update(p).digest('base64url');
  if (exp.length !== s.length || !timingSafeEqual(Buffer.from(exp), Buffer.from(s))) return null;
  const body = JSON.parse(Buffer.from(p, 'base64url').toString()) as TokenBody;
  if (body.exp < d.clock.now().getTime()) return null;
  return body;
}

export function hashPassword(pw: string) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pw, salt, 32).toString('hex')}`;
}
export function checkPassword(pw: string, stored: string) {
  const [salt, h] = stored.split(':');
  const x = scryptSync(pw, salt, 32);
  return timingSafeEqual(x, Buffer.from(h, 'hex'));
}

export const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

export function staffActor(d: Deps, id: string): Actor | null {
  const s = d.db.prepare('SELECT * FROM staff WHERE id = ? AND active = 1').get(id) as any;
  if (!s) return null;
  return { kind: 'STAFF', id: s.id, name: s.name, role: s.role as StaffRole, branch: s.branch ?? undefined, title: s.title ?? undefined, ...(d.config.demo ? { allBranches: true } : {}) };
}

export function maActor(d: Deps, phone: string): Actor | null {
  const u = d.db.prepare('SELECT * FROM ma_users WHERE phone = ?').get(phone) as any;
  if (!u) return null;
  // Vai trò trên merchant gán theo ngữ cảnh từng request; mặc định MA_ADMIN với hồ sơ của chính mình.
  return { kind: 'MA', id: u.phone, name: u.name, role: 'MA_ADMIN' };
}

export function maLogin(d: Deps, phone: string, password: string) {
  const u = d.db.prepare('SELECT * FROM ma_users WHERE phone = ?').get(phone) as any;
  if (!u) throw rule('MSG-A04');
  if (u.locked) throw new AppError(423, 'LOCKED', 'Tài khoản tạm khóa do nhập sai mật khẩu 5 lần. Dùng Quên mật khẩu để mở khóa.', 'MSG-A06');
  if (!u.password_hash || !checkPassword(password, u.password_hash)) {
    const n = u.fail_count + 1;
    d.db.prepare('UPDATE ma_users SET fail_count = ?, locked = ? WHERE phone = ?').run(n, n >= 5 ? 1 : 0, phone);
    if (n >= 5) throw new AppError(423, 'LOCKED', 'Tài khoản tạm khóa do nhập sai mật khẩu 5 lần. Dùng Quên mật khẩu để mở khóa.', 'MSG-A06');
    throw rule('MSG-A05', { n: 5 - n });
  }
  d.db.prepare('UPDATE ma_users SET fail_count = 0 WHERE phone = ?').run(phone);
  return { token: signToken(d, phone, 'MA'), user: { phone: u.phone, name: u.name, email: u.email } };
}
