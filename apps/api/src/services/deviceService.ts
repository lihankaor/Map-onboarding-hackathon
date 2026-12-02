/**
 * Thiết bị (chặng 7): gán serial khi khai báo (BR-22), G-03 first-wins, giao lắp GL (UC-MM-07),
 * LD (UC-MM-14), KL (UC-MM-15), xác nhận OTP trên MA (BR-24).
 */
import { randomInt } from 'node:crypto';
import {
  AppError, addWorkingDays, applicationMachine, badRequest, canTransition, installMachine, msg, rule, SYSTEM_ACTOR, INSTALL_TEXT,
  type Actor, type InstallState,
} from '@map/core';
import { loadApplication, loadByCode, mapRow, requireRole } from '../lib/repo.js';
import { audit, codes, enqueue, tx, updateVersioned } from '../lib/store.js';
import { step } from '../lib/transition.js';
import { nowIso, type Deps } from '../lib/deps.js';
import type { StoreInput } from './checks.js';

const IT = 'install_requests';
const IET = 'INSTALL_REQUEST';

/** Kiểm tra một serial cho cán bộ chi nhánh (MSG-M13, M15, M16). */
export function checkSerial(d: Deps, serial: string, branch: string | undefined) {
  const dev = d.db.prepare('SELECT * FROM devices WHERE serial = ?').get(serial) as any;
  if (!dev || (branch && !d.config.demo && dev.stock_branch !== branch)) throw rule('MSG-M13', { serial, branch: branch ?? '' });
  if (dev.status === 'IN_USE') throw rule('MSG-M15', { serial, ref: dev.ref ?? dev.merchant_id ?? '' });
  if (dev.status === 'RESERVED') throw rule('MSG-P07', { serial });
  if (dev.status !== 'IN_STOCK') throw rule('MSG-M16', { serial, reason: dev.note ?? dev.ref ?? dev.status });
  return dev;
}

/**
 * BR-22: RM gán serial cho từng điểm bán khi khai báo. Thiết bị đang gán cho hồ sơ chưa duyệt khác vẫn chọn được
 * (kèm lưu ý MSG-M17); hồ sơ duyệt trước dùng máy. TID sinh ngay khi gán.
 */
export function validateDevicesForDeclaration(d: Deps, actor: Actor, stores: StoreInput[], excludeAppId?: string) {
  const seen = new Set<string>();
  const notes: Array<{ msgCode: string; message: string }> = [];
  stores.forEach((s) => {
    s.devices = (s.devices ?? []).map((x: any) => (typeof x === 'string' ? { serial: x } : x));
    for (const dv of s.devices) {
      if (!dv.serial) throw rule('MSG-M12');
      if (seen.has(dv.serial)) throw rule('MSG-M14', { serial: dv.serial });
      seen.add(dv.serial);
      const dev = checkSerial(d, dv.serial, actor.branch);
      dv.model = dev.model;
      dv.tid = dv.tid ?? codes.tid(d.db, dv.serial);
      const other = pendingHolder(d, dv.serial, excludeAppId);
      if (other) notes.push({ msgCode: 'MSG-M17', message: `Lưu ý: thiết bị ${dv.serial} cũng đang gán cho hồ sơ chưa duyệt ${other}; hồ sơ nào được duyệt trước sẽ dùng thiết bị.` });
    }
    if ((s.devices.length ?? 0) > 0 && (s.posQty ?? 0) < s.devices.length) s.posQty = s.devices.length;
  });
  return notes;
}

function pendingHolder(d: Deps, serial: string, excludeAppId?: string): string | null {
  const rows = d.db.prepare("SELECT id, code, stores FROM applications WHERE status NOT IN ('active','tu_choi') AND stores LIKE ?").all(`%${serial}%`) as any[];
  const r = rows.find((x) => x.id !== excludeAppId);
  return r?.code ?? null;
}

/** G-03: các serial của hồ sơ còn sẵn sàng? Trả danh sách serial không còn (kèm lý do). */
export function unavailableDevices(d: Deps, app: any): string[] {
  const out: string[] = [];
  for (const s of app.stores ?? [])
    for (const dv of s.devices ?? []) {
      const dev = d.db.prepare('SELECT status, ref, merchant_id FROM devices WHERE serial = ?').get(dv.serial) as any;
      if (!dev || dev.status !== 'IN_STOCK') out.push(`${dv.serial} (${dev ? (dev.status === 'IN_USE' ? 'đang sử dụng' : dev.status === 'RESERVED' ? 'đã giữ cho hồ sơ khác' : 'không sẵn sàng') : 'không có trong kho'})`);
    }
  return out;
}

/** G-03: RM gán lại serial trên chính hồ sơ, quay về `returnFrom`, giữ `bankSigned`; không áp BR-34. */
export function reassignDevice(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    const chk = canTransition(applicationMachine, 'RM_REASSIGN_DEVICE', { entity: app, actor }, { skipValidate: true });
    if (!chk.ok) throw chk.error;
    const { oldSerial, newSerial } = body ?? {};
    if (!oldSerial || !newSerial) throw badRequest('Cần oldSerial và newSerial.');
    const stores = structuredClone(app.stores ?? []);
    const found = stores.flatMap((s: any) => s.devices ?? []).find((x: any) => x.serial === oldSerial);
    if (!found) throw badRequest(`Hồ sơ không có thiết bị ${oldSerial}.`);
    if (stores.some((s: any) => (s.devices ?? []).some((x: any) => x.serial === newSerial))) throw rule('MSG-M14', { serial: newSerial });
    const dev = checkSerial(d, newSerial, actor.branch);
    found.serial = newSerial;
    found.model = dev.model;
    found.tid = codes.tid(d.db, newSerial);
    const still = unavailableDevices(d, { stores });
    if (still.length) throw rule('MSG-M09', { detail: still.join(', ') });
    step(d, {
      machine: applicationMachine, table: 'applications', entityType: 'APPLICATION', entity: app, event: 'RM_REASSIGN_DEVICE', actor, input: body,
      action: 'DEVICE_REASSIGNED', columns: (to) => ({ status: to, stores, return_from: null, return_reason: null, return_internal: 0, updated_at: nowIso(d) }),
      note: `${oldSerial} -> ${newSerial}`,
    });
    return loadApplication(d, code, actor);
  });
}

// ---------------------------------------------------------------- Yêu cầu giao lắp, lắp đặt, kết nối loa

export function createInstall(d: Deps, o: {
  kind: 'GL' | 'LD' | 'KL'; merchant: any; applicationId?: string | null; changeRequestId?: string | null;
  items: Array<{ storeId: string; qty: number; serials: string[]; tids: string[]; vac?: string | null }>; vendor?: string | null;
}) {
  const code = codes.install(d.db, o.kind);
  const id = code;
  const now = d.clock.now();
  let status: InstallState = o.kind === 'GL' ? 'cho_gan' : o.kind === 'LD' ? 'gui_ncc' : 'gui_dt';
  // BR-23: hồ sơ MM đã gán serial khi khai báo thì GL bắt đầu ở cho_lap, TID đã sinh
  if (o.kind === 'GL' && o.items.length && o.items.every((i) => i.serials.length >= i.qty)) status = 'cho_lap';
  d.db.prepare(
    `INSERT INTO install_requests (id, code, kind, merchant_id, application_id, change_request_id, branch_code, rm_id, vendor, items, status, sla_due, send_status, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, code, o.kind, o.merchant.id, o.applicationId ?? null, o.changeRequestId ?? null, o.merchant.branchCode ?? o.merchant.branch_code, o.merchant.rmId ?? o.merchant.rm_id ?? null,
    o.vendor ?? null, JSON.stringify(o.items), status, o.kind === 'GL' ? addWorkingDays(now, 2, d.cal).toISOString() : null,
    o.kind === 'GL' ? null : 'PENDING', now.toISOString(),
  );
  if (status === 'cho_lap') {
    for (const it of o.items)
      it.serials.forEach((serial, k) => reserveDevice(d, serial, it.tids[k], o.merchant.id, it.storeId, id));
  }
  audit(d, {
    actor: SYSTEM_ACTOR, action: 'INSTALL_CREATED', entityType: IET, entityId: id, to: status,
    customerNote: o.kind === 'GL' ? 'Tạo yêu cầu giao lắp POS thông thường' : o.kind === 'LD' ? `Đã gửi yêu cầu lắp đặt POS All in One tới ${o.vendor}` : `Đã gửi yêu cầu kết nối loa tới ${o.vendor}`,
  });
  if (o.kind !== 'GL') enqueue(d, o.kind === 'LD' ? 'PARTNER_AIO' : 'PARTNER_SPEAKER', o.vendor, { code, mid: o.merchant.mid, items: o.items });
  return { id, code, status };
}


/** Giữ thiết bị (RESERVED) và terminal. Serial đã có terminal sống: vi phạm unique index -> thiết bị không còn sẵn sàng. */
export function reserveDevice(d: Deps, serial: string, tid: string, merchantId: string, storeId: string, installId: string) {
  const r = d.db.prepare("UPDATE devices SET status = 'RESERVED', tid = ?, merchant_id = ?, store_id = ?, ref = ?, version = version + 1 WHERE serial = ? AND status = 'IN_STOCK'").run(tid, merchantId, storeId, installId, serial);
  if (r.changes === 0) throw rule('MSG-P07', { serial });
  d.db.prepare("INSERT INTO terminals (tid, serial, merchant_id, store_id, install_request_id, status, created_at) VALUES (?,?,?,?,?,'RESERVED',?)").run(tid, serial, merchantId, storeId, installId, nowIso(d));
}

export function loadInstall(d: Deps, code: string, actor: Actor) {
  return loadByCode(d, IT, code, actor, 'yêu cầu');
}

/** UC-MM-07: RM, GDV gán máy cho điểm bán, sinh TID. Đủ serial mọi điểm bán: cho_lap. */
export function assignDevice(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const ir = loadInstall(d, code, actor);
    const chk = canTransition(installMachine, 'ASSIGN', { entity: ir, actor }, { skipValidate: true });
    if (!chk.ok) throw chk.error;
    const items = structuredClone(ir.items) as any[];
    const it = items.find((x) => x.storeId === body.storeId);
    if (!it) throw badRequest('Điểm bán không thuộc yêu cầu.');
    if (!body.serial) throw rule('MSG-M10');
    if (items.some((x) => x.serials.includes(body.serial))) throw rule('MSG-P09', { serial: body.serial });
    if (it.serials.length >= it.qty) throw rule('MSG-P08', { n: it.qty });
    const dev = checkSerial(d, body.serial, ir.branchCode);
    const tid = codes.tid(d.db, body.serial);
    reserveDevice(d, body.serial, tid, ir.merchantId, it.storeId, ir.id);
    it.serials.push(body.serial);
    it.tids.push(tid);
    const all = items.every((x) => x.serials.length >= x.qty);
    let v = updateVersioned(d.db, IT, ir.id, ir.version, { items });
    audit(d, { actor, action: 'DEVICE_ASSIGNED', entityType: IET, entityId: ir.id, note: `${dev.model} SN ${body.serial} TID ${tid}` });
    if (all) {
      step(d, { machine: installMachine, table: IT, entityType: IET, entity: { ...ir, items, version: v, allAssigned: true }, event: 'ASSIGN_COMPLETE', actor: SYSTEM_ACTOR, columns: (to) => ({ status: to }), customerNote: 'Chi nhánh đã gán máy POS' });
    }
    return { install: loadInstall(d, code, actor), message: `✓ Đã gán ${dev.model}, SN ${body.serial}, TID ${tid}.`, msgCode: 'MSG-P10' };
  });
}

export function appointment(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const ir = loadInstall(d, code, actor);
    if (!body.at) throw badRequest('Nhập lịch hẹn.');
    step(d, { machine: installMachine, table: IT, entityType: IET, entity: ir, event: 'APPOINTMENT', actor, input: body, columns: () => ({ appointment_at: body.at }), customerNote: `Lịch hẹn lắp đặt: ${body.at}` });
    const m = mapRow<any>(d.db.prepare('SELECT * FROM merchants WHERE id = ?').get(ir.merchantId));
    enqueue(d, 'SMS', m.contact?.phone ?? m.rep?.phone, { text: `VietinBank: lịch lắp đặt máy POS (${ir.code}) ${body.at}.` });
    return { install: loadInstall(d, code, actor), msgCode: 'MSG-P04' };
  });
}

export function handover(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const ir = loadInstall(d, code, actor);
    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const exp = new Date(d.clock.now().getTime() + d.config.otpTtlMinutes * 60_000).toISOString();
    step(d, {
      machine: installMachine, table: IT, entityType: IET, entity: ir, event: 'HANDOVER', actor, input: body,
      columns: (to) => ({ status: to, handover_files: body.files, otp, otp_expires: exp }), customerNote: 'Đã bàn giao máy POS, chờ bạn xác nhận nhận máy',
    });
    const admins = d.db.prepare("SELECT phone FROM memberships WHERE merchant_id = ? AND role = 'ADMIN' AND status = 'ACTIVE'").all(ir.merchantId) as any[];
    for (const a of admins) {
      enqueue(d, 'MA_NOTICE', a.phone, { text: `Xác nhận nhận máy POS (${ir.code}).` });
      enqueue(d, 'SMS', a.phone, { text: `VietinBank: mã OTP xác nhận nhận máy POS ${ir.code} là ${otp}, hiệu lực ${d.config.otpTtlMinutes} phút.`, otp });
    }
    return { install: loadInstall(d, code, actor), msgCode: 'MSG-P05' };
  });
}

/** BR-24: quản trị viên merchant xác nhận nhận máy bằng OTP; thiết bị IN_USE, TID hoạt động. */
export function customerConfirm(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const ir = loadInstall(d, code, actor);
    const chk = canTransition(installMachine, 'CUSTOMER_CONFIRM', { entity: ir, actor }, { skipValidate: true });
    if (!chk.ok) throw chk.error;
    if (!ir.otp || String(body.otp ?? '') !== ir.otp || nowIso(d) > ir.otpExpires) throw rule('MSG-C07');
    step(d, { machine: installMachine, table: IT, entityType: IET, entity: ir, event: 'CUSTOMER_CONFIRM', actor, columns: (to) => ({ status: to, otp: null, done_at: nowIso(d) }), customerNote: 'Bạn đã xác nhận nhận máy, POS đã hoạt động' });
    activateTerminals(d, ir);
    return { install: loadInstall(d, code, actor), msgCode: 'MSG-P02', message: msg('MSG-P02') };
  });
}

function activateTerminals(d: Deps, ir: any) {
  for (const it of ir.items as any[])
    for (const serial of it.serials) {
      d.db.prepare("UPDATE devices SET status = 'IN_USE', version = version + 1 WHERE serial = ?").run(serial);
      d.db.prepare("UPDATE terminals SET status = 'ACTIVE' WHERE serial = ? AND status = 'RESERVED'").run(serial);
    }
}

// ---------------------------------------------------------------- Đối tác: NCC POS All in One, đối tác loa

/**
 * Áp dụng sự kiện đối tác (callback hoặc poll): order.accepted (kèm lịch hẹn / ngày giao),
 * order.installed hoặc speaker.connected (kèm serial).
 */
export function applyPartnerEvent(d: Deps, code: string, event: string, data: any = {}) {
  return tx(d, () => {
    const ir = loadInstall(d, code, SYSTEM_ACTOR);
    const actor: Actor = { kind: 'PARTNER', id: ir.vendor ?? 'PARTNER', name: ir.vendor ?? 'Đối tác', role: 'PARTNER' };
    const ev = event === 'order.accepted' ? 'PARTNER_ACCEPTED' : event === 'order.installed' || event === 'speaker.connected' ? 'PARTNER_DONE' : null;
    if (!ev) throw badRequest(`Sự kiện ${event} không hỗ trợ.`);
    const items = structuredClone(ir.items) as any[];
    const cols: Record<string, unknown> = {};
    if (ev === 'PARTNER_ACCEPTED') {
      if (ir.kind === 'LD') cols.appointment_at = data.appointment ?? null;
      else cols.delivery_date = data.deliveryDate ?? null;
      if (data.vendorRef) cols.vendor_ref = data.vendorRef;
    } else {
      const serials: Record<string, string[]> = data.serials ?? {};
      for (const it of items) {
        const got = serials[it.storeId] ?? Array.from({ length: it.qty }, (_, k) => `${ir.kind === 'LD' ? 'AIO' : 'LOA'}${ir.code.slice(2)}${it.storeId.slice(-3)}${k + 1}`);
        it.serials = got;
        it.tids = ir.kind === 'LD' ? got.map((sn) => codes.tid(d.db, sn)) : [];
      }
      cols.items = items;
      cols.done_at = nowIso(d);
    }
    const r = step(d, {
      machine: installMachine, table: IT, entityType: IET, entity: ir, event: ev, actor, action: `PARTNER_${event.toUpperCase().replace('.', '_')}`,
      columns: (to) => ({ status: to, ...cols }), customerNote: partnerText(ir, ev, cols),
    });
    if (ev === 'PARTNER_DONE') {
      for (const it of items)
        it.serials.forEach((serial: string, k: number) => {
          d.db.prepare(
            `INSERT INTO devices (serial, model, type, stock_branch, status, tid, merchant_id, store_id, ref) VALUES (?,?,?,?, 'IN_USE', ?,?,?,?)
             ON CONFLICT(serial) DO UPDATE SET status = 'IN_USE', tid = excluded.tid, merchant_id = excluded.merchant_id, store_id = excluded.store_id`,
          ).run(serial, ir.kind === 'LD' ? `POS All in One ${ir.vendor}` : `Loa ${ir.vendor}`, ir.kind === 'LD' ? 'AIO' : 'SPEAKER', ir.branchCode, it.tids[k] ?? null, ir.merchantId, it.storeId, ir.code);
          if (ir.kind === 'LD') d.db.prepare("INSERT INTO terminals (tid, serial, merchant_id, store_id, install_request_id, status, created_at) VALUES (?,?,?,?,?,'ACTIVE',?)").run(it.tids[k], serial, ir.merchantId, it.storeId, ir.id, nowIso(d));
        });
    }
    return { install: loadInstall(d, code, SYSTEM_ACTOR), to: r.to, message: msg('MSG-P12', { partner: ir.vendor ?? '', code: ir.code, status: INSTALL_TEXT[r.to] }) };
  });
}

function partnerText(ir: any, ev: string, cols: any) {
  if (ir.kind === 'LD') return ev === 'PARTNER_ACCEPTED' ? `Lịch hẹn lắp đặt: ${cols.appointment_at ?? 'đang cập nhật'}` : 'POS All in One đã lắp đặt, hoạt động';
  return ev === 'PARTNER_ACCEPTED' ? `Đối tác giao loa ngày ${cols.delivery_date ?? 'đang cập nhật'}` : 'Loa đã kết nối, hoạt động';
}

/** Gửi đơn tới đối tác với thời gian chờ (G-13): AIO 12 giây, thử lại tới 25 giây; loa 10 giây, tới 20 giây. */
export async function sendPartnerOrder(d: Deps, code: string) {
  const ir = loadInstall(d, code, SYSTEM_ACTOR);
  const lD = ir.kind === 'LD';
  const sys = lD ? 'NCC POS All in One' : 'Đối tác loa';
  const per = lD ? d.config.timeouts.aio : d.config.timeouts.speaker;
  const max = lD ? d.config.timeouts.aioMax : d.config.timeouts.speakerMax;
  const started = Date.now();
  let lastErr: unknown = null;
  let attempts = 0;
  while (Date.now() - started < max) {
    attempts++;
    try {
      const budget = Math.min(per, max - (Date.now() - started));
      const m = d.db.prepare('SELECT mid FROM merchants WHERE id = ?').get(ir.merchantId) as any;
      const res = await d.sim.call(sys as any, budget, () => d.sim.sendPartnerOrder({ code: ir.code, kind: ir.kind, vendor: ir.vendor, mid: m.mid, items: ir.items }));
      tx(d, () => {
        d.db.prepare("UPDATE install_requests SET vendor_ref = ?, send_status = 'SENT', version = version + 1 WHERE id = ?").run(res.vendorRef, ir.id);
        audit(d, { actor: SYSTEM_ACTOR, action: 'PARTNER_ORDER_SENT', entityType: IET, entityId: ir.id, note: `${res.vendorRef}, ${attempts} lần gọi` });
      });
      return { ok: true as const, vendorRef: res.vendorRef, attempts };
    } catch (e) {
      lastErr = e;
      if (!(e instanceof AppError && e.status === 504)) break;
    }
  }
  tx(d, () => {
    d.db.prepare("UPDATE install_requests SET send_status = 'FAILED', version = version + 1 WHERE id = ?").run(ir.id);
    audit(d, { actor: SYSTEM_ACTOR, action: 'PARTNER_ORDER_FAILED', entityType: IET, entityId: ir.id, note: `${sys} không phản hồi sau ${attempts} lần gọi` });
  });
  return { ok: false as const, attempts, error: lastErr instanceof AppError ? lastErr.toJSON() : String(lastErr) };
}

export const installCustomerStatus = (s: InstallState) => INSTALL_TEXT[s];
export { requireRole };
