/** Giám sát, cảnh báo (UC-MM-11, SRS 4.5, G-14, G-14b), bổ sung RS trên MA, đóng merchant. */
import { describe, expect, it } from 'vitest';
import { setup, type Ctx } from '../helpers.js';

const alert = (c: Ctx, code: string) => c.deps.db.prepare('SELECT * FROM alerts WHERE code = ?').get(code) as any;
const merchant = (c: Ctx, mid: string) => c.deps.db.prepare('SELECT * FROM merchants WHERE mid = ?').get(mid) as any;

describe('Cấu hình quét, Quét ngay: chỉ TSC (G-14b)', () => {
  it('KSV CN, RM: 403; TSC_KSV sửa được, kiểm giá trị', async () => {
    const c = setup();
    expect((await c.as('ksv.hn', 'PUT', '/api/mm/scan-config', { samplePct: 20 })).status).toBe(403);
    expect((await c.as('rm.hn', 'POST', '/api/mm/scan/run', {})).status).toBe(403);
    expect((await c.as('tsc.vht', 'PUT', '/api/mm/scan-config', { samplePct: 15 })).status).toBe(400);
    const ok = await c.as('tsc.admin', 'PUT', '/api/mm/scan-config', { samplePct: 20, cycleV: 3 });
    expect(ok.body).toMatchObject({ samplePct: 20, cycleV: 3, updatedBy: 'tsc.admin' });
    expect(c.deps.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'SCAN_CONFIG_UPDATED'").get()).toEqual({ n: 1 });
  });
});

describe('Sự kiện tạo cảnh báo theo điểm danh nghĩa (G-14)', () => {
  it('sự kiện 60 điểm: giao RM (moi, Cao); 30 điểm không tăng làn: ghi nhận; không trùng cảnh báo mở', async () => {
    const c = setup();
    await c.call('POST', '/api/sim/events', undefined, { mid: 'MC00002490', eventType: 'CIC_BAD' });
    await c.call('POST', '/api/sim/events', undefined, { mid: 'MC00002490', eventType: 'CIC_BAD' });
    await c.call('POST', '/api/sim/events', undefined, { mid: 'MC00002512', eventType: 'CCCD_EXPIRED' });
    const r = await c.as('tsc.vht', 'POST', '/api/mm/scan/run', {});
    expect(r.body.msgCode).toBe('MSG-H01');
    const all = c.deps.db.prepare('SELECT a.*, m.mid FROM alerts a JOIN merchants m ON m.id = a.merchant_id').all() as any[];
    const cic = all.filter((a) => a.mid === 'MC00002490' && a.event_type === 'CIC_BAD');
    expect(cic).toHaveLength(1);
    expect(cic[0]).toMatchObject({ status: 'moi', severity: 'HIGH', lane_before: 'X', lane_after: 'V' });
    const cccd = all.find((a) => a.mid === 'MC00002512' && a.event_type === 'CCCD_EXPIRED');
    expect(cccd).toMatchObject({ status: 'ghi_nhan', lane_before: 'X', lane_after: 'X', score_after: 20 });
  });

  it('RM xác minh -> KSV xác nhận: áp làn mới (chỉ khi KSV xác nhận); trả RM (H10)', async () => {
    const c = setup();
    await c.call('POST', '/api/sim/events', undefined, { mid: 'MC00002490', eventType: 'CIC_BAD' });
    const s = await c.as('tsc.vht', 'POST', '/api/mm/scan/run', {});
    const code = s.body.created.find((x: any) => alert(c, x.code).event_type !== 'PERIODIC').code;
    expect((await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/verify`, {})).body.msgCode).toBe('MSG-M27');
    expect((await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/verify`, { note: 'Đã xác minh' })).body.msgCode).toBe('MSG-H04');
    expect(merchant(c, 'MC00002490').lane).toBe('X');
    expect((await c.as('ksv.hn', 'POST', `/api/mm/alerts/${code}/return`, { reason: 'Bổ sung xác minh' })).body.msgCode).toBe('MSG-H10');
    await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/verify`, { note: 'Đã xác minh lại' });
    const k = await c.as('ksv.hn', 'POST', `/api/mm/alerts/${code}/confirm`, {});
    expect(k.body).toMatchObject({ msgCode: 'MSG-H05', laneApplied: 'V' });
    expect(merchant(c, 'MC00002490').lane).toBe('V');
    expect(alert(c, code).status).toBe('dong');
  });

  it('Rà soát định kỳ merchant Đỏ (kỳ 3 tháng), chọn mẫu hồ sơ Xanh tự duyệt', async () => {
    const c = setup();
    const r = await c.as('tsc.admin', 'POST', '/api/mm/scan/run', {});
    const kinds = r.body.created.map((x: any) => alert(c, x.code)).map((a: any) => `${a.kind}:${a.rule_key}`);
    expect(kinds).toContain('SK:EV:PERIODIC'); // Hồ Tây kích hoạt 200 ngày trước
    const { runScan } = await import('../../apps/api/src/services/monitoringService.js');
    const f = runScan(c.deps, undefined, { forceSample: ['MC00002512'] });
    expect(f.created.map((x: any) => alert(c, x.code).rule_key)).toContain('HS:SAMPLE');
  });
});

describe('Yêu cầu khách hàng bổ sung (RS) và đóng merchant', () => {
  it('RM gửi yêu cầu -> MA thấy RSnnnn hạn 7 ngày làm việc -> KH bổ sung -> RM đề xuất đóng -> KSV phê duyệt -> merchant CLOSED', async () => {
    const c = setup();
    await c.call('POST', '/api/sim/events', undefined, { mid: 'MC00002512', eventType: 'TAX_SUSPENDED' });
    const s = await c.as('tsc.vht', 'POST', '/api/mm/scan/run', {});
    const code = s.body.created.find((x: any) => alert(c, x.code).event_type !== 'PERIODIC').code;
    expect((await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/ask-customer`, { title: 'Bổ sung' })).body.msgCode).toBe('MSG-H11');
    const ask = await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/ask-customer`, { title: 'Rà soát lại hồ sơ', body: 'Đề nghị cung cấp xác nhận MST' });
    expect(ask.body.msgCode).toBe('MSG-H02');
    expect(ask.body.dueAt).toBe('2026-12-10T02:00:00.000Z');
    const list = await c.as('0936818818', 'GET', '/api/ma/supplements');
    expect(list.body[0].code).toBe(`RS${code.slice(2)}`);
    expect(JSON.stringify(list.body)).not.toContain('MST tạm ngừng'); // BR-26: không lộ nội dung nội bộ
    const sub = await c.as('0936818818', 'POST', `/api/ma/supplements/${list.body[0].code}/submit`, { files: ['xac-nhan-mst.pdf'] });
    expect(sub.body.msgCode).toBe('MSG-H07');
    expect(alert(c, code).status).toBe('kh_bo_sung');
    expect((await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/propose-close`, {})).body.msgCode).toBe('MSG-H08');
    expect((await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/propose-close`, { reason: 'MST ngừng hoạt động' })).body.msgCode).toBe('MSG-H09');
    // Cảnh báo khác đang mở của merchant sẽ tự đóng
    await c.call('POST', '/api/sim/events', undefined, { mid: 'MC00002512', eventType: 'SIMO' });
    const s2 = await c.as('tsc.vht', 'POST', '/api/mm/scan/run', {});
    const other = s2.body.created.find((x: any) => alert(c, x.code).event_type === 'SIMO').code;
    const k = await c.as('ksv.hn', 'POST', `/api/mm/alerts/${code}/confirm`, {});
    expect(k.body.msgCode).toBe('MSG-H06');
    const m = merchant(c, 'MC00002512');
    expect(m.status).toBe('CLOSED');
    expect(c.deps.db.prepare("SELECT COUNT(*) n FROM stores WHERE merchant_id = ? AND status != 'CLOSED'").get(m.id)).toEqual({ n: 0 });
    expect(c.deps.db.prepare("SELECT COUNT(*) n FROM qrs q JOIN stores s ON s.id = q.store_id WHERE s.merchant_id = ? AND q.status = 'ACTIVE'").get(m.id)).toEqual({ n: 0 });
    expect(alert(c, other).status).toBe('dong');
    expect(c.deps.db.prepare("SELECT COUNT(*) n FROM outbox WHERE kind = 'SMS' AND payload LIKE '%đã ngừng%'").get()).toEqual({ n: 1 });
    // Merchant đã đóng không quét nữa
    await c.call('POST', '/api/sim/events', undefined, { mid: 'MC00002512', eventType: 'BLACKLIST' });
    expect((await c.as('tsc.vht', 'POST', '/api/mm/scan/run', {})).body.created).toHaveLength(0);
  });

  it('RS quá hạn: EXPIRED, RM vẫn xử lý được', async () => {
    const c = setup();
    await c.call('POST', '/api/sim/events', undefined, { mid: 'MC00002512', eventType: 'BLACKLIST' });
    const code = (await c.as('tsc.vht', 'POST', '/api/mm/scan/run', {})).body.created.find((x: any) => alert(c, x.code).event_type === 'BLACKLIST').code;
    await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/ask-customer`, { title: 'Rà soát lại hồ sơ', body: 'Rà soát lại hồ sơ' });
    c.clock.advanceDays(10);
    const j = await c.call('POST', '/api/sim/jobs/run');
    expect(j.body.rs.expired).toBe(1);
    expect((await c.as('rm.hn', 'POST', `/api/mm/alerts/${code}/verify`, { note: 'KH không phản hồi, xác minh tại điểm bán' })).status).toBe(200);
  });
});
