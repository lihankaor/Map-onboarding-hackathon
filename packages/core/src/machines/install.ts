/**
 * Thiết bị (SRS 4.3, 4.6, 4.7):
 * GL (POS thông thường): cho_gan -> cho_lap -> cho_kh -> xong. RM, GDV gán máy, hẹn, bàn giao; KH xác nhận OTP.
 * LD (POS All in One): gui_ncc -> ncc_hen -> xong, NCC cập nhật qua API.
 * KL (loa): gui_dt -> dt_giao -> xong, đối tác cập nhật qua API.
 */
import { fail, type Machine, type Transition } from '../machine.js';

export type InstallKind = 'GL' | 'LD' | 'KL';
export type InstallState = 'cho_gan' | 'cho_lap' | 'cho_kh' | 'gui_ncc' | 'ncc_hen' | 'gui_dt' | 'dt_giao' | 'xong';
export type InstallEvent = 'ASSIGN' | 'ASSIGN_COMPLETE' | 'APPOINTMENT' | 'HANDOVER' | 'CUSTOMER_CONFIRM' | 'PARTNER_ACCEPTED' | 'PARTNER_DONE';

export interface InstallLike {
  kind: InstallKind;
  status: InstallState;
  appointmentAt?: string | null;
  allAssigned?: boolean;
}

const T = (t: Transition<InstallState, InstallEvent, InstallLike>) => t;
const kindIs = (k: InstallKind) => (c: { entity: InstallLike }) => (c.entity.kind === k ? null : fail(409, undefined, undefined, `Yêu cầu không phải loại ${k}.`));

export const installMachine: Machine<InstallState, InstallEvent, InstallLike> = {
  name: 'install',
  stateOf: (i) => i.status,
  transitions: [
    T({ from: ['cho_gan'], event: 'ASSIGN', roles: ['RM', 'GDV'], pre: kindIs('GL'), to: 'cho_gan' }),
    T({ from: ['cho_gan'], event: 'ASSIGN_COMPLETE', roles: ['SYSTEM'], pre: (c) => (c.entity.allAssigned ? null : fail(409)), to: 'cho_lap' }),
    T({ from: ['cho_lap'], event: 'APPOINTMENT', roles: ['RM', 'GDV'], pre: kindIs('GL'), to: 'cho_lap' }),
    T({
      from: ['cho_lap'], event: 'HANDOVER', roles: ['RM', 'GDV'],
      pre: (c) => kindIs('GL')(c) ?? (c.entity.appointmentAt ? null : fail(422, undefined, undefined, 'Gửi SMS hẹn lịch trước khi tải biên bản bàn giao.')),
      validate: (c) => (Array.isArray(c.input?.files) && c.input.files.length ? null : fail(422, undefined, undefined, 'Tải biên bản bàn giao.')),
      to: 'cho_kh',
    }),
    T({ from: ['cho_kh'], event: 'CUSTOMER_CONFIRM', roles: ['MA_ADMIN'], to: 'xong' }),
    T({ from: ['gui_ncc'], event: 'PARTNER_ACCEPTED', roles: ['PARTNER', 'SYSTEM'], to: 'ncc_hen' }),
    T({ from: ['ncc_hen'], event: 'PARTNER_DONE', roles: ['PARTNER', 'SYSTEM'], to: 'xong' }),
    T({ from: ['gui_dt'], event: 'PARTNER_ACCEPTED', roles: ['PARTNER', 'SYSTEM'], to: 'dt_giao' }),
    T({ from: ['dt_giao'], event: 'PARTNER_DONE', roles: ['PARTNER', 'SYSTEM'], to: 'xong' }),
  ],
};

export const INSTALL_INITIAL: Record<InstallKind, InstallState> = { GL: 'cho_gan', LD: 'gui_ncc', KL: 'gui_dt' };
export const INSTALL_TEXT: Record<InstallState, string> = {
  cho_gan: 'Chờ gán thiết bị',
  cho_lap: 'Chờ lắp đặt',
  cho_kh: 'Chờ KH xác nhận',
  gui_ncc: 'Đã gửi NCC, chờ tiếp nhận',
  ncc_hen: 'NCC đã hẹn lịch lắp đặt',
  gui_dt: 'Đã gửi đối tác, chờ tiếp nhận',
  dt_giao: 'Đối tác đang giao, kết nối loa',
  xong: 'Hoàn tất',
};
