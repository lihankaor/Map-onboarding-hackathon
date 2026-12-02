/** Đổi qua lại giữa mô hình backend và kiểu dữ liệu của màn hình (mockup). */
import { CARDS, cardFees, type Svc } from '@map/core';
import type { StoreInput } from '../services/checks.js';

export const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
export const fmtAcc = (v: unknown) => { const n = digits(v); return n.length === 12 ? `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}` : n; };
export const fmtPhone = (p: unknown) => digits(p).replace(/^84/, '0').replace(/^(\d{4})(\d{3})(\d+)$/, '$1 $2 $3');
export const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : 0);
export const num = (s: unknown) => parseFloat(String(s ?? '').replace(/\./g, '').replace(',', '.')) || 0;

const LOA: Record<string, string> = { casso: 'Casso', ninepay: '9Pay', tingee: 'Tingee' };
const AIO: Record<string, string> = { a: 'NCC A', b: 'NCC B', c: 'NCC C' };
const keyOf = (o: Record<string, string>, v: unknown, def: string) => Object.keys(o).find((k) => o[k] === v) ?? def;
export const vendorKey = (kind: string, v: unknown) => (kind === 'LD' ? keyOf(AIO, v, 'b') : keyOf(LOA, v, 'ninepay'));

export function svcToCore(s: any): Svc {
  return {
    qr: !!s.qr, pos: !!s.pos, intl: !!(s.intl || s.pos), ecom: !!s.ecom, aio: !!s.aio, aioType: s.aio ? (s.aioType === 'pos' ? 'REGULAR' : s.aioType === 'aio' ? 'AIO' : '') : '',
    aioProvider: AIO[s.aioProv] ?? 'NCC B', loa: !!s.loa, loaProvider: LOA[s.loaProv] ?? '9Pay', installment: !!s.tragop,
  };
}

export function svcToUi(s: any, loaQty = 0) {
  return {
    qr: !!s?.qr, pos: !!s?.pos, intl: !!s?.intl, ecom: !!s?.ecom, aio: !!s?.aio, aioType: s?.aioType === 'REGULAR' ? 'pos' : s?.aioType === 'AIO' ? 'aio' : '',
    aioProv: keyOf(AIO, s?.aioProvider, 'b'), loa: !!s?.loa, loaProv: keyOf(LOA, s?.loaProvider, 'ninepay'), loaQty: loaQty || 1, tragop: !!s?.installment,
  };
}

const qty = (v: unknown) => (v == null || v === '' ? 1 : Math.max(0, Number(v) || 0));

export function storeToCore(s: any, svc: Svc, acc?: string): StoreInput {
  const n = qty(s.posN);
  return {
    name: String(s.name ?? '').trim().toUpperCase(), address: [s.addr, s.ward, s.prov].filter(Boolean).join(', '), ward: s.ward, province: s.prov,
    revenue: num(s.rev) || undefined, branchName: s.br || undefined, accountNo: digits(acc ?? s.acc) || undefined,
    posQty: svc.aio && svc.aioType === 'REGULAR' ? Math.max(n, (s.devs ?? []).length) : 0, aioQty: svc.aio && svc.aioType === 'AIO' ? n : 0, loaQty: svc.loa ? qty(s.loa) : 0,
    photo: s.photo ? { file: typeof s.photo === 'string' ? s.photo : 'mat-tien.jpg', gpsOk: true } : null, devices: (s.devs ?? []).map((serial: string) => ({ serial })),
  };
}

export function limitsToCore(l: any) {
  if (!l) return undefined;
  return { lim: num(l.lim), limTx: num(l.limTx), mon: l.mon === '6 tháng' ? 6 : 3, hold: /T\+2/.test(String(l.hold)) ? 'T2_30_NGAY' : 'KHONG', fn: Array.isArray(l.fn) ? l.fn : Object.keys(l.fn ?? {}).filter((k) => l.fn[k]) };
}
export function limitsToUi(l: any) {
  if (!l) return null;
  const m = (n: number) => Math.round(Number(n) || 0).toLocaleString('vi-VN');
  return { lim: m(l.lim), limTx: m(l.limTx), mon: `${l.mon ?? 3} tháng`, hold: l.hold === 'T2_30_NGAY' ? 'T+2 trong 30 ngày đầu' : 'Không', fn: l.fn ?? [] };
}

const fmtP = (x: number) => String(Math.round(x * 100) / 100).replace('.', ',');
/** Biểu phí RM khai (khóa của màn hình) sang mức phí theo loại thẻ; kiểm tra khung của các khoản ngoài thẻ POS. */
export function feesToCore(mcc: string, svc: Svc, fees: Record<string, string>) {
  const pos: Record<string, number> = {};
  CARDS.forEach((c, i) => { if (fees[`pos${i}`] != null && fees[`pos${i}`] !== '') pos[c] = num(fees[`pos${i}`]); });
  const other: Array<[string, string, number, number]> = [];
  if (svc.qr) other.push(['qrN', 'QR nội địa', 0.15, 0.3], ['qrG', 'QR quốc tế', 0.6, 1]);
  if (svc.loa) other.push(['loa', 'Thuê loa', 0, 20000]);
  if (svc.installment) other.push(['tg', 'Trả góp 3, 6 tháng', 2, 3]);
  if (svc.ecom) cardFees(mcc, 'ecom').forEach((f, i) => other.push([`ecom${i}`, f.card, f.min, f.max]));
  let low = false;
  let over: { fee: string; max: string } | null = null;
  for (const [k, name, lo, hi] of other) {
    if (fees[k] == null || fees[k] === '') continue;
    const v = num(fees[k]);
    if (v > hi + 1e-9 && !over) over = { fee: name, max: fmtP(hi) };
    if (v < lo - 1e-9) low = true;
  }
  return { pos, low, over, raw: fees };
}

export const EVENT_KEY: Record<string, string> = { cccd: 'CCCD_EXPIRED', dkdn: 'REP_CHANGED', mst: 'TAX_SUSPENDED', bl: 'BLACKLIST', simo: 'SIMO', cic: 'CIC_BAD', period: 'PERIODIC' };
export const RULE_KEY = ['docs', 'feeDoc', 'feeSys', 'acc', 'gps', 'txn'];
