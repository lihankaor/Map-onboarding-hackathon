/**
 * Trạng thái cho giao diện (cùng cấu trúc dữ liệu mockup), dựng từ bảng nghiệp vụ theo phiên đăng nhập:
 *  - MM: hồ sơ, yêu cầu, giao lắp, cảnh báo trong phạm vi chi nhánh của cán bộ.
 *  - MA: chỉ dữ liệu của chính khách hàng; không có điểm, lý do vào làn, ý kiến nội bộ (BR-26).
 *    Trường `lane` chỉ dùng để hiện thời gian xử lý dự kiến (BR-27).
 */
import { LANE_NAME, type Actor } from '@map/core';
import { branchName, inBranchScope, mapRow, staffById } from '../lib/repo.js';
import type { Deps } from '../lib/deps.js';
import { getScanConfig, SCAN_RULES } from '../services/monitoringService.js';
import { kvGet } from './kv.js';
import { digits, EVENT_KEY, fmtAcc, fmtPhone, limitsToUi, ms, RULE_KEY, svcToUi, vendorKey } from './map.js';

const ROLE_TXT: Record<string, string> = {
  RM: 'RM', GDV: 'GDV', KSV: 'KSV CN', BGD: 'BGĐ CN', TSC_RM: 'RM VHT', TSC_KSV: 'KSV VHT', TSC_ADMIN: 'TSC', MA_ADMIN: 'Khách hàng', MA_STAFF: 'Khách hàng',
};
const NEED: Record<string, string> = { RM: 'RM', KSV: 'KSV', BGD: 'BGD', TSC_RM: 'TSCR', TSC_KSV: 'TSC', SYS: 'SYS' };
const ACT: Record<string, string> = {
  APPLICATION_CREATED: 'Khởi tạo hồ sơ', SIGN_REQUESTED: 'Gửi yêu cầu ký số tới khách hàng', CUSTOMER_SIGNED: 'Khách hàng ký số hợp lệ', TO_BRANCH: 'Chuyển chi nhánh, ký hợp đồng tại chi nhánh',
  WITHDRAW_BRANCH: 'Khách hàng rút hồ sơ khỏi hàng đợi chi nhánh', MM_SEND_PAPER: 'Tải lên hồ sơ KH đã ký tay, hệ thống quét khớp thông tin khai báo', CIF_CONFIRM: 'Gặp trực tiếp, đối chiếu sinh trắc học; mở CIF, tài khoản',
  ADVICE_CONFIRM: 'Tư vấn khách hàng, chốt tài khoản nhận tiền', BRANCH_PAPER_UPLOAD: 'KH ký tay, RM tải bản scan, hệ thống quét khớp thông tin khai báo', CUST_NOT_SIGN: 'Hủy hồ sơ: KH không ký',
  RM_SUBMITTED: 'Thẩm định xong, trình BGĐ CN ký hợp đồng, tờ trình', BANK_SIGN: 'VietinBank đã ký hồ sơ (hợp đồng)', BANK_PAPER_UPLOAD: 'Tải bản Giám đốc CN đã ký tay, hệ thống quét khớp',
  KSV_APPROVED: 'KSV CN phê duyệt', TSC_APPROVED: 'KSV VHT phê duyệt', TSC_REVIEW_SUBMITTED: 'RM VHT trình KSV VHT', TSC_RETURNED_TO_BRANCH: 'RM VHT trả về chi nhánh', TSC_RETURNED_TO_RMV: 'KSV VHT trả RM VHT',
  TSC_LIMITS_ADJUSTED: 'KSV VHT điều chỉnh hạn mức', RETURNED_TO_CUSTOMER: 'Yêu cầu KH bổ sung', REJECTED: 'Từ chối hồ sơ', RESUBMIT: 'Bổ sung hồ sơ, gửi lại', DEVICE_UNAVAILABLE: 'Thiết bị POS không còn sẵn sàng',
  DEVICE_REASSIGNED: 'Gán lại thiết bị', MERCHANT_ACTIVATED: 'Kích hoạt merchant', CR_CREATED: 'Gửi yêu cầu', CUST_PAPER_UPLOADED: 'Tải lên phụ lục khách hàng đã ký tay', CR_APPLIED: 'Phê duyệt, áp dụng',
  INSTALL_CREATED: 'Tạo yêu cầu', DEVICE_ASSIGNED: 'Gán thiết bị', ASSIGN_COMPLETE: 'Gán đủ thiết bị, sinh TID', APPOINTMENT: 'Gửi SMS hẹn lắp đặt', HANDOVER: 'Lắp đặt xong, giao dịch thử thành công, tải biên bản bàn giao',
  CUSTOMER_CONFIRM: 'Xác nhận nhận máy bằng OTP, POS hoạt động', PARTNER_ORDER_SENT: 'Gửi yêu cầu tới đối tác qua API', PARTNER_ORDER_FAILED: 'Đối tác chưa phản hồi', PARTNER_ORDER_ACCEPTED: 'Tiếp nhận, hẹn lịch',
  PARTNER_ORDER_INSTALLED: 'Báo lắp đặt xong, gửi serial, biên bản bàn giao', PARTNER_SPEAKER_CONNECTED: 'Báo đã giao, kết nối loa, gửi serial', ALERT_CREATED: 'Quét định kỳ, giao RM rà soát',
  ALERT_VERIFIED: 'Rà soát, xác minh', ALERT_PROPOSE_CLOSE: 'Đề xuất đóng merchant', ALERT_ASK_CUSTOMER: 'Gửi khách hàng yêu cầu bổ sung trên MA', CUSTOMER_SUPPLEMENTED: 'Bổ sung', ALERT_RETURNED: 'Trả RM rà soát lại',
  ALERT_CONFIRMED: 'Xác nhận, đóng cảnh báo', MERCHANT_CLOSE_APPROVED: 'Phê duyệt đóng merchant', ALERT_AUTO_CLOSED: 'Đóng cảnh báo vì merchant đã đóng', MERCHANT_LANE_CHANGED: 'Áp dụng làn mới', MERCHANT_CLOSED: 'Đóng merchant',
};
const HIDE = new Set(['APPLICATION_UPDATED', 'DOC_DKKD_OK', 'DOC_CCCD_OK', 'TSC_REVIEW_DRAFT_SAVED']);

type Hist = { t: number; who: string; act: string };

export function buildState(d: Deps, actor: Actor | null, side: 'MA' | 'MM' | 'EF') {
  const db = d.db;
  const staff = actor?.kind === 'STAFF';
  const all = (sql: string, ...p: unknown[]) => db.prepare(sql).all(...p).map(mapRow) as any[];

  // ---- phạm vi dữ liệu
  let merchants = all('SELECT * FROM merchants ORDER BY created_at DESC');
  let apps = all("SELECT * FROM applications WHERE status != 'draft' ORDER BY created_at DESC");
  const ef = kvGet(d, 'ef');
  const links = all('SELECT * FROM memberships');
  if (staff) {
    merchants = merchants.filter((m) => inBranchScope(actor!, m.branchCode));
    apps = apps.filter((a) => inBranchScope(actor!, a.branchCode));
  } else if (side === 'EF') {
    apps = apps.filter((a) => a.id === ef?.sub?.app);
    const es = kvGet(d, kvGet<string>(d, 'efSignLast') ?? '');
    merchants = merchants.filter((m) => (m.applicationId && m.applicationId === ef?.sub?.app) || m.id === es?.ctx?.mid);
  } else if (actor) {
    const mine = new Set(links.filter((x) => x.phone === actor.id && x.status === 'ACTIVE').map((x) => x.merchantId));
    merchants = merchants.filter((m) => mine.has(m.id));
    apps = apps.filter((a) => a.ownerPhone === actor.id || (a.merchantId && mine.has(a.merchantId)) || digits(a.admin?.phone) === actor.id || (a.src !== 'MA' && digits(a.ui?.info?.phone) === actor.id));
  } else {
    merchants = [];
    apps = [];
  }
  const mids = new Set(merchants.map((m) => m.id));
  const byMer = <T extends { merchantId: string }>(l: T[]) => l.filter((x) => mids.has(x.merchantId));
  const crs = byMer(all("SELECT * FROM change_requests WHERE NOT (status = 'cho_ky_cn' AND need = 'KH') ORDER BY created_at DESC"));
  const installs = side === 'MA' && actor && !staff
    ? all('SELECT * FROM install_requests ORDER BY created_at DESC').filter((x) => mids.has(x.merchantId) || apps.some((a) => a.id === x.applicationId))
    : byMer(all('SELECT * FROM install_requests ORDER BY created_at DESC'));
  const stores = byMer(all('SELECT * FROM stores ORDER BY created_at, id'));
  const alerts = side === 'EF' ? [] : byMer(all('SELECT * FROM alerts ORDER BY created_at DESC'));
  const devices = new Map(all('SELECT * FROM devices').map((x) => [x.serial, x]));
  const terminals = all('SELECT * FROM terminals');

  // ---- lịch sử
  const hist = new Map<string, Hist[]>();
  for (const r of db.prepare("SELECT * FROM audit_log WHERE outcome = 'OK' ORDER BY id").all() as any[]) {
    if (HIDE.has(r.action)) continue;
    const cust = r.actor_role === 'MA_ADMIN' || r.actor_role === 'MA_STAFF';
    if (!staff && !r.customer_note) continue;
    const who = r.actor_role === 'SYSTEM' ? 'Hệ thống' : r.actor_role === 'PARTNER' ? `${r.actor_name} (API)` : cust ? 'Khách hàng (MA)' : staff ? `${ROLE_TXT[r.actor_role] ?? ''} ${r.actor_name ?? ''}`.trim() : 'VietinBank';
    const act = staff ? (ACT[r.action] ?? r.customer_note ?? r.action) + (r.note ? `: ${r.note}` : '') : r.customer_note;
    const k = `${r.entity_type}:${r.entity_id}`;
    if (!hist.has(k)) hist.set(k, []);
    hist.get(k)!.push({ t: ms(r.at), who, act });
  }
  const h = (type: string, id: string) => hist.get(`${type}:${id}`) ?? [];
  const last = (l: Hist[], def: number) => (l.length ? l[l.length - 1].t : def);
  const rmv = (e: any) => {
    const s = staffById(d, e.rmvBy);
    const draft = e.rmvNote || e.rmvLimits ? { ...(limitsToUi(e.rmvLimits) ?? {}), prop: e.rmvProposal ?? 'APPROVE', note: e.rmvNote ?? '' } : undefined;
    if (draft && Array.isArray((draft as any).fn)) (draft as any).fn = Object.fromEntries((draft as any).fn.map((k: string) => [k, true]));
    return {
      rmv: e.rmvAt ? { by: `RM VHT ${s?.name ?? ''}, phòng VHT`, at: ms(e.rmvAt), prop: e.rmvProposal ?? 'APPROVE', note: e.rmvNote, limits: limitsToUi(e.rmvLimits), checks: ['Đã xem đánh giá hiệu quả POS, Ecom', 'Đã xem ý kiến RM, KSV chi nhánh', 'Đã rà soát lý do vào làn Đỏ (CIC, blacklist, MATCH)'] } : null,
      rmvDraft: draft, limits: limitsToUi(e.limits),
    };
  };
  const why = (e: any) => {
    const l = (e.scoreItems ?? []).filter((x: any) => x.points > 0).map((x: any) => `${x.label}${x.detail ? `: ${x.detail}` : ''} (+${x.points})`);
    if (e.laneCapped) l.push('Chỉ đăng ký VietQR, không áp dụng làn Đỏ');
    return l.length ? l : ['Không có yếu tố rủi ro'];
  };

  // ---- hồ sơ
  const uiApps = apps.map((a) => {
    const i = a.info ?? {};
    const u = a.ui ?? {};
    const rm = staffById(d, a.rmId);
    const hh = h('APPLICATION', a.id);
    const loaQty = (a.stores ?? []).reduce((x: number, s: any) => x + (s.loaQty ?? 0), 0);
    const list = (a.stores ?? []).map((s: any) => ({
      br: s.branchName ?? '', name: s.name, addr: s.address, acc: fmtAcc(s.accountNo), posN: Math.max(s.posQty ?? 0, s.aioQty ?? 0), loa: s.loaQty ?? 0,
      photo: s.photo?.file ?? false, gpsM: 20, devs: (s.devices ?? []).map((x: any) => x.serial), rev: s.revenue ? String(s.revenue) : '',
    }));
    const newAcc = a.noCif && a.cifDone ? fmtAcc(i.accounts?.[0]?.no) : '';
    const paper = a.signMethod === 'PAPER';
    const base: any = {
      id: a.id, code: a.code, src: a.src === 'EFAST' ? 'eFast' : a.src,
      info: {
        mst: a.taxCode, name: i.name, type: i.bizType, addr: i.address, mcc: i.mcc, mccSug: i.mcc, ind: i.vsic ? `VSIC ${i.vsic}` : '', vsic: i.vsic, rep: i.rep?.name, title: i.rep?.title, cccd: i.rep?.idNo,
        dob: i.rep?.dob, phone: fmtPhone(i.rep?.phone ?? a.ownerPhone), email: i.rep?.email ?? '', nameEn: i.nameEn, ...(u.info ?? {}), cif: a.cif ?? '', mismatchWhy: i.mccReason ?? '',
      },
      svc: svcToUi(a.svc, loaQty), sign: paper ? (a.custSigned ? 'paper' : 'none') : a.signMethod === 'IPAY' ? 'ipay' : 'efast', lane: String(a.lane).toLowerCase(), status: a.status,
      customerSigned: a.custSigned, bankSigned: a.bankSigned, bankSignAt: ms(a.bankSignAt) || null, created: ms(a.createdAt), updated: last(hh, ms(a.updatedAt)), signedAt: ms(a.signedAt) || null,
      stores: list, brs: u.brs ?? [], br0: u.br0 ?? '',
      ob: a.src === 'MA' ? { stores: u.ob?.stores ?? list, br0: u.br0 ?? '', accMode: a.accMode === 'PER_STORE' ? 'each' : a.accMode === 'ADVICE' && !a.adviceDone ? 'advice' : 'one', accOne: digits(a.stores?.[0]?.accountNo), admin: u.ob?.admin !== false, adm: u.ob?.adm ?? null } : undefined,
      note: a.status === 'tu_choi' ? (staff ? a.rejectReason : '') : a.returnInternal && !staff ? '' : a.returnReason ?? '', noCif: a.noCif, cifDone: a.cifDone, newAcc, newAccN: digits(newAcc),
      advice: a.accMode === 'ADVICE' && a.advice ? { needs: a.advice.needs ?? [], note: a.advice.note ?? '', time: a.advice.time ?? 'Giờ hành chính' } : undefined, adviceDone: a.adviceDone,
      branch: branchName(d, a.branchCode) ?? undefined, rm: rm?.name, refRm: a.refRm ? { code: a.refRm.code, name: a.refRm.name, br: branchName(d, a.refRm.branch) } : null,
      contract: a.contractNo ?? '', merchantId: a.merchantId, approvedAt: ms(a.approvedAt) || null, owner: a.ownerPhone, history: hh,
      maAdmin: a.src === 'MM' && a.admin ? { phone: a.admin.phone, name: a.admin.name, email: a.admin.email ?? '' } : undefined,
    };
    if (!staff) return a.returnInternal && a.status === 'tra_lai' ? { ...base, status: 'cho_rm', why: [] } : { ...base, why: [], afterSign: null };
    return {
      ...base, ...rmv(a), why: why(a), score: a.score, bankSignBy: a.bankSignBy, afterSign: a.lane === 'X' ? 'final' : 'cho_ksv', rmChecked: !!a.rmAt, rmNote: a.rmNote, rmAt: ms(a.rmAt) || null, ksvNote: a.ksvNote,
      approvedBy: a.approvedBy, supWhy: a.supWhy ?? '', notifyBr: a.notifyBr?.length ? a.notifyBr.map((x: string) => branchName(d, x)) : undefined, webOk: !!i.webReviewed, returnInternal: a.returnInternal,
    };
  });

  // ---- merchant, điểm bán
  const pending = (kind: string, st: string) => ({ GL: st === 'cho_gan' ? 'chờ giao, lắp' : 'chờ lắp đặt', LD: 'chờ NCC lắp đặt', KL: 'chờ đối tác kết nối' })[kind];
  const devLabels = (s: any) => {
    const out: string[] = [...(s.ui?.devices ?? [])];
    for (const x of installs.filter((y) => y.merchantId === s.merchantId)) {
      const it = (x.items ?? []).find((y: any) => y.storeId === s.id);
      if (!it) continue;
      const done = x.status === 'xong';
      if (x.kind === 'KL') out.push(...(done ? it.serials.map((sn: string) => `Loa thông báo ${x.vendor}, SN ${sn}, đã kết nối`) : [`Loa thông báo giao dịch ${x.vendor} × ${it.qty} (chờ đối tác kết nối)`]));
      else {
        const nm = x.kind === 'LD' ? `POS All in One ${x.vendor}` : 'POS thông thường';
        if (it.serials.length) out.push(...it.serials.map((sn: string, k: number) => `${nm}${x.kind === 'GL' ? ` ${devices.get(sn)?.model ?? ''}` : ''}, SN ${sn}, TID ${it.tids[k] ?? ''}${done ? '' : ` (${pending(x.kind, x.status)})`}`));
        else out.push(`${nm} × ${it.qty} (${pending(x.kind, x.status)})`);
      }
    }
    return out;
  };
  const date = (iso: string) => new Date(iso).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const uiMers = merchants.map((m) => {
    const rm = staffById(d, m.rmId);
    const list = stores.filter((s) => s.merchantId === m.id).map((s) => ({
      id: s.id, name: s.name, addr: s.address, acc: fmtAcc(s.accountNo), pttt: s.pttt, devices: devLabels(s), vac: s.vac ?? undefined, br: s.branchName && s.branchName !== 'Chi nhánh mặc định' ? s.branchName : '',
      status: s.status === 'ACTIVE' ? 'Hoạt động' : s.status === 'CLOSED' ? `Đã đóng từ ${date(m.closedAt ?? s.createdAt)}` : 'Tạm ngừng',
    }));
    for (const c of crs.filter((x) => x.merchantId === m.id && x.type === 'ADD_STORE' && !['xong', 'tu_choi'].includes(x.status))) {
      const s = c.payload.store;
      const dev = [...(s.loaQty ? [`Loa thông báo giao dịch ${m.svc.loaProvider ?? '9Pay'} × ${s.loaQty} (chờ duyệt)`] : []), ...(s.deviceType === 'REGULAR' ? ['POS thông thường × 1 (chờ duyệt)'] : s.deviceType === 'AIO' ? [`POS All in One ${m.svc.aioProvider ?? ''} × 1 (chờ duyệt)`] : [])];
      list.push({ id: `P-${c.id}`, name: s.name, addr: s.address, acc: fmtAcc(s.accountNo), pttt: [s.pttt.qr && 'VietQR', s.pttt.pos && 'Thẻ qua POS', s.pttt.ecom && 'Ecom'].filter(Boolean), devices: dev, vac: undefined, br: s.branchName !== 'Chi nhánh mặc định' ? s.branchName ?? '' : '', status: 'Chờ duyệt' });
    }
    const out: any = {
      id: m.id, mid: m.mid, name: m.name, mst: m.taxCode, cif: m.cif, rep: m.rep?.name ?? '', repTitle: m.rep?.title ?? '', cccd: m.rep?.idNo ?? '', mcc: m.mcc, addr: m.address,
      phone: fmtPhone(m.contact?.phone ?? m.rep?.phone), email: m.contact?.email ?? m.rep?.email ?? '', svc: svcToUi(m.svc, stores.filter((s) => s.merchantId === m.id).reduce((a, s) => a + (s.loaQty ?? 0), 0)),
      channel: m.channel === 'EFAST' ? 'eFast' : m.channel, contract: m.contractNo, created: ms(m.createdAt), rm: rm?.name, branch: branchName(d, m.branchCode), appId: m.applicationId, br0: m.ui?.br0 ?? '',
      stores: list, history: h('MERCHANT', m.id), closed: m.status === 'CLOSED', closedAt: ms(m.closedAt) || null,
    };
    if (staff) Object.assign(out, { lane: String(m.lane).toLowerCase(), closeWhy: m.closeReason, approver: m.approvedBy === 'Hệ thống' ? 'Hệ thống tự động' : m.approvedBy });
    return out;
  });

  // ---- yêu cầu sau onboarding
  const TYPE: Record<string, string> = { ADD_STORE: 'addStore', ADD_SERVICE: 'addSvc', CHANGE_GEN: 'change', CHANGE_SVC: 'svcChange' };
  const uiReqs = crs.map((c) => {
    const m = merchants.find((x) => x.id === c.merchantId);
    const hh = h('CHANGE_REQUEST', c.id);
    const storeId = c.type === 'ADD_STORE' ? (c.status === 'xong' ? stores.find((s) => s.merchantId === c.merchantId && s.name === c.payload.store.name)?.id : `P-${c.id}`) : undefined;
    const out: any = {
      id: c.id, code: c.code, type: c.ui?.type ?? TYPE[c.type], src: c.src, mid: c.merchantId, mname: m?.name ?? '', title: c.title, lane: String(c.lane).toLowerCase(), status: c.status,
      need: c.status === 'xong' && c.autoApproved ? 'SYS' : NEED[c.need] ?? c.need, afterNeed: NEED[c.afterNeed] ?? c.afterNeed, created: ms(c.createdAt), updated: last(hh, ms(c.updatedAt)), bank: c.needBankSign,
      payload: { ...(c.ui?.payload ?? {}), ...(storeId ? { storeId, signed: c.needBankSign } : {}) }, sign: c.signMode === 'PAPER' ? 'paper' : c.signMode === 'IPAY' ? 'ipay' : c.signMode === 'EFAST' ? 'efast' : undefined,
      custSigned: c.custSigned, bankSigned: c.bankSigned, bankSignAt: ms(c.bankSignAt) || null, history: hh, note: c.rejectReason ?? '', why: [],
      refRm: c.refRm ? { code: c.refRm.code, name: c.refRm.name, br: branchName(d, c.refRm.branch) } : undefined,
    };
    return staff ? { ...out, ...rmv(c), why: why(c), bankSignBy: c.bankSignBy, needLimits: c.needLimits } : out;
  });

  // ---- giao lắp POS, POS All in One, loa
  const uiIns = installs.map((x) => {
    const m = merchants.find((y) => y.id === x.merchantId);
    const a = apps.find((y) => y.id === x.applicationId);
    const rm = staffById(d, x.rmId ?? m?.rmId);
    const c = crs.find((y) => y.id === x.changeRequestId);
    const model = x.kind === 'KL' ? ({ Casso: 'Loa wifi, 4G', '9Pay': 'Loa 4G, pin sạc', Tingee: 'Loa wifi, kèm màn hình' } as any)[x.vendor] : ({ 'NCC A': 'Màn hình kép, máy in hóa đơn', 'NCC B': 'Cầm tay 4G, máy in', 'NCC C': 'Để bàn, ngăn kéo tiền' } as any)[x.vendor];
    return {
      kind: x.kind, id: x.id, code: x.code, mid: x.merchantId, appId: x.applicationId, reqId: x.changeRequestId, src: a ? (a.src === 'EFAST' ? 'eFast' : a.src) : c?.src ?? 'MA', lane: String(a?.lane ?? c?.lane ?? 'X').toLowerCase(),
      br: branchName(d, x.branchCode), rm: rm?.name ?? '', status: x.status, created: ms(x.createdAt), appt: x.appointmentAt ?? '', eta: x.deliveryDate ?? '', bb: (x.handoverFiles ?? []).join(', '), doneAt: ms(x.doneAt) || null,
      vendor: x.kind === 'GL' ? undefined : vendorKey(x.kind, x.vendor), vendorName: x.vendor ?? undefined, model, ref: x.vendorRef ?? 'đang cấp', api: [],
      stores: x.items.map((it: any) => { const s = stores.find((y) => y.id === it.storeId); return { sid: it.storeId, name: s?.name ?? '', addr: s?.address ?? '', vac: s?.vac ?? '', qty: it.qty, devs: it.serials }; }),
      history: h('INSTALL_REQUEST', x.id),
    };
  });

  // ---- cảnh báo
  const cfg = getScanConfig(d);
  const evKey = (v: string) => Object.keys(EVENT_KEY).find((k) => EVENT_KEY[k] === v) ?? null;
  const sup = new Map(all('SELECT * FROM supplement_requests').map((x) => [x.alertId, x]));
  const uiAlerts = alerts.filter((a) => staff || sup.has(a.id)).map((a) => {
    const m = merchants.find((x) => x.id === a.merchantId);
    const s = sup.get(a.id);
    const hh = h('ALERT', a.id);
    const out: any = {
      id: a.id, no: Number(a.code.slice(2)), kind: 'hs', mref: a.merchantId, mid: m?.mid, mname: m?.name, status: a.status, t: ms(a.createdAt), updated: last(hh, ms(a.createdAt)), doneAt: ms(a.doneAt) || null,
      custTitle: s?.title, custMsg: s?.body, sentAt: ms(s?.createdAt) || null, khDoc: (s?.files ?? []).join(', '), khAt: ms(s?.submittedAt) || null, title: s?.title ?? '', detail: s?.body ?? '', history: hh,
    };
    if (!staff) return { ...out, status: a.status === 'ghi_nhan' ? 'moi' : a.status };
    const k = evKey(a.eventType);
    return {
      ...out, kind: a.kind === 'SK' ? 'sk' : 'hs', key: a.ruleKey, k, title: a.title, detail: a.detail ?? (a.kind === 'SK' ? `Điểm rủi ro ${a.scoreBefore} → ${a.scoreAfter}, làn ${LANE_NAME[a.laneBefore as 'X']} → ${LANE_NAME[a.laneAfter as 'X']}.` : ''),
      src: a.source, sev: a.severity === 'HIGH' ? 'Cao' : 'Trung bình', cycle: a.cycle ?? 'Theo sự kiện', s0: a.scoreBefore, s1: a.scoreAfter, before: String(a.laneBefore).toLowerCase(), after: String(a.laneAfter).toLowerCase(),
      proposal: a.proposal === 'CLOSE' ? 'close' : a.proposal === 'OK' ? 'ok' : null, rmNote: a.rmNote,
    };
  });

  // ---- tài khoản, vai trò
  const users = all('SELECT phone, name, email, status, ui, draft FROM ma_users').filter((u) => staff || (actor && (u.phone === actor.id || links.some((x) => x.phone === u.phone && mids.has(x.merchantId)))))
    .map((u) => ({ phone: u.phone, phoneFmt: fmtPhone(u.phone), name: u.name, email: u.email ?? '', type: u.ui?.type ?? '', efast: u.ui?.efast, profile: u.phone === actor?.id ? u.ui?.profile : undefined, draft: u.phone === actor?.id ? u.draft : null }));
  const members = links.filter((x) => mids.has(x.merchantId)).map((x) => ({ id: x.id, mid: x.merchantId, phone: x.phone, role: x.role === 'ADMIN' ? 'admin' : 'staff', owner: x.owner, stores: x.storeIds, status: String(x.status).toLowerCase() }));

  const esOwner = side === 'MA' && actor ? `efSign:${actor.id}` : kvGet<string>(d, 'efSignLast');
  return {
    users, apps: uiApps, merchants: uiMers, reqs: uiReqs, alerts: uiAlerts, members,
    inst: uiIns.filter((x) => x.kind === 'GL'), aioq: uiIns.filter((x) => x.kind === 'LD'), loaq: uiIns.filter((x) => x.kind === 'KL'),
    posStock: staff ? [...devices.values()].filter((x) => x.type === 'REGULAR').map((x) => ({ model: x.model, sn: x.serial, br: branchName(d, x.stockBranch), st: ({ IN_STOCK: 'kho', RESERVED: 'giu', IN_USE: 'dung' } as any)[x.status] ?? 'loi', ref: x.status === 'RESERVED' ? `giữ cho ${x.ref}` : x.note ?? x.ref ?? '' })) : [],
    tids: Object.fromEntries(terminals.filter((t) => t.status !== 'INACTIVE').map((t) => [t.serial, t.tid])),
    mon: { x: cfg.cycleX, v: cfg.cycleV, d: cfg.cycleD, sample: cfg.samplePct, rules: Object.fromEntries(RULE_KEY.map((k, i) => [k, cfg.rules.includes(SCAN_RULES[i])])), ev: Object.fromEntries(Object.keys(EVENT_KEY).map((k) => [k, cfg.events.includes(EVENT_KEY[k])])), lastRun: ms(cfg.lastRun) || null },
    feesExtra: kvGet(d, 'feesExtra'), efSign: esOwner ? kvGet(d, esOwner) : null, efl: kvGet(d, 'efl'), ef,
    cif: staff ? Object.fromEntries(apps.filter((a) => a.noCif && a.cifDone).map((a) => [a.taxCode, a.cif])) : {},
  };
}
