/**
 * Máy trạng thái yêu cầu sau onboarding YC (SRS 4.4, BR-31, G-12 phương án B).
 * Trạng thái engine ghép `status:need` để tách vai trò chờ: cho_ky_cn:RM, cho_vtb:BGD, cho_vtb:RM,
 * cho:KSV, cho:TSC_RM, cho:TSC_KSV, xong, tu_choi. Làn Đỏ dùng chung guard M41 đến M46 với hồ sơ.
 */
import { fail, ruleFail, stepFail, type Ctx, type GuardFail, type Machine, type Transition } from '../machine.js';
import { validateLimits, validateRmvSubmit, DEFAULT_KSV_VHT_NOTE } from './application.js';
import type { Lane } from '../types.js';

export type CrStatus = 'cho_ky_cn' | 'cho_vtb' | 'cho' | 'xong' | 'tu_choi';
export type CrNeed = 'RM' | 'BGD' | 'SYS' | 'KSV' | 'TSC_RM' | 'TSC_KSV' | null;
export type CrState =
  | 'cho_ky_cn:RM' | 'cho_vtb:BGD' | 'cho_vtb:RM' | 'cho:KSV' | 'cho:TSC_RM' | 'cho:TSC_KSV' | 'xong' | 'tu_choi';
export type CrEvent =
  | 'CUST_PAPER_UPLOAD' | 'BANK_SIGN' | 'BANK_PAPER_UPLOAD' | 'APPROVE' | 'RMV_SAVE_DRAFT' | 'RMV_SUBMIT'
  | 'RMV_RETURN_BRANCH' | 'TSC_RETURN_RMV' | 'REJECT';

export interface CrLike {
  status: CrStatus;
  need: CrNeed;
  afterNeed?: CrNeed;
  lane: Lane;
  needBankSign: boolean;
  bankSigned: boolean;
  needLimits: boolean;
  rmvAt?: string | null;
  rmvBy?: string | null;
  createdBy?: string | null;
}

export const crState = (c: Pick<CrLike, 'status' | 'need'>): CrState =>
  (c.status === 'xong' || c.status === 'tu_choi' ? c.status : `${c.status}:${c.need}`) as CrState;
export const splitCrState = (s: CrState): { status: CrStatus; need: CrNeed } => {
  const [status, need] = s.split(':');
  return { status: status as CrStatus, need: (need ?? null) as CrNeed };
};

const reasonRequired = (c: Ctx<CrLike>): GuardFail | null => (String(c.input?.reason ?? '').trim() ? null : ruleFail('MSG-M25'));
const bankFirst = (c: Ctx<CrLike>): GuardFail | null => (c.entity.needBankSign && !c.entity.bankSigned ? ruleFail('MSG-R05') : null);
/** Sau khi VietinBank ký phụ lục: Xanh hệ thống tự duyệt (xong), còn lại chuyển cấp duyệt `afterNeed`. */
const afterSign = (c: Ctx<CrLike>): CrState => (c.entity.afterNeed === 'SYS' || !c.entity.afterNeed ? 'xong' : (`cho:${c.entity.afterNeed}` as CrState));
const T = (t: Transition<CrState, CrEvent, CrLike>) => t;

export const changeRequestMachine: Machine<CrState, CrEvent, CrLike> = {
  name: 'changeRequest',
  stateOf: crState,
  transitions: [
    T({ from: ['cho_ky_cn:RM'], event: 'CUST_PAPER_UPLOAD', roles: ['RM'], validate: (c) => (c.input?.file ? null : fail(422, undefined, undefined, 'Tải phụ lục khách hàng đã ký.')), to: 'cho_vtb:RM' }),
    T({ from: ['cho_vtb:BGD'], event: 'BANK_SIGN', roles: ['BGD'], to: afterSign }),
    T({ from: ['cho_vtb:RM'], event: 'BANK_PAPER_UPLOAD', roles: ['RM'], validate: (c) => (c.input?.file ? null : fail(422, undefined, undefined, 'Tải phụ lục đủ chữ ký.')), to: afterSign }),
    T({
      from: ['cho:KSV'], event: 'APPROVE', roles: ['KSV'],
      pre: (c) => bankFirst(c) ?? (c.entity.createdBy === c.actor.id ? ruleFail('MSG-M42') : null),
      to: (c) => (c.entity.lane === 'D' ? 'cho:TSC_RM' : 'xong'),
    }),
    T({ from: ['cho:TSC_RM'], event: 'RMV_SAVE_DRAFT', roles: ['TSC_RM'], to: 'cho:TSC_RM' }),
    T({
      from: ['cho:TSC_RM'], event: 'RMV_SUBMIT', roles: ['TSC_RM'],
      validate: (c) => (c.entity.needLimits ? validateRmvSubmit(c.input) : validateRmvSubmit({ ...c.input, limits: { lim: 1, limTx: 1 } })),
      to: 'cho:TSC_KSV',
    }),
    T({ from: ['cho:TSC_RM'], event: 'RMV_RETURN_BRANCH', roles: ['TSC_RM'], validate: reasonRequired, to: 'cho:KSV' }),
    T({
      from: ['cho:TSC_KSV'], event: 'APPROVE', roles: ['TSC_KSV'],
      pre: (c) => bankFirst(c) ?? (!c.entity.rmvAt ? ruleFail('MSG-M41') : null) ?? (c.entity.rmvBy === c.actor.id ? ruleFail('MSG-M42') : null),
      validate: (c) =>
        (c.entity.needLimits ? validateLimits(c.input?.limits) : null) ??
        (String(c.input?.note ?? '').trim() ? null : ruleFail('MSG-M39', { field: 'ý kiến KSV VHT' })) ??
        (c.input?.rmvProposal === 'REJECT' && String(c.input?.note).trim() === DEFAULT_KSV_VHT_NOTE ? fail(422, undefined, undefined, 'Đề xuất của RM VHT là từ chối: nhập ý kiến giải trình.') : null),
      to: 'xong',
    }),
    T({ from: ['cho:TSC_KSV'], event: 'TSC_RETURN_RMV', roles: ['TSC_KSV'], validate: reasonRequired, to: 'cho:TSC_RM' }),
    T({ from: ['cho:KSV'], event: 'REJECT', roles: ['KSV'], validate: reasonRequired, to: 'tu_choi' }),
    T({ from: ['cho:TSC_KSV'], event: 'REJECT', roles: ['TSC_KSV'], validate: reasonRequired, to: 'tu_choi' }),
    T({ from: ['cho_ky_cn:RM', 'cho_vtb:RM'], event: 'REJECT', roles: ['RM'], validate: reasonRequired, to: 'tu_choi' }),
    // B3a chưa xong: KSV VHT phê duyệt bị chặn M41 (ghi DENIED); thao tác khác sai bước con: 409
    T({ from: ['cho:TSC_RM'], event: 'APPROVE', roles: ['TSC_KSV'], pre: () => ruleFail('MSG-M41'), to: 'cho:TSC_RM' }),
    T({ from: ['cho:TSC_RM'], event: 'TSC_RETURN_RMV', roles: ['TSC_KSV'], pre: () => stepFail('Yêu cầu đang ở bước RM VHT thẩm định (B3a).'), to: 'cho:TSC_RM' }),
    T({ from: ['cho:TSC_RM'], event: 'REJECT', roles: ['TSC_KSV'], pre: () => stepFail('Yêu cầu đang ở bước RM VHT thẩm định (B3a).'), to: 'cho:TSC_RM' }),
    // Thao tác sai bước con TSC: 409
    T({ from: ['cho:TSC_KSV'], event: 'RMV_SUBMIT', roles: ['TSC_RM'], pre: () => stepFail('Yêu cầu đã qua bước RM VHT thẩm định (B3b).'), to: 'cho:TSC_KSV' }),
    T({ from: ['cho:TSC_KSV'], event: 'RMV_SAVE_DRAFT', roles: ['TSC_RM'], pre: () => stepFail('Yêu cầu đã qua bước RM VHT thẩm định (B3b).'), to: 'cho:TSC_KSV' }),
    T({ from: ['cho:TSC_KSV'], event: 'RMV_RETURN_BRANCH', roles: ['TSC_RM'], pre: () => stepFail('Yêu cầu đã qua bước RM VHT thẩm định (B3b).'), to: 'cho:TSC_KSV' }),
  ],
};
