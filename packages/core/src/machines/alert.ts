/**
 * Cảnh báo giám sát CB (SRS 4.5, UC-MM-11). RM CN rà soát, KSV CN xác nhận.
 * Sự kiện làm tăng làn chỉ áp dụng làn mới khi KSV CN xác nhận.
 */
import { fail, ruleFail, type Machine, type Transition } from '../machine.js';

export type AlertState = 'ghi_nhan' | 'moi' | 'gui_kh' | 'kh_bo_sung' | 'cho_ksv' | 'dong' | 'dong_mer';
export type AlertEvent = 'VERIFY' | 'ASK_CUSTOMER' | 'PROPOSE_CLOSE' | 'CUSTOMER_SUBMIT' | 'CONFIRM' | 'RETURN' | 'AUTO_CLOSE';
export interface AlertLike {
  status: AlertState;
  proposal?: 'OK' | 'CLOSE' | null;
  /** Khách hàng đã gửi bổ sung: KSV trả lại thì về kh_bo_sung. */
  supplied?: boolean;
}
export const ALERT_OPEN: AlertState[] = ['moi', 'gui_kh', 'kh_bo_sung', 'cho_ksv'];
const T = (t: Transition<AlertState, AlertEvent, AlertLike>) => t;

export const alertMachine: Machine<AlertState, AlertEvent, AlertLike> = {
  name: 'alert',
  stateOf: (a) => a.status,
  transitions: [
    T({ from: ['moi', 'kh_bo_sung', 'gui_kh'], event: 'VERIFY', roles: ['RM'], validate: (c) => (String(c.input?.note ?? '').trim() ? null : ruleFail('MSG-M27')), to: 'cho_ksv' }),
    T({
      from: ['moi', 'kh_bo_sung', 'gui_kh'], event: 'ASK_CUSTOMER', roles: ['RM'],
      validate: (c) => (String(c.input?.title ?? '').trim() && String(c.input?.body ?? '').trim() ? null : ruleFail('MSG-H11')),
      to: 'gui_kh',
    }),
    T({ from: ['moi', 'kh_bo_sung', 'gui_kh'], event: 'PROPOSE_CLOSE', roles: ['RM'], validate: (c) => (String(c.input?.reason ?? '').trim() ? null : ruleFail('MSG-H08')), to: 'cho_ksv' }),
    T({ from: ['gui_kh'], event: 'CUSTOMER_SUBMIT', roles: ['MA_ADMIN'], validate: (c) => (Array.isArray(c.input?.files) && c.input.files.length ? null : fail(422, undefined, undefined, 'Tải giấy tờ bổ sung.')), to: 'kh_bo_sung' }),
    T({ from: ['cho_ksv'], event: 'CONFIRM', roles: ['KSV'], to: (c) => (c.entity.proposal === 'CLOSE' ? 'dong_mer' : 'dong') }),
    T({ from: ['cho_ksv'], event: 'RETURN', roles: ['KSV'], validate: (c) => (String(c.input?.reason ?? '').trim() ? null : ruleFail('MSG-M25')), to: (c) => (c.entity.supplied ? 'kh_bo_sung' : 'moi') }),
    T({ from: ['moi', 'gui_kh', 'kh_bo_sung', 'cho_ksv', 'ghi_nhan'], event: 'AUTO_CLOSE', roles: ['SYSTEM'], to: 'dong' }),
  ],
};
