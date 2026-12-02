/** Đồng hồ trừu tượng: thay được khi demo (tua nhanh) và khi test. */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export class ManualClock implements Clock {
  private t: number;
  constructor(start: Date | string = '2026-12-01T02:00:00.000Z') {
    this.t = new Date(start).getTime();
  }
  now() {
    return new Date(this.t);
  }
  set(d: Date | string) {
    this.t = new Date(d).getTime();
  }
  advance(ms: number) {
    this.t += ms;
    return this.now();
  }
  advanceMinutes(m: number) {
    return this.advance(m * 60_000);
  }
  advanceHours(h: number) {
    return this.advance(h * 3_600_000);
  }
  advanceDays(d: number) {
    return this.advance(d * 86_400_000);
  }
}
