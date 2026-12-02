/**
 * Giám sát, cảnh báo merchant (UC-MM-11, SRS 4.5, G-14).
 * Quét: sự kiện từ nguồn ngoài (giả lập qua sim_events), rà soát định kỳ (PERIODIC, merchant Vàng, Đỏ),
 * chọn mẫu hồ sơ làn Xanh tự duyệt. Làn mới chỉ áp dụng khi KSV CN xác nhận.
 * Cấu hình quét và "Quét ngay": TSC_KSV, TSC_ADMIN (G-14b).
 */
import {
  ALERT_OPEN, EVENT_POINTS, conflict, EVENT_TITLES, LANE_NAME, addWorkingDays, alertMachine, badRequest, hasCard, laneFromScore, laneUp, msg, SYSTEM_ACTOR,
  type Actor, type Lane,
} from '@map/core';
import { js } from '../db/index.js';
import { loadByCode, mapRow, requireRole } from '../lib/repo.js';
import { audit, codes, enqueue, tx, uid, updateVersioned } from '../lib/store.js';
import { step } from '../lib/transition.js';
import { nowIso, type Deps } from '../lib/deps.js';

const T = 'alerts';
const ET = 'ALERT';

export const SCAN_RULES = [
  'Thiếu hồ sơ, giấy tờ',
  'Sai phí trên giấy tờ so với công văn',
  'Khai phí trên hệ thống khác phụ lục',
  'Khai sai hình thức, tài khoản báo có',
  'Điểm bán sai địa chỉ, GPS',
  'Giao dịch bất thường so với MCC',
];
export const ALL_EVENTS = Object.keys(EVENT_POINTS);
export const DEFAULT_SCAN_CONFIG = { cycleX: 12, cycleV: 6, cycleD: 3, samplePct: 10, rules: SCAN_RULES, events: ALL_EVENTS };

export const ALERT_TEXT: Record<string, string> = {
  ghi_nhan: 'Ghi nhận, không cần xử lý', moi: 'Chờ RM rà soát', gui_kh: 'Chờ khách hàng bổ sung', kh_bo_sung: 'Khách hàng đã bổ sung',
  cho_ksv: 'Chờ KSV CN xác nhận', dong: 'Đã đóng cảnh báo', dong_mer: 'Đã đóng merchant',
};

export function getScanConfig(d: Deps) {
  return mapRow<any>(d.db.prepare('SELECT * FROM scan_config WHERE id = 1').get());
}

export function updateScanConfig(d: Deps, actor: Actor, body: any) {
  requireRole(actor, ['TSC_KSV', 'TSC_ADMIN'], 'Chỉ TSC cấu hình quét giám sát.');
  return tx(d, () => {
    const c = getScanConfig(d);
    if (body.version != null && Number(body.version) !== c.version) throw badRequest('Cấu hình đã thay đổi, tải lại.');
    const cyc = (v: any, def: number) => (v == null ? def : [3, 6, 12].includes(Number(v)) ? Number(v) : (() => { throw badRequest('Kỳ rà soát là 3, 6 hoặc 12 tháng.'); })());
    const pct = body.samplePct ?? c.samplePct;
    if (![5, 10, 20, 30].includes(Number(pct))) throw badRequest('Tỷ lệ chọn mẫu là 5, 10, 20 hoặc 30%.');
    const events = body.events ?? c.events;
    if (!Array.isArray(events) || events.some((e: string) => !ALL_EVENTS.includes(e))) throw badRequest('Sự kiện theo dõi không hợp lệ.');
    const patch = {
      cycle_x: cyc(body.cycleX, c.cycleX), cycle_v: cyc(body.cycleV, c.cycleV), cycle_d: cyc(body.cycleD, c.cycleD), sample_pct: Number(pct),
      rules: body.rules ?? c.rules, events, updated_by: actor.id, updated_at: nowIso(d),
    };
    updateVersioned(d.db, 'scan_config', '1', c.version, patch);
    audit(d, { actor, action: 'SCAN_CONFIG_UPDATED', entityType: 'SCAN_CONFIG', entityId: '1', before: c, after: patch });
    return getScanConfig(d);
  });
}

/** Chọn mẫu ổn định: băm (merchant, ngày quét) mod 100 < tỷ lệ. */
function sampled(id: string, day: string, pct: number) {
  let h = 0;
  for (const ch of id + day) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 100 < pct;
}

function addMonths(iso: string, n: number) {
  const x = new Date(iso);
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
}

export function insertAlert(d: Deps, a: {
  kind: 'HS' | 'SK'; ruleKey: string; eventType?: string; m: any; title: string; detail?: string; source: string; severity: 'MEDIUM' | 'HIGH';
  cycle?: string; scoreAfter?: number; laneAfter?: Lane; status: 'moi' | 'ghi_nhan';
}) {
  const open = d.db.prepare(`SELECT 1 FROM alerts WHERE merchant_id = ? AND rule_key = ? AND status IN (${ALERT_OPEN.map(() => '?').join(',')})`).get(a.m.id, a.ruleKey, ...ALERT_OPEN);
  if (open) return null;
  const id = uid('AL');
  const code = codes.cb(d.db);
  d.db.prepare(
    `INSERT INTO alerts (id, code, kind, rule_key, event_type, merchant_id, branch_code, title, detail, source, severity, cycle, score_before, score_after, lane_before, lane_after, status, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, code, a.kind, a.ruleKey, a.eventType ?? null, a.m.id, a.m.branchCode, a.title, a.detail ?? null, a.source, a.severity, a.cycle ?? null,
    a.m.score, a.scoreAfter ?? a.m.score, a.m.lane, a.laneAfter ?? a.m.lane, a.status, nowIso(d),
  );
  audit(d, { actor: SYSTEM_ACTOR, action: 'ALERT_CREATED', entityType: ET, entityId: id, to: a.status, note: `${a.title} (${a.m.mid})` });
  if (a.status === 'moi') enqueue(d, 'BRANCH_NOTICE', a.m.branchCode, { code, mid: a.m.mid, title: a.title });
  return { id, code, status: a.status };
}

/** Một lần quét (lịch 02:00 hoặc Quét ngay). Merchant đã đóng không quét. */
export function runScan(d: Deps, actor: Actor = SYSTEM_ACTOR, opts: { forceSample?: string[] } = {}) {
  if (actor.kind !== 'SYSTEM') requireRole(actor, ['TSC_KSV', 'TSC_ADMIN'], 'Chỉ TSC chạy quét giám sát.');
  return tx(d, () => {
    const cfg = getScanConfig(d);
    const now = d.clock.now();
    const day = nowIso(d).slice(0, 10);
    const created: any[] = [];
    const merchants = (d.db.prepare("SELECT * FROM merchants WHERE status = 'ACTIVE'").all().map(mapRow) as any[]);
    const byId = new Map(merchants.map((m) => [m.id, m]));
    // 1. Sự kiện từ nguồn ngoài
    const evs = d.db.prepare('SELECT * FROM sim_events WHERE consumed = 0 ORDER BY id').all() as any[];
    for (const ev of evs) {
      d.db.prepare('UPDATE sim_events SET consumed = 1 WHERE id = ?').run(ev.id);
      const m = byId.get(ev.merchant_id);
      if (!m || !cfg.events.includes(ev.event_type)) continue;
      const card = hasCard(m.svc);
      const pts = card ? EVENT_POINTS[ev.event_type] ?? 0 : Math.min(EVENT_POINTS[ev.event_type] ?? 0, 40);
      const after = m.score + pts;
      const laneAfter = laneFromScore(after, card).lane;
      const up = laneUp(m.lane, laneAfter);
      const assign = up || (EVENT_POINTS[ev.event_type] ?? 0) >= 60 || ev.event_type === 'PERIODIC';
      const r = insertAlert(d, {
        kind: 'SK', ruleKey: `EV:${ev.event_type}`, eventType: ev.event_type, m, title: EVENT_TITLES[ev.event_type] ?? ev.event_type, detail: ev.detail,
        source: ev.event_type === 'CIC_BAD' ? 'CIC' : ev.event_type === 'SIMO' ? 'NHNN' : ev.event_type === 'BLACKLIST' ? 'Blacklist nội bộ' : 'CSDL quốc gia ĐKDN',
        severity: (EVENT_POINTS[ev.event_type] ?? 0) >= 60 ? 'HIGH' : 'MEDIUM', scoreAfter: after, laneAfter, status: assign ? 'moi' : 'ghi_nhan',
      });
      if (r) created.push(r);
    }
    // 2. Rà soát định kỳ theo kỳ của làn (chỉ Vàng, Đỏ)
    if (cfg.events.includes('PERIODIC')) {
      for (const m of merchants) {
        if (m.lane === 'X') continue;
        const months = m.lane === 'D' ? cfg.cycleD : cfg.cycleV;
        if (addMonths(m.lastReviewAt ?? m.createdAt, months) > now) continue;
        const r = insertAlert(d, {
          kind: 'SK', ruleKey: 'EV:PERIODIC', eventType: 'PERIODIC', m, title: EVENT_TITLES.PERIODIC, source: 'Lịch rà soát theo làn', severity: 'MEDIUM',
          cycle: `${months} tháng`, status: 'moi',
        });
        if (r) created.push(r);
      }
    }
    // 3. Phát hiện hồ sơ: chọn mẫu hồ sơ làn Xanh tự duyệt
    for (const m of merchants) {
      if (m.lane !== 'X' || m.approvedBy !== 'Hệ thống') continue;
      if (!(opts.forceSample?.includes(m.mid) || sampled(m.id, day, cfg.samplePct))) continue;
      const rule = cfg.rules[0] ?? SCAN_RULES[0];
      const r = insertAlert(d, {
        kind: 'HS', ruleKey: 'HS:SAMPLE', m, title: 'Hậu kiểm hồ sơ làn Xanh tự duyệt', detail: `Chọn mẫu ${cfg.samplePct}%; quy tắc: ${rule}`,
        source: 'Phát hiện hồ sơ', severity: 'MEDIUM', cycle: `Quét ${day}`, status: 'moi',
      });
      if (r) created.push(r);
    }
    const next = new Date(now);
    next.setUTCDate(next.getUTCDate() + 1);
    next.setUTCHours(19, 0, 0, 0); // 02:00 UTC+7
    d.db.prepare('UPDATE scan_config SET last_run = ?, next_run = ? WHERE id = 1').run(nowIso(d), next.toISOString());
    const k = created.filter((c) => c.status === 'moi').length;
    return { created, msgCode: 'MSG-H01', message: msg('MSG-H01', { n: created.length, k }) };
  });
}

export function addSimEvent(d: Deps, mid: string, eventType: string, detail?: string) {
  if (!ALL_EVENTS.includes(eventType)) throw badRequest('Loại sự kiện không hợp lệ.');
  const m = d.db.prepare('SELECT id FROM merchants WHERE mid = ? OR id = ?').get(mid, mid) as any;
  if (!m) throw badRequest('Không tìm thấy merchant.');
  const r = d.db.prepare('INSERT INTO sim_events (merchant_id, event_type, detail, created_at) VALUES (?,?,?,?)').run(m.id, eventType, detail ?? null, nowIso(d));
  return { id: Number(r.lastInsertRowid) };
}

// ---------------------------------------------------------------- Xử lý cảnh báo

const load = (d: Deps, code: string, actor: Actor) => loadByCode(d, T, code, actor, 'cảnh báo');
const reloadAlert = (d: Deps, id: string) => mapRow<any>(d.db.prepare('SELECT * FROM alerts WHERE id = ?').get(id));

export function alertAction(d: Deps, actor: Actor, code: string, action: string, body: any = {}) {
  return tx(d, () => {
    const a = load(d, code, actor);
    if (body.ifMatch != null && Number(body.ifMatch) !== a.version) throw conflict();
    const now = nowIso(d);
    switch (action) {
      case 'verify': {
        step(d, { machine: alertMachine, table: T, entityType: ET, entity: a, event: 'VERIFY', actor, input: body, action: 'ALERT_VERIFIED', columns: (to) => ({ status: to, proposal: 'OK', rm_note: body.note }), note: body.note });
        return { alert: reloadAlert(d, a.id), msgCode: 'MSG-H04', message: msg('MSG-H04') };
      }
      case 'propose-close': {
        step(d, { machine: alertMachine, table: T, entityType: ET, entity: a, event: 'PROPOSE_CLOSE', actor, input: body, action: 'ALERT_PROPOSE_CLOSE', columns: (to) => ({ status: to, proposal: 'CLOSE', rm_note: body.reason }), note: body.reason });
        return { alert: reloadAlert(d, a.id), msgCode: 'MSG-H09', message: msg('MSG-H09') };
      }
      case 'ask-customer': {
        step(d, { machine: alertMachine, table: T, entityType: ET, entity: a, event: 'ASK_CUSTOMER', actor, input: body, action: 'ALERT_ASK_CUSTOMER', columns: (to) => ({ status: to }), note: body.title });
        const rs = `RS${a.code.slice(2)}`;
        d.db.prepare("UPDATE supplement_requests SET status = 'CLOSED' WHERE alert_id = ? AND status IN ('OPEN','SUBMITTED','EXPIRED')").run(a.id);
        const existing = d.db.prepare('SELECT id FROM supplement_requests WHERE code = ?').get(rs) as any;
        const due = addWorkingDays(d.clock.now(), 7, d.cal).toISOString();
        if (existing) d.db.prepare("UPDATE supplement_requests SET title = ?, body = ?, due_at = ?, status = 'OPEN', files = NULL, submitted_at = NULL WHERE id = ?").run(body.title, body.body, due, existing.id);
        else d.db.prepare('INSERT INTO supplement_requests (id, code, alert_id, merchant_id, title, body, due_at, created_at) VALUES (?,?,?,?,?,?,?,?)').run(uid('RS'), rs, a.id, a.merchantId, body.title, body.body, due, now);
        const m = mapRow<any>(d.db.prepare('SELECT * FROM merchants WHERE id = ?').get(a.merchantId));
        enqueue(d, 'MA_NOTICE', m.contact?.phone, { code: rs, text: `VietinBank đề nghị bổ sung hồ sơ: ${body.title}` });
        enqueue(d, 'SMS', m.contact?.phone, { text: `VietinBank de nghi bo sung ho so ${rs}. Vui long mo ung dung MA de xem.` });
        return { alert: reloadAlert(d, a.id), supplementCode: rs, dueAt: due, msgCode: 'MSG-H02', message: msg('MSG-H02') };
      }
      case 'return': {
        step(d, { machine: alertMachine, table: T, entityType: ET, entity: { ...a, supplied: !!d.db.prepare("SELECT 1 FROM supplement_requests WHERE alert_id = ? AND status = 'SUBMITTED'").get(a.id) }, event: 'RETURN', actor, input: body, action: 'ALERT_RETURNED', columns: (to) => ({ status: to, proposal: null }), note: body.reason });
        return { alert: reloadAlert(d, a.id), msgCode: 'MSG-H10', message: msg('MSG-H10') };
      }
      case 'confirm': {
        const r = step(d, {
          machine: alertMachine, table: T, entityType: ET, entity: a, event: 'CONFIRM', actor, input: body, action: a.proposal === 'CLOSE' ? 'MERCHANT_CLOSE_APPROVED' : 'ALERT_CONFIRMED',
          columns: (to) => ({ status: to, done_at: now, close_reason: to === 'dong_mer' ? a.rmNote : null }), note: body.note ?? null,
        });
        const m = mapRow<any>(d.db.prepare('SELECT * FROM merchants WHERE id = ?').get(a.merchantId));
        d.db.prepare("UPDATE supplement_requests SET status = 'CLOSED' WHERE alert_id = ? AND status != 'CLOSED'").run(a.id);
        if (r.to === 'dong_mer') {
          closeMerchant(d, actor, m, a.rmNote ?? 'Đóng theo cảnh báo ' + a.code, a.id);
          return { alert: reloadAlert(d, a.id), msgCode: 'MSG-H06', message: msg('MSG-H06') };
        }
        const patch: Record<string, unknown> = {};
        if (a.laneAfter && laneUp(m.lane, a.laneAfter)) Object.assign(patch, { lane: a.laneAfter, score: a.scoreAfter });
        if (a.eventType === 'PERIODIC' || a.kind === 'HS') patch.last_review_at = now;
        if (Object.keys(patch).length) {
          updateVersioned(d.db, 'merchants', m.id, m.version, patch);
          if (patch.lane) audit(d, { actor, action: 'MERCHANT_LANE_CHANGED', entityType: 'MERCHANT', entityId: m.id, before: { lane: m.lane, score: m.score }, after: { lane: patch.lane, score: patch.score }, note: `Áp dụng làn ${LANE_NAME[patch.lane as Lane]} theo cảnh báo ${a.code}` });
        }
        return { alert: reloadAlert(d, a.id), laneApplied: patch.lane ?? null, msgCode: 'MSG-H05', message: msg('MSG-H05') };
      }
      default:
        throw badRequest('Thao tác không hợp lệ.');
    }
  });
}

/** Khách hàng bổ sung trên MA (UC-MA-15, RSnnnn). */
export function customerSupplement(d: Deps, actor: Actor, rsCode: string, body: any) {
  return tx(d, () => {
    const rs = mapRow<any>(d.db.prepare('SELECT * FROM supplement_requests WHERE code = ? OR id = ?').get(rsCode, rsCode));
    if (!rs) throw badRequest('Không tìm thấy yêu cầu bổ sung.');
    const a = load(d, rs.alertId, actor);
    step(d, {
      machine: alertMachine, table: T, entityType: ET, entity: a, event: 'CUSTOMER_SUBMIT', actor, input: body, action: 'CUSTOMER_SUPPLEMENTED',
      columns: (to) => ({ status: to }), note: (body.files ?? []).join(', '), customerNote: 'Đã gửi bổ sung hồ sơ',
    });
    d.db.prepare("UPDATE supplement_requests SET status = 'SUBMITTED', files = ?, submitted_at = ? WHERE id = ?").run(js(body.files), nowIso(d), rs.id);
    enqueue(d, 'BRANCH_NOTICE', a.branchCode, { code: a.code, text: 'Khách hàng đã bổ sung hồ sơ' });
    return { msgCode: 'MSG-H07', message: msg('MSG-H07') };
  });
}

/** Đóng merchant (dong_mer): ngừng điểm bán, khóa QR, VAC, ngừng TID, thiết bị chờ thu hồi, cảnh báo mở khác tự đóng (MSG-H12). */
export function closeMerchant(d: Deps, actor: Actor, m: any, reason: string, exceptAlertId?: string) {
  const now = nowIso(d);
  d.db.prepare("UPDATE merchants SET status = 'CLOSED', closed_at = ?, close_reason = ?, version = version + 1 WHERE id = ?").run(now, reason, m.id);
  d.db.prepare("UPDATE stores SET status = 'CLOSED' WHERE merchant_id = ?").run(m.id);
  d.db.prepare("UPDATE qrs SET status = 'INACTIVE' WHERE store_id IN (SELECT id FROM stores WHERE merchant_id = ?)").run(m.id);
  d.db.prepare("UPDATE terminals SET status = 'INACTIVE' WHERE merchant_id = ?").run(m.id);
  d.db.prepare("UPDATE devices SET status = 'RECALL', note = 'Chờ chi nhánh thu hồi' WHERE merchant_id = ? AND status IN ('IN_USE','RESERVED')").run(m.id);
  const others = d.db.prepare(`SELECT * FROM alerts WHERE merchant_id = ? AND id != ? AND status IN (${[...ALERT_OPEN, 'ghi_nhan'].map(() => '?').join(',')})`).all(m.id, exceptAlertId ?? '', ...ALERT_OPEN, 'ghi_nhan').map(mapRow) as any[];
  for (const o of others) {
    step(d, { machine: alertMachine, table: T, entityType: ET, entity: o, event: 'AUTO_CLOSE', actor: SYSTEM_ACTOR, action: 'ALERT_AUTO_CLOSED', columns: (to) => ({ status: to, done_at: now, close_reason: 'Merchant đã đóng' }) });
  }
  const date = now.slice(0, 10).split('-').reverse().join('/');
  const text = msg('MSG-H12', { name: m.name, date });
  enqueue(d, 'SMS', m.contact?.phone, { text });
  enqueue(d, 'MA_NOTICE', m.contact?.phone, { text });
  audit(d, { actor, action: 'MERCHANT_CLOSED', entityType: 'MERCHANT', entityId: m.id, note: reason, customerNote: `Dịch vụ đã ngừng từ ${date}` });
}

/** Job: yêu cầu bổ sung quá hạn 7 ngày làm việc. Cảnh báo giữ gui_kh, RM vẫn xử lý được. */
export function expireSupplements(d: Deps) {
  const r = d.db.prepare("UPDATE supplement_requests SET status = 'EXPIRED' WHERE status = 'OPEN' AND due_at < ?").run(nowIso(d));
  return { expired: r.changes };
}

export function listAlerts(d: Deps, actor: Actor, q: { kind?: string; status?: string } = {}) {
  const rows = (d.db.prepare('SELECT a.*, m.name AS merchant_name, m.mid AS mid FROM alerts a JOIN merchants m ON m.id = a.merchant_id ORDER BY a.created_at DESC').all().map(mapRow) as any[])
    .filter((a) => ['TSC_RM', 'TSC_KSV', 'TSC_ADMIN'].includes(actor.role) || a.branchCode === actor.branch)
    .filter((a) => (!q.kind || a.kind === q.kind) && (!q.status || a.status === q.status));
  const mine = (a: any) => (actor.role === 'RM' && ['moi', 'kh_bo_sung'].includes(a.status)) || (actor.role === 'KSV' && a.status === 'cho_ksv');
  rows.sort((x, y) => Number(mine(y)) - Number(mine(x)));
  const stats = {
    open: rows.filter((a) => ALERT_OPEN.includes(a.status)).length,
    waitingCustomer: rows.filter((a) => a.status === 'gui_kh').length,
    closed: rows.filter((a) => a.status === 'dong').length,
    merchantsClosed: rows.filter((a) => a.status === 'dong_mer').length,
  };
  return { stats, items: rows.map((a) => ({ ...a, statusText: ALERT_TEXT[a.status], mine: mine(a) })) };
}
