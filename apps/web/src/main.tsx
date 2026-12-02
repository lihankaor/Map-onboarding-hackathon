import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { getSession, onSession, setSession } from './api';
import { go, ToastHost, useRoute } from './ui';
import { MaApp } from './ma/MaApp';
import { MmApp } from './mm/MmApp';
import { SimDrawer } from './sim';

function useSessions() {
  const [, set] = useState(0);
  useEffect(() => { const off = onSession(() => set((x) => x + 1)); return () => { off(); }; }, []);
  return { ma: getSession('ma'), mm: getSession('mm') };
}

function DemoBar({ side, onSim }: { side: string; onSim: () => void }) {
  const s = useSessions();
  const cur = side === 'ma' ? s.ma : side === 'mm' ? s.mm : null;
  return (
    <div className="demo">
      <b>MAP Smart Onboarding</b>
      <div className="seg" role="group" aria-label="Kênh">
        <button aria-pressed={side === 'ma'} onClick={() => go('/ma')}>MA, khách hàng</button>
        <button aria-pressed={side === 'mm'} onClick={() => go('/mm')}>MM, ngân hàng</button>
      </div>
      {cur && <span>Đang dùng: <b>{cur.user.name}</b>{side === 'mm' ? `, ${cur.user.title ?? cur.user.role}` : `, ${cur.user.phone}`}</span>}
      <span className="sp" />
      {cur && <button className="lnk" onClick={() => setSession(side as 'ma', null)}>Đổi tài khoản</button>}
      <button className="lnk" onClick={onSim}>Công cụ giả lập</button>
      <button className="lnk" onClick={() => go('/')}>Trang giới thiệu</button>
    </div>
  );
}

function Portal() {
  return (
    <main className="main"><div className="wrap">
      <section className="hero">
        <h1>MAP Smart Onboarding</h1>
        <p>Bản chạy trọn luồng: giao diện MA (khách hàng) và MM (cán bộ ngân hàng) gọi thẳng API backend. Nút thao tác trên MM hiện theo <b>allowedActions</b> backend trả về; MA không thấy làn, điểm, lý do nội bộ (BR-26).</p>
      </section>
      <div className="portal">
        <section className="card" onClick={() => go('/ma')}>
          <h2>MA, Merchant App</h2>
          <span className="muted">Khách hàng đăng ký dịch vụ, ký eFast, iPay hoặc tại chi nhánh, theo dõi hồ sơ, thêm điểm bán, thêm dịch vụ, xác nhận nhận máy, bổ sung hồ sơ.</span>
          <div><button className="btn1">Mở MA</button></div>
        </section>
        <section className="card" onClick={() => go('/mm')}>
          <h2>MM, Merchant Management</h2>
          <span className="muted">RM, BGĐ, KSV chi nhánh; RM VHT và KSV VHT tại TSC. Hàng đợi hồ sơ, phê duyệt theo làn, giao lắp thiết bị, giám sát cảnh báo.</span>
          <div><button className="btn1">Mở MM</button></div>
        </section>
      </div>
      <section className="card">
        <h2>Gợi ý chạy thử</h2>
        <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <li><b>Xanh</b>: MA đăng nhập 0912345789 (ABC), đăng ký VietQR, ký eFast. MM đăng nhập bgd.hn, ký số: hệ thống tự duyệt, sinh MID, VAC, QR.</li>
          <li><b>Vàng</b>: MA 0903112456 (Bar Luna), ký iPay. MM rm.bd trình, bgd.bd ký, ksv.bd duyệt.</li>
          <li><b>Đỏ</b>: MA 0988456123 (Sao Việt), chọn VietQR + POS All in One. rm.hn trình, bgd.hn ký, ksv.hn duyệt chuyển TSC; tsc.rm thẩm định B3a; tsc.vht phê duyệt B3b.</li>
          <li><b>Thiết bị</b>: MM rm.hn khai báo merchant có POS thông thường, gán serial, gửi ký tay; sau duyệt, hẹn lịch, bàn giao; MA xác nhận OTP (xem OTP trong Công cụ giả lập).</li>
          <li><b>Cảnh báo, RS</b>: Công cụ giả lập, thêm sự kiện cho MC00002512; MM tsc.vht Quét ngay; rm.hn yêu cầu bổ sung; MA 0936818818 gửi bổ sung.</li>
        </ol>
      </section>
    </div></main>
  );
}

function App() {
  const { parts } = useRoute();
  const side = parts[0] === 'ma' || parts[0] === 'mm' ? parts[0] : '';
  const [simOpen, setSim] = useState(false);
  return (
    <ToastHost>
      <DemoBar side={side} onSim={() => setSim((x) => !x)} />
      {side === 'ma' ? <MaApp /> : side === 'mm' ? <MmApp /> : <Portal />}
      {simOpen && <SimDrawer onClose={() => setSim(false)} />}
    </ToastHost>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
