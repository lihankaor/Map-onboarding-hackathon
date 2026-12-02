/**
 * Lịch làm việc (G-08): thứ Hai đến thứ Sáu, 08:00 đến 12:00 và 13:00 đến 17:00, giờ Việt Nam (UTC+7).
 * Ngày lễ là cấu hình. 1 ngày làm việc = 8 giờ làm việc.
 */
import type { Lane } from './types.js';

const TZ_OFFSET_MS = 7 * 3_600_000;
const BLOCKS: Array<[number, number]> = [
  [8 * 60, 12 * 60],
  [13 * 60, 17 * 60],
];

export interface WorkingCalendar {
  holidays: Set<string>; // 'yyyy-MM-dd' theo giờ Việt Nam
}

export const defaultCalendar = (holidays: string[] = []): WorkingCalendar => ({ holidays: new Set(holidays) });

/** Đổi sang "giờ địa phương giả" (Date UTC mang giá trị giờ VN) để tính toán. */
const toLocal = (d: Date) => new Date(d.getTime() + TZ_OFFSET_MS);
const fromLocal = (d: Date) => new Date(d.getTime() - TZ_OFFSET_MS);
const ymd = (l: Date) => l.toISOString().slice(0, 10);

export function isWorkingDay(local: Date, cal: WorkingCalendar) {
  const wd = local.getUTCDay();
  return wd >= 1 && wd <= 5 && !cal.holidays.has(ymd(local));
}

export function isWorkingTime(at: Date, cal: WorkingCalendar = defaultCalendar()) {
  const l = toLocal(at);
  if (!isWorkingDay(l, cal)) return false;
  const m = l.getUTCHours() * 60 + l.getUTCMinutes();
  return BLOCKS.some(([a, b]) => m >= a && m < b);
}

/** Cộng số phút làm việc vào thời điểm `from`. */
export function addWorkingMinutes(from: Date, minutes: number, cal: WorkingCalendar = defaultCalendar()): Date {
  let l = toLocal(from);
  let left = minutes;
  for (let guard = 0; guard < 10_000; guard++) {
    if (!isWorkingDay(l, cal)) {
      l = startOfNextDay(l);
      continue;
    }
    let m = l.getUTCHours() * 60 + l.getUTCMinutes() + l.getUTCSeconds() / 60;
    for (const [a, b] of BLOCKS) {
      if (m >= b) continue;
      const start = Math.max(m, a);
      const cap = b - start;
      if (left <= cap) return fromLocal(atMinute(l, start + left));
      left -= cap;
      m = b;
    }
    l = startOfNextDay(l);
  }
  throw new Error('addWorkingMinutes: vượt giới hạn vòng lặp');
}

export const addWorkingHours = (from: Date, h: number, cal?: WorkingCalendar) => addWorkingMinutes(from, h * 60, cal);
export const addWorkingDays = (from: Date, d: number, cal?: WorkingCalendar) => addWorkingMinutes(from, d * 8 * 60, cal);

function atMinute(l: Date, minute: number) {
  const d = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()));
  return new Date(d.getTime() + minute * 60_000);
}
function startOfNextDay(l: Date) {
  return new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate() + 1));
}

/** SLA hồ sơ theo làn (SRS 9.3 mục 8): Xanh 1 giờ, Vàng 2 giờ, Đỏ 1 ngày làm việc. */
export const LANE_SLA_MINUTES: Record<Lane, number> = { X: 60, V: 120, D: 480 };
export const laneSlaDue = (from: Date, lane: Lane, cal?: WorkingCalendar) => addWorkingMinutes(from, LANE_SLA_MINUTES[lane], cal);

/** Thời gian dự kiến hiển thị MA (BR-27), không nêu tên làn. */
export const ETA_MA: Record<Lane, string> = { X: '≤ 1 giờ làm việc', V: '≤ 2 giờ làm việc', D: '≤ 1 ngày làm việc' };
export const ETA_MM: Record<Lane, string> = { X: 'Trong 1 giờ làm việc', V: 'Trong 2 giờ làm việc', D: 'Trong 1 ngày làm việc' };

/** Kiểm tra phương án báo có trên MA (G-08 bổ sung: ADVICE chỉ đi kèm, tự phục vụ chỉ ONE hoặc PER_STORE). */
export const SELF_SERVICE_ACC_MODES = ['ONE', 'PER_STORE'] as const;
