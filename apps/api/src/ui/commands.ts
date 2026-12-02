/**
 * Lệnh của giao diện: đổi dữ liệu màn hình sang lệnh nghiệp vụ rồi gọi service lõi (máy trạng thái, phân quyền, khóa lạc quan, nhật ký).
 * Không tự cập nhật trạng thái hồ sơ ở đây.
 */
import { AppError, badRequest, EVENT_POINTS, forbidden, hasCard, laneFromScore, laneUp, LANE_NAME, rule, SYSTEM_ACTOR, type Actor, type Lane } from '@map/core';
import { js } from '../db/index.js';
import { hashPassword, PASSWORD_RULE } from '../lib/auth.js';
import { loadApplication, loadByCode, loadMerchant, mapRow, requireRole } from '../lib/repo.js';
import { codes, tx, uid } from '../lib/store.js';
import { nowIso, type Deps } from '../lib/deps.js';
import * as appSvc from '../services/applicationService.js';
import * as approval from '../services/approvalService.js';
import * as crSvc from '../services/changeRequestService.js';
import * as dev from '../services/deviceService.js';
import * as mon from '../services/monitoringService.js';
import { DEMO_PASS } from './demoSeed.js';
import { kvGet, kvSet } from './kv.js';
import { digits, EVENT_KEY, feesToCore, fmtAcc, limitsToCore, ms, RULE_KEY, storeToCore, svcToCore } from './map.js';

type Cmd = (d: Deps, a: Actor, b: any) => unknown | Promise<unknown>;
const now = (d: Deps) => d.clock.now().getTime();
const six = () => String(100000 + Math.floor(Math.random() * 900000));
const ma = (a: Actor) => { if (a.kind !== 'MA') throw forbidden('Chức năng dành cho khách hàng trên MA.'); };
/** Bản trải nghiệm: mã OTP là 6 chữ số bất kỳ (mockup). */
const otp = (v: unknown) => { if (!/^\d{6}$/.test(String(v ?? ''))) throw badRequest('Nhập đủ 6 chữ số OTP.'); };
const reg = (d: Deps, table: string, id: string, ui: unknown) => d.db.prepare(`UPDATE ${table} SET ui = ? WHERE id = ?`).run(js(ui), id);
const kindOf = (d: Deps, id: string): approval.TargetKind => (d.db.prepare('SELECT 1 FROM change_requests WHERE id = ? OR code = ?').get(id, id) ? 'CHANGE_REQUEST' : 'APPLICATION');

// ---------------------------------------------------------------- MA: hồ sơ đăng ký

/** Tài khoản đã chọn: số 8888 của bản trải nghiệm là tài khoản đầu tiên theo CIF. */
const pickAcc = (accounts: Array<{ no: string }>, v: unknown) => { const n = digits(v); return n === '8888' ? accounts[0]?.no : n; };

/** Khách hàng gửi hồ sơ từ các bước đã khai trên MA, eFast: tạo hồ sơ, kiểm tra giấy tờ, điểm bán, tài khoản, rồi ký hoặc chuyển chi nhánh. */
async function submitApplication(d: Deps, a: Actor, draft: any, sign: string, src: 'MA' | 'EFAST') {
  const info = draft.info ?? {};
  const svc = svcToCore(draft.svc ?? {});
  const taxCode = String(info.mst ?? '').trim();
  if (!taxCode) throw rule('MSG-I02');
  // Rút hồ sơ khỏi chi nhánh rồi gửi lại: dùng tiếp hồ sơ nháp cũ, không tạo trùng
  const old = d.db.prepare("SELECT * FROM applications WHERE owner_phone = ? AND tax_code = ? AND status = 'draft' AND src = ? ORDER BY created_at DESC").get(a.id, taxCode, src) as any;
  let app: any;
  if (old) app = await appSvc.updateMa(d, a, old.code, { svc });
  else app = ((await appSvc.createMa(d, a, { svc, taxCode })) as any).application;
  if (src === 'EFAST') d.db.prepare("UPDATE applications SET src = 'EFAST' WHERE id = ?").run(app.id);
  for (const t of ['DKKD', 'CCCD'] as const) {
    if (!app.info?.docs?.[t.toLowerCase()]?.verified) app = ((await appSvc.uploadDocument(d, a, app.code, { type: t, fileName: t === 'DKKD' ? draft.ocr?.dk : draft.ocr?.cccd })) as any).application;
  }
  const accounts = app.info?.accounts ?? [];
  const advice = !!draft.advice;
  const accMode = advice ? 'ADVICE' : draft.accMode === 'each' ? 'PER_STORE' : 'ONE';
  const one = app.noCif ? undefined : pickAcc(accounts, draft.accOne);
  const stores = (draft.stores ?? []).map((s: any) => storeToCore(s, svc, app.noCif || advice ? '' : accMode === 'PER_STORE' ? pickAcc(accounts, s.acc) : one));
  const adm = draft.admin === false && draft.adm ? { name: String(draft.adm.name).trim(), phone: digits(draft.adm.phone), email: String(draft.adm.email).trim() } : undefined;
  const branch = draft.branch ? (d.db.prepare('SELECT code FROM branches WHERE name = ?').get(draft.branch) as any)?.code : undefined;
  app = await appSvc.updateMa(d, a, app.code, {
    accMode, accountNo: accMode === 'ONE' && !app.noCif ? one : undefined, stores, mcc: info.mcc, mccReason: info.mismatchWhy || undefined, branches: (draft.brs ?? []).map((n: string) => ({ name: n })),
    ...(advice ? { advice: draft.advice } : {}), ...(adm ? { admin: adm } : {}), refRmCode: draft.refRm || undefined, branchChoice: branch,
  });
  const { cif: _c, ...uiInfo } = info;
  reg(d, 'applications', app.id, { info: uiInfo, brs: draft.brs ?? [], br0: draft.br0 ?? '', ob: { stores: draft.stores ?? [], admin: draft.admin !== false, adm: draft.adm ?? null } });
  const method = sign === 'efast' ? 'EFAST' : sign === 'ipay' ? 'IPAY' : 'BRANCH';
  const r: any = appSvc.maSign(d, a, app.code, { method });
  if (r.signRequest) crSvc.handleSignResult(d, r.signRequest.signRequestId, 'SIGNED');
  return { id: app.id, code: app.code };
}

const takeEfSign = (d: Deps, a: Actor, kind: 'app' | 'pl') => {
  const r = kvGet(d, `efSign:${a.id}`);
  if (!r || r.status !== 'signed' || (r.kind === 'pl') !== (kind === 'pl')) throw new AppError(422, 'RULE_VIOLATION', 'Chưa có chữ ký của người đại diện trên eFast.');
  kvSet(d, `efSign:${a.id}`, null);
};

const maCmds: Record<string, Cmd> = {
  saveDraft: (d, a, b) => { ma(a); d.db.prepare('UPDATE ma_users SET draft = ? WHERE phone = ?').run(js(b.draft ?? null), a.id); return { ok: true }; },
  obSubmit: async (d, a, b) => {
    ma(a);
    if (b.sign === 'efast') takeEfSign(d, a, 'app');
    if (b.sign === 'ipay') otp(b.otp);
    return submitApplication(d, a, b.draft, b.sign, 'MA');
  },
  obWithdraw: (d, a, b) => {
    ma(a);
    const x = loadApplication(d, b.id, a);
    // Khách chưa có CIF: rút về nháp để khai lại, chữ ký số vẫn bị chặn vì chưa có CIF (BR-02)
    if (x.noCif) throw rule('MSG-K01');
    appSvc.maWithdrawBranch(d, a, b.id);
    return { ok: true };
  },
  obResubmit: (d, a, b) => { ma(a); appSvc.resubmit(d, a, b.id, { note: b.note }); return { ok: true }; },
  addStore: (d, a, b) => {
    ma(a);
    if (b.sign === 'efast') takeEfSign(d, a, 'pl');
    const m = loadMerchant(d, b.mid, a);
    const f = b.f;
    const annex = f.dev === 'pos';
    const acc = digits(f.acc) || digits((d.db.prepare('SELECT account_no FROM stores WHERE merchant_id = ? LIMIT 1').get(m.id) as any)?.account_no);
    const r: any = crSvc.createChangeRequest(d, a, m.id, {
      type: 'ADD_STORE', refRmCode: f.refRm || undefined, signMethod: !annex ? undefined : b.sign === 'efast' ? 'EFAST' : b.sign === 'ipay' ? 'IPAY' : 'BRANCH',
      store: { name: f.name, address: f.addr, branchName: f.br || undefined, mcc: f.mcc, accountNo: acc, loaQty: Number(f.loa) || 0, deviceType: f.dev === 'pos' ? 'REGULAR' : f.dev === 'aio' ? 'AIO' : 'NONE', otherProvince: !!f.far, pttt: { qr: !!f.qr, pos: !!(f.posNd || f.intl), ecom: !!f.ecom } },
    });
    if (r.signRequest) crSvc.handleSignResult(d, r.signRequest.signRequestId, 'SIGNED');
    const cr = crSvc.reloadCr(d, r.changeRequest.id);
    return { code: cr.code, status: cr.status };
  },
  addSvc: (d, a, b) => {
    ma(a);
    if (b.sign === 'efast') takeEfSign(d, a, 'pl');
    const s = b.payload.s;
    const r: any = crSvc.createChangeRequest(d, a, b.mid, {
      type: 'ADD_SERVICE', svc: { ...svcToCore(s), qr: !!b.addQr }, storeIds: b.payload.stores, loaQty: b.payload.loaN ?? {}, refRmCode: b.payload.refRm?.code,
      signMethod: b.sign === 'efast' ? 'EFAST' : b.sign === 'ipay' ? 'IPAY' : 'BRANCH',
    });
    reg(d, 'change_requests', r.changeRequest.id, { payload: { s: { ...s, qr: !!b.addQr }, stores: b.payload.stores, loaN: b.payload.loaN } });
    if (r.signRequest) crSvc.handleSignResult(d, r.signRequest.signRequestId, 'SIGNED');
    return { code: r.changeRequest.code };
  },
  instOk: (d, a, b) => {
    ma(a);
    otp(b.otp);
    const ir = dev.loadInstall(d, b.id, a);
    return dev.customerConfirm(d, a, b.id, { otp: d.config.demo ? ir.otp : b.otp });
  },
  fdUp: (d, a, b) => {
    ma(a);
    const s = d.db.prepare('SELECT code FROM supplement_requests WHERE alert_id = ?').get(b.id) as any;
    return mon.customerSupplement(d, a, s?.code ?? '', { files: [b.file] });
  },
  // Yêu cầu ký trên eFast (hợp đồng, phụ lục): MA gửi, cổng eFast ký
  esSend: (d, a, b) => {
    ma(a);
    const r = { ...b.req, owner: a.id, code: six(), t: now(d), status: 'pending' };
    kvSet(d, `efSign:${a.id}`, r);
    kvSet(d, 'efSignLast', `efSign:${a.id}`);
    return r;
  },
  esCancel: (d, a) => { ma(a); kvSet(d, `efSign:${a.id}`, null); return { ok: true }; },
};

// ---------------------------------------------------------------- MM

/** Phát hiện của lần quét (mockup): hồ sơ theo quy tắc, sự kiện theo danh sách theo dõi; mỗi merchant, mỗi loại chỉ báo một lần. */
export function scanFindings(d: Deps) {
  const cfg = mon.getScanConfig(d);
  const out: Array<{ status: string }> = [];
  const seen = (id: string, key: string) => !!d.db.prepare('SELECT 1 FROM alerts WHERE merchant_id = ? AND rule_key = ?').get(id, key);
  const add = (m: any, key: string, x: any) => { if (!seen(m.id, key)) { const r = mon.insertAlert(d, { m, ruleKey: key, source: 'Quét hồ sơ định kỳ', status: 'moi', ...x }); if (r) out.push(r); } };
  const on = (k: string) => cfg.rules.includes(mon.SCAN_RULES[RULE_KEY.indexOf(k)]);
  const ms_ = d.db.prepare("SELECT * FROM merchants WHERE status = 'ACTIVE' ORDER BY created_at DESC").all().map(mapRow) as any[];
  ms_.forEach((m, k) => {
    const c = `Kỳ ${m.lane === 'X' ? cfg.cycleX : m.lane === 'V' ? cfg.cycleV : cfg.cycleD} tháng`;
    const s = d.db.prepare('SELECT * FROM stores WHERE merchant_id = ? ORDER BY created_at, id LIMIT 1').get(m.id) as any;
    if (on('docs') && (m.svc.pos || m.svc.aio)) add(m, 'bb', { kind: 'HS', title: 'Thiếu biên bản giao nhận thiết bị POS', detail: `Điểm bán ${s?.name} chưa có biên bản giao nhận ký hai bên.`, severity: 'MEDIUM', cycle: c });
    if (on('feeSys') && m.svc.pos && m.svc.intl) add(m, 'fee', { kind: 'HS', title: 'Phí thẻ quốc tế trên hệ thống 1,6% khác phụ lục 1,8%', detail: 'Cấu hình phí TID khác phụ lục đã ký, RM điều chỉnh trên hệ thống.', severity: 'HIGH', cycle: c });
    if (on('acc') && k % 2 === 1) add(m, 'acc', { kind: 'HS', title: 'Tài khoản báo có không đứng tên merchant', detail: `Tài khoản ${fmtAcc(s?.account_no)} đứng tên cá nhân, cần bổ sung ủy quyền hoặc đổi tài khoản.`, severity: 'HIGH', cycle: c });
    if (on('docs') && m.applicationId) add(m, 'dkkd', { kind: 'HS', title: 'Thiếu bản đối chiếu ĐKKD có dấu', detail: 'Hồ sơ duyệt tự động, cần bổ sung bản scan ĐKKD đóng dấu.', severity: 'MEDIUM', cycle: c });
  });
  const xs = ms_.filter((m) => m.lane === 'X');
  xs.slice(0, Math.max(1, Math.round((xs.length * cfg.samplePct) / 100))).forEach((m) =>
    add(m, 'mau', { kind: 'HS', title: 'Chọn mẫu rà soát hồ sơ làn Xanh tự duyệt', detail: `Mẫu ${cfg.samplePct}%: kiểm tra giấy tờ gốc, ảnh điểm bán GPS, đối chiếu biểu phí.`, severity: 'MEDIUM', cycle: 'Chọn mẫu' }));
  const plan = ['cccd', 'cic', 'dkdn', 'bl', 'period', 'mst', 'simo'];
  const act = plan.filter((k) => cfg.events.includes(EVENT_KEY[k]));
  const SRC: Record<string, [string, string]> = {
    cccd: ['CCCD người đại diện hết hạn', 'Ngày hết hạn CCCD trên hồ sơ'], dkdn: ['CSDL ĐKDN thay đổi người đại diện', 'CSDL quốc gia ĐKDN'], mst: ['MST tạm ngừng hoạt động', 'CSDL quốc gia ĐKDN'],
    bl: ['Bị thêm vào blacklist VietinBank', 'Blacklist nội bộ'], simo: ['Bị thêm vào danh sách SIMO', 'NHNN'], cic: ['Nhóm nợ CIC chuyển nhóm 3', 'CIC'], period: ['Đến kỳ rà soát định kỳ', 'Lịch rà soát theo làn'],
  };
  ms_.forEach((m, i) => {
    const k = plan.find((x, j) => act.includes(x) && (i + j) % plan.length === 0) ?? act[i % Math.max(1, act.length)];
    if (!k || (k === 'period' && m.lane === 'X')) return;
    const type = EVENT_KEY[k];
    const p0 = EVENT_POINTS[type] ?? 0;
    const card = hasCard(m.svc);
    const after = m.score + (card ? p0 : Math.min(p0, 40));
    const to: Lane = laneFromScore(after, card).lane;
    const laneAfter = laneUp(m.lane, to) ? to : m.lane;
    const need = laneAfter !== m.lane || p0 >= 60 || k === 'period';
    add(m, `EV:${type}`, {
      kind: 'SK', eventType: type, title: SRC[k][0], source: SRC[k][1], severity: p0 >= 60 ? 'HIGH' : 'MEDIUM', cycle: k === 'period' ? `Kỳ ${m.lane === 'V' ? cfg.cycleV : cfg.cycleD} tháng` : 'Theo sự kiện',
      scoreAfter: after, laneAfter, status: need ? 'moi' : 'ghi_nhan',
      detail: `Điểm rủi ro ${m.score} → ${after}, ${laneAfter !== m.lane ? `làn ${LANE_NAME[m.lane as Lane]} → ${LANE_NAME[laneAfter as Lane]}` : 'làn không đổi'}.`,
    });
  });
  return { n: out.length, nk: out.filter((x) => x.status === 'moi').length };
}

/** Hiệu quả POS theo bảng 14 loại thẻ của màn hình, tham số RM sửa trong `pe`. */
function posAdd(mcc: string, ecom: boolean, aio: boolean, rates: Record<string, number>, pe: any, cards: Array<{ card: string; rate: number }>, out: readonly number[]) {
  const g = (k: string, def: number) => { const v = pe?.[k]; return v != null && v !== '' ? parseFloat(String(v).replace(/\./g, '').replace(',', '.')) || 0 : def; };
  const w = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 0, 0, 0, 0];
  const sum = (ds: number, r: number[]) => r.reduce((s, x, i) => s + Math.round((ds * w[i] * x) / 10000), 0);
  const inR = cards.map((c) => rates[c.card] ?? c.rate);
  const ds0 = g('ds0', 0), ds1 = g('ds1', 60e6), tx0 = g('tx0', 0), tx1 = g('tx1', 300);
  const inc0 = sum(ds0, inR) + (ecom ? tx0 * 2000 : 0) + g('oth0', 0);
  const inc1 = sum(ds1, inR) + (ecom ? tx1 * 2000 + 700000 : 0) + g('oth1', 0);
  const c0 = sum(ds0, [...out]) + (ecom ? tx0 * 1500 : 0);
  const c1 = sum(ds1, [...out]) + (ecom ? tx1 * 1500 : 0) + 9e6 * g('nNew', 1) + 2e6 * g('nOld', 0) + g('fixU', 100000) * g('fixN', 1) + g('media', 0);
  void aio; void mcc;
  return inc1 - c1 - (inc0 - c0);
}

async function uc3Submit(d: Deps, a: Actor, dr: any) {
  requireRole(a, ['RM'], 'Chỉ RM khai báo merchant mới.');
  const core = await import('@map/core');
  const i = dr.info;
  const svc = svcToCore(dr.svc);
  const fees = feesToCore(i.mcc, svc, dr.fees ?? {});
  if (fees.over) throw rule('MSG-M19', fees.over);
  const explain = String(dr.explain ?? '').trim();
  if (svc.pos && posAdd(i.mcc, svc.ecom, !!svc.aio, fees.pos, dr.pe, core.cardFees(i.mcc, 'pos'), core.FEE_OUT) < 0 && !explain) throw rule('MSG-M21');
  const code = String(dr.code ?? '');
  if (!/^HS\d+$/.test(code) || d.db.prepare('SELECT 1 FROM applications WHERE code = ?').get(code)) throw badRequest('Mã hồ sơ không hợp lệ, khai báo lại.');
  const accounts = (d.sim.coreLookup(i.mst) as any)?.accounts ?? [];
  const acc = (s: any) => pickAcc(accounts, dr.accMode === 'each' ? s.acc || dr.acc : dr.acc);
  const ad = dr.adm ?? {};
  const ex = d.db.prepare('SELECT name, email FROM ma_users WHERE phone = ?').get(digits(ad.phone)) as any;
  const admin = { phone: digits(ad.phone), name: ex?.name ?? String(ad.name ?? '').trim(), email: ex?.email ?? String(ad.email ?? '').trim() };
  if (!/^0\d{9}$/.test(admin.phone) || !admin.name) throw rule('MSG-T07');
  const paper = dr.ch === 'cn';
  if (paper && !dr.scan) throw new AppError(422, 'RULE_VIOLATION', 'Tải bản scan hợp đồng khách hàng đã ký.');
  const r: any = await appSvc.createMm(d, a, {
    taxCode: i.mst, svc, mcc: i.mcc, mccReason: i.mismatchWhy || undefined, webReviewed: !!dr.webOk, stores: dr.stores.map((s: any) => storeToCore(s, svc, acc(s))), fees: { pos: fees.pos, raw: fees.raw }, feeLow: fees.low,
    // Hiệu quả đã kiểm theo bảng 14 loại thẻ ở trên
    efficiencyNote: explain || 'Theo bảng đánh giá hiệu quả POS RM khai báo', admin, branches: (dr.brs ?? []).map((n: string) => ({ name: n })),
    rmNote: `RM đã gặp trực tiếp khách hàng, xác minh giấy tờ bản gốc và điểm bán. Đề nghị phê duyệt.${explain ? ` Giải trình lợi nhuận âm: ${explain}` : ''}`,
  }, { code });
  const app = r.application;
  for (const t of ['DKKD', 'CCCD'] as const) if (!app.info?.docs?.[t.toLowerCase()]?.verified) await appSvc.uploadDocument(d, a, code, { type: t });
  const { cif: _c, core: _k, ...info } = i;
  reg(d, 'applications', app.id, { info, brs: dr.brs ?? [], br0: dr.br0 ?? '', eff: { profit: dr.profit } });
  const s: any = appSvc.mmSend(d, a, code, { signMethod: paper ? 'PAPER' : dr.ch === 'ipay' ? 'IPAY' : 'EFAST', file: dr.scan });
  if (s.signRequest) crSvc.handleSignResult(d, s.signRequest.signRequestId, 'SIGNED');
  return { id: app.id, code };
}

const rmvInput = (v: any) => ({ checks: v.checks, limits: limitsToCore(v.limits), proposal: v.prop, note: v.note });

const mmCmds: Record<string, Cmd> = {
  reserveCode: (d, a) => { requireRole(a, ['RM']); return { code: codes.hs(d.db) }; },
  uc3Submit: (d, a, b) => uc3Submit(d, a, b.draft),
  cifOpen: (d, a, b) => {
    requireRole(a, ['RM']);
    const x = loadApplication(d, b.id, a);
    // Bản trải nghiệm: mô phỏng CIF, tài khoản RM vừa mở trên core banking
    if (d.config.simApi && !d.sim.openedCif.has(x.taxCode)) {
      const n = String(now(d)).slice(-5);
      d.sim.openedCif.set(x.taxCode, { cif: `3002${n}`, accounts: [{ no: `1110060${n}`, branches: [x.branchCode ?? 'HN'] }] });
    }
    return appSvc.cifConfirm(d, a, b.id);
  },
  adviceDone: (d, a, b) => {
    const x = loadApplication(d, b.id, a);
    return appSvc.adviceConfirm(d, a, b.id, { accounts: (x.stores ?? []).map((_: any, i: number) => ({ index: i, accountNo: digits(b.mode === 'each' ? b.each?.[i] || b.one : b.one) })), note: b.note });
  },
  k1Send: (d, a, b) => appSvc.branchPaperUpload(d, a, b.id, { file: b.file }),
  k1Cancel: (d, a, b) => appSvc.customerNotSign(d, a, b.id, { reason: 'Khách hàng không ký hợp đồng, hồ sơ đã hủy' }),
  gdDone: (d, a, b) => approval.bankPaperUpload(d, kindOf(d, b.id), b.id, a, { file: b.file }),
  rmSubmit: (d, a, b) => approval.rmSubmit(d, b.id, a, { note: b.note, efficiencyNote: b.note }),
  reject: (d, a, b) => (kindOf(d, b.id) === 'APPLICATION' && b.mode === 'bs' ? approval.returnToCustomer(d, b.id, a, { reason: b.note }) : approval.reject(d, kindOf(d, b.id), b.id, a, { reason: b.note })),
  approve: (d, a, b) => approval.approve(d, kindOf(d, b.id), b.id, a, { note: b.note, limits: limitsToCore(b.limits) }),
  rmvSubmit: (d, a, b) => approval.rmvSubmit(d, kindOf(d, b.id), b.id, a, rmvInput(b)),
  rmvReturn: (d, a, b) => {
    const k = kindOf(d, b.id);
    approval.rmvSaveDraft(d, k, b.id, a, rmvInput(b));
    return approval.rmvReturnBranch(d, k, b.id, a, { reason: b.note });
  },
  tscReturn: (d, a, b) => approval.tscReturnRmv(d, kindOf(d, b.id), b.id, a, { reason: b.note }),
  bankSign: (d, a, b) => {
    otp(b.otp);
    const r: any = approval.bankSignBatch(d, a, b.ids.map((id: string) => ({ type: kindOf(d, id), code: id })), { certificate: b.certificate });
    const bad = r.results.find((x: any) => !x.ok);
    if (bad && !r.signed) throw new AppError(422, 'RULE_VIOLATION', bad.error?.message ?? 'Chưa ký được văn bản.');
    return { signed: r.signed, results: r.results };
  },
  reqPaperUp: (d, a, b) => crSvc.custPaperUpload(d, a, b.id, { file: b.file }),
  // Giao lắp POS thông thường
  instAssign: (d, a, b) => tx(d, () => { for (const x of b.items) dev.assignDevice(d, a, b.id, { storeId: x.storeId, serial: x.serial }); return { ok: true }; }),
  instAppt: (d, a, b) => dev.appointment(d, a, b.id, { at: b.at }),
  instDone: (d, a, b) => { dev.handover(d, a, b.id, { files: [b.file] }); return { ok: true }; },
  partnerStep: (d, a, b) => { requireRole(a, ['RM', 'GDV', 'KSV', 'BGD', 'TSC_RM', 'TSC_KSV', 'TSC_ADMIN']); dev.loadInstall(d, b.id, a); return partnerNext(d, b.id); },
  // Giám sát, cảnh báo
  alert: (d, a, b) => {
    const r: any = mon.alertAction(d, a, b.id, b.action, b.body ?? {});
    return { msgCode: r.msgCode };
  },
  monRun: (d, a) => {
    const r = mon.runScan(d, a);
    const f = tx(d, () => scanFindings(d));
    return { n: r.created.length + f.n, nk: r.created.filter((x: any) => x.status === 'moi').length + f.nk };
  },
  monCfg: (d, a, b) => mon.updateScanConfig(d, a, {
    cycleX: Number(b.mon.x), cycleV: Number(b.mon.v), cycleD: Number(b.mon.d), samplePct: Number(b.mon.sample),
    rules: RULE_KEY.map((k, i) => (b.mon.rules[k] ? mon.SCAN_RULES[i] : '')).filter(Boolean), events: Object.keys(EVENT_KEY).filter((k) => b.mon.ev[k]).map((k) => EVENT_KEY[k]),
  }),
  feeAdd: (d, a, b) => {
    requireRole(a, ['TSC_ADMIN'], 'Chức năng này do TSC admin quản lý.');
    if (!b.row?.name || !b.row?.rate || !b.row?.cv || !b.cv?.link) throw badRequest('Nhập khoản phí, mức phí, số và link công văn.');
    if (!/^https?:\/\//i.test(b.cv.link)) throw badRequest('Link công văn phải bắt đầu bằng http:// hoặc https://.');
    const x = kvGet(d, 'feesExtra') ?? { cvs: [], rows: [] };
    if (!x.cvs.some((c: any) => c.cv === b.cv.cv)) x.cvs.push(b.cv);
    x.rows.push(b.row);
    kvSet(d, 'feesExtra', x);
    return { ok: true };
  },
};

/** Trạng thái tiếp theo của NCC, đối tác loa (bản trải nghiệm mô phỏng callback API). */
export function partnerNext(d: Deps, id: string) {
  const x = dev.loadInstall(d, id, SYSTEM_ACTOR);
  const day = new Date(now(d) + 864e5).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  if (['gui_ncc', 'gui_dt'].includes(x.status)) {
    const r = dev.applyPartnerEvent(d, x.code, 'order.accepted', { appointment: `09:00, ${day}`, deliveryDate: day, vendorRef: x.vendorRef ?? `${String(x.vendor).replace('NCC ', '').toUpperCase()}-${String(now(d)).slice(-6)}` });
    reg(d, 'install_requests', x.id, { acceptedAt: now(d) });
    return { to: r.to };
  }
  if (x.status === 'xong') return { to: 'xong' };
  return { to: dev.applyPartnerEvent(d, x.code, x.kind === 'LD' ? 'order.installed' : 'speaker.connected', {}).to };
}

/** Nhịp tự động như mockup: NCC 12 giây rồi 25 giây, loa 10 giây rồi 20 giây. */
export function demoTick(d: Deps) {
  for (const x of d.db.prepare("SELECT * FROM install_requests WHERE kind != 'GL' AND status != 'xong'").all().map(mapRow) as any[]) {
    const first = x.status === 'gui_ncc' || x.status === 'gui_dt';
    const due = first ? ms(x.createdAt) + (x.kind === 'LD' ? 12e3 : 10e3) : (x.ui?.acceptedAt ?? 0) + (x.kind === 'LD' ? 25e3 : 20e3);
    if (due <= now(d)) partnerNext(d, x.id);
  }
}

// ---------------------------------------------------------------- Không cần đăng nhập: đăng ký, quên mật khẩu, cổng eFast giả lập

type Pub = (d: Deps, b: any) => unknown | Promise<unknown>;
const user = (d: Deps, p: unknown) => d.db.prepare('SELECT * FROM ma_users WHERE phone = ?').get(digits(p)) as any;
const live = (d: Deps, r: any, ttl: number) => r && r.status === 'pending' && now(d) - r.t <= ttl;
const efSigner = { phone: '0915888666', tax: '0109988776' };
const AK = { phone: '0937246810', name: 'Đinh Thị Khánh', email: 'ketoan@ankhang.vn', logins: ['ankhang.admin', '0108123456'] };

export const publicCmds: Record<string, Pub> = {
  regCheck: (d, b) => {
    if (!/^0\d{9}$/.test(digits(b.phone))) throw badRequest('Số điện thoại gồm 10 chữ số, bắt đầu bằng 0.');
    if (user(d, b.phone)) throw new AppError(422, 'RULE_VIOLATION', 'Số điện thoại đã có tài khoản. Đăng nhập hoặc dùng Quên mật khẩu.');
    return { ok: true };
  },
  register: (d, b) => {
    publicCmds.regCheck(d, b);
    otp(b.otp);
    const name = String(b.name ?? '').trim();
    if (!name || name.length > 100) throw badRequest('Nhập họ và tên.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email ?? ''))) throw badRequest('Email chưa đúng định dạng.');
    if (!PASSWORD_RULE.test(String(b.pass ?? ''))) throw badRequest('Mật khẩu chưa đạt yêu cầu.');
    d.db.prepare('INSERT INTO ma_users (phone, name, email, password_hash, created_at, ui) VALUES (?,?,?,?,?,?)').run(digits(b.phone), name, String(b.email).trim(), hashPassword(b.pass), nowIso(d), js({ type: b.type }));
    return { ok: true };
  },
  forgotCheck: (d, b) => { if (!user(d, b.phone)) throw badRequest('Không tìm thấy tài khoản với số điện thoại này.'); return { ok: true }; },
  forgot: (d, b) => {
    publicCmds.forgotCheck(d, b);
    otp(b.otp);
    if (!PASSWORD_RULE.test(String(b.pass ?? ''))) throw badRequest('Mật khẩu chưa đạt yêu cầu.');
    d.db.prepare("UPDATE ma_users SET password_hash = ?, fail_count = 0, locked = 0, status = 'ACTIVE' WHERE phone = ?").run(hashPassword(b.pass), digits(b.phone));
    return { ok: true };
  },
  // Ký hợp đồng, phụ lục trên eFast
  esResult: (d, b) => {
    const key = kvGet<string>(d, 'efSignLast') ?? '';
    const r = kvGet(d, key);
    if (!live(d, r, 900e3)) throw new AppError(422, 'RULE_VIOLATION', 'Yêu cầu ký đã hết hạn. Gửi lại yêu cầu từ Merchant Portal.');
    if (b.ok) otp(b.otp);
    kvSet(d, key, { ...r, status: b.ok ? 'signed' : 'denied', at: now(d) });
    return { ok: true };
  },
  // Liên kết MA với eFast (An Khang)
  eflSend: (d, b) => {
    if (!AK.logins.includes(String(b.user ?? '').trim())) throw badRequest('Không tìm thấy doanh nghiệp trên eFast. Bản trải nghiệm: dùng ankhang.admin hoặc 0108123456.');
    const r = { user: AK.logins[0], code: six(), t: now(d), status: 'pending' };
    kvSet(d, 'efl', r);
    return r;
  },
  eflCancel: (d) => { kvSet(d, 'efl', null); return { ok: true }; },
  eflResult: (d, b) => {
    const r = kvGet(d, 'efl');
    if (!live(d, r, 600e3)) throw new AppError(422, 'RULE_VIOLATION', 'Yêu cầu đã hết hạn. Gửi lại yêu cầu từ Merchant Portal.');
    if (b.ok) {
      otp(b.otp);
      const ui = js({ type: 'Doanh nghiệp', efast: { cif: '300230055', user: AK.logins[0], at: now(d) }, profile: b.profile });
      if (user(d, AK.phone)) d.db.prepare('UPDATE ma_users SET ui = ?, efast_linked = 1 WHERE phone = ?').run(ui, AK.phone);
      else d.db.prepare('INSERT INTO ma_users (phone, name, email, password_hash, efast_linked, created_at, ui) VALUES (?,?,?,?,1,?,?)').run(AK.phone, AK.name, AK.email, hashPassword(DEMO_PASS), nowIso(d), ui);
    }
    kvSet(d, 'efl', { ...r, status: b.ok ? 'approved' : 'denied', phone: AK.phone, at: now(d) });
    return { ok: true };
  },
  // Đăng ký MAP trên eFast (Minh Phát): người lập gửi, người duyệt ký
  efState: (d, b) => { const e = kvGet(d, 'ef') ?? {}; kvSet(d, 'ef', { ...e, draft: b.draft ?? e.draft }); return { ok: true }; },
  efSend: (d, b) => { otp(b.otp); kvSet(d, 'ef', { draft: b.draft, sub: { status: 'cho_duyet', t: now(d), by: 'Nguyễn Thu Thảo' } }); return { ok: true }; },
  efReject: (d) => { const e = kvGet(d, 'ef') ?? {}; kvSet(d, 'ef', { ...e, draft: e.draft ? { ...e.draft, step: 4 } : null, sub: null }); return { ok: true }; },
  efSign: async (d, b) => {
    otp(b.otp);
    const e = kvGet(d, 'ef') ?? {};
    if (e.sub?.app) throw new AppError(409, 'CONFLICT', 'Hồ sơ đã được gửi.');
    const dr = b.draft;
    if (dr?.info?.mst !== efSigner.tax) throw badRequest('Doanh nghiệp không khớp phiên eFast.');
    if (!user(d, efSigner.phone)) d.db.prepare('INSERT INTO ma_users (phone, name, email, password_hash, efast_linked, created_at, ui) VALUES (?,?,?,?,1,?,?)').run(efSigner.phone, dr.info.rep, dr.info.email, hashPassword(DEMO_PASS), nowIso(d), js({ type: 'Doanh nghiệp' }));
    const actor: Actor = { kind: 'MA', id: efSigner.phone, name: dr.info.rep, role: 'MA_ADMIN' };
    const r = await submitApplication(d, actor, { ...dr, accMode: 'each', admin: true }, 'efast', 'EFAST');
    kvSet(d, 'ef', { draft: dr, sub: { status: 'cn', t: now(d), app: r.id, dur: Math.max(1, Math.round((now(d) - (dr.t0 ?? now(d))) / 60000)) } });
    return r;
  },
};

export const commands: Record<string, Cmd> = { ...maCmds, ...mmCmds };
/** Thông tin một yêu cầu theo mã, dùng khi lệnh cần trạng thái mới nhất. */
export const loadCr = (d: Deps, id: string, a: Actor) => loadByCode(d, 'change_requests', id, a, 'yêu cầu');
export { uid };
