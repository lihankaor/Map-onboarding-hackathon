import { createHmac } from 'node:crypto';
import { ManualClock } from '@map/core';
import { buildApp, STAFF_PASSWORD } from '../apps/api/src/app.js';
import { MA_PASSWORD } from '../apps/api/src/db/seed.js';
import type { Config } from '../apps/api/src/lib/deps.js';

/** Thứ Ba 01/12/2026, 09:00 giờ Việt Nam (giờ làm việc). */
export const T0 = '2026-12-01T02:00:00.000Z';

export type Res = { status: number; body: any; headers: Record<string, any> };

export function setup(opts: { config?: Partial<Config>; start?: string } = {}) {
  const clock = new ManualClock(opts.start ?? T0);
  const { app, deps } = buildApp({ clock, config: opts.config });
  const tokens = new Map<string, string>();

  async function call(method: string, url: string, token?: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> {
    const r = await app.inject({
      method: method as any, url,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      payload: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let parsed: any = null;
    try { parsed = r.body ? JSON.parse(r.body) : null; } catch { parsed = r.body; }
    return { status: r.statusCode, body: parsed, headers: r.headers };
  }

  async function staff(username: string) {
    if (!tokens.has(username)) {
      const r = await call('POST', '/api/mm/auth/login', undefined, { username, password: STAFF_PASSWORD });
      if (r.status !== 200) throw new Error(`login ${username}: ${JSON.stringify(r.body)}`);
      tokens.set(username, r.body.token);
    }
    return tokens.get(username)!;
  }
  async function ma(phone: string) {
    if (!tokens.has(phone)) {
      const r = await call('POST', '/api/ma/auth/login', undefined, { phone, password: MA_PASSWORD });
      if (r.status !== 200) throw new Error(`login ${phone}: ${JSON.stringify(r.body)}`);
      tokens.set(phone, r.body.token);
    }
    return tokens.get(phone)!;
  }
  /** Gọi với vai trò: tên đăng nhập cán bộ (có dấu chấm) hoặc số điện thoại MA. */
  async function as(who: string, method: string, url: string, body?: unknown, headers?: Record<string, string>) {
    const login = () => (/^0\d{9}$/.test(who) ? ma(who) : staff(who));
    const r = await call(method, url, await login(), body, headers);
    if (r.status !== 401) return r;
    tokens.delete(who); // token hết hạn sau khi tua đồng hồ
    return call(method, url, await login(), body, headers);
  }
  function signCallback(body: unknown) {
    const raw = JSON.stringify(body);
    return { raw, sig: createHmac('sha256', deps.config.callbackSecret).update(raw).digest('hex') };
  }
  async function callback(url: string, body: unknown, sig?: string) {
    const s = signCallback(body);
    const r = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json', 'x-signature': sig ?? s.sig }, payload: s.raw });
    return { status: r.statusCode, body: JSON.parse(r.body) };
  }
  return { app, deps, clock, call, as, staff, ma, callback, signCallback };
}

export type Ctx = ReturnType<typeof setup>;

/** Hồ sơ MA của ABC (0912345789): có CIF, giấy tờ lưu trên CIF, chỉ VietQR, một điểm bán. */
export async function maDraftAbc(c: Ctx, svc: any = { qr: true }, phone = '0912345789', taxCode = '0101234567') {
  const cr = await c.as(phone, 'POST', '/api/ma/applications', { taxCode, svc });
  if (cr.status !== 201) throw new Error(JSON.stringify(cr.body));
  const code = cr.body.application.code;
  const acc = c.deps.sim.company(taxCode)!.accounts![0].no;
  const up = await c.as(phone, 'PATCH', `/api/ma/applications/${code}`, {
    accMode: 'ONE', accountNo: acc,
    stores: [{ name: 'NHA HANG ABC DOI CAN', address: '123 Phố Đội Cấn, Ba Đình', ...(svc.loa ? { loaQty: 1 } : {}), ...(svc.aio ? { aioQty: 1 } : {}) }],
    admin: { name: 'Nguyễn Văn A', phone, email: 'ketoan@abc.vn' },
  });
  if (up.status !== 200) throw new Error(JSON.stringify(up.body));
  return code as string;
}

/** Ký eFast trên MA và giả lập eFast trả kết quả qua callback HMAC. */
export async function maSignEfast(c: Ctx, code: string, phone = '0912345789', method = 'EFAST') {
  const s = await c.as(phone, 'POST', `/api/ma/applications/${code}/sign`, { method });
  if (s.status !== 200) throw new Error(JSON.stringify(s.body));
  const cb = await c.callback('/callbacks/sign', { idempotencyKey: `sign-${s.body.signRequest.signRequestId}`, signRequestId: s.body.signRequest.signRequestId, result: 'SIGNED' });
  if (cb.status !== 200) throw new Error(JSON.stringify(cb.body));
  return { sign: s.body, callback: cb.body };
}

export const appRow = (c: Ctx, code: string) => c.deps.db.prepare('SELECT * FROM applications WHERE code = ?').get(code) as any;
export const audits = (c: Ctx, entityId: string) => c.deps.db.prepare('SELECT * FROM audit_log WHERE entity_id = ? ORDER BY id').all(entityId) as any[];

/** Hồ sơ MA Đỏ (Sao Việt, CIC nhóm 3, MCC 4722, POS All in One) đưa tới cho_tsc bước B3a. */
export async function redAtB3a(c: Ctx) {
  const code = await maDraftAbc(c, { qr: true, pos: true, aio: true, aioType: 'AIO', aioProvider: 'NCC B' }, '0988456123', '0105556667');
  await maSignEfast(c, code, '0988456123');
  await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/rm-submit`, { note: 'Thẩm định xong' });
  await c.as('bgd.hn', 'POST', `/api/mm/applications/${code}/bank-sign`, {});
  const k = await c.as('ksv.hn', 'POST', `/api/mm/applications/${code}/approve`, { note: 'Duyệt, chuyển TSC' });
  if (k.body.to !== 'cho_tsc') throw new Error(JSON.stringify(k.body));
  return code;
}
export const LIMITS = { lim: 200_000_000, limTx: 50_000_000, mon: 3, hold: 'KHONG' };
export const RMV_OK = { checks: { eff: true, branchOpinion: true, risk: true }, limits: LIMITS, proposal: 'APPROVE', note: 'Đủ điều kiện.' };
export async function redAtB3b(c: Ctx, rmv = 'tsc.rm') {
  const code = await redAtB3a(c);
  const s = await c.as(rmv, 'POST', `/api/mm/applications/${code}/rmv-submit`, RMV_OK);
  if (s.status !== 200) throw new Error(JSON.stringify(s.body));
  return code;
}
