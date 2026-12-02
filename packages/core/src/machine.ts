/**
 * Engine chuyển trạng thái dùng chung cho 5 máy: hồ sơ onboarding, YC, thiết bị (GL, LD, KL), cảnh báo CB.
 * Thứ tự kiểm tra (CR-HG4-G09b mục 5): vai trò -> trạng thái -> điều kiện trạng thái (pre) -> dữ liệu (validate).
 * `allowedActions` là nguồn duy nhất cho nút trên giao diện.
 */
import { AppError } from './errors.js';
import { msg } from './messages.js';
import type { Actor, Role } from './types.js';

export interface GuardFail {
  status: 403 | 404 | 409 | 422;
  code?: string;
  msgCode?: string;
  params?: Record<string, string | number>;
  message?: string;
}

export interface Ctx<T, I = any> {
  entity: T;
  actor: Actor;
  input?: I;
}

export interface Transition<S extends string, E extends string, T> {
  from: S[];
  event: E;
  roles: Role[];
  /** Điều kiện theo trạng thái bản ghi, dùng cả cho allowedActions. */
  pre?: (c: Ctx<T>) => GuardFail | null;
  /** Điều kiện theo dữ liệu nhập, chỉ kiểm khi thực hiện. */
  validate?: (c: Ctx<T>) => GuardFail | null;
  to: S | ((c: Ctx<T>) => S);
}

export interface Machine<S extends string, E extends string, T> {
  name: string;
  stateOf: (e: T) => S;
  transitions: Transition<S, E, T>[];
}

export type CanResult<S extends string, E extends string, T> =
  | { ok: true; to: S; transition: Transition<S, E, T> }
  | { ok: false; error: AppError; fail: GuardFail };

export const fail = (status: GuardFail['status'], msgCode?: string, params?: Record<string, string | number>, message?: string): GuardFail => ({
  status,
  msgCode,
  params,
  message,
});
export const ruleFail = (msgCode: string, params?: Record<string, string | number>) => fail(422, msgCode, params);
export const stepFail = (message = 'Thao tác không đúng bước xử lý hiện tại.') => ({ status: 409 as const, code: 'INVALID_TRANSITION', message });

export function toAppError(f: GuardFail): AppError {
  const code =
    f.code ?? (f.status === 403 ? 'FORBIDDEN' : f.status === 404 ? 'NOT_FOUND' : f.status === 409 ? 'INVALID_TRANSITION' : 'RULE_VIOLATION');
  const message = f.message ?? (f.msgCode ? msg(f.msgCode, f.params) : 'Thao tác không hợp lệ.');
  return new AppError(f.status, code, message, f.msgCode);
}

export function canTransition<S extends string, E extends string, T>(
  m: Machine<S, E, T>,
  event: E,
  ctx: Ctx<T>,
  opts: { skipValidate?: boolean } = {},
): CanResult<S, E, T> {
  const state = m.stateOf(ctx.entity);
  const all = m.transitions.filter((t) => t.event === event);
  const err = (f: GuardFail) => ({ ok: false as const, error: toAppError(f), fail: f });
  if (!all.length) return err({ status: 409, code: 'INVALID_TRANSITION', message: `Sự kiện ${event} không thuộc máy ${m.name}.` });
  if (!all.some((t) => t.roles.includes(ctx.actor.role)))
    return err({ status: 403, code: 'FORBIDDEN', message: 'Vai trò của bạn không được thực hiện thao tác này.' });
  const byState = all.filter((t) => t.from.includes(state));
  if (!byState.length)
    return err({ status: 409, code: 'INVALID_TRANSITION', message: `Không thực hiện được ${event} khi hồ sơ ở trạng thái ${state}.` });
  const cand = byState.filter((t) => t.roles.includes(ctx.actor.role));
  if (!cand.length) return err({ status: 403, code: 'FORBIDDEN', message: 'Vai trò của bạn không xử lý bước này.' });
  let last: GuardFail | null = null;
  for (const t of cand) {
    const p = t.pre?.(ctx);
    if (p) {
      last = p;
      continue;
    }
    if (!opts.skipValidate) {
      const v = t.validate?.(ctx);
      if (v) return err(v);
    }
    const to = typeof t.to === 'function' ? t.to(ctx) : t.to;
    return { ok: true, to, transition: t };
  }
  return err(last!);
}

export function allowedActions<S extends string, E extends string, T>(m: Machine<S, E, T>, entity: T, actor: Actor): E[] {
  const out = new Set<E>();
  for (const t of m.transitions) {
    if (out.has(t.event)) continue;
    const r = canTransition(m, t.event, { entity, actor }, { skipValidate: true });
    if (r.ok) out.add(t.event);
  }
  return [...out];
}
