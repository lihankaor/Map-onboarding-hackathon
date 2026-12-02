/**
 * Dữ liệu mẫu của bản trải nghiệm theo mockup (chạy sau seed() khi config.demo): chi nhánh, cán bộ, tài khoản MA, vai trò,
 * điểm bán của Phố Cổ, 3 hồ sơ chờ (Bar Luna, Sao Việt, Phú Gia), 2 yêu cầu (YC2601, YC2602).
 * Test nghiệp vụ dùng seed() gốc, không dùng file này.
 */
import { js } from '../db/index.js';
import { hashPassword } from '../lib/auth.js';
import type { Deps } from '../lib/deps.js';
import { uid } from '../lib/store.js';
import { laneFor } from '../services/checks.js';
import { vietQrPayload } from '../services/activationService.js';
import { kvGet, kvSet } from './kv.js';

export const DEMO_PASS = 'Abc@1234';

const BRANCH_NAMES: Record<string, string> = { HN: 'CN TP. Hà Nội', HK: 'CN Hoàn Kiếm', BD: 'CN Ba Đình', DN: 'CN Đà Nẵng', HCM: 'CN TP. Hồ Chí Minh' };

/** [số, tên, email, loại hình] */
const USERS: Array<[string, string, string, string]> = [
  ['0912345789', 'Nguyễn Văn A', 'ketoan@abc.vn', 'Doanh nghiệp'],
  ['0903112456', 'Trần Thị Bình', 'barluna@gmail.com', 'Hộ kinh doanh'],
  ['0988456123', 'Lê Minh Châu', 'finance@saoviet.travel', 'Doanh nghiệp'],
  ['0977888221', 'Phạm Minh An', 'minhan@gmail.com', 'Hộ kinh doanh'],
  ['0936818818', 'Hoàng Minh Đức', 'duc.hoang@anphatfashion.vn', 'Doanh nghiệp'],
  ['0912777001', 'Nguyễn Thị Hoa', 'hoa.nguyen@gmail.com', ''],
  ['0904222333', 'Lê Thu Hà', 'ha.le@phocogroup.vn', ''],
  ['0911555777', 'Trần Văn Nam', 'nam.tran@gmail.com', ''],
  ['0988123456', 'Vũ Đức Minh', 'minh.vu@phoco.vn', ''],
  ['0966321987', 'Đỗ Văn Tùng', 'tung.do@gmail.com', ''],
];

/** Điểm bán merchant mẫu: [tên, địa chỉ, tài khoản, PTTT, thiết bị (nhãn), chi nhánh merchant] */
const STORES: Record<string, Array<[string, string, string, string[], string[], string]>> = {
  M2490: [
    ['PHO CO HANG BAC', '123 Phố Đội Cấn, Phường Ba Đình', '111002811588', ['VietQR', 'Thẻ qua POS'], ['Loa thông báo giao dịch 9Pay × 2', 'POS All in One NCC B, SN 2407B10088, TID 60012490'], 'Chi nhánh Hoàn Kiếm'],
    ['PHO CO MA MAY', '45 Phố Kim Mã, Phường Giảng Võ', '111002994410', ['VietQR'], ['Loa thông báo giao dịch Tingee × 1'], 'Chi nhánh Hoàn Kiếm'],
    ['PHO CO KITCHEN CAU GIAY', '88 Phố Trần Thái Tông, Phường Cầu Giấy', '111004127730', ['VietQR', 'Thẻ qua POS'], ['POS thông thường PAX A920, SN 2410A91987, TID 60012493', 'Loa thông báo giao dịch Casso × 1'], 'Chi nhánh Cầu Giấy'],
  ],
  M2471: [['TAP HOA MINH AN', '12 Ngõ Huế, Phường Hai Bà Trưng', '111005182244', ['VietQR'], ['Loa thông báo giao dịch 9Pay × 1'], '']],
  M2455: [['KHACH SAN HO TAY', '9 Đường Thanh Niên, Phường Tây Hồ', '111003339090', ['VietQR', 'Thẻ qua POS (quốc tế)'], ['POS thông thường PAX A920 × 2'], '']],
  M2512: [
    ['AN PHAT HANG DAO', '56 Phố Hàng Đào, Phường Hoàn Kiếm', '111006273366', ['VietQR'], [], ''],
    ['AN PHAT XUAN THUY', '128 Đường Xuân Thủy, Phường Cầu Giấy', '111006273366', ['VietQR'], [], ''],
  ],
};

/** [merchant, số, vai trò, chủ merchant, điểm bán theo thứ tự, trạng thái] */
const MEMBERS: Array<[string, string, 'ADMIN' | 'STAFF', number, number[], string]> = [
  ['M2471', '0977888221', 'ADMIN', 1, [], 'ACTIVE'], ['M2471', '0912777001', 'STAFF', 0, [0], 'ACTIVE'],
  ['M2490', '0904222333', 'ADMIN', 0, [], 'ACTIVE'], ['M2455', '0904222333', 'ADMIN', 0, [], 'ACTIVE'],
  ['M2490', '0911555777', 'STAFF', 0, [0], 'ACTIVE'], ['M2455', '0911555777', 'STAFF', 0, [0], 'ACTIVE'],
  ['M2490', '0988123456', 'ADMIN', 1, [], 'ACTIVE'], ['M2490', '0966321987', 'STAFF', 0, [1], 'LOCKED'],
  ['M2512', '0936818818', 'ADMIN', 1, [], 'ACTIVE'],
];

interface SampleApp {
  code: string; src: 'MA' | 'MM'; tax: string; svc: any; sign: string; status: string; age: number; owner: string | null;
  branch: string; rm: string; rmNote?: string; rmAge?: number; signedBank?: boolean;
}

export function seedDemo(d: Deps) {
  const db = d.db;
  if (kvGet(d, 'demoSeeded')) return false;
  const now = d.clock.now().getTime();
  const at = (ms: number) => new Date(now - ms).toISOString();
  const log = (type: string, id: string, age: number, role: string, name: string, action: string, note: string | null, cust: string | null) =>
    db.prepare('INSERT INTO audit_log (at, actor_id, actor_name, actor_role, action, entity_type, entity_id, note, customer_note) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(at(age), name, name, role, action, type, id, note, cust);

  const seedApp = (o: SampleApp) => {
    const c = d.sim.csdl(o.tax)!;
    const core: any = d.sim.coreLookup(o.tax);
    const company = d.sim.company(o.tax)!;
    const risk = d.sim.risk(o.tax);
    const L = laneFor({ svc: o.svc, risk, mcc: c.mcc, vsic: c.vsic, webReviewed: true });
    const id = uid('A');
    const info = {
      docType: c.bizType === 'Hộ kinh doanh' ? 'DKHKD' : 'DKDN', taxCode: c.taxCode, name: c.name, nameEn: c.nameEn, bizType: c.bizType, address: c.address,
      vsic: c.vsic, ageMonths: c.ageMonths, mcc: c.mcc, rep: company.rep, accounts: core.accounts, webReviewed: true,
      docs: { dkkd: { source: 'CORE', verified: true }, cccd: { source: 'CORE', verified: true } },
    };
    const stores = [{ name: company.storeName ?? c.name, address: c.address, accountNo: core.accounts[0].no, loaQty: o.svc.loa ? 1 : 0, aioQty: 0, posQty: 0, devices: [] }];
    const row: Record<string, unknown> = {
      id, code: o.code, src: o.src, owner_phone: o.owner, status: o.status, lane: L.lane, score: L.score, score_items: js(L.items), lane_capped: L.capped ? 1 : 0, lane_locked_at: at(o.age),
      tax_code: c.taxCode, cif: core.cif, info: js(info), svc: js(o.svc), stores: js(stores), acc_mode: 'ONE', risk: js(risk), sign_method: o.sign, cust_signed: 1, signed_at: at(o.age - 1000),
      bank_signed: o.signedBank ? 1 : 0, bank_sign_by: o.signedBank ? 'Lê Thị D, Phó GĐ CN' : null, bank_sign_at: o.signedBank ? at(o.age - 20 * 60e3) : null,
      contract_no: `MAP-2026-000${o.code.slice(2)}`, branch_code: o.branch, rm_id: o.rm, rm_note: o.rmNote ?? null, rm_at: o.rmNote ? at(o.rmAge!) : null,
      submitted_at: at(o.age), created_by: o.owner ?? o.rm, created_at: at(o.age), updated_at: at(o.age),
    };
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO applications (${cols.join(', ')}) VALUES (${cols.map((x) => `@${x}`).join(', ')})`).run(row);
    log('APPLICATION', id, o.age, o.owner ? 'MA_ADMIN' : 'RM', o.owner ? company.rep.name : 'Nguyễn Thị B', 'APPLICATION_CREATED', null, 'Gửi hồ sơ đăng ký dịch vụ');
    log('APPLICATION', id, o.age - 1000, 'MA_ADMIN', company.rep.name, 'CUSTOMER_SIGNED', null, 'Ký số hợp đồng');
    if (o.rmNote) log('APPLICATION', id, o.rmAge!, 'RM', 'Nguyễn Thị B', 'RM_SUBMITTED', o.rmNote, null);
    if (o.signedBank) log('APPLICATION', id, o.age - 20 * 60e3, 'BGD', 'Lê Thị D', 'BANK_SIGN', null, 'VietinBank đã ký hợp đồng');
  };

  const seedCr = (code: string, mid: string, title: string, age: number, payload: any, ui: any, note: string) => {
    const id = uid('CR');
    db.prepare(
      `INSERT INTO change_requests (id, code, type, src, merchant_id, title, payload, lane, score, score_items, status, need, sign_mode, cust_signed, branch_code, created_at, updated_at, ui)
       VALUES (?,?,'CHANGE_GEN','MA',?,?,?,'V',30,?,'cho','KSV','NONE',1,'HN',?,?,?)`,
    ).run(id, code, mid, title, js(payload), js([{ label: ui.why, points: 30 }]), at(age), at(age), js(ui));
    log('CHANGE_REQUEST', id, age, 'MA_ADMIN', 'Khách hàng', 'CR_CREATED', note, 'Gửi yêu cầu');
  };

  const svc = (x: any) => ({ qr: true, pos: false, intl: false, ecom: false, aio: false, aioType: '', loa: false, installment: false, ...x });

  db.transaction(() => {
    for (const [c, n] of Object.entries(BRANCH_NAMES)) db.prepare('UPDATE branches SET name = ? WHERE code = ?').run(n, c);
    for (const [id, n] of [['rm.dn', 'Phạm Quốc Bảo'], ['rm.hcm', 'Võ Minh Khoa'], ['tsc.admin', 'TSC admin']]) db.prepare('UPDATE staff SET name = ? WHERE id = ?').run(n, id);

    db.prepare('DELETE FROM memberships').run();
    db.prepare('DELETE FROM ma_users').run();
    const pw = hashPassword(DEMO_PASS);
    for (const [p, n, e, t] of USERS) db.prepare('INSERT INTO ma_users (phone, name, email, password_hash, created_at, ui) VALUES (?,?,?,?,?,?)').run(p, n, e, pw, at(0), js({ type: t }));

    let vac = 96880000100;
    for (const [mid, list] of Object.entries(STORES)) {
      for (const s of db.prepare('SELECT id FROM stores WHERE merchant_id = ?').all(mid) as any[]) {
        db.prepare('DELETE FROM qrs WHERE store_id = ?').run(s.id);
        db.prepare('DELETE FROM stores WHERE id = ?').run(s.id);
      }
      const m = db.prepare('SELECT created_at FROM merchants WHERE id = ?').get(mid) as any;
      list.forEach(([name, addr, acc, pttt, devs, br], i) => {
        const sid = `${mid}-S${i + 1}`;
        const v = String(++vac);
        db.prepare('INSERT INTO stores (id, merchant_id, branch_name, name, address, account_no, vac, pttt, created_at, ui) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(sid, mid, br || null, name, addr, acc, v, js(pttt), m.created_at, js({ devices: devs }));
        db.prepare('INSERT INTO qrs (id, store_id, vac, payload, created_at) VALUES (?,?,?,?,?)').run(`${sid}-Q`, sid, v, vietQrPayload(v, name), m.created_at);
      });
    }
    for (const [mid, p, role, owner, sts, st] of MEMBERS)
      db.prepare('INSERT INTO memberships (id, phone, merchant_id, role, owner, store_ids, status) VALUES (?,?,?,?,?,?,?)').run(uid('MB'), p, mid, role, owner, js(sts.map((i) => `${mid}-S${i + 1}`)), st);
    db.prepare("UPDATE merchants SET contact = json_set(contact, '$.phone', '0988123456') WHERE id = 'M2490'").run();
    db.prepare("UPDATE merchants SET created_at = ?, approved_at = ? WHERE id = 'M2455'").run(at(20 * 864e5), at(20 * 864e5));

    seedApp({ code: 'HS2501', src: 'MA', tax: '0109876543', svc: svc({ loa: true, loaProvider: '9Pay' }), sign: 'IPAY', status: 'cho_rm', age: 50 * 60e3, owner: '0903112456', branch: 'BD', rm: 'rm.bd' });
    seedApp({
      code: 'HS2502', src: 'MA', tax: '0105556667', svc: svc({ pos: true, intl: true, ecom: true }), sign: 'EFAST', status: 'cho_ksv', age: 3 * 3600e3, owner: '0988456123', branch: 'HN', rm: 'rm.hn',
      signedBank: true, rmAge: 2.5 * 3600e3,
      rmNote: 'Đã xác minh điểm bán là văn phòng giao dịch của công ty. Lợi nhuận POS năm đầu thấp do chi phí lắp đặt; bù lại bằng CASA tăng. Đề nghị phê duyệt.',
    });
    seedApp({
      code: 'HS2503', src: 'MM', tax: '0108765432', svc: svc({}), sign: 'EFAST', status: 'cho_ksv', age: 70 * 60e3, owner: null, branch: 'HN', rm: 'rm.hn',
      signedBank: true, rmAge: 60 * 60e3, rmNote: 'RM khai báo, đã xác minh trực tiếp tại văn phòng. Đề nghị phê duyệt.',
    });

    seedCr('YC2601', 'M2471', 'Thay đổi số điện thoại, email liên hệ', 2 * 3600e3, { changeType: 'CONTACT', phone: '0904555666', email: 'minhan.taphoa@gmail.com' },
      { type: 'change', why: 'Thay đổi thông tin liên hệ nhận OTP', payload: { type: 'contact', phone: '0904 555 666', email: 'minhan.taphoa@gmail.com', doc: 'Đơn đề nghị thay đổi.pdf' } },
      'Gửi yêu cầu, ký phụ lục, làn Vàng');
    seedCr('YC2602', 'M2490', 'Đề nghị tạm ngừng điểm bán trong thời gian sửa chữa', 5 * 3600e3, { changeType: 'OTHER' },
      {
        type: 'other', why: 'Yêu cầu khác, cần KSV CN xem xét',
        payload: { text: 'Tạm ngừng nhận thanh toán tại điểm bán Hàng Bạc từ 01/12 đến 15/12/2026 để sửa chữa, giữ nguyên mã QR và thiết bị.', doc: 'Đơn đề nghị tạm ngừng.pdf' },
      }, 'Gửi yêu cầu khác');

    const seq = db.prepare('INSERT INTO sequences (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries({ HS: 2512, YC: 2602, GL: 3100, LD: 5100, KL: 7100, CONTRACT: 2512, MID: 2512 })) seq.run(k, v);
    kvSet(d, 'demoSeeded', true);
  })();
  return true;
}
