/**
 * Công cụ giả lập cho buổi demo: hệ thống ngoài (SMS, đối tác, nguồn sự kiện giám sát, core mở CIF) chạy trong backend /api/sim.
 */
import { useState } from 'react';
import { sim } from './api';
import { fmtTime, refreshAll, Select, Text, useLoad, useRun } from './ui';

const EVENTS: Array<[string, string]> = [
  ['TAX_SUSPENDED', 'MST tạm ngừng hoạt động (60 điểm)'],
  ['CIC_BAD', 'Nhóm nợ CIC chuyển nhóm 3 (60 điểm)'],
  ['BLACKLIST', 'Bị thêm vào blacklist VietinBank (60 điểm)'],
  ['SIMO', 'Bị thêm vào danh sách SIMO (60 điểm)'],
  ['CCCD_EXPIRED', 'CCCD người đại diện hết hạn (30 điểm)'],
  ['REP_CHANGED', 'CSDL ĐKDN đổi người đại diện (30 điểm)'],
];

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

export function SimDrawer({ onClose }: { onClose: () => void }) {
  const box = useLoad(() => sim.get('/api/sim/outbox'), []);
  const { busy, run } = useRun();
  const [mid, setMid] = useState('MC00002512');
  const [ev, setEv] = useState('TAX_SUSPENDED');
  const [code, setCode] = useState('');
  const [tax, setTax] = useState('8012678901');
  const done = (t: string) => () => { refreshAll(); return t; };
  const msgs = ((box.data as any[]) ?? []).filter((x) => ['SMS', 'MA_NOTICE', 'EMAIL'].includes(x.kind)).slice(0, 30);
  return (
    <aside className="drawer" aria-label="Công cụ giả lập">
      <div className="demo" style={{ position: 'static' }}><b>Công cụ giả lập</b><span className="sp" /><button className="lnk" onClick={onClose}>Đóng</button></div>
      <div className="dbody">
        <section className="card">
          <h3>Sự kiện giám sát (nguồn ngoài)</h3>
          <Text label="MID merchant" value={mid} onChange={setMid} hint="Mẫu: MC00002490 Phố Cổ, MC00002471 Minh An, MC00002512 An Phát, MC00002455 Hồ Tây" />
          <Select label="Sự kiện" value={ev} onChange={setEv} options={EVENTS} />
          <div className="acts l">
            <button className="btn1 sm" disabled={busy} onClick={() => run(() => sim.post('/api/sim/events', { mid: mid.trim(), eventType: ev }), done('Đã ghi sự kiện. TSC bấm Quét ngay ở Giám sát, cảnh báo để tạo cảnh báo.'))}>Thêm sự kiện</button>
          </div>
        </section>
        <section className="card">
          <h3>Đối tác lắp đặt (LD, KL)</h3>
          <Text label="Mã yêu cầu (LDnnnn, KLnnnn)" value={code} onChange={setCode} />
          <div className="acts l">
            <button className="btn2 sm" disabled={busy || !code} onClick={() => run(() => sim.post(`/api/sim/partner/${code.trim()}/accepted`, { deliveryDate: tomorrow(), appointment: `${tomorrow()} 09:00` }), done('Đối tác đã tiếp nhận, hẹn lịch.'))}>Đối tác tiếp nhận</button>
            <button className="btn2 sm" disabled={busy || !code} onClick={() => run(() => sim.post(`/api/sim/partner/${code.trim()}/${code.trim().startsWith('KL') ? 'connected' : 'installed'}`, {}), done('Đối tác báo hoàn tất.'))}>Báo hoàn tất</button>
          </div>
        </section>
        <section className="card">
          <h3>Core banking: mở CIF</h3>
          <Text label="MST khách hàng chưa có CIF" value={tax} onChange={setTax} hint="Mẫu: 8012678901 HKD Cà phê Mộc, 01H8023456 Bún chả Cô Lan" />
          <div className="acts l"><button className="btn2 sm" disabled={busy} onClick={() => run(() => sim.post('/api/sim/open-cif', { taxCode: tax.trim(), branch: 'HN' }), (r: any) => { refreshAll(); return `Đã mở CIF ${r.cif}, tài khoản ${r.accounts[0].no}.`; })}>Mở CIF và tài khoản</button></div>
        </section>
        <section className="card">
          <h3>Job nền</h3>
          <span className="muted">Gửi outbox (SMS, đơn NCC, đối tác), quét SLA, hết hạn RS, quét giám sát hằng ngày.</span>
          <div className="acts l"><button className="btn2 sm" disabled={busy} onClick={() => run(() => sim.post('/api/sim/jobs/run'), done('Đã chạy job nền.'))}>Chạy job nền</button></div>
        </section>
        <section className="card">
          <div className="hd"><h3 style={{ flex: 1 }}>Hộp SMS, thông báo đã gửi</h3><button className="btn2 sm" onClick={box.reload}>Tải lại</button></div>
          {msgs.length ? msgs.map((x) => {
            const p = JSON.parse(x.payload);
            return <div className="sms" key={x.id}><b>{x.kind} tới {x.target ?? 'không rõ'}, {fmtTime(x.created_at)}</b><div>{p.text ?? JSON.stringify(p)}</div>{p.otp && <div>OTP: <span className="chip b mono">{p.otp}</span></div>}</div>;
          }) : <span className="muted">Chưa có tin nào.</span>}
        </section>
      </div>
    </aside>
  );
}
