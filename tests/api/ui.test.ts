import { describe, expect, it } from 'vitest';
import { setup, type Ctx } from '../helpers.js';

const demo = () => setup({ config: { demo: true } });
const cmd = (c: Ctx, who: string, name: string, body: unknown) => c.as(who, 'POST', `/api/ui/cmd/${name}`, body);
const state = async (c: Ctx, who: string, side: string) => (await c.as(who, 'GET', `/api/ui/state?side=${side}`)).body;
const draft = (mst: string, o: any = {}) => ({
  info: { mst, mcc: o.mcc ?? '5812', phone: '0912 345 789' }, svc: { qr: true, ...(o.svc ?? {}) }, ocr: {}, stores: [{ name: 'CUA HANG THU', addr: '1 Phố Thử', ward: 'Phường Ba Đình', prov: 'Thành phố Hà Nội' }],
  accMode: 'one', accOne: '1110 0281 1588', admin: true, ...o.extra,
});

describe('Giao diện theo mockup', () => {
  it('Ngoài bản trải nghiệm: không đóng vai, không đăng ký bằng OTP giả lập, không xóa dữ liệu', async () => {
    const c = setup();
    for (const [u, b] of [['demo/staff', { role: 'RM' }], ['demo/reset', {}], ['demo/customer', { phone: '0912345789' }], ['public/forgot', { phone: '0912345789', otp: '123456', pass: 'Moi@12345' }]] as const)
      expect((await c.call('POST', `/api/ui/${u}`, undefined, b)).status, u).toBe(404);
    expect((await c.call('GET', '/api/ui/state?side=MM')).status).toBe(401);
  });

  it('MA chỉ thấy dữ liệu của mình, không có điểm, lý do vào làn, ý kiến nội bộ (BR-26)', async () => {
    const c = demo();
    const s = await state(c, '0988456123', 'MA');
    expect(s.apps.map((a: any) => a.code)).toEqual(['HS2502']);
    const raw = JSON.stringify(s);
    expect(raw).not.toMatch(/CIC|blacklist|"score"|rmNote|ksvNote|Lợi nhuận POS/);
    expect(s.merchants).toHaveLength(0);
    const staff = await state(c, '0911555777', 'MA');
    expect(staff.merchants.map((m: any) => m.id).sort()).toEqual(['M2455', 'M2490']);
    expect((await cmd(c, '0912345789', 'approve', { id: 'HS2502', note: 'x' })).status).toBe(404);
  });

  it('Ký tại chi nhánh: làn Xanh sang GĐ CN ký tay, làn Vàng qua RM thẩm định trước', async () => {
    const c = demo();
    for (const [phone, mst, to, extra] of [['0912345789', '0101234567', 'cho_vtb', {}], ['0903112456', '0109876543', 'cho_rm', { mcc: '5813', extra: { accOne: '111004556677' } }]] as const) {
      const r = await cmd(c, phone, 'obSubmit', { draft: draft(mst, extra), sign: 'none' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const u = await cmd(c, 'rm.hn', 'k1Send', { id: r.body.id, file: 'hd.pdf' });
      expect(u.status, JSON.stringify(u.body)).toBe(200);
      expect((await state(c, 'rm.hn', 'MM')).apps.find((a: any) => a.id === r.body.id).status).toBe(to);
    }
  });

  it('Phương án báo có cần tư vấn: chốt tài khoản rồi mới gửi được hồ sơ', async () => {
    const c = demo();
    const r = await cmd(c, '0912345789', 'obSubmit', { draft: draft('0101234567', { extra: { advice: { needs: ['Nhu cầu khác'], note: '', time: 'Buổi sáng' } } }), sign: 'none' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await cmd(c, 'rm.hn', 'k1Send', { id: r.body.id, file: 'hd.pdf' })).status).toBe(422);
    const a = await cmd(c, 'rm.hn', 'adviceDone', { id: r.body.id, mode: 'one', one: '1110 0299 4410', each: {} });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect((await cmd(c, 'rm.hn', 'k1Send', { id: r.body.id, file: 'hd.pdf' })).status).toBe(200);
  });

  it('Ký eFast: thiếu chữ ký trên cổng eFast thì không gửi được hồ sơ', async () => {
    const c = demo();
    expect((await cmd(c, '0912345789', 'obSubmit', { draft: draft('0101234567'), sign: 'efast' })).status).toBe(422);
    await cmd(c, '0912345789', 'esSend', { req: { mst: '0101234567', docs: ['Hợp đồng'] } });
    await c.call('POST', '/api/ui/public/esResult', undefined, { ok: true, otp: '123456' });
    const r = await cmd(c, '0912345789', 'obSubmit', { draft: draft('0101234567'), sign: 'efast' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await state(c, '0912345789', 'MA')).apps[0].status).toBe('cho_vtb');
  });

  it('Làm lại từ đầu: về dữ liệu mẫu, nhật ký vẫn chỉ thêm', async () => {
    const c = demo();
    await cmd(c, 'ksv.hn', 'approve', { id: 'YC2602', note: 'ok' });
    expect((await c.call('POST', '/api/ui/demo/reset', undefined, {})).status).toBe(200);
    expect((await state(c, 'ksv.hn', 'MM')).reqs.find((r: any) => r.code === 'YC2602').status).toBe('cho');
    expect(() => c.deps.db.prepare('DELETE FROM audit_log').run()).toThrow();
  });
});
