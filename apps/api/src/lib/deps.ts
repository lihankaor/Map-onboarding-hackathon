import type { Clock, WorkingCalendar } from '@map/core';
import type { DB } from '../db/index.js';
import type { Sim } from '../sim/index.js';

export interface Config {
  tokenSecret: string;
  callbackSecret: string; // HMAC callback eFast, iPay, NCC, đối tác loa
  /** Thời gian chờ hệ thống ngoài (ms). NFR-01: 30 giây; G-13: AIO 12 s (tới 25 s), loa 10 s (tới 20 s). */
  timeouts: { lookup: number; aio: number; aioMax: number; speaker: number; speakerMax: number };
  signTtlMinutes: number; // ký eFast 15 phút
  otpTtlMinutes: number;
  mcpConfirmTtlMinutes: number;
  /** UC-MA-12: yêu cầu thay đổi thông tin trên MA đang phát triển (MSG-R11). */
  maChangeInfoEnabled: boolean;
  /** Bật API giả lập /api/sim (chỉ môi trường demo). */
  simApi: boolean;
  /** Bản trải nghiệm theo mockup: cán bộ mẫu thấy mọi chi nhánh, kho máy dùng chung, trùng hồ sơ chỉ cảnh báo. */
  demo: boolean;
}

export const defaultConfig = (over: Partial<Config> = {}): Config => ({
  tokenSecret: process.env.MAP_TOKEN_SECRET ?? 'dev-token-secret',
  callbackSecret: process.env.MAP_CALLBACK_SECRET ?? 'dev-callback-secret',
  timeouts: { lookup: 30_000, aio: 12_000, aioMax: 25_000, speaker: 10_000, speakerMax: 20_000 },
  signTtlMinutes: 15,
  otpTtlMinutes: 5,
  mcpConfirmTtlMinutes: 10,
  maChangeInfoEnabled: false,
  simApi: true,
  demo: false,
  ...over,
});

export interface Deps {
  db: DB;
  clock: Clock;
  cal: WorkingCalendar;
  sim: Sim;
  config: Config;
}

export const nowIso = (d: Deps) => d.clock.now().toISOString();
