/**
 * Kiểm thử đầu cuối trên trình duyệt (Playwright): MA và MM gọi API thật, đi trọn các luồng chính.
 * Chạy: npm run app (cổng 3000, DB mới) rồi npm run test:e2e. BASE đổi địa chỉ; SHOTS lưu ảnh màn hình vào thư mục.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

// Playwright cài ngoài dự án (npm i -g playwright && npx playwright install chromium) để không kéo trình duyệt vào dependencies.
const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.env.BASE ?? 'http://localhost:3000';
const SHOTS = process.env.SHOTS ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let shotN = 0;
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${String(++shotN).padStart(2, '0')}-${name}.png`, fullPage: true }); };
const results = [];
async function flow(name, fn) {
  const t = Date.now();
  try {
    await fn();
    results.push([name, 'OK', Date.now() - t]);
    console.log(`✓ ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    results.push([name, 'FAIL', Date.now() - t]);
    console.log(`✗ ${name}: ${e.message.split('\n')[0]}`);
    await page.screenshot({ path: `${SHOTS || '.'}/FAIL-${name.replace(/\W+/g, '_')}.png`, fullPage: true }).catch(() => {});
  }
}

const btn = (name, exact = false) => page.getByRole('button', { name, exact });
const toast = (re) => page.locator('.toasts div').filter({ hasText: re }).first().waitFor();
const expectText = async (re) => page.getByText(re).first().waitFor();
const noText = async (re) => { const n = await page.getByText(re).count(); if (n) throw new Error(`Không được hiện: ${re}`); };

async function asMa(phone) {
  await page.goto(`${BASE}/#/ma`);
  if (await btn('Đổi tài khoản').count()) await btn('Đổi tài khoản').click();
  await page.locator('.pickb', { hasText: phone }).click();
  await page.locator('.nav').waitFor();
}
async function asMm(user) {
  await page.goto(`${BASE}/#/mm`);
  if (await btn('Đổi tài khoản').count()) await btn('Đổi tài khoản').click();
  await page.locator('.pickb', { has: page.locator('b', { hasText: new RegExp(`^${user.replace('.', '\\.')}$`) }) }).click();
  await page.locator('.nav').waitFor();
}
const openMm = async (path) => { await page.goto(`${BASE}/#/mm/${path}`); await page.locator('.main h1').first().waitFor(); };
const appCode = () => page.locator('h1').first().innerText().then((t) => t.match(/HS\d+/)[0]);

/** MA đăng ký dịch vụ qua 4 bước. svc: tên nút dịch vụ cần bật thêm. Trả mã hồ sơ. */
async function maApply(tax, extra = [], sign = 'Ký hợp đồng') {
  await page.goto(`${BASE}/#/ma/apply`);
  await page.getByLabel(/Mã số thuế/).fill(tax);
  for (const s of extra) await page.getByRole('checkbox', { name: new RegExp(`^${s}`) }).click();
  await btn('Tiếp tục').click();
  await expectText(/Bước 2/);
  await btn('Tiếp tục').click();
  await expectText(/Bước 3/);
  await btn('Lưu, tiếp tục').click();
  await expectText(/Bước 4/);
  const code = await appCode();
  await btn(sign).click();
  return code;
}
async function efastConfirm() {
  await expectText(/Yêu cầu ký/);
  await shot('efast');
  await btn('Xác nhận ký').click();
}
async function mmAction(label, fields = {}) {
  await page.locator('.side').getByRole('button', { name: label, exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  if (await dlg.count()) {
    for (const [k, v] of Object.entries(fields)) {
      if (v === 'FILE') await dlg.getByRole('button', { name: 'Dùng file mẫu' }).click();
      else await dlg.getByLabel(k).fill(v);
    }
    await dlg.getByRole('button', { name: label, exact: true }).click();
    await dlg.waitFor({ state: 'detached' });
  }
}
async function bgdSign(code) {
  await openMm('sign');
  await page.getByLabel(`Chọn ${code}`).check();
  await btn(/^Ký số \d+ văn bản/).click();
  await toast(/Đã ký/);
}

// ------------------------------------------------------------------ luồng
await flow('Xanh: MA ký eFast, BGĐ ký, hệ thống tự duyệt, sinh MID', async () => {
  await asMa('0912345789');
  await shot('ma-home');
  const code = await maApply('0101234567');
  await efastConfirm();
  await expectText('VietinBank đang ký');
  await noText(/Làn (Xanh|Vàng|Đỏ)|điểm rủi ro/);
  await asMm('bgd.hn');
  await shot('mm-sign');
  await bgdSign(code);
  await asMa('0912345789');
  await page.goto(`${BASE}/#/ma/app/${code}`);
  await expectText('Dịch vụ đã được kích hoạt');
  await page.locator('.note.x a').click();
  await expectText(/VAC/);
  await shot('ma-merchant');
});

await flow('Vàng: iPay, RM trình, BGĐ ký, KSV duyệt', async () => {
  await asMa('0903112456');
  const code = await maApply('0109876543');
  await efastConfirm();
  await expectText('VietinBank đang thẩm định');
  await asMm('rm.bd');
  await openMm(`app/${code}`);
  await expectText('Làn Vàng');
  await shot('mm-app-vang');
  await mmAction('Trình hồ sơ', { 'Ý kiến thẩm định của RM': 'Đã thẩm định tại điểm bán.' });
  await asMm('bgd.bd');
  await bgdSign(code);
  await asMm('ksv.bd');
  await openMm(`app/${code}`);
  await mmAction('Phê duyệt', { 'Ý kiến': 'Đồng ý' });
  await expectText(/Đã duyệt: Lưu Thị Hằng/);
});

let redCode = '';
await flow('Đỏ: KSV chuyển TSC, RM VHT B3a, KSV VHT B3b, tạo LD', async () => {
  await asMa('0988456123');
  redCode = await maApply('0105556667', ['Thanh toán thẻ qua POS']);
  await efastConfirm();
  await expectText('VietinBank đang thẩm định');
  await asMm('rm.hn');
  await openMm(`app/${redCode}`);
  await mmAction('Trình hồ sơ', { 'Ý kiến thẩm định của RM': 'Thẩm định xong' });
  await asMm('bgd.hn');
  await bgdSign(redCode);
  await asMm('ksv.hn');
  await openMm(`app/${redCode}`);
  await mmAction('Phê duyệt', { 'Ý kiến': 'Duyệt, chuyển TSC' });
  await expectText(/RM VHT thẩm định \(B3a\)/);
  // M41: KSV VHT không thấy nút Phê duyệt khi B3a chưa xong
  await asMm('tsc.vht');
  await openMm(`app/${redCode}`);
  if (await page.locator('.side').getByRole('button', { name: 'Phê duyệt', exact: true }).count()) throw new Error('KSV VHT thấy nút Phê duyệt ở B3a');
  await asMm('tsc.rm');
  await openMm(`app/${redCode}`);
  await page.getByLabel('Đã rà soát hiệu quả POS').check();
  await page.getByLabel('Đã xem ý kiến chi nhánh').check();
  await page.getByLabel('Đã rà soát rủi ro').check();
  await page.getByLabel(/Ý kiến thẩm định/).fill('Đủ điều kiện, đề xuất hạn mức như trên.');
  await shot('mm-tsc-b3a');
  await btn('Trình KSV VHT').click();
  await expectText(/KSV VHT phê duyệt \(B3b\)/);
  // M42: người thẩm định không phê duyệt
  await asMm('tsc.vht');
  await openMm(`app/${redCode}`);
  await page.getByLabel('Hạn mức/ngày (đ)').fill('150000000');
  await shot('mm-tsc-b3b');
  await page.locator('.side').getByRole('button', { name: 'Phê duyệt', exact: true }).click();
  await expectText(/Đã duyệt: KSV VHT \(TSC\)/);
  await expectText(/KSV VHT điều chỉnh hạn mức/);
  await openMm('queue?tab=gl');
  await page.getByLabel('Chỉ hiện việc chờ tôi xử lý').uncheck();
  await expectText(/POS All in One \(NCC\)/);
});

await flow('MA không thấy làn, điểm, ý kiến nội bộ (BR-26)', async () => {
  await asMa('0988456123');
  await page.goto(`${BASE}/#/ma/app/${redCode}`);
  await expectText('Dịch vụ đã được kích hoạt');
  const body = await page.locator('.main').innerText();
  for (const s of ['Làn', 'điểm rủi ro', 'Thẩm định xong', 'Duyệt, chuyển TSC', 'KSV VHT', 'Đủ điều kiện']) if (body.includes(s)) throw new Error(`MA thấy "${s}"`);
});

await flow('Thiết bị: RM khai báo POS thông thường, ký tay, giao lắp, KH xác nhận OTP', async () => {
  await asMm('rm.hn');
  await openMm('new');
  await page.getByLabel('MST hoặc số ĐKKD').fill('0109988776');
  await btn('Tra cứu').click();
  await expectText(/CÔNG TY TNHH THƯƠNG MẠI MINH PHÁT/);
  await page.getByLabel(/Serial máy POS/).selectOption({ index: 1 });
  await page.getByLabel('Số điện thoại').fill('0912345789');
  await shot('mm-declare');
  await btn('Lưu hồ sơ').click();
  await expectText(/Gửi ký hợp đồng/);
  const code = await appCode();
  await page.locator('.store', { hasText: 'Gửi ký hợp đồng' }).getByRole('button', { name: 'Dùng file mẫu' }).click();
  await btn('Gửi ký', true).click();
  await expectText('GĐ CN ký tay hợp đồng');
  await mmAction('Tải bản hợp đồng đủ chữ ký', { f: 'FILE' });
  if (await page.getByText('KSV CN phê duyệt').count()) {
    await asMm('ksv.hn');
    await openMm(`app/${code}`);
    await mmAction('Phê duyệt', { 'Ý kiến': 'Đồng ý' });
    await asMm('rm.hn');
  }
  await expectText(/đã kích hoạt/);
  await openMm('queue?tab=gl');
  await page.locator('tr.click', { hasText: 'Giao lắp POS thông thường' }).first().click();
  await page.locator('h1', { hasText: /GL\d+/ }).waitFor();
  await expectText('Chờ lắp đặt');
  await mmAction('Hẹn lịch lắp đặt', { 'Thời gian hẹn': '2026-12-04T09:00' });
  await mmAction('Bàn giao máy', { f: 'FILE' });
  await expectText('Chờ KH xác nhận');
  await page.locator('h1', { hasText: /GL\d+/ }).waitFor();
  const gl = (await page.locator('h1').first().innerText()).match(/GL\d+/)[0];
  const box = await (await page.request.get(`${BASE}/api/sim/outbox`)).json();
  const otp = JSON.parse(box.find((x) => x.kind === 'SMS' && x.payload.includes(gl)).payload).otp;
  // Minh Phát chưa có tài khoản MA: quản trị viên là 0912345789 theo khai báo; dùng membership của merchant mới
  await asMa('0912345789');
  await page.goto(`${BASE}/#/ma/installs`);
  await page.locator('section.card', { hasText: gl }).getByRole('textbox').fill(otp);
  await shot('ma-otp');
  await page.locator('section.card', { hasText: gl }).getByRole('button', { name: 'Xác nhận' }).click();
  await page.locator('section.card', { hasText: gl }).locator('.chip', { hasText: 'Hoàn tất' }).waitFor();
});

await flow('YC: thêm điểm bán VietQR tự duyệt; thêm loa ký eFast, BGĐ ký', async () => {
  await asMa('0936818818');
  await page.goto(`${BASE}/#/ma/merchant/MC00002512/add-store`);
  await page.getByLabel('Tên điểm bán').fill('An Phat Ba Trieu');
  await page.getByLabel('Địa chỉ').fill('10 Bà Triệu, Hoàn Kiếm');
  await page.getByLabel('Tài khoản nhận tiền').fill('111006273366');
  await btn('Gửi đăng ký').click();
  await expectText(/Yêu cầu được duyệt tự động/);
  await page.goto(`${BASE}/#/ma/merchant/MC00002512/add-service`);
  await page.getByRole('checkbox', { name: /Loa thông báo/ }).click();
  await page.getByLabel(/AN PHAT HANG DAO/).check();
  await shot('ma-add-service');
  await btn('Ký phụ lục, gửi đăng ký').click();
  await efastConfirm();
  const yc = (await page.locator('h1').first().innerText()).match(/YC\d+/)[0];
  await asMm('bgd.hn');
  await bgdSign(yc);
  await openMm(`cr/${yc}`);
  await expectText('Đã duyệt, đã áp dụng');
});

await flow('Giám sát: sự kiện, Quét ngay, RS khách hàng bổ sung, đóng merchant', async () => {
  await page.goto(`${BASE}/#/mm`);
  await btn('Công cụ giả lập').click();
  await page.getByLabel('MID merchant').fill('MC00002471');
  await page.getByLabel('Sự kiện').selectOption('TAX_SUSPENDED');
  await btn('Thêm sự kiện').click();
  await toast(/Đã ghi sự kiện/);
  await shot('sim-drawer');
  await page.locator('.drawer').getByRole('button', { name: 'Đóng' }).click();
  await asMm('tsc.vht');
  await openMm('alerts');
  await btn('Quét ngay').click();
  await toast(/Tạo \d+ cảnh báo/);
  await asMm('rm.hn');
  await openMm('alerts');
  await page.locator('tr.click', { hasText: 'MST tạm ngừng' }).first().click();
  await page.locator('h1', { hasText: /CB\d+/ }).waitFor();
  const cb = (await page.locator('h1').first().innerText()).match(/CB\d+/)[0];
  await mmAction('Yêu cầu khách hàng bổ sung', { 'Tiêu đề (khách hàng thấy)': 'Rà soát lại hồ sơ', 'Nội dung đề nghị bổ sung': 'Đề nghị cung cấp xác nhận tình trạng MST.' });
  await expectText('Chờ khách hàng bổ sung');
  await asMa('0977888221');
  await page.goto(`${BASE}/#/ma/notices`);
  await page.locator('tr.click', { hasText: 'Rà soát lại hồ sơ' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Dùng file mẫu' }).click();
  await shot('ma-rs');
  await page.getByRole('dialog').getByRole('button', { name: 'Gửi bổ sung' }).click();
  await toast(/./);
  await noText(/MST tạm ngừng/);
  await asMm('rm.hn');
  await openMm(`alert/${cb}`);
  await expectText('Khách hàng đã bổ sung');
  await mmAction('Đề xuất đóng merchant', { 'Lý do đề xuất đóng': 'MST ngừng hoạt động' });
  await asMm('ksv.hn');
  await openMm(`alert/${cb}`);
  await mmAction('Xác nhận', { 'Ý kiến': 'Đồng ý đóng' });
  await expectText('Đã đóng merchant');
  await asMa('0977888221');
  await page.goto(`${BASE}/#/ma/merchant/MC00002471`);
  await expectText(/Merchant đã ngừng dịch vụ/);
});

await flow('Chưa có CIF: chuyển chi nhánh, mở CIF, ký tay, duyệt', async () => {
  await asMa('0912345789');
  await page.goto(`${BASE}/#/ma/apply`);
  await page.getByLabel(/Mã số thuế/).fill('8012678901');
  await btn('Tiếp tục').click();
  await expectText(/Bạn chưa có CIF/);
  await btn('Chụp, tải ảnh Giấy ĐKKD').click();
  await toast(/OCR xong/);
  await btn('Chụp, tải ảnh CCCD người đại diện').click();
  await toast(/CCCD hợp lệ/);
  await btn('Tiếp tục').click();
  await btn('Lưu, tiếp tục').click();
  await expectText(/Bước 4/);
  const code = await appCode();
  await btn('Gửi chi nhánh').click();
  await expectText('Chờ ký tại chi nhánh');
  await asMm('rm.hn');
  await openMm(`app/${code}`);
  await mmAction('Xác nhận đã mở CIF, tài khoản');
  await toast(/CIF/);
  await (await page.request.post(`${BASE}/api/sim/open-cif`, { data: { taxCode: '8012678901', branch: 'HN' } })).json();
  await mmAction('Xác nhận đã mở CIF, tài khoản');
  await mmAction('Tải bản hợp đồng KH đã ký', { f: 'FILE' });
  await expectText('GĐ CN ký tay hợp đồng');
  await mmAction('Tải bản hợp đồng đủ chữ ký', { f: 'FILE' });
  await expectText(/đã kích hoạt/);
});

await flow('Trả bổ sung: RM yêu cầu bổ sung, khách hàng gửi lại', async () => {
  await asMa('0904222333');
  await page.goto(`${BASE}/#/ma/apply`);
  await page.getByLabel(/Mã số thuế/).fill('0106665554');
  await btn('Tiếp tục').click();
  await btn('Chụp, tải ảnh CCCD người đại diện').click();
  await toast(/CCCD hợp lệ/);
  await btn('Tiếp tục').click();
  await btn('Lưu, tiếp tục').click();
  const code = await appCode();
  await btn('Ký hợp đồng').click();
  await efastConfirm();
  await expectText('VietinBank đang thẩm định');
  await asMm('rm.hk');
  await openMm(`app/${code}`);
  await mmAction('Yêu cầu khách hàng bổ sung', { 'Nội dung cần bổ sung (gửi khách hàng)': 'Bổ sung ảnh biển hiệu điểm bán.' });
  await expectText('Chờ KH bổ sung');
  await asMa('0904222333');
  await page.goto(`${BASE}/#/ma/app/${code}`);
  await expectText('Bổ sung ảnh biển hiệu điểm bán.');
  await page.getByLabel('Nội dung bổ sung').fill('Đã bổ sung ảnh biển hiệu.');
  await btn('Gửi lại hồ sơ').click();
  await expectText('VietinBank đang thẩm định');
});

await browser.close();
const failed = results.filter((r) => r[1] !== 'OK');
if (errors.length) console.log('Lỗi JavaScript trên trang:', errors);
console.log(`\n${results.length - failed.length}/${results.length} luồng đạt.`);
process.exit(failed.length || errors.length ? 1 : 0);
