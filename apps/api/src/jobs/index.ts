/**
 * Lịch chạy nền: scanDaily (02:00 giờ Việt Nam), slaTick (mỗi phút), rsExpire, outbox worker (gồm gửi đơn NCC, đối tác).
 * Khóa job bằng bảng job_lock để nhiều tiến trình không chạy trùng.
 */
import { SYSTEM_ACTOR } from '@map/core';
import { nowIso, type Deps } from '../lib/deps.js';
import { audit } from '../lib/store.js';
import { expireSupplements, getScanConfig, runScan } from '../services/monitoringService.js';
import { sendPartnerOrder } from '../services/deviceService.js';
import { scanFindings } from '../ui/commands.js';

const OWNER = `pid-${process.pid}`;

export function withLock<T>(d: Deps, name: string, ttlMs: number, fn: () => T): T | null {
  const now = d.clock.now();
  const until = new Date(now.getTime() + ttlMs).toISOString();
  const got = d.db
    .prepare(
      `INSERT INTO job_lock (name, owner, locked_until) VALUES (?,?,?)
       ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, locked_until = excluded.locked_until WHERE job_lock.locked_until < ?`,
    )
    .run(name, OWNER, until, now.toISOString());
  if (!got.changes) return null;
  try {
    return fn();
  } finally {
    d.db.prepare('UPDATE job_lock SET locked_until = ? WHERE name = ? AND owner = ?').run(now.toISOString(), name, OWNER);
  }
}

/** Đánh dấu quá SLA: hồ sơ đang chờ VietinBank và yêu cầu giao lắp GL. */
export function slaTick(d: Deps) {
  const now = nowIso(d);
  const a = d.db
    .prepare("UPDATE applications SET sla_breached = 1 WHERE sla_breached = 0 AND sla_due IS NOT NULL AND sla_due < ? AND status IN ('cho_rm','cho_vtb','cho_ksv','cho_tsc')")
    .run(now);
  const g = d.db.prepare("UPDATE install_requests SET sla_breached = 1 WHERE sla_breached = 0 AND sla_due IS NOT NULL AND sla_due < ? AND status != 'xong'").run(now);
  return { applications: a.changes, installs: g.changes };
}

export function scanDailyIfDue(d: Deps) {
  const c = getScanConfig(d);
  if (c.nextRun && c.nextRun > nowIso(d)) return null;
  const r = runScan(d, SYSTEM_ACTOR);
  if (d.config.demo) scanFindings(d);
  audit(d, { actor: SYSTEM_ACTOR, action: 'SCAN_RUN', entityType: 'SCAN_CONFIG', entityId: '1', note: r.message });
  return r;
}

const MAX_ATTEMPTS = 5;

/** Gửi outbox ngoài transaction nghiệp vụ. Đơn NCC, đối tác dùng thời gian chờ G-13. */
export async function outboxWorker(d: Deps, limit = 50) {
  const rows = d.db.prepare("SELECT * FROM outbox WHERE status = 'PENDING' AND next_at <= ? ORDER BY id LIMIT ?").all(nowIso(d), limit) as any[];
  let sent = 0;
  let failed = 0;
  for (const r of rows) {
    const payload = JSON.parse(r.payload);
    try {
      if (r.kind === 'PARTNER_AIO' || r.kind === 'PARTNER_SPEAKER') {
        const res = await sendPartnerOrder(d, payload.code);
        if (!res.ok) throw new Error(JSON.stringify(res.error));
      } else d.sim.deliver(r.kind, r.target, payload, nowIso(d));
      d.db.prepare("UPDATE outbox SET status = 'SENT', attempts = attempts + 1, sent_at = ? WHERE id = ?").run(nowIso(d), r.id);
      sent++;
    } catch (e) {
      const attempts = r.attempts + 1;
      // Đơn đối tác đã tự thử lại trong giới hạn G-13: dừng, RM gửi lại thủ công.
      const final = attempts >= MAX_ATTEMPTS || r.kind.startsWith('PARTNER_');
      const next = new Date(d.clock.now().getTime() + 60_000 * 2 ** attempts).toISOString();
      d.db.prepare('UPDATE outbox SET status = ?, attempts = ?, last_error = ?, next_at = ? WHERE id = ?').run(final ? 'FAILED' : 'PENDING', attempts, String((e as Error).message ?? e), next, r.id);
      failed++;
    }
  }
  return { sent, failed };
}

export async function runJobsOnce(d: Deps) {
  const sla = withLock(d, 'slaTick', 55_000, () => slaTick(d));
  const rs = withLock(d, 'rsExpire', 55_000, () => expireSupplements(d));
  const scan = withLock(d, 'scanDaily', 300_000, () => scanDailyIfDue(d));
  const outbox = await outboxWorker(d);
  return { sla, rs, scan, outbox };
}

export function startScheduler(d: Deps, everyMs = 60_000) {
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runJobsOnce(d);
    } catch (e) {
      console.error('[jobs]', e);
    } finally {
      busy = false;
    }
  }, everyMs);
  t.unref();
  return () => clearInterval(t);
}
