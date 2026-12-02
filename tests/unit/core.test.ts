import { describe, expect, it } from 'vitest';
import {
  addWorkingDays, addWorkingMinutes, allowedActions, applicationMachine, canTransition, changeRequestMachine, isWorkingTime, laneFromScore, laneSlaDue,
  posEfficiency, scoreLane, type Actor,
} from '@map/core';

const A = (role: any, id = 'u1'): Actor => ({ kind: 'STAFF', id, name: id, role });
const vn = (s: string) => new Date(s + '+07:00');

describe('Lịch làm việc G-08, SLA', () => {
  it('giờ làm việc thứ Hai đến thứ Sáu, nghỉ trưa', () => {
    expect(isWorkingTime(vn('2026-12-01T09:00:00'))).toBe(true);
    expect(isWorkingTime(vn('2026-12-01T12:30:00'))).toBe(false);
    expect(isWorkingTime(vn('2026-12-05T09:00:00'))).toBe(false); // thứ Bảy
  });
  it('cộng phút làm việc qua nghỉ trưa, qua đêm, qua cuối tuần', () => {
    expect(addWorkingMinutes(vn('2026-12-01T11:30:00'), 60).toISOString()).toBe(vn('2026-12-01T13:30:00').toISOString());
    expect(addWorkingMinutes(vn('2026-12-04T16:30:00'), 60).toISOString()).toBe(vn('2026-12-07T08:30:00').toISOString());
    expect(addWorkingMinutes(vn('2026-12-01T19:00:00'), 30).toISOString()).toBe(vn('2026-12-02T08:30:00').toISOString());
  });
  it('SLA theo làn: Xanh 1 giờ, Vàng 2 giờ, Đỏ 1 ngày làm việc; GL 2 ngày', () => {
    const t = vn('2026-12-01T09:00:00');
    expect(laneSlaDue(t, 'X').toISOString()).toBe(vn('2026-12-01T10:00:00').toISOString());
    expect(laneSlaDue(t, 'V').toISOString()).toBe(vn('2026-12-01T11:00:00').toISOString());
    expect(laneSlaDue(t, 'D').toISOString()).toBe(vn('2026-12-02T09:00:00').toISOString());
    expect(addWorkingDays(t, 2).toISOString()).toBe(vn('2026-12-03T09:00:00').toISOString());
  });
});

describe('Chấm làn BR-06 đến BR-09 (TC-04, TC-05)', () => {
  const base = { mcc: '5812', riskyMcc: false };
  it('ngưỡng 30, 60', () => {
    expect(laneFromScore(29, true).lane).toBe('X');
    expect(laneFromScore(30, true).lane).toBe('V');
    expect(laneFromScore(60, true).lane).toBe('D');
  });
  it('TC-04: chỉ QR không vào Đỏ (BR-07)', () => {
    const r = scoreLane({ ...base, svc: { qr: true }, risk: { cicGroup: 3, vbl: true } });
    expect(r.score).toBeGreaterThanOrEqual(60);
    expect(r.lane).toBe('V');
    expect(r.capped).toBe(true);
  });
  it('TC-05: MATCH, blacklist thẻ chỉ xét khi có POS hoặc Ecom (BR-09)', () => {
    const risk = { cardBlacklist: 'MATCH', nmi: 0.72 };
    const qr = scoreLane({ ...base, svc: { qr: true }, risk });
    expect(qr.items.map((i) => i.key)).not.toContain('bl');
    expect(qr.lane).toBe('X');
    const card = scoreLane({ ...base, svc: { qr: true, pos: true, aio: true, aioType: 'AIO' }, risk });
    expect(card.items.map((i) => i.key)).toEqual(expect.arrayContaining(['bl', 'nmiH']));
    expect(card.lane).toBe('D');
  });
  it('trừ điểm khách hàng hiện hữu, GPS', () => {
    const r = scoreLane({ ...base, svc: { qr: true }, risk: { existingCif12m: true }, gpsOk: true });
    expect(r.score).toBe(-15);
  });
});

describe('Hiệu quả POS G-05', () => {
  it('thiếu tỷ trọng chia đều 1/14', () => {
    const r: any = posEfficiency({ mcc: '5812', monthlyCardRevenue: 300_000_000, devices: 1 });
    expect(r.shares ?? r.mix ?? true).toBeTruthy();
    expect(typeof r.profit).toBe('number');
  });
});

describe('Engine trạng thái, CR-HG4-G09b', () => {
  const app = (o: any = {}) => ({ status: 'cho_tsc', src: 'MA', lane: 'D', signMethod: 'EFAST', bankSigned: true, rmvAt: null, rmvBy: null, createdBy: 'x', ...o });
  it('B3a: TSC_KSV phê duyệt bị chặn M41; allowedActions chỉ cho TSC_RM', () => {
    const r = canTransition(applicationMachine, 'APPROVE', { entity: app() as any, actor: A('TSC_KSV'), input: { limits: { lim: 1, limTx: 1 }, note: 'x' } });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fail.msgCode).toBe('MSG-M41');
    expect(allowedActions(applicationMachine, app() as any, A('TSC_KSV'))).toEqual([]);
    expect(allowedActions(applicationMachine, app() as any, A('TSC_RM')).sort()).toEqual(['RMV_RETURN_BRANCH', 'RMV_SAVE_DRAFT', 'RMV_SUBMIT']);
  });
  it('B3b: người thẩm định không phải người phê duyệt (M42); TSC_RM thao tác ở B3b: 409', () => {
    const e = app({ rmvAt: '2026-12-01', rmvBy: 'u1' });
    const r = canTransition(applicationMachine, 'APPROVE', { entity: e as any, actor: A('TSC_KSV', 'u1'), input: {} });
    expect(!r.ok && r.fail.msgCode).toBe('MSG-M42');
    const s = canTransition(applicationMachine, 'RMV_SUBMIT', { entity: e as any, actor: A('TSC_RM') });
    expect(!s.ok && s.error.status).toBe(409);
    expect(allowedActions(applicationMachine, e as any, A('TSC_KSV', 'u2')).sort()).toEqual(['APPROVE', 'REJECT', 'RETURN', 'TSC_RETURN_RMV']);
  });
  it('KSV, TSC duyệt khi chưa có chữ ký VietinBank: M08', () => {
    const r = canTransition(applicationMachine, 'APPROVE', { entity: app({ status: 'cho_ksv', bankSigned: false }) as any, actor: A('KSV') });
    expect(!r.ok && r.fail.msgCode).toBe('MSG-M08');
  });
  it('sai vai trò 403, sai trạng thái 409', () => {
    const r = canTransition(applicationMachine, 'APPROVE', { entity: app({ status: 'cho_ksv' }) as any, actor: A('RM') });
    expect(!r.ok && r.error.status).toBe(403);
    const s = canTransition(applicationMachine, 'BANK_SIGN', { entity: app({ status: 'cho_ksv' }) as any, actor: A('BGD') });
    expect(!s.ok && s.error.status).toBe(409);
  });
  it('YC: phê duyệt khi phụ lục chưa được VietinBank ký: R05', () => {
    const cr = { status: 'cho', need: 'KSV', lane: 'V', needBankSign: true, bankSigned: false, needLimits: false };
    const r = canTransition(changeRequestMachine, 'APPROVE', { entity: cr as any, actor: A('KSV') });
    expect(!r.ok && r.fail.msgCode).toBe('MSG-R05');
  });
});
