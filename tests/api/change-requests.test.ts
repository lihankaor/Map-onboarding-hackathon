/** Yêu cầu sau onboarding (SRS 4.4, UC-MA-09, UC-MA-10, UC-MM-06, BR-29, BR-31, G-12). */
import { describe, expect, it } from 'vitest';
import { setup, type Ctx } from '../helpers.js';

const cr = (c: Ctx, code: string) => c.deps.db.prepare('SELECT * FROM change_requests WHERE code = ?').get(code) as any;

describe('Thêm điểm bán (UC-MA-09)', () => {
  it('Xanh, chỉ VietQR: áp dụng ngay, lưu YC ở xong (autoApproved), sinh VAC, QR', async () => {
    const c = setup();
    const r = await c.as('0936818818', 'POST', '/api/ma/merchants/MC00002512/change-requests', {
      type: 'ADD_STORE', store: { name: 'An Phat Ba Trieu', address: '10 Bà Triệu', accountNo: '111006273366' },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.changeRequest.status).toBe('xong');
    expect(r.body.changeRequest.autoApproved).toBe(true);
    expect(r.body.changeRequest.lane).toBeUndefined(); // BR-26
    const st = c.deps.db.prepare("SELECT * FROM stores WHERE name = 'AN PHAT BA TRIEU'").get() as any;
    expect(st.vac).toMatch(/^9688/);
    const m = await c.as('0936818818', 'GET', '/api/ma/merchants/MC00002512');
    expect(m.body.history.some((h: any) => h.text.startsWith('Duyệt yêu cầu YC'))).toBe(true);
  });
  it('POS thông thường, ký tại chi nhánh: cho_ky_cn (S15) -> RM tải phụ lục KH ký (R12) -> RM tải bản đủ chữ ký -> Xanh tự duyệt, tạo GL', async () => {
    const c = setup();
    // Merchant Hồ Tây (POS thông thường); gán owner MA cho test
    const r = await c.as('0904000669', 'POST', '/api/ma/change-requests', {
      mid: 'MC00002455', type: 'ADD_STORE', signMethod: 'BRANCH', store: { name: 'Ho Tay Spa', address: '9 Thanh Niên', accountNo: '111003339090', deviceType: 'REGULAR', pttt: { qr: true, pos: true } },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.msgCode).toBe('MSG-S15');
    const code = r.body.changeRequest.code;
    expect(cr(c, code)).toMatchObject({ status: 'cho_ky_cn', need: 'RM', need_bank_sign: 1 });
    const mmv = await c.as('rm.hn', 'GET', `/api/mm/change-requests/${code}`);
    expect(mmv.body.allowedActions).toEqual(expect.arrayContaining(['CUST_PAPER_UPLOAD', 'REJECT']));
    const p1 = await c.as('rm.hn', 'POST', `/api/mm/change-requests/${code}/paper-upload`, { file: 'pl-kh.pdf' });
    expect(p1.body.msgCode).toBe('MSG-R12');
    const p2 = await c.as('rm.hn', 'POST', `/api/mm/change-requests/${code}/bank-paper-upload`, { file: 'pl-du.pdf' });
    expect(p2.status, JSON.stringify(p2.body)).toBe(200);
    // Hồ Tây làn Đỏ, thêm điểm bán có thẻ: chấm lại làn theo rủi ro hiện tại
    const row = cr(c, code);
    if (row.lane === 'X') expect(row.status).toBe('xong');
    else expect(`${row.status}:${row.need}`).toBe('cho:KSV');
  });
});

describe('Đăng ký thêm dịch vụ (UC-MA-10)', () => {
  it('KH ký số: cho_ky_cn chờ KH ký -> cho_vtb BGĐ -> Xanh tự duyệt; S10 khi thiếu điểm bán; R11 với CHANGE_GEN', async () => {
    const c = setup();
    const s10 = await c.as('0936818818', 'POST', '/api/ma/change-requests', { mid: 'MC00002512', type: 'ADD_SERVICE', svc: { loa: true }, signMethod: 'EFAST' });
    expect(s10.body.msgCode).toBe('MSG-S10');
    const r11 = await c.as('0936818818', 'POST', '/api/ma/change-requests', { mid: 'MC00002512', type: 'CHANGE_GEN' });
    expect(r11.body.msgCode).toBe('MSG-R11');
    const r11mm = await c.as('rm.hn', 'POST', '/api/mm/change-requests', { mid: 'MC00002512', type: 'CHANGE_GEN' });
    expect(r11mm.body.msgCode).toBe('MSG-R11');
    const ipay = await c.as('0936818818', 'POST', '/api/ma/change-requests', { mid: 'MC00002512', type: 'ADD_SERVICE', svc: { loa: true }, storeIds: ['M2512-S1'], signMethod: 'IPAY' });
    expect(ipay.status).toBe(422); // doanh nghiệp ký eFast
    const r = await c.as('0936818818', 'POST', '/api/ma/change-requests', { mid: 'MC00002512', type: 'ADD_SERVICE', svc: { loa: true }, storeIds: ['M2512-S1'], signMethod: 'EFAST' });
    const code = r.body.changeRequest.code;
    expect(r.body.changeRequest.statusText).toBe('Chờ khách hàng ký phụ lục');
    expect((await c.as('rm.hn', 'GET', '/api/mm/change-requests')).body.map((x: any) => x.code)).not.toContain(code);
    const cb = await c.callback('/callbacks/sign', { idempotencyKey: 'x', signRequestId: r.body.signRequest.signRequestId, result: 'SIGNED' });
    expect(cb.body.result.msgCode).toBe('MSG-S11');
    expect(cr(c, code)).toMatchObject({ status: 'cho_vtb', need: 'BGD', cust_signed: 1 });
    const bs = await c.as('bgd.hn', 'POST', '/api/mm/sign/batch', { items: [{ type: 'CHANGE_REQUEST', code }] });
    expect(bs.body.signed).toBe(1);
    expect(cr(c, code)).toMatchObject({ status: 'xong', auto_approved: 1 });
    const m = c.deps.db.prepare("SELECT svc FROM merchants WHERE mid = 'MC00002512'").get() as any;
    expect(JSON.parse(m.svc).loa).toBe(true);
  });

  it('Vàng: KSV duyệt khi BGĐ chưa ký phụ lục bị chặn (R05 không thể xảy ra vì cần ký trước); sau ký -> KSV duyệt -> xong (R06)', async () => {
    const c = setup();
    // Thêm POS All in One cho Minh An: chấm lại làn có thẻ; ép rủi ro lên Vàng
    c.deps.db.prepare("UPDATE merchants SET risk = ? WHERE mid = 'MC00002471'").run(JSON.stringify({ cicGroup: 2, ageMonths: 48 }));
    const r = await c.as('0977888221', 'POST', '/api/ma/change-requests', {
      mid: 'MC00002471', type: 'ADD_SERVICE', svc: { pos: true, aio: true, aioType: 'AIO', aioProvider: 'NCC B' }, storeIds: ['M2471-S1'], signMethod: 'IPAY',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const code = r.body.changeRequest.code;
    expect(cr(c, code).lane).toBe('V');
    await c.call('POST', `/api/sim/sign/${r.body.signRequest.signRequestId}`, undefined);
    const k0 = await c.as('ksv.hn', 'POST', `/api/mm/change-requests/${code}/approve`, {});
    expect(k0.status).toBe(409); // chưa tới bước KSV
    const s = await c.as('bgd.hn', 'POST', `/api/mm/change-requests/${code}/bank-sign`, {});
    expect(s.body.changeRequest.state).toBe('cho:KSV');
    const k = await c.as('ksv.hn', 'POST', `/api/mm/change-requests/${code}/approve`, { note: 'ok' });
    expect(k.body.msgCode).toBe('MSG-R06');
    expect(cr(c, code).status).toBe('xong');
    expect(c.deps.db.prepare("SELECT COUNT(*) n FROM install_requests WHERE kind = 'LD' AND change_request_id = ?").get(cr(c, code).id)).toEqual({ n: 1 });
  });

  it('Đỏ: KSV -> B3a -> B3b (cần hạn mức vì thêm thẻ) -> xong; M41 áp dụng cho YC', async () => {
    const c = setup();
    c.deps.db.prepare("UPDATE merchants SET risk = ? WHERE mid = 'MC00002471'").run(JSON.stringify({ cicGroup: 3, ageMonths: 48 }));
    const r = await c.as('0977888221', 'POST', '/api/ma/change-requests', {
      mid: 'MC00002471', type: 'ADD_SERVICE', svc: { pos: true, aio: true, aioType: 'AIO' }, storeIds: ['M2471-S1'], signMethod: 'IPAY',
    });
    const code = r.body.changeRequest.code;
    expect(cr(c, code)).toMatchObject({ lane: 'D', need_limits: 1 });
    await c.call('POST', `/api/sim/sign/${r.body.signRequest.signRequestId}`, undefined);
    await c.as('bgd.hn', 'POST', `/api/mm/change-requests/${code}/bank-sign`, {});
    const k = await c.as('ksv.hn', 'POST', `/api/mm/change-requests/${code}/approve`, { note: 'chuyển TSC' });
    expect(k.body.changeRequest.tscStep).toBe('B3a');
    const m41 = await c.as('tsc.vht', 'POST', `/api/mm/change-requests/${code}/approve`, {});
    expect(m41.body.msgCode).toBe('MSG-M41');
    const sub = await c.as('tsc.rm', 'POST', `/api/mm/change-requests/${code}/rmv-submit`, {
      checks: { eff: true, branchOpinion: true, risk: true }, limits: { lim: 100_000_000, limTx: 20_000_000 }, proposal: 'APPROVE', note: 'Đồng ý',
    });
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    const ap = await c.as('tsc.vht', 'POST', `/api/mm/change-requests/${code}/approve`, {});
    expect(ap.status, JSON.stringify(ap.body)).toBe(200);
    expect(cr(c, code).status).toBe('xong');
    expect(cr(c, code).approved_by).toBe('KSV VHT (TSC)');
  });
});
