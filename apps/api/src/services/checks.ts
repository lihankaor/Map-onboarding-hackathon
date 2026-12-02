/**
 * Kiểm tra dùng chung: dịch vụ (UC-MA-02), điểm bán, tài khoản (UC-MA-04, BR-17..19, BR-30, BR-33),
 * giấy tờ (BR-03..05), chấm làn (BR-06..09), trùng hồ sơ (BR-34, G-01).
 */
import { AppError, APP_OPEN_STATES, aioPos, regularPos, rule, scoreLane, type Lane, type LaneResult, type RiskFacts, type Svc } from '@map/core';
import { isRiskyMcc, LIC_MCC, mccMismatch } from '../sim/fixtures.js';
import { mapRow } from '../lib/repo.js';
import type { Deps } from '../lib/deps.js';

export interface StoreInput {
  name: string;
  address: string;
  ward?: string;
  province?: string;
  phone?: string;
  revenue?: number;
  branchName?: string;
  accountNo?: string;
  posQty?: number;
  aioQty?: number;
  loaQty?: number;
  photo?: { file: string; lat?: number; lng?: number; gpsOk?: boolean } | null;
  devices?: Array<{ serial: string; model?: string; tid?: string }>;
}

export function normalizeSvc(s: Partial<Svc>): Svc {
  return {
    qr: !!s.qr, pos: !!s.pos, intl: !!s.intl, ecom: !!s.ecom, website: s.website, aio: !!s.aio, aioType: s.aio ? s.aioType ?? '' : '',
    aioProvider: s.aioProvider, loa: !!s.loa, loaProvider: s.loaProvider, installment: !!s.installment,
  };
}

/** Quy tắc chọn dịch vụ. `channel` MA, EFAST: Ecom tạm chặn (MSG-S17). */
export function validateSvc(s: Svc, channel: 'MA' | 'EFAST' | 'MM') {
  if (!s.qr && !s.pos && !s.ecom) throw rule('MSG-S01');
  if (s.ecom && channel !== 'MM') throw rule('MSG-S17');
  if (s.pos && !s.aio) throw rule('MSG-S09');
  if (s.aio && !['AIO', 'REGULAR'].includes(s.aioType ?? '')) throw rule('MSG-S02');
  if (aioPos(s) && !s.qr) throw rule('MSG-S07');
  if (s.aio && !s.pos) throw rule('MSG-S09');
  if (s.installment && !s.pos && !s.ecom) throw rule('MSG-S04');
  if (s.loa && !s.qr) throw rule('MSG-S13');
}

export function validateStores(stores: StoreInput[], svc: Svc, accMode: string | null | undefined, needAccount: boolean) {
  if (!stores.length) throw rule('MSG-T12');
  stores.forEach((st, i) => {
    if (!String(st.name ?? '').trim() || !String(st.address ?? '').trim()) throw rule('MSG-T01', { n: i + 1 });
    if (needAccount && accMode !== 'ADVICE' && !st.accountNo) throw rule('MSG-T05', { n: i + 1 });
    if ((st.loaQty ?? 0) < 0 || (st.loaQty ?? 0) > 20) throw rule('MSG-T14');
  });
  if (regularPos(svc) && !stores.some((s) => (s.posQty ?? 0) > 0 || (s.devices?.length ?? 0) > 0)) throw rule('MSG-T06');
  if (svc.loa) {
    const total = stores.reduce((a, s) => a + (s.loaQty ?? 0), 0);
    if (total < 1) throw rule('MSG-T13');
    if (total > 50) throw rule('MSG-T14');
  }
}

/** Chấm làn từ dữ liệu hồ sơ. */
export function laneFor(o: { svc: Svc; risk: RiskFacts; mcc: string; vsic?: string; feeLow?: boolean; licOk?: boolean; webReviewed?: boolean; stores?: StoreInput[] }): LaneResult {
  return scoreLane({
    svc: o.svc,
    risk: o.risk,
    mcc: o.mcc,
    riskyMcc: isRiskyMcc(o.mcc),
    mismatch: mccMismatch(o.vsic, o.mcc),
    feeLow: o.feeLow,
    licMissing: LIC_MCC.includes(o.mcc) && o.licOk === false,
    webUnreviewed: !!o.svc.ecom && !o.webReviewed,
    gpsOk: !!o.stores?.some((s) => s.photo?.gpsOk),
  });
}

/**
 * BR-34 (G-01): trùng CIF (hoặc MST) đang có hồ sơ mở và trùng ít nhất một phương thức thanh toán: chặn (MSG-M47).
 * Trùng merchant đang hoạt động: chỉ cảnh báo (MSG-S18).
 */
export function duplicateCheck(d: Deps, o: { taxCode?: string | null; cif?: string | null; svc: Svc; excludeId?: string }) {
  const warnings: Array<{ msgCode: string; message: string }> = [];
  if (!o.taxCode && !o.cif) return warnings;
  const placeholders = APP_OPEN_STATES.map(() => '?').join(',');
  const rows = d.db
    .prepare(`SELECT * FROM applications WHERE status IN (${placeholders}) AND id != ? AND ((tax_code IS NOT NULL AND tax_code = ?) OR (cif IS NOT NULL AND cif = ?))`)
    .all(...APP_OPEN_STATES, o.excludeId ?? '', o.taxCode ?? '', o.cif ?? '')
    .map(mapRow) as any[];
  const methods = (s: Partial<Svc>) => ['qr', 'pos', 'ecom'].filter((k) => (s as any)[k]);
  const mine = methods(o.svc);
  for (const a of rows) {
    if (methods(a.svc ?? {}).some((m) => mine.includes(m))) {
      if (d.config.demo) {
        warnings.push({ msgCode: 'MSG-M47', message: `Khách hàng đã có hồ sơ ${a.code} đang xử lý cùng phương thức thanh toán.` });
        continue;
      }
      throw new AppError(422, 'DUPLICATE_APPLICATION', `Khách hàng đã có hồ sơ ${a.code} đang xử lý cùng phương thức thanh toán. Tiếp tục hồ sơ đó hoặc chờ hồ sơ hoàn tất.`, 'MSG-M47', { code: a.code });
    }
  }
  const m = d.db
    .prepare("SELECT mid FROM merchants WHERE status = 'ACTIVE' AND ((tax_code IS NOT NULL AND tax_code = ?) OR (cif IS NOT NULL AND cif = ?))")
    .get(o.taxCode ?? '', o.cif ?? '') as any;
  if (m) warnings.push({ msgCode: 'MSG-S18', message: `Khách hàng đã là merchant đang hoạt động (${m.mid}). Cân nhắc dùng Đăng ký thêm dịch vụ hoặc Thêm điểm bán.` });
  return warnings;
}

/** Kết quả kiểm tra giấy tờ sau OCR (BR-04, BR-05). */
export function checkDocument(
  type: 'DKKD' | 'CCCD',
  ocr: { confidence: number; fields: Record<string, any> },
  ref: { csdl: any; today: string },
): { ok: true; msgCode: string } | { ok: false; msgCode: string } {
  if (ocr.confidence < 0.9) return { ok: false, msgCode: 'MSG-I04' };
  const norm = (s: unknown) => String(s ?? '').trim().toUpperCase();
  if (type === 'DKKD') {
    const c = ref.csdl;
    if (!c || c.status !== 'ACTIVE') return { ok: false, msgCode: 'MSG-I07' };
    if (norm(ocr.fields.name) !== norm(c.name) || norm(ocr.fields.address) !== norm(c.address) || norm(ocr.fields.repName) !== norm(c.rep.name))
      return { ok: false, msgCode: 'MSG-I07' };
    return { ok: true, msgCode: 'MSG-I01' };
  }
  if (!ocr.fields.expiry || String(ocr.fields.expiry) <= ref.today) return { ok: false, msgCode: 'MSG-I05' };
  if (norm(ocr.fields.name) !== norm(ref.csdl?.rep?.name) || norm(ocr.fields.idNo) !== norm(ref.csdl?.rep?.idNo)) return { ok: false, msgCode: 'MSG-I06' };
  return { ok: true, msgCode: 'MSG-I03' };
}

export const laneFromLetter = (l: string): Lane => (l === 'D' || l === 'V' ? l : 'X');
