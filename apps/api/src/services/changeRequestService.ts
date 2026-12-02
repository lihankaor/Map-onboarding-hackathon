/**
 * Yêu cầu sau onboarding (SRS 4.4, UC-MA-09, UC-MA-10, UC-MM-06, BR-29, BR-31).
 * Tạo trên MA: ADD_STORE, ADD_SERVICE. CHANGE_GEN (UC-MA-12) và RM khai báo trên MM (UC-MM-06 mục A) đang phát triển: MSG-R11.
 * Trạng thái ban đầu:
 *  - không cần phụ lục: Xanh áp dụng ngay (xong, autoApproved); Vàng, Đỏ: cho, need KSV
 *  - cần phụ lục, KH ký số: cho_ky_cn need KH (chờ KH ký trên eFast, iPay) -> ký xong cho_vtb need BGĐ
 *  - cần phụ lục, ký tại chi nhánh: cho_ky_cn need RM (MSG-S15)
 */
import {
  AppError, LANE_NAME, aioPos, badRequest, changeRequestMachine, crState, hasCard, laneFromScore, msg, regularPos, rule, SYSTEM_ACTOR,
  type Actor, type Lane, type Svc,
} from '@map/core';
import { js } from '../db/index.js';
import { loadByCode, loadMerchant, mapRow, requireRole } from '../lib/repo.js';
import { audit, codes, enqueue, tx, uid } from '../lib/store.js';
import { step } from '../lib/transition.js';
import { nowIso, type Deps } from '../lib/deps.js';
import { laneFor, normalizeSvc, validateSvc } from './checks.js';
import { createSignRequest, applySignResult } from './applicationService.js';
import { createInstallsFor, createStore } from './activationService.js';

const T = 'change_requests';
const ET = 'CHANGE_REQUEST';

export const CR_TEXT: Record<string, string> = {
  'cho_ky_cn:KH': 'Chờ khách hàng ký phụ lục',
  'cho_ky_cn:RM': 'Chờ ký phụ lục tại chi nhánh',
  'cho_vtb:BGD': 'Chờ VietinBank ký phụ lục',
  'cho_vtb:RM': 'Chờ VietinBank ký phụ lục',
  'cho:KSV': 'VietinBank đang xem xét',
  'cho:TSC_RM': 'VietinBank đang xem xét',
  'cho:TSC_KSV': 'VietinBank đang xem xét',
  xong: 'Đã duyệt, đã áp dụng',
  tu_choi: 'Bị từ chối',
};

export const reloadCr = (d: Deps, id: string) => mapRow<any>(d.db.prepare('SELECT * FROM change_requests WHERE id = ?').get(id));

function signChannel(m: any, method: string) {
  const hkd = String(m.bizType ?? '').includes('Hộ kinh doanh');
  if (method === 'EFAST' && hkd) throw rule('MSG-K02');
  if (method === 'IPAY' && !hkd) throw rule('MSG-K03');
}

function refRm(d: Deps, code?: string | null) {
  if (!code) return null;
  const rm = d.db.prepare("SELECT * FROM staff WHERE code = ? AND role = 'RM' AND active = 1").get(String(code).trim()) as any;
  if (!rm) throw rule('MSG-T15');
  return { code: rm.code, name: rm.name, branch: rm.branch };
}

/** Chấm làn yêu cầu theo dịch vụ, MCC của điểm bán và rủi ro hiện tại của merchant (BR-09: thêm thẻ thì xét MATCH, blacklist thẻ). */
function laneOf(m: any, svc: Svc, opts: { mcc?: string; otherProvince?: boolean; stores?: any[] }) {
  const L = laneFor({ svc, risk: m.risk ?? {}, mcc: opts.mcc ?? m.mcc, stores: opts.stores });
  const items = [...L.items];
  let score = L.score;
  if (opts.otherProvince) {
    items.push({ key: 'addr' as any, label: 'Điểm bán ở tỉnh, thành phố khác trụ sở', points: 30 });
    score += 30;
  }
  const { lane } = laneFromScore(score, hasCard(svc));
  return { lane: lane as Lane, score, items };
}

interface Draft {
  type: 'ADD_STORE' | 'ADD_SERVICE' | 'CHANGE_GEN' | 'CHANGE_SVC';
  title: string;
  payload: any;
  snapshot: Array<{ field: string; before: unknown; after: unknown }>;
  lane: Lane;
  score: number;
  items: unknown[];
  annex: boolean;
  card: boolean;
}

function draftAddStore(d: Deps, m: any, body: any): Draft {
  const s = body.store ?? {};
  if (!String(s.name ?? '').trim() || !String(s.address ?? '').trim()) throw rule('MSG-T01', { n: 1 });
  const exists = d.db.prepare("SELECT 1 FROM stores WHERE merchant_id = ? AND upper(name) = upper(?) AND status != 'CLOSED'").get(m.id, s.name);
  if (exists) throw new AppError(422, 'RULE_VIOLATION', 'Tên điểm bán đã có trong merchant.', 'MSG-T01');
  const pttt = { qr: !!(s.pttt?.qr ?? m.svc.qr), pos: !!s.pttt?.pos, ecom: !!s.pttt?.ecom };
  if (!pttt.qr && !pttt.pos && !pttt.ecom) throw rule('MSG-S01');
  const deviceType = s.deviceType ?? 'NONE';
  if (pttt.pos && deviceType === 'NONE') throw rule('MSG-S02');
  if ((s.loaQty ?? 0) > 20) throw rule('MSG-T14');
  if ((s.loaQty ?? 0) > 0 && !pttt.qr) throw rule('MSG-S13');
  if (!s.accountNo) throw rule('MSG-T05', { n: 1 });
  const svc: Svc = { ...m.svc, aio: deviceType !== 'NONE' || m.svc.aio, aioType: deviceType === 'NONE' ? m.svc.aioType : deviceType };
  const store = {
    name: String(s.name).trim().toUpperCase(), address: s.address, branchName: s.branchName ?? 'Chi nhánh mặc định', mcc: s.mcc ?? m.mcc, accountNo: s.accountNo,
    posQty: deviceType === 'REGULAR' ? 1 : 0, aioQty: deviceType === 'AIO' ? 1 : 0, loaQty: m.svc.loa ? s.loaQty ?? 1 : 0, photo: s.photo ?? null, pttt, deviceType,
    otherProvince: !!s.otherProvince,
  };
  const L = laneOf(m, { ...svc, pos: pttt.pos || false, ecom: pttt.ecom || false, qr: pttt.qr }, { mcc: store.mcc, otherProvince: store.otherProvince, stores: [store] });
  return {
    type: 'ADD_STORE', title: `Thêm điểm bán ${store.name}`, payload: { store }, snapshot: [{ field: 'Điểm bán', before: null, after: `${store.name}, ${store.address}` }],
    ...L, annex: deviceType === 'REGULAR', card: pttt.pos || pttt.ecom,
  };
}

function draftAddService(d: Deps, m: any, body: any): Draft {
  const add = normalizeSvc(body.svc ?? {});
  const cur: Svc = m.svc;
  const merged = normalizeSvc({
    ...cur, qr: cur.qr || add.qr, pos: cur.pos || add.pos, ecom: cur.ecom || add.ecom, intl: cur.intl || add.intl, installment: cur.installment || add.installment,
    loa: cur.loa || add.loa, aio: cur.aio || add.aio, aioType: (cur.aio ? cur.aioType : add.aioType) as any,
    aioProvider: cur.aioProvider ?? add.aioProvider, loaProvider: cur.loaProvider ?? add.loaProvider ?? '9Pay', website: cur.website ?? add.website,
  });
  const newKeys = (['qr', 'pos', 'ecom', 'intl', 'installment', 'loa', 'aio'] as const).filter((k) => add[k] && !(cur as any)[k]);
  if (!newKeys.length && !(add.loa && cur.loa)) throw rule('MSG-R01');
  if (add.loa && !merged.qr) merged.qr = true; // MSG-S12
  validateSvc(merged, 'MA');
  const storeIds: string[] = body.storeIds ?? [];
  const needStores = add.pos || add.aio || add.loa;
  if (needStores && !storeIds.length) throw rule('MSG-S10');
  const stores = storeIds.map((id) => {
    const s = d.db.prepare("SELECT * FROM stores WHERE id = ? AND merchant_id = ? AND status != 'CLOSED'").get(id, m.id) as any;
    if (!s) throw badRequest(`Điểm bán ${id} không thuộc merchant.`);
    return s;
  });
  const loa: Record<string, number> = body.loaQty ?? {};
  if (add.loa) {
    const vals = storeIds.map((id) => Number(loa[id] ?? 1));
    if (vals.some((v) => v < 0 || v > 20)) throw rule('MSG-T14');
    const total = vals.reduce((a, b) => a + b, 0);
    if (total < 1) throw rule('MSG-T13');
    if (total > 50) throw rule('MSG-T14');
  }
  const L = laneOf(m, merged, {});
  const LABEL: Record<string, string> = { qr: 'VietQR', pos: 'Thanh toán thẻ qua POS', ecom: 'Ecom', intl: 'Thẻ quốc tế', installment: 'Trả góp', loa: 'Loa thông báo', aio: add.aioType === 'AIO' ? 'POS All in One' : 'POS thông thường' };
  const names = newKeys.map((k) => LABEL[k]);
  if (add.loa && cur.loa) names.push('Thêm loa thông báo');
  return {
    type: 'ADD_SERVICE', title: `Đăng ký thêm ${names.join(', ')}`,
    payload: { add, svc: merged, storeIds: stores.map((s) => s.id), loaQty: loa, newKeys },
    snapshot: [{ field: 'Dịch vụ', before: Object.keys(cur).filter((k) => (cur as any)[k] === true), after: Object.keys(merged).filter((k) => (merged as any)[k] === true) }],
    ...L, annex: true, card: hasCard(merged) && (add.pos || add.ecom),
  };
}

/** UC-MA-09, UC-MA-10: quản trị viên merchant gửi yêu cầu. */
export function createChangeRequest(d: Deps, actor: Actor, mid: string, body: any) {
  return tx(d, () => {
    const m = loadMerchant(d, mid, actor);
    if (actor.kind === 'STAFF') throw new AppError(422, 'FEATURE_DISABLED', msg('MSG-R11'), 'MSG-R11'); // UC-MM-06 mục A
    requireRole(actor, ['MA_ADMIN'], 'Chỉ quản trị viên merchant gửi yêu cầu.');
    if (m.status !== 'ACTIVE') throw new AppError(422, 'RULE_VIOLATION', 'Merchant không còn hoạt động.');
    const type = String(body.type ?? '');
    if (type === 'CHANGE_GEN' || type === 'CHANGE_SVC') {
      if (!d.config.maChangeInfoEnabled) throw new AppError(422, 'FEATURE_DISABLED', msg('MSG-R11'), 'MSG-R11');
    }
    const draft = type === 'ADD_STORE' ? draftAddStore(d, m, body) : type === 'ADD_SERVICE' ? draftAddService(d, m, body) : (() => { throw badRequest('type phải là ADD_STORE hoặc ADD_SERVICE.'); })();
    const ref = refRm(d, body.refRmCode);
    const method = String(body.signMethod ?? '').toUpperCase();
    const now = nowIso(d);
    const id = uid('CR');
    const code = codes.yc(d.db);
    let status: string;
    let need: string | null;
    const afterNeed = draft.annex ? (draft.lane === 'X' ? 'SYS' : 'KSV') : null;
    if (!draft.annex) {
      [status, need] = draft.lane === 'X' ? ['xong', null] : ['cho', 'KSV'];
    } else if (method === 'BRANCH') {
      [status, need] = ['cho_ky_cn', 'RM'];
    } else if (method === 'EFAST' || method === 'IPAY') {
      signChannel(m, method);
      [status, need] = ['cho_ky_cn', 'KH'];
    } else throw badRequest('signMethod phải là EFAST, IPAY hoặc BRANCH.');
    d.db.prepare(
      `INSERT INTO change_requests (id, code, type, src, merchant_id, title, payload, snapshot, lane, score, score_items, status, need, after_need, sign_mode,
        need_bank_sign, need_limits, auto_approved, ref_rm, branch_code, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id, code, draft.type, 'MA', m.id, draft.title, js(draft.payload), js(draft.snapshot), draft.lane, draft.score, js(draft.items), status, need, afterNeed,
      draft.annex ? (method === 'BRANCH' ? 'PAPER' : method) : 'NONE', draft.annex ? 1 : 0, draft.lane === 'D' && draft.card ? 1 : 0,
      status === 'xong' ? 1 : 0, js(ref), m.branchCode, actor.id, now, now,
    );
    audit(d, {
      actor, action: 'CR_CREATED', entityType: ET, entityId: id, to: status === 'xong' ? 'xong' : `${status}:${need}`,
      note: `${draft.title}; làn ${LANE_NAME[draft.lane]} (${draft.score} điểm)${ref ? `; cán bộ giới thiệu ${ref.name}, ${ref.branch}` : ''}`,
      customerNote: `Gửi yêu cầu: ${draft.title}`,
    });
    if (ref) enqueue(d, 'BRANCH_NOTICE', m.branchCode, { code, refRm: ref });
    let cr = reloadCr(d, id);
    let msgCode: string;
    let signRequest: unknown = null;
    if (status === 'xong') {
      applyChange(d, cr, SYSTEM_ACTOR, true);
      msgCode = 'MSG-R09';
    } else if (need === 'KH') {
      signRequest = createSignRequest(d, ET, id, method);
      msgCode = 'MSG-S14';
    } else msgCode = need === 'RM' ? 'MSG-S15' : 'MSG-R09';
    cr = reloadCr(d, id);
    return { changeRequest: cr, signRequest, msgCode, message: msg(msgCode) };
  });
}

/** Kết quả ký số eFast, iPay (dùng chung hồ sơ, yêu cầu). Ký xong: YC sang cho_vtb need BGĐ (BR-31). */
export function handleSignResult(d: Deps, signRequestId: string, result: 'SIGNED' | 'REJECTED') {
  return tx(d, () => {
    const r: any = applySignResult(d, signRequestId, result);
    if (r.status === 'SIGNED' && r.entityType === ET) {
      const cr = reloadCr(d, r.entityId);
      if (cr.status === 'cho_ky_cn' && cr.need === 'KH') {
        const now = nowIso(d);
        d.db.prepare("UPDATE change_requests SET status = 'cho_vtb', need = 'BGD', cust_signed = 1, updated_at = ?, version = version + 1 WHERE id = ?").run(now, cr.id);
        audit(d, { actor: SYSTEM_ACTOR, action: 'CUSTOMER_SIGNED', entityType: ET, entityId: cr.id, from: 'cho_ky_cn:KH', to: 'cho_vtb:BGD', customerNote: 'Đã ký số phụ lục' });
      }
      const after = reloadCr(d, r.entityId);
      return { status: 'SIGNED', msgCode: after.afterNeed === 'SYS' ? 'MSG-S11' : 'MSG-S14', changeRequest: after };
    }
    return r;
  });
}

/** RM tải phụ lục khách hàng ký tay (cho_ky_cn -> cho_vtb need RM, MSG-R12). */
export function custPaperUpload(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const cr = loadByCode(d, T, code, actor, 'yêu cầu');
    step(d, {
      machine: changeRequestMachine as any, table: T, entityType: ET, entity: cr, event: 'CUST_PAPER_UPLOAD', actor, input: body, action: 'CUST_PAPER_UPLOADED',
      columns: () => ({ status: 'cho_vtb', need: 'RM', cust_signed: 1, updated_at: nowIso(d) }), note: `Phụ lục khách hàng ký: ${body.file}`,
      customerNote: 'Đã ký phụ lục tại chi nhánh',
    });
    return { changeRequest: reloadCr(d, cr.id), msgCode: 'MSG-R12', message: msg('MSG-R12') };
  });
}

// ---------------------------------------------------------------- Áp dụng vào merchant

/** Áp dụng khi xong (UC-MM-06 "Áp dụng khi duyệt"). `auto`: Xanh tự duyệt. Chạy trong transaction của bên gọi. */
export function applyChange(d: Deps, cr: any, actor: Actor, auto = false) {
  const m = mapRow<any>(d.db.prepare('SELECT * FROM merchants WHERE id = ?').get(cr.merchantId));
  const p = cr.payload ?? {};
  let installs: unknown[] = [];
  const out: any = {};
  if (cr.type === 'ADD_STORE') {
    const s = p.store;
    const merchantSvc = { ...m.svc, qr: m.svc.qr && s.pttt.qr, pos: m.svc.pos && s.pttt.pos, ecom: m.svc.ecom && s.pttt.ecom };
    const st = createStore(d, { id: m.id, svc: merchantSvc }, s);
    out.store = st;
    if (s.deviceType !== 'NONE' && !m.svc.aio) d.db.prepare('UPDATE merchants SET svc = ? WHERE id = ?').run(js({ ...m.svc, aio: true, aioType: s.deviceType }), m.id);
    const svcForInstall = { ...m.svc, aio: s.deviceType !== 'NONE', aioType: s.deviceType === 'NONE' ? '' : s.deviceType, loa: !!m.svc.loa && s.loaQty > 0 };
    installs = createInstallsFor(d, m, svcForInstall, [{ id: st.id, vac: st.vac, src: s }], { changeRequestId: cr.id });
  } else if (cr.type === 'ADD_SERVICE') {
    const svc: Svc = p.svc;
    d.db.prepare('UPDATE merchants SET svc = ?, version = version + 1 WHERE id = ?').run(js(svc), m.id);
    const all = d.db.prepare("SELECT * FROM stores WHERE merchant_id = ? AND status != 'CLOSED'").all(m.id).map(mapRow) as any[];
    // Thêm VietQR: cấp VAC, mã QR cho mọi điểm bán (BR-28)
    if (p.add.qr && !m.svc.qr) {
      for (const s of all) {
        if (s.vac || !s.accountNo) continue;
        const vac = codes.vac(d.db);
        d.db.prepare('UPDATE stores SET vac = ? WHERE id = ?').run(vac, s.id);
        d.db.prepare('INSERT INTO qrs (id, store_id, vac, payload, created_at) VALUES (?,?,?,?,?)').run(uid('Q'), s.id, vac, `VAC:${vac}`, nowIso(d));
        s.vac = vac;
      }
    }
    for (const s of all) {
      const pttt = new Set<string>(s.pttt ?? []);
      if (svc.qr) pttt.add('VietQR');
      if (p.storeIds.includes(s.id) && svc.pos) pttt.add('Thẻ qua POS');
      if (svc.ecom && p.add.ecom) pttt.add('Ecom');
      d.db.prepare('UPDATE stores SET pttt = ? WHERE id = ?').run(js([...pttt]), s.id);
    }
    const chosen = all.filter((s) => p.storeIds.includes(s.id));
    const devSvc = { ...svc, aio: !!p.add.aio, aioType: p.add.aio ? p.add.aioType : '', loa: !!p.add.loa, loaProvider: m.svc.loaProvider ?? svc.loaProvider };
    installs = createInstallsFor(
      d, m, devSvc,
      chosen.map((s) => ({
        id: s.id, vac: s.vac, src: { posQty: regularPos(devSvc) ? 1 : 0, aioQty: aioPos(devSvc) ? 1 : 0, loaQty: p.add.loa ? Number(p.loaQty?.[s.id] ?? 1) : 0 },
      })),
      { changeRequestId: cr.id },
    );
  } else if (cr.type === 'CHANGE_GEN' || cr.type === 'CHANGE_SVC') {
    applyInfoChange(d, m, p);
  }
  const now = nowIso(d);
  d.db.prepare('UPDATE change_requests SET auto_approved = CASE WHEN ? THEN 1 ELSE auto_approved END, approved_by = COALESCE(approved_by, ?), approved_at = COALESCE(approved_at, ?) WHERE id = ?')
    .run(auto || cr.afterNeed === 'SYS' ? 1 : 0, auto || cr.afterNeed === 'SYS' ? 'Hệ thống' : actor.name, now, cr.id);
  audit(d, {
    actor, action: 'CR_APPLIED', entityType: 'MERCHANT', entityId: m.id, note: `Duyệt yêu cầu ${cr.code}: ${cr.title}`,
    customerNote: `Duyệt yêu cầu ${cr.code}: ${cr.title}`,
  });
  audit(d, { actor, action: 'CR_APPLIED', entityType: ET, entityId: cr.id, customerNote: auto || cr.afterNeed === 'SYS' ? 'Duyệt tự động, áp dụng ngay' : 'Đã duyệt, đã áp dụng' });
  const phone = m.contact?.phone;
  enqueue(d, 'MA_NOTICE', phone, { code: cr.code, text: `Yêu cầu ${cr.code} đã được duyệt và áp dụng.` });
  return { ...out, installs };
}

/** CONTACT, REP, DKKD, MCC, ACC, FEE, STOP (UC-MM-06; tạo yêu cầu đang tắt bằng cờ). */
function applyInfoChange(d: Deps, m: any, p: any) {
  const set = (col: string, v: unknown) => d.db.prepare(`UPDATE merchants SET ${col} = ? WHERE id = ?`).run(typeof v === 'string' ? v : js(v), m.id);
  switch (p.changeType) {
    case 'CONTACT': set('contact', { ...(m.contact ?? {}), phone: p.phone, email: p.email }); break;
    case 'REP':
      set('rep', { ...(m.rep ?? {}), name: p.name, idNo: p.idNo });
      d.db.prepare('UPDATE memberships SET owner = 0 WHERE merchant_id = ? AND phone = ?').run(m.id, m.rep?.phone ?? '');
      break;
    case 'DKKD': set('address', p.address); break;
    case 'MCC': set('mcc', p.mcc); break;
    case 'FEE': set('fees', p.fees); break;
    case 'ACC': {
      const vac = codes.vac(d.db);
      d.db.prepare("UPDATE qrs SET status = 'INACTIVE' WHERE store_id = ?").run(p.storeId);
      d.db.prepare('UPDATE stores SET account_no = ?, vac = ? WHERE id = ? AND merchant_id = ?').run(p.accountNo, vac, p.storeId, m.id);
      d.db.prepare('INSERT INTO qrs (id, store_id, vac, payload, created_at) VALUES (?,?,?,?,?)').run(uid('Q'), p.storeId, vac, `VAC:${vac}`, nowIso(d));
      break;
    }
    case 'OTHER': break; // đề nghị khác: ghi nhận, chi nhánh thực hiện
    case 'STOP': d.db.prepare('UPDATE stores SET status = ? WHERE id = ? AND merchant_id = ?').run(p.stop ? 'SUSPENDED' : 'ACTIVE', p.storeId, m.id); break;
    default: throw badRequest('changeType không hợp lệ.');
  }
}

export function listChangeRequests(d: Deps, actor: Actor, q: { status?: string; merchantId?: string } = {}) {
  const rows = (d.db.prepare('SELECT * FROM change_requests ORDER BY created_at DESC').all().map(mapRow) as any[])
    .filter((r) => {
      if (actor.kind === 'MA') return !!d.db.prepare("SELECT 1 FROM memberships WHERE phone = ? AND merchant_id = ? AND status = 'ACTIVE'").get(actor.id, r.merchantId);
      if (r.need === 'KH') return false;
      return ['TSC_RM', 'TSC_KSV', 'TSC_ADMIN'].includes(actor.role) || r.branchCode === actor.branch;
    })
    .filter((r) => (!q.status || r.status === q.status) && (!q.merchantId || r.merchantId === q.merchantId));
  return rows.map((r) => ({ ...r, state: crState(r), stateText: CR_TEXT[r.status === 'xong' || r.status === 'tu_choi' ? r.status : `${r.status}:${r.need}`] }));
}
