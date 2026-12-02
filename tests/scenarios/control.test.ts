/**
 * TC-13 đến TC-20: MCP hai bước, phân quyền, phạm vi, khóa lạc quan, idempotency, timeout, callback HMAC, trả lại, từ chối.
 */
import { describe, expect, it } from 'vitest';
import { setup, maDraftAbc, maSignEfast, appRow, audits, redAtB3a, redAtB3b, LIMITS } from '../helpers.js';

async function barLunaAtKsv(c: ReturnType<typeof setup>) {
  const code = await maDraftAbc(c, { qr: true }, '0903112456', '0109876543');
  await maSignEfast(c, code, '0903112456', 'IPAY');
  await c.as('rm.bd', 'POST', `/api/mm/applications/${code}/rm-submit`, { note: 'ok' });
  await c.as('bgd.bd', 'POST', `/api/mm/applications/${code}/bank-sign`, {});
  return code;
}

describe('TC-13 MCP xác nhận hai bước', () => {
  it('đề xuất không đổi trạng thái; xác nhận mới thực hiện; hủy, hết hạn', async () => {
    const c = setup();
    const code = await barLunaAtKsv(c);
    const p = await c.as('ksv.bd', 'POST', '/internal/mcp/call', { tool: 'de_xuat_phe_duyet', args: { code, note: 'Đồng ý' } });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(appRow(c, code).status).toBe('cho_ksv');
    const ok = await c.as('ksv.bd', 'POST', '/internal/mcp/call', { tool: 'xac_nhan_de_xuat', args: { id: p.body.pendingActionId, decision: 'CONFIRM' } });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(appRow(c, code).status).toBe('active');
    const again = await c.as('ksv.bd', 'POST', '/internal/mcp/call', { tool: 'xac_nhan_de_xuat', args: { id: p.body.pendingActionId, decision: 'CONFIRM' } });
    expect(again.status).toBe(409);
  });
  it('đề xuất hết hạn sau 10 phút; bản ghi đổi version thì xác nhận bị 409', async () => {
    const c = setup();
    const code = await barLunaAtKsv(c);
    const p = await c.as('ksv.bd', 'POST', '/internal/mcp/call', { tool: 'de_xuat_tu_choi', args: { code, reason: 'Thiếu thông tin' } });
    c.clock.advanceMinutes(11);
    const x = await c.as('ksv.bd', 'POST', '/internal/mcp/call', { tool: 'xac_nhan_de_xuat', args: { id: p.body.pendingActionId, decision: 'CONFIRM' } });
    expect(x.body.error).toBe('EXPIRED');
    const p2 = await c.as('ksv.bd', 'POST', '/internal/mcp/call', { tool: 'de_xuat_phe_duyet', args: { code } });
    c.deps.db.prepare('UPDATE applications SET version = version + 1 WHERE code = ?').run(code);
    const y = await c.as('ksv.bd', 'POST', '/internal/mcp/call', { tool: 'xac_nhan_de_xuat', args: { id: p2.body.pendingActionId, decision: 'CONFIRM' } });
    expect(y.body.error).toBe('CONFLICT');
  });
});

describe('TC-14 Sai vai trò: 403', () => {
  it('RM phê duyệt, KSV ký số, MA gọi API MM', async () => {
    const c = setup();
    const code = await barLunaAtKsv(c);
    expect((await c.as('rm.bd', 'POST', `/api/mm/applications/${code}/approve`, {})).status).toBe(403);
    expect((await c.as('ksv.bd', 'POST', '/api/mm/sign/batch', { items: [{ type: 'APPLICATION', code }] })).status).toBe(403);
    expect((await c.as('0903112456', 'GET', '/api/mm/applications')).status).toBe(403);
    expect((await c.call('GET', '/api/mm/applications')).status).toBe(401);
  });
});

describe('TC-15 Ngoài phạm vi chi nhánh: 404', () => {
  it('cán bộ chi nhánh khác, khách hàng khác không thấy hồ sơ', async () => {
    const c = setup();
    const code = await barLunaAtKsv(c);
    expect((await c.as('ksv.hn', 'GET', `/api/mm/applications/${code}`)).status).toBe(404);
    expect((await c.as('ksv.hn', 'POST', `/api/mm/applications/${code}/approve`, {})).status).toBe(404);
    expect((await c.as('0912345789', 'GET', `/api/ma/applications/${code}`)).status).toBe(404);
    expect((await c.as('tsc.vht', 'GET', `/api/mm/applications/${code}`)).status).toBe(200); // TSC thấy toàn hệ thống
  });
});

describe('TC-16 Quyền tool MCP', () => {
  it('RM không thấy, không gọi được tool phê duyệt; MA không dùng MCP; M41 chặn ngay bước đề xuất và ghi DENIED', async () => {
    const c = setup();
    const list = await c.as('rm.hn', 'GET', '/internal/mcp/tools');
    expect(list.body.map((t: any) => t.name)).not.toContain('de_xuat_phe_duyet');
    const ksvTools = await c.as('ksv.hn', 'GET', '/internal/mcp/tools');
    expect(ksvTools.body.map((t: any) => t.name)).toContain('de_xuat_phe_duyet');
    const code = await redAtB3a(c);
    expect((await c.as('rm.hn', 'POST', '/internal/mcp/call', { tool: 'de_xuat_phe_duyet', args: { code } })).status).toBe(403);
    expect((await c.as('0988456123', 'POST', '/internal/mcp/call', { tool: 'tra_cuu_ho_so', args: { code } })).status).toBe(403);
    const m41 = await c.as('tsc.vht', 'POST', '/internal/mcp/call', { tool: 'de_xuat_phe_duyet', args: { code, limits: LIMITS, note: 'x' } });
    expect(m41.body.msgCode).toBe('MSG-M41');
    expect(audits(c, appRow(c, code).id).some((a) => a.outcome === 'DENIED' && a.note.startsWith('MSG-M41'))).toBe(true);
    expect(c.deps.db.prepare('SELECT COUNT(*) n FROM pending_actions').get()).toEqual({ n: 0 });
    // tool đọc theo phạm vi
    const t = await c.as('tsc.rm', 'POST', '/internal/mcp/call', { tool: 'tra_cuu_ho_so', args: { code } });
    expect(t.body.tscStep).toBe('B3a');
  });
});

describe('TC-17 Khóa lạc quan (If-Match) và Idempotency-Key', () => {
  it('phê duyệt với version cũ: 409 CONFLICT; lặp Idempotency-Key trả lại phản hồi cũ', async () => {
    const c = setup();
    const code = await barLunaAtKsv(c);
    const v = appRow(c, code).version;
    const stale = await c.as('ksv.bd', 'POST', `/api/mm/applications/${code}/approve`, {}, { 'if-match': String(v - 1) });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('CONFLICT');
    const h = { 'if-match': String(v), 'idempotency-key': 'ap-1' };
    const a1 = await c.as('ksv.bd', 'POST', `/api/mm/applications/${code}/approve`, {}, h);
    expect(a1.status).toBe(200);
    const a2 = await c.as('ksv.bd', 'POST', `/api/mm/applications/${code}/approve`, {}, h);
    expect(a2.status).toBe(200);
    expect(a2.headers['idempotent-replay']).toBe('true');
    expect(a2.body).toEqual(a1.body);
    expect(c.deps.db.prepare('SELECT COUNT(*) n FROM merchants WHERE application_id = ?').get(appRow(c, code).id)).toEqual({ n: 1 });
    // Bấm duyệt lần hai không có khóa: hồ sơ đã active -> 409
    expect((await c.as('ksv.bd', 'POST', `/api/mm/applications/${code}/approve`, {})).status).toBe(409);
  });
});

describe('TC-18 Hệ thống ngoài treo: 504 MSG-C01; gửi NCC quá thời gian: FAILED', () => {
  it('CSDL ĐKDN không phản hồi', async () => {
    const c = setup({ config: { timeouts: { lookup: 200, aio: 60, aioMax: 150, speaker: 50, speakerMax: 120 } } });
    c.deps.sim.down.add('CSDL quốc gia về ĐKDN' as any);
    const r = await c.as('0912345789', 'POST', '/api/ma/applications', { taxCode: '0101234567', svc: { qr: true } });
    expect(r.status).toBe(504);
    expect(r.body.msgCode).toBe('MSG-C01');
  });
  it('NCC POS All in One không phản hồi: thử lại tới hạn rồi FAILED, RM gửi lại được', async () => {
    const c = setup({ config: { timeouts: { lookup: 30000, aio: 60, aioMax: 150, speaker: 50, speakerMax: 120 } } });
    const code = await redAtB3b(c);
    await c.as('tsc.vht', 'POST', `/api/mm/applications/${code}/approve`, {});
    c.deps.sim.down.add('NCC POS All in One' as any);
    const j = await c.call('POST', '/api/sim/jobs/run');
    expect(j.body.outbox.failed).toBeGreaterThan(0);
    const ld = c.deps.db.prepare("SELECT * FROM install_requests WHERE kind = 'LD'").get() as any;
    expect(ld.send_status).toBe('FAILED');
    c.deps.sim.down.clear();
    const re = await c.as('rm.hn', 'POST', `/api/mm/install-requests/${ld.code}/resend`, {});
    expect(re.body.ok).toBe(true);
    expect((c.deps.db.prepare('SELECT send_status FROM install_requests WHERE id = ?').get(ld.id) as any).send_status).toBe('SENT');
  });
});

describe('TC-19 Callback: HMAC, chống lặp', () => {
  it('sai chữ ký 401; gửi lặp cùng idempotencyKey không xử lý lại', async () => {
    const c = setup();
    const code = await maDraftAbc(c);
    const s = await c.as('0912345789', 'POST', `/api/ma/applications/${code}/sign`, { method: 'EFAST' });
    const body = { idempotencyKey: 'efast-tx-1', signRequestId: s.body.signRequest.signRequestId, result: 'SIGNED' };
    expect((await c.callback('/callbacks/sign', body, 'deadbeef')).status).toBe(401);
    const r1 = await c.callback('/callbacks/sign', body);
    expect(r1.body.duplicate).toBe(false);
    const r2 = await c.callback('/callbacks/sign', body);
    expect(r2.body.duplicate).toBe(true);
    expect(audits(c, appRow(c, code).id).filter((a) => a.action === 'CUSTOMER_SIGNED')).toHaveLength(1);
  });
});

describe('TC-20 Trả lại bổ sung, từ chối', () => {
  it('KSV trả khách hàng: tra_lai, SMS N02; KH bổ sung gửi lại -> cho_rm, VietinBank ký lại', async () => {
    const c = setup();
    const code = await barLunaAtKsv(c);
    expect((await c.as('ksv.bd', 'POST', `/api/mm/applications/${code}/return`, {})).body.msgCode).toBe('MSG-M25');
    const r = await c.as('ksv.bd', 'POST', `/api/mm/applications/${code}/return`, { reason: 'Bổ sung ảnh điểm bán' });
    expect(r.body.msgCode).toBe('MSG-M37');
    expect(appRow(c, code).status).toBe('tra_lai');
    const ma = await c.as('0903112456', 'GET', `/api/ma/applications/${code}`);
    expect(ma.body.returnReason).toBe('Bổ sung ảnh điểm bán');
    expect(ma.body.allowedActions).toContain('RESUBMIT');
    expect(c.deps.db.prepare("SELECT COUNT(*) n FROM outbox WHERE kind = 'SMS' AND payload LIKE '%Bổ sung ảnh%'").get()).toEqual({ n: 1 });
    const rs = await c.as('0903112456', 'POST', `/api/ma/applications/${code}/resubmit`, { note: 'Đã bổ sung' });
    expect(rs.status).toBe(200);
    const a = appRow(c, code);
    expect(a.status).toBe('cho_rm');
    expect(a.bank_signed).toBe(0);
  });
  it('RM từ chối: tu_choi, SMS N03, MA thấy lý do', async () => {
    const c = setup();
    const code = await maDraftAbc(c, { qr: true }, '0903112456', '0109876543');
    await maSignEfast(c, code, '0903112456', 'IPAY');
    const r = await c.as('rm.bd', 'POST', `/api/mm/applications/${code}/reject`, { reason: 'Không xác minh được điểm kinh doanh' });
    expect(r.body.msgCode).toBe('MSG-M38');
    const ma = await c.as('0903112456', 'GET', `/api/ma/applications/${code}`);
    expect(ma.body.status).toBe('tu_choi');
    expect(ma.body.rejectReason).toContain('Không xác minh');
  });
});
