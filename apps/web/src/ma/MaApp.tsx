/**
 * MA (Merchant App): khách hàng. Chỉ dùng dữ liệu API /api/ma (maView, BR-26): không có làn, điểm, lý do nội bộ, người duyệt.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, getSession, ma, msgText, request, resultText, setSession, sim } from '../api';
import {
  Area, Check, Field, FilePick, fmtDate, fmtTime, go, KV, Loading, Modal, Opt, Qr, refreshAll, Select, StatusChip, Steps, Table, Text, Timeline, useLoad, useRoute, useRun, useSession, useToast,
} from '../ui';

const MA_USERS: Array<[string, string]> = [
  ['0912345789', 'CÔNG TY TNHH ABC, có CIF (Xanh)'],
  ['0903112456', 'HKD Bar Luna, ký iPay (Vàng)'],
  ['0988456123', 'CP Du lịch Sao Việt (Đỏ khi có thẻ)'],
  ['0911555777', 'CP BĐS Phú Gia (MATCH)'],
  ['0904222333', 'Du lịch Q (kiểm tra giấy tờ)'],
  ['0936818818', 'Thời trang An Phát, merchant'],
  ['0977888221', 'Tạp hóa Minh An, merchant'],
  ['0904000669', 'Khách sạn Hồ Tây, merchant'],
  ['0912000789', 'Nhà hàng Phố Cổ, merchant'],
];

/** Yêu cầu ký đang chờ (eFast, iPay) theo mã hồ sơ, yêu cầu; giữ qua lần chuyển màn hình. */
const pendingSign = new Map<string, { signRequestId: string; channel: string; expiresAt: string }>();

export function MaApp() {
  const s = useSession('ma');
  const { parts } = useRoute();
  if (!s) return <MaLogin />;
  const v = parts[1] ?? 'home';
  const body: Record<string, () => ReactNode> = {
    home: () => <MaHome />,
    apply: () => <Apply code={parts[2]} />,
    app: () => <AppDetail code={parts[2]} />,
    records: () => <Records />,
    merchant: () => (parts[3] === 'add-store' ? <AddStore mid={parts[2]} /> : parts[3] === 'add-service' ? <AddService mid={parts[2]} /> : <Merchant mid={parts[2]} />),
    cr: () => <CrDetail code={parts[2]} />,
    installs: () => <Installs />,
    notices: () => <Notices />,
  };
  return (
    <div className="shell">
      <MaNav cur={v} />
      <main className="main"><div className="wrap">{(body[v] ?? body.home)()}</div></main>
    </div>
  );
}

function MaNav({ cur }: { cur: string }) {
  const s = getSession('ma')!;
  const ms = useLoad(() => ma.get('/api/ma/merchants'), []);
  const ins = useLoad(() => ma.get('/api/ma/install-requests'), []);
  const rs = useLoad(() => ma.get('/api/ma/supplements'), []);
  const nIns = ((ins.data as any[]) ?? []).filter((x) => x.status === 'cho_kh').length;
  const nRs = ((rs.data as any[]) ?? []).filter((x) => x.status === 'OPEN').length;
  const b = (v: string, label: ReactNode, path = `/ma/${v}`, badge?: number) => (
    <button aria-current={cur === v ? 'page' : undefined} onClick={() => go(path)}>{label}{badge ? <span className="badge">{badge}</span> : null}</button>
  );
  return (
    <nav className="nav" aria-label="Menu MA">
      <div className="brand">VietinBank <span>| Merchant</span><small>MAP Smart Onboarding</small></div>
      {b('home', 'Trang chủ', '/ma')}
      {b('apply', 'Đăng ký dịch vụ', '/ma/apply')}
      {b('records', 'Hồ sơ của tôi')}
      {((ms.data as any[]) ?? []).map((m) => (
        <button key={m.mid} aria-current={cur === 'merchant' && location.hash.includes(m.mid) ? 'page' : undefined} onClick={() => go(`/ma/merchant/${m.mid}`)}>Merchant {m.mid}</button>
      ))}
      {b('installs', 'Thiết bị, lắp đặt', '/ma/installs', nIns)}
      {b('notices', 'Thông báo bổ sung', '/ma/notices', nRs)}
      <button onClick={() => setSession('ma', null)}>Đăng xuất</button>
      <div className="who">{s.user.name}<br />{s.user.phone}</div>
    </nav>
  );
}

// ------------------------------------------------------------------ đăng nhập
function MaLogin() {
  const [phone, setPhone] = useState('0912345789');
  const [pw, setPw] = useState('Abc@1234');
  const { busy, run } = useRun();
  const login = (p = phone) => run(async () => {
    const r = await request(null, 'POST', '/api/ma/auth/login', { phone: p, password: pw });
    setSession('ma', r);
    refreshAll();
  });
  return (
    <div className="auth">
      <section className="card">
        <div><h1>Đăng nhập MA</h1><span className="muted">Nền tảng quản lý Merchant của VietinBank</span></div>
        <form style={{ display: 'flex', flexDirection: 'column', gap: 12 }} onSubmit={(e) => { e.preventDefault(); login(); }}>
          <Text label="Số điện thoại" value={phone} onChange={setPhone} />
          <Text label="Mật khẩu" type="password" value={pw} onChange={setPw} hint="Tài khoản mẫu dùng mật khẩu Abc@1234. Sai 5 lần sẽ khóa tài khoản (NFR-03)." />
          <button className="btn1" disabled={busy}>Đăng nhập</button>
        </form>
        <h3>Tài khoản mẫu</h3>
        <div className="pick">{MA_USERS.map(([p, t]) => <button key={p} className="pickb" onClick={() => { setPhone(p); login(p); }}><b>{p}</b><span>{t}</span></button>)}</div>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ trang chủ
function MaHome() {
  const ms = useLoad(() => ma.get('/api/ma/merchants'), []);
  const apps = useLoad(() => ma.get('/api/ma/applications'), []);
  const ins = useLoad(() => ma.get('/api/ma/install-requests'), []);
  const rs = useLoad(() => ma.get('/api/ma/supplements'), []);
  const s = getSession('ma')!;
  const todoIns = ((ins.data as any[]) ?? []).filter((x) => x.status === 'cho_kh');
  const todoRs = ((rs.data as any[]) ?? []).filter((x) => x.status === 'OPEN');
  return (
    <>
      <div className="hd"><h1>Xin chào, {s.user.name}</h1><button className="btn1" onClick={() => go('/ma/apply')}>+ Đăng ký dịch vụ</button></div>
      {(todoIns.length > 0 || todoRs.length > 0) && (
        <section className="card">
          <h2>Việc cần bạn xử lý</h2>
          {todoIns.map((x) => <div key={x.code} className="note v"><b>{x.code}</b>: xác nhận đã nhận máy POS bằng OTP. <a onClick={() => go('/ma/installs')}>Xác nhận</a></div>)}
          {todoRs.map((x) => <div key={x.code} className="note v"><b>{x.code}</b>: {x.title}, hạn {fmtDate(x.dueAt)}. <a onClick={() => go('/ma/notices')}>Bổ sung</a></div>)}
        </section>
      )}
      <section className="card">
        <h2>Merchant của bạn</h2>
        <Loading q={ms}>{() => (
          <Table rows={ms.data as any[]} empty="Bạn chưa có merchant. Đăng ký dịch vụ để bắt đầu." onRow={(m: any) => go(`/ma/merchant/${m.mid}`)} cols={[
            ['MID', (m: any) => <b>{m.mid}</b>], ['Tên', (m: any) => m.name], ['Điểm bán', (m: any) => m.stores.length],
            ['Dịch vụ', (m: any) => svcNames(m.svc).join(', ')], ['Trạng thái', (m: any) => <StatusChip status={m.status} text={m.status === 'ACTIVE' ? 'Đang hoạt động' : 'Đã đóng'} />],
          ]} />
        )}</Loading>
      </section>
      <section className="card">
        <h2>Hồ sơ đăng ký dịch vụ</h2>
        <Loading q={apps}>{() => (
          <Table rows={apps.data as any[]} empty="Chưa có hồ sơ." onRow={(a: any) => go(a.status === 'draft' ? `/ma/apply/${a.code}` : `/ma/app/${a.code}`)} cols={[
            ['Mã', (a: any) => <b>{a.code}</b>], ['Doanh nghiệp', (a: any) => a.info?.name ?? 'Chưa nhập MST'], ['Dịch vụ', (a: any) => svcNames(a.svc).join(', ')],
            ['Trạng thái', (a: any) => <StatusChip status={a.status} text={a.statusText} />], ['Cập nhật', (a: any) => fmtTime(a.updatedAt)],
          ]} />
        )}</Loading>
      </section>
    </>
  );
}

export function svcNames(s: any): string[] {
  if (!s) return [];
  return [
    s.qr && 'VietQR', s.pos && (s.aioType === 'AIO' ? 'POS All in One' : s.aioType === 'REGULAR' ? 'POS thông thường' : 'Thẻ qua POS'),
    s.ecom && 'Ecom', s.intl && 'Thẻ quốc tế', s.loa && 'Loa thông báo', s.installment && 'Trả góp',
  ].filter(Boolean) as string[];
}

// ------------------------------------------------------------------ đăng ký dịch vụ (UC-MA-02 đến UC-MA-05)
const STEP_NAMES = ['Dịch vụ', 'Giấy tờ', 'Điểm bán, tài khoản', 'Ký hợp đồng'];

function Apply({ code }: { code?: string }) {
  const q = useLoad(() => (code ? ma.get(`/api/ma/applications/${code}`) : Promise.resolve(null)), [code]);
  const [step, setStep] = useState(0);
  useEffect(() => { if (!code) setStep(0); }, [code]);
  const a = q.data as any;
  useEffect(() => {
    if (!a) return;
    if (!['draft', 'tra_lai'].includes(a.status)) go(`/ma/app/${a.code}`);
  }, [a]);
  if (code && q.err) return <div className="note d">{q.err.message}</div>;
  if (code && !a) return <span className="spin" />;
  return (
    <>
      <div className="crumb">Đăng ký dịch vụ{a ? ` / ${a.code}` : ''}</div>
      <h1>{a ? `Hồ sơ ${a.code}` : 'Đăng ký dịch vụ thanh toán'}</h1>
      <Steps items={STEP_NAMES} cur={step} />
      {a?.status === 'tra_lai' && a.returnReason && <div className="note v"><b>Hồ sơ cần bổ sung:</b> {a.returnReason}</div>}
      {step === 0 && <StepSvc a={a} onDone={(c) => { if (!code) go(`/ma/apply/${c}`); else q.reload(); setStep(1); }} />}
      {step === 1 && a && <StepDocs a={a} reload={q.reload} onBack={() => setStep(0)} onDone={() => setStep(2)} />}
      {step === 2 && a && <StepStores a={a} reload={q.reload} onBack={() => setStep(1)} onDone={() => { q.reload(); setStep(3); }} />}
      {step === 3 && a && <StepSign a={a} reload={q.reload} onBack={() => setStep(2)} />}
    </>
  );
}

function SvcPicker({ svc, set, lock = {} }: { svc: any; set: (s: any) => void; lock?: any }) {
  const t = (k: string) => set({ ...svc, [k]: !svc[k] });
  return (
    <div className="grid">
      <Opt on={!!svc.qr} onClick={() => !lock.qr && t('qr')} title={`VietQR${lock.qr ? ' (đang dùng)' : ''}`} sub="Nhận tiền qua mã QR in tại quầy." />
      <Opt on={!!svc.pos} onClick={() => !lock.pos && set({ ...svc, pos: !svc.pos, aio: !svc.pos, aioType: svc.pos ? '' : svc.aioType || 'AIO' })} title={`Thanh toán thẻ qua POS${lock.pos ? ' (đang dùng)' : ''}`} sub="Cần chọn thiết bị POS bên dưới." />
      <Opt on={!!svc.loa} onClick={() => !lock.loa && set({ ...svc, loa: !svc.loa, qr: svc.qr || !svc.loa })} title={`Loa thông báo giao dịch${lock.loa ? ' (đang dùng)' : ''}`} sub="Đi kèm VietQR (MSG-S13)." />
      <Opt on={!!svc.installment} onClick={() => !lock.installment && t('installment')} title="Trả góp" sub="Cần Thanh toán thẻ qua POS." />
      {svc.pos && !lock.pos && (
        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <b>Thiết bị POS</b>
          <div className="grid">
            <Opt radio on={svc.aioType === 'AIO'} onClick={() => set({ ...svc, aio: true, aioType: 'AIO', qr: true })} title="POS All in One" sub="Nhà cung cấp lắp đặt, đi kèm VietQR (MSG-S07)." />
            <Opt radio on={svc.aioType === 'REGULAR'} onClick={() => set({ ...svc, aio: true, aioType: 'REGULAR' })} title="POS thông thường" sub="Chi nhánh giao lắp, ký phụ lục cấp thiết bị." />
          </div>
          {svc.aioType === 'AIO' && <Select label="Nhà cung cấp POS All in One" value={svc.aioProvider ?? 'NCC B'} onChange={(v) => set({ ...svc, aioProvider: v })} options={[['NCC A', 'NCC A'], ['NCC B', 'NCC B']]} />}
        </div>
      )}
    </div>
  );
}

function StepSvc({ a, onDone }: { a: any; onDone: (code: string) => void }) {
  const [tax, setTax] = useState(a?.taxCode ?? '');
  const [svc, setSvc] = useState<any>(a?.svc ?? { qr: true });
  const { busy, run } = useRun();
  const toast = useToast();
  const next = () => run(async () => {
    const body = { taxCode: tax.trim(), svc };
    const r = a ? await ma.patch(`/api/ma/applications/${a.code}`, body) : await ma.post('/api/ma/applications', body);
    for (const w of r.warnings ?? []) toast(w.message);
    onDone(a ? a.code : r.application.code);
  });
  return (
    <section className="card">
      <h2>Bước 1. Chọn dịch vụ</h2>
      <Text label="Mã số thuế (hoặc số ĐKKD hộ kinh doanh)" value={tax} onChange={setTax} hint="Mẫu: 0101234567 ABC, 0109876543 Bar Luna, 0105556667 Sao Việt, 8012678901 Cà phê Mộc (chưa có CIF)" />
      <SvcPicker svc={svc} set={setSvc} />
      <div className="acts"><button className="btn1" disabled={busy || !tax.trim()} onClick={next}>Tiếp tục</button></div>
    </section>
  );
}

const OCR_SIM: Array<[string, string]> = [['ok', 'Ảnh rõ, đúng người đại diện'], ['blur', 'Ảnh mờ (MSG-I04)'], ['expired', 'CCCD hết hạn (MSG-I05)'], ['other', 'CCCD người khác (MSG-I06)']];
const ocrBody = (k: string) => (k === 'blur' ? { confidence: 0.5 } : k === 'expired' ? { fields: { expiry: '2025-01-01' } } : k === 'other' ? { fields: { idNo: '001000000000' } } : undefined);

function StepDocs({ a, reload, onBack, onDone }: { a: any; reload: () => void; onBack: () => void; onDone: () => void }) {
  const { busy, run } = useRun();
  const [simK, setSimK] = useState('ok');
  const docs = a.info?.docs ?? {};
  const up = (type: string) => run(() => ma.post(`/api/ma/applications/${a.code}/documents`, { type, fileName: `${type.toLowerCase()}.jpg`, simulate: ocrBody(simK) }), (r: any) => { reload(); return msgText(r.result?.msgCode); });
  const row = (k: 'dkkd' | 'cccd', label: string) => {
    const d = docs[k];
    return (
      <div className="store">
        <div className="hd"><b style={{ flex: 1 }}>{label}</b>
          {d?.verified ? <span className="chip x">✓ {d.source === 'CORE' ? 'Đã có trên hồ sơ VietinBank' : 'Đã kiểm tra'}</span> : d ? <span className="chip d">{msgText(d.msgCode)}</span> : <span className="chip g">Chưa có</span>}
        </div>
        {!(d?.verified && d.source === 'CORE') && <div className="acts l"><button className="btn2 sm" disabled={busy} onClick={() => up(k.toUpperCase())}>Chụp, tải ảnh {label}</button></div>}
      </div>
    );
  };
  return (
    <section className="card">
      <h2>Bước 2. Thông tin doanh nghiệp, giấy tờ</h2>
      <KV items={[['Tên', a.info?.name], ['Loại hình', a.info?.bizType], ['Địa chỉ', a.info?.address], ['MCC', a.info?.mcc], ['Người đại diện', a.info?.rep ? `${a.info.rep.name}, ${a.info.rep.title}` : '']]} />
      {a.noCif && <div className="note v">Bạn chưa có CIF tại VietinBank. Sau khi khai báo, hồ sơ chuyển chi nhánh để mở CIF, tài khoản và ký hợp đồng tại quầy.</div>}
      <Select label="Giả lập kết quả OCR (demo)" value={simK} onChange={setSimK} options={OCR_SIM} />
      {row('dkkd', 'Giấy ĐKKD')}
      {row('cccd', 'CCCD người đại diện')}
      <div className="acts"><button className="btn2" onClick={onBack}>Quay lại</button><button className="btn1" disabled={!(docs.dkkd?.verified && docs.cccd?.verified)} onClick={onDone}>Tiếp tục</button></div>
    </section>
  );
}

function StepStores({ a, reload, onBack, onDone }: { a: any; reload: () => void; onBack: () => void; onDone: () => void }) {
  const accts: string[] = (a.accounts ?? []).map((x: any) => x.no);
  const [accMode, setAccMode] = useState<string>(a.accMode ?? (a.noCif ? 'ONE' : !accts.length ? 'ADVICE' : 'ONE'));
  const [acc, setAcc] = useState<string>(a.stores?.[0]?.accountNo ?? accts[0] ?? '');
  const blank = { name: '', address: '', posQty: 1, aioQty: 1, loaQty: 1, accountNo: accts[0] ?? '' };
  const [stores, setStores] = useState<any[]>(a.stores?.length ? a.stores : [{ ...blank, name: a.info?.name ? `${a.info.name}`.toUpperCase().slice(0, 40) : '', address: a.info?.address ?? '' }]);
  const rep = a.info?.rep ?? {};
  const [admin, setAdmin] = useState<any>(a.admin ?? { name: rep.name ?? '', phone: getSession('ma')!.user.phone, email: rep.email ?? getSession('ma')!.user.email ?? '' });
  const [refRm, setRefRm] = useState('');
  const [branch, setBranch] = useState('HN');
  const [advice, setAdvice] = useState('Cần tư vấn mở tài khoản nhận tiền theo từng điểm bán');
  const { busy, run } = useRun();
  const upd = (i: number, k: string, v: any) => setStores(stores.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const save = () => run(async () => {
    const body: any = {
      accMode, stores: stores.map((s) => ({
        name: s.name, address: s.address, accountNo: accMode === 'PER_STORE' ? s.accountNo : undefined,
        ...(a.svc?.aioType === 'REGULAR' ? { posQty: Number(s.posQty) || 0 } : {}), ...(a.svc?.aioType === 'AIO' ? { aioQty: Number(s.aioQty) || 0 } : {}), ...(a.svc?.loa ? { loaQty: Number(s.loaQty) || 0 } : {}),
      })),
      admin, branchChoice: branch,
    };
    if (accMode === 'ONE' && acc && !a.noCif) body.accountNo = acc;
    if (accMode === 'ADVICE') body.advice = { needs: ['ACCOUNT'], note: advice };
    if (refRm.trim()) body.refRmCode = refRm.trim();
    await ma.patch(`/api/ma/applications/${a.code}`, body);
    reload();
    onDone();
  });
  const accOpts: Array<[string, string]> = accts.map((n) => [n, n]);
  return (
    <section className="card">
      <h2>Bước 3. Điểm bán, tài khoản nhận tiền</h2>
      <div className="grid">
        <Opt radio on={accMode === 'ONE'} onClick={() => (accts.length || a.noCif) && setAccMode('ONE')} title="Một tài khoản cho mọi điểm bán" sub={a.noCif ? 'Chi nhánh mở tài khoản khi mở CIF.' : accts.length ? undefined : 'Chưa có tài khoản tại VietinBank'} />
        <Opt radio on={accMode === 'PER_STORE'} onClick={() => accts.length && setAccMode('PER_STORE')} title="Tài khoản riêng từng điểm bán" />
        <Opt radio on={accMode === 'ADVICE'} onClick={() => setAccMode('ADVICE')} title="Cần tư vấn phương án báo có" sub="Hồ sơ chuyển chi nhánh tư vấn (BR-33)." />
      </div>
      {accMode === 'ONE' && (a.noCif ? <div className="note b">Bạn chưa có CIF: chi nhánh mở CIF, tài khoản thanh toán và gán làm tài khoản nhận tiền.</div> : <Select label="Tài khoản nhận tiền" value={acc} onChange={setAcc} options={accOpts} />)}
      {accMode === 'ADVICE' && <Area label="Nhu cầu cần tư vấn" value={advice} onChange={setAdvice} />}
      {stores.map((s, i) => (
        <div className="store" key={i}>
          <div className="hd"><b style={{ flex: 1 }}>Điểm bán {i + 1}</b>{stores.length > 1 && <button className="btn3 sm" onClick={() => setStores(stores.filter((_, j) => j !== i))}>Xóa</button>}</div>
          <div className="grid">
            <Text label="Tên điểm bán (in trên mã QR)" value={s.name} onChange={(v) => upd(i, 'name', v)} />
            <Text label="Địa chỉ" value={s.address} onChange={(v) => upd(i, 'address', v)} />
            {accMode === 'PER_STORE' && <Select label="Tài khoản nhận tiền" value={s.accountNo ?? ''} onChange={(v) => upd(i, 'accountNo', v)} options={accOpts} />}
            {a.svc?.aioType === 'REGULAR' && <Text label="Số máy POS thông thường" type="number" min={0} value={s.posQty} onChange={(v) => upd(i, 'posQty', v)} />}
            {a.svc?.aioType === 'AIO' && <Text label="Số máy POS All in One" type="number" min={0} value={s.aioQty} onChange={(v) => upd(i, 'aioQty', v)} />}
            {a.svc?.loa && <Text label="Số loa thông báo" type="number" min={0} max={20} value={s.loaQty} onChange={(v) => upd(i, 'loaQty', v)} />}
          </div>
        </div>
      ))}
      <div><button className="btn2 sm" onClick={() => setStores([...stores, { ...blank }])}>+ Thêm điểm bán</button></div>
      <h3>Quản trị viên merchant</h3>
      <div className="grid">
        <Text label="Họ tên" value={admin.name} onChange={(v) => setAdmin({ ...admin, name: v })} />
        <Text label="Số điện thoại" value={admin.phone} onChange={(v) => setAdmin({ ...admin, phone: v })} />
        <Text label="Email" value={admin.email} onChange={(v) => setAdmin({ ...admin, email: v })} />
      </div>
      <h3>Chi nhánh hỗ trợ</h3>
      <div className="grid">
        <Text label="Mã cán bộ giới thiệu (không bắt buộc)" value={refRm} onChange={setRefRm} hint="Mẫu: RM0101 (CN TP. Hà Nội), RM3307 (CN Ba Đình)" />
        <Select label="Chi nhánh mong muốn (khi chưa có tài khoản hoặc cần tư vấn)" value={branch} onChange={setBranch} options={[['HN', 'CN TP. Hà Nội'], ['HK', 'CN Hoàn Kiếm'], ['BD', 'CN Ba Đình'], ['DN', 'CN Đống Đa'], ['HCM', 'CN TP. Hồ Chí Minh']]} />
      </div>
      <div className="acts"><button className="btn2" onClick={onBack}>Quay lại</button><button className="btn1" disabled={busy} onClick={save}>Lưu, tiếp tục</button></div>
    </section>
  );
}

function StepSign({ a, reload, onBack }: { a: any; reload: () => void; onBack: () => void }) {
  const hkd = a.info?.bizType === 'Hộ kinh doanh';
  const toBranch = a.noCif || a.accMode === 'ADVICE';
  const [method, setMethod] = useState(toBranch ? 'BRANCH' : hkd ? 'IPAY' : 'EFAST');
  const { busy, run } = useRun();
  const [sr, setSr] = useState<any>(pendingSign.get(a.code) ?? null);
  const send = () => run(() => ma.post(`/api/ma/applications/${a.code}/sign`, { method }), (r: any) => {
    if (r.signRequest) { pendingSign.set(a.code, r.signRequest); setSr(r.signRequest); return null; }
    go(`/ma/app/${a.code}`);
    return resultText(r, 'Đã gửi chi nhánh.');
  });
  if (sr) return <EfastSign code={a.code} sr={sr} onDone={() => { pendingSign.delete(a.code); reload(); go(`/ma/app/${a.code}`); }} onCancel={() => { pendingSign.delete(a.code); setSr(null); }} />;
  return (
    <div className="row">
      <section className="col">
        <section className="card">
          <h2>Bước 4. Xem lại, ký hợp đồng</h2>
          <KV items={[['Doanh nghiệp', a.info?.name], ['MST', a.taxCode], ['Dịch vụ', svcNames(a.svc).join(', ')], ['Điểm bán', a.stores?.length], ['Chi nhánh hỗ trợ', a.supportBranch], ['Quản trị viên', a.admin ? `${a.admin.name}, ${a.admin.phone}` : '']]} />
          {(a.stores ?? []).map((s: any, i: number) => <div key={i} className="muted">• {s.name}, {s.address}{s.accountNo ? `, TK ${s.accountNo}` : ''}</div>)}
          {a.fees?.rates && <div className="muted">Biểu phí theo công văn hiện hành.</div>}
        </section>
      </section>
      <aside className="side">
        <section className="card">
          <h3>Phương thức ký</h3>
          {toBranch ? <div className="note b">{a.noCif ? 'Bạn chưa có CIF: hồ sơ chuyển chi nhánh để mở CIF, tài khoản và ký hợp đồng tại quầy.' : 'Bạn chọn tư vấn phương án báo có: chi nhánh liên hệ, chốt tài khoản rồi hẹn ký.'}</div> : (
            <>
              <Opt radio on={method === 'EFAST'} onClick={() => setMethod('EFAST')} title="Ký số trên VietinBank eFast" sub={hkd ? 'Hộ kinh doanh ký trên iPay.' : 'Dành cho doanh nghiệp.'} />
              <Opt radio on={method === 'IPAY'} onClick={() => setMethod('IPAY')} title="Ký trên VietinBank iPay" sub="Dành cho hộ kinh doanh." />
              <Opt radio on={method === 'BRANCH'} onClick={() => setMethod('BRANCH')} title="Ký tại chi nhánh" sub="Chi nhánh hẹn bạn ký hợp đồng giấy." />
            </>
          )}
        </section>
        <div className="acts"><button className="btn2" onClick={onBack}>Quay lại</button><button className="btn1" disabled={busy} onClick={send}>{toBranch || method === 'BRANCH' ? 'Gửi chi nhánh' : 'Ký hợp đồng'}</button></div>
      </aside>
    </div>
  );
}

/** Giả lập màn hình eFast, iPay: khách hàng xác nhận ký; eFast gọi lại backend (callback ký). */
export function EfastSign({ code, sr, onDone, onCancel, what = 'hợp đồng' }: { code: string; sr: any; onDone: () => void; onCancel: () => void; what?: string }) {
  const { busy, run } = useRun();
  const sign = (result: 'SIGNED' | 'REJECTED') => run(() => sim.post(`/api/sim/sign/${sr.signRequestId}`, { result }), (r: any) => {
    if (r?.msgCode === 'MSG-K06') { onCancel(); return msgText('MSG-K06'); }
    onDone();
    return result === 'SIGNED' ? `Đã ký ${what} ${code}.` : 'Bạn đã từ chối ký.';
  });
  return (
    <section className="ef">
      <div><span className="mark">{sr.channel === 'IPAY' ? 'iPay' : 'eFast'}</span></div>
      <h2>Yêu cầu ký {what} {code}</h2>
      <span className="muted">Mở ứng dụng VietinBank {sr.channel === 'IPAY' ? 'iPay' : 'eFast'} để xác nhận. Yêu cầu hết hạn lúc {fmtTime(sr.expiresAt)} (15 phút, MSG-K06).</span>
      <div className="note b">Bản demo giả lập ứng dụng ký: bấm Xác nhận ký để {sr.channel === 'IPAY' ? 'iPay' : 'eFast'} gửi kết quả về MAP.</div>
      <div className="acts l">
        <button className="btn1" disabled={busy} onClick={() => sign('SIGNED')}>Xác nhận ký</button>
        <button className="btn3" disabled={busy} onClick={() => sign('REJECTED')}>Từ chối ký</button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ chi tiết hồ sơ (UC-MA-06, UC-MA-07)
function AppDetail({ code }: { code: string }) {
  const q = useLoad(() => ma.get(`/api/ma/applications/${code}`), [code]);
  const ms = useLoad(() => ma.get('/api/ma/merchants'), []);
  const { busy, run } = useRun();
  const [note, setNote] = useState('');
  return (
    <Loading q={q}>{() => {
      const a = q.data as any;
      const mer = ((ms.data as any[]) ?? []).find((m) => m.id === a.merchantId);
      const can = (x: string) => a.allowedActions.includes(x);
      return (
        <>
          <div className="crumb"><a onClick={() => go('/ma')}>Trang chủ</a> / {a.code}</div>
          <div className="hd"><h1>Hồ sơ {a.code}</h1><StatusChip status={a.status} text={a.statusText} /></div>
          {a.status === 'draft' && <div className="note b">Hồ sơ đang khai báo. <a onClick={() => go(`/ma/apply/${a.code}`)}>Tiếp tục khai báo</a></div>}
          {a.status === 'active' && <div className="note x">Dịch vụ đã được kích hoạt{mer ? <>: merchant <a onClick={() => go(`/ma/merchant/${mer.mid}`)}>{mer.mid}</a></> : ''}.</div>}
          {a.returnReason && <div className="note v"><b>VietinBank đề nghị bổ sung:</b> {a.returnReason}</div>}
          {a.rejectReason && <div className="note d"><b>Hồ sơ chưa được chấp thuận:</b> {a.rejectReason}</div>}
          <div className="row">
            <section className="col">
              <section className="card">
                <h2>Thông tin hồ sơ</h2>
                <KV items={[['Doanh nghiệp', a.info?.name], ['MST', a.taxCode], ['Dịch vụ', svcNames(a.svc).join(', ')], ['Số hợp đồng', a.contractNo], ['Chi nhánh hỗ trợ', a.supportBranch], ['Thời gian xử lý dự kiến', a.eta], ['Tạo lúc', fmtTime(a.createdAt)]]} />
                {(a.stores ?? []).map((s: any, i: number) => <div key={i} className="muted">• {s.name}, {s.address}</div>)}
              </section>
              <section className="card"><h2>Tiến trình</h2><Timeline items={a.history} /></section>
            </section>
            <aside className="side">
              {can('WITHDRAW_BRANCH') && (
                <section className="card"><h3>Hồ sơ đang ở chi nhánh</h3><span className="muted">Rút hồ sơ để đổi phương thức ký.</span>
                  <div className="acts l"><button className="btn2" disabled={busy} onClick={() => run(() => ma.post(`/api/ma/applications/${a.code}/withdraw-branch`), (r) => { q.reload(); return resultText(r); })}>Rút hồ sơ về</button></div>
                </section>
              )}
              {can('RESUBMIT') && (
                <section className="card"><h3>Bổ sung, gửi lại</h3>
                  <div className="acts l"><button className="btn2 sm" onClick={() => go(`/ma/apply/${a.code}`)}>Sửa thông tin hồ sơ</button></div>
                  <Area label="Nội dung bổ sung" value={note} onChange={setNote} />
                  <div className="acts"><button className="btn1" disabled={busy} onClick={() => run(() => ma.post(`/api/ma/applications/${a.code}/resubmit`, { note }), () => { q.reload(); return 'Đã gửi lại hồ sơ.'; })}>Gửi lại hồ sơ</button></div>
                </section>
              )}
              <section className="card"><h3>Hỗ trợ</h3><span className="muted">Hotline 1900 558 868. Chi nhánh hỗ trợ: {a.supportBranch ?? 'đang xác định'}.</span></section>
            </aside>
          </div>
        </>
      );
    }}</Loading>
  );
}

// ------------------------------------------------------------------ hồ sơ của tôi (UC-MA-15, BR-29)
const REC_KIND: Record<string, string> = { HS: 'Đăng ký dịch vụ', YC: 'Yêu cầu thay đổi', GL: 'Giao lắp POS', LD: 'Lắp POS All in One', KL: 'Kết nối loa', RS: 'Bổ sung hồ sơ' };
function Records() {
  const q = useLoad(() => ma.get('/api/ma/my-records'), []);
  const open = (r: any) => go(r.kind === 'HS' ? `/ma/app/${r.code}` : r.kind === 'YC' ? `/ma/cr/${r.code}` : r.kind === 'RS' ? '/ma/notices' : '/ma/installs');
  return (
    <>
      <h1>Hồ sơ của tôi</h1>
      <span className="muted">Mọi hồ sơ, yêu cầu của bạn trên mọi kênh (BR-29).</span>
      <Loading q={q}>{() => <Table rows={q.data as any[]} onRow={open} cols={[
        ['Mã', (r: any) => <b>{r.code}</b>], ['Loại', (r: any) => REC_KIND[r.kind] ?? r.kind], ['Nội dung', (r: any) => r.title ?? ''],
        ['Trạng thái', (r: any) => <StatusChip status={r.status} text={r.statusText ?? r.status} />], ['Ngày tạo', (r: any) => fmtTime(r.createdAt)],
      ]} />}</Loading>
    </>
  );
}

// ------------------------------------------------------------------ merchant
function Merchant({ mid }: { mid: string }) {
  const q = useLoad(() => ma.get(`/api/ma/merchants/${mid}`), [mid]);
  const crs = useLoad(() => ma.get('/api/ma/change-requests'), []);
  return (
    <Loading q={q}>{() => {
      const m = q.data as any;
      const closed = m.status !== 'ACTIVE';
      return (
        <>
          <div className="crumb"><a onClick={() => go('/ma')}>Trang chủ</a> / Merchant {m.mid}</div>
          <div className="hd"><h1>{m.name}</h1><StatusChip status={m.status} text={closed ? 'Đã đóng' : 'Đang hoạt động'} />
            {!closed && <><button className="btn2" onClick={() => go(`/ma/merchant/${m.mid}/add-service`)}>Đăng ký thêm dịch vụ</button><button className="btn1" onClick={() => go(`/ma/merchant/${m.mid}/add-store`)}>+ Thêm điểm bán</button></>}
          </div>
          {closed && <div className="note d">Merchant đã ngừng dịch vụ từ {fmtTime(m.closedAt)}.</div>}
          <section className="card">
            <KV items={[['MID', m.mid], ['MST', m.taxCode], ['Địa chỉ', m.address], ['MCC', m.mcc], ['Số hợp đồng', m.contractNo], ['Chi nhánh hỗ trợ', m.supportBranch]]} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{svcNames(m.svc).map((x) => <span key={x} className="chip x">✓ {x}</span>)}</div>
          </section>
          <h2>Điểm bán</h2>
          <div className="grid">
            {m.stores.map((s: any) => (
              <section key={s.id} className="card">
                <div className="hd"><b style={{ flex: 1 }}>{s.name}</b><StatusChip status={s.status} text={s.status === 'ACTIVE' ? 'Hoạt động' : 'Đã đóng'} /></div>
                <span className="muted">{s.address}</span>
                {s.vac && <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}><Qr text={`VAC ${s.vac} ${s.name}`} /><div className="muted">VietQR, VAC <span className="mono">{s.vac}</span><br />TK nhận tiền {s.accountNo}<br />{s.pttt.join(', ')}{s.loaQty ? `, ${s.loaQty} loa` : ''}</div></div>}
              </section>
            ))}
          </div>
          <section className="card">
            <h2>Yêu cầu sau onboarding</h2>
            <Loading q={crs}>{() => <Table rows={crs.data as any[]} empty="Chưa có yêu cầu." onRow={(c: any) => go(`/ma/cr/${c.code}`)} cols={[
              ['Mã', (c: any) => <b>{c.code}</b>], ['Nội dung', (c: any) => c.title], ['Trạng thái', (c: any) => <StatusChip status={c.status} text={c.statusText} />], ['Ngày tạo', (c: any) => fmtTime(c.createdAt)],
            ]} />}</Loading>
          </section>
          <section className="card"><h2>Lịch sử merchant</h2><Timeline items={m.history} /></section>
        </>
      );
    }}</Loading>
  );
}

function SignMethodPick({ value, set, merchant }: { value: string; set: (v: string) => void; merchant: any }) {
  const hkd = /^HKD|HỘ KINH DOANH/i.test(merchant?.name ?? '');
  useEffect(() => { if (!value) set(hkd ? 'IPAY' : 'EFAST'); }, [hkd, value, set]);
  return <Select label="Ký phụ lục" value={value} onChange={set} options={[['EFAST', 'Ký số trên eFast (doanh nghiệp)'], ['IPAY', 'Ký trên iPay (hộ kinh doanh)'], ['BRANCH', 'Ký tại chi nhánh']]} />;
}

function AddStore({ mid }: { mid: string }) {
  const q = useLoad(() => ma.get(`/api/ma/merchants/${mid}`), [mid]);
  const [f, setF] = useState<any>({ name: '', address: '', accountNo: '', qr: true, pos: false, deviceType: 'REGULAR', loaQty: 1 });
  const [method, setMethod] = useState('');
  const [sr, setSr] = useState<any>(null);
  const { busy, run } = useRun();
  const m = q.data as any;
  const needSign = f.pos && f.deviceType === 'REGULAR';
  const send = () => run(() => ma.post(`/api/ma/merchants/${mid}/change-requests`, {
    type: 'ADD_STORE', signMethod: needSign ? method : undefined,
    store: { name: f.name, address: f.address, accountNo: f.accountNo, pttt: { qr: f.qr, pos: f.pos }, deviceType: f.pos ? f.deviceType : 'NONE', ...(m?.svc?.loa ? { loaQty: Number(f.loaQty) } : {}) },
  }), (r: any) => {
    if (r.signRequest) { setSr({ ...r.signRequest, code: r.changeRequest.code }); return resultText(r); }
    go(`/ma/cr/${r.changeRequest.code}`);
    return resultText(r);
  });
  if (sr) return <EfastSign code={sr.code} sr={sr} what="phụ lục" onDone={() => go(`/ma/cr/${sr.code}`)} onCancel={() => go(`/ma/cr/${sr.code}`)} />;
  return (
    <Loading q={q}>{() => (
      <>
        <div className="crumb"><a onClick={() => go(`/ma/merchant/${mid}`)}>Merchant {mid}</a> / Thêm điểm bán</div>
        <h1>Thêm điểm bán</h1>
        <section className="card">
          <div className="grid">
            <Text label="Tên điểm bán" value={f.name} onChange={(v) => setF({ ...f, name: v })} />
            <Text label="Địa chỉ" value={f.address} onChange={(v) => setF({ ...f, address: v })} />
            <Text label="Tài khoản nhận tiền" value={f.accountNo} onChange={(v) => setF({ ...f, accountNo: v })} hint={`Tài khoản thanh toán VND của ${m.name}. Mẫu: 111006273366 (An Phát), 111003339090 (Hồ Tây), 111005182244 (Minh An)`} />
            {m.svc?.loa && <Text label="Số loa thông báo" type="number" value={f.loaQty} onChange={(v) => setF({ ...f, loaQty: v })} />}
          </div>
          <Check label="Nhận thanh toán VietQR" checked={f.qr} onChange={(v) => setF({ ...f, qr: v })} />
          <Check label="Nhận thanh toán thẻ qua POS" checked={f.pos} onChange={(v) => setF({ ...f, pos: v })} />
          {f.pos && <Select label="Thiết bị" value={f.deviceType} onChange={(v) => setF({ ...f, deviceType: v })} options={[['REGULAR', 'POS thông thường (ký phụ lục cấp thiết bị)'], ['AIO', 'POS All in One']]} />}
          {needSign ? <SignMethodPick value={method} set={setMethod} merchant={m} /> : <div className="note x">Không cần ký phụ lục: điểm bán ghi bổ sung vào Phụ lục 01 theo hợp đồng đã ký.</div>}
          <div className="acts"><button className="btn2" onClick={() => go(`/ma/merchant/${mid}`)}>Hủy</button><button className="btn1" disabled={busy} onClick={send}>{needSign && method !== 'BRANCH' ? 'Ký phụ lục, gửi đăng ký' : 'Gửi đăng ký'}</button></div>
        </section>
      </>
    )}</Loading>
  );
}

function AddService({ mid }: { mid: string }) {
  const q = useLoad(() => ma.get(`/api/ma/merchants/${mid}`), [mid]);
  const [svc, setSvc] = useState<any>({});
  const [ids, setIds] = useState<string[]>([]);
  const [loa, setLoa] = useState<Record<string, number>>({});
  const [method, setMethod] = useState('');
  const [sr, setSr] = useState<any>(null);
  const { busy, run } = useRun();
  const m = q.data as any;
  const lock = useMemo(() => (m ? { qr: m.svc.qr, pos: m.svc.pos, loa: false, installment: m.svc.installment } : {}), [m]);
  useEffect(() => { if (m) setSvc({ qr: m.svc.qr, pos: m.svc.pos, aio: m.svc.aio, aioType: m.svc.aioType, loa: false, installment: m.svc.installment }); }, [m]);
  const send = () => run(() => {
    const add: any = {};
    for (const k of ['qr', 'pos', 'loa', 'installment']) if (svc[k] && !(k !== 'loa' && m.svc[k])) add[k] = true;
    if (add.pos) { add.aio = true; add.aioType = svc.aioType; add.aioProvider = svc.aioProvider ?? 'NCC B'; }
    return ma.post(`/api/ma/merchants/${mid}/change-requests`, { type: 'ADD_SERVICE', svc: add, storeIds: ids, loaQty: loa, signMethod: method });
  }, (r: any) => {
    if (r.signRequest) { setSr({ ...r.signRequest, code: r.changeRequest.code }); return resultText(r); }
    go(`/ma/cr/${r.changeRequest.code}`);
    return resultText(r);
  });
  if (sr) return <EfastSign code={sr.code} sr={sr} what="phụ lục" onDone={() => go(`/ma/cr/${sr.code}`)} onCancel={() => go(`/ma/cr/${sr.code}`)} />;
  return (
    <Loading q={q}>{() => (
      <>
        <div className="crumb"><a onClick={() => go(`/ma/merchant/${mid}`)}>Merchant {mid}</a> / Đăng ký thêm dịch vụ</div>
        <h1>Đăng ký thêm dịch vụ</h1>
        <section className="card">
          <SvcPicker svc={svc} set={setSvc} lock={lock} />
          <h3>Áp dụng cho điểm bán</h3>
          {m.stores.filter((s: any) => s.status === 'ACTIVE').map((s: any) => (
            <div key={s.id} className="hd">
              <Check label={`${s.name}, ${s.address}`} checked={ids.includes(s.id)} onChange={(v) => setIds(v ? [...ids, s.id] : ids.filter((x) => x !== s.id))} />
              {svc.loa && ids.includes(s.id) && <input className="in" style={{ maxWidth: 120 }} type="number" min={0} max={20} value={loa[s.id] ?? 1} onChange={(e) => setLoa({ ...loa, [s.id]: Number(e.target.value) })} aria-label="Số loa" />}
            </div>
          ))}
          <SignMethodPick value={method} set={setMethod} merchant={m} />
          <div className="acts"><button className="btn2" onClick={() => go(`/ma/merchant/${mid}`)}>Hủy</button><button className="btn1" disabled={busy} onClick={send}>Ký phụ lục, gửi đăng ký</button></div>
        </section>
      </>
    )}</Loading>
  );
}

function CrDetail({ code }: { code: string }) {
  const q = useLoad(() => ma.get(`/api/ma/change-requests/${code}`), [code]);
  return (
    <Loading q={q}>{() => {
      const c = q.data as any;
      return (
        <>
          <div className="crumb"><a onClick={() => go('/ma/records')}>Hồ sơ của tôi</a> / {c.code}</div>
          <div className="hd"><h1>{c.code}, {c.title}</h1><StatusChip status={c.status} text={c.statusText} /></div>
          {c.rejectReason && <div className="note d">{c.rejectReason}</div>}
          {c.autoApproved && <div className="note x">Yêu cầu được duyệt tự động, đã áp dụng.</div>}
          <div className="row">
            <section className="col"><section className="card"><h2>Tiến trình</h2><Timeline items={c.history} /></section></section>
            <aside className="side"><section className="card"><KV items={[['Hình thức ký', c.signMode], ['Thời gian xử lý dự kiến', c.eta], ['Ngày tạo', fmtTime(c.createdAt)]]} />
              {(c.snapshot ?? []).map((x: any, i: number) => <div key={i} className="muted">{x.field}: {Array.isArray(x.after) ? x.after.join(', ') : String(x.after)}</div>)}
            </section></aside>
          </div>
        </>
      );
    }}</Loading>
  );
}

// ------------------------------------------------------------------ thiết bị (BR-24) và bổ sung hồ sơ (RS)
function Installs() {
  const q = useLoad(() => ma.get('/api/ma/install-requests'), []);
  const [otp, setOtp] = useState<Record<string, string>>({});
  const { busy, run } = useRun();
  const KIND: Record<string, string> = { GL: 'Giao lắp POS thông thường', LD: 'Lắp đặt POS All in One', KL: 'Kết nối loa thông báo' };
  return (
    <>
      <h1>Thiết bị, lắp đặt</h1>
      <Loading q={q}>{() => (q.data as any[]).length ? (q.data as any[]).map((x) => (
        <section key={x.code} className="card">
          <div className="hd"><h2 style={{ flex: 1 }}>{x.code}, {KIND[x.kind]}</h2><StatusChip status={x.status} text={x.statusText} /></div>
          <KV items={[['Lịch hẹn', x.appointmentAt ?? ''], ['Đơn vị', x.vendor ?? 'Chi nhánh'], ['Số máy', (x.items ?? []).reduce((a: number, i: any) => a + (i.qty ?? 0), 0)], ['Hoàn tất', fmtTime(x.doneAt)]]} />
          {x.status === 'cho_kh' && (
            <div className="note v" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <Field label="Nhập OTP gửi qua SMS để xác nhận đã nhận máy"><input className="in mono" style={{ maxWidth: 160 }} value={otp[x.code] ?? ''} onChange={(e) => setOtp({ ...otp, [x.code]: e.target.value })} /></Field>
              <button className="btn1" disabled={busy} onClick={() => run(() => ma.post(`/api/ma/install-requests/${x.code}/confirm`, { otp: otp[x.code] ?? '' }), (r) => { q.reload(); return resultText(r, 'Đã xác nhận.'); })}>Xác nhận</button>
              <span className="muted">OTP xem ở Công cụ giả lập, Hộp SMS.</span>
            </div>
          )}
          <details><summary className="muted">Tiến trình</summary><Timeline items={x.history} /></details>
        </section>
      )) : <div className="empty">Chưa có yêu cầu lắp đặt.</div>}</Loading>
    </>
  );
}

function Notices() {
  const q = useLoad(() => ma.get('/api/ma/supplements'), []);
  const [open, setOpen] = useState<any>(null);
  return (
    <>
      <h1>Thông báo bổ sung hồ sơ</h1>
      <span className="muted">VietinBank đề nghị bổ sung hồ sơ trong 7 ngày làm việc.</span>
      <Loading q={q}>{() => <Table rows={q.data as any[]} empty="Không có yêu cầu bổ sung." onRow={(r: any) => r.status === 'OPEN' && setOpen(r)} cols={[
        ['Mã', (r: any) => <b>{r.code}</b>], ['Nội dung', (r: any) => <><b>{r.title}</b><div className="muted">{r.body}</div></>], ['Hạn', (r: any) => fmtDate(r.dueAt)],
        ['Trạng thái', (r: any) => <StatusChip status={r.status} text={{ OPEN: 'Chờ bạn bổ sung', SUBMITTED: 'Đã gửi bổ sung', EXPIRED: 'Quá hạn' }[r.status as 'OPEN'] ?? r.status} />],
        ['', (r: any) => r.status === 'OPEN' ? <button className="btn1 sm">Bổ sung</button> : null],
      ]} />}</Loading>
      {open && <SupplementForm rs={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); q.reload(); }} />}
    </>
  );
}
function SupplementForm({ rs, onClose, onDone }: { rs: any; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState('');
  const [note, setNote] = useState('');
  const { busy, run } = useRun();
  return (
    <Modal title={`Bổ sung ${rs.code}`} onClose={onClose}>
      <div className="note b"><b>{rs.title}</b><br />{rs.body}</div>
      <FilePick label="Tài liệu bổ sung" value={file} onChange={setFile} />
      <Area label="Ghi chú" value={note} onChange={setNote} />
      <div className="acts"><button className="btn2" onClick={onClose}>Hủy</button><button className="btn1" disabled={busy || !file} onClick={() => run(() => ma.post(`/api/ma/supplements/${rs.code}/submit`, { files: [file], note }), (r) => { onDone(); return resultText(r); })}>Gửi bổ sung</button></div>
    </Modal>
  );
}

export type { ApiError };
