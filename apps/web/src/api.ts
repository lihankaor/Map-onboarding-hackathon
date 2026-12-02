/**
 * Gọi API backend MAP. Mỗi kênh (MA, MM) giữ token riêng; mọi lệnh ghi gửi Idempotency-Key mới (backend lưu phản hồi,
 * bấm lặp không tạo bản ghi trùng) và If-Match khi biết version.
 */
import MESSAGES from '../../../data/messages.json';

export type Channel = 'ma' | 'mm';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public msgCode?: string, public body?: any) {
    super(message);
  }
}

const KEY = (c: Channel) => `map.${c}.session`;
export interface Session { token: string; user: any }

export function getSession(c: Channel): Session | null {
  try {
    const s = localStorage.getItem(KEY(c));
    return s ? JSON.parse(s) : null;
  } catch {
    return mem[c] ?? null;
  }
}
const mem: Partial<Record<Channel, Session | null>> = {};
export function setSession(c: Channel, s: Session | null) {
  mem[c] = s;
  try {
    if (s) localStorage.setItem(KEY(c), JSON.stringify(s));
    else localStorage.removeItem(KEY(c));
  } catch { /* trình duyệt chặn lưu trữ: giữ trong bộ nhớ */ }
  listeners.forEach((f) => f());
}
const listeners = new Set<() => void>();
export function onSession(f: () => void) {
  listeners.add(f);
  return () => listeners.delete(f);
}

export function msgText(code?: string, params: Record<string, string | number> = {}) {
  if (!code) return '';
  const t = (MESSAGES as Record<string, string>)[code];
  return t ? t.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? `{${k}}`)) : code;
}

let n = 0;
const idem = () => `${Date.now().toString(36)}-${(n++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function request(c: Channel | null, method: string, url: string, body?: unknown, opts: { ifMatch?: number } = {}) {
  const s = c ? getSession(c) : null;
  const headers: Record<string, string> = {};
  if (s) headers.authorization = `Bearer ${s.token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['idempotency-key'] = idem();
  if (opts.ifMatch != null) headers['if-match'] = String(opts.ifMatch);
  let r: Response;
  try {
    r = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'Không kết nối được máy chủ MAP. Kiểm tra backend đang chạy.');
  }
  const text = await r.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    if (r.status === 401 && c && s) setSession(c, null);
    const m = data?.message ?? (data?.msgCode ? msgText(data.msgCode) : `Lỗi ${r.status}`);
    const detail = data?.error === 'VALIDATION' && Array.isArray(data.details) ? ` (${data.details.map((d: any) => d.path?.join('.')).filter(Boolean).join(', ')})` : '';
    throw new ApiError(r.status, m + detail, data?.error, data?.msgCode, data);
  }
  return data;
}

export const ma = {
  get: (u: string) => request('ma', 'GET', u),
  post: (u: string, b: unknown = {}, o?: { ifMatch?: number }) => request('ma', 'POST', u, b, o),
  patch: (u: string, b: unknown = {}, o?: { ifMatch?: number }) => request('ma', 'PATCH', u, b, o),
};
export const mm = {
  get: (u: string) => request('mm', 'GET', u),
  post: (u: string, b: unknown = {}, o?: { ifMatch?: number }) => request('mm', 'POST', u, b, o),
  put: (u: string, b: unknown = {}, o?: { ifMatch?: number }) => request('mm', 'PUT', u, b, o),
};
export const sim = {
  get: (u: string) => request(null, 'GET', u),
  post: (u: string, b: unknown = {}) => request(null, 'POST', u, b),
};

/** Câu thông báo kết quả từ phản hồi lệnh ghi: message, hoặc tra msgCode. */
export function resultText(r: any, fallback = 'Đã thực hiện.') {
  if (!r) return fallback;
  if (r.message) return r.message;
  if (r.msgCode) return msgText(r.msgCode, r.params ?? {});
  if (r.result?.msgCode) return msgText(r.result.msgCode);
  return fallback;
}
