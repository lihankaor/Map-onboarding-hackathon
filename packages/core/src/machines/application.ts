/**
 * Máy trạng thái hồ sơ onboarding (SRS 4.2 + CR-HG4-G09b + G-02, G-03, G-10).
 * 9 trạng thái, không thêm trạng thái mới. `cho_tsc` chia hai bước con theo `rmvAt`:
 * rỗng là B3a (RM VHT thẩm định), có giá trị là B3b (KSV VHT phê duyệt).
 */
import { fail, ruleFail, stepFail, type GuardFail, type Machine, type Transition, type Ctx } from '../machine.js';
import type { Lane } from '../types.js';

export const APP_STATES = ['draft', 'chuyen_cn', 'cho_rm', 'cho_vtb', 'cho_ksv', 'cho_tsc', 'active', 'tra_lai', 'tu_choi'] as const;
export type AppState = (typeof APP_STATES)[number];
export const APP_OPEN_STATES: AppState[] = ['draft', 'chuyen_cn', 'cho_rm', 'cho_vtb', 'cho_ksv', 'cho_tsc', 'tra_lai'];

export type AppEvent =
  | 'CUSTOMER_SIGNED'
  | 'TO_BRANCH'
  | 'WITHDRAW_BRANCH'
  | 'MM_SEND_PAPER'
  | 'CIF_CONFIRM'
  | 'ADVICE_CONFIRM'
  | 'BRANCH_PAPER_UPLOAD'
  | 'CUST_NOT_SIGN'
  | 'RM_SUBMIT'
  | 'BANK_SIGN'
  | 'BANK_PAPER_UPLOAD'
  | 'APPROVE'
  | 'RMV_SAVE_DRAFT'
  | 'RMV_SUBMIT'
  | 'RMV_RETURN_BRANCH'
  | 'TSC_RETURN_RMV'
  | 'RETURN'
  | 'REJECT'
  | 'RESUBMIT'
  | 'DEVICE_UNAVAILABLE'
  | 'RM_REASSIGN_DEVICE';

/** Hình dạng tối thiểu của hồ sơ mà máy cần. */
export interface AppLike {
  status: AppState;
  src: 'MA' | 'EFAST' | 'MM';
  lane: Lane;
  signMethod?: string | null; // EFAST, IPAY, PAPER
  bankSigned: boolean;
  noCif?: boolean;
  cifDone?: boolean;
  accMode?: string | null;
  adviceDone?: boolean;
  rmvAt?: string | null;
  rmvBy?: string | null;
  createdBy?: string | null;
  ownerPhone?: string | null;
  returnFrom?: AppState | null;
}

export interface Limits { lim: number; limTx: number; mon?: 3 | 6; hold?: 'KHONG' | 'T2_30_NGAY'; fn?: string[] }
export interface RmvChecks { eff: boolean; branchOpinion: boolean; risk: boolean }

const digital = (a: AppLike) => a.signMethod === 'EFAST' || a.signMethod === 'IPAY';
const needBankSigned = (c: Ctx<AppLike>): GuardFail | null => (c.entity.bankSigned ? null : ruleFail('MSG-M08'));
const reasonRequired = (c: Ctx<AppLike>): GuardFail | null => (String(c.input?.reason ?? '').trim() ? null : ruleFail('MSG-M25'));
const isOwner = (c: Ctx<AppLike>): GuardFail | null =>
  c.actor.kind === 'MA' && c.entity.ownerPhone !== c.actor.id ? fail(404, undefined, undefined, 'Không tìm thấy hồ sơ.') : null;
const notMaker = (c: Ctx<AppLike>): GuardFail | null =>
  c.entity.createdBy && c.entity.createdBy === c.actor.id ? fail(422, 'MSG-M42') : null; // BR-14

/** B3a: rmvAt rỗng. TSC_RM thao tác ở B3b, hoặc ngược lại: 409 INVALID_TRANSITION. */
const inB3a = (c: Ctx<AppLike>) => (c.entity.rmvAt ? stepFail('Hồ sơ đã qua bước RM VHT thẩm định (B3b).') : null);
const inB3b = (c: Ctx<AppLike>) => (!c.entity.rmvAt ? stepFail('Hồ sơ đang ở bước RM VHT thẩm định (B3a).') : null);

export function validateLimits(l: Partial<Limits> | undefined, noteRequired?: { note?: string; field: string }): GuardFail | null {
  if (!l || l.lim == null || !(l.lim > 0)) return ruleFail('MSG-M39', { field: 'hạn mức giao dịch / ngày' });
  if (l.limTx == null || !(l.limTx > 0)) return ruleFail('MSG-M39', { field: 'hạn mức / giao dịch' });
  if (l.limTx > l.lim) return ruleFail('MSG-M40');
  if (noteRequired && !String(noteRequired.note ?? '').trim()) return ruleFail('MSG-M39', { field: noteRequired.field });
  return null;
}

/** Guard RMV_SUBMIT (B3a): đủ 3 rmv_checks, rmv_note không trống (M43), limTx <= lim. */
export function validateRmvSubmit(input: any): GuardFail | null {
  const ck: Partial<RmvChecks> = input?.checks ?? {};
  if (!(ck.eff && ck.branchOpinion && ck.risk))
    return fail(422, undefined, undefined, 'Nút Trình bật khi RM VHT đã tích đủ 3 mục rà soát.');
  const lf = validateLimits(input?.limits);
  if (lf) return lf;
  if (!['APPROVE', 'REJECT'].includes(input?.proposal ?? 'APPROVE')) return fail(422, undefined, undefined, 'Đề xuất không hợp lệ.');
  if (!String(input?.note ?? '').trim()) return ruleFail('MSG-M43');
  if (String(input.note).length > 1000) return fail(422, undefined, undefined, 'Ý kiến tối đa 1.000 ký tự.');
  return null;
}

export const DEFAULT_KSV_VHT_NOTE = 'Phê duyệt theo đề xuất RM VHT.';

const T = (t: Transition<AppState, AppEvent, AppLike>) => t;

export const applicationMachine: Machine<AppState, AppEvent, AppLike> = {
  name: 'application',
  stateOf: (a) => a.status,
  transitions: [
    // Chặng 1, 2: khởi tạo, khách hàng ký. Làn chốt khi KH ký (G-02).
    T({ from: ['draft'], event: 'CUSTOMER_SIGNED', roles: ['SYSTEM'], to: (c) => (c.entity.src === 'MM' || c.entity.lane === 'X' ? 'cho_vtb' : 'cho_rm') }),
    T({ from: ['draft'], event: 'TO_BRANCH', roles: ['MA_ADMIN', 'SYSTEM'], pre: isOwner, to: 'chuyen_cn' }),
    T({
      from: ['chuyen_cn'], event: 'WITHDRAW_BRANCH', roles: ['MA_ADMIN'], to: 'draft',
      pre: (c) => isOwner(c) ?? (c.entity.noCif ? fail(422, 'MSG-K01') : null),
    }),
    T({ from: ['draft'], event: 'MM_SEND_PAPER', roles: ['RM'], pre: (c) => (c.entity.src !== 'MM' ? stepFail() : null), to: 'cho_vtb' }),
    // Chặng 3: chi nhánh, G-10 khách hàng không ký
    T({ from: ['chuyen_cn'], event: 'CIF_CONFIRM', roles: ['RM'], pre: (c) => (c.entity.noCif && !c.entity.cifDone ? null : stepFail('Hồ sơ không cần xác nhận CIF.')), to: 'chuyen_cn' }),
    T({ from: ['chuyen_cn'], event: 'ADVICE_CONFIRM', roles: ['RM'], pre: (c) => (c.entity.accMode === 'ADVICE' && !c.entity.adviceDone ? null : stepFail('Hồ sơ không có phương án báo có cần chốt.')), to: 'chuyen_cn' }),
    T({
      from: ['chuyen_cn'], event: 'BRANCH_PAPER_UPLOAD', roles: ['RM'],
      // Mockup: làn Xanh sang GĐ CN ký tay; Vàng, Đỏ qua RM thẩm định trước
      to: (c) => (c.entity.lane === 'X' ? 'cho_vtb' : 'cho_rm'),
      pre: (c) =>
        c.entity.noCif && !c.entity.cifDone
          ? ruleFail('MSG-M26')
          : c.entity.accMode === 'ADVICE' && !c.entity.adviceDone
            ? fail(422, undefined, undefined, 'Chốt tài khoản nhận tiền (phương án báo có) trước khi gửi hồ sơ.')
            : null,
      validate: (c) => (c.input?.file ? null : fail(422, undefined, undefined, 'Tải bản scan hợp đồng khách hàng đã ký.')),
    }),
    T({ from: ['chuyen_cn'], event: 'CUST_NOT_SIGN', roles: ['RM'], validate: reasonRequired, to: 'tu_choi' }),
    T({ from: ['cho_rm'], event: 'RM_SUBMIT', roles: ['RM'], validate: (c) => (String(c.input?.note ?? '').trim() ? null : ruleFail('MSG-M27')), to: 'cho_vtb' }),
    // Chặng 4: VietinBank ký (BR-10, BR-11): Xanh tự duyệt, Vàng, Đỏ chuyển KSV CN
    T({ from: ['cho_vtb'], event: 'BANK_SIGN', roles: ['BGD'], pre: (c) => (digital(c.entity) ? null : stepFail('Hồ sơ ký tay: RM tải bản Giám đốc CN đã ký.')), to: (c) => (c.entity.lane === 'X' ? 'active' : 'cho_ksv') }),
    T({
      from: ['cho_vtb'], event: 'BANK_PAPER_UPLOAD', roles: ['RM'], pre: (c) => (digital(c.entity) ? stepFail('Hồ sơ ký số: chờ BGĐ CN ký số trên MM.') : null),
      validate: (c) => (c.input?.file ? null : fail(422, undefined, undefined, 'Tải bản đủ chữ ký hai bên.')),
      to: (c) => (c.entity.lane === 'X' ? 'active' : 'cho_ksv'),
    }),
    // Chặng 5: phê duyệt
    T({ from: ['cho_ksv'], event: 'APPROVE', roles: ['KSV'], pre: (c) => needBankSigned(c) ?? notMaker(c), to: (c) => (c.entity.lane === 'D' ? 'cho_tsc' : 'active') }),
    T({
      from: ['cho_tsc'], event: 'APPROVE', roles: ['TSC_KSV'],
      pre: (c) => needBankSigned(c) ?? (!c.entity.rmvAt ? ruleFail('MSG-M41') : null) ?? (c.entity.rmvBy === c.actor.id ? ruleFail('MSG-M42') : null) ?? notMaker(c),
      validate: (c) => validateLimits(c.input?.limits, { note: c.input?.note, field: 'ý kiến KSV VHT' }) ?? (c.input?.rmvProposal === 'REJECT' && String(c.input?.note).trim() === DEFAULT_KSV_VHT_NOTE ? fail(422, undefined, undefined, 'Đề xuất của RM VHT là từ chối: nhập ý kiến giải trình khi phê duyệt.') : null),
      to: 'active',
    }),
    T({ from: ['cho_tsc'], event: 'RMV_SAVE_DRAFT', roles: ['TSC_RM'], pre: (c) => needBankSigned(c) ?? inB3a(c), to: 'cho_tsc' }),
    T({ from: ['cho_tsc'], event: 'RMV_SUBMIT', roles: ['TSC_RM'], pre: (c) => needBankSigned(c) ?? inB3a(c), validate: (c) => validateRmvSubmit(c.input), to: 'cho_tsc' }),
    T({
      from: ['cho_tsc'], event: 'RMV_RETURN_BRANCH', roles: ['TSC_RM'], pre: inB3a,
      validate: (c) => reasonRequired(c) ?? (String(c.input.reason).length > 1000 ? fail(422, undefined, undefined, 'Lý do tối đa 1.000 ký tự.') : null),
      to: 'cho_ksv',
    }),
    T({ from: ['cho_tsc'], event: 'TSC_RETURN_RMV', roles: ['TSC_KSV'], pre: inB3b, validate: reasonRequired, to: 'cho_tsc' }),
    // Yêu cầu bổ sung, từ chối (UC-MM-05 mục E)
    T({ from: ['cho_rm'], event: 'RETURN', roles: ['RM'], validate: reasonRequired, to: 'tra_lai' }),
    T({ from: ['cho_ksv'], event: 'RETURN', roles: ['KSV'], validate: reasonRequired, to: 'tra_lai' }),
    T({ from: ['cho_tsc'], event: 'RETURN', roles: ['TSC_KSV'], pre: inB3b, validate: reasonRequired, to: 'tra_lai' }),
    T({ from: ['cho_rm'], event: 'REJECT', roles: ['RM'], validate: reasonRequired, to: 'tu_choi' }),
    T({ from: ['cho_ksv'], event: 'REJECT', roles: ['KSV'], validate: reasonRequired, to: 'tu_choi' }),
    T({ from: ['cho_tsc'], event: 'REJECT', roles: ['TSC_KSV'], pre: inB3b, validate: reasonRequired, to: 'tu_choi' }),
    T({
      from: ['tra_lai'], event: 'RESUBMIT', roles: ['MA_ADMIN', 'RM'],
      pre: (c) => (c.entity.returnFrom ? stepFail('Hồ sơ bị trả do thiết bị: RM gán lại thiết bị.') : null) ?? isOwner(c) ?? (c.actor.role === 'RM' && c.entity.src !== 'MM' ? stepFail('Khách hàng bổ sung, gửi lại trên MA.') : null),
      to: 'cho_rm',
    }),
    // G-03: thiết bị bị hồ sơ khác dùng trước
    T({ from: ['cho_vtb', 'cho_ksv', 'cho_tsc'], event: 'DEVICE_UNAVAILABLE', roles: ['SYSTEM'], to: 'tra_lai' }),
    T({ from: ['tra_lai'], event: 'RM_REASSIGN_DEVICE', roles: ['RM'], pre: (c) => (c.entity.returnFrom ? null : stepFail('Hồ sơ không bị trả do thiết bị.')), to: (c) => c.entity.returnFrom as AppState }),
  ],
};

/** Vai trò đang chờ xử lý (tab "Cần tôi xử lý"). */
export function appNeedRole(a: AppLike): string | null {
  switch (a.status) {
    case 'chuyen_cn':
    case 'cho_rm':
      return 'RM';
    case 'cho_vtb':
      return digital(a) ? 'BGD' : 'RM';
    case 'cho_ksv':
      return 'KSV';
    case 'cho_tsc':
      return a.rmvAt ? 'TSC_KSV' : 'TSC_RM';
    case 'tra_lai':
      return a.returnFrom ? 'RM' : a.src === 'MM' ? 'RM' : 'CUSTOMER';
    case 'draft':
      return a.src === 'MM' ? 'RM' : 'CUSTOMER';
    default:
      return null;
  }
}
