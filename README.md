# Backend MAP Smart Onboarding (POC)

Backend cho MAP Smart Onboarding theo SRS bản đầy đủ, CR-HG4-G09b (RM VHT thẩm định trong `cho_tsc`), mockup MA, MM và phương án backend (`PHUONG_AN_BACKEND_MAP.md`). TypeScript, Fastify 5, SQLite (better-sqlite3), monorepo npm workspaces.

## Chạy

Cần Node 22.

```bash
npm install
npm test               # 63 test: unit, API, kịch bản TC-01 đến TC-25
npm run test:scenarios # chỉ kịch bản TC
npm run typecheck
npm run seed           # nạp dữ liệu mẫu vào data/map.db
npm start              # http://localhost:3000, tự nạp dữ liệu mẫu nếu DB trống
MAP_MANUAL_CLOCK=1 npm start   # đồng hồ tua được qua POST /api/sim/clock (demo SLA, hạn RS)
```

Biến môi trường: `PORT`, `MAP_DB` (mặc định `data/map.db`), `MAP_TOKEN_SECRET`, `MAP_CALLBACK_SECRET`, `MAP_MANUAL_CLOCK`, `MAP_CLOCK_START`.

## Tài khoản mẫu

| Kênh | Đăng nhập | Mật khẩu |
| --- | --- | --- |
| MM | `rm.hn` (RM Nguyễn Thị B), `rm.bd`, `rm.hk`, `gdv.hn`, `bgd.hn` (BGĐ Lê Thị D), `bgd.bd`, `ksv.hn` (KSV Trần Văn C), `ksv.bd`, `tsc.rm` (RM VHT Nguyễn Hải Yến), `tsc.rm2`, `tsc.vht` (KSV VHT Đỗ Minh Khôi), `tsc.vht2`, `tsc.admin` | `Vtb@1234` (thay IAM ngân hàng) |
| MA | `0912345789` (ABC, có CIF, Xanh), `0903112456` (Bar Luna, Vàng), `0988456123` (Sao Việt, Đỏ khi có thẻ), `0911555777` (Phú Gia, MATCH), `0904222333` (Du lịch Q), `0936818818` (An Phát, merchant đang hoạt động), `0977888221` (Minh An, merchant), `0904000669` (Hồ Tây, merchant Đỏ) | `Abc@1234` |

`POST /api/mm/auth/login {username, password}`, `POST /api/ma/auth/login {phone, password}`, sau đó gửi `Authorization: Bearer <token>`.

## Cấu trúc

```
packages/core/src         Lõi không phụ thuộc hạ tầng
  machines/               5 máy trạng thái: application, changeRequest, install (GL, LD, KL), alert
  machine.ts              Engine chung: canTransition (vai trò -> trạng thái -> pre -> validate), allowedActions
  lane.ts                 Chấm điểm, phân làn BR-06..09, điểm sự kiện G-14
  sla.ts, clock.ts        Lịch làm việc G-08, SLA theo làn, Clock thay được
  efficiency.ts           Hiệu quả POS, chia đều 1/14 khi thiếu tỷ trọng (G-05)
  messages.ts             Danh mục thông báo MSG-* (xuất ra data/messages.json)
apps/api/src
  db/                     Lược đồ, migration, seed
  lib/                    Khóa lạc quan, audit, outbox, xác thực, phạm vi dữ liệu, step()
  services/               applicationService, approvalService, activationService, deviceService,
                          changeRequestService, monitoringService, checks
  serializers/views.ts    maView (BR-26), mmView (allowedActions, bước con TSC)
  mcp/mcpService.ts       17 tool, xác nhận hai bước
  jobs/                   scanDaily, slaTick, rsExpire, outbox worker, job_lock
  sim/                    Giả lập core banking, CSDL ĐKDN, CIC, OCR, eFast, iPay, NCC, đối tác loa
  app.ts, server.ts
tests/unit, tests/api, tests/scenarios
```

## Quy ước

- Mỗi lệnh nghiệp vụ: đọc kèm `version`, `canTransition`, cập nhật `WHERE version = ?` (không đổi dòng nào: 409 `CONFLICT`), ghi `audit_log` và `outbox` cùng transaction, commit. Không gọi hệ thống ngoài trong transaction.
- `audit_log` chỉ thêm (trigger chặn UPDATE, DELETE). Lần bị chặn bởi M41, M42 ghi `outcome = DENIED`.
- Mọi lệnh ghi nhận `Idempotency-Key` (lặp lại trả phản hồi cũ, header `idempotent-replay: true`) và `If-Match` (version).
- Lỗi: 400 Zod, 401, 403 sai vai trò, 404 ngoài phạm vi, 409 `INVALID_TRANSITION` hoặc `CONFLICT`, 422 vi phạm quy tắc kèm `msgCode`, 504 `MSG-C01`.
- Callback `POST /callbacks/sign`, `POST /callbacks/partner/{aio,speaker}`: header `x-signature` = HMAC-SHA256 hex của body, `idempotencyKey` lưu `callback_inbox`, bản lặp trả 200 `duplicate: true`.
- Mã: HSnnnn, YCnnnn, GL/LD/KLnnnn, CBnnnn (RS cùng số), MID `MC` + 8 số, TID 8 số, VAC `9688` + 8 số, hợp đồng `MAP-yyyy-nnnnnnn`.

## API chính

| Nhóm | Endpoint |
| --- | --- |
| Chung | `GET /api/health`, `GET /api/me` |
| MA onboarding | `POST /api/ma/applications`, `GET/PATCH /api/ma/applications/:code`, `POST .../documents` (OCR), `.../sign` (`EFAST`, `IPAY`, `BRANCH`), `.../withdraw-branch`, `.../resubmit` |
| MA sau kích hoạt | `GET /api/ma/merchants[/:mid]`, `POST /api/ma/change-requests` (`ADD_STORE`, `ADD_SERVICE`), `GET /api/ma/change-requests[/:code]`, `GET /api/ma/install-requests`, `POST /api/ma/install-requests/:code/confirm` (OTP), `GET /api/ma/supplements`, `POST /api/ma/supplements/:code/submit`, `GET /api/ma/my-records` (BR-29) |
| MM onboarding | `GET /api/mm/lookup?idNo=`, `POST /api/mm/applications`, `GET /api/mm/applications[?status=&lane=&mine=true]`, `GET /api/mm/applications/:code` |
| MM thao tác hồ sơ | `POST /api/mm/applications/:code/{send, cif-confirm, advice-confirm, branch-paper-upload, customer-not-sign, reassign-device, rm-submit, bank-sign, bank-paper-upload, approve, rmv-submit, rmv-return-branch, return-rmv, return, reject}`, `PUT .../rmv-draft`, `POST /api/mm/sign/batch` |
| MM yêu cầu | `GET /api/mm/change-requests[/:code]`, `POST /api/mm/change-requests/:code/{paper-upload, bank-sign, bank-paper-upload, approve, rmv-submit, rmv-return-branch, return-rmv, reject}`, `PUT .../rmv-draft` |
| MM thiết bị | `GET /api/mm/install-requests[/:code]`, `POST /api/mm/install-requests/:code/{assign, appointment, handover, resend}`, `GET /api/mm/devices` |
| MM merchant | `GET /api/mm/merchants[/:mid]` |
| Giám sát | `GET /api/mm/alerts[/:code]`, `POST /api/mm/alerts/:code/{verify, ask-customer, propose-close, confirm, return}`, `GET/PUT /api/mm/scan-config`, `POST /api/mm/scan/run` |
| MCP | `GET /internal/mcp/tools`, `POST /internal/mcp/call {tool, args}` |
| Giả lập | `POST /api/sim/sign/:signRequestId`, `/api/sim/events`, `/api/sim/partner/:code/{accepted,installed,connected}`, `/api/sim/system` (treo hệ thống ngoài), `/api/sim/clock`, `/api/sim/jobs/run`, `GET /api/sim/outbox` |

Mọi phản hồi chi tiết trên MM kèm `allowedActions`; giao diện chỉ bật nút có trong danh sách này.

## Luồng duyệt và CR-HG4-G09b

- Xanh: KH ký số -> `cho_vtb` -> BGĐ ký -> `active` (hệ thống duyệt). Vàng: `cho_rm` -> RM trình -> `cho_vtb` -> BGĐ ký -> `cho_ksv` -> KSV duyệt -> `active`. Đỏ: KSV duyệt -> `cho_tsc`.
- `cho_tsc` không thêm trạng thái, chia bước con theo `rmv_at`: rỗng là B3a (TSC_RM thẩm định: 3 mục rà soát, hạn mức, đề xuất, ý kiến), có giá trị là B3b (TSC_KSV phê duyệt).
- M41: KSV VHT duyệt khi B3a chưa xong. M42: người thẩm định B3a không phê duyệt B3b (và người tạo không duyệt). Thao tác sai bước con: 409.
- RM VHT trả chi nhánh: `cho_ksv`, lý do nội bộ, không báo khách hàng. KSV VHT trả RM VHT: xóa `rmv_at`, `rmv_by`, bỏ tích, giữ nháp hạn mức và ý kiến. KSV VHT sửa hạn mức: audit `TSC_LIMITS_ADJUSTED`, lịch sử "KSV VHT điều chỉnh hạn mức: trước → sau". Người duyệt hiển thị "KSV VHT (TSC)".
- Yêu cầu sau onboarding (YC) làn Đỏ dùng cùng B3a, B3b; hạn mức chỉ bắt buộc khi thêm thẻ (G-12).

## Bảng kịch bản TC

Bộ docs/10 của kit không có trong tài liệu được giao, nên số TC dựng lại theo phương án mục 9. Đổi số cho khớp bộ TC chính thức chỉ cần sửa tên `describe`.

| TC | Nội dung | Test |
| --- | --- | --- |
| TC-01 | MA Xanh, eFast, tự duyệt, MID, VAC, QR, SMS, kích hoạt idempotent | `tests/scenarios/onboarding.test.ts` |
| TC-02 | Vàng: RM thẩm định, BGĐ ký, KSV duyệt | onboarding |
| TC-03 | Đỏ: KSV, B3a, B3b, tạo LD | onboarding |
| TC-04, TC-05 | Chỉ QR tối đa Vàng; MATCH chỉ xét khi có thẻ | onboarding, `tests/unit/core.test.ts` |
| TC-06 | Làn chốt khi KH ký (G-02); ký hết hạn K06; HKD không ký eFast | onboarding |
| TC-07 | BR-26: MA không thấy làn, điểm, lý do nội bộ, người duyệt | onboarding |
| TC-08 đến TC-10 | OCR mờ I04, CCCD hết hạn I05, sai người I06 | onboarding |
| TC-11 | BR-34: trùng hồ sơ mở M47, merchant đang hoạt động S18 | onboarding |
| TC-12 | Chưa có CIF: chuyen_cn, M26, mở CIF, ký tay; G-10 KH không ký | onboarding |
| TC-13 | MCP xác nhận hai bước, hết hạn, đổi version | `tests/scenarios/control.test.ts` |
| TC-14 | Sai vai trò 403, chưa đăng nhập 401 | control |
| TC-15 | Ngoài phạm vi chi nhánh 404; TSC thấy toàn hệ thống | control |
| TC-16 | Quyền tool MCP; M41 chặn ngay ở bước đề xuất, ghi DENIED | control |
| TC-17 | If-Match 409 CONFLICT; Idempotency-Key trả phản hồi cũ | control |
| TC-18 | Hệ thống ngoài treo 504 MSG-C01; NCC quá hạn FAILED, gửi lại | control |
| TC-19 | Callback sai HMAC 401; lặp idempotencyKey | control |
| TC-20 | Trả lại bổ sung (N02), gửi lại; từ chối (N03) | control |
| TC-21 | M41, DENIED, trạng thái và version không đổi; kiểm M40, M43 | `tests/scenarios/tsc.test.ts` |
| TC-22 | M42 người thẩm định không phê duyệt | tsc |
| TC-23 | Sai bước con: 409 | tsc |
| TC-24 | RM VHT trả chi nhánh, không báo khách hàng | tsc |
| TC-25 | KSV VHT trả RM VHT; điều chỉnh hạn mức; đề xuất từ chối | tsc |

Ngoài ra: `tests/api/mm-devices.test.ts` (MM ký tay, GL đủ vòng, M13, M15, M16, G-03 first-wins, KL qua callback đối tác), `tests/api/change-requests.test.ts` (YC Xanh tự duyệt, ký tại chi nhánh, ký số, Vàng, Đỏ qua B3a, B3b, R11), `tests/api/monitoring.test.ts` (G-14b, G-14, áp làn khi KSV xác nhận, RS, quá hạn, đóng merchant).

## Quyết định ở mục 11 phương án

- Bỏ trạng thái `da_duyet` và `cho_rmx`; `cho_tsc` chia bước con theo `rmv_at`.
- Giữ SQLite cho POC; mọi truy vấn qua better-sqlite3, dễ chuyển sang PostgreSQL.
- Giả lập toàn bộ hệ thống ngoài trong `apps/api/src/sim` (core, CSDL ĐKDN, CIC, blacklist, SIMO, MATCH, OCR, eFast, iPay, NCC POS All in One, đối tác loa, SMS, email).
- Ngoài phạm vi (P1): biểu phí theo công văn, công văn, QR quốc tế.

## Giả định cần xác nhận

- Nội dung MSG-M47, MSG-S18, MSG-K02, MSG-K03 do backend soạn, SRS chưa có văn bản.
- Đăng nhập MM dùng mật khẩu chung `Vtb@1234` thay IAM ngân hàng.
- YC tạo bởi RM trên MM (UC-MM-06 mục A) và thay đổi thông tin trên MA (UC-MA-12) trả MSG-R11 theo SRS; phần áp dụng các loại CONTACT, REP, DKKD, MCC, ACC, FEE, STOP đã có sẵn, bật bằng cờ `maChangeInfoEnabled`.
- Ký số YC: trước khi khách hàng ký, YC ở `cho_ky_cn` với `need = KH`, không hiện trong hàng đợi MM.
- Chọn mẫu hồ sơ Xanh tự duyệt dùng băm (merchant, ngày quét) để kết quả ổn định giữa các lần chạy.
