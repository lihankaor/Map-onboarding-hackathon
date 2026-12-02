/**
 * Biểu phí thẻ và đánh giá hiệu quả POS (SRS 9.2, UC-MM-02 bước 3).
 * G-05: thiếu số liệu tỷ trọng thẻ theo MCC thì chia đều 1/14 cho 14 loại thẻ.
 */
export const CARDS = [
  'A.1. Thẻ Visa On Us', 'A.2. Thẻ Visa Not On Us phát hành tại Việt Nam', 'A.3. Thẻ Visa Not On Us phát hành tại nước ngoài',
  'B.1. Thẻ Master On Us', 'B.2. Thẻ Master Not On Us phát hành tại Việt Nam', 'B.3. Thẻ Master Not On Us phát hành tại nước ngoài',
  'C.1. Thẻ JCB On Us', 'C.2. Thẻ JCB Not On Us phát hành tại Việt Nam', 'C.3. Thẻ JCB Not On Us phát hành tại nước ngoài',
  'D.1. Thẻ E-Partner', 'D.2. Thẻ ATM của NH khác', 'E.1. Thẻ Amex', 'F.1. Thẻ CUP', 'G.1. Thẻ Diners Club',
] as const;
export const CARD_BASE = [2, 2, 3.5, 2, 2, 3.5, 2, 2, 2, 0.5, 0.5, 2.7, 2.2, 3];
export const FEE_OUT = [1.77, 1.77, 3, 1.9, 1.9, 3.32, 1.53, 1.53, 1.53, 0.25, 0.25, 1.68, 1.2, 2.45];
export const MCC_ADJ: Record<string, number> = {
  '5411': -0.4, '5812': -0.2, '5814': -0.2, '5912': -0.3, '5651': 0, '5813': 0.2, '5944': 0.3,
  '5732': -0.1, '6513': 0.2, '4722': 0.3, '7011': 0.2, '5967': 0.5,
};
const isDomestic = (i: number) => i === 9 || i === 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

export interface CardFee { card: string; rate: number; min: number; max: number; domestic: boolean }

/** Mức mặc định và khung chi nhánh theo MCC, kênh POS hoặc Ecom. */
export function cardFees(mcc: string, channel: 'pos' | 'ecom' = 'pos'): CardFee[] {
  const adj = MCC_ADJ[mcc] ?? 0;
  const ec = channel === 'ecom' ? 0.3 : 0;
  return CARDS.map((card, i) => {
    const dom = isDomestic(i);
    const rate = r2(CARD_BASE[i] + (dom ? adj / 2 + (channel === 'ecom' ? 0.1 : 0) : adj + ec));
    return { card, rate, min: r2(rate - (dom ? 0.1 : 0.3)), max: r2(rate + (dom ? 0.2 : 0.5)), domestic: dom };
  });
}

export interface FeeCheck { feeLow: boolean; overMax: Array<{ card: string; max: number }> }

/** So sánh mức phí khai báo với khung: vượt tối đa bị chặn (MSG-M19), thấp hơn tối thiểu thì cộng tiêu chí `fee`. */
export function checkFees(mcc: string, rates: Record<string, number> | undefined, channel: 'pos' | 'ecom' = 'pos'): FeeCheck {
  const out: FeeCheck = { feeLow: false, overMax: [] };
  if (!rates) return out;
  for (const f of cardFees(mcc, channel)) {
    const v = rates[f.card];
    if (v == null) continue;
    if (v > f.max + 1e-9) out.overMax.push({ card: f.card, max: f.max });
    if (v < f.min - 1e-9) out.feeLow = true;
  }
  return out;
}

/** Lợi nhuận tăng thêm của POS mỗi tháng (VND). Tỷ trọng mặc định 1/14 mỗi loại thẻ (G-05). */
export function posEfficiency(opts: {
  mcc: string;
  monthlyCardRevenue: number;
  rates?: Record<string, number>;
  shares?: number[];
  devices?: number;
  deviceCostPerMonth?: number;
}) {
  const fees = cardFees(opts.mcc, 'pos');
  const shares = opts.shares && opts.shares.length === 14 ? opts.shares : Array(14).fill(1 / 14);
  let revenue = 0;
  let cost = 0;
  fees.forEach((f, i) => {
    const rate = opts.rates?.[f.card] ?? f.rate;
    const v = opts.monthlyCardRevenue * shares[i];
    revenue += (v * rate) / 100;
    cost += (v * FEE_OUT[i]) / 100;
  });
  cost += (opts.devices ?? 0) * (opts.deviceCostPerMonth ?? 250_000);
  return { revenue: Math.round(revenue), cost: Math.round(cost), profit: Math.round(revenue - cost), sharesDefaulted: !opts.shares };
}
