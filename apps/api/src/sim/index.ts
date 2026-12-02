/**
 * Lớp giả lập hệ thống ngoài: core banking, CSDL ĐKDN, CIC, blacklist, SIMO, MATCH, OCR, NCC POS All in One, đối tác loa, SMS.
 * Có thể "treo" một hệ thống (down) hoặc đặt độ trễ để kiểm thử timeout (TC-18).
 */
import { gatewayTimeout, type RiskFacts } from '@map/core';
import { COMPANIES, type CompanyFixture } from './fixtures.js';

export type ExternalSystem =
  | 'Core banking' | 'CSDL quốc gia về ĐKDN' | 'CIC' | 'Blacklist' | 'SIMO' | 'MATCH' | 'OCR' | 'eFast' | 'iPay'
  | 'NCC POS All in One' | 'Đối tác loa';

export interface PartnerOrder { code: string; kind: 'LD' | 'KL'; vendor: string; mid: string; items: unknown[] }

export class Sim {
  down = new Set<ExternalSystem>();
  latency = new Map<ExternalSystem, number>();
  /** CIF RM vừa mở trên core banking (ngoài MAP) cho hồ sơ chưa có CIF. */
  openedCif = new Map<string, { cif: string; accounts: Array<{ no: string; branches: string[] }> }>();
  /** Thay đổi kết quả tra cứu rủi ro (test, demo). */
  riskOverride = new Map<string, RiskFacts & { taxStatus?: 'ACTIVE' | 'SUSPENDED' }>();
  sent: Array<{ kind: string; target?: string | null; payload: unknown; at: string }> = [];
  partnerCalls: PartnerOrder[] = [];
  private refSeq = 1000;

  constructor(public companies: CompanyFixture[] = COMPANIES) {}

  /** Gọi hệ thống ngoài có thời gian chờ. Hết thời gian: 504 MSG-C01. */
  async call<T>(system: ExternalSystem, timeoutMs: number, fn: () => T): Promise<T> {
    const delay = this.down.has(system) ? timeoutMs + 1 : this.latency.get(system) ?? 0;
    if (delay >= timeoutMs) {
      await sleep(Math.min(timeoutMs, 50));
      throw gatewayTimeout(system);
    }
    if (delay > 0) await sleep(delay);
    return fn();
  }

  company(taxOrCif: string): CompanyFixture | undefined {
    return this.companies.find((c) => c.taxCode === taxOrCif || c.cif === taxOrCif || c.rep.idNo === taxOrCif);
  }

  /** Core banking: CIF, giấy tờ lưu trên CIF, tài khoản thanh toán VND đang hoạt động kèm chi nhánh mở. */
  coreLookup(idNo: string) {
    const c = this.company(idNo);
    if (!c) return null;
    const opened = this.openedCif.get(c.taxCode);
    const cif = c.cif ?? opened?.cif;
    if (!cif) return { found: false as const, taxCode: c.taxCode, name: c.name };
    return {
      found: true as const,
      cif,
      taxCode: c.taxCode,
      name: c.name,
      docs: c.coreDocs ?? { dkkd: false, cccd: false },
      accounts: c.accounts ?? opened?.accounts ?? [],
      existingCif12m: !!c.risk?.existingCif12m,
    };
  }

  /** CSDL quốc gia về đăng ký doanh nghiệp. */
  csdl(taxCode: string) {
    const c = this.company(taxCode);
    if (!c) return null;
    const r = { ...(c.risk ?? {}), ...(this.riskOverride.get(c.taxCode) ?? {}) };
    return {
      taxCode: c.taxCode, name: c.name, nameEn: c.nameEn, bizType: c.bizType, address: c.address, vsic: c.vsic, mcc: c.mcc,
      rep: { name: c.rep.name, title: c.rep.title, idNo: c.rep.idNo }, ageMonths: r.ageMonths ?? 24, status: r.taxStatus ?? 'ACTIVE',
    };
  }

  /** CIC, blacklist VietinBank, SIMO, MATCH/VMSS. */
  risk(taxCode: string): RiskFacts {
    const c = this.company(taxCode);
    const base = { ...(c?.risk ?? {}), ...(this.riskOverride.get(c?.taxCode ?? taxCode) ?? {}) };
    return {
      vbl: base.vbl, simo: base.simo, cicGroup: base.cicGroup ?? 1, cardBlacklist: base.cardBlacklist, nmi: base.nmi ?? 0.12,
      ageMonths: base.ageMonths ?? 24, addrDup: base.addrDup ?? 0, existingCif12m: !!base.existingCif12m,
    };
  }

  /**
   * OCR giấy tờ. Bản giả lập đọc từ fixture theo MST; `simulate` cho phép mô phỏng ảnh mờ, CCCD hết hạn, sai người.
   */
  ocr(type: 'DKKD' | 'CCCD', taxCode: string, simulate: Record<string, any> = {}) {
    const c = this.company(taxCode);
    const confidence = simulate.confidence ?? 0.97;
    if (type === 'DKKD') {
      return { confidence, fields: { taxCode, name: c?.name, address: c?.address, repName: c?.rep.name, ...simulate.fields } };
    }
    return { confidence, fields: { name: c?.rep.name, idNo: c?.rep.idNo, dob: c?.rep.dob, expiry: c?.rep.idExpiry, ...simulate.fields } };
  }

  /** Gửi đơn tới NCC, đối tác loa: trả mã đơn đối tác. */
  sendPartnerOrder(order: PartnerOrder) {
    this.partnerCalls.push(order);
    return { vendorRef: `${order.kind === 'LD' ? 'NCC' : 'DT'}-${++this.refSeq}` };
  }

  deliver(kind: string, target: string | null | undefined, payload: unknown, at: string) {
    this.sent.push({ kind, target, payload, at });
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
