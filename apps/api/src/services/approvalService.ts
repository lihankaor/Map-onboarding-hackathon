/**
 * Khối phê duyệt dùng chung cho hồ sơ onboarding và YC (G-12 phương án B):
 * BGĐ CN ký (BR-10, BR-11), KSV CN, B3a RM VHT, B3b KSV VHT (CR-HG4-G09b), trả lại, từ chối.
 * Kiểm tra `bankSigned` (M08, R05), M41, M42; khóa lạc quan; ghi audit, outbox cùng transaction.
 */
import {
  AppError, applicationMachine, badRequest, canTransition, changeRequestMachine, msg, splitCrState, crState, DEFAULT_KSV_VHT_NOTE,
  conflict, type Actor, type Machine,
} from '@map/core';
import { loadApplication, loadByCode, requireRole } from '../lib/repo.js';
import { audit, enqueue } from '../lib/store.js';
import { step, withDeniedAudit } from '../lib/transition.js';
import { nowIso, type Deps } from '../lib/deps.js';
import { activate } from './activationService.js';
import { unavailableDevices } from './deviceService.js';
import { applyChange } from './changeRequestService.js';

export type TargetKind = 'APPLICATION' | 'CHANGE_REQUEST';

interface Target {
  kind: TargetKind;
  table: string;
  machine: Machine<any, any, any>;
  load: (code: string, actor: Actor) => any;
  /** Cột trạng thái theo trạng thái đích của máy. */
  stateCols: (to: string) => Record<string, unknown>;
  isFinal: (to: string) => boolean;
  final: (e: any, approvedBy: string, actor: Actor) => any;
  customer: (e: any) => { phone?: string | null };
}

const appTarget = (d: Deps): Target => ({
  kind: 'APPLICATION',
  table: 'applications',
  machine: applicationMachine,
  load: (code, actor) => loadApplication(d, code, actor),
  stateCols: (to) => ({ status: to }),
  isFinal: (to) => to === 'active',
  final: (e, approvedBy, actor) => {
    const r = activate(d, { ...e, limits: e.limits }, approvedBy, actor);
    d.db.prepare('UPDATE applications SET merchant_id = ?, approved_by = ?, approved_at = ? WHERE id = ?').run(r.merchant.id, approvedBy, nowIso(d), e.id);
    return r;
  },
  customer: (e) => ({ phone: e.ownerPhone ?? e.admin?.phone ?? e.info?.rep?.phone }),
});

const crTarget = (d: Deps): Target => ({
  kind: 'CHANGE_REQUEST',
  table: 'change_requests',
  machine: changeRequestMachine,
  load: (code, actor) => loadByCode(d, 'change_requests', code, actor, 'yêu cầu'),
  stateCols: (to) => splitCrState(to as any),
  isFinal: (to) => to === 'xong',
  final: (e, approvedBy, actor) => {
    d.db.prepare('UPDATE change_requests SET approved_by = ?, approved_at = ? WHERE id = ?').run(approvedBy, nowIso(d), e.id);
    return applyChange(d, e, actor);
  },
  customer: (e) => {
    const m = d.db.prepare('SELECT contact FROM merchants WHERE id = ?').get(e.merchantId) as any;
    return { phone: m?.contact ? JSON.parse(m.contact).phone : null };
  },
});

export const targetOf = (d: Deps, kind: TargetKind) => (kind === 'APPLICATION' ? appTarget(d) : crTarget(d));

function checkIfMatch(e: any, ifMatch?: number | string | null) {
  if (ifMatch != null && ifMatch !== '' && Number(ifMatch) !== e.version) throw conflict();
}

/** G-03: trước bước ký, duyệt, thiết bị gán không còn sẵn sàng thì trả `tra_lai` với returnFrom. */
function deviceGate(d: Deps, t: Target, e: any, event: string, actor: Actor, input: any) {
  if (t.kind !== 'APPLICATION' || !['BANK_SIGN', 'BANK_PAPER_UPLOAD', 'APPROVE'].includes(event)) return null;
  const r = canTransition(t.machine, event, { entity: e, actor, input });
  if (!r.ok) return null; // để luồng chính báo lỗi
  const bad = unavailableDevices(d, e);
  if (!bad.length) return null;
  const detail = bad.join(', ');
  step(d, {
    machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'DEVICE_UNAVAILABLE', actor: { kind: 'SYSTEM', id: 'SYSTEM', name: 'Hệ thống', role: 'SYSTEM' },
    action: 'DEVICE_UNAVAILABLE', columns: (to) => ({ status: to, return_from: e.status, return_reason: msg('MSG-M09', { detail }), return_internal: 1, updated_at: nowIso(d) }),
    note: detail,
  });
  return { outcome: 'DEVICE_UNAVAILABLE', to: 'tra_lai', msgCode: 'MSG-M09', message: msg('MSG-M09', { detail }), entity: t.load(e.id, { kind: 'SYSTEM', id: 'SYSTEM', name: 'Hệ thống', role: 'SYSTEM' }) };
}

function finish(d: Deps, t: Target, e: any, to: string, approvedBy: string, actor: Actor) {
  if (!t.isFinal(to)) return null;
  return t.final(t.load(e.id, { kind: 'SYSTEM', id: 'SYSTEM', name: 'Hệ thống', role: 'SYSTEM' }), approvedBy, actor);
}

const summary = (t: Target, d: Deps, id: string) => t.load(id, { kind: 'SYSTEM', id: 'SYSTEM', name: 'Hệ thống', role: 'SYSTEM' });

// ---------------------------------------------------------------- VietinBank ký

export function bankSign(d: Deps, kind: TargetKind, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, kind);
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    checkIfMatch(e, input.ifMatch);
    const gate = deviceGate(d, t, e, 'BANK_SIGN', actor, input);
    if (gate) return gate;
    const now = nowIso(d);
    const by = `${actor.name}${actor.title ? ', ' + actor.title : ''}`;
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'BANK_SIGN', actor, input,
      columns: (to) => ({ ...t.stateCols(to), bank_signed: 1, bank_sign_by: by, bank_sign_at: now, ...(t.isFinal(to) ? { approved_by: 'Hệ thống', approved_at: now } : {}), updated_at: now }),
      note: `Ký số bằng chứng thư ${input.certificate ?? 'USB token'} (NFR-07)`,
      customerNote: kind === 'APPLICATION' ? 'VietinBank đã ký hợp đồng' : 'VietinBank đã ký phụ lục',
    });
    const fin = finish(d, t, e, r.to, 'Hệ thống', actor);
    return { outcome: t.isFinal(r.to) ? 'APPROVED' : 'FORWARDED', to: r.to, msgCode: t.isFinal(r.to) ? 'MSG-M33' : 'MSG-M33', entity: summary(t, d, e.id), activation: fin };
  });
}

/** Ký số theo lô (UC-MM-05 mục A). Mỗi văn bản một transaction; trả kết quả từng mục (MSG-M32). */
export function bankSignBatch(d: Deps, actor: Actor, items: Array<{ type: TargetKind; code: string }>, input: any = {}) {
  requireRole(actor, ['BGD'], 'Chỉ BGĐ CN ký số văn bản.');
  if (!Array.isArray(items) || !items.length) throw badRequest('Chọn ít nhất một văn bản.');
  const results = items.map((it) => {
    try {
      const r = bankSign(d, it.type, it.code, actor, input);
      return { ...it, ok: true, outcome: r.outcome, to: r.to };
    } catch (e) {
      return { ...it, ok: false, error: e instanceof AppError ? e.toJSON() : String(e) };
    }
  });
  const n = results.filter((x) => x.ok).length;
  return { results, signed: n, message: msg('MSG-M32', { n }) };
}

/** Ký tay: RM tải bản đủ chữ ký (GĐ CN ký tay). */
export function bankPaperUpload(d: Deps, kind: TargetKind, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, kind);
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    checkIfMatch(e, input.ifMatch);
    const gate = deviceGate(d, t, e, 'BANK_PAPER_UPLOAD', actor, input);
    if (gate) return gate;
    const now = nowIso(d);
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'BANK_PAPER_UPLOAD', actor, input,
      columns: (to) => ({ ...t.stateCols(to), bank_signed: 1, bank_sign_by: 'Giám đốc CN (ký tay)', bank_sign_at: now, ...(t.isFinal(to) ? { approved_by: 'Hệ thống', approved_at: now } : {}), updated_at: now }),
      note: `Bản đủ chữ ký: ${input.file}`, customerNote: kind === 'APPLICATION' ? 'VietinBank đã ký hợp đồng' : 'VietinBank đã ký phụ lục',
    });
    const fin = finish(d, t, e, r.to, 'Hệ thống', actor);
    return { outcome: t.isFinal(r.to) ? 'APPROVED' : 'FORWARDED', to: r.to, entity: summary(t, d, e.id), activation: fin };
  });
}

// ---------------------------------------------------------------- Phê duyệt

const limitsText = (l: any) => (l ? `${Number(l.lim).toLocaleString('vi-VN')} VND/ngày, ${Number(l.limTx).toLocaleString('vi-VN')} VND/giao dịch` : '');

export function approve(d: Deps, kind: TargetKind, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, kind);
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    checkIfMatch(e, input.ifMatch);
    const gate = deviceGate(d, t, e, 'APPROVE', actor, input);
    if (gate) return gate;
    const now = nowIso(d);
    const isTsc = actor.role === 'TSC_KSV';
    let limits = e.limits;
    let adjusted: any = null;
    if (isTsc) {
      limits = input.limits ?? e.rmvLimits;
      input = { ...input, limits, rmvProposal: e.rmvProposal, note: input.note ?? (e.rmvProposal === 'REJECT' ? '' : DEFAULT_KSV_VHT_NOTE) };
      const diff = e.rmvLimits && limits && ['lim', 'limTx', 'mon', 'hold'].some((k) => (e.rmvLimits as any)[k] !== (limits as any)[k]);
      if (diff) adjusted = { before: e.rmvLimits, after: limits };
    }
    const approvedBy = isTsc ? 'KSV VHT (TSC)' : actor.name;
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'APPROVE', actor, input,
      action: isTsc ? 'TSC_APPROVED' : 'KSV_APPROVED',
      columns: (to) => ({
        ...t.stateCols(to), updated_at: now,
        ...(isTsc ? { limits } : {}),
        ...(actor.role === 'KSV' && kind === 'APPLICATION' ? { ksv_note: input.note ?? null } : {}),
        // KSV CN duyệt làn Đỏ: bắt đầu B3a mới
        ...(to === 'cho_tsc' || to === 'cho:TSC_RM' ? { rmv_at: null, rmv_by: null } : {}),
        ...(t.isFinal(to) ? { approved_by: approvedBy, approved_at: now } : {}),
      }),
      note: input.note ?? null,
      customerNote: null,
    });
    if (adjusted) {
      audit(d, {
        actor, action: 'TSC_LIMITS_ADJUSTED', entityType: t.kind, entityId: e.id, before: adjusted.before, after: adjusted.after,
        note: `KSV VHT điều chỉnh hạn mức: ${limitsText(adjusted.before)} → ${limitsText(adjusted.after)}`,
      });
    }
    const fin = finish(d, t, e, r.to, approvedBy, actor);
    const msgCode = t.isFinal(r.to) ? (isTsc ? 'MSG-M31' : kind === 'APPLICATION' ? 'MSG-M29' : 'MSG-R06') : 'MSG-M30';
    return { outcome: t.isFinal(r.to) ? 'APPROVED' : 'FORWARDED', to: r.to, msgCode, message: msg(msgCode), entity: summary(t, d, e.id), activation: fin };
  });
}

// ---------------------------------------------------------------- B3a: RM VHT thẩm định

export function rmvSaveDraft(d: Deps, kind: TargetKind, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, kind);
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'RMV_SAVE_DRAFT', actor, input, action: 'TSC_REVIEW_DRAFT_SAVED',
      columns: () => ({
        rmv_checks: input.checks ?? e.rmvChecks ?? { eff: false, branchOpinion: false, risk: false },
        rmv_limits: input.limits ?? e.rmvLimits ?? null, rmv_proposal: input.proposal ?? e.rmvProposal ?? 'APPROVE', rmv_note: input.note ?? e.rmvNote ?? null, updated_at: nowIso(d),
      }),
    });
    return { entity: summary(t, d, e.id) };
  });
}

export function rmvSubmit(d: Deps, kind: TargetKind, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, kind);
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    checkIfMatch(e, input.ifMatch);
    const merged = {
      checks: input.checks ?? e.rmvChecks, limits: input.limits ?? e.rmvLimits, proposal: input.proposal ?? e.rmvProposal ?? 'APPROVE', note: input.note ?? e.rmvNote,
    };
    const now = nowIso(d);
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'RMV_SUBMIT', actor, input: merged, action: 'TSC_REVIEW_SUBMITTED',
      columns: (to) => ({
        ...t.stateCols(to), rmv_checks: merged.checks, rmv_limits: merged.limits ?? null, rmv_proposal: merged.proposal, rmv_note: merged.note,
        rmv_by: actor.id, rmv_at: now, updated_at: now,
      }),
      note: `RM VHT thẩm định, đề xuất ${merged.proposal === 'REJECT' ? 'từ chối' : 'phê duyệt'}${merged.limits ? `, hạn mức ${Number(merged.limits.lim).toLocaleString('vi-VN')} VND/ngày` : ''}`,
    });
    return { to: r.to, msgCode: 'MSG-M44', message: msg('MSG-M44', { code: e.code }), entity: summary(t, d, e.id) };
  });
}

/** B3a: RM VHT trả về chi nhánh bổ sung -> cho_ksv. Lý do nội bộ, không báo khách hàng (TC-24). */
export function rmvReturnBranch(d: Deps, kind: TargetKind, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, kind);
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'RMV_RETURN_BRANCH', actor, input, action: 'TSC_RETURNED_TO_BRANCH',
      columns: (to) => ({ ...t.stateCols(to), updated_at: nowIso(d) }), note: `RM VHT trả về chi nhánh: ${input.reason}`,
    });
    return { to: r.to, msgCode: 'MSG-M45', message: msg('MSG-M45', { code: e.code }), entity: summary(t, d, e.id) };
  });
}

/** B3b: KSV VHT trả RM VHT. Xóa rmv_at, rmv_by; rmv_checks về false; giữ nháp hạn mức, ý kiến (M46). */
export function tscReturnRmv(d: Deps, kind: TargetKind, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, kind);
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'TSC_RETURN_RMV', actor, input, action: 'TSC_RETURNED_TO_RMV',
      columns: (to) => ({ ...t.stateCols(to), rmv_at: null, rmv_by: null, rmv_checks: { eff: false, branchOpinion: false, risk: false }, updated_at: nowIso(d) }),
      note: `KSV VHT trả RM VHT: ${input.reason}`,
    });
    return { to: r.to, msgCode: 'MSG-M46', message: msg('MSG-M46', { code: e.code }), entity: summary(t, d, e.id) };
  });
}

// ---------------------------------------------------------------- Yêu cầu bổ sung, từ chối (UC-MM-05 mục E)

export function returnToCustomer(d: Deps, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, 'APPLICATION');
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'RETURN', actor, input, action: 'RETURNED_TO_CUSTOMER',
      columns: (to) => ({ status: to, return_reason: input.reason, return_from: null, return_internal: 0, updated_at: nowIso(d) }),
      note: input.reason, customerNote: `Hồ sơ cần bổ sung: ${input.reason}`,
    });
    const c = t.customer(e);
    const text = msg('MSG-N02', { code: e.code, reason: input.reason });
    enqueue(d, 'SMS', c.phone, { text });
    enqueue(d, 'MA_NOTICE', c.phone, { text, code: e.code });
    return { to: r.to, msgCode: 'MSG-M37', message: msg('MSG-M37'), entity: summary(t, d, e.id) };
  });
}

export function reject(d: Deps, kind: TargetKind, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, kind);
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'REJECT', actor, input, action: 'REJECTED',
      columns: (to) => ({ ...t.stateCols(to), reject_reason: input.reason, updated_at: nowIso(d) }),
      note: input.reason, customerNote: `${kind === 'APPLICATION' ? 'Hồ sơ' : 'Yêu cầu'} chưa được chấp thuận: ${input.reason}`,
    });
    const c = t.customer(e);
    const text = msg('MSG-N03', { code: e.code, reason: input.reason });
    enqueue(d, 'SMS', c.phone, { text });
    enqueue(d, 'MA_NOTICE', c.phone, { text, code: e.code });
    return { to: r.to, msgCode: 'MSG-M38', message: msg('MSG-M38'), entity: summary(t, d, e.id) };
  });
}

/** RM trình hồ sơ MA, eFast sau thẩm định (cho_rm -> cho_vtb), BR-13. */
export function rmSubmit(d: Deps, code: string, actor: Actor, input: any = {}) {
  const t = targetOf(d, 'APPLICATION');
  return withDeniedAudit(d, actor, () => {
    const e = t.load(code, actor);
    if (e.svc?.pos && e.efficiency?.profit < 0 && !String(input.efficiencyNote ?? e.efficiency?.note ?? '').trim()) throw new AppError(422, 'RULE_VIOLATION', msg('MSG-M21'), 'MSG-M21');
    const r = step(d, {
      machine: t.machine, table: t.table, entityType: t.kind, entity: e, event: 'RM_SUBMIT', actor, input, action: 'RM_SUBMITTED',
      columns: (to) => ({ status: to, rm_note: input.note, rm_at: nowIso(d), rm_id: e.rmId ?? actor.id, updated_at: nowIso(d) }),
      note: input.note,
    });
    return { to: r.to, msgCode: 'MSG-M28', message: msg('MSG-M28'), entity: summary(t, d, e.id) };
  });
}

export { crState };
