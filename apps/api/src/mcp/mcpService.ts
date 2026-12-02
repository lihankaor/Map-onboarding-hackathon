/**
 * MCP nội bộ (S11): 17 tool cho trợ lý cán bộ. Tool đọc trả dữ liệu theo phạm vi cán bộ.
 * Tool ghi chạy hai bước: đề xuất (kiểm vai trò, trạng thái, guard M41, M42 ngay ở bước đề xuất, tạo pending_action)
 * rồi cán bộ xác nhận (xac_nhan_de_xuat). Đề xuất hết hạn sau mcpConfirmTtlMinutes; bản ghi đổi version thì 409.
 */
import {
  AppError, alertMachine, applicationMachine, canTransition, changeRequestMachine, forbidden, badRequest, notFound, posEfficiency,
  type Actor, type Role,
} from '@map/core';
import { js } from '../db/index.js';
import { loadApplication, loadByCode, loadMerchant, mapRow } from '../lib/repo.js';
import { audit, history, uid } from '../lib/store.js';
import { nowIso, type Deps } from '../lib/deps.js';
import * as approval from '../services/approvalService.js';
import { alertAction, listAlerts } from '../services/monitoringService.js';
import { listChangeRequests } from '../services/changeRequestService.js';
import { checkSerial } from '../services/deviceService.js';
import { crView, mmApplicationView, mmMerchantView, alertView, installView } from '../serializers/views.js';

const STAFF: Role[] = ['RM', 'GDV', 'BGD', 'KSV', 'TSC_RM', 'TSC_KSV', 'TSC_ADMIN'];

interface Tool {
  name: string;
  description: string;
  roles: Role[];
  write?: boolean;
  input: Record<string, string>;
  run: (d: Deps, actor: Actor, args: any) => any;
}

const kindOf = (code: string): approval.TargetKind => (String(code).toUpperCase().startsWith('YC') ? 'CHANGE_REQUEST' : 'APPLICATION');

function loadTarget(d: Deps, actor: Actor, code: string) {
  const kind = kindOf(code);
  const t = approval.targetOf(d, kind);
  return { kind, t, e: t.load(code, actor) };
}

/** Bước đề xuất: kiểm như thật (bỏ qua validate đầu vào), ghi DENIED nếu M41, M42. */
function precheck(d: Deps, actor: Actor, machine: any, entityType: string, entity: any, event: string, input: any) {
  const r = canTransition(machine, event, { entity, actor, input }, { skipValidate: true });
  if (!r.ok) {
    if (r.fail.msgCode === 'MSG-M41' || r.fail.msgCode === 'MSG-M42') {
      audit(d, { actor, action: `MCP_${event}`, entityType, entityId: entity.id, outcome: 'DENIED', note: `${r.fail.msgCode}: ${r.error.message}` });
    }
    throw r.error;
  }
  return r.to;
}

function propose(d: Deps, actor: Actor, tool: string, entityType: string, entity: any, action: string, payload: any, summary: string) {
  const id = uid('PA');
  const exp = new Date(d.clock.now().getTime() + d.config.mcpConfirmTtlMinutes * 60_000).toISOString();
  d.db.prepare(
    'INSERT INTO pending_actions (id, tool, actor_id, actor_role, entity_type, entity_code, action, payload, entity_version, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
  ).run(id, tool, actor.id, actor.role, entityType, entity.code, action, js(payload), entity.version, nowIso(d), exp);
  audit(d, { actor, action: 'MCP_PROPOSED', entityType, entityId: entity.id, note: `${tool}: ${summary}` });
  return { pendingActionId: id, expiresAt: exp, summary, confirmWith: { tool: 'xac_nhan_de_xuat', args: { id, decision: 'CONFIRM' } } };
}

const APPROVAL_ROLES: Role[] = ['KSV', 'TSC_KSV'];

export const TOOLS: Tool[] = [
  // ---- Đọc (11)
  { name: 'tra_cuu_ho_so', description: 'Xem chi tiết hồ sơ onboarding HSnnnn trong phạm vi của cán bộ.', roles: STAFF, input: { code: 'string' },
    run: (d, a, x) => mmApplicationView(d, loadApplication(d, x.code, a), a) },
  { name: 'danh_sach_ho_so_cho_xu_ly', description: 'Danh sách hồ sơ đang chờ vai trò của cán bộ xử lý.', roles: STAFF, input: {},
    run: (d, a) => (d.db.prepare("SELECT * FROM applications WHERE status NOT IN ('draft','active','tu_choi') ORDER BY created_at").all().map(mapRow) as any[])
      .filter((x) => ['TSC_RM', 'TSC_KSV', 'TSC_ADMIN'].includes(a.role) || x.branchCode === a.branch)
      .map((x) => ({ code: x.code, status: x.status, lane: x.lane, name: x.info?.name, actions: mmApplicationView(d, x, a).allowedActions }))
      .filter((x) => x.actions.length) },
  { name: 'tra_cuu_merchant', description: 'Xem merchant theo MID.', roles: STAFF, input: { mid: 'string' }, run: (d, a, x) => mmMerchantView(d, loadMerchant(d, x.mid, a)) },
  { name: 'tra_cuu_yeu_cau', description: 'Xem yêu cầu sau onboarding YCnnnn.', roles: STAFF, input: { code: 'string' },
    run: (d, a, x) => crView(d, loadByCode(d, 'change_requests', x.code, a, 'yêu cầu'), a) },
  { name: 'danh_sach_yeu_cau', description: 'Danh sách yêu cầu sau onboarding, lọc theo trạng thái.', roles: STAFF, input: { status: 'string?' },
    run: (d, a, x) => listChangeRequests(d, a, { status: x?.status }).map((r) => ({ code: r.code, type: r.type, title: r.title, state: r.state, lane: r.lane })) },
  { name: 'tra_cuu_giao_lap', description: 'Xem yêu cầu giao lắp GL, lắp đặt LD, kết nối loa KL.', roles: STAFF, input: { code: 'string' },
    run: (d, a, x) => installView(d, loadByCode(d, 'install_requests', x.code, a, 'yêu cầu'), a) },
  { name: 'danh_sach_canh_bao', description: 'Danh sách cảnh báo giám sát.', roles: STAFF, input: { status: 'string?' }, run: (d, a, x) => listAlerts(d, a, { status: x?.status }) },
  { name: 'tra_cuu_canh_bao', description: 'Xem cảnh báo CBnnnn.', roles: STAFF, input: { code: 'string' }, run: (d, a, x) => alertView(d, loadByCode(d, 'alerts', x.code, a, 'cảnh báo'), a) },
  { name: 'lich_su_ho_so', description: 'Lịch sử xử lý của hồ sơ hoặc yêu cầu.', roles: STAFF, input: { code: 'string' },
    run: (d, a, x) => { const { kind, e } = loadTarget(d, a, x.code); return history(d, kind, e.id, false); } },
  { name: 'kiem_tra_thiet_bi', description: 'Kiểm tra serial POS trong kho chi nhánh.', roles: ['RM', 'GDV'], input: { serial: 'string' },
    run: (d, a, x) => { const dev = checkSerial(d, x.serial, a.branch); return { serial: dev.serial, model: dev.model, status: dev.status, ready: true }; } },
  { name: 'tinh_hieu_qua_pos', description: 'Ước tính hiệu quả POS theo MCC, doanh số thẻ tháng, số máy.', roles: STAFF, input: { mcc: 'string', monthlyCardRevenue: 'number', devices: 'number?' },
    run: (_d, _a, x) => posEfficiency({ mcc: x.mcc, monthlyCardRevenue: Number(x.monthlyCardRevenue), devices: x.devices }) },

  // ---- Đề xuất (5), cần xác nhận
  { name: 'de_xuat_phe_duyet', description: 'Đề xuất phê duyệt hồ sơ, yêu cầu (KSV CN; B3b KSV VHT kèm limits, note). Kiểm M08, M41, M42 ngay.', roles: APPROVAL_ROLES, write: true,
    input: { code: 'string', note: 'string?', limits: 'object?' },
    run: (d, a, x) => {
      const { kind, t, e } = loadTarget(d, a, x.code);
      const to = precheck(d, a, t.machine, kind, e, 'APPROVE', x);
      return propose(d, a, 'de_xuat_phe_duyet', kind, e, 'APPROVE', { note: x.note, limits: x.limits }, `Phê duyệt ${e.code}, chuyển ${to}`);
    } },
  { name: 'de_xuat_tu_choi', description: 'Đề xuất từ chối hồ sơ, yêu cầu, kèm lý do.', roles: ['RM', 'KSV', 'TSC_KSV'], write: true, input: { code: 'string', reason: 'string' },
    run: (d, a, x) => {
      if (!String(x.reason ?? '').trim()) throw badRequest('Nhập lý do từ chối.');
      const { kind, t, e } = loadTarget(d, a, x.code);
      precheck(d, a, t.machine, kind, e, 'REJECT', x);
      return propose(d, a, 'de_xuat_tu_choi', kind, e, 'REJECT', { reason: x.reason }, `Từ chối ${e.code}: ${x.reason}`);
    } },
  { name: 'de_xuat_tra_lai', description: 'Đề xuất yêu cầu khách hàng bổ sung hồ sơ onboarding.', roles: ['RM', 'KSV'], write: true, input: { code: 'string', reason: 'string' },
    run: (d, a, x) => {
      const e = loadApplication(d, x.code, a);
      precheck(d, a, applicationMachine, 'APPLICATION', e, 'RETURN', x);
      return propose(d, a, 'de_xuat_tra_lai', 'APPLICATION', e, 'RETURN', { reason: x.reason }, `Trả ${e.code} cho khách hàng bổ sung: ${x.reason}`);
    } },
  { name: 'de_xuat_tham_dinh_tsc', description: 'RM VHT (B3a) đề xuất trình KSV VHT: checks, limits, proposal, note.', roles: ['TSC_RM'], write: true,
    input: { code: 'string', checks: 'object', limits: 'object?', proposal: 'APPROVE|REJECT', note: 'string' },
    run: (d, a, x) => {
      const { kind, t, e } = loadTarget(d, a, x.code);
      precheck(d, a, t.machine, kind, e, 'RMV_SUBMIT', x);
      return propose(d, a, 'de_xuat_tham_dinh_tsc', kind, e, 'RMV_SUBMIT', { checks: x.checks, limits: x.limits, proposal: x.proposal, note: x.note }, `Trình KSV VHT ${e.code}`);
    } },
  { name: 'de_xuat_xu_ly_canh_bao', description: 'Đề xuất xử lý cảnh báo: verify, propose-close, confirm, return.', roles: ['RM', 'KSV'], write: true,
    input: { code: 'string', action: 'verify|propose-close|confirm|return', note: 'string?', reason: 'string?' },
    run: (d, a, x) => {
      const ev: Record<string, string> = { verify: 'VERIFY', 'propose-close': 'PROPOSE_CLOSE', confirm: 'CONFIRM', return: 'RETURN' };
      if (!ev[x.action]) throw badRequest('action không hợp lệ.');
      const e = loadByCode(d, 'alerts', x.code, a, 'cảnh báo');
      precheck(d, a, alertMachine, 'ALERT', e, ev[x.action], x);
      return propose(d, a, 'de_xuat_xu_ly_canh_bao', 'ALERT', e, x.action, { note: x.note, reason: x.reason }, `${x.action} cảnh báo ${e.code}`);
    } },

  // ---- Xác nhận (1)
  { name: 'xac_nhan_de_xuat', description: 'Cán bộ xác nhận (CONFIRM) hoặc hủy (CANCEL) đề xuất của trợ lý.', roles: STAFF, write: true, input: { id: 'string', decision: 'CONFIRM|CANCEL' },
    run: (d, a, x) => confirmPending(d, a, x.id, x.decision) },
];

function confirmPending(d: Deps, actor: Actor, id: string, decision: string) {
  const pa = mapRow<any>(d.db.prepare('SELECT * FROM pending_actions WHERE id = ?').get(id));
  if (!pa || pa.actorId !== actor.id) throw notFound('Không tìm thấy đề xuất.');
  if (pa.status !== 'PENDING') throw new AppError(409, 'INVALID_TRANSITION', `Đề xuất đã ở trạng thái ${pa.status}.`);
  const setStatus = (s: string, result: unknown = null) => d.db.prepare('UPDATE pending_actions SET status = ?, result = ? WHERE id = ?').run(s, js(result), id);
  if (decision === 'CANCEL') {
    setStatus('CANCELLED');
    return { status: 'CANCELLED' };
  }
  if (decision !== 'CONFIRM') throw badRequest('decision là CONFIRM hoặc CANCEL.');
  if (nowIso(d) > pa.expiresAt) {
    setStatus('EXPIRED');
    throw new AppError(409, 'EXPIRED', 'Đề xuất đã hết hạn, đề xuất lại.');
  }
  const p = { ...pa.payload, ifMatch: pa.entityVersion };
  try {
    let result: any;
    if (pa.entityType === 'ALERT') result = alertAction(d, actor, pa.entityCode, pa.action, p);
    else {
      const kind = pa.entityType as approval.TargetKind;
      switch (pa.action) {
        case 'APPROVE': result = approval.approve(d, kind, pa.entityCode, actor, p); break;
        case 'REJECT': result = approval.reject(d, kind, pa.entityCode, actor, p); break;
        case 'RETURN': result = approval.returnToCustomer(d, pa.entityCode, actor, p); break;
        case 'RMV_SUBMIT': result = approval.rmvSubmit(d, kind, pa.entityCode, actor, p); break;
        default: throw badRequest('Hành động không hỗ trợ.');
      }
    }
    setStatus('DONE', { to: result?.to ?? result?.alert?.status, msgCode: result?.msgCode });
    return { status: 'DONE', result };
  } catch (e) {
    setStatus('FAILED', e instanceof AppError ? e.toJSON() : String(e));
    throw e;
  }
}

export function listTools(actor: Actor) {
  return TOOLS.filter((t) => t.roles.includes(actor.role)).map(({ name, description, input, write }) => ({ name, description, input, write: !!write }));
}

export function callTool(d: Deps, actor: Actor, name: string, args: any) {
  if (actor.kind !== 'STAFF') throw forbidden('MCP chỉ dành cho cán bộ VietinBank.');
  const t = TOOLS.find((x) => x.name === name);
  if (!t) throw notFound(`Không có tool ${name}.`);
  if (!t.roles.includes(actor.role)) throw forbidden(`Vai trò ${actor.role} không dùng được tool ${name}.`);
  // Audit DENIED (M41, M42) ở bước đề xuất ghi ngoài transaction để không bị rollback.
  return t.run(d, actor, args ?? {});
}
