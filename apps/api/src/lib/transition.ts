import { AppError, canTransition, type Actor, type Machine } from '@map/core';
import { audit, updateVersioned } from './store.js';
import type { Deps } from './deps.js';

const DENY_AUDIT = new Set(['MSG-M41', 'MSG-M42']);

/**
 * Kiểm tra và chuyển trạng thái trong transaction hiện tại. Lần bị chặn bởi M41, M42 được ghi audit outcome DENIED
 * (ghi sau khi transaction rollback, xem `withDeniedAudit`).
 */
export function step<S extends string, E extends string, T extends { id: string; version: number }>(
  d: Deps,
  o: {
    machine: Machine<S, E, T>;
    table: string;
    entityType: string;
    entity: T;
    event: E;
    actor: Actor;
    input?: any;
    /** Cột cần ghi theo trạng thái đích. */
    columns: (to: S) => Record<string, unknown>;
    action?: string;
    note?: string | null;
    customerNote?: string | null;
    before?: unknown;
    after?: unknown;
  },
): { to: S; version: number } {
  const r = canTransition(o.machine, o.event, { entity: o.entity, actor: o.actor, input: o.input });
  if (!r.ok) {
    if (r.fail.msgCode && DENY_AUDIT.has(r.fail.msgCode)) (r.error as any).denied = { entityType: o.entityType, entityId: o.entity.id, action: o.action ?? o.event };
    throw r.error;
  }
  const from = o.machine.stateOf(o.entity);
  const version = updateVersioned(d.db, o.table, o.entity.id, o.entity.version, o.columns(r.to));
  audit(d, {
    actor: o.actor, action: o.action ?? o.event, entityType: o.entityType, entityId: o.entity.id, from, to: r.to,
    note: o.note ?? null, customerNote: o.customerNote ?? null, before: o.before, after: o.after,
  });
  return { to: r.to, version };
}

/** Chạy transaction; nếu bị chặn bởi guard M41, M42 thì ghi audit DENIED rồi ném lỗi. Trạng thái, version không đổi. */
export function withDeniedAudit<T>(d: Deps, actor: Actor, fn: () => T): T {
  try {
    return d.db.transaction(fn).immediate();
  } catch (e) {
    if (e instanceof AppError && (e as any).denied) {
      const x = (e as any).denied;
      audit(d, { actor, action: x.action, entityType: x.entityType, entityId: x.entityId, outcome: 'DENIED', note: `${e.msgCode}: ${e.message}` });
    }
    throw e;
  }
}
