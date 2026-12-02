/**
 * Dữ liệu mẫu theo mockup MA, MM: chi nhánh, cán bộ (kể cả RM VHT, KSV VHT của CR-HG4-G09b), tài khoản MA,
 * merchant đang hoạt động, kho thiết bị, cấu hình quét mặc định.
 */
import { js, type DB } from './index.js';
import { hashPassword } from '../lib/auth.js';
import { DEVICE_STOCK } from '../sim/fixtures.js';
import { DEFAULT_SCAN_CONFIG } from '../services/monitoringService.js';
import { vietQrPayload } from '../services/activationService.js';

export const MA_PASSWORD = 'Abc@1234';

export const BRANCHES = [
  ['HN', 'Chi nhánh TP. Hà Nội'],
  ['HK', 'Chi nhánh Hoàn Kiếm'],
  ['BD', 'Chi nhánh Ba Đình'],
  ['DN', 'Chi nhánh Đống Đa'],
  ['HCM', 'Chi nhánh TP. Hồ Chí Minh'],
];

/** [id đăng nhập, mã, tên, chức danh, vai trò, chi nhánh] */
export const STAFF = [
  ['rm.hn', 'RM0101', 'Nguyễn Thị B', 'RM', 'RM', 'HN'],
  ['rm2.hn', 'RM0102', 'Phạm Quốc Huy', 'RM', 'RM', 'HN'],
  ['rm.hk', 'RM2203', 'Trần Văn Hùng', 'RM', 'RM', 'HK'],
  ['rm.bd', 'RM3307', 'Lê Thu Trang', 'RM', 'RM', 'BD'],
  ['rm.dn', 'RM4410', 'Vũ Thị Lan', 'RM', 'RM', 'DN'],
  ['rm.hcm', 'RM5520', 'Ngô Văn Tài', 'RM', 'RM', 'HCM'],
  ['gdv.hn', 'GD0105', 'Đặng Thu Hương', 'GDV', 'GDV', 'HN'],
  ['bgd.hn', 'BG0101', 'Lê Thị D', 'Phó Giám đốc', 'BGD', 'HN'],
  ['bgd.hk', 'BG2201', 'Hoàng Văn E', 'Phó Giám đốc', 'BGD', 'HK'],
  ['ksv.hn', 'KS0101', 'Trần Văn C', 'KSV', 'KSV', 'HN'],
  ['ksv2.hn', 'KS0102', 'Mai Thị G', 'KSV', 'KSV', 'HN'],
  ['ksv.hk', 'KS2201', 'Bùi Văn K', 'KSV', 'KSV', 'HK'],
  ['bgd.bd', 'BG3301', 'Trịnh Văn Nam', 'Phó Giám đốc', 'BGD', 'BD'],
  ['ksv.bd', 'KS3301', 'Lưu Thị Hằng', 'KSV', 'KSV', 'BD'],
  ['bgd.dn', 'BG4401', 'Cao Minh Tuấn', 'Phó Giám đốc', 'BGD', 'DN'],
  ['ksv.dn', 'KS4401', 'Hà Thị Nga', 'KSV', 'KSV', 'DN'],
  ['tsc.rm', 'TS0011', 'Nguyễn Hải Yến', 'RM VHT', 'TSC_RM', null],
  ['tsc.rm2', 'TS0012', 'Phan Đức Long', 'RM VHT', 'TSC_RM', null],
  ['tsc.vht', 'TS0021', 'Đỗ Minh Khôi', 'KSV VHT', 'TSC_KSV', null],
  ['tsc.vht2', 'TS0022', 'Lý Thanh Tâm', 'KSV VHT', 'TSC_KSV', null],
  ['tsc.admin', 'TS0001', 'Quản trị TSC', 'Quản trị', 'TSC_ADMIN', null],
] as const;

export const MA_USERS = [
  ['0912345789', 'Nguyễn Văn A', 'ketoan@abc.vn'],
  ['0903112456', 'Trần Thị Bình', 'barluna@gmail.com'],
  ['0988456123', 'Lê Minh Châu', 'finance@saoviet.travel'],
  ['0977888221', 'Phạm Minh An', 'minhan@gmail.com'],
  ['0936818818', 'Hoàng Minh Đức', 'duc.hoang@anphatfashion.vn'],
  ['0912000789', 'Vũ Đức Minh', 'ketoan@phoco.vn'],
  ['0904000669', 'Đỗ Thu Hà', 'fo@hotelhotay.vn'],
  ['0911555777', 'Trương Văn Phú', 'phu@phugia.vn'],
  ['0904222333', 'Ngô Thị Hà', 'ha@dulichq.vn'],
];

const svc = (o: Record<string, unknown>) => ({ qr: false, pos: false, intl: false, ecom: false, aio: false, aioType: '', loa: false, installment: false, ...o });

/** Merchant mẫu (mockup MM "Danh sách merchant"). */
const MERCHANTS = [
  {
    id: 'M2490', mid: 'MC00002490', name: 'CÔNG TY TNHH NHÀ HÀNG PHỐ CỔ', tax: '0101000249', cif: '300100249', biz: 'Doanh nghiệp', mcc: '5812',
    address: '123 Phố Đội Cấn, Phường Ba Đình, TP. Hà Nội', rep: { name: 'Vũ Đức Minh', title: 'Giám đốc', idNo: '001080011223', phone: '0912000789' },
    contact: { name: 'Vũ Đức Minh', phone: '0912000789', email: 'ketoan@phoco.vn' }, svc: svc({ qr: true, pos: true, aio: true, aioType: 'AIO', aioProvider: 'NCC B', loa: true, loaProvider: '9Pay' }),
    lane: 'X', score: -10, channel: 'MA', contract: 'MAP-2026-0002490', branch: 'HN', rm: 'rm.hn', approvedBy: 'Hệ thống', daysAgo: 3,
    stores: [['PHO CO HANG BAC', '123 Phố Đội Cấn, Phường Ba Đình', '111002811588', 2], ['PHO CO MA MAY', '45 Phố Kim Mã, Phường Giảng Võ', '111002994410', 1]],
  },
  {
    id: 'M2471', mid: 'MC00002471', name: 'HKD TẠP HÓA MINH AN', tax: '8012345678', cif: '300102471', biz: 'Hộ kinh doanh', mcc: '5411',
    address: '12 Ngõ Huế, Phường Hai Bà Trưng, TP. Hà Nội', rep: { name: 'Phạm Minh An', title: 'Chủ hộ', idNo: '001090022334', phone: '0977888221' },
    contact: { name: 'Phạm Minh An', phone: '0977888221', email: 'minhan@gmail.com' }, svc: svc({ qr: true, loa: true, loaProvider: '9Pay' }),
    lane: 'X', score: -10, channel: 'MA', contract: 'MAP-2026-0002471', branch: 'HN', rm: 'rm.hn', approvedBy: 'Hệ thống', daysAgo: 9,
    stores: [['TAP HOA MINH AN', '12 Ngõ Huế, Phường Hai Bà Trưng', '111005182244', 1]],
  },
  {
    id: 'M2455', mid: 'MC00002455', name: 'CÔNG TY TNHH KHÁCH SẠN HỒ TÂY', tax: '0107654321', cif: '300124455', biz: 'Doanh nghiệp', mcc: '7011',
    address: '9 Đường Thanh Niên, Phường Tây Hồ, TP. Hà Nội', rep: { name: 'Đỗ Thu Hà', title: 'Giám đốc', idNo: '001082033445', phone: '0904000669' },
    contact: { name: 'Đỗ Thu Hà', phone: '0904000669', email: 'fo@hotelhotay.vn' }, svc: svc({ qr: true, pos: true, intl: true, aio: true, aioType: 'REGULAR' }),
    lane: 'D', score: 60, channel: 'MM', contract: 'MAP-2026-0002455', branch: 'HN', rm: 'rm.hn', approvedBy: 'KSV VHT (TSC)', daysAgo: 200,
    stores: [['KHACH SAN HO TAY', '9 Đường Thanh Niên, Phường Tây Hồ', '111003339090', 0]],
  },
  {
    id: 'M2512', mid: 'MC00002512', name: 'CÔNG TY TNHH THỜI TRANG AN PHÁT', tax: '0106112233', cif: '300112512', biz: 'Doanh nghiệp', mcc: '5651',
    address: '56 Phố Hàng Đào, Phường Hoàn Kiếm, TP. Hà Nội', rep: { name: 'Hoàng Minh Đức', title: 'Giám đốc', idNo: '001085044556', phone: '0936818818' },
    contact: { name: 'Hoàng Minh Đức', phone: '0936818818', email: 'duc.hoang@anphatfashion.vn' }, svc: svc({ qr: true }),
    lane: 'X', score: -10, channel: 'MA', contract: 'MAP-2026-0002512', branch: 'HN', rm: 'rm.hn', approvedBy: 'Hệ thống', daysAgo: 15,
    stores: [['AN PHAT HANG DAO', '56 Phố Hàng Đào, Phường Hoàn Kiếm', '111006273366', 0], ['AN PHAT XUAN THUY', '128 Đường Xuân Thủy, Phường Cầu Giấy', '111006273366', 0]],
  },
];

export function seed(db: DB, now: Date = new Date()) {
  const iso = now.toISOString();
  const run = db.transaction(() => {
    const has = db.prepare('SELECT COUNT(*) AS n FROM branches').get() as { n: number };
    if (has.n) return false;
    for (const [code, name] of BRANCHES) db.prepare('INSERT INTO branches (code, name) VALUES (?,?)').run(code, name);
    for (const [id, code, name, title, role, branch] of STAFF)
      db.prepare('INSERT INTO staff (id, code, name, title, role, branch) VALUES (?,?,?,?,?,?)').run(id, code, name, title, role, branch);
    const pw = hashPassword(MA_PASSWORD);
    for (const [phone, name, email] of MA_USERS)
      db.prepare('INSERT INTO ma_users (phone, name, email, password_hash, efast_linked, created_at) VALUES (?,?,?,?,1,?)').run(phone, name, email, pw, iso);
    for (const dv of DEVICE_STOCK)
      db.prepare('INSERT INTO devices (serial, model, type, stock_branch, status, ref, note) VALUES (?,?,?,?,?,?,?)').run(dv.serial, dv.model, dv.type, dv.branch, dv.status ?? 'IN_STOCK', dv.ref ?? null, dv.status === 'FAULTY' ? dv.ref : null);
    let vac = 96880000000;
    for (const m of MERCHANTS) {
      const at = new Date(now.getTime() - m.daysAgo * 86_400_000).toISOString();
      db.prepare(
        `INSERT INTO merchants (id, mid, name, tax_code, cif, biz_type, address, rep, contact, mcc, svc, lane, score, risk, channel, contract_no, branch_code, rm_id,
          approved_by, approved_at, last_review_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(m.id, m.mid, m.name, m.tax, m.cif, m.biz, m.address, js(m.rep), js(m.contact), m.mcc, js(m.svc), m.lane, m.score, js({ ageMonths: 48, existingCif12m: true }),
        m.channel, m.contract, m.branch, m.rm, m.approvedBy, at, at, at);
      db.prepare("INSERT INTO merchant_branches (id, merchant_id, name, is_default) VALUES (?,?, 'Chi nhánh mặc định', 1)").run(`${m.id}-BR0`, m.id);
      db.prepare("INSERT INTO memberships (id, phone, merchant_id, role, owner) VALUES (?,?,?, 'ADMIN', 1)").run(`${m.id}-OWN`, m.contact.phone, m.id);
      m.stores.forEach(([name, address, acc, loa], i) => {
        const sid = `${m.id}-S${i + 1}`;
        const v = String(++vac);
        const pttt = ['VietQR', ...(m.svc.pos ? ['Thẻ qua POS'] : [])];
        db.prepare('INSERT INTO stores (id, merchant_id, name, address, account_no, vac, pttt, loa_qty, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(sid, m.id, name, address, acc, v, js(pttt), loa, at);
        db.prepare('INSERT INTO qrs (id, store_id, vac, payload, created_at) VALUES (?,?,?,?,?)').run(`${sid}-Q`, sid, v, vietQrPayload(v, name as string), at);
      });
    }
    // Phòng 2 TID mẫu đang dùng
    db.prepare("INSERT INTO terminals (tid, serial, merchant_id, store_id, status, created_at) VALUES ('60012490', '2407B10088', 'M2490', 'M2490-S1', 'ACTIVE', ?)").run(iso);
    db.prepare("INSERT INTO terminals (tid, serial, merchant_id, store_id, status, created_at) VALUES ('60002417', '2410A92004', NULL, NULL, 'ACTIVE', ?)").run(iso);
    const c = DEFAULT_SCAN_CONFIG;
    db.prepare('INSERT INTO scan_config (id, cycle_x, cycle_v, cycle_d, sample_pct, rules, events) VALUES (1,?,?,?,?,?,?)')
      .run(c.cycleX, c.cycleV, c.cycleD, c.samplePct, js(c.rules), js(c.events));
    return true;
  });
  return run();
}
