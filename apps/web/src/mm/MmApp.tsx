/**
 * MM (Merchant Management): cán bộ ngân hàng. Nút thao tác chỉ hiện khi có trong allowedActions backend trả về.
 */
import { useState, type ReactNode } from 'react';
import { getSession, mm, request, resultText, setSession } from '../api';
import {
  Area, Check, FilePick, fmtDate, fmtMoney, fmtTime, go, KV, LaneChip, Loading, Modal, refreshAll, Select, StatusChip, Table, Tabs, Text, Timeline, useLoad, useRoute, useRun, useSession,
} from '../ui';
import { EfastSign, svcNames } from '../ma/MaApp';

const MM_USERS: Array<[string, string]> = [
  ['rm.hn', 'RM Nguyễn Thị B, CN TP. Hà Nội'], ['bgd.hn', 'BGĐ Lê Thị D, CN TP. Hà Nội'], ['ksv.hn', 'KSV Trần Văn C, CN TP. Hà Nội'], ['gdv.hn', 'GDV Đặng Thu Hương, CN TP. Hà Nội'],
  ['rm.hk', 'RM Trần Văn Hùng, CN Hoàn Kiếm'], ['bgd.hk', 'BGĐ Hoàng Văn E, CN Hoàn Kiếm'], ['ksv.hk', 'KSV Bùi Văn K, CN Hoàn Kiếm'],
  ['rm.bd', 'RM Lê Thu Trang, CN Ba Đình'], ['bgd.bd', 'BGĐ Trịnh Văn Nam, CN Ba Đình'], ['ksv.bd', 'KSV Lưu Thị Hằng, CN Ba Đình'],
  ['tsc.rm', 'RM VHT Nguyễn Hải Yến, TSC'], ['tsc.rm2', 'RM VHT Phan Đức Long, TSC'], ['tsc.vht', 'KSV VHT Đỗ Minh Khôi, TSC'], ['tsc.vht2', 'KSV VHT Lý Thanh Tâm, TSC'], ['tsc.admin', 'Quản trị TSC'],
];
export const ROLE_NAME: Record<string, string> = { RM: 'RM', GDV: 'GDV', BGD: 'BGĐ CN', KSV: 'KSV CN', TSC_RM: 'RM VHT (TSC)', TSC_KSV: 'KSV VHT (TSC)', TSC_ADMIN: 'Quản trị TSC' };
const isTsc = (r: string) => r.startsWith('TSC');

export function MmApp() {
  const s = useSession('mm');
  const { parts } = useRoute();
  if (!s) return <MmLogin />;
  const v = parts[1] ?? 'queue';
  const body: Record<string, () => ReactNode> = {
    queue: () => <Queue />,
    app: () => <AppDetail code={parts[2]} />,
    new: () => <Declare />,
    cr: () => <CrDetail code={parts[2]} />,
    inst: () => <InstDetail code={parts[2]} />,
    sign: () => <SignBatch />,
    merchants: () => <Merchants />,
    merchant: () => <MerchantDetail mid={parts[2]} />,
    alerts: () => <Alerts />,
    alert: () => <AlertDetail code={parts[2]} />,
    devices: () => <Devices />,
  };
  return (
    <div className="shell">
      <MmNav cur={v} />
      <main className="main"><div className="wrap">{(body[v] ?? body.queue)()}</div></main>
    </div>
  );
}

function MmNav({ cur }: { cur: string }) {
  const s = getSession('mm')!;
  const r = s.user.role;
  const apps = useLoad(() => mm.get('/api/mm/applications?mine=true'), []);
  const crs = useLoad(() => mm.get('/api/mm/change-requests'), []);
  const al = useLoad(() => mm.get('/api/mm/alerts'), []);
  const nQ = ((apps.data as any[]) ?? []).length + ((crs.data as any[]) ?? []).filter((c) => c.allowedActions?.length).length;
  const nSign = r === 'BGD' ? ((apps.data as any[]) ?? []).filter((a) => a.allowedActions.includes('BANK_SIGN')).length + ((crs.data as any[]) ?? []).filter((c) => c.allowedActions?.includes('BANK_SIGN')).length : 0;
  const nAl = ((al.data as any)?.items ?? []).filter((a: any) => a.mine).length;
  const b = (v: string, label: string, badge?: number, also: string[] = []) => (
    <button aria-current={cur === v || also.includes(cur) ? 'page' : undefined} onClick={() => go(`/mm/${v}`)}>{label}{badge ? <span className="badge">{badge}</span> : null}</button>
  );
  return (
    <nav className="nav" aria-label="Menu MM">
      <div className="brand">VietinBank <span>| MM</span><small>Merchant Management</small></div>
      {b('queue', 'Hồ sơ yêu cầu', nQ, ['app', 'cr', 'inst'])}
      {r === 'RM' && b('new', 'Khai báo merchant mới')}
      {b('merchants', 'Danh sách merchant', 0, ['merchant'])}
      {r === 'BGD' && b('sign', 'Ký số văn bản', nSign)}
      {b('alerts', 'Giám sát, cảnh báo', nAl, ['alert'])}
      {b('devices', 'Thiết bị POS, MID/TID')}
      <button onClick={() => setSession('mm', null)}>Đăng xuất</button>
      <div className="who">{s.user.name}<br />{ROLE_NAME[r] ?? r}{s.user.branch ? `, CN ${s.user.branch}` : ', Trụ sở chính, phòng VHT'}</div>
    </nav>
  );
}

function MmLogin() {
  const [u, setU] = useState('rm.hn');
  const [pw, setPw] = useState('Vtb@1234');
  const { busy, run } = useRun();
  const login = (x = u) => run(async () => {
    const r = await request(null, 'POST', '/api/mm/auth/login', { username: x, password: pw });
    setSession('mm', r);
    refreshAll();
  });
  return (
    <div className="auth">
      <section className="card" style={{ maxWidth: 640 }}>
        <div><h1>Đăng nhập MM</h1><span className="muted">Cán bộ VietinBank (POC dùng tài khoản nội bộ thay IAM ngân hàng)</span></div>
        <form style={{ display: 'flex', flexDirection: 'column', gap: 12 }} onSubmit={(e) => { e.preventDefault(); login(); }}>
          <Text label="Tên đăng nhập" value={u} onChange={setU} />
          <Text label="Mật khẩu" type="password" value={pw} onChange={setPw} hint="Mật khẩu chung Vtb@1234." />
          <button className="btn1" disabled={busy}>Đăng nhập</button>
        </form>
        <h3>Đóng vai nhanh</h3>
        <div className="pick">{MM_USERS.map(([x, t]) => <button key={x} className="pickb" onClick={() => { setU(x); login(x); }}><b>{x}</b><span>{t}</span></button>)}</div>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ hàng đợi
function Queue() {
  const { query } = useRoute();
  const [tab, setTab] = useState(query.get('tab') ?? 'hs');
  const [mine, setMine] = useState(true);
  const r = getSession('mm')!.user.role;
  const apps = useLoad(() => mm.get(`/api/mm/applications${mine ? '?mine=true' : ''}`), [mine]);
  const crs = useLoad(() => mm.get('/api/mm/change-requests'), []);
  const ins = useLoad(() => mm.get('/api/mm/install-requests'), []);
  const crRows = ((crs.data as any[]) ?? []).filter((c) => !mine || c.allowedActions?.length);
  const insRows = ((ins.data as any[]) ?? []).filter((x) => !mine || x.allowedActions?.length || (x.sendStatus === 'FAILED' && ['RM', 'GDV'].includes(r)));
  return (
    <>
      <div className="hd"><h1>Hồ sơ yêu cầu</h1>{r === 'RM' && <button className="btn1" onClick={() => go('/mm/new')}>+ Khai báo merchant mới</button>}</div>
      <div className="muted">Bạn đang xử lý với vai trò <b>{ROLE_NAME[r] ?? r}</b>. Đổi vai bằng nút Đổi tài khoản trên thanh trên cùng.</div>
      <Check label="Chỉ hiện việc chờ tôi xử lý" checked={mine} onChange={setMine} />
      <Tabs value={tab} onChange={setTab} items={[['hs', `Hồ sơ onboarding (${((apps.data as any[]) ?? []).length})`], ['yc', `Yêu cầu sau onboarding (${crRows.length})`], ['gl', `Giao lắp, thiết bị (${insRows.length})`]]} />
      {tab === 'hs' && <Loading q={apps}>{() => <Table rows={apps.data as any[]} empty="Không có hồ sơ chờ vai này." onRow={(a: any) => go(`/mm/app/${a.code}`)} cols={[
        ['Mã', (a: any) => <b>{a.code}</b>], ['Khách hàng', (a: any) => <>{a.info?.name}<div className="muted">{a.src === 'MM' ? 'Khai báo trên MM' : 'Đăng ký trên MA'}, {a.branchName}</div></>],
        ['Làn', (a: any) => <LaneChip lane={a.lane} />], ['Bước hiện tại', (a: any) => <StatusChip status={a.status} text={a.statusText} />],
        ['Hạn SLA', (a: any) => a.slaDue ? <span className={a.slaBreached ? 'chip d' : 'muted'}>{fmtTime(a.slaDue)}</span> : ''],
      ]} />}</Loading>}
      {tab === 'yc' && <Loading q={crs}>{() => <Table rows={crRows} empty="Không có yêu cầu chờ vai này." onRow={(c: any) => go(`/mm/cr/${c.code}`)} cols={[
        ['Mã', (c: any) => <b>{c.code}</b>], ['Nội dung', (c: any) => c.title], ['Làn', (c: any) => <LaneChip lane={c.lane} />], ['Bước', (c: any) => <StatusChip status={c.status} text={c.statusText} />], ['Ngày tạo', (c: any) => fmtTime(c.createdAt)],
      ]} />}</Loading>}
      {tab === 'gl' && <Loading q={ins}>{() => <Table rows={insRows} empty="Không có yêu cầu giao lắp." onRow={(x: any) => go(`/mm/inst/${x.code}`)} cols={[
        ['Mã', (x: any) => <b>{x.code}</b>], ['Loại', (x: any) => ({ GL: 'Giao lắp POS thông thường', LD: 'POS All in One (NCC)', KL: 'Loa thông báo (đối tác)' } as any)[x.kind]],
        ['Trạng thái', (x: any) => <StatusChip status={x.status} text={x.statusText} />], ['Gửi đối tác', (x: any) => x.sendStatus ? <StatusChip status={x.sendStatus === 'FAILED' ? 'REJECTED' : 'b'} text={x.sendStatus} /> : ''], ['Tạo', (x: any) => fmtTime(x.createdAt)],
      ]} />}</Loading>}
    </>
  );
}

// ------------------------------------------------------------------ thao tác theo allowedActions
type FieldSpec = { k: string; label: string; type?: 'text' | 'area' | 'file' | 'datetime'; required?: boolean };
type ActSpec = { label: string; path: string; fields?: FieldSpec[]; danger?: boolean; primary?: boolean; hint?: string };
const reason = (label = 'Lý do'): FieldSpec[] => [{ k: 'reason', label, type: 'area', required: true }];
const APP_ACTS: Record<string, ActSpec> = {
  CIF_CONFIRM: { label: 'Xác nhận đã mở CIF, tài khoản', path: 'cif-confirm', primary: true, hint: 'Hệ thống tra core banking; chưa thấy CIF thì báo MSG-M26.' },
  BRANCH_PAPER_UPLOAD: { label: 'Tải bản hợp đồng KH đã ký', path: 'branch-paper-upload', primary: true, fields: [{ k: 'file', label: 'Bản scan hợp đồng khách hàng đã ký', type: 'file', required: true }] },
  CUST_NOT_SIGN: { label: 'Khách hàng không ký', path: 'customer-not-sign', danger: true, fields: reason() },
  RM_SUBMIT: { label: 'Trình hồ sơ', path: 'rm-submit', primary: true, fields: [{ k: 'note', label: 'Ý kiến thẩm định của RM', type: 'area', required: true }] },
  BANK_SIGN: { label: 'Ký số hợp đồng', path: 'bank-sign', primary: true, hint: 'Ký bằng chứng thư số USB token (NFR-07).' },
  BANK_PAPER_UPLOAD: { label: 'Tải bản hợp đồng đủ chữ ký', path: 'bank-paper-upload', primary: true, fields: [{ k: 'file', label: 'Bản scan đã có chữ ký Giám đốc CN', type: 'file', required: true }] },
  APPROVE: { label: 'Phê duyệt', path: 'approve', primary: true, fields: [{ k: 'note', label: 'Ý kiến', type: 'area' }] },
  RMV_RETURN_BRANCH: { label: 'Trả chi nhánh', path: 'rmv-return-branch', fields: reason('Lý do trả chi nhánh (nội bộ, không báo khách hàng)') },
  TSC_RETURN_RMV: { label: 'Trả RM VHT', path: 'return-rmv', fields: reason('Lý do trả RM VHT') },
  RETURN: { label: 'Yêu cầu khách hàng bổ sung', path: 'return', fields: reason('Nội dung cần bổ sung (gửi khách hàng)') },
  REJECT: { label: 'Từ chối', path: 'reject', danger: true, fields: reason('Lý do từ chối (gửi khách hàng)') },
};
const CR_ACTS: Record<string, ActSpec> = {
  CUST_PAPER_UPLOAD: { label: 'Tải phụ lục khách hàng đã ký', path: 'paper-upload', primary: true, fields: [{ k: 'file', label: 'Phụ lục khách hàng đã ký', type: 'file', required: true }] },
  BANK_SIGN: APP_ACTS.BANK_SIGN && { ...APP_ACTS.BANK_SIGN, label: 'Ký số phụ lục' },
  BANK_PAPER_UPLOAD: { label: 'Tải phụ lục đủ chữ ký', path: 'bank-paper-upload', primary: true, fields: [{ k: 'file', label: 'Phụ lục đã có chữ ký Giám đốc CN', type: 'file', required: true }] },
  APPROVE: APP_ACTS.APPROVE, RMV_RETURN_BRANCH: APP_ACTS.RMV_RETURN_BRANCH, TSC_RETURN_RMV: APP_ACTS.TSC_RETURN_RMV,
  REJECT: { label: 'Từ chối', path: 'reject', danger: true, fields: reason() },
};
const INS_ACTS: Record<string, ActSpec> = {
  APPOINTMENT: { label: 'Hẹn lịch lắp đặt', path: 'appointment', primary: true, fields: [{ k: 'at', label: 'Thời gian hẹn', type: 'datetime', required: true }] },
  HANDOVER: { label: 'Bàn giao máy', path: 'handover', primary: true, fields: [{ k: 'files', label: 'Biên bản bàn giao', type: 'file', required: true }] },
};
const AL_ACTS: Record<string, ActSpec> = {
  VERIFY: { label: 'Xác minh xong, trình KSV', path: 'verify', primary: true, fields: [{ k: 'note', label: 'Kết quả xác minh', type: 'area', required: true }] },
  ASK_CUSTOMER: { label: 'Yêu cầu khách hàng bổ sung', path: 'ask-customer', fields: [{ k: 'title', label: 'Tiêu đề (khách hàng thấy)', required: true }, { k: 'body', label: 'Nội dung đề nghị bổ sung', type: 'area', required: true }] },
  PROPOSE_CLOSE: { label: 'Đề xuất đóng merchant', path: 'propose-close', danger: true, fields: reason('Lý do đề xuất đóng') },
  CONFIRM: { label: 'Xác nhận', path: 'confirm', primary: true, fields: [{ k: 'note', label: 'Ý kiến', type: 'area' }] },
  RETURN: { label: 'Trả RM', path: 'return', fields: reason() },
};

function ActionButtons({ actions, spec, base, version, onDone, skip = [] }: { actions: string[]; spec: Record<string, ActSpec>; base: string; version?: number; onDone: (r: any) => void; skip?: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const { busy, run } = useRun();
  const list = actions.filter((a) => spec[a] && !skip.includes(a));
  const exec = (a: string, body: any) => run(() => mm.post(`${base}/${spec[a].path}`, body, { ifMatch: version }), (r) => { setOpen(null); onDone(r); return resultText(r); });
  if (!list.length) return null;
  return (
    <>
      <div className="acts l">
        {list.map((a) => (
          <button key={a} className={spec[a].danger ? 'btn3' : spec[a].primary ? 'btn1' : 'btn2'} disabled={busy}
            onClick={() => (spec[a].fields?.length ? setOpen(a) : exec(a, {}))}>{spec[a].label}</button>
        ))}
      </div>
      {list.filter((a) => !spec[a].fields?.length && spec[a].hint).map((a) => <div key={a} className="muted">{spec[a].hint}</div>)}
      {open && <ActionForm spec={spec[open]} busy={busy} onClose={() => setOpen(null)} onSubmit={(b) => exec(open, b)} />}
    </>
  );
}

function ActionForm({ spec, busy, onClose, onSubmit }: { spec: ActSpec; busy: boolean; onClose: () => void; onSubmit: (b: any) => void }) {
  const [v, setV] = useState<Record<string, string>>({});
  const ok = (spec.fields ?? []).every((f) => !f.required || String(v[f.k] ?? '').trim());
  return (
    <Modal title={spec.label} onClose={onClose}>
      {spec.hint && <div className="muted">{spec.hint}</div>}
      {(spec.fields ?? []).map((f) => f.type === 'area' ? <Area key={f.k} label={f.label} value={v[f.k] ?? ''} onChange={(x) => setV({ ...v, [f.k]: x })} />
        : f.type === 'file' ? <FilePick key={f.k} label={f.label} value={v[f.k] ?? ''} onChange={(x) => setV({ ...v, [f.k]: x })} />
          : <Text key={f.k} label={f.label} type={f.type === 'datetime' ? 'datetime-local' : 'text'} value={v[f.k] ?? ''} onChange={(x) => setV({ ...v, [f.k]: x })} />)}
      <div className="acts"><button className="btn2" onClick={onClose}>Hủy</button>
        <button className={spec.danger ? 'btn3' : 'btn1'} disabled={busy || !ok} onClick={() => {
          const b: any = { ...v };
          if (b.files) b.files = [b.files];
          if (spec.fields?.some((f) => f.type === 'datetime') && b.at) b.at = new Date(b.at).toISOString();
          onSubmit(b);
        }}>{spec.label}</button></div>
    </Modal>
  );
}

// ------------------------------------------------------------------ hồ sơ onboarding
function AppDetail({ code }: { code: string }) {
  const q = useLoad(() => mm.get(`/api/mm/applications/${code}`), [code]);
  const [sr, setSr] = useState<any>(null);
  return (
    <Loading q={q}>{() => {
      const a = q.data as any;
      const done = () => { q.reload(); refreshAll(); };
      if (sr) return <EfastSign code={a.code} sr={sr} onDone={() => { setSr(null); done(); }} onCancel={() => setSr(null)} />;
      const acts: string[] = a.allowedActions;
      return (
        <>
          <div className="crumb"><a onClick={() => go('/mm/queue')}>Hồ sơ yêu cầu</a> / {a.code}</div>
          <div className="hd"><h1>{a.code}, {a.info?.name}</h1><LaneChip lane={a.lane} /><StatusChip status={a.status} text={a.statusText} />{a.tscStep && <span className="chip b">{a.tscStep}</span>}</div>
          {a.returnReason && <div className={`note ${a.returnInternal ? 'd' : 'v'}`}><b>{a.returnInternal ? 'Trả nội bộ:' : 'Đã yêu cầu khách hàng bổ sung:'}</b> {a.returnReason}</div>}
          {a.rejectReason && <div className="note d"><b>Từ chối:</b> {a.rejectReason}</div>}
          <div className="row">
            <section className="col">
              <section className="card">
                <h2>Thông tin hồ sơ</h2>
                <KV items={[['MST', a.taxCode], ['CIF', a.cif ?? (a.noCif ? 'Chưa có CIF' : '')], ['Loại hình', a.info?.bizType], ['Địa chỉ', a.info?.address], ['MCC', a.info?.mcc],
                  ['Kênh', a.src === 'MM' ? 'Khai báo trên MM' : 'Đăng ký trên MA'], ['Chi nhánh', a.branchName], ['RM phụ trách', a.rm ? `${a.rm.name} (${a.rm.code})` : ''],
                  ['Dịch vụ', svcNames(a.svc).join(', ')], ['Hình thức ký', a.signMethod], ['Số hợp đồng', a.contractNo], ['Hạn SLA', fmtTime(a.slaDue)], ['Thời gian xử lý làn', a.eta],
                  ['Người duyệt', a.approvedBy]]} />
              </section>
              <section className="card">
                <h2>Điểm bán</h2>
                <Table rows={a.stores ?? []} cols={[['Điểm bán', (s: any) => <><b>{s.name}</b><div className="muted">{s.address}</div></>], ['TK nhận tiền', (s: any) => s.accountNo ?? <span className="chip v">Chờ tư vấn</span>],
                  ['Thiết bị', (s: any) => [s.posQty ? `${s.posQty} POS` : '', s.aioQty ? `${s.aioQty} AIO` : '', s.loaQty ? `${s.loaQty} loa` : ''].filter(Boolean).join(', ')],
                  ['Serial', (s: any) => (s.devices ?? []).map((d: any) => d.serial).join(', ')]]} />
              </section>
              <section className={`card lane ${(a.lane ?? '').toLowerCase()}`}>
                <div className="hd"><h2 style={{ flex: 1 }}>Chấm điểm, phân làn</h2><span className="big">{a.laneName} {a.score} điểm</span></div>
                {a.laneCapped ? <div className="note v">Chỉ đăng ký VietQR: điểm từ 60 vẫn xếp tối đa Vàng (BR-07).</div> : null}
                <Table rows={a.scoreItems ?? []} empty="Không có tiêu chí rủi ro." cols={[['Tiêu chí', (i: any) => <>{i.label}{i.detail && <div className="muted">{i.detail}</div>}</>], ['Điểm', (i: any) => <b>{i.points > 0 ? `+${i.points}` : i.points}</b>]]} />
              </section>
              {(a.rmNote || a.ksvNote || a.rmvNote) && (
                <section className="card"><h2>Ý kiến nội bộ</h2>
                  <KV items={[['RM', a.rmNote], ['KSV CN', a.ksvNote], ['RM VHT', a.rmvNote ? `${a.rmvNote}${a.rmv ? ` (${a.rmv.name}, ${fmtTime(a.rmv.at)})` : ''}` : ''],
                    ['Đề xuất RM VHT', a.rmvProposal === 'REJECT' ? 'Từ chối' : a.rmvProposal ? 'Phê duyệt' : ''], ['Hạn mức đề xuất', a.rmvLimits ? `${fmtMoney(a.rmvLimits.lim)}/ngày, ${fmtMoney(a.rmvLimits.limTx)}/giao dịch` : ''],
                    ['Hạn mức áp dụng', a.limits ? `${fmtMoney(a.limits.lim)}/ngày, ${fmtMoney(a.limits.limTx)}/giao dịch` : '']]} />
                </section>
              )}
              <section className="card"><h2>Lịch sử xử lý</h2><Timeline items={a.history} /></section>
            </section>
            <aside className="side">
              <section className="card">
                <h3>Thao tác</h3>
                {!acts.length && <span className="muted">Không có thao tác cho vai của bạn ở bước này.</span>}
                {acts.includes('MM_SEND_PAPER') && <SendSign a={a} onDone={done} onSign={setSr} />}
                {a.status === 'draft' && a.src === 'MM' && <MmDocs a={a} onDone={done} />}
                {acts.includes('ADVICE_CONFIRM') && <AdviceConfirm a={a} onDone={done} />}
                {acts.includes('RM_REASSIGN_DEVICE') && <Reassign a={a} onDone={done} />}
                {(acts.includes('RMV_SUBMIT') || acts.includes('RMV_SAVE_DRAFT')) && <TscReview e={a} kind="applications" needLimits onDone={done} />}
                {a.status === 'cho_tsc' && acts.includes('APPROVE') && <TscApprove e={a} kind="applications" onDone={done} />}
                <ActionButtons actions={acts} spec={APP_ACTS} base={`/api/mm/applications/${a.code}`} version={a.version} onDone={done}
                  skip={a.status === 'cho_tsc' ? ['APPROVE'] : []} />
              </section>
              {a.efficiency && <section className="card"><h3>Hiệu quả POS (G-05)</h3><KV items={[['Lợi nhuận tăng thêm/tháng', fmtMoney(Math.round(a.efficiency.profit))], ['Ghi chú', a.efficiency.note]]} /></section>}
            </aside>
          </div>
        </>
      );
    }}</Loading>
  );
}

function SendSign({ a, onDone, onSign }: { a: any; onDone: () => void; onSign: (sr: any) => void }) {
  const [m, setM] = useState('PAPER');
  const [file, setFile] = useState('');
  const { busy, run } = useRun();
  return (
    <div className="store">
      <b>Gửi ký hợp đồng</b>
      <Select label="Hình thức ký" value={m} onChange={setM} options={[['PAPER', 'Ký tay tại chi nhánh'], ['EFAST', 'Ký số eFast (doanh nghiệp)'], ['IPAY', 'Ký iPay (hộ kinh doanh)']]} />
      {m === 'PAPER' && <FilePick label="Bản hợp đồng khách hàng đã ký" value={file} onChange={setFile} />}
      <div className="acts l"><button className="btn1" disabled={busy || (m === 'PAPER' && !file)} onClick={() => run(() => mm.post(`/api/mm/applications/${a.code}/send`, { signMethod: m, file }), (r: any) => {
        if (r.signRequest) { onSign(r.signRequest); return 'Đã gửi yêu cầu ký cho khách hàng.'; }
        onDone();
        return resultText(r);
      })}>Gửi ký</button></div>
    </div>
  );
}

function MmDocs({ a, onDone }: { a: any; onDone: () => void }) {
  const { busy, run } = useRun();
  const docs = a.info?.docs ?? {};
  const miss = (['dkkd', 'cccd'] as const).filter((k) => !docs[k]?.verified);
  if (!miss.length) return <div className="note x">Giấy ĐKKD, CCCD người đại diện đã có trên core banking.</div>;
  return (
    <div className="note v">
      Core banking chưa có giấy tờ còn hiệu lực (MSG-M02). Tải lên để OCR, đối chiếu:
      <div className="acts l" style={{ marginTop: 8 }}>
        {miss.map((k) => <button key={k} className="btn2 sm" disabled={busy} onClick={() => run(() => mm.post(`/api/mm/applications/${a.code}/documents`, { type: k.toUpperCase(), fileName: `${k}.jpg` }), (r: any) => { onDone(); return resultText(r.result ?? r); })}>Tải {k === 'dkkd' ? 'giấy ĐKKD' : 'CCCD'}</button>)}
      </div>
    </div>
  );
}

function AdviceConfirm({ a, onDone }: { a: any; onDone: () => void }) {
  const accts: string[] = (a.info?.accounts ?? []).map((x: any) => x.no);
  const [sel, setSel] = useState<string[]>((a.stores ?? []).map((s: any) => s.accountNo ?? accts[0] ?? ''));
  const { busy, run } = useRun();
  return (
    <div className="store">
      <b>Chốt tài khoản nhận tiền (BR-33)</b>
      {!accts.length && <div className="note v">Khách hàng chưa có tài khoản trên core. Mở tài khoản (Công cụ giả lập, Mở CIF) rồi tải lại.</div>}
      {(a.stores ?? []).map((s: any, i: number) => <Select key={i} label={s.name} value={sel[i] ?? ''} onChange={(v) => setSel(sel.map((x, j) => (j === i ? v : x)))} options={accts.map((n) => [n, n])} />)}
      <div className="acts l"><button className="btn1" disabled={busy || !accts.length} onClick={() => run(() => mm.post(`/api/mm/applications/${a.code}/advice-confirm`, { accounts: sel.map((accountNo, index) => ({ index, accountNo })) }), () => { onDone(); return 'Đã chốt tài khoản nhận tiền.'; })}>Chốt tài khoản</button></div>
    </div>
  );
}

function Reassign({ a, onDone }: { a: any; onDone: () => void }) {
  const devs = useLoad(() => mm.get('/api/mm/devices?status=IN_STOCK'), []);
  const olds: string[] = (a.stores ?? []).flatMap((s: any) => (s.devices ?? []).map((d: any) => d.serial));
  const [o, setO] = useState(olds[0] ?? '');
  const [n, setN] = useState('');
  const { busy, run } = useRun();
  return (
    <div className="store">
      <b>Gán lại thiết bị (G-03)</b>
      <span className="muted">Máy đã bị hồ sơ khác dùng trước. Gán serial khác, hồ sơ quay về bước cũ.</span>
      <Select label="Serial cũ" value={o} onChange={setO} options={olds.map((x) => [x, x])} />
      <Select label="Serial mới trong kho" value={n} onChange={setN} options={[['', 'Chọn serial'], ...((devs.data as any[]) ?? []).filter((d) => d.type === 'REGULAR').map((d) => [d.serial, `${d.serial}, ${d.model}`] as [string, string])]} />
      <div className="acts l"><button className="btn1" disabled={busy || !n} onClick={() => run(() => mm.post(`/api/mm/applications/${a.code}/reassign-device`, { oldSerial: o, newSerial: n }), (r) => { onDone(); return resultText(r, 'Đã gán lại thiết bị.'); })}>Gán lại</button></div>
    </div>
  );
}

/** B3a, CR-HG4-G09b: RM VHT tích 3 mục rà soát, nhập hạn mức, đề xuất, ý kiến; lưu nháp hoặc trình. */
function TscReview({ e, kind, needLimits, onDone }: { e: any; kind: 'applications' | 'change-requests'; needLimits: boolean; onDone: () => void }) {
  const [ck, setCk] = useState<any>(e.rmvChecks ?? { eff: false, branchOpinion: false, risk: false });
  const [lim, setLim] = useState<any>(e.rmvLimits ?? { lim: 200_000_000, limTx: 50_000_000, mon: 3, hold: 'KHONG' });
  const [prop, setProp] = useState(e.rmvProposal ?? 'APPROVE');
  const [note, setNote] = useState(e.rmvNote ?? '');
  const { busy, run } = useRun();
  const body = () => ({ checks: ck, limits: needLimits || e.needLimits ? { ...lim, lim: Number(lim.lim), limTx: Number(lim.limTx) } : undefined, proposal: prop, note });
  const all = ck.eff && ck.branchOpinion && ck.risk;
  return (
    <div className="store">
      <b>B3a, RM VHT thẩm định</b>
      <Check label="Đã rà soát hiệu quả POS" checked={ck.eff} onChange={(v) => setCk({ ...ck, eff: v })} />
      <Check label="Đã xem ý kiến chi nhánh" checked={ck.branchOpinion} onChange={(v) => setCk({ ...ck, branchOpinion: v })} />
      <Check label="Đã rà soát rủi ro" checked={ck.risk} onChange={(v) => setCk({ ...ck, risk: v })} />
      {(needLimits || e.needLimits) && <div className="grid">
        <Text label="Hạn mức giao dịch/ngày (đ)" type="number" value={lim.lim} onChange={(v) => setLim({ ...lim, lim: v })} />
        <Text label="Hạn mức/giao dịch (đ)" type="number" value={lim.limTx} onChange={(v) => setLim({ ...lim, limTx: v })} />
      </div>}
      <Select label="Đề xuất" value={prop} onChange={setProp} options={[['APPROVE', 'Đề xuất phê duyệt'], ['REJECT', 'Đề xuất từ chối']]} />
      <Area label="Ý kiến thẩm định (tối đa 1.000 ký tự)" value={note} onChange={setNote} />
      <div className="acts l">
        <button className="btn2" disabled={busy} onClick={() => run(() => mm.put(`/api/mm/${kind}/${e.code}/rmv-draft`, body()), () => { onDone(); return 'Đã lưu nháp.'; })}>Lưu nháp</button>
        <button className="btn1" disabled={busy || !all} title={all ? '' : 'Tích đủ 3 mục rà soát'} onClick={() => run(() => mm.post(`/api/mm/${kind}/${e.code}/rmv-submit`, body(), { ifMatch: e.version }), (r) => { onDone(); return resultText(r); })}>Trình KSV VHT</button>
      </div>
    </div>
  );
}

/** B3b: KSV VHT phê duyệt, có thể điều chỉnh hạn mức (audit TSC_LIMITS_ADJUSTED). */
function TscApprove({ e, kind, onDone }: { e: any; kind: 'applications' | 'change-requests'; onDone: () => void }) {
  const has = !!e.rmvLimits;
  const [lim, setLim] = useState<any>(e.rmvLimits ?? {});
  const [note, setNote] = useState('');
  const { busy, run } = useRun();
  return (
    <div className="store">
      <b>B3b, KSV VHT phê duyệt</b>
      <span className="muted">Đề xuất RM VHT: {e.rmvProposal === 'REJECT' ? 'từ chối' : 'phê duyệt'}. {e.rmvNote}</span>
      {has && <div className="grid">
        <Text label="Hạn mức/ngày (đ)" type="number" value={lim.lim} onChange={(v) => setLim({ ...lim, lim: v })} />
        <Text label="Hạn mức/giao dịch (đ)" type="number" value={lim.limTx} onChange={(v) => setLim({ ...lim, limTx: v })} />
      </div>}
      <Area label="Ý kiến (để trống: Phê duyệt theo đề xuất RM VHT)" value={note} onChange={setNote} />
      <div className="acts l"><button className="btn1" disabled={busy} onClick={() => run(() => mm.post(`/api/mm/${kind}/${e.code}/approve`, { note: note || undefined, ...(has ? { limits: { ...lim, lim: Number(lim.lim), limTx: Number(lim.limTx) } } : {}) }, { ifMatch: e.version }), (r) => { onDone(); return resultText(r); })}>Phê duyệt</button></div>
    </div>
  );
}

// ------------------------------------------------------------------ khai báo merchant mới (UC-MM-02)
function Declare() {
  const [tax, setTax] = useState('0101234567');
  const [cust, setCust] = useState<any>(null);
  const [svc, setSvc] = useState<any>({ qr: true, pos: true, aio: true, aioType: 'REGULAR' });
  const [stores, setStores] = useState<any[]>([]);
  const [admin, setAdmin] = useState<any>({});
  const [note, setNote] = useState('Khách hàng kinh doanh thực tế, đã xác minh tại điểm bán.');
  const [eff, setEff] = useState('Khách hàng chiến lược của chi nhánh');
  const devs = useLoad(() => mm.get('/api/mm/devices?status=IN_STOCK'), []);
  const { busy, run } = useRun();
  const look = () => run(() => mm.get(`/api/mm/lookup?idNo=${encodeURIComponent(tax.trim())}`), (r: any) => {
    setCust(r);
    const c = r.customer;
    setStores([{ name: (c.storeName ?? c.name).toUpperCase().slice(0, 40), address: c.address, accountNo: c.accounts[0]?.no ?? '', posQty: 1, aioQty: 1, loaQty: 1, revenue: 900_000_000, serial: '' }]);
    setAdmin({ name: c.rep.name, phone: c.rep.phone, email: c.rep.email });
    return r.warnings?.map((w: any) => w.message).join(' ') || `Tìm thấy CIF ${c.cif}.`;
  });
  const upd = (i: number, k: string, v: any) => setStores(stores.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const create = () => run(() => mm.post('/api/mm/applications', {
    taxCode: tax.trim(), svc, admin, rmNote: note, efficiencyNote: eff,
    stores: stores.map((s) => ({
      name: s.name, address: s.address, accountNo: s.accountNo, revenue: Number(s.revenue) || 0,
      ...(svc.aioType === 'REGULAR' ? { posQty: Number(s.posQty) || 0, devices: s.serial ? [{ serial: s.serial }] : [] } : {}),
      ...(svc.aioType === 'AIO' ? { aioQty: Number(s.aioQty) || 0 } : {}), ...(svc.loa ? { loaQty: Number(s.loaQty) || 0 } : {}),
    })),
  }), (r: any) => { go(`/mm/app/${r.application.code}`); return ['Đã tạo hồ sơ.', ...(r.warnings ?? []).map((w: any) => w.message)].join(' '); });
  const accts: Array<[string, string]> = (cust?.customer.accounts ?? []).map((x: any) => [x.no, `${x.no} (${x.branches.join(', ')})`]);
  const freeDevs = ((devs.data as any[]) ?? []).filter((d) => d.type === 'REGULAR');
  return (
    <>
      <div className="crumb"><a onClick={() => go('/mm/merchants')}>Danh sách merchant</a> / Khai báo merchant mới</div>
      <h1>Khai báo merchant mới</h1>
      <section className="card">
        <h2>1. Tra cứu khách hàng</h2>
        <div className="hd"><div style={{ flex: 1 }}><Text label="MST hoặc số ĐKKD" value={tax} onChange={setTax} hint="Khách hàng phải có CIF (BR-01). Mẫu: 0101234567 ABC, 0109988776 Minh Phát, 0106665554 Du lịch Q" /></div><button className="btn1" disabled={busy} onClick={look}>Tra cứu</button></div>
        {cust && <KV items={[['Khách hàng', cust.customer.name], ['CIF', cust.customer.cif], ['Loại hình', cust.customer.bizType], ['Địa chỉ', cust.customer.address], ['MCC', cust.customer.mcc], ['Người đại diện', `${cust.customer.rep.name}, ${cust.customer.rep.title}`]]} />}
      </section>
      {cust && (
        <>
          <section className="card">
            <h2>2. Dịch vụ</h2>
            <div className="grid">
              <Check label="VietQR" checked={svc.qr} onChange={(v) => setSvc({ ...svc, qr: v })} />
              <Check label="Thanh toán thẻ qua POS" checked={svc.pos} onChange={(v) => setSvc({ ...svc, pos: v, aio: v, aioType: v ? svc.aioType || 'REGULAR' : '' })} />
              <Check label="Loa thông báo" checked={!!svc.loa} onChange={(v) => setSvc({ ...svc, loa: v })} />
            </div>
            {svc.pos && <Select label="Thiết bị" value={svc.aioType} onChange={(v) => setSvc({ ...svc, aioType: v, aioProvider: v === 'AIO' ? 'NCC B' : undefined })} options={[['REGULAR', 'POS thông thường (chi nhánh gán serial)'], ['AIO', 'POS All in One (NCC lắp đặt)']]} />}
          </section>
          <section className="card">
            <h2>3. Điểm bán, tài khoản, thiết bị</h2>
            {stores.map((s, i) => (
              <div key={i} className="store"><div className="grid">
                <Text label="Tên điểm bán" value={s.name} onChange={(v) => upd(i, 'name', v)} />
                <Text label="Địa chỉ" value={s.address} onChange={(v) => upd(i, 'address', v)} />
                <Select label="Tài khoản nhận tiền (theo CIF, BR-19)" value={s.accountNo} onChange={(v) => upd(i, 'accountNo', v)} options={accts} />
                <Text label="Doanh thu dự kiến/tháng (đ)" type="number" value={s.revenue} onChange={(v) => upd(i, 'revenue', v)} />
                {svc.aioType === 'REGULAR' && svc.pos && <Select label="Serial máy POS trong kho chi nhánh (BR-22)" value={s.serial} onChange={(v) => upd(i, 'serial', v)} options={[['', 'Chọn serial'], ...freeDevs.map((d) => [d.serial, `${d.serial}, ${d.model}`] as [string, string])]} />}
                {svc.aioType === 'AIO' && svc.pos && <Text label="Số máy All in One" type="number" value={s.aioQty} onChange={(v) => upd(i, 'aioQty', v)} />}
                {svc.loa && <Text label="Số loa" type="number" value={s.loaQty} onChange={(v) => upd(i, 'loaQty', v)} />}
              </div></div>
            ))}
            <div><button className="btn2 sm" onClick={() => setStores([...stores, { ...stores[0], name: '', serial: '' }])}>+ Thêm điểm bán</button></div>
          </section>
          <section className="card">
            <h2>4. Quản trị viên, thẩm định</h2>
            <div className="grid">
              <Text label="Quản trị viên" value={admin.name} onChange={(v) => setAdmin({ ...admin, name: v })} />
              <Text label="Số điện thoại" value={admin.phone} onChange={(v) => setAdmin({ ...admin, phone: v })} />
              <Text label="Email" value={admin.email} onChange={(v) => setAdmin({ ...admin, email: v })} />
            </div>
            <Area label="Kết quả thẩm định của RM (BR-13)" value={note} onChange={setNote} />
            {svc.pos && <Area label="Ghi chú hiệu quả POS (bắt buộc khi lỗ, MSG-M21)" value={eff} onChange={setEff} />}
            <div className="acts"><button className="btn2" onClick={() => go('/mm/queue')}>Hủy</button><button className="btn1" disabled={busy} onClick={create}>Lưu hồ sơ</button></div>
          </section>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------ yêu cầu sau onboarding
function CrDetail({ code }: { code: string }) {
  const q = useLoad(() => mm.get(`/api/mm/change-requests/${code}`), [code]);
  return (
    <Loading q={q}>{() => {
      const c = q.data as any;
      const acts: string[] = c.allowedActions;
      const done = () => { q.reload(); refreshAll(); };
      return (
        <>
          <div className="crumb"><a onClick={() => go('/mm/queue?tab=yc')}>Hồ sơ yêu cầu</a> / {c.code}</div>
          <div className="hd"><h1>{c.code}, {c.title}</h1><LaneChip lane={c.lane} /><StatusChip status={c.status} text={c.statusText} />{c.tscStep && <span className="chip b">{c.tscStep}</span>}</div>
          <div className="row">
            <section className="col">
              <section className="card"><KV items={[['Loại', c.type === 'ADD_STORE' ? 'Thêm điểm bán' : 'Đăng ký thêm dịch vụ'], ['Làn', `${c.laneName}, ${c.score} điểm`], ['Hình thức ký', c.signMode], ['Cần hạn mức (G-12)', c.needLimits ? 'Có' : 'Không'], ['Người duyệt', c.approvedBy], ['Ngày tạo', fmtTime(c.createdAt)]]} />
                {(c.snapshot ?? []).map((x: any, i: number) => <div key={i} className="muted">{x.field}: {Array.isArray(x.before) ? x.before.join(', ') : String(x.before ?? '')} → {Array.isArray(x.after) ? x.after.join(', ') : String(x.after)}</div>)}
              </section>
              <section className="card"><h2>Lịch sử</h2><Timeline items={c.history} /></section>
            </section>
            <aside className="side"><section className="card"><h3>Thao tác</h3>
              {!acts.length && <span className="muted">Không có thao tác cho vai của bạn ở bước này.</span>}
              {(acts.includes('RMV_SUBMIT') || acts.includes('RMV_SAVE_DRAFT')) && <TscReview e={c} kind="change-requests" needLimits={!!c.needLimits} onDone={done} />}
              {c.need === 'TSC_KSV' && acts.includes('APPROVE') && <TscApprove e={c} kind="change-requests" onDone={done} />}
              <ActionButtons actions={acts} spec={CR_ACTS} base={`/api/mm/change-requests/${c.code}`} version={c.version} onDone={done} skip={c.need === 'TSC_KSV' ? ['APPROVE'] : []} />
            </section></aside>
          </div>
        </>
      );
    }}</Loading>
  );
}

// ------------------------------------------------------------------ giao lắp (UC-MM-07)
function InstDetail({ code }: { code: string }) {
  const q = useLoad(() => mm.get(`/api/mm/install-requests/${code}`), [code]);
  const devs = useLoad(() => mm.get('/api/mm/devices?status=IN_STOCK'), []);
  const [as, setAs] = useState<{ storeId: string; serial: string }>({ storeId: '', serial: '' });
  const { busy, run } = useRun();
  const r = getSession('mm')!.user.role;
  return (
    <Loading q={q}>{() => {
      const x = q.data as any;
      const done = () => { q.reload(); devs.reload(); refreshAll(); };
      return (
        <>
          <div className="crumb"><a onClick={() => go('/mm/queue?tab=gl')}>Hồ sơ yêu cầu</a> / {x.code}</div>
          <div className="hd"><h1>{x.code}, {{ GL: 'giao lắp POS thông thường', LD: 'lắp đặt POS All in One', KL: 'kết nối loa thông báo' }[x.kind as 'GL']}</h1><StatusChip status={x.status} text={x.statusText} /></div>
          <div className="row">
            <section className="col">
              <section className="card"><KV items={[['Đơn vị thực hiện', x.vendor ?? 'Chi nhánh'], ['Mã đơn đối tác', x.vendorRef], ['Gửi đối tác', x.sendStatus], ['Lịch hẹn', x.appointmentAt ? (x.appointmentAt.includes('T') ? fmtTime(x.appointmentAt) : x.appointmentAt) : ''], ['Hạn SLA', fmtTime(x.slaDue)], ['Hoàn tất', fmtTime(x.doneAt)]]} /></section>
              <section className="card"><h2>Thiết bị theo điểm bán</h2>
                <Table rows={x.items ?? []} cols={[['Điểm bán', (i: any) => i.storeId], ['Số máy', (i: any) => i.qty], ['Serial', (i: any) => (i.serials ?? []).join(', ') || <span className="chip v">Chưa gán</span>], ['TID', (i: any) => (i.tids ?? []).join(', ')]]} />
              </section>
              <section className="card"><h2>Lịch sử</h2><Timeline items={x.history} /></section>
            </section>
            <aside className="side"><section className="card"><h3>Thao tác</h3>
              {x.allowedActions.includes('ASSIGN') && (
                <div className="store"><b>Gán thiết bị (BR-22)</b>
                  <Select label="Điểm bán" value={as.storeId} onChange={(v) => setAs({ ...as, storeId: v })} options={[['', 'Chọn điểm bán'], ...(x.items ?? []).map((i: any) => [i.storeId, i.storeId] as [string, string])]} />
                  <Select label="Serial trong kho" value={as.serial} onChange={(v) => setAs({ ...as, serial: v })} options={[['', 'Chọn serial'], ...((devs.data as any[]) ?? []).filter((d) => d.type === 'REGULAR').map((d) => [d.serial, `${d.serial}, ${d.model}`] as [string, string])]} />
                  <div className="acts l"><button className="btn1" disabled={busy || !as.storeId || !as.serial} onClick={() => run(() => mm.post(`/api/mm/install-requests/${x.code}/assign`, as), (res) => { done(); return resultText(res); })}>Gán</button></div>
                </div>
              )}
              <ActionButtons actions={x.allowedActions} spec={INS_ACTS} base={`/api/mm/install-requests/${x.code}`} version={x.version} onDone={done} />
              {x.status === 'cho_kh' && <div className="note b">Đã gửi OTP cho quản trị viên merchant. Khách hàng xác nhận trên MA.</div>}
              {x.sendStatus === 'FAILED' && ['RM', 'GDV'].includes(r) && <button className="btn2" disabled={busy} onClick={() => run(() => mm.post(`/api/mm/install-requests/${x.code}/resend`), () => { done(); return 'Đã gửi lại đối tác.'; })}>Gửi lại đối tác</button>}
              {['LD', 'KL'].includes(x.kind) && x.status !== 'xong' && <div className="muted">Đối tác cập nhật trạng thái qua callback. Demo: Công cụ giả lập, Đối tác lắp đặt.</div>}
              {!x.allowedActions.length && x.kind === 'GL' && <span className="muted">Không có thao tác cho vai của bạn.</span>}
            </section></aside>
          </div>
        </>
      );
    }}</Loading>
  );
}

// ------------------------------------------------------------------ BGĐ ký số theo lô
function SignBatch() {
  const apps = useLoad(() => mm.get('/api/mm/applications?mine=true'), []);
  const crs = useLoad(() => mm.get('/api/mm/change-requests'), []);
  const [sel, setSel] = useState<string[]>([]);
  const { busy, run } = useRun();
  const rows = [
    ...((apps.data as any[]) ?? []).filter((a) => a.allowedActions.includes('BANK_SIGN')).map((a) => ({ type: 'APPLICATION', code: a.code, title: `Hợp đồng ${a.contractNo ?? ''}, ${a.info?.name}`, lane: a.lane })),
    ...((crs.data as any[]) ?? []).filter((c) => c.allowedActions?.includes('BANK_SIGN')).map((c) => ({ type: 'CHANGE_REQUEST', code: c.code, title: `Phụ lục: ${c.title}`, lane: c.lane })),
  ];
  return (
    <>
      <h1>Ký số văn bản</h1>
      <span className="muted">Hợp đồng, phụ lục chờ BGĐ CN ký số. Làn Xanh: ký xong hệ thống tự duyệt.</span>
      <Table rows={rows} empty="Không có văn bản chờ ký." cols={[
        ['', (r: any) => <input type="checkbox" checked={sel.includes(r.code)} onChange={(e) => setSel(e.target.checked ? [...sel, r.code] : sel.filter((x) => x !== r.code))} aria-label={`Chọn ${r.code}`} />],
        ['Mã', (r: any) => <a onClick={() => go(r.type === 'APPLICATION' ? `/mm/app/${r.code}` : `/mm/cr/${r.code}`)}>{r.code}</a>], ['Văn bản', (r: any) => r.title], ['Làn', (r: any) => <LaneChip lane={r.lane} />],
      ]} />
      <div className="acts l">
        <button className="btn2" onClick={() => setSel(rows.map((r) => r.code))} disabled={!rows.length}>Chọn tất cả</button>
        <button className="btn1" disabled={busy || !sel.length} onClick={() => run(() => mm.post('/api/mm/sign/batch', { items: rows.filter((r) => sel.includes(r.code)).map((r) => ({ type: r.type, code: r.code })), certificate: 'USB token BGĐ' }), (r: any) => { setSel([]); apps.reload(); crs.reload(); refreshAll(); return `Đã ký ${r.signed ?? sel.length} văn bản.`; })}>Ký số {sel.length || ''} văn bản</button>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ merchant
function Merchants() {
  const q = useLoad(() => mm.get('/api/mm/merchants'), []);
  return (
    <>
      <div className="hd"><h1>Danh sách merchant</h1>{getSession('mm')!.user.role === 'RM' && <button className="btn1" onClick={() => go('/mm/new')}>+ Khai báo merchant mới</button>}</div>
      <Loading q={q}>{() => <Table rows={q.data as any[]} onRow={(m: any) => go(`/mm/merchant/${m.mid}`)} cols={[
        ['MID', (m: any) => <b>{m.mid}</b>], ['Tên', (m: any) => m.name], ['Làn', (m: any) => <LaneChip lane={m.lane} />], ['Dịch vụ', (m: any) => svcNames(m.svc).join(', ')],
        ['Kênh', (m: any) => m.channel], ['Người duyệt', (m: any) => m.approvedBy], ['Trạng thái', (m: any) => <StatusChip status={m.status} text={m.status === 'ACTIVE' ? 'Hoạt động' : 'Đã đóng'} />],
      ]} />}</Loading>
    </>
  );
}
function MerchantDetail({ mid }: { mid: string }) {
  const q = useLoad(() => mm.get(`/api/mm/merchants/${mid}`), [mid]);
  return (
    <Loading q={q}>{() => {
      const m = q.data as any;
      return (
        <>
          <div className="crumb"><a onClick={() => go('/mm/merchants')}>Danh sách merchant</a> / {m.mid}</div>
          <div className="hd"><h1>{m.mid}, {m.name}</h1><LaneChip lane={m.lane} /><StatusChip status={m.status} text={m.status === 'ACTIVE' ? 'Hoạt động' : 'Đã đóng'} /></div>
          {m.closeReason && <div className="note d">Đã đóng {fmtTime(m.closedAt)}: {m.closeReason}</div>}
          <section className="card"><KV items={[['MST', m.taxCode], ['CIF', m.cif], ['MCC', m.mcc], ['Điểm rủi ro', m.score], ['Chi nhánh', m.branchName], ['Hợp đồng', m.contractNo], ['Người duyệt', m.approvedBy], ['Ngày duyệt', fmtDate(m.approvedAt)], ['Hạn mức', m.limits ? `${fmtMoney(m.limits.lim)}/ngày` : ''], ['Dịch vụ', svcNames(m.svc).join(', ')]]} /></section>
          <section className="card"><h2>Điểm bán</h2><Table rows={m.stores} cols={[['Điểm bán', (s: any) => <><b>{s.name}</b><div className="muted">{s.address}</div></>], ['TK', (s: any) => s.account_no], ['VAC', (s: any) => <span className="mono">{s.vac}</span>], ['PTTT', (s: any) => JSON.parse(s.pttt).join(', ')], ['Loa', (s: any) => s.loa_qty], ['Trạng thái', (s: any) => s.status]]} /></section>
          <section className="card"><h2>Terminal (MID/TID)</h2><Table rows={m.terminals} empty="Chưa có TID." cols={[['TID', (t: any) => <span className="mono">{t.tid}</span>], ['Serial', (t: any) => t.serial], ['Điểm bán', (t: any) => t.store_id], ['Trạng thái', (t: any) => t.status]]} /></section>
          <section className="card"><h2>Lịch sử</h2><Timeline items={m.history} /></section>
        </>
      );
    }}</Loading>
  );
}

// ------------------------------------------------------------------ giám sát, cảnh báo (UC-MM-11)
function Alerts() {
  const q = useLoad(() => mm.get('/api/mm/alerts'), []);
  const r = getSession('mm')!.user.role;
  const canScan = ['TSC_KSV', 'TSC_ADMIN'].includes(r);
  const cfg = useLoad(() => (canScan ? mm.get('/api/mm/scan-config') : Promise.resolve(null)), [canScan]);
  const [edit, setEdit] = useState(false);
  const { busy, run } = useRun();
  return (
    <>
      <div className="hd"><h1>Giám sát, cảnh báo</h1>
        {canScan && <><button className="btn2" onClick={() => setEdit(true)}>Cấu hình quét</button><button className="btn1" disabled={busy} onClick={() => run(() => mm.post('/api/mm/scan/run'), (x: any) => { q.reload(); refreshAll(); return `${resultText(x, 'Đã quét.')} Tạo ${x.created?.length ?? 0} cảnh báo.`; })}>Quét ngay</button></>}
      </div>
      {!canScan && <div className="muted">Cấu hình quét và Quét ngay do TSC thực hiện (G-14b).</div>}
      <Loading q={q}>{() => {
        const d = q.data as any;
        return (
          <>
            <div className="kpi">
              <section className="card"><span className="muted">Đang mở</span><span className="v">{d.stats.open}</span></section>
              <section className="card"><span className="muted">Chờ khách hàng</span><span className="v">{d.stats.waitingCustomer}</span></section>
              <section className="card"><span className="muted">Đã đóng</span><span className="v">{d.stats.closed}</span></section>
              <section className="card"><span className="muted">Merchant đã đóng</span><span className="v">{d.stats.merchantsClosed}</span></section>
            </div>
            <Table rows={d.items} empty="Chưa có cảnh báo. Thêm sự kiện ở Công cụ giả lập rồi Quét ngay." onRow={(a: any) => go(`/mm/alert/${a.code}`)} cols={[
              ['Mã', (a: any) => <b>{a.code}</b>], ['Merchant', (a: any) => <>{a.merchantName}<div className="muted">{a.mid}</div></>], ['Nội dung', (a: any) => a.title],
              ['Mức', (a: any) => <span className={`chip ${a.severity === 'HIGH' ? 'd' : 'v'}`}>{a.severity === 'HIGH' ? 'Cao' : 'Trung bình'}</span>],
              ['Làn', (a: any) => <>{a.laneBefore} → {a.laneAfter}</>], ['Trạng thái', (a: any) => <StatusChip status={a.status} text={a.statusText} />], ['', (a: any) => a.mine ? <span className="chip b">Chờ tôi</span> : null],
            ]} />
          </>
        );
      }}</Loading>
      {edit && cfg.data && <ScanConfig c={cfg.data} onClose={() => setEdit(false)} onDone={() => { setEdit(false); cfg.reload(); }} />}
    </>
  );
}
function ScanConfig({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<any>({ cycleX: c.cycleX, cycleV: c.cycleV, cycleD: c.cycleD, samplePct: c.samplePct });
  const { busy, run } = useRun();
  return (
    <Modal title="Cấu hình quét giám sát" onClose={onClose}>
      <div className="grid">
        <Text label="Chu kỳ rà soát làn Xanh (tháng)" type="number" value={v.cycleX} onChange={(x) => setV({ ...v, cycleX: x })} />
        <Text label="Làn Vàng (tháng)" type="number" value={v.cycleV} onChange={(x) => setV({ ...v, cycleV: x })} />
        <Text label="Làn Đỏ (tháng)" type="number" value={v.cycleD} onChange={(x) => setV({ ...v, cycleD: x })} />
        <Text label="Tỷ lệ chọn mẫu hồ sơ Xanh tự duyệt (%)" type="number" value={v.samplePct} onChange={(x) => setV({ ...v, samplePct: x })} />
      </div>
      <div className="muted">Cập nhật lần cuối: {c.updatedBy ?? 'mặc định'} {fmtTime(c.updatedAt)}</div>
      <div className="acts"><button className="btn2" onClick={onClose}>Hủy</button><button className="btn1" disabled={busy} onClick={() => run(() => mm.put('/api/mm/scan-config', { cycleX: +v.cycleX, cycleV: +v.cycleV, cycleD: +v.cycleD, samplePct: +v.samplePct, version: c.version }), () => { onDone(); return 'Đã lưu cấu hình.'; })}>Lưu</button></div>
    </Modal>
  );
}
function AlertDetail({ code }: { code: string }) {
  const q = useLoad(() => mm.get(`/api/mm/alerts/${code}`), [code]);
  return (
    <Loading q={q}>{() => {
      const a = q.data as any;
      const done = () => { q.reload(); refreshAll(); };
      return (
        <>
          <div className="crumb"><a onClick={() => go('/mm/alerts')}>Giám sát, cảnh báo</a> / {a.code}</div>
          <div className="hd"><h1>{a.code}, {a.title}</h1><StatusChip status={a.status} text={a.statusText} /></div>
          <div className="row">
            <section className="col">
              <section className="card"><KV items={[['Loại', a.kind === 'SK' ? 'Sự kiện' : 'Rà soát hồ sơ'], ['Quy tắc', a.ruleKey], ['Nguồn', a.source], ['Chi tiết', a.detail], ['Mức độ', a.severity === 'HIGH' ? 'Cao' : 'Trung bình'],
                ['Điểm', `${a.scoreBefore ?? ''} → ${a.scoreAfter ?? ''}`], ['Làn', `${a.laneBefore ?? ''} → ${a.laneAfter ?? ''}`], ['Đề xuất', a.proposal === 'CLOSE' ? 'Đóng merchant' : a.proposal], ['Ghi chú RM', a.rmNote], ['Tạo', fmtTime(a.createdAt)]]} />
                <div className="muted">Làn mới chỉ áp dụng khi KSV CN xác nhận.</div>
              </section>
              {a.supplement && <section className="card"><h2>Yêu cầu khách hàng bổ sung {a.supplement.code}</h2><KV items={[['Tiêu đề', a.supplement.title], ['Nội dung', a.supplement.body], ['Hạn', fmtDate(a.supplement.dueAt)], ['Trạng thái', a.supplement.status], ['Tài liệu KH gửi', (a.supplement.files ?? []).join(', ')], ['Gửi lúc', fmtTime(a.supplement.submittedAt)]]} /></section>}
              <section className="card"><h2>Lịch sử</h2><Timeline items={a.history} /></section>
            </section>
            <aside className="side"><section className="card"><h3>Thao tác</h3>
              {!a.allowedActions.length && <span className="muted">Không có thao tác cho vai của bạn ở bước này.</span>}
              <ActionButtons actions={a.allowedActions} spec={AL_ACTS} base={`/api/mm/alerts/${a.code}`} version={a.version} onDone={done} />
            </section></aside>
          </div>
        </>
      );
    }}</Loading>
  );
}

function Devices() {
  const q = useLoad(() => mm.get('/api/mm/devices'), []);
  const ST: Record<string, string> = { IN_STOCK: 'Trong kho', RESERVED: 'Đã giữ cho hồ sơ', IN_USE: 'Đang dùng', FAULTY: 'Lỗi, bảo hành' };
  return (
    <>
      <h1>Thiết bị POS, MID/TID</h1>
      <Loading q={q}>{() => <Table rows={q.data as any[]} cols={[['Serial', (d: any) => <span className="mono">{d.serial}</span>], ['Model', (d: any) => d.model], ['Loại', (d: any) => d.type], ['Kho', (d: any) => d.stock_branch], ['TID', (d: any) => d.tid ?? ''], ['Trạng thái', (d: any) => <StatusChip status={d.status === 'IN_STOCK' ? 'b' : d.status === 'FAULTY' ? 'REJECTED' : 'ACTIVE'} text={ST[d.status] ?? d.status} />], ['Ghi chú', (d: any) => d.ref ?? d.note ?? '']]} />}</Loading>
    </>
  );
}
