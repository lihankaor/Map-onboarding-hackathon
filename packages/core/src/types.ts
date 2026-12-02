/** Kiểu dùng chung toàn hệ thống. */

export const STAFF_ROLES = ['RM', 'GDV', 'BGD', 'KSV', 'TSC_RM', 'TSC_KSV', 'TSC_ADMIN'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type MaRole = 'MA_ADMIN' | 'MA_STAFF';
export type Role = StaffRole | MaRole | 'SYSTEM' | 'PARTNER';

export const TSC_ROLES: StaffRole[] = ['TSC_RM', 'TSC_KSV', 'TSC_ADMIN'];
export const isCentral = (r: Role) => (TSC_ROLES as Role[]).includes(r);

export type Lane = 'X' | 'V' | 'D';
export const LANE_RANK: Record<Lane, number> = { X: 0, V: 1, D: 2 };
export const LANE_NAME: Record<Lane, string> = { X: 'Xanh', V: 'Vàng', D: 'Đỏ' };

export interface Actor {
  kind: 'STAFF' | 'MA' | 'SYSTEM' | 'PARTNER';
  id: string; // mã cán bộ, số điện thoại MA, 'SYSTEM'
  name: string;
  role: Role; // với MA: vai trò trên merchant đang thao tác (gán theo ngữ cảnh)
  branch?: string; // chi nhánh cán bộ
  title?: string;
  /** Bản trải nghiệm: một cán bộ mẫu xử lý hồ sơ của mọi chi nhánh (như mockup). */
  allBranches?: boolean;
}

export const SYSTEM_ACTOR: Actor = { kind: 'SYSTEM', id: 'SYSTEM', name: 'Hệ thống', role: 'SYSTEM' };

/** Dịch vụ đăng ký (SRS 4.1 svc). */
export interface Svc {
  qr: boolean;
  pos: boolean; // thanh toán thẻ qua POS
  intl?: boolean;
  ecom: boolean;
  website?: string;
  aio?: boolean; // có thiết bị POS
  aioType?: 'AIO' | 'REGULAR' | '';
  aioProvider?: string;
  loa?: boolean;
  loaProvider?: string;
  installment?: boolean;
}

export const hasCard = (s: Partial<Svc> | undefined | null) => !!(s && (s.pos || s.ecom));
export const regularPos = (s: Partial<Svc> | undefined | null) => !!(s && s.aio && s.aioType === 'REGULAR');
export const aioPos = (s: Partial<Svc> | undefined | null) => !!(s && s.aio && s.aioType === 'AIO');
