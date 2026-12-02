/** Đọc bản ghi, ánh xạ snake_case sang camelCase, kiểm tra phạm vi dữ liệu. */
import { forbidden, isCentral, notFound, type Actor, type Role } from '@map/core';
import { j } from '../db/index.js';
import type { Deps } from './deps.js';

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

const JSON_COLS = new Set([
  'score_items', 'info', 'svc', 'stores', 'branches_json', 'admin', 'fees', 'efficiency', 'risk', 'advice', 'ref_rm', 'notify_br',
  'rmv_checks', 'rmv_limits', 'limits', 'rep', 'contact', 'items', 'handover_files', 'payload', 'snapshot', 'rules', 'events',
  'files', 'store_ids', 'pttt', 'photo', 'result', 'ui', 'draft',
]);
const ARRAY_COLS = new Set(['score_items', 'stores', 'branches_json', 'notify_br', 'items', 'handover_files', 'snapshot', 'files', 'store_ids', 'pttt']);
const BOOL_COLS = new Set([
  'lane_capped', 'cust_signed', 'bank_signed', 'no_cif', 'cif_done', 'advice_done', 'return_internal', 'sla_breached',
  'need_bank_sign', 'need_limits', 'auto_approved', 'owner', 'is_default', 'locked', 'efast_linked', 'active', 'consumed',
]);

export function mapRow<T = any>(row: any): T {
  if (!row) return row;
  const o: any = {};
  for (const [k, v] of Object.entries(row)) {
    const key = k === 'branches_json' ? 'branches' : camel(k);
    o[key] = JSON_COLS.has(k) ? j(v, ARRAY_COLS.has(k) ? [] : null) : BOOL_COLS.has(k) ? !!v : v;
  }
  return o as T;
}

export function requireRole(actor: Actor, roles: Role[], message?: string) {
  if (!roles.includes(actor.role)) throw forbidden(message);
}

export function requireStaff(actor: Actor) {
  if (actor.kind !== 'STAFF') throw forbidden('Chức năng dành cho cán bộ VietinBank.');
}

/** Phạm vi chi nhánh: cán bộ chi nhánh chỉ thấy dữ liệu chi nhánh mình; TSC thấy toàn hệ thống. Ngoài phạm vi: 404. */
export function inBranchScope(actor: Actor, branchCode: string | null | undefined) {
  if (actor.kind !== 'STAFF') return false;
  if (isCentral(actor.role) || actor.allBranches) return true;
  return !!branchCode && actor.branch === branchCode;
}

export function loadApplication(d: Deps, code: string, actor: Actor) {
  const row = d.db.prepare('SELECT * FROM applications WHERE code = ? OR id = ?').get(code, code);
  const a = mapRow<any>(row);
  if (!a) throw notFound('Không tìm thấy hồ sơ.');
  if (actor.kind === 'SYSTEM' || actor.kind === 'PARTNER') return a;
  if (actor.kind === 'MA') {
    if (a.ownerPhone !== actor.id) throw notFound('Không tìm thấy hồ sơ.');
    return a;
  }
  if (!inBranchScope(actor, a.branchCode)) throw notFound('Không tìm thấy hồ sơ.');
  return a;
}

export function membership(d: Deps, phone: string, merchantId: string) {
  return mapRow<any>(d.db.prepare("SELECT * FROM memberships WHERE phone = ? AND merchant_id = ? AND status = 'ACTIVE'").get(phone, merchantId));
}

export function loadMerchant(d: Deps, codeOrMid: string, actor: Actor) {
  const m = mapRow<any>(d.db.prepare('SELECT * FROM merchants WHERE id = ? OR mid = ?').get(codeOrMid, codeOrMid));
  if (!m) throw notFound('Không tìm thấy merchant.');
  if (actor.kind === 'SYSTEM' || actor.kind === 'PARTNER') return m;
  if (actor.kind === 'MA') {
    const mb = membership(d, actor.id, m.id);
    if (!mb) throw notFound('Không tìm thấy merchant.');
    actor.role = mb.role === 'ADMIN' ? 'MA_ADMIN' : 'MA_STAFF';
    return m;
  }
  if (!inBranchScope(actor, m.branchCode)) throw notFound('Không tìm thấy merchant.');
  return m;
}

export function loadByCode(d: Deps, table: string, code: string, actor: Actor, what: string) {
  const r = mapRow<any>(d.db.prepare(`SELECT * FROM ${table} WHERE code = ? OR id = ?`).get(code, code));
  if (!r) throw notFound(`Không tìm thấy ${what}.`);
  if (actor.kind === 'SYSTEM' || actor.kind === 'PARTNER') return r;
  if (actor.kind === 'MA') {
    const mb = membership(d, actor.id, r.merchantId);
    if (!mb) throw notFound(`Không tìm thấy ${what}.`);
    actor.role = mb.role === 'ADMIN' ? 'MA_ADMIN' : 'MA_STAFF';
    return r;
  }
  if (!inBranchScope(actor, r.branchCode)) throw notFound(`Không tìm thấy ${what}.`);
  return r;
}

export const staffById = (d: Deps, id: string | null | undefined) =>
  id ? (d.db.prepare('SELECT id, code, name, title, role, branch FROM staff WHERE id = ?').get(id) as any) : null;
export const branchName = (d: Deps, code: string | null | undefined) =>
  code ? ((d.db.prepare('SELECT name FROM branches WHERE code = ?').get(code) as any)?.name ?? code) : null;
