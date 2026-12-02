/**
 * TC-21 đến TC-25: CR-HG4-G09b, RM VHT thẩm định trong cho_tsc (B3a), KSV VHT phê duyệt (B3b).
 */
import { describe, expect, it } from 'vitest';
import { setup, appRow, audits, redAtB3a, redAtB3b, RMV_OK, LIMITS } from '../helpers.js';

describe('TC-21 KSV VHT phê duyệt khi RM VHT chưa thẩm định: M41, ghi DENIED', () => {
  it('chặn, trạng thái, version không đổi; allowedActions KSV VHT rỗng ở B3a', async () => {
    const c = setup();
    const code = await redAtB3a(c);
    const before = appRow(c, code);
    const r = await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/approve`, { limits: LIMITS, note: 'x' });
    expect(r.status).toBe(422);
    expect(r.body.msgCode).toBe('MSG-M41');
    const after = appRow(c, code);
    expect([after.status, after.version]).toEqual([before.status, before.version]);
    const denied = audits(c, after.id).filter((a) => a.outcome === 'DENIED');
    expect(denied).toHaveLength(1);
    expect(denied[0].actor_role).toBe('TSC_KSV');
    expect((await c.as('tsc.vht', 'GET', `/api/mm/applications/${code}`)).body.allowedActions).toEqual([]);
  });
  it('RM VHT trình thiếu mục rà soát, thiếu ý kiến (M43), limTx > lim (M40)', async () => {
    const c = setup();
    const code = await redAtB3a(c);
    const u = (b: any) => c.as('tsc.rm', 'POST', `/api/mm/applications/${code}/rmv-submit`, b);
    expect((await u({ ...RMV_OK, checks: { eff: true, branchOpinion: true, risk: false } })).status).toBe(422);
    expect((await u({ ...RMV_OK, note: ' ' })).body.msgCode).toBe('MSG-M43');
    expect((await u({ ...RMV_OK, limits: { lim: 10, limTx: 20 } })).body.msgCode).toBe('MSG-M40');
  });
});

describe('TC-22 Người thẩm định B3a không được phê duyệt B3b: M42', () => {
  it('cùng một cán bộ (giả lập kiêm nhiệm) bị chặn, cán bộ khác duyệt được', async () => {
    const c = setup();
    const code = await redAtB3b(c);
    // Giả lập cán bộ tsc.vht từng là người thẩm định
    c.deps.db.prepare("UPDATE applications SET rmv_by = 'tsc.vht' WHERE code = ?").run(code);
    const r = await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/approve`, {});
    expect(r.body.msgCode).toBe('MSG-M42');
    expect(audits(c, appRow(c, code).id).some((a) => a.outcome === 'DENIED' && a.note.startsWith('MSG-M42'))).toBe(true);
    const ok = await c.as('tsc.vht2', 'POST', `/api/mm/applications/${code}/approve`, {});
    expect(ok.status).toBe(200);
    expect(appRow(c, code).status).toBe('active');
  });
});

describe('TC-23 Thao tác sai bước con: 409', () => {
  it('RM VHT trình lại ở B3b; KSV VHT trả RM VHT ở B3a', async () => {
    const c = setup();
    const code = await redAtB3a(c);
    const a = await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/return-rmv`, { reason: 'x' });
    expect(a.status).toBe(409);
    await c.as('tsc.rm', 'POST', `/api/mm/applications/${code}/rmv-submit`, RMV_OK);
    const b = await c.as('tsc.rm', 'POST', `/api/mm/applications/${code}/rmv-submit`, RMV_OK);
    expect(b.status).toBe(409);
    expect(b.body.error).toBe('INVALID_TRANSITION');
    const dr = await c.as('tsc.rm', 'PUT', `/api/mm/applications/${code}/rmv-draft`, { note: 'sửa' });
    expect(dr.status).toBe(409);
  });
});

describe('TC-24 RM VHT trả chi nhánh bổ sung: về cho_ksv, không báo khách hàng', () => {
  it('lý do nội bộ, MA vẫn thấy "VietinBank đang phê duyệt"; KSV duyệt lại thì vào B3a mới', async () => {
    const c = setup();
    const code = await redAtB3a(c);
    const before = c.deps.db.prepare('SELECT COUNT(*) n FROM outbox').get() as any;
    const r = await c.as('tsc.rm', 'POST', `/api/mm/applications/${code}/rmv-return-branch`, { reason: 'Bổ sung ý kiến chi nhánh về hạn mức' });
    expect(r.body.msgCode).toBe('MSG-M45');
    expect(appRow(c, code).status).toBe('cho_ksv');
    expect(c.deps.db.prepare('SELECT COUNT(*) n FROM outbox').get()).toEqual(before);
    const ma = await c.as('0988456123', 'GET', `/api/ma/applications/${code}`);
    expect(ma.body.statusText).toBe('VietinBank đang phê duyệt');
    expect(JSON.stringify(ma.body)).not.toContain('hạn mức');
    expect(audits(c, appRow(c, code).id).some((a) => a.action === 'TSC_RETURNED_TO_BRANCH')).toBe(true);
    const k = await c.as('ksv.hn', 'POST', `/api/mm/applications/${code}/approve`, { note: 'Đã bổ sung' });
    expect(k.body.application.tscStep).toBe('B3a');
  });
});

describe('TC-25 KSV VHT trả RM VHT; điều chỉnh hạn mức', () => {
  it('trả RM VHT: xóa rmv_at, rmv_by, bỏ tích; giữ nháp hạn mức, ý kiến (M46)', async () => {
    const c = setup();
    const code = await redAtB3b(c);
    const r = await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/return-rmv`, { reason: 'Xem lại hạn mức' });
    expect(r.body.msgCode).toBe('MSG-M46');
    const a = appRow(c, code);
    expect([a.status, a.rmv_at, a.rmv_by]).toEqual(['cho_tsc', null, null]);
    expect(JSON.parse(a.rmv_checks)).toEqual({ eff: false, branchOpinion: false, risk: false });
    expect(JSON.parse(a.rmv_limits)).toMatchObject({ lim: LIMITS.lim });
    expect(a.rmv_note).toBe(RMV_OK.note);
    expect(r.body.application.tscStep).toBe('B3a');
  });
  it('KSV VHT sửa hạn mức khi duyệt: audit TSC_LIMITS_ADJUSTED, lịch sử ghi trước -> sau', async () => {
    const c = setup();
    const code = await redAtB3b(c);
    const r = await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/approve`, { limits: { ...LIMITS, lim: 150_000_000 }, note: 'Giảm hạn mức ngày' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const adj = audits(c, appRow(c, code).id).find((a) => a.action === 'TSC_LIMITS_ADJUSTED');
    expect(adj.note).toContain('KSV VHT điều chỉnh hạn mức: 200.000.000 VND/ngày');
    expect(adj.note).toContain('→ 150.000.000 VND/ngày');
    expect(JSON.parse(appRow(c, code).limits).lim).toBe(150_000_000);
  });
  it('đề xuất RM VHT là từ chối mà KSV VHT duyệt với ý kiến mặc định: chặn', async () => {
    const c = setup();
    const code = await redAtB3a(c);
    await c.as('tsc.rm', 'POST', `/api/mm/applications/${code}/rmv-submit`, { ...RMV_OK, proposal: 'REJECT' });
    const r = await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/approve`, { note: 'Phê duyệt theo đề xuất RM VHT.' });
    expect(r.status).toBe(422);
    const rj = await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/reject`, { reason: 'Theo đề xuất RM VHT' });
    expect(rj.status).toBe(200);
    expect(appRow(c, code).status).toBe('tu_choi');
  });
});
