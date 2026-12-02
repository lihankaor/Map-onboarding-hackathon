/**
 * Chặng 6, kích hoạt (UC-MM-05 mục F, SRS 4.2 "Khi vào active"):
 * merchant, chi nhánh mặc định và chi nhánh khách hàng khai, điểm bán, MID; VAC, mã QR chỉ khi có VietQR (BR-28);
 * POS thông thường tạo GL (BR-23), POS All in One tạo LD (BR-25), loa tạo KL (BR-30); thông báo SMS, email.
 * Idempotent theo application.id (merchants.application_id UNIQUE).
 */
import { aioPos, msg, regularPos, SYSTEM_ACTOR, type Actor } from '@map/core';
import { js } from '../db/index.js';
import { mapRow } from '../lib/repo.js';
import { audit, codes, enqueue, uid } from '../lib/store.js';
import { nowIso, type Deps } from '../lib/deps.js';
import { createInstall } from './deviceService.js';

/** Chuỗi QR theo chuẩn EMVCo rút gọn (giả lập NAPAS VietQR, G-11). */
export function vietQrPayload(vac: string, storeName: string) {
  const f = (id: string, v: string) => id + String(v.length).padStart(2, '0') + v;
  const acc = f('00', 'A000000727') + f('01', f('00', '970415') + f('01', vac)) + f('02', 'QRIBFTTA');
  return f('00', '01') + f('01', '11') + f('38', acc) + f('53', '704') + f('58', 'VN') + f('59', storeName.slice(0, 25)) + f('63', 'XXXX');
}

export function ensureMaUser(d: Deps, phone: string, name: string, email?: string | null) {
  const u = d.db.prepare('SELECT phone FROM ma_users WHERE phone = ?').get(phone);
  if (!u) d.db.prepare("INSERT INTO ma_users (phone, name, email, status, created_at) VALUES (?,?,?, 'INVITED', ?)").run(phone, name, email ?? null, nowIso(d));
}

export function addMembership(d: Deps, phone: string, merchantId: string, role: 'ADMIN' | 'STAFF', owner = false) {
  d.db.prepare(
    `INSERT INTO memberships (id, phone, merchant_id, role, owner) VALUES (?,?,?,?,?)
     ON CONFLICT(phone, merchant_id) DO UPDATE SET role = excluded.role, owner = MAX(owner, excluded.owner), status = 'ACTIVE'`,
  ).run(uid('MB'), phone, merchantId, role, owner ? 1 : 0);
}

/** Tạo điểm bán, VAC, QR. Dùng chung kích hoạt và YC thêm điểm bán. */
export function createStore(d: Deps, merchant: { id: string; svc: any }, s: any) {
  const id = uid('S');
  const qr = !!merchant.svc.qr;
  const vac = qr && s.accountNo ? codes.vac(d.db) : null;
  const pttt = [qr ? 'VietQR' : null, merchant.svc.pos ? 'Thẻ qua POS' : null, merchant.svc.ecom ? 'Ecom' : null, merchant.svc.installment ? 'Trả góp' : null].filter(Boolean);
  d.db.prepare(
    `INSERT INTO stores (id, merchant_id, branch_name, name, address, ward, province, phone, revenue, photo, account_no, vac, pttt, pos_qty, aio_qty, loa_qty, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, merchant.id, s.branchName ?? 'Chi nhánh mặc định', s.name, s.address, s.ward ?? null, s.province ?? null, s.phone ?? null, s.revenue ?? null,
    js(s.photo ?? null), s.accountNo ?? null, vac, js(pttt), s.posQty ?? 0, s.aioQty ?? 0, s.loaQty ?? 0, nowIso(d),
  );
  if (vac) d.db.prepare('INSERT INTO qrs (id, store_id, vac, payload, created_at) VALUES (?,?,?,?,?)').run(uid('Q'), id, vac, vietQrPayload(vac, s.name), nowIso(d));
  return { id, vac };
}

/** Tạo GL, LD, KL theo thiết bị đã đăng ký của các điểm bán. */
export function createInstallsFor(d: Deps, merchant: any, svc: any, stores: Array<{ id: string; vac: string | null; src: any }>, ref: { applicationId?: string; changeRequestId?: string }) {
  const out: Array<{ code: string; kind: string; status: string }> = [];
  if (regularPos(svc)) {
    const items = stores
      .filter((s) => (s.src.posQty ?? 0) > 0 || (s.src.devices ?? []).length)
      .map((s) => ({ storeId: s.id, qty: Math.max(s.src.posQty ?? 0, (s.src.devices ?? []).length), serials: (s.src.devices ?? []).map((x: any) => x.serial), tids: (s.src.devices ?? []).map((x: any) => x.tid) }));
    if (items.length) out.push({ kind: 'GL', ...createInstall(d, { kind: 'GL', merchant, items, ...ref }) });
  }
  if (aioPos(svc)) {
    const items = stores.filter((s) => (s.src.aioQty ?? 0) > 0).map((s) => ({ storeId: s.id, qty: s.src.aioQty, serials: [], tids: [] }));
    if (items.length) out.push({ kind: 'LD', ...createInstall(d, { kind: 'LD', merchant, items, vendor: svc.aioProvider ?? 'NCC B', ...ref }) });
  }
  if (svc.loa) {
    const items = stores.filter((s) => (s.src.loaQty ?? 0) > 0).map((s) => ({ storeId: s.id, qty: s.src.loaQty, serials: [], tids: [], vac: s.vac }));
    if (items.length) out.push({ kind: 'KL', ...createInstall(d, { kind: 'KL', merchant, items, vendor: svc.loaProvider ?? '9Pay', ...ref }) });
  }
  return out;
}

export function activate(d: Deps, app: any, approvedBy: string, actor: Actor = SYSTEM_ACTOR) {
  const existing = d.db.prepare('SELECT * FROM merchants WHERE application_id = ?').get(app.id);
  if (existing) return { merchant: mapRow<any>(existing), installs: [], idempotent: true };
  const id = uid('M');
  const mid = codes.mid(d.db);
  const now = nowIso(d);
  const info = app.info ?? {};
  const contact = app.admin ?? { name: info.rep?.name, phone: app.ownerPhone ?? info.rep?.phone, email: app.ui?.info?.email || info.rep?.email };
  d.db.prepare(
    `INSERT INTO merchants (id, mid, application_id, name, name_en, tax_code, cif, biz_type, address, rep, contact, mcc, svc, lane, score, risk, channel, contract_no,
      branch_code, rm_id, fees, limits, approved_by, approved_at, last_review_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, mid, app.id, info.name, info.nameEn ?? null, app.taxCode, app.cif, info.bizType ?? null, info.address ?? null, js(info.rep ?? null), js(contact), info.mcc,
    js(app.svc), app.lane, app.score, js(app.risk ?? {}), app.src, app.contractNo, app.branchCode, app.rmId, js(app.fees ?? null), js(app.limits ?? null),
    approvedBy, now, now, now,
  );
  const merchant = mapRow<any>(d.db.prepare('SELECT * FROM merchants WHERE id = ?').get(id));
  const brNames = new Set<string>(['Chi nhánh mặc định', ...((app.branches ?? []) as any[]).map((b: any) => (typeof b === 'string' ? b : b.name))]);
  [...brNames].forEach((n, i) => d.db.prepare('INSERT INTO merchant_branches (id, merchant_id, name, is_default) VALUES (?,?,?,?)').run(uid('MBR'), id, n, i === 0 ? 1 : 0));
  const stores = (app.stores ?? []).map((s: any) => ({ ...createStore(d, merchant, s), src: s }));
  // Quyền MA: người đăng ký (owner) và quản trị viên khai báo
  // Người đăng ký chọn người khác làm quản trị viên: người đăng ký là nhân viên mọi điểm bán (mockup)
  const ownerStaff = !!app.ownerPhone && app.ui?.ob?.admin === false && contact?.phone && contact.phone !== app.ownerPhone;
  if (app.ownerPhone) addMembership(d, app.ownerPhone, id, ownerStaff ? 'STAFF' : 'ADMIN', !ownerStaff);
  if (ownerStaff) d.db.prepare('UPDATE memberships SET store_ids = ? WHERE phone = ? AND merchant_id = ?').run(js(stores.map((s: any) => s.id)), app.ownerPhone, id);
  if (app.ui?.br0) d.db.prepare('UPDATE merchants SET ui = ? WHERE id = ?').run(js({ br0: app.ui.br0 }), id);
  if (contact?.phone && contact.phone !== app.ownerPhone) {
    ensureMaUser(d, contact.phone, contact.name ?? info.rep?.name ?? 'Quản trị viên', contact.email);
    addMembership(d, contact.phone, id, 'ADMIN', !app.ownerPhone);
  }
  const installs = createInstallsFor(d, merchant, app.svc, stores, { applicationId: app.id });
  const phone = contact?.phone ?? app.ownerPhone;
  const text = msg('MSG-N01', { name: info.name, mid });
  enqueue(d, 'SMS', phone, { text });
  enqueue(d, 'EMAIL', contact?.email ?? info.rep?.email, { subject: 'Kích hoạt dịch vụ chấp nhận thanh toán', text });
  enqueue(d, 'EOFFICE', null, { contractNo: app.contractNo, mid });
  audit(d, { actor, action: 'MERCHANT_ACTIVATED', entityType: 'MERCHANT', entityId: id, note: `${mid}, ${stores.length} điểm bán, ${installs.map((x) => x.code).join(', ')}` });
  return { merchant, installs, idempotent: false };
}
