/**
 * Định dạng trả về theo kênh.
 * maView: BR-26, khách hàng không thấy làn, điểm, lý do nội bộ, tên KSV, TSC, ý kiến thẩm định.
 * mmView: đầy đủ cho cán bộ, kèm allowedActions (nguồn duy nhất cho nút trên giao diện) và bước con TSC.
 */
import {
  ETA_MA, ETA_MM, LANE_NAME, allowedActions, alertMachine, applicationMachine, changeRequestMachine, installMachine, type Actor, type AppState,
} from '@map/core';
import { history } from '../lib/store.js';
import { branchName, staffById } from '../lib/repo.js';
import type { Deps } from '../lib/deps.js';
import { CR_TEXT } from '../services/changeRequestService.js';
import { ALERT_TEXT } from '../services/monitoringService.js';
import { INSTALL_TEXT } from '@map/core';

const MA_APP_TEXT: Record<AppState, string> = {
  draft: 'Bước đang làm',
  chuyen_cn: 'Chờ ký tại chi nhánh',
  cho_rm: 'VietinBank đang thẩm định',
  cho_vtb: 'VietinBank đang ký',
  cho_ksv: 'VietinBank đang phê duyệt',
  cho_tsc: 'VietinBank đang phê duyệt',
  active: 'Dịch vụ đã được kích hoạt',
  tra_lai: 'Hồ sơ cần bổ sung',
  tu_choi: 'Hồ sơ đã bị từ chối',
};

export function mmAppStatusText(a: any): string {
  switch (a.status as AppState) {
    case 'draft': return 'Nháp';
    case 'chuyen_cn': return a.accMode === 'ADVICE' && !a.adviceDone ? 'RM tư vấn phương án báo có' : 'RM hẹn ký HĐ giấy';
    case 'cho_rm': return 'RM thẩm định';
    case 'cho_vtb': return a.signMethod === 'PAPER' ? 'GĐ CN ký tay hợp đồng' : 'BGĐ CN ký số hợp đồng';
    case 'cho_ksv': return a.lane === 'D' ? 'KSV CN duyệt, chuyển TSC' : 'KSV CN phê duyệt';
    case 'cho_tsc': return a.rmvAt ? 'TSC phê duyệt: KSV VHT phê duyệt (B3b)' : 'TSC phê duyệt: RM VHT thẩm định (B3a)';
    case 'active': return a.approvedBy === 'Hệ thống' ? 'Hệ thống cấp duyệt tự động, đã kích hoạt' : `Đã duyệt: ${a.approvedBy}, đã kích hoạt`;
    case 'tra_lai': return a.returnInternal ? 'Chờ RM gán lại thiết bị' : 'Chờ KH bổ sung';
    case 'tu_choi': return 'Đã từ chối';
  }
}

export function maApplicationView(d: Deps, a: any, actor: Actor) {
  const internalReturn = a.status === 'tra_lai' && a.returnInternal;
  return {
    code: a.code,
    status: internalReturn ? 'cho_rm' : a.status,
    statusText: internalReturn ? MA_APP_TEXT.cho_rm : a.status === 'chuyen_cn' && a.accMode === 'ADVICE' && !a.adviceDone ? 'Chờ chi nhánh tư vấn phương án báo có' : MA_APP_TEXT[a.status as AppState],
    src: a.src,
    taxCode: a.taxCode,
    info: a.info ? { name: a.info.name, nameEn: a.info.nameEn, bizType: a.info.bizType, address: a.info.address, mcc: a.info.mcc, rep: a.info.rep, docs: a.info.docs } : null,
    svc: a.svc,
    /** Tài khoản thanh toán theo CIF của chính khách hàng, để chọn tài khoản nhận tiền (BR-18). */
    accounts: (a.info?.accounts ?? []).map((x: any) => ({ no: x.no })),
    noCif: !!a.noCif,
    accMode: a.accMode,
    stores: a.stores,
    branches: a.branches,
    admin: a.admin,
    fees: a.fees ? { rates: a.fees.rates } : null,
    signMethod: a.signMethod,
    contractNo: a.contractNo,
    supportBranch: branchName(d, a.branchCode),
    eta: a.lane ? ETA_MA[a.lane as 'X'] : null,
    returnReason: a.status === 'tra_lai' && !a.returnInternal ? a.returnReason : null,
    rejectReason: a.status === 'tu_choi' ? a.rejectReason : null,
    merchantId: a.merchantId ?? null,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    version: a.version,
    allowedActions: allowedActions(applicationMachine, a, actor),
    history: history(d, 'APPLICATION', a.id, true),
  };
}

export function mmApplicationView(d: Deps, a: any, actor: Actor) {
  const rm = staffById(d, a.rmId);
  const rmv = staffById(d, a.rmvBy);
  return {
    ...a,
    statusText: mmAppStatusText(a),
    laneName: a.lane ? LANE_NAME[a.lane as 'X'] : null,
    eta: a.lane ? ETA_MM[a.lane as 'X'] : null,
    tscStep: a.status === 'cho_tsc' ? (a.rmvAt ? 'B3b' : 'B3a') : null,
    branchName: branchName(d, a.branchCode),
    rm: rm ? { code: rm.code, name: rm.name } : null,
    rmv: rmv ? { code: rmv.code, name: rmv.name, at: a.rmvAt } : null,
    allowedActions: allowedActions(applicationMachine, a, actor),
    history: history(d, 'APPLICATION', a.id, false),
  };
}

export function crView(d: Deps, cr: any, actor: Actor) {
  const key = cr.status === 'xong' || cr.status === 'tu_choi' ? cr.status : `${cr.status}:${cr.need}`;
  if (actor.kind === 'MA') {
    return {
      code: cr.code, type: cr.type, title: cr.title, status: cr.status, statusText: CR_TEXT[key], snapshot: cr.snapshot, signMode: cr.signMode,
      autoApproved: cr.autoApproved, rejectReason: cr.status === 'tu_choi' ? cr.rejectReason : null, eta: ETA_MA[cr.lane as 'X'],
      createdAt: cr.createdAt, version: cr.version, history: history(d, 'CHANGE_REQUEST', cr.id, true),
    };
  }
  return {
    ...cr, state: key, statusText: CR_TEXT[key], laneName: LANE_NAME[cr.lane as 'X'],
    tscStep: cr.need === 'TSC_RM' ? 'B3a' : cr.need === 'TSC_KSV' ? 'B3b' : null,
    allowedActions: cr.need === 'KH' ? [] : allowedActions(changeRequestMachine, cr, actor),
    history: history(d, 'CHANGE_REQUEST', cr.id, false),
  };
}

export function installView(d: Deps, r: any, actor: Actor) {
  const base = {
    code: r.code, kind: r.kind, status: r.status, statusText: INSTALL_TEXT[r.status as 'xong'], items: r.items, vendor: r.vendor,
    appointmentAt: r.appointmentAt, doneAt: r.doneAt, createdAt: r.createdAt, version: r.version,
  };
  if (actor.kind === 'MA') return { ...base, history: history(d, 'INSTALL_REQUEST', r.id, true) };
  return {
    ...r, statusText: base.statusText, otp: undefined,
    allowedActions: allowedActions(installMachine, { ...r, allAssigned: false }, actor),
    history: history(d, 'INSTALL_REQUEST', r.id, false),
  };
}

export function alertView(d: Deps, a: any, actor: Actor) {
  const sup = d.db.prepare('SELECT code, title, body, due_at AS dueAt, status, files, submitted_at AS submittedAt FROM supplement_requests WHERE alert_id = ?').get(a.id) as any;
  return {
    ...a, statusText: ALERT_TEXT[a.status], supplement: sup ? { ...sup, files: sup.files ? JSON.parse(sup.files) : [] } : null,
    allowedActions: allowedActions(alertMachine, a, actor), history: history(d, 'ALERT', a.id, false),
  };
}

/** MA: merchant không có làn, điểm, rủi ro (BR-26). */
export function maMerchantView(d: Deps, m: any) {
  const stores = d.db.prepare('SELECT * FROM stores WHERE merchant_id = ? ORDER BY created_at').all(m.id) as any[];
  return {
    id: m.id, mid: m.mid, name: m.name, taxCode: m.taxCode, address: m.address, mcc: m.mcc, svc: m.svc, status: m.status, contractNo: m.contractNo,
    supportBranch: branchName(d, m.branchCode), closedAt: m.closedAt,
    stores: stores.map((s) => ({
      id: s.id, name: s.name, address: s.address, accountNo: s.account_no ? `•••• ${String(s.account_no).slice(-4)}` : null, vac: s.vac, pttt: JSON.parse(s.pttt),
      status: s.status, loaQty: s.loa_qty,
    })),
    history: history(d, 'MERCHANT', m.id, true),
  };
}

export function mmMerchantView(d: Deps, m: any) {
  const stores = d.db.prepare('SELECT * FROM stores WHERE merchant_id = ? ORDER BY created_at').all(m.id);
  const terminals = d.db.prepare('SELECT * FROM terminals WHERE merchant_id = ?').all(m.id);
  return { ...m, laneName: LANE_NAME[m.lane as 'X'], branchName: branchName(d, m.branchCode), stores, terminals, history: history(d, 'MERCHANT', m.id, false) };
}
