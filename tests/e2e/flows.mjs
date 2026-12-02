/**
 * Kiểm thử trình duyệt trên giao diện thật (mockup nối backend). Cần server đang chạy ở BASE và Playwright (NODE_PATH).
 *   PORT=3177 MAP_DB=./data/e2e.db npm start   (cửa sổ khác)
 *   E2E_RESET=1 BASE=http://localhost:3177 SHOTS=./shots node tests/e2e/flows.mjs [tên luồng]
 * CẢNH BÁO: script bấm "Làm lại từ đầu", xóa dữ liệu bản trải nghiệm ở BASE.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE;
// Không có mặc định: tránh xóa nhầm dữ liệu của người đang dùng bản trải nghiệm
if (!BASE || process.env.E2E_RESET !== '1') {
  console.error('Đặt BASE tới server chạy riêng cho kiểm thử và E2E_RESET=1 (script xóa toàn bộ dữ liệu ở BASE).');
  process.exit(2);
}
const SHOTS = process.env.SHOTS ?? '';
const only = process.argv[2];
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
page.setDefaultTimeout(9000);

const sel = (a, arg) => `[data-act="${a}"]${arg === undefined ? '' : `[data-arg="${arg}"]`}`;
const idle = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => !BUSY && !LOADING && LOADED === sessKey()); };
const click = async (a, arg) => {
  const inModal = page.locator(`#modal ${sel(a, arg)}`);
  await ((await inModal.count()) ? inModal : page.locator(sel(a, arg))).first().click();
  await idle();
};
const has = async (t) => page.locator('body').getByText(t, { exact: false }).first().waitFor({ state: 'visible' });
const bind = async (b, v) => { await page.locator(`[data-bind="${b}"]`).first().fill(v); };
const otp = async () => { await click('otpFill'); await click('otpOk'); };
const side = (s) => click('side', s);
const role = async (r) => { if ((await page.evaluate(() => S.ui.side)) !== 'MM') await side('MM'); await page.locator('select[data-act="role"]').selectOption(r); await idle(); };
const shot = async (n) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true }); };
const ev = (f, a) => page.evaluate(f, a);
const assert = (c, m) => { if (!c) throw new Error(m); };
const appOf = (mst) => ev((m) => S.apps.find((a) => a.info.mst === m && a.mineX !== 0), mst);

async function login(phone) {
  await side('MA');
  if (await ev(() => !!S.ui.acct)) await click('logout');
  if (await ev(() => A().view !== 'login')) await ev(() => ACT.authGo('login'));
  await page.locator('select[data-act="quickPick"]').selectOption(phone);
  await click('doLogin');
  await page.waitForFunction((p) => S.ui.acct === p, phone);
}
async function reset() { await page.goto(BASE); await idle(); await click('reset'); await Promise.all([page.waitForNavigation(), page.locator(sel('resetOk')).click()]); await idle(); }

/** Bước 1 đến 3 trên MA với hồ sơ mẫu. */
async function ob(mst, svc = async () => {}) {
  if (await ev(() => S.ui.MA.view !== 'ob')) await click('nav', 'ob');
  await svc();
  await click('obNext');
  await click('obSample', mst);
  await page.locator(sel('obCccdSample')).click();
  await page.waitForFunction(() => D().ocr.face);
  await click('obNext');
}
async function mmOpen(code) { await page.evaluate((c) => { const a = S.apps.find((x) => x.code === c); go('app', { id: a.id }); }, code); await idle(); }
async function bgdSign(id) { await role('BGD'); await click('nav', 'sign'); await click('sgSel', id); await click('sgGo'); await otp(); }

const flows = {
  async 'Đăng ký tài khoản, sai mật khẩu, quên mật khẩu'() {
    await side('MA'); await click('authGo', 'register');
    await bind('ui.auth.r.phone', '0987000111'); await page.locator('[data-bind="ui.auth.r.agree"]').check(); await click('regOtp'); await click('otpFillA'); await click('regVerify');
    await bind('ui.auth.r.name', 'Khách Thử'); await bind('ui.auth.r.email', 'thu@example.com'); await bind('ui.auth.r.pass', 'Abc@12345'); await bind('ui.auth.r.pass2', 'Abc@12345'); await click('regDone'); await has('Tạo tài khoản thành công');
    await click('regLogin'); await bind('ui.auth.pass', 'sai'); await click('doLogin'); await has('Còn 4 lần thử');
    await bind('ui.auth.pass', 'Abc@12345'); await click('doLogin'); await page.waitForFunction(() => S.ui.acct === '0987000111'); await has('Đăng ký dịch vụ chấp nhận thanh toán'); await click('logout');
    await click('authGo', 'forgot'); await bind('ui.auth.f.phone', '0987000111'); await click('fgOtp'); await click('otpFillA'); await click('fgVerify'); await bind('ui.auth.f.pass', 'Moi@12345'); await bind('ui.auth.f.pass2', 'Moi@12345'); await click('fgDone'); await has('Đã đổi mật khẩu');
  },
  async 'Làn Xanh: ABC, VietQR và loa, ký eFast, BGĐ ký, tự duyệt, loa kết nối'() {
    await login('0912345789'); await shot('ma-buoc1');
    await ob('0101234567', async () => { await click('obSvc', 'loa'); });
    await shot('ma-buoc3'); await page.locator('input[name="accOne"]').first().click(); await idle(); await click('obNext');
    await shot('ma-buoc4'); await click('obSignGo'); await has('Mã giao dịch ký'); await shot('ma-cho-efast');
    await click('esOpen'); await page.locator('[data-bind="ui.EF.lp"]').fill('x'); await click('efIn'); await page.locator('[data-bind="ui.EF.p.agree"]').check(); await shot('efast-ky'); await click('esOk'); await otp(); await has('Ký hợp đồng thành công');
    await click('esBackMA'); await click('esDone'); await has('VietinBank đang ký số hợp đồng'); await shot('ma-buoc5');
    const a = await appOf('0101234567'); assert(a.status === 'cho_vtb' && a.lane === 'x', `trạng thái ${a.status} làn ${a.lane}`);
    await bgdSign(a.id); const b = await appOf('0101234567'); assert(b.status === 'active', b.status); await shot('mm-ky-so');
    await side('MA'); await has('Hợp đồng đã được ký kết thành công'); await click('obToDone'); await has('Dịch vụ đã được kích hoạt'); await shot('ma-buoc6');
    await page.waitForFunction(() => S.loaq[0] && S.loaq[0].status === 'xong', null, { timeout: 45000 });
    await click('obToPortal'); await has('đã kết nối'); await click('nav', 'myReqs'); await shot('ma-ho-so'); await click('recTab', 'all'); await page.locator(sel('recOpen')).first().click(); await idle(); await has('Tiến trình');
  },
  async 'Làn Vàng: Bar Luna mẫu, RM trình, BGĐ ký, KSV duyệt'() {
    await role('RM'); await shot('mm-hang-doi'); await mmOpen('HS2501'); await shot('mm-rm-tham-dinh');
    for (const x of await page.locator(sel('rmCk')).all()) if ((await x.getAttribute('aria-checked')) !== 'true') { const g = await x.getAttribute('data-arg'); await click('rmCk', g); }
    await click('rmSubmit'); let a = await appOf('0109876543'); assert(a.status === 'cho_vtb', a.status);
    await bgdSign(a.id); await role('KSV'); await mmOpen('HS2501'); await shot('mm-ksv'); await click('ksvOk'); a = await appOf('0109876543'); assert(a.status === 'active', a.status);
    await click('nav', 'merchants'); await click('openMer', a.merchantId); await shot('mm-merchant');
    for (const t of ['eff', 'pttt', 'qr', 'pos', 'stores', 'docs', 'hist']) await click('merTab', t);
  },
  async 'Làn Đỏ: Sao Việt mẫu, KSV chuyển TSC, RM VHT thẩm định, KSV VHT duyệt'() {
    await role('KSV'); await mmOpen('HS2502'); await click('ksvOk'); let a = await appOf('0105556667'); assert(a.status === 'cho_tsc', a.status);
    await role('TSCR'); await mmOpen('HS2502'); for (const k of ['eff', 'br', 'risk']) await click('rmvCk', k); await shot('mm-rmvht'); await click('rmvGo');
    await role('TSC'); await mmOpen('HS2502'); await has('Đề xuất của RM VHT'); await bind('ui.MM.p.t.lim', '300.000.000'); await shot('mm-ksvvht'); await click('tscOk'); a = await appOf('0105556667'); assert(a.status === 'active', a.status);
  },
  async 'Yêu cầu bổ sung rồi gửi lại, từ chối'() {
    await role('KSV'); await mmOpen('HS2503'); await click('ksvReject'); await page.locator('#rjNote').fill('Thiếu giấy phép'); await click('rjGo'); await has('Đã yêu cầu khách hàng bổ sung');
    const a = await appOf('0108765432'); assert(a.status === 'tra_lai', a.status);
  },
  async 'Chưa có CIF: Cà phê Mộc, chi nhánh mở CIF, ký tay, GĐ CN ký tay'() {
    await side('MA'); if (await ev(() => !!S.ui.acct)) await click('logout');
    await ev(() => ACT.authGo('login')); await bind('ui.auth.phone', '0987000111'); { await bind('ui.auth.pass', 'Moi@12345'); await click('doLogin'); await page.waitForFunction(() => S.ui.acct === '0987000111'); }
    await ob('8012678901'); await click('obNext'); await has('chưa có CIF'); await click('obSignGo'); await has('đã nhận hồ sơ'); await shot('ma-chi-nhanh');
    let a = await appOf('8012678901'); assert(a.status === 'chuyen_cn', a.status);
    await role('RM'); await mmOpen(a.code); await click('k1Cif'); await click('k1UpSample'); await page.waitForFunction(() => U().p.k1.ok); await idle(); await shot('mm-k1'); await click('k1Send'); a = await appOf('8012678901'); assert(a.status === 'cho_vtb', a.status);
    await mmOpen(a.code); await click('gdSample'); await page.waitForFunction(() => U().p.g.ok); await click('gdDone'); a = await appOf('8012678901'); assert(a.status === 'active', a.status);
  },
  async 'RM khai báo merchant có POS, giao lắp, khách xác nhận nhận máy'() {
    await role('RM'); await click('nav', 'merchants'); await click('nav', 'uc3'); await click('u3Sample', '1520/QĐ-SYT');
    await click('u3Svc', 'qr').catch(() => {}); if (!(await ev(() => uc3Draft().svc.qr))) await click('u3Svc', 'qr');
    await click('u3Svc', 'pos'); await click('u3AioType', 'pos'); await shot('mm-uc3-1'); await click('u3Next');
    await page.locator('#u3DevSel0').selectOption({ index: 1 }); await click('u3DevPick', '0'); await bind('ui.MM.p.d.adm.phone', '0904222333'); await idle(); await shot('mm-uc3-2'); await click('u3Next');
    await click('u3EffTab', 'pos'); await shot('mm-uc3-3'); if (await ev(() => u3Neg(uc3Draft()))) await bind('ui.MM.p.d.explain', 'Bù bằng CASA tăng'); await click('u3Next');
    await click('u3Send'); await click('u3Signed'); await shot('mm-uc3-4'); await click('u3Step5');
    const a = await appOf('1520/QĐ-SYT'); assert(a.status === 'cho_vtb', a.status); await bgdSign(a.id);
    let b = await appOf('1520/QĐ-SYT'); if (b.status === 'cho_ksv') { await role('KSV'); await mmOpen(b.code); await click('ksvOk'); b = await appOf('1520/QĐ-SYT'); } assert(b.status === 'active', b.status);
    const id = await ev((x) => S.inst.find((y) => y.appId === x).id, b.id);
    await role('RM'); await ev((i) => go('inst', { id: i }), id); await idle(); await click('instAppt'); await click('instBb'); await shot('mm-giao-lap'); await click('instDone'); await click('instSeeMA'); await has('Xác nhận đã nhận máy'); await click('instOk', id); await otp();
    assert(await ev((i) => S.inst.find((y) => y.id === i).status === 'xong', id), 'chưa bàn giao xong');
  },
  async 'MA thêm điểm bán, đăng ký thêm POS bằng phụ lục iPay, BGĐ ký, hệ thống duyệt'() {
    await login('0977888221'); await click('nav', 'stores'); await click('maAddStoreStart'); await bind('ui.MA.p.f.name', 'TAP HOA MINH AN 2'); await bind('ui.MA.p.f.addr', '5 Phố Huế'); await click('maAsSign'); await has('TAP HOA MINH AN 2'); await shot('ma-diem-ban');
    await click('nav', 'addSvc'); await click('asSvc', 'pos'); await click('asAioType', 'pos'); await page.locator(sel('asStore')).first().click(); await idle(); await click('asSign'); await page.locator('[data-bind="ui.MA.p.agree"]').check(); await shot('ma-phu-luc'); await click('plGo'); await otp(); await has('Chờ VietinBank ký phụ lục');
    const r = await ev(() => S.reqs.find((x) => x.type === 'addSvc')); await bgdSign(r.id); const c = await ev((i) => S.reqs.find((x) => x.id === i), r.id); assert(c.status === 'xong' && c.need === 'SYS', `${c.status} ${c.need}`);
    assert(await ev((i) => S.inst.some((x) => x.reqId === i && x.status === 'cho_gan'), r.id), 'chưa tạo GL');
    await role('RM'); await ev((i) => go('inst', { id: S.inst.find((x) => x.reqId === i).id }), r.id); await idle(); await page.locator('#instSel0').selectOption({ index: 1 }); await click('instPick', '0'); await click('instAssigned'); await has('Hẹn lịch, lắp đặt');
    await role('KSV'); await ev(() => go('req', { id: S.reqs.find((x) => x.code === 'YC2602').id })); await idle(); await click('reqOk'); assert(await ev(() => S.reqs.find((x) => x.code === 'YC2602').status === 'xong'), 'YC2602');
  },
  async 'Giám sát: yêu cầu bổ sung, khách bổ sung, KSV xác nhận, đóng merchant'() {
    await role('RM'); await click('nav', 'mon'); await shot('mm-giam-sat');
    const x = await ev(() => S.alerts.find((a) => a.status === 'moi' && a.mref === 'M2512')); assert(x, 'không có cảnh báo An Phát');
    await click('cbOpen', x.id); await click('cbAsk'); await click('cbAskGo'); await login('0936818818'); await click('nav', 'myReqs'); await page.locator(sel('recOpen', `fd:${x.id}`)).click(); await idle(); await shot('ma-bo-sung'); await click('fdUpSample', x.id);
    await role('RM'); await click('nav', 'mon'); await click('cbOpen', x.id); await click('cbVerify'); await role('KSV'); await click('nav', 'mon'); await click('cbOpen', x.id); await click('cbDone'); assert(await ev((i) => S.alerts.find((a) => a.id === i).status === 'dong', x.id), 'chưa đóng');
    const y = await ev(() => S.alerts.find((a) => a.status === 'moi' && a.mref === 'M2455')); await role('RM'); await click('nav', 'mon'); await click('cbOpen', y.id); await bind('ui.MM.p.cbNote', 'Ngừng kinh doanh'); await click('cbPropClose'); await role('KSV'); await click('nav', 'mon'); await click('cbOpen', y.id); await click('cbCloseMerAsk'); await click('cbCloseMer'); assert(await ev(() => S.merchants.find((m) => m.id === 'M2455').closed), 'merchant chưa đóng');
    await role('TSCA'); await click('nav', 'mon'); await click('monRun'); await page.locator('summary', { hasText: 'Cấu hình quét' }).click(); await page.locator('[data-bind="mon.sample"]').selectOption('20'); await idle(); await page.reload(); await idle(); assert(await ev(() => Number(S.mon.sample) === 20), 'cấu hình chưa lưu');
    await click('nav', 'fees'); await bind('ui.MM.p.f.name', 'QR thử'); await bind('ui.MM.p.f.rate', '0,1%'); await bind('ui.MM.p.f.cv', '1/CV'); await bind('ui.MM.p.f.link', 'https://edoc.vietinbank.vn/1'); await click('feeAdd'); await has('QR thử');
  },
  async 'eFast: Minh Phát đăng ký MAP, người duyệt ký; liên kết MA An Khang'() {
    await side('EF'); if (await ev(() => !!EF().sess)) await click('efOut'); await click('efPick', 'minhphat.thao'); await click('efIn'); await click('efNav', 'reg'); await click('efNext'); await click('efNext'); await click('efNext'); await shot('efast-dang-ky'); await click('efSend'); await otp();
    await page.locator('select[data-act="efWho"]').selectOption('checker'); await idle(); await click('efNav', 'approve'); await click('efSign'); await otp(); await has('đã gửi VietinBank');
    const id = await ev(() => S.ef.sub.app); await bgdSign(id); await side('EF'); await click('efNav', 'map'); await has('Dịch vụ đã được kích hoạt'); await click('efToMA'); await click('nav', 'stores'); await has('MINH PHAT CAU GIAY');
    await click('logout'); await click('eflStart'); await click('eflSend'); await has('Mã đối chiếu'); await click('eflOpen'); await bind('ui.EF.lp', 'x'); await click('efIn'); await click('efLinkOk'); await otp(); await has('Liên kết thành công'); await click('eflBackMA'); await click('eflGo'); await has('Liên kết eFast, CIF'); await shot('ma-lien-ket');
  },
  async 'Trợ lý, bản mobile, mã QR, thiết bị'() {
    await role('RM'); for (const v of ['tids', 'qrs', 'sign']) { await click('nav', v); await shot(`mm-${v}`); }
    await page.locator('[data-ca="toggle"]').click(); await page.locator('.cp-chips button').first().click(); await page.locator('.cm.a').nth(1).waitFor(); await page.waitForTimeout(1200); await page.locator('[data-ca="close"]').click();
    await click('mobPv'); await shot('mobile-mm'); await side('MA'); await shot('mobile-ma'); await click('mobPv');
  },
};

let fail = 0;
await reset();
for (const [name, fn] of Object.entries(flows)) {
  if (only && !name.includes(only)) continue;
  const n0 = errors.length;
  try {
    await fn();
    if (errors.length > n0) throw new Error(`lỗi trên trang: ${errors.slice(n0).join(' | ')}`);
    console.log(`  ĐẠT  ${name}`);
  } catch (e) {
    fail++;
    const t = await page.locator('#toast').innerText().catch(() => '');
    console.log(`  LỖI  ${name}\n       ${String(e.message).split('\n').slice(0, 3).join(' ')}${t ? `\n       thông báo: ${t.replace(/\n/g, ' | ')}` : ''}${errors.length > n0 ? `\n       trang: ${errors.slice(n0).join(' | ')}` : ''}`);
    await shot(`loi-${fail}`);
    await page.reload().catch(() => {});
    await idle().catch(() => {});
  }
}
await browser.close();
console.log(fail ? `${fail} luồng lỗi` : 'Tất cả luồng đạt');
process.exit(fail ? 1 : 0);
