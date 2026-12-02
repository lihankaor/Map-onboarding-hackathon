/**
 * Hạ tầng ghi: transaction, mã nghiệp vụ tuần tự, khóa lạc quan, nhật ký, outbox.
 * Quy ước mỗi lệnh nghiệp vụ: đọc kèm version -> canTransition -> UPDATE ... WHERE version = ? (0 dòng: 409 CONFLICT)
 * -> ghi audit_log và outbox -> commit. Không gọi hệ thống ngoài trong transaction.
 */
import { randomUUID } from 'node:crypto';
import { conflict, type Actor } from '@map/core';
import type { DB } from '../db/index.js';
import { js } from '../db/index.js';
import type { Deps } from './deps.js';

export const uid = (p = '') => p + randomUUID().replace(/-/g, '').slice(0, 16);

export function tx<T>(d: Deps, fn: () => T): T {
  return d.db.transaction(fn).immediate();
}

const SEQ_START: Record<string, number> = { HS: 2600, YC: 2600, GL: 1000, LD: 1000, KL: 1000, CB: 1000, MID: 2600, TID: 60013000, VAC: 1000, CONTRACT: 2600 };

export function nextSeq(db: DB, name: string): number {
  const row = db.prepare('SELECT value FROM sequences WHERE name = ?').get(name) as { value: number } | undefined;
  const v = (row?.value ?? SEQ_START[name] ?? 1000) + 1;
  db.prepare('INSERT INTO sequences (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value').run(name, v);
  return v;
}

/** Mã nghiệp vụ: HSnnnn, YCnnnn, GLnnnn, LDnnnn, KLnnnn, CBnnnn; MID "MC" + 8 số; TID 8 số; VAC; số hợp đồng MAP-yyyy-nnnnnnn. */
export const codes = {
  hs: (db: DB) => `HS${nextSeq(db, 'HS')}`,
  yc: (db: DB) => `YC${nextSeq(db, 'YC')}`,
  install: (db: DB, kind: 'GL' | 'LD' | 'KL') => `${kind}${nextSeq(db, kind)}`,
  cb: (db: DB) => `CB${nextSeq(db, 'CB')}`,
  mid: (db: DB) => `MC${String(nextSeq(db, 'MID')).padStart(8, '0')}`,
  /** TID theo serial như mockup ('6' + 7 số cuối); trùng thì lấy số tuần tự. */
  tid: (db: DB, serial?: string) => {
    const t = serial ? `6${serial.replace(/\D/g, '').slice(-7).padStart(7, '0')}` : '';
    if (t && !db.prepare('SELECT 1 FROM terminals WHERE tid = ?').get(t)) return t;
    return String(nextSeq(db, 'TID')).padStart(8, '0');
  },
  vac: (db: DB) => `9688${String(nextSeq(db, 'VAC')).padStart(8, '0')}`,
  contract: (db: DB, year: number) => `MAP-${year}-${String(nextSeq(db, 'CONTRACT')).padStart(7, '0')}`,
};

/** UPDATE có khóa lạc quan. Trả version mới. */
export function updateVersioned(db: DB, table: string, id: string, version: number, patch: Record<string, unknown>, idCol = 'id'): number {
  const cols = Object.keys(patch);
  const set = cols.map((c) => `${c} = @${c}`).join(', ');
  const params: Record<string, unknown> = { __id: id, __v: version };
  for (const c of cols) {
    const v = patch[c];
    params[c] = typeof v === 'boolean' ? (v ? 1 : 0) : v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
  }
  const r = db.prepare(`UPDATE ${table} SET ${set}${cols.length ? ', ' : ''}version = version + 1 WHERE ${idCol} = @__id AND version = @__v`).run(params);
  if (r.changes === 0) throw conflict();
  return version + 1;
}

export interface AuditEntry {
  actor: Actor;
  action: string;
  entityType: string;
  entityId: string;
  outcome?: 'OK' | 'DENIED';
  from?: string | null;
  to?: string | null;
  note?: string | null;
  /** Nội dung hiển thị cho khách hàng trên MA; bỏ trống thì là nội bộ (BR-26). */
  customerNote?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

export function audit(d: Deps, e: AuditEntry) {
  d.db
    .prepare(
      `INSERT INTO audit_log (at, actor_id, actor_name, actor_role, action, entity_type, entity_id, outcome, from_state, to_state, note, customer_note, before_json, after_json, ip)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      d.clock.now().toISOString(), e.actor.id, e.actor.name, e.actor.role, e.action, e.entityType, e.entityId, e.outcome ?? 'OK',
      e.from ?? null, e.to ?? null, e.note ?? null, e.customerNote ?? null, js(e.before), js(e.after), e.ip ?? null,
    );
}

/** Ghi việc gửi ra ngoài cùng transaction; worker outbox gửi sau, thử lại có giới hạn. */
export function enqueue(d: Deps, kind: string, target: string | null | undefined, payload: unknown) {
  const now = d.clock.now().toISOString();
  d.db.prepare('INSERT INTO outbox (kind, target, payload, next_at, created_at) VALUES (?,?,?,?,?)').run(kind, target ?? null, JSON.stringify(payload), now, now);
}

export function history(d: Deps, entityType: string, entityId: string, forCustomer = false) {
  const rows = d.db
    .prepare('SELECT * FROM audit_log WHERE entity_type = ? AND entity_id = ? AND outcome = \'OK\' ORDER BY id')
    .all(entityType, entityId) as any[];
  if (forCustomer)
    return rows.filter((r) => r.customer_note).map((r) => ({ at: r.at, by: r.actor_role === 'MA_ADMIN' || r.actor_role === 'MA_STAFF' ? 'Bạn' : 'VietinBank', text: r.customer_note }));
  return rows.map((r) => ({ at: r.at, by: r.actor_name, role: r.actor_role, action: r.action, from: r.from_state, to: r.to_state, note: r.note }));
}
