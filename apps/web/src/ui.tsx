import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { ApiError, getSession, onSession, type Channel } from './api';

// ------------------------------------------------------------------ router (hash)
export function useRoute() {
  const [h, setH] = useState(() => location.hash.replace(/^#/, '') || '/');
  useEffect(() => {
    const f = () => { setH(location.hash.replace(/^#/, '') || '/'); window.scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  const [path, qs] = h.split('?');
  return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(qs ?? '') };
}
export const go = (p: string) => { location.hash = p; };

// ------------------------------------------------------------------ data
export function useLoad<T = any>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [state, set] = useState<{ data: T | null; err: ApiError | null; loading: boolean }>({ data: null, err: null, loading: true });
  const tick = useRef(0);
  const reload = useCallback(async () => {
    const my = ++tick.current;
    set((s) => ({ ...s, loading: true }));
    try {
      const data = await fn();
      if (my === tick.current) set({ data, err: null, loading: false });
    } catch (e) {
      if (my === tick.current) set({ data: null, err: e as ApiError, loading: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    const f = () => reload();
    addEventListener('map:refresh', f);
    return () => removeEventListener('map:refresh', f);
  }, [reload]);
  return { ...state, reload };
}
/** Báo mọi màn hình đang mở tải lại (sau lệnh giả lập, đổi vai). */
export const refreshAll = () => dispatchEvent(new Event('map:refresh'));

export function Loading({ q, children }: { q: { loading: boolean; err: ApiError | null; data: any }; children: () => ReactNode }) {
  if (q.err) return <div className="note d">{q.err.message}</div>;
  if (q.data == null) return <div className="muted"><span className="spin" /> Đang tải…</div>;
  return <>{children()}</>;
}

// ------------------------------------------------------------------ toast
type Toast = { id: number; text: string; kind?: 'ok' | 'err' };
const ToastCtx = createContext<(text: string, kind?: 'ok' | 'err') => void>(() => {});
export function ToastHost({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind?: 'ok' | 'err') => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, text, kind }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), kind === 'err' ? 7000 : 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" aria-live="polite">{list.slice(-3).map((t) => <div key={t.id} className={t.kind}>{t.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/** Chạy lệnh ghi: khóa nút, báo kết quả, báo lỗi bằng thông điệp backend. */
export function useRun() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: (r: T) => string | null | void): Promise<T | null> => {
    setBusy(true);
    try {
      const r = await fn();
      const t = ok?.(r);
      if (t) toast(t, 'ok');
      return r;
    } catch (e) {
      toast((e as Error).message, 'err');
      return null;
    } finally {
      setBusy(false);
    }
  }, [toast]);
  return { busy, run };
}

// ------------------------------------------------------------------ modal
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [onClose]);
  return (
    <div className="mbg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dlg" role="dialog" aria-modal="true" aria-label={title} style={wide ? { maxWidth: 860 } : undefined}>
        <div className="dh"><h2>{title}</h2><button className="x-btn" onClick={onClose} aria-label="Đóng">✕</button></div>
        {children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ fields
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="lbl">{label}{children}{hint && <span className="muted">{hint}</span>}</label>;
}
export function Text({ label, value, onChange, type = 'text', placeholder, hint, ...rest }: { label: string; value: string | number | undefined; onChange: (v: string) => void; type?: string; placeholder?: string; hint?: string; readOnly?: boolean; min?: number; max?: number }) {
  return <Field label={label} hint={hint}><input className="in" type={type} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} {...rest} /></Field>;
}
export function Area({ label, value, onChange, placeholder, hint }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: string }) {
  return <Field label={label} hint={hint}><textarea className="in" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} /></Field>;
}
export function Select({ label, value, onChange, options, hint }: { label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]>; hint?: string }) {
  return <Field label={label} hint={hint}><select className="in" value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>;
}
export function Check({ label, checked, onChange, sub }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; sub?: string }) {
  return <label className="ck"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{label}{sub && <><br /><span className="muted">{sub}</span></>}</span></label>;
}
export function Opt({ on, onClick, title, sub, radio }: { on: boolean; onClick: () => void; title: string; sub?: ReactNode; radio?: boolean }) {
  return (
    <button type="button" className="opt" role={radio ? 'radio' : 'checkbox'} aria-checked={on} onClick={onClick}>
      <span className="box" style={radio ? { borderRadius: 9 } : undefined}>{on ? '✓' : ''}</span>
      <span><b>{title}</b>{sub && <span className="muted">{sub}</span>}</span>
    </button>
  );
}

// ------------------------------------------------------------------ display
export const fmtTime = (s?: string | null) => (s ? new Date(s).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
export const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleDateString('vi-VN') : '');
export const fmtMoney = (n?: number | null) => (n == null ? '' : `${Number(n).toLocaleString('vi-VN')} đ`);

const LANE: Record<string, [string, string]> = { X: ['Xanh', 'x'], V: ['Vàng', 'v'], D: ['Đỏ', 'd'] };
export function LaneChip({ lane }: { lane?: string | null }) {
  if (!lane || !LANE[lane]) return null;
  return <span className={`chip ${LANE[lane][1]}`}>Làn {LANE[lane][0]}</span>;
}
export function tone(status?: string): string {
  if (!status) return 'g';
  if (['active', 'xong', 'dong', 'ACTIVE', 'SIGNED'].includes(status)) return 'x';
  if (['tu_choi', 'dong_mer', 'CLOSED', 'EXPIRED', 'REJECTED'].includes(status)) return 'd';
  if (['tra_lai', 'gui_kh', 'moi', 'cho_kh', 'OPEN', 'kh_bo_sung'].includes(status)) return 'v';
  return 'b';
}
export function StatusChip({ status, text }: { status?: string; text?: string }) {
  return <span className={`chip ${tone(status)}`}>{text ?? status}</span>;
}

export function KV({ items }: { items: Array<[string, ReactNode]> }) {
  return <dl className="kv">{items.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

export function Timeline({ items }: { items: Array<{ at: string; by: string; text?: string; action?: string; note?: string | null; to?: string | null; role?: string }> }) {
  if (!items?.length) return <span className="muted">Chưa có lịch sử.</span>;
  return (
    <ul className="tl">
      {items.map((h, i) => (
        <li key={i}>
          <span className={`k ${/REJECT|DENIED|tu_choi|RETURN/.test(`${h.action}${h.to}`) ? 'no' : 'ok'}`} />
          <div>
            <div><b>{h.text ?? actionText(h.action)}</b>{h.to ? <span className="muted"> → {h.to}</span> : null}</div>
            {h.note && <div className="muted">{h.note}</div>}
            <div className="muted">{fmtTime(h.at)}, {h.by}{h.role ? ` (${h.role})` : ''}</div>
          </div>
        </li>
      ))}
    </ul>
  );
}
const ACTION_TEXT: Record<string, string> = {
  APPLICATION_CREATED: 'Tạo hồ sơ', APPLICATION_UPDATED: 'Cập nhật hồ sơ', SIGN_REQUESTED: 'Gửi yêu cầu ký', CUSTOMER_SIGNED: 'Khách hàng đã ký',
  TO_BRANCH: 'Chuyển chi nhánh', WITHDRAW_BRANCH: 'Khách hàng rút hồ sơ khỏi chi nhánh', RM_SUBMIT: 'RM trình', BANK_SIGN: 'BGĐ CN ký số', BANK_PAPER_UPLOAD: 'Tải bản đủ chữ ký',
  APPROVE: 'Phê duyệt', RMV_SAVE_DRAFT: 'RM VHT lưu nháp', TSC_REVIEW_SUBMITTED: 'RM VHT trình (B3a xong)', RMV_SUBMIT: 'RM VHT trình', RMV_RETURN_BRANCH: 'RM VHT trả chi nhánh',
  TSC_RETURN_RMV: 'KSV VHT trả RM VHT', TSC_APPROVED: 'KSV VHT phê duyệt', TSC_LIMITS_ADJUSTED: 'KSV VHT điều chỉnh hạn mức', RETURN: 'Yêu cầu bổ sung', REJECT: 'Từ chối',
  RESUBMIT: 'Gửi lại hồ sơ', ACTIVATED: 'Kích hoạt merchant', MERCHANT_ACTIVATED: 'Kích hoạt merchant', CR_CREATED: 'Tạo yêu cầu', DEVICE_ASSIGNED: 'Gán thiết bị',
  APPOINTMENT: 'Hẹn lịch lắp', HANDOVER: 'Bàn giao máy', CUSTOMER_CONFIRM: 'Khách hàng xác nhận nhận máy', ALERT_VERIFIED: 'RM xác minh', ALERT_ASK_CUSTOMER: 'Yêu cầu KH bổ sung',
  ALERT_PROPOSE_CLOSE: 'RM đề xuất đóng merchant', ALERT_RETURNED: 'KSV trả RM', CIF_CONFIRM: 'Xác nhận đã mở CIF', ADVICE_CONFIRM: 'Chốt tài khoản nhận tiền',
  BRANCH_PAPER_UPLOAD: 'Tải bản KH ký tại chi nhánh', CUST_NOT_SIGN: 'Khách hàng không ký', MM_SEND_PAPER: 'Gửi GĐ CN ký tay', DEVICE_REASSIGNED: 'Gán lại thiết bị', CR_APPLIED: 'Áp dụng thay đổi vào merchant', INSTALL_CREATED: 'Tạo yêu cầu lắp đặt', PARTNER_ORDER_SENT: 'Đã gửi đơn đối tác',
  ALERT_CREATED: 'Tạo cảnh báo', ALERT_AUTO_CLOSED: 'Tự đóng cảnh báo', CUSTOMER_SUPPLEMENTED: 'Khách hàng gửi bổ sung', CUST_PAPER_UPLOADED: 'Tải phụ lục khách hàng ký',
  DEVICE_UNAVAILABLE: 'Thiết bị không còn sẵn sàng (G-03)', MERCHANT_CLOSED: 'Đóng merchant', MERCHANT_LANE_CHANGED: 'Đổi làn merchant', PARTNER_ORDER_FAILED: 'Gửi đối tác thất bại',
  REJECTED: 'Từ chối', RETURNED_TO_CUSTOMER: 'Yêu cầu khách hàng bổ sung', RM_SUBMITTED: 'RM trình', KSV_APPROVED: 'KSV CN phê duyệt', MERCHANT_CLOSE_APPROVED: 'KSV duyệt đóng merchant',
  SCAN_CONFIG_UPDATED: 'Sửa cấu hình quét', SCAN_RUN: 'Quét giám sát', TSC_RETURNED_TO_BRANCH: 'RM VHT trả chi nhánh', TSC_RETURNED_TO_RMV: 'KSV VHT trả RM VHT',
  TSC_REVIEW_DRAFT_SAVED: 'RM VHT lưu nháp', DOC_DKKD_OK: 'Giấy ĐKKD hợp lệ', DOC_DKKD_FAILED: 'Giấy ĐKKD không hợp lệ', DOC_CCCD_OK: 'CCCD hợp lệ', DOC_CCCD_FAILED: 'CCCD không hợp lệ',
  PARTNER_ORDER_ACCEPTED: 'Đối tác tiếp nhận', PARTNER_ORDER_INSTALLED: 'Đối tác lắp đặt xong', PARTNER_SPEAKER_CONNECTED: 'Loa đã kết nối', MCP_PROPOSED: 'MCP đề xuất thao tác',
};
export const actionText = (a?: string) => (a ? ACTION_TEXT[a] ?? a.replace(/_/g, ' ').toLowerCase() : '');

export function Table<T>({ rows, cols, onRow, empty = 'Không có dữ liệu.' }: { rows: T[]; cols: Array<[string, (r: T) => ReactNode]>; onRow?: (r: T) => void; empty?: string }) {
  if (!rows.length) return <div className="empty">{empty}</div>;
  return (
    <div className="tbl"><table>
      <thead><tr>{cols.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className={onRow ? 'click' : ''} onClick={onRow ? () => onRow(r) : undefined}>{cols.map(([h, f]) => <td key={h}>{f(r)}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

export function Tabs({ value, onChange, items }: { value: string; onChange: (v: string) => void; items: Array<[string, ReactNode]> }) {
  return <div className="tabs" role="tablist">{items.map(([k, t]) => <button key={k} role="tab" aria-selected={value === k} onClick={() => onChange(k)}>{t}</button>)}</div>;
}

export function Steps({ items, cur }: { items: string[]; cur: number }) {
  return <ol className="steps">{items.map((s, i) => <li key={s} className={i < cur ? 'done' : i === cur ? 'cur' : ''}><span>{i < cur ? '✓' : i + 1}</span>{s}</li>)}</ol>;
}

export function Qr({ text }: { text: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(text, { margin: 1, width: 300 }).then(setSrc).catch(() => setSrc('')); }, [text]);
  return src ? <img className="qr" src={src} alt="Mã VietQR" /> : <div className="qr" />;
}

/** Tên file giả lập cho ô "tải lên": POC không lưu file thật, backend ghi tên file vào hồ sơ. */
export function FilePick({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="lbl">
      <span>{label}</span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="file" aria-label={label} onChange={(e) => onChange(e.target.files?.[0]?.name ?? '')} />
        {!value && <button type="button" className="btn2 sm" onClick={() => onChange(`ban-scan-${Date.now().toString().slice(-5)}.pdf`)}>Dùng file mẫu</button>}
        {value && <span className="chip x">✓ {value}</span>}
      </div>
    </div>
  );
}

/** Phiên đăng nhập của một kênh, vẽ lại khi đăng nhập, đăng xuất. */
export function useSession(c: Channel) {
  const [, set] = useState(0);
  useEffect(() => { const off = onSession(() => set((x) => x + 1)); return () => { off(); }; }, []);
  return getSession(c);
}
