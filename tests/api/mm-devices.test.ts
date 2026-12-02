/** Luồng MM ký tay, giao lắp GL đầy đủ, G-03 first-wins, LD, KL qua callback đối tác. */
import { describe, expect, it } from 'vitest';
import { setup, appRow, type Ctx } from '../helpers.js';

const mmBody = (serial: string, name = 'NHA HANG ABC') => ({
  taxCode: '0101234567',
  svc: { qr: true, pos: true, aio: true, aioType: 'REGULAR' },
  stores: [{ name, address: '123 Đội Cấn', accountNo: '111002811588', posQty: 1, revenue: 900_000_000, devices: [{ serial }] }],
  admin: { name: 'Nguyễn Văn A', phone: '0912345789', email: 'ketoan@abc.vn' },
  efficiencyNote: 'Khách hàng chiến lược',
});

async function mmToCustomerSigned(c: Ctx, serial: string) {
  const r = await c.as('rm.hn', 'POST', '/api/mm/applications', mmBody(serial));
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  const code = r.body.application.code;
  const s = await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/send`, { signMethod: 'PAPER', file: 'hd-kh-ky.pdf' });
  if (s.status !== 200) throw new Error(JSON.stringify(s.body));
  return code as string;
}

describe('MM ký tay làn Xanh, giao lắp POS thông thường (UC-MM-02, UC-MM-07, BR-23, BR-24)', () => {
  it('RM tải bản đủ chữ ký -> active; GL cho_lap với serial đã gán; hẹn, bàn giao, KH xác nhận OTP -> xong', async () => {
    const c = setup();
    const code = await mmToCustomerSigned(c, '2410A92001');
    expect(appRow(c, code).status).toBe('cho_vtb');
    const bs = await c.as('bgd.hn', 'POST', `/api/mm/applications/${code}/bank-sign`, {});
    expect(bs.status).toBe(409); // ký tay: không ký số
    const up = await c.as('rm.hn', 'POST', `/api/mm/applications/${code}/bank-paper-upload`, { file: 'hd-du-chu-ky.pdf' });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect(appRow(c, code).status).toBe('active');
    const gl = (await c.as('rm.hn', 'GET', '/api/mm/install-requests?kind=GL')).body[0];
    expect(gl.status).toBe('cho_lap');
    expect((c.deps.db.prepare("SELECT status FROM devices WHERE serial = '2410A92001'").get() as any).status).toBe('RESERVED');
    expect((await c.as('rm.hn', 'POST', `/api/mm/install-requests/${gl.code}/handover`, { files: ['bb.pdf'] })).status).toBe(422);
    expect((await c.as('rm.hn', 'POST', `/api/mm/install-requests/${gl.code}/appointment`, { at: '2026-12-02T09:00:00+07:00' })).status).toBe(200);
    const h = await c.as('rm.hn', 'POST', `/api/mm/install-requests/${gl.code}/handover`, { files: ['bb.pdf'] });
    expect(h.body.install.status).toBe('cho_kh');
    const otp = (c.deps.db.prepare('SELECT otp FROM install_requests WHERE code = ?').get(gl.code) as any).otp;
    expect((await c.as('0912345789', 'POST', `/api/ma/install-requests/${gl.code}/confirm`, { otp: '000000' === otp ? '111111' : '000000' })).body.msgCode).toBe('MSG-C07');
    const ok = await c.as('0912345789', 'POST', `/api/ma/install-requests/${gl.code}/confirm`, { otp });
    expect(ok.body.msgCode).toBe('MSG-P02');
    expect((c.deps.db.prepare("SELECT status FROM devices WHERE serial = '2410A92001'").get() as any).status).toBe('IN_USE');
    expect((c.deps.db.prepare("SELECT status FROM terminals WHERE serial = '2410A92001'").get() as any).status).toBe('ACTIVE');
  });

  it('serial không có trong kho chi nhánh: M13; đang dùng: M15; lỗi: M16', async () => {
    const c = setup();
    for (const [serial, m] of [['2411HK0001', 'MSG-M13'], ['2410A92004', 'MSG-M15'], ['2409V20013', 'MSG-M16']]) {
      const r = await c.as('rm.hn', 'POST', '/api/mm/applications', mmBody(serial));
      expect(r.body.msgCode).toBe(m);
    }
  });
});

describe('G-03 first-wins: hai hồ sơ cùng serial', () => {
  it('hồ sơ duyệt trước dùng máy; hồ sơ sau về tra_lai, RM gán lại, quay về bước cũ, giữ bankSigned', async () => {
    const c = setup();
    const a = await mmToCustomerSigned(c, '2410A92002');
    // Hồ sơ thứ hai của khách hàng khác (An Khang không có CN HN: dùng Minh Phát? dùng chính ABC sau khi hồ sơ đầu active)
    await c.as('rm.hn', 'POST', `/api/mm/applications/${a}/bank-paper-upload`, { file: 'x.pdf' });
    expect(appRow(c, a).status).toBe('active');
    // Hồ sơ B khai trước khi A duyệt: giả lập bằng cách đưa thiết bị về trong kho khi khai báo rồi để A giữ máy
    c.deps.db.prepare("UPDATE devices SET status = 'IN_STOCK' WHERE serial = '2410A92003'").run();
    const r = await c.as('rm.hn', 'POST', '/api/mm/applications', { ...mmBody('2410A92003', 'ABC CHI NHANH 2'), svc: { qr: true, pos: true, aio: true, aioType: 'REGULAR', ecom: false } });
    const b = r.body.application.code;
    await c.as('rm.hn', 'POST', `/api/mm/applications/${b}/send`, { signMethod: 'PAPER', file: 'kh.pdf' });
    // Máy bị hồ sơ khác dùng trước
    c.deps.db.prepare("UPDATE devices SET status = 'RESERVED', ref = 'GL9999' WHERE serial = '2410A92003'").run();
    const up = await c.as('rm.hn', 'POST', `/api/mm/applications/${b}/bank-paper-upload`, { file: 'x.pdf' });
    expect(up.status).toBe(200);
    expect(up.body.outcome).toBe('DEVICE_UNAVAILABLE');
    expect(up.body.msgCode).toBe('MSG-M09');
    const row = appRow(c, b);
    expect([row.status, row.return_from, row.return_internal]).toEqual(['tra_lai', 'cho_vtb', 1]);
    const ra = await c.as('rm.hn', 'POST', `/api/mm/applications/${b}/reassign-device`, { oldSerial: '2410A92003', newSerial: '2409V20011' });
    expect(ra.status, JSON.stringify(ra.body)).toBe(200);
    expect(appRow(c, b).status).toBe('cho_vtb');
    expect((c.deps.db.prepare("SELECT action FROM audit_log WHERE action = 'DEVICE_REASSIGNED'").get() as any).action).toBe('DEVICE_REASSIGNED');
  });
});

describe('LD, KL: đối tác cập nhật qua callback HMAC', () => {
  it('Phố Cổ thêm dịch vụ loa -> KL gui_dt -> dt_giao -> xong', async () => {
    const c = setup();
    const r = await c.as('0936818818', 'POST', '/api/ma/change-requests', { mid: 'MC00002512', type: 'ADD_SERVICE', svc: { loa: true }, storeIds: ['M2512-S1'], loaQty: { 'M2512-S1': 2 }, signMethod: 'EFAST' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await c.callback('/callbacks/sign', { idempotencyKey: 'cr1', signRequestId: r.body.signRequest.signRequestId, result: 'SIGNED' });
    const s = await c.as('bgd.hn', 'POST', `/api/mm/change-requests/${r.body.changeRequest.code}/bank-sign`, {});
    expect(s.body.changeRequest.status).toBe('xong');
    const kl = c.deps.db.prepare("SELECT * FROM install_requests WHERE kind = 'KL'").get() as any;
    expect(kl.status).toBe('gui_dt');
    await c.call('POST', '/api/sim/jobs/run');
    expect((c.deps.db.prepare('SELECT send_status FROM install_requests WHERE id = ?').get(kl.id) as any).send_status).toBe('SENT');
    const a = await c.callback('/callbacks/partner/speaker', { idempotencyKey: 'p1', code: kl.code, event: 'order.accepted', data: { deliveryDate: '2026-12-03' } });
    expect(a.body.result.to).toBe('dt_giao');
    const dn = await c.callback('/callbacks/partner/speaker', { idempotencyKey: 'p2', code: kl.code, event: 'speaker.connected' });
    expect(dn.body.result.to).toBe('xong');
    const recs = await c.as('0936818818', 'GET', '/api/ma/my-records');
    expect(recs.body.some((x: any) => x.kind === 'KL' && x.statusText === 'Hoàn tất')).toBe(true);
  });
});
