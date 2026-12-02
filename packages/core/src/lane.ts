/**
 * Chấm điểm, phân làn (SRS 3.2, BR-06 đến BR-09).
 * Tổng < 30 Xanh, 30..59 Vàng, >= 60 Đỏ. Chỉ QR không vào Đỏ (BR-07).
 * Blacklist thẻ, MATCH chỉ xét khi có POS hoặc Ecom (BR-09).
 */
import { hasCard, LANE_RANK, type Lane, type Svc } from './types.js';

export type CriterionKey =
  | 'vbl' | 'simo' | 'bad' | 'no2' | 'bl' | 'nmiH' | 'nmiM' | 'mcc' | 'mismatch'
  | 'fee' | 'lic' | 'young' | 'addr' | 'web' | 'cif' | 'gps';

/** [tên, điểm chỉ QR, điểm có thẻ]; null = không xét. */
export const LANE_WEIGHTS: Record<CriterionKey, [string, number | null, number]> = {
  vbl: ['Thuộc blacklist VietinBank', 40, 60],
  simo: ['Thuộc danh sách SIMO của NHNN', 40, 60],
  bad: ['Nợ xấu, CIC nhóm 3 trở lên', 30, 60],
  no2: ['Nợ cần chú ý, CIC nhóm 2', 30, 30],
  bl: ['Thuộc blacklist thẻ (MATCH, VMSS)', null, 60],
  nmiH: ['Điểm MATCH New Merchant Insights từ 0,7', null, 30],
  nmiM: ['Điểm MATCH New Merchant Insights từ 0,35 đến dưới 0,7', null, 15],
  mcc: ['MCC thuộc danh sách MCC rủi ro', 30, 30],
  mismatch: ['MCC khác ngành nghề VSIC trên ĐKKD', 30, 30],
  fee: ['Phí áp dụng thấp hơn khung chi nhánh', 30, 30],
  lic: ['Ngành có điều kiện, chưa có giấy phép con', 30, 30],
  young: ['Doanh nghiệp thành lập dưới 6 tháng', 10, 15],
  addr: ['Địa chỉ kinh doanh trùng từ 3 merchant', 15, 15],
  web: ['Website Ecom chưa được RM rà soát', null, 20],
  cif: ['Khách hàng hiện hữu, CIF và doanh nghiệp hoạt động từ 12 tháng', -10, -10],
  gps: ['Ảnh điểm bán có GPS khớp địa chỉ', -5, -5],
};

export const LANE_THRESHOLD = { V: 30, D: 60 } as const;

/** Kết quả tra cứu rủi ro (core, CIC, blacklist, SIMO, MATCH). */
export interface RiskFacts {
  vbl?: string | boolean; // blacklist VietinBank
  simo?: string | boolean;
  cicGroup?: number; // 1..5
  cardBlacklist?: string | boolean; // MATCH, VMSS
  nmi?: number; // MATCH New Merchant Insights
  ageMonths?: number; // tuổi doanh nghiệp
  addrDup?: number; // số merchant trùng địa chỉ
  existingCif12m?: boolean;
}

export interface LaneInput {
  svc: Partial<Svc>;
  risk: RiskFacts;
  mcc: string;
  riskyMcc: boolean;
  mismatch?: boolean;
  feeLow?: boolean;
  licMissing?: boolean;
  webUnreviewed?: boolean;
  gpsOk?: boolean;
}

export interface ScoreItem {
  key: CriterionKey;
  label: string;
  points: number;
  detail?: string;
}

export interface LaneResult {
  lane: Lane;
  score: number;
  items: ScoreItem[];
  card: boolean;
  capped: boolean; // chỉ QR, điểm >= 60 xếp Vàng (BR-07)
}

export function laneFromScore(score: number, card: boolean): { lane: Lane; capped: boolean } {
  let lane: Lane = score >= LANE_THRESHOLD.D ? 'D' : score >= LANE_THRESHOLD.V ? 'V' : 'X';
  let capped = false;
  if (lane === 'D' && !card) {
    lane = 'V';
    capped = true;
  }
  return { lane, capped };
}

export function scoreLane(input: LaneInput): LaneResult {
  const card = hasCard(input.svc);
  const col = card ? 2 : 1;
  const items: ScoreItem[] = [];
  const add = (key: CriterionKey, detail?: string) => {
    const w = LANE_WEIGHTS[key];
    const p = w[col];
    if (p == null) return;
    items.push({ key, label: w[0], points: p, detail });
  };
  const r = input.risk;
  if (r.vbl) add('vbl', typeof r.vbl === 'string' ? r.vbl : undefined);
  if (r.simo) add('simo', typeof r.simo === 'string' ? r.simo : undefined);
  const g = r.cicGroup ?? 1;
  if (g >= 3) add('bad', `CIC nhóm ${g}`);
  else if (g === 2) add('no2');
  if (card) {
    if (r.cardBlacklist) add('bl', typeof r.cardBlacklist === 'string' ? r.cardBlacklist : undefined);
    const nmi = r.nmi ?? 0;
    if (nmi >= 0.7) add('nmiH', String(nmi));
    else if (nmi >= 0.35) add('nmiM', String(nmi));
  }
  if (input.riskyMcc) add('mcc', `MCC ${input.mcc}`);
  if (input.mismatch) add('mismatch');
  if (input.feeLow) add('fee');
  if (input.licMissing) add('lic');
  if ((r.ageMonths ?? 24) < 6) add('young', `${r.ageMonths} tháng`);
  if ((r.addrDup ?? 0) >= 3) add('addr', `${r.addrDup} merchant`);
  if (input.svc.ecom && input.webUnreviewed) add('web');
  if (r.existingCif12m) add('cif');
  if (input.gpsOk) add('gps');
  const score = items.reduce((a, x) => a + x.points, 0);
  const { lane, capped } = laneFromScore(score, card);
  return { lane, score, items, card, capped };
}

export const maxLane = (a: Lane, b: Lane): Lane => (LANE_RANK[a] >= LANE_RANK[b] ? a : b);
export const laneUp = (before: Lane, after: Lane) => LANE_RANK[after] > LANE_RANK[before];

/** Điểm danh nghĩa của sự kiện giám sát (G-14). */
export const EVENT_POINTS: Record<string, number> = {
  CCCD_EXPIRED: 30,
  REP_CHANGED: 30,
  TAX_SUSPENDED: 60,
  BLACKLIST: 60,
  SIMO: 60,
  CIC_BAD: 60,
  PERIODIC: 0,
};
export const EVENT_TITLES: Record<string, string> = {
  CCCD_EXPIRED: 'CCCD người đại diện hết hạn',
  REP_CHANGED: 'CSDL ĐKDN thay đổi người đại diện',
  TAX_SUSPENDED: 'MST tạm ngừng hoạt động',
  BLACKLIST: 'Bị thêm vào blacklist VietinBank',
  SIMO: 'Bị thêm vào danh sách SIMO',
  CIC_BAD: 'Nhóm nợ CIC chuyển nhóm 3',
  PERIODIC: 'Đến kỳ rà soát định kỳ',
};
