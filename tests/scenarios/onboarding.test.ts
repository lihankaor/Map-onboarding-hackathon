/**
 * Kịch bản onboarding TC-01 đến TC-12 (đánh số dựng lại theo phương án mục 9, xem README).
 */
import { describe, expect, it } from 'vitest';
import { setup, maDraftAbc, maSignEfast, appRow, audits, type Ctx } from '../helpers.js';

/** Hồ sơ MA Vàng: HKD BAR LUNA (MCC 5813 rủi ro, thành lập 4 tháng), ký iPay, chi nhánh Ba Đình. */
async function barLuna(c: Ctx) {
  return maDraftAbc(c, { qr: true }, '0903112456', '0109876543');
}
/** Hồ sơ MA Đỏ: Sao Việt (CIC nhóm 3, MCC 4722), có POS All in One. */
async function saoViet(c: Ctx) {
  return maDraftAbc(c, { qr: true, pos: true, aio: true, aioType: 'AIO', aioProvider: 'NCC B' }, '0988456123', '0105556667');
}

export async function toCustomerSigned(c: Ctx, code: string, phone: string, method = 'EFAST') {
  await maSignEfast(c, code, phone, method);
  return appRow(c, code);
}

describe('TC-01 Onboarding MA làn Xanh, ký eFast, hệ thống tự duyệt', () => {
  it('draft -> cho_vtb -> active; sinh MID, VAC, QR; báo SMS N01', async () => {
    const c = setup();
    const code = await maDraftAbc(c);
    expect(appRow(c, code).lane).toBe('X');
    await maSignEfast(c, code);
    expect(appRow(c, code).status).toBe('cho_vtb');
    const ma1 = await c.as('0912345789', 'GET', `/api/ma/applications/${code}`);
    expect(ma1.body.statusText).toBe('VietinBank đang ký');
    const r = await c.as('bgd.hn', 'POST', `/api/mm/applications/${code}/bank-sign`, {});
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('APPROVED');
    const a = appRow(c, code);
    expect(a.status).toBe('active');
    expect(a.approved_by).toBe('Hệ thống');
    const m = c.deps.db.prepare('SELECT * FROM merchants WHERE application_id = ?').get(a.id) as any;
    expect(m.mid).toMatch(/^MC\d{8}$/);
    const st = c.deps.db.prepare('SELECT * FROM stores WHERE merchant_id = ?').all(m.id) as any[];
    expect(st).toHaveLength(1);
    expect(st[0].vac).toMatch(/^9688\d{8}$/);
    expect(c.deps.db.prepare('SELECT COUNT(*) n FROM qrs WHERE store_id = ?').get(st[0].id)).toEqual({ n: 1 });
    const sms = c.deps.db.prepare("SELECT * FROM outbox WHERE kind = 'SMS'").all() as any[];
    expect(sms.some((x) => JSON.parse(x.payload).text.includes(m.mid))).toBe(true);
    // Merchant hiện trên MA của khách hàng
    const ms = await c.as('0912345789', 'GET', '/api/ma/merchants');
    expect(ms.body[0].mid).toBe(m.mid);
    // Kích hoạt idempotent theo application.id
    const { activate } = await import('../../apps/api/src/services/activationService.js');
    expect(activate(c.deps, { id: a.id }, 'x').idempotent).toBe(true);
  });
});

describe('TC-02 Onboarding làn Vàng: RM thẩm định, BGĐ ký, KSV duyệt', () => {
  it('cho_rm -> cho_vtb -> cho_ksv -> active (M28, M29)', async () => {
    const c = setup();
    const code = await barLuna(c);
    expect(appRow(c, code).lane).toBe('V');
    expect(appRow(c, code).branch_code).toBe('BD');
    await toCustomerSigned(c, code, '0903112456', 'IPAY');
    expect(appRow(c, code).status).toBe('cho_rm');
    const noNote = await c.as('rm.bd', 'POST', `/api/mm/applications/${code}/rm-submit`, {});
    expect(noNote.body.msgCode).toBe('MSG-M27');
    const s = await c.as('rm.bd', 'POST', `/api/mm/applications/${code}/rm-submit`, { note: 'Đã thẩm định, khách hàng kinh doanh thực tế.' });
    expect(s.body.msgCode).toBe('MSG-M28');
    expect((await c.as('bgd.bd', 'POST', `/api/mm/applications/${code}/bank-sign`, {})).body.to).toBe('cho_ksv');
    const ap = await c.as('ksv.bd', 'POST', `/api/mm/applications/${code}/approve`, { note: 'Đồng ý' });
    expect(ap.body.msgCode).toBe('MSG-M29');
    expect(appRow(c, code).status).toBe('active');
    expect(appRow(c, code).approved_by).toBe('Lưu Thị Hằng');
  });
});

describe('TC-03 Onboarding làn Đỏ qua TSC hai bước B3a, B3b (CR-HG4-G09b)', () => {
  it('KSV CN duyệt -> cho_tsc B3a -> RM VHT trình -> B3b -> KSV VHT duyệt -> active, tạo LD', async () => {
    const c = setup();
    const code = await saoViet(c);
    expect(appRow(c, code).lane).toBe('D');
    await toCustomerSigned(c, code, '0988456123');
    await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/rm-submit`, { note: 'Thẩm định xong' });
    await c.as('bgd.hn', 'POST', `/api/mm/applications/${code}/bank-sign`, {});
    const k = await c.as('ksv.hn', 'POST', `/api/mm/applications/${code}/approve`, { note: 'Duyệt, chuyển TSC' });
    expect(k.body.msgCode).toBe('MSG-M30');
    expect(k.body.application.tscStep).toBe('B3a');
    expect(k.body.application.statusText).toContain('RM VHT thẩm định');
    const limits = { lim: 200_000_000, limTx: 50_000_000, mon: 3, hold: 'KHONG' };
    const sub = await c.as('tsc.rm', 'POST', `/api/mm/applications/${code}/rmv-submit`, {
      checks: { eff: true, branchOpinion: true, risk: true }, limits, proposal: 'APPROVE', note: 'Đủ điều kiện, đề xuất hạn mức như trên.',
    });
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.msgCode).toBe('MSG-M44');
    expect(sub.body.application.tscStep).toBe('B3b');
    const ap = await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/approve`, {});
    expect(ap.status, JSON.stringify(ap.body)).toBe(200);
    expect(ap.body.msgCode).toBe('MSG-M31');
    const a = appRow(c, code);
    expect(a.status).toBe('active');
    expect(a.approved_by).toBe('KSV VHT (TSC)');
    expect(JSON.parse(a.limits)).toMatchObject({ lim: 200_000_000, limTx: 50_000_000 });
    const ld = c.deps.db.prepare("SELECT * FROM install_requests WHERE kind = 'LD' AND application_id = ?").get(a.id) as any;
    expect(ld.status).toBe('gui_ncc');
    expect(audits(c, a.id).map((x) => x.action)).toEqual(expect.arrayContaining(['TSC_REVIEW_SUBMITTED', 'TSC_APPROVED']));
  });
});

describe('TC-04, TC-05 quy tắc làn qua API', () => {
  it('TC-04: Sao Việt chỉ đăng ký QR: điểm >= 60 nhưng chỉ Vàng', async () => {
    const c = setup();
    const code = await maDraftAbc(c, { qr: true }, '0988456123', '0105556667');
    const a = appRow(c, code);
    expect(a.score).toBeGreaterThanOrEqual(60);
    expect(a.lane).toBe('V');
    expect(a.lane_capped).toBe(1);
  });
  it('TC-05: Phú Gia trong MATCH: chỉ QR không cộng điểm thẻ; thêm POS thì Đỏ', async () => {
    const c = setup();
    const r = await c.as('0911555777', 'POST', '/api/ma/applications', { taxCode: '0108765432', svc: { qr: true } });
    expect(JSON.parse(appRow(c, r.body.application.code).score_items).map((i: any) => i.key)).not.toContain('bl');
    const p = await c.as('0911555777', 'PATCH', `/api/ma/applications/${r.body.application.code}`, { svc: { qr: true, pos: true, aio: true, aioType: 'AIO' } });
    expect(p.status).toBe(200);
    expect(p.body.lane).toBeUndefined(); // BR-26
    expect(appRow(c, r.body.application.code).lane).toBe('D');
  });
});

describe('TC-06 Làn chốt khi khách hàng ký (G-02), hết hạn ký K06', () => {
  it('sau khi ký, rủi ro thay đổi không làm đổi làn hồ sơ', async () => {
    const c = setup();
    const code = await maDraftAbc(c);
    await maSignEfast(c, code);
    const a = appRow(c, code);
    expect(a.lane_locked_at).toBeTruthy();
    c.deps.sim.riskOverride.set('0101234567', { cicGroup: 3 });
    const p = await c.as('0912345789', 'PATCH', `/api/ma/applications/${code}`, { mcc: '5813' });
    expect(p.status).toBe(409);
    expect(appRow(c, code).lane).toBe('X');
  });
  it('yêu cầu ký quá 15 phút: K06, hồ sơ giữ nháp', async () => {
    const c = setup();
    const code = await maDraftAbc(c);
    const s = await c.as('0912345789', 'POST', `/api/ma/applications/${code}/sign`, { method: 'EFAST' });
    c.clock.advanceMinutes(16);
    const cb = await c.callback('/callbacks/sign', { idempotencyKey: 'k1', signRequestId: s.body.signRequest.signRequestId, result: 'SIGNED' });
    expect(cb.body.result.msgCode).toBe('MSG-K06');
    expect(appRow(c, code).status).toBe('draft');
  });
  it('hộ kinh doanh không ký eFast', async () => {
    const c = setup();
    const code = await barLuna(c);
    const s = await c.as('0903112456', 'POST', `/api/ma/applications/${code}/sign`, { method: 'EFAST' });
    expect(s.status).toBe(422);
  });
});

describe('TC-07 MA không thấy thông tin nội bộ (BR-26)', () => {
  it('không có làn, điểm, rủi ro, ý kiến, tên người duyệt', async () => {
    const c = setup();
    const code = await saoViet(c);
    await toCustomerSigned(c, code, '0988456123');
    await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/rm-submit`, { note: 'Ghi chú nội bộ của RM' });
    const r = await c.as('0988456123', 'GET', `/api/ma/applications/${code}`);
    const s = JSON.stringify(r.body);
    for (const k of ['"lane"', '"score"', 'scoreItems', '"risk"', 'rmNote', 'rmvNote', 'ksvNote', 'approvedBy', 'Ghi chú nội bộ']) expect(s).not.toContain(k);
    expect(r.body.eta).toBe('≤ 1 ngày làm việc');
    expect(r.body.history.every((h: any) => ['Bạn', 'VietinBank'].includes(h.by))).toBe(true);
    // MM thấy đủ
    const mm = await c.as('rm.hn', 'GET', `/api/mm/applications/${code}`);
    expect(mm.body.lane).toBe('D');
    expect(mm.body.scoreItems.length).toBeGreaterThan(0);
  });
});

describe('TC-08 đến TC-10 kiểm tra giấy tờ (BR-03 đến BR-05)', () => {
  async function draftQ(c: Ctx) {
    const r = await c.as('0904222333', 'POST', '/api/ma/applications', { taxCode: '0106665554', svc: { qr: true } });
    return r.body.application.code as string;
  }
  it('TC-08: ảnh mờ, OCR dưới ngưỡng: I04; lần kiểm tra lỗi vẫn ghi audit', async () => {
    const c = setup();
    const code = await draftQ(c);
    const r = await c.as('0904222333', 'POST', `/api/ma/applications/${code}/documents`, { type: 'CCCD', simulate: { confidence: 0.5 } });
    expect(r.body.msgCode).toBe('MSG-I04');
    expect(audits(c, appRow(c, code).id).some((a) => a.action === 'DOC_CCCD_FAILED')).toBe(true);
  });
  it('TC-09: CCCD hết hạn: I05', async () => {
    const c = setup();
    const code = await draftQ(c);
    const r = await c.as('0904222333', 'POST', `/api/ma/applications/${code}/documents`, { type: 'CCCD', simulate: { fields: { expiry: '2025-01-01' } } });
    expect(r.body.msgCode).toBe('MSG-I05');
  });
  it('TC-10: CCCD không phải người đại diện: I06; đúng người: I03 và ký được', async () => {
    const c = setup();
    const code = await draftQ(c);
    const bad = await c.as('0904222333', 'POST', `/api/ma/applications/${code}/documents`, { type: 'CCCD', simulate: { fields: { idNo: '001000000000' } } });
    expect(bad.body.msgCode).toBe('MSG-I06');
    const ok = await c.as('0904222333', 'POST', `/api/ma/applications/${code}/documents`, { type: 'CCCD' });
    expect(ok.status).toBe(200);
    expect(ok.body.result.msgCode).toBe('MSG-I03');
  });
});

describe('TC-11 Trùng hồ sơ (BR-34, G-01)', () => {
  it('trùng MST đang có hồ sơ mở, cùng phương thức: M47; merchant đang hoạt động: chỉ cảnh báo S18', async () => {
    const c = setup();
    await maDraftAbc(c);
    const dup = await c.as('0912345789', 'POST', '/api/ma/applications', { taxCode: '0101234567', svc: { qr: true } });
    expect(dup.status).toBe(422);
    expect(dup.body.msgCode).toBe('MSG-M47');
    const w = await c.as('rm.hn', 'POST', '/api/mm/applications', {
      taxCode: '0101000249', svc: { qr: true }, stores: [{ name: 'PHO CO 3', address: '1 Hàng Bạc', accountNo: '111002811500' }],
    });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect(w.body.warnings.map((x: any) => x.msgCode)).toContain('MSG-S18');
  });
});

describe('TC-12 Khách hàng chưa có CIF: ký tại chi nhánh (BR-01, BR-33)', () => {
  it('chuyen_cn; RM chưa mở CIF: M26; mở CIF xong, tải bản ký -> cho_vtb; G-10 KH không ký -> tu_choi', async () => {
    const c = setup();
    const cr = await c.as('0912345789', 'POST', '/api/ma/applications', { taxCode: '8012678901', svc: { qr: true } });
    const code = cr.body.application.code;
    expect(appRow(c, code).no_cif).toBe(1);
    await c.as('0912345789', 'PATCH', `/api/ma/applications/${code}`, {
      accMode: 'ONE', stores: [{ name: 'CA PHE MOC', address: '5 Hàng Than' }], branchChoice: 'HN', admin: { name: 'Vũ Thị Mai', phone: '0912345789', email: 'a@b.vn' },
    });
    for (const t of ['DKKD', 'CCCD']) {
      const u = await c.as('0912345789', 'POST', `/api/ma/applications/${code}/documents`, { type: t });
      expect(u.status, JSON.stringify(u.body)).toBe(200);
    }
    const s = await c.as('0912345789', 'POST', `/api/ma/applications/${code}/sign`, { method: 'EFAST' });
    expect(s.body.msgCode).toBe('MSG-K01');
    expect(appRow(c, code).status).toBe('chuyen_cn');
    const up = await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/branch-paper-upload`, { file: 'hd.pdf' });
    expect(up.body.msgCode).toBe('MSG-M26');
    const cf = await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/cif-confirm`, {});
    expect(cf.body.msgCode).toBe('MSG-M26');
    c.deps.sim.openedCif.set('8012678901', { cif: '300999001', accounts: [{ no: '111009990001', branches: ['HN'] }] });
    const cf2 = await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/cif-confirm`, {});
    expect(cf2.status, JSON.stringify(cf2.body)).toBe(200);
    const up2 = await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/branch-paper-upload`, { file: 'hd.pdf' });
    expect(up2.status, JSON.stringify(up2.body)).toBe(200);
    expect(appRow(c, code).status).toBe('cho_vtb');

    // G-10 trên hồ sơ khác
    const c2 = setup();
    const code2 = await maDraftAbc(c2);
    await c2.as('0912345789', 'POST', `/api/ma/applications/${code2}/sign`, { method: 'BRANCH' });
    const ns = await c2.as('rm.hn', 'POST', `/api/mm/applications/${code2}/customer-not-sign`, { reason: 'Khách hàng không đến ký' });
    expect(ns.status).toBe(200);
    expect(appRow(c2, code2).status).toBe('tu_choi');
  });
});
