/**
 * Chặng 1 đến 3: khởi tạo hồ sơ MA, MM; khách hàng ký (eFast, iPay, tại chi nhánh); chi nhánh xử lý (chuyen_cn, G-10).
 */
import {
  AppError, applicationMachine, badRequest, canTransition, laneSlaDue, posEfficiency, checkFees, regularPos, rule, forbidden, notFound,
  SYSTEM_ACTOR, type Actor, type AppState, type Svc,
} from '@map/core';
import { js } from '../db/index.js';
import { loadApplication, mapRow, requireRole } from '../lib/repo.js';
import { audit, codes, enqueue, tx, uid, updateVersioned } from '../lib/store.js';
import { step } from '../lib/transition.js';
import { nowIso, type Deps } from '../lib/deps.js';
import { checkDocument, duplicateCheck, laneFor, normalizeSvc, validateStores, validateSvc, type StoreInput } from './checks.js';
import { validateDevicesForDeclaration } from './deviceService.js';

const T = 'applications';
const ET = 'APPLICATION';

export async function lookups(d: Deps, taxCode: string) {
  const t = d.config.timeouts.lookup;
  const [core, csdl, risk] = await Promise.all([
    d.sim.call('Core banking', t, () => d.sim.coreLookup(taxCode)),
    d.sim.call('CSDL quốc gia về ĐKDN', t, () => d.sim.csdl(taxCode)),
    d.sim.call('CIC', t, () => d.sim.risk(taxCode)),
  ]);
  return { core, csdl, risk };
}

export function reload(d: Deps, id: string) {
  return mapRow<any>(d.db.prepare('SELECT * FROM applications WHERE id = ?').get(id));
}

/** Chấm lại làn (BR-08) khi làn chưa chốt (G-02: làn chốt khi KH ký). */
function relane(app: any, patch: Record<string, unknown>) {
  if (app.laneLockedAt) return patch;
  const svc = (patch.svc as Svc) ?? app.svc;
  const info = (patch.info as any) ?? app.info;
  const stores = (patch.stores as StoreInput[]) ?? app.stores;
  const risk = (patch.risk as any) ?? app.risk ?? {};
  if (!info?.mcc) return patch;
  const fees = (patch.fees as any) ?? app.fees;
  const L = laneFor({ svc, risk, mcc: info.mcc, vsic: info.vsic, feeLow: !!fees?.feeLow, licOk: info.licOk, webReviewed: info.webReviewed, stores });
  return { ...patch, lane: L.lane, score: L.score, score_items: L.items, lane_capped: L.capped };
}

function infoFromLookup(lk: Awaited<ReturnType<typeof lookups>>, prev: any = {}) {
  const c = lk.csdl!;
  const core = lk.core;
  return {
    ...prev,
    docType: c.bizType === 'Hộ kinh doanh' ? 'DKHKD' : c.bizType === 'Tổ chức' ? 'QD' : 'DKDN',
    taxCode: c.taxCode, name: c.name, nameEn: c.nameEn, bizType: c.bizType, address: c.address, vsic: c.vsic,
    ageMonths: c.ageMonths, mcc: prev.mcc ?? c.mcc, rep: { ...c.rep, ...(prev.rep ?? {}) },
    accounts: core && core.found ? core.accounts : [],
    docs: {
      dkkd: core && core.found && core.docs.dkkd ? { source: 'CORE', verified: true } : prev.docs?.dkkd ?? null,
      cccd: core && core.found && core.docs.cccd ? { source: 'CORE', verified: true } : prev.docs?.cccd ?? null,
    },
  };
}

// ---------------------------------------------------------------- MA

export async function createMa(d: Deps, actor: Actor, body: any) {
  if (actor.kind !== 'MA') throw forbidden();
  const svc = normalizeSvc(body.svc ?? {});
  validateSvc(svc, 'MA');
  let lk: Awaited<ReturnType<typeof lookups>> | null = null;
  if (body.taxCode) {
    lk = await lookups(d, body.taxCode);
    if (!lk.csdl) throw rule('MSG-I07');
  }
  return tx(d, () => {
    const warnings = lk ? duplicateCheck(d, { taxCode: lk.csdl!.taxCode, cif: lk.core?.found ? lk.core.cif : null, svc }) : [];
    const id = uid('A');
    const now = nowIso(d);
    const code = codes.hs(d.db);
    const info = lk ? infoFromLookup(lk) : {};
    const base: any = { svc, info, stores: [], risk: lk?.risk ?? {}, laneLockedAt: null };
    const lanePatch = relane(base, {});
    d.db.prepare(
      `INSERT INTO applications (id, code, src, owner_phone, status, lane, score, score_items, lane_capped, tax_code, cif, info, svc, risk, no_cif, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id, code, 'MA', actor.id, 'draft', lanePatch.lane ?? 'X', lanePatch.score ?? 0, js(lanePatch.score_items ?? []), lanePatch.lane_capped ? 1 : 0,
      lk?.csdl?.taxCode ?? null, lk?.core?.found ? lk.core.cif : null, js(info), js(svc), js(lk?.risk ?? {}), lk && !lk.core?.found ? 1 : 0, actor.id, now, now,
    );
    audit(d, { actor, action: 'APPLICATION_CREATED', entityType: ET, entityId: id, to: 'draft', customerNote: 'Tạo hồ sơ đăng ký dịch vụ' });
    return { application: reload(d, id), warnings };
  });
}

/** Cập nhật hồ sơ nháp MA theo từng bước (UC-MA-02 đến UC-MA-04). */
export async function updateMa(d: Deps, actor: Actor, code: string, body: any) {
  const app0 = loadApplication(d, code, actor);
  if (!['draft', 'tra_lai'].includes(app0.status)) throw new AppError(409, 'INVALID_TRANSITION', 'Chỉ sửa được hồ sơ nháp hoặc hồ sơ cần bổ sung.');
  let lk: Awaited<ReturnType<typeof lookups>> | null = null;
  const taxCode = body.taxCode ?? app0.taxCode;
  if (body.taxCode && body.taxCode !== app0.taxCode) {
    lk = await lookups(d, body.taxCode);
    if (!lk.csdl) throw rule('MSG-I07');
  }
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    const patch: Record<string, unknown> = { updated_at: nowIso(d) };
    let info = { ...(app.info ?? {}) };
    if (lk) {
      info = infoFromLookup(lk, {});
      patch.tax_code = lk.csdl!.taxCode;
      patch.cif = lk.core?.found ? lk.core.cif : null;
      patch.no_cif = !lk.core?.found;
      patch.risk = lk.risk;
    }
    if (body.mcc) info.mcc = body.mcc;
    if (body.mccReason != null) info.mccReason = body.mccReason;
    if (body.contact) info.contact = body.contact;
    if (body.licOk != null) info.licOk = !!body.licOk;
    patch.info = info;
    let svc: Svc = app.svc;
    if (body.svc) {
      svc = normalizeSvc(body.svc);
      validateSvc(svc, 'MA');
      patch.svc = svc;
    }
    if (body.accMode) {
      if (!['ONE', 'PER_STORE', 'ADVICE'].includes(body.accMode)) throw badRequest('accMode phải là ONE, PER_STORE hoặc ADVICE (BR-33).');
      patch.acc_mode = body.accMode;
    }
    const accMode = (patch.acc_mode as string) ?? app.accMode;
    if (body.advice) patch.advice = body.advice;
    if (accMode === 'ADVICE') {
      const adv = (patch.advice as any) ?? app.advice;
      if (!adv || (!(adv.needs ?? []).length && !String(adv.note ?? '').trim())) throw rule('MSG-T16');
    }
    if (body.stores) {
      const accounts: string[] = (info.accounts ?? []).map((a: any) => a.no);
      const stores: StoreInput[] = body.stores.map((s: StoreInput) => ({ ...s, accountNo: accMode === 'ONE' ? body.accountNo ?? s.accountNo : accMode === 'ADVICE' ? undefined : s.accountNo, devices: [] }));
      for (const s of stores) if (s.accountNo && !accounts.includes(s.accountNo)) throw rule('MSG-T18'); // BR-18: chỉ chọn trong danh sách
      patch.stores = stores;
    }
    if (body.branches) patch.branches_json = body.branches;
    if (body.admin) {
      const a = body.admin;
      if (!a.name || !/^0\d{9}$/.test(String(a.phone ?? '')) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(a.email ?? ''))) throw rule('MSG-T07');
      patch.admin = a;
    }
    // BR-32: chi nhánh hỗ trợ
    if (body.refRmCode !== undefined || body.stores || body.accMode || body.branchChoice || lk) {
      Object.assign(patch, supportBranch(d, { ...app, ...camelPatch(patch) }, body));
    }
    const next = relane(app, patch);
    if (taxCode && (body.svc || lk)) duplicateCheck(d, { taxCode, cif: (patch.cif as string) ?? app.cif, svc, excludeId: app.id });
    updateVersioned(d.db, T, app.id, app.version, next);
    audit(d, { actor, action: 'APPLICATION_UPDATED', entityType: ET, entityId: app.id, note: Object.keys(body).join(', ') });
    return reload(d, app.id);
  });
}

const camelPatch = (p: Record<string, unknown>) => ({
  accMode: p.acc_mode, stores: p.stores, info: p.info, refRm: p.ref_rm, noCif: p.no_cif,
}) as any;

/** BR-32: chi nhánh hỗ trợ theo mã cán bộ giới thiệu, chi nhánh mở tài khoản, hoặc khách hàng chọn. */
export function supportBranch(d: Deps, app: any, body: any) {
  const out: Record<string, unknown> = {};
  if (body.refRmCode) {
    const rm = d.db.prepare("SELECT * FROM staff WHERE code = ? AND role = 'RM' AND active = 1").get(String(body.refRmCode).trim()) as any;
    if (!rm) throw rule('MSG-T15');
    out.ref_rm = { code: rm.code, name: rm.name, branch: rm.branch };
    out.branch_code = rm.branch;
    out.rm_id = rm.id;
    out.sup_why = 'Theo mã cán bộ giới thiệu';
  } else {
    const accts: Array<{ no: string; branches: string[] }> = app.info?.accounts ?? [];
    const chosen = (app.stores ?? []).map((s: any) => s.accountNo).filter(Boolean);
    const brs = [...new Set(accts.filter((a) => chosen.includes(a.no)).flatMap((a) => a.branches))];
    let br: string | undefined;
    if (app.accMode !== 'ADVICE' && brs.length) {
      br = body.branchChoice && brs.includes(body.branchChoice) ? body.branchChoice : brs[0];
      out.sup_why = 'Theo chi nhánh mở tài khoản nhận tiền';
    } else {
      br = body.branchChoice ?? accts[0]?.branches[0] ?? 'HN';
      out.sup_why = app.noCif ? 'Khách hàng chọn chi nhánh (chưa có CIF)' : 'Khách hàng chọn chi nhánh, mặc định chi nhánh quản lý CIF';
    }
    out.branch_code = br;
    out.ref_rm = null;
    const rm = d.db.prepare("SELECT id FROM staff WHERE branch = ? AND role = 'RM' AND active = 1 ORDER BY id LIMIT 1").get(br) as any;
    out.rm_id = rm?.id ?? null;
    const cifBr = accts[0]?.branches[0];
    const notify = [...new Set([cifBr, ...brs].filter((x) => x && x !== br))];
    out.notify_br = notify;
  }
  return out;
}

/** OCR, kiểm tra giấy tờ (BR-03 đến BR-05). Dùng chung MA, MM. */
export async function uploadDocument(d: Deps, actor: Actor, code: string, body: any) {
  const app0 = loadApplication(d, code, actor);
  if (!['draft', 'tra_lai'].includes(app0.status)) throw new AppError(409, 'INVALID_TRANSITION', 'Chỉ tải giấy tờ khi hồ sơ đang khai báo.');
  const type = String(body.type ?? '').toUpperCase();
  if (type !== 'DKKD' && type !== 'CCCD') throw badRequest('type phải là DKKD hoặc CCCD.');
  if (type === 'CCCD' && !app0.info?.docs?.dkkd?.verified) throw rule('MSG-I02');
  const taxCode = app0.taxCode ?? body.taxCode;
  if (!taxCode) throw rule('MSG-I02');
  const ocr = await d.sim.call('OCR', d.config.timeouts.lookup, () => d.sim.ocr(type, taxCode, body.simulate));
  const csdl = await d.sim.call('CSDL quốc gia về ĐKDN', d.config.timeouts.lookup, () => d.sim.csdl(taxCode));
  const res = checkDocument(type, ocr, { csdl, today: nowIso(d).slice(0, 10) });
  const out = tx(d, () => {
    const app = loadApplication(d, code, actor);
    const info = { ...(app.info ?? {}) };
    info.docs = { ...(info.docs ?? {}), [type.toLowerCase()]: { source: 'UPLOAD', file: body.fileName ?? null, verified: res.ok, msgCode: res.msgCode, at: nowIso(d) } };
    if (type === 'CCCD' && res.ok) info.rep = { ...(info.rep ?? {}), idExpiry: ocr.fields.expiry, dob: ocr.fields.dob };
    updateVersioned(d.db, T, app.id, app.version, { info, updated_at: nowIso(d) });
    audit(d, { actor, action: `DOC_${type}_${res.ok ? 'OK' : 'FAILED'}`, entityType: ET, entityId: app.id, note: res.msgCode });
    return { result: res, application: reload(d, app.id) };
  });
  // Kết quả kiểm tra (kể cả lỗi) đã lưu, audit giữ lại; sau đó mới báo lỗi.
  if (!res.ok) throw rule(res.msgCode);
  return out;
}

function requireDocs(app: any, mm: boolean) {
  const docs = app.info?.docs ?? {};
  if (!docs.dkkd?.verified) throw mm ? rule('MSG-M05', { doc: 'giấy ĐKKD' }) : rule('MSG-I02');
  if (!docs.cccd?.verified) throw mm ? rule('MSG-M05', { doc: 'CCCD người đại diện' }) : rule('MSG-I05');
}

function signChannelFor(app: any, method: string) {
  const hkd = app.info?.bizType === 'Hộ kinh doanh';
  if (method === 'EFAST' && hkd) throw new AppError(422, 'RULE_VIOLATION', 'Hộ kinh doanh ký trên VietinBank iPay.');
  if (method === 'IPAY' && !hkd) throw new AppError(422, 'RULE_VIOLATION', 'Doanh nghiệp ký trên VietinBank eFast.');
}

function createSignRequest(d: Deps, entityType: string, entityId: string, channel: string) {
  const id = uid('SR');
  const now = d.clock.now();
  const exp = new Date(now.getTime() + d.config.signTtlMinutes * 60_000).toISOString();
  d.db.prepare("UPDATE sign_requests SET status = 'EXPIRED' WHERE entity_type = ? AND entity_id = ? AND status = 'PENDING'").run(entityType, entityId);
  d.db.prepare('INSERT INTO sign_requests (id, entity_type, entity_id, channel, created_at, expires_at) VALUES (?,?,?,?,?,?)').run(id, entityType, entityId, channel, now.toISOString(), exp);
  return { signRequestId: id, channel, expiresAt: exp };
}
export { createSignRequest };

/** Bước 4 MA: chọn phương thức ký. Chưa có CIF, tư vấn phương án báo có, hoặc ký tại chi nhánh: chuyen_cn. */
export function maSign(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    if (app.status !== 'draft') throw new AppError(409, 'INVALID_TRANSITION', 'Hồ sơ không ở bước ký hợp đồng.');
    validateSvc(app.svc, 'MA');
    if (!app.taxCode) throw rule('MSG-I02');
    requireDocs(app, false);
    validateStores(app.stores ?? [], app.svc, app.accMode, !app.noCif);
    duplicateCheck(d, { taxCode: app.taxCode, cif: app.cif, svc: app.svc, excludeId: app.id });
    const method = String(body.method ?? '').toUpperCase();
    const contract = app.contractNo ?? codes.contract(d.db, d.clock.now().getUTCFullYear());
    const toBranch = app.noCif || app.accMode === 'ADVICE' || method === 'BRANCH';
    if (toBranch) {
      const msgCode = app.noCif ? 'MSG-K01' : app.accMode === 'ADVICE' ? 'MSG-S16' : 'MSG-K01';
      step(d, {
        machine: applicationMachine, table: T, entityType: ET, entity: app, event: 'TO_BRANCH', actor,
        columns: () => ({ status: 'chuyen_cn', sign_method: 'PAPER', contract_no: contract, updated_at: nowIso(d) }),
        customerNote: app.accMode === 'ADVICE' ? 'Đã gửi hồ sơ cho chi nhánh hỗ trợ, chờ tư vấn phương án báo có' : 'Chọn ký hợp đồng tại chi nhánh',
      });
      enqueue(d, 'BRANCH_NOTICE', app.branchCode, { code: app.code, reason: msgCode });
      return { application: reload(d, app.id), msgCode };
    }
    if (method !== 'EFAST' && method !== 'IPAY') throw badRequest('method phải là EFAST, IPAY hoặc BRANCH.');
    signChannelFor(app, method);
    updateVersioned(d.db, T, app.id, app.version, { sign_method: method, contract_no: contract, updated_at: nowIso(d) });
    const sr = createSignRequest(d, ET, app.id, method);
    audit(d, { actor, action: 'SIGN_REQUESTED', entityType: ET, entityId: app.id, note: method, customerNote: `Đã gửi yêu cầu ký hợp đồng trên ${method === 'EFAST' ? 'VietinBank eFast' : 'VietinBank iPay'}` });
    return { application: reload(d, app.id), signRequest: sr };
  });
}

export function maWithdrawBranch(d: Deps, actor: Actor, code: string) {
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    step(d, { machine: applicationMachine, table: T, entityType: ET, entity: app, event: 'WITHDRAW_BRANCH', actor, columns: () => ({ status: 'draft', updated_at: nowIso(d) }), customerNote: 'Rút hồ sơ khỏi hàng đợi chi nhánh' });
    return { application: reload(d, app.id), msgCode: 'MSG-K07' };
  });
}

/** UC-MA-07: khách hàng bổ sung, gửi lại (tra_lai -> cho_rm). Nội dung sửa làm thay đổi hợp đồng thì VietinBank ký lại. */
export function resubmit(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    step(d, {
      machine: applicationMachine, table: T, entityType: ET, entity: app, event: 'RESUBMIT', actor, input: body,
      columns: () => ({ status: 'cho_rm', bank_signed: 0, bank_sign_by: null, bank_sign_at: null, return_reason: null, rmv_at: null, rmv_by: null, submitted_at: nowIso(d), sla_due: laneSlaDue(d.clock.now(), app.lane, d.cal).toISOString(), sla_breached: 0, updated_at: nowIso(d) }),
      note: body?.note ?? null, customerNote: 'Đã bổ sung, gửi lại hồ sơ',
    });
    return reload(d, app.id);
  });
}

// ---------------------------------------------------------------- Kết quả ký từ eFast, iPay

export function applySignResult(d: Deps, signRequestId: string, result: 'SIGNED' | 'REJECTED') {
  const sr = d.db.prepare('SELECT * FROM sign_requests WHERE id = ?').get(signRequestId) as any;
  if (!sr) throw notFound('Không tìm thấy yêu cầu ký.');
  if (sr.status !== 'PENDING') return { duplicate: true, status: sr.status };
  const now = d.clock.now();
  if (now.toISOString() > sr.expires_at) {
    d.db.prepare("UPDATE sign_requests SET status = 'EXPIRED' WHERE id = ?").run(sr.id);
    return { status: 'EXPIRED', msgCode: 'MSG-K06' };
  }
  if (result === 'REJECTED') {
    d.db.prepare("UPDATE sign_requests SET status = 'REJECTED', completed_at = ? WHERE id = ?").run(now.toISOString(), sr.id);
    return { status: 'REJECTED', msgCode: 'MSG-K06' };
  }
  d.db.prepare("UPDATE sign_requests SET status = 'SIGNED', completed_at = ? WHERE id = ?").run(now.toISOString(), sr.id);
  if (sr.entity_type === ET) {
    const app = loadApplication(d, sr.entity_id, SYSTEM_ACTOR);
    // G-02: chấm làn lần cuối rồi chốt tại thời điểm KH ký
    const fin = relane({ ...app, laneLockedAt: null }, {});
    const lane = (fin.lane as any) ?? app.lane;
    const entity = { ...app, lane };
    step(d, {
      machine: applicationMachine, table: T, entityType: ET, entity, event: 'CUSTOMER_SIGNED', actor: SYSTEM_ACTOR,
      columns: (to) => ({
        ...fin, status: to, cust_signed: 1, signed_at: now.toISOString(), lane_locked_at: now.toISOString(),
        submitted_at: now.toISOString(), sla_due: laneSlaDue(now, lane, d.cal).toISOString(), updated_at: now.toISOString(),
      }),
      customerNote: `Đã ký số hợp đồng (${sr.channel === 'EFAST' ? 'VietinBank eFast' : 'VietinBank iPay'})`,
    });
    return { status: 'SIGNED', msgCode: 'MSG-K05', application: reload(d, app.id) };
  }
  return { status: 'SIGNED', entityType: sr.entity_type, entityId: sr.entity_id };
}

// ---------------------------------------------------------------- MM

/** UC-MM-02 bước 1a: tra cứu khách hàng. Không có CIF: MSG-M01 (BR-01). */
export async function mmLookup(d: Deps, actor: Actor, idNo: string) {
  requireRole(actor, ['RM']);
  if (!idNo) throw rule('MSG-M10');
  const lk = await lookups(d, idNo);
  if (!lk.core || !lk.core.found || !lk.csdl) throw new AppError(422, 'NO_CIF', `Khách hàng chưa tồn tại CIF. Không tìm thấy CIF của ${idNo} trên core banking.`, 'MSG-M01');
  const warnings: Array<{ msgCode: string; message: string }> = [];
  if (!lk.core.docs.dkkd) warnings.push({ msgCode: 'MSG-M02', message: 'Core banking chưa có giấy ĐKKD còn hiệu lực, cần tải lên.' });
  if (!lk.core.docs.cccd) warnings.push({ msgCode: 'MSG-M02', message: 'Core banking chưa có CCCD người đại diện còn hiệu lực, cần tải lên.' });
  if (!lk.core.accounts.length) warnings.push({ msgCode: 'MSG-M03', message: `Chỉ dùng tài khoản thanh toán đã mở theo CIF ${lk.core.cif}.` });
  return { customer: { cif: lk.core.cif, ...lk.csdl, accounts: lk.core.accounts, docs: lk.core.docs }, risk: lk.risk, warnings };
}

/** UC-MM-02: RM khai báo merchant mới. Nội dung khai báo của RM là kết quả thẩm định (BR-13). */
export async function createMm(d: Deps, actor: Actor, body: any, opts: { code?: string } = {}) {
  requireRole(actor, ['RM'], 'Chỉ RM khai báo merchant mới.');
  const taxCode = String(body.taxCode ?? '').trim();
  if (!taxCode) throw rule('MSG-M04');
  const lk = await lookups(d, taxCode);
  if (!lk.core || !lk.core.found || !lk.csdl) throw new AppError(422, 'NO_CIF', 'Khách hàng chưa tồn tại CIF. Không thể khai báo tiếp.', 'MSG-M01');
  if (!lk.core.accounts.length) throw rule('MSG-M03', { cif: lk.core.cif });
  const svc = normalizeSvc(body.svc ?? {});
  validateSvc(svc, 'MM');
  const mcc = String(body.mcc ?? lk.csdl.mcc);
  const info: any = infoFromLookup(lk, { mcc });
  info.mccReason = body.mccReason ?? null;
  info.webReviewed = !!body.webReviewed;
  info.licOk = body.licOk ?? true;
  info.contact = body.contact ?? null;
  const vsicMismatch = (await import('../sim/fixtures.js')).mccMismatch(info.vsic, mcc);
  if (vsicMismatch && !String(body.mccReason ?? '').trim()) throw rule('MSG-M18');
  const accounts: string[] = lk.core.accounts.map((a) => a.no);
  const stores: StoreInput[] = (body.stores ?? []).map((s: StoreInput) => ({ ...s, devices: s.devices ?? [] }));
  validateStores(stores, svc, 'PER_STORE', true);
  for (const s of stores) if (!accounts.includes(s.accountNo!)) throw rule('MSG-M03', { cif: lk.core.cif }); // BR-19
  // Biểu phí: vượt khung tối đa chặn (M19), thấp hơn tối thiểu cộng tiêu chí fee
  const fc = checkFees(mcc, body.fees?.pos);
  if (fc.overMax.length) throw rule('MSG-M19', { fee: fc.overMax[0].card, max: fc.overMax[0].max });
  // Đánh giá hiệu quả POS (G-05)
  let efficiency: any = null;
  if (svc.pos) {
    const devices = stores.reduce((a, s) => a + (s.posQty ?? 0) + (s.aioQty ?? 0), 0);
    const revenue = body.cardRevenue ?? stores.reduce((a, s) => a + (s.revenue ?? 0), 0) * 0.3;
    efficiency = { ...posEfficiency({ mcc, monthlyCardRevenue: revenue, rates: body.fees?.pos, devices }), note: body.efficiencyNote ?? null };
    if (efficiency.profit < 0 && !String(body.efficiencyNote ?? '').trim()) throw rule('MSG-M21');
  }
  return tx(d, () => {
    const warnings = duplicateCheck(d, { taxCode: lk.csdl!.taxCode, cif: lk.core!.found ? lk.core!.cif : null, svc });
    // BR-22: gán serial cho từng điểm bán (sinh TID ngay khi gán, MSG-M17)
    const devNotes = regularPos(svc) ? validateDevicesForDeclaration(d, actor, stores) : [];
    const id = uid('A');
    const now = nowIso(d);
    const code = opts.code ?? codes.hs(d.db);
    const feeLow = fc.feeLow || !!body.feeLow;
    const fees = { ...(body.fees ?? {}), feeLow };
    const L = laneFor({ svc, risk: lk.risk, mcc, vsic: info.vsic, feeLow, licOk: info.licOk, webReviewed: info.webReviewed, stores });
    d.db.prepare(
      `INSERT INTO applications (id, code, src, status, lane, score, score_items, lane_capped, tax_code, cif, info, svc, stores, branches_json, acc_mode, admin, fees, efficiency, risk,
        branch_code, rm_id, created_by, created_at, updated_at, rm_note, rm_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id, code, 'MM', 'draft', L.lane, L.score, js(L.items), L.capped ? 1 : 0, lk.csdl!.taxCode, lk.core!.found ? lk.core!.cif : null, js(info), js(svc), js(stores),
      js(body.branches ?? []), 'PER_STORE', js(body.admin ?? null), js(fees), js(efficiency), js(lk.risk), actor.branch ?? null, actor.id, actor.id, now, now,
      body.rmNote ?? 'RM khai báo, đã xác minh thông tin khách hàng.', now,
    );
    audit(d, { actor, action: 'APPLICATION_CREATED', entityType: ET, entityId: id, to: 'draft', note: `Khai báo trên MM, làn ${L.lane}`, customerNote: 'Chi nhánh khai báo hồ sơ đăng ký dịch vụ' });
    return { application: reload(d, id), warnings: [...warnings, ...devNotes] };
  });
}

/** UC-MM-02 bước 4, 5: RM gửi ký. Ký tay (PAPER): tải bản KH ký, chuyển GĐ CN ký tay; ký số: gửi eFast, iPay. */
export function mmSend(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    requireRole(actor, ['RM']);
    if (app.status !== 'draft' || app.src !== 'MM') throw new AppError(409, 'INVALID_TRANSITION', 'Hồ sơ không ở bước gửi ký.');
    requireDocs(app, true);
    duplicateCheck(d, { taxCode: app.taxCode, cif: app.cif, svc: app.svc, excludeId: app.id });
    const method = String(body.signMethod ?? '').toUpperCase();
    const contract = app.contractNo ?? codes.contract(d.db, d.clock.now().getUTCFullYear());
    if (method === 'PAPER') {
      const now = d.clock.now();
      step(d, {
        machine: applicationMachine, table: T, entityType: ET, entity: app, event: 'MM_SEND_PAPER', actor, input: body,
        columns: () => ({
          status: 'cho_vtb', sign_method: 'PAPER', contract_no: contract, cust_signed: 1, signed_at: now.toISOString(), lane_locked_at: now.toISOString(),
          submitted_at: now.toISOString(), sla_due: laneSlaDue(now, app.lane, d.cal).toISOString(), updated_at: now.toISOString(),
        }),
        note: body.file ? `Bản KH ký: ${body.file}` : null, customerNote: 'Đã ký hợp đồng tại chi nhánh',
      });
      return { application: reload(d, app.id), msgCode: 'MSG-M24', message: 'Đã gửi Giám đốc CN ký tay hợp đồng.' };
    }
    if (method !== 'EFAST' && method !== 'IPAY') throw badRequest('signMethod phải là EFAST, IPAY hoặc PAPER.');
    signChannelFor(app, method);
    updateVersioned(d.db, T, app.id, app.version, { sign_method: method, contract_no: contract, updated_at: nowIso(d) });
    const sr = createSignRequest(d, ET, app.id, method);
    audit(d, { actor, action: 'SIGN_REQUESTED', entityType: ET, entityId: app.id, note: method });
    return { application: reload(d, app.id), signRequest: sr };
  });
}

// ---------------------------------------------------------------- Chi nhánh: chuyen_cn (UC-MM-03), G-10

export function cifConfirm(d: Deps, actor: Actor, code: string) {
  const app0 = loadApplication(d, code, actor);
  const core = d.sim.coreLookup(app0.taxCode);
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    const chk = canTransition(applicationMachine, 'CIF_CONFIRM', { entity: app, actor }, { skipValidate: true });
    if (!chk.ok) throw chk.error;
    // Chưa thấy CIF, tài khoản trên core: MSG-M26
    if (!core || !core.found || !core.accounts.length) throw rule('MSG-M26');
    const r = core;
    const info = { ...app.info, accounts: r.accounts };
    const stores = (app.stores ?? []).map((s: any) => (app.accMode === 'ADVICE' ? s : { ...s, accountNo: s.accountNo ?? r.accounts[0].no }));
    step(d, {
      machine: applicationMachine, table: T, entityType: ET, entity: app, event: 'CIF_CONFIRM', actor,
      columns: () => ({ cif_done: 1, cif: r.cif, info, stores, updated_at: nowIso(d) }), note: `CIF ${r.cif}`,
    });
    return { application: reload(d, app.id), msgCode: 'MSG-M34' };
  });
}

/** UC-MM-03 bước 0b: RM chốt tài khoản nhận tiền cho hồ sơ tư vấn (BR-33). */
export function adviceConfirm(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    const accounts: string[] = (app.info?.accounts ?? []).map((a: any) => a.no);
    const assign: Array<{ index: number; accountNo: string }> = body.accounts ?? [];
    const stores = [...(app.stores ?? [])];
    for (const a of assign) {
      if (!accounts.includes(a.accountNo)) throw rule('MSG-M03', { cif: app.cif ?? '' });
      if (!stores[a.index]) throw badRequest(`Không có điểm bán ${a.index + 1}.`);
      stores[a.index] = { ...stores[a.index], accountNo: a.accountNo };
    }
    stores.forEach((s: any, i: number) => {
      if (!s.accountNo) throw rule('MSG-T05', { n: i + 1 });
    });
    step(d, {
      machine: applicationMachine, table: T, entityType: ET, entity: app, event: 'ADVICE_CONFIRM', actor,
      columns: () => ({ advice_done: 1, stores, updated_at: nowIso(d) }), note: body.note ?? 'RM chốt phương án báo có',
      customerNote: 'Chi nhánh đã chốt tài khoản nhận tiền',
    });
    return reload(d, app.id);
  });
}

/** RM tải bản scan KH đã ký tại chi nhánh, gửi theo làn (chuyen_cn -> cho_vtb). */
export function branchPaperUpload(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    const now = d.clock.now();
    const fin = relane({ ...app, laneLockedAt: null }, {});
    const lane = (fin.lane as any) ?? app.lane;
    step(d, {
      machine: applicationMachine, table: T, entityType: ET, entity: { ...app, lane }, event: 'BRANCH_PAPER_UPLOAD', actor, input: body,
      columns: (to) => ({
        ...fin, status: to, cust_signed: 1, signed_at: now.toISOString(), lane_locked_at: now.toISOString(), sign_method: 'PAPER',
        submitted_at: now.toISOString(), sla_due: laneSlaDue(now, lane, d.cal).toISOString(), updated_at: now.toISOString(),
      }),
      note: `Bản KH ký: ${body.file}`, customerNote: 'Đã ký hợp đồng tại chi nhánh',
    });
    return { application: reload(d, app.id), msgCode: 'MSG-M35' };
  });
}

/** G-10: khách hàng không ký tại chi nhánh -> tu_choi. */
export function customerNotSign(d: Deps, actor: Actor, code: string, body: any) {
  return tx(d, () => {
    const app = loadApplication(d, code, actor);
    step(d, {
      machine: applicationMachine, table: T, entityType: ET, entity: app, event: 'CUST_NOT_SIGN', actor, input: body,
      columns: () => ({ status: 'tu_choi', reject_reason: body.reason, updated_at: nowIso(d) }),
      note: body.reason, customerNote: `Hồ sơ đã bị từ chối: khách hàng không ký hợp đồng (${body.reason})`,
    });
    return reload(d, app.id);
  });
}

export type { AppState };
