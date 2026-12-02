/** Trạng thái dùng chung nhỏ của giao diện: yêu cầu ký, liên kết eFast, đăng ký trên eFast, biểu phí khai thêm. */
import { j } from '../db/index.js';
import { nowIso, type Deps } from '../lib/deps.js';

export function kvGet<T = any>(d: Deps, key: string): T | null {
  const r = d.db.prepare('SELECT value FROM ui_kv WHERE key = ?').get(key) as any;
  return r ? j<T>(r.value) : null;
}

export function kvSet(d: Deps, key: string, value: unknown) {
  if (value == null) {
    d.db.prepare('DELETE FROM ui_kv WHERE key = ?').run(key);
    return;
  }
  d.db
    .prepare('INSERT INTO ui_kv (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, JSON.stringify(value), nowIso(d));
}
