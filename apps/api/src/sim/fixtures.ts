/**
 * Dữ liệu giả lập hệ thống ngoài (G-06, G-11, G-13, G-15 là fixture POC; không tuyên bố tích hợp thật).
 * Lấy theo dữ liệu mẫu của mockup và HDSD v1.2.
 */
import type { RiskFacts } from '@map/core';

export interface CompanyFixture {
  taxCode: string;
  name: string;
  nameEn?: string;
  bizType: 'Doanh nghiệp' | 'Hộ kinh doanh' | 'Tổ chức';
  address: string;
  vsic: string;
  mcc: string;
  rep: { name: string; title: string; idNo: string; dob: string; idExpiry: string; phone: string; email: string };
  cif?: string;
  coreDocs?: { dkkd: boolean; cccd: boolean };
  accounts?: Array<{ no: string; branches: string[] }>;
  risk?: RiskFacts & { taxStatus?: 'ACTIVE' | 'SUSPENDED' };
  storeName?: string;
}

const exp = '2036-12-31';
export const COMPANIES: CompanyFixture[] = [
  {
    taxCode: '0101234567', name: 'CÔNG TY TNHH ABC', nameEn: 'ABC COMPANY LIMITED', bizType: 'Doanh nghiệp',
    address: '123 Phố Đội Cấn, Phường Ba Đình, TP. Hà Nội', vsic: '5610', mcc: '5812', storeName: 'NHA HANG ABC DOI CAN',
    rep: { name: 'Nguyễn Văn A', title: 'Giám đốc', idNo: '001089012345', dob: '1989-05-12', idExpiry: exp, phone: '0912345789', email: 'ketoan@abc.vn' },
    cif: '300206360', coreDocs: { dkkd: true, cccd: true },
    accounts: [{ no: '111002811588', branches: ['HN'] }, { no: '111002994410', branches: ['HK'] }],
    risk: { ageMonths: 60, existingCif12m: true },
  },
  {
    taxCode: '0109876543', name: 'HỘ KINH DOANH BAR LUNA', bizType: 'Hộ kinh doanh',
    address: '22 Phố Tạ Hiện, Phường Hoàn Kiếm, TP. Hà Nội', vsic: '5630', mcc: '5813', storeName: 'BAR LUNA TA HIEN',
    rep: { name: 'Trần Thị Bình', title: 'Chủ hộ', idNo: '001192034567', dob: '1992-09-03', idExpiry: exp, phone: '0903112456', email: 'barluna@gmail.com' },
    cif: '300245118', coreDocs: { dkkd: true, cccd: true }, accounts: [{ no: '111004556677', branches: ['BD'] }],
    risk: { ageMonths: 4 },
  },
  {
    taxCode: '8012678901', name: 'HỘ KINH DOANH CÀ PHÊ MỘC', bizType: 'Hộ kinh doanh',
    address: '8 Phố Hàng Bạc, Phường Hoàn Kiếm, TP. Hà Nội', vsic: '5632', mcc: '5814', storeName: 'CA PHE MOC HANG BAC',
    rep: { name: 'Vũ Thị Mai', title: 'Chủ hộ', idNo: '001190055667', dob: '1990-06-21', idExpiry: exp, phone: '0936557812', email: 'caphemoc@gmail.com' },
    risk: { ageMonths: 20 },
  },
  {
    taxCode: '0105556667', name: 'CÔNG TY CP DU LỊCH SAO VIỆT', nameEn: 'SAO VIET TRAVEL JSC', bizType: 'Doanh nghiệp',
    address: '45 Phố Lý Thường Kiệt, Phường Cửa Nam, TP. Hà Nội', vsic: '7911', mcc: '4722', storeName: 'SAO VIET LY THUONG KIET',
    rep: { name: 'Lê Minh Châu', title: 'Tổng giám đốc', idNo: '001085045678', dob: '1985-01-21', idExpiry: exp, phone: '0988456123', email: 'finance@saoviet.travel' },
    cif: '300198742', coreDocs: { dkkd: true, cccd: true }, accounts: [{ no: '111003552019', branches: ['HN'] }],
    risk: { cicGroup: 3, ageMonths: 30 },
  },
  {
    taxCode: '0106665554', name: 'CÔNG TY TNHH DU LỊCH Q', bizType: 'Doanh nghiệp',
    address: '15 Phố Hàng Bè, Phường Hoàn Kiếm, TP. Hà Nội', vsic: '7911', mcc: '4722', storeName: 'DU LICH Q HANG BE',
    rep: { name: 'Ngô Quang Vinh', title: 'Giám đốc', idNo: '001087099001', dob: '1987-03-02', idExpiry: exp, phone: '0936120450', email: 'ketoan@dulichq.vn' },
    cif: '300155901', coreDocs: { dkkd: true, cccd: false }, accounts: [{ no: '111004410921', branches: ['HK'] }],
    risk: { cicGroup: 2, vbl: 'Tài khoản liên quan giao dịch nghi ngờ gian lận, cảnh báo nội bộ 2025', addrDup: 4, ageMonths: 14 },
  },
  {
    taxCode: '0108765432', name: 'CÔNG TY CP ĐẦU TƯ BĐS PHÚ GIA', bizType: 'Doanh nghiệp',
    address: '120 Trần Duy Hưng, Phường Trung Hòa, TP. Hà Nội', vsic: '6810', mcc: '6513', storeName: 'SAN GIAO DICH PHU GIA',
    rep: { name: 'Đặng Quốc Huy', title: 'Tổng giám đốc', idNo: '001083066778', dob: '1983-02-09', idExpiry: exp, phone: '0915668552', email: 'ketoan@phugia.vn' },
    cif: '300187220', coreDocs: { dkkd: true, cccd: true },
    accounts: [{ no: '111006012345', branches: ['HN'] }, { no: '111006017788', branches: ['BD'] }],
    risk: { cardBlacklist: 'Mastercard MATCH, chấm dứt hợp đồng chấp nhận thẻ tại TCTTT khác', nmi: 0.72, ageMonths: 40 },
  },
  {
    taxCode: '1520/QĐ-SYT', name: 'BỆNH VIỆN ĐA KHOA THANH NHÀN, NHÀ THUỐC', bizType: 'Tổ chức',
    address: '42 Thanh Nhàn, Phường Hai Bà Trưng, TP. Hà Nội', vsic: '4772', mcc: '5912', storeName: 'NHA THUOC BV THANH NHAN',
    rep: { name: 'Nguyễn Văn Phúc', title: 'Giám đốc', idNo: '001075044556', dob: '1975-01-01', idExpiry: exp, phone: '0243821000', email: 'nhathuoc@bvthanhnhan.vn' },
    cif: '300112458', coreDocs: { dkkd: true, cccd: true }, accounts: [{ no: '111008250011', branches: ['HN'] }],
    risk: { ageMonths: 84 },
  },
  {
    taxCode: '01H8023456', name: 'HKD BÚN CHẢ CÔ LAN', bizType: 'Hộ kinh doanh',
    address: '25 Phố Hàng Mành, Phường Hoàn Kiếm, TP. Hà Nội', vsic: '5610', mcc: '5812', storeName: 'BUN CHA CO LAN',
    rep: { name: 'Lê Thị Lan', title: 'Chủ hộ', idNo: '001186077889', dob: '1986-07-07', idExpiry: exp, phone: '0982328878', email: 'bunchacolan@gmail.com' },
    risk: { ageMonths: 84 },
  },
  {
    taxCode: '0109988776', name: 'CÔNG TY TNHH THƯƠNG MẠI MINH PHÁT', nameEn: 'MINH PHAT TRADING COMPANY LIMITED', bizType: 'Doanh nghiệp',
    address: '88 Phố Tô Hiệu, Phường Cầu Giấy, TP. Hà Nội', vsic: '4771', mcc: '5651', storeName: 'MINH PHAT TO HIEU',
    rep: { name: 'Hoàng Đức Minh', title: 'Giám đốc', idNo: '001082077665', dob: '1982-04-04', idExpiry: exp, phone: '0915888666', email: 'ketoan@minhphat.vn' },
    cif: '300221144', coreDocs: { dkkd: true, cccd: true }, accounts: [{ no: '114003881234', branches: ['HN'] }, { no: '114003885678', branches: ['HN'] }],
    risk: { ageMonths: 36, existingCif12m: true },
  },
  {
    taxCode: '0108123456', name: 'CÔNG TY TNHH ẨM THỰC AN KHANG', nameEn: 'AN KHANG CUISINE COMPANY LIMITED', bizType: 'Doanh nghiệp',
    address: '56 Phố Nguyễn Chí Thanh, Phường Láng, TP. Hà Nội', vsic: '5610', mcc: '5812', storeName: 'AN KHANG NGUYEN CHI THANH',
    rep: { name: 'Đinh Thị Khánh', title: 'Giám đốc', idNo: '001088055443', dob: '1988-05-12', idExpiry: exp, phone: '0937246810', email: 'ketoan@ankhang.vn' },
    cif: '300230055', coreDocs: { dkkd: true, cccd: true },
    accounts: [{ no: '115002774455', branches: ['DN'] }, { no: '115002776688', branches: ['DN'] }],
    risk: { ageMonths: 48, existingCif12m: true },
  },
  // Merchant đang hoạt động trong seed
  {
    taxCode: '0101000249', name: 'CÔNG TY TNHH NHÀ HÀNG PHỐ CỔ', bizType: 'Doanh nghiệp', address: '123 Phố Đội Cấn, Phường Ba Đình, TP. Hà Nội',
    vsic: '5610', mcc: '5812', rep: { name: 'Vũ Đức Minh', title: 'Giám đốc', idNo: '001080011223', dob: '1980-01-01', idExpiry: exp, phone: '0912000789', email: 'ketoan@phoco.vn' },
    cif: '300100249', coreDocs: { dkkd: true, cccd: true }, accounts: [{ no: '111002811500', branches: ['HN'] }], risk: { ageMonths: 70, existingCif12m: true },
  },
  {
    taxCode: '8012345678', name: 'HKD TẠP HÓA MINH AN', bizType: 'Hộ kinh doanh', address: '12 Ngõ Huế, Phường Hai Bà Trưng, TP. Hà Nội',
    vsic: '4711', mcc: '5411', rep: { name: 'Phạm Minh An', title: 'Chủ hộ', idNo: '001090022334', dob: '1990-01-01', idExpiry: exp, phone: '0977888221', email: 'minhan@gmail.com' },
    cif: '300102471', coreDocs: { dkkd: true, cccd: true }, accounts: [{ no: '111005182244', branches: ['HN'] }], risk: { ageMonths: 30, existingCif12m: true },
  },
  {
    taxCode: '0106112233', name: 'CÔNG TY TNHH THỜI TRANG AN PHÁT', bizType: 'Doanh nghiệp', address: '56 Phố Hàng Đào, Phường Hoàn Kiếm, TP. Hà Nội',
    vsic: '4771', mcc: '5651', rep: { name: 'Hoàng Minh Đức', title: 'Giám đốc', idNo: '001085044556', dob: '1985-01-01', idExpiry: exp, phone: '0936818818', email: 'ketoan@anphatfashion.vn' },
    cif: '300112512', coreDocs: { dkkd: true, cccd: true }, accounts: [{ no: '111006273366', branches: ['HN'] }], risk: { ageMonths: 50, existingCif12m: true },
  },
];

export const MCC_LIST: Array<{ mcc: string; name: string; risky: boolean }> = [
  { mcc: '5812', name: 'Nhà hàng, quán ăn, cà phê', risky: false },
  { mcc: '5814', name: 'Đồ ăn nhanh', risky: false },
  { mcc: '5411', name: 'Siêu thị, tạp hóa', risky: false },
  { mcc: '5651', name: 'Quần áo, thời trang', risky: false },
  { mcc: '5912', name: 'Nhà thuốc', risky: false },
  { mcc: '7230', name: 'Salon tóc, làm đẹp', risky: false },
  { mcc: '5813', name: 'Quán bar, pub', risky: true },
  { mcc: '5944', name: 'Trang sức, vàng bạc', risky: true },
  { mcc: '5732', name: 'Điện tử, điện máy', risky: true },
  { mcc: '6513', name: 'Bất động sản', risky: true },
  { mcc: '4722', name: 'Đại lý du lịch', risky: true },
  { mcc: '7011', name: 'Khách sạn, lưu trú', risky: true },
  { mcc: '5967', name: 'Bán hàng qua điện thoại', risky: true },
];
export const LIC_MCC = ['5912', '6051', '5993', '7995'];
export const VSIC_MCC: Record<string, string[]> = { '5610': ['5812', '5814', '5813'], '6810': ['6513'], '7911': ['4722', '7011'] };
export const isRiskyMcc = (mcc: string) => !!MCC_LIST.find((m) => m.mcc === mcc)?.risky;
export const mccMismatch = (vsic: string | undefined, mcc: string) => !!(vsic && VSIC_MCC[vsic] && !VSIC_MCC[vsic].includes(mcc));

export const DEVICE_STOCK: Array<{ serial: string; model: string; type: 'REGULAR' | 'AIO'; branch: string; status?: string; ref?: string }> = [
  { serial: '2410A92001', model: 'PAX A920', type: 'REGULAR', branch: 'HN' },
  { serial: '2410A92002', model: 'PAX A920', type: 'REGULAR', branch: 'HN' },
  { serial: '2410A92003', model: 'PAX A920', type: 'REGULAR', branch: 'HN' },
  { serial: '2409V20011', model: 'Verifone V200c', type: 'REGULAR', branch: 'HN' },
  { serial: '2409V20012', model: 'Verifone V200c', type: 'REGULAR', branch: 'HN' },
  { serial: '2408IM5021', model: 'Ingenico Move/5000', type: 'REGULAR', branch: 'HN' },
  { serial: '2410A92004', model: 'PAX A920', type: 'REGULAR', branch: 'HN', status: 'IN_USE', ref: 'MC00002417, NHA THUOC AN BINH' },
  { serial: '2409V20013', model: 'Verifone V200c', type: 'REGULAR', branch: 'HN', status: 'FAULTY', ref: 'Đang bảo hành' },
  { serial: '2411HK0001', model: 'PAX A920', type: 'REGULAR', branch: 'HK' },
  { serial: '2411HK0002', model: 'PAX A920', type: 'REGULAR', branch: 'HK' },
];
