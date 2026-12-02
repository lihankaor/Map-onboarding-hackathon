/**
 * Migration theo phiên bản. SQLite cho POC (phương án mục 11.3); lên môi trường thật cần AD riêng.
 * Cột JSON lưu dạng TEXT. Mọi bảng nghiệp vụ có `version` cho khóa lạc quan.
 */
export const MIGRATIONS: Array<{ id: number; name: string; sql: string }> = [
  {
    id: 1,
    name: 'init',
    sql: `
CREATE TABLE branches (code TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);

CREATE TABLE staff (
  id TEXT PRIMARY KEY,               -- tên đăng nhập, vd rm.hn
  code TEXT NOT NULL UNIQUE,         -- mã cán bộ, vd RM0101
  name TEXT NOT NULL,
  title TEXT,
  role TEXT NOT NULL CHECK (role IN ('RM','GDV','BGD','KSV','TSC_RM','TSC_KSV','TSC_ADMIN')),
  branch TEXT REFERENCES branches(code),
  phone TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE ma_users (
  phone TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  password_hash TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  efast_linked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE',  -- ACTIVE, INVITED
  created_at TEXT NOT NULL
);

CREATE TABLE sequences (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

CREATE TABLE applications (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  src TEXT NOT NULL CHECK (src IN ('MA','EFAST','MM')),
  owner_phone TEXT,
  status TEXT NOT NULL,
  lane TEXT NOT NULL DEFAULT 'X',
  score INTEGER NOT NULL DEFAULT 0,
  score_items TEXT NOT NULL DEFAULT '[]',
  lane_capped INTEGER NOT NULL DEFAULT 0,
  lane_locked_at TEXT,
  tax_code TEXT,
  cif TEXT,
  info TEXT NOT NULL DEFAULT '{}',
  svc TEXT NOT NULL DEFAULT '{}',
  stores TEXT NOT NULL DEFAULT '[]',
  branches_json TEXT NOT NULL DEFAULT '[]',
  acc_mode TEXT,
  admin TEXT,
  fees TEXT,
  efficiency TEXT,
  risk TEXT,
  sign_method TEXT,
  cust_signed INTEGER NOT NULL DEFAULT 0,
  signed_at TEXT,
  bank_signed INTEGER NOT NULL DEFAULT 0,
  bank_sign_by TEXT,
  bank_sign_at TEXT,
  contract_no TEXT,
  no_cif INTEGER NOT NULL DEFAULT 0,
  cif_done INTEGER NOT NULL DEFAULT 0,
  advice TEXT,
  advice_done INTEGER NOT NULL DEFAULT 0,
  branch_code TEXT,
  sup_why TEXT,
  ref_rm TEXT,
  notify_br TEXT,
  rm_id TEXT,
  rm_note TEXT,
  rm_at TEXT,
  ksv_note TEXT,
  approved_by TEXT,
  approved_at TEXT,
  return_from TEXT,
  return_reason TEXT,
  return_internal INTEGER NOT NULL DEFAULT 0,
  reject_reason TEXT,
  rmv_checks TEXT,
  rmv_limits TEXT,
  rmv_proposal TEXT,
  rmv_note TEXT,
  rmv_by TEXT,
  rmv_at TEXT,
  limits TEXT,
  merchant_id TEXT,
  submitted_at TEXT,
  sla_due TEXT,
  sla_breached INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX ix_app_status ON applications(status);
CREATE INDEX ix_app_tax ON applications(tax_code);
CREATE INDEX ix_app_cif ON applications(cif);
CREATE INDEX ix_app_branch ON applications(branch_code);

CREATE TABLE sign_requests (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,          -- APPLICATION, CHANGE_REQUEST
  entity_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('EFAST','IPAY')),
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING, SIGNED, REJECTED, EXPIRED
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE merchants (
  id TEXT PRIMARY KEY,
  mid TEXT NOT NULL UNIQUE,
  application_id TEXT UNIQUE,         -- kích hoạt idempotent theo application.id
  name TEXT NOT NULL,
  name_en TEXT,
  tax_code TEXT,
  cif TEXT,
  biz_type TEXT,
  address TEXT,
  rep TEXT,
  contact TEXT,
  mcc TEXT,
  svc TEXT NOT NULL DEFAULT '{}',
  lane TEXT NOT NULL DEFAULT 'X',
  score INTEGER NOT NULL DEFAULT 0,
  risk TEXT,
  channel TEXT,
  contract_no TEXT,
  branch_code TEXT,
  rm_id TEXT,
  fees TEXT,
  limits TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','CLOSED')),
  closed_at TEXT,
  close_reason TEXT,
  last_review_at TEXT,
  approved_by TEXT,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX ix_mer_tax ON merchants(tax_code);
CREATE INDEX ix_mer_cif ON merchants(cif);

CREATE TABLE merchant_branches (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  role TEXT NOT NULL CHECK (role IN ('ADMIN','STAFF')),
  owner INTEGER NOT NULL DEFAULT 0,
  store_ids TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  UNIQUE (phone, merchant_id)
);

CREATE TABLE stores (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  branch_name TEXT,
  name TEXT NOT NULL,                 -- tên trên QR
  address TEXT,
  ward TEXT,
  province TEXT,
  phone TEXT,
  revenue INTEGER,
  photo TEXT,
  account_no TEXT,
  vac TEXT UNIQUE,
  pttt TEXT NOT NULL DEFAULT '[]',
  pos_qty INTEGER NOT NULL DEFAULT 0,
  aio_qty INTEGER NOT NULL DEFAULT 0,
  loa_qty INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE',  -- ACTIVE, SUSPENDED, CLOSED
  created_at TEXT NOT NULL
);

CREATE TABLE qrs (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id),
  vac TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TEXT NOT NULL
);

CREATE TABLE devices (
  serial TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('REGULAR','AIO','SPEAKER')),
  stock_branch TEXT,
  status TEXT NOT NULL DEFAULT 'IN_STOCK' CHECK (status IN ('IN_STOCK','RESERVED','IN_USE','FAULTY','RECALL')),
  tid TEXT,
  merchant_id TEXT,
  store_id TEXT,
  ref TEXT,
  note TEXT,
  version INTEGER NOT NULL DEFAULT 1
);

-- Terminal (TID) gắn serial. Một serial chỉ có một terminal đang giữ hoặc đang dùng (G-03 first-wins).
CREATE TABLE terminals (
  tid TEXT PRIMARY KEY,
  serial TEXT NOT NULL,
  merchant_id TEXT,
  store_id TEXT,
  install_request_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('RESERVED','ACTIVE','INACTIVE')),
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_terminal_serial_live ON terminals(serial) WHERE status IN ('RESERVED','ACTIVE');

CREATE TABLE install_requests (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('GL','LD','KL')),
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  application_id TEXT,
  change_request_id TEXT,
  branch_code TEXT,
  rm_id TEXT,
  vendor TEXT,
  vendor_ref TEXT,
  items TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  appointment_at TEXT,
  delivery_date TEXT,
  handover_files TEXT,
  sla_due TEXT,
  sla_breached INTEGER NOT NULL DEFAULT 0,
  send_status TEXT,                   -- PENDING, SENT, FAILED (gửi đối tác)
  otp TEXT,
  otp_expires TEXT,
  done_at TEXT,
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE change_requests (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('ADD_STORE','ADD_SERVICE','CHANGE_GEN','CHANGE_SVC')),
  src TEXT NOT NULL CHECK (src IN ('MA','MM')),
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  title TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  snapshot TEXT NOT NULL DEFAULT '[]',
  lane TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  score_items TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL CHECK (status IN ('cho_ky_cn','cho_vtb','cho','xong','tu_choi')),
  need TEXT,
  after_need TEXT,
  sign_mode TEXT,                     -- EFAST, IPAY, PAPER, NONE
  need_bank_sign INTEGER NOT NULL DEFAULT 0,
  need_limits INTEGER NOT NULL DEFAULT 0,
  cust_signed INTEGER NOT NULL DEFAULT 0,
  bank_signed INTEGER NOT NULL DEFAULT 0,
  bank_sign_by TEXT,
  bank_sign_at TEXT,
  auto_approved INTEGER NOT NULL DEFAULT 0,
  ref_rm TEXT,
  branch_code TEXT,
  rmv_checks TEXT, rmv_limits TEXT, rmv_proposal TEXT, rmv_note TEXT, rmv_by TEXT, rmv_at TEXT,
  limits TEXT,
  approved_by TEXT,
  approved_at TEXT,
  reject_reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE scan_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cycle_x INTEGER NOT NULL, cycle_v INTEGER NOT NULL, cycle_d INTEGER NOT NULL,
  sample_pct INTEGER NOT NULL CHECK (sample_pct IN (5,10,20,30)),
  rules TEXT NOT NULL,
  events TEXT NOT NULL,
  last_run TEXT,
  next_run TEXT,
  updated_by TEXT,
  updated_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE alerts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,          -- CBnnnn; MA hiển thị RSnnnn cùng số
  kind TEXT NOT NULL CHECK (kind IN ('HS','SK')),
  rule_key TEXT NOT NULL,
  event_type TEXT,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  branch_code TEXT,
  title TEXT NOT NULL,
  detail TEXT,
  source TEXT,
  severity TEXT NOT NULL DEFAULT 'MEDIUM',
  cycle TEXT,
  score_before INTEGER, score_after INTEGER,
  lane_before TEXT, lane_after TEXT,
  status TEXT NOT NULL,
  proposal TEXT,
  rm_note TEXT,
  close_reason TEXT,
  done_at TEXT,
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
-- Không trùng cảnh báo đang mở cùng merchant, cùng loại
CREATE UNIQUE INDEX ux_alert_open ON alerts(merchant_id, rule_key) WHERE status IN ('moi','gui_kh','kh_bo_sung','cho_ksv');

CREATE TABLE supplement_requests (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,          -- RSnnnn
  alert_id TEXT NOT NULL REFERENCES alerts(id),
  merchant_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN, SUBMITTED, EXPIRED, CLOSED
  files TEXT,
  submitted_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE pending_actions (
  id TEXT PRIMARY KEY,
  tool TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_code TEXT NOT NULL,
  action TEXT NOT NULL,
  payload TEXT NOT NULL,
  entity_version INTEGER,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING, DONE, CANCELLED, EXPIRED, FAILED
  result TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Nhật ký chỉ thêm (NFR-05). visibility CUSTOMER: hiện trong lịch sử trên MA (ngôn ngữ khách hàng, BR-26).
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'OK' CHECK (outcome IN ('OK','DENIED')),
  from_state TEXT,
  to_state TEXT,
  note TEXT,
  customer_note TEXT,
  before_json TEXT,
  after_json TEXT,
  ip TEXT
);
CREATE INDEX ix_audit_entity ON audit_log(entity_type, entity_id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log chỉ thêm'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log chỉ thêm'); END;

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                 -- SMS, EMAIL, MA_NOTICE, PARTNER_AIO, PARTNER_SPEAKER, EOFFICE
  target TEXT,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING', -- PENDING, SENT, FAILED
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sent_at TEXT
);

CREATE TABLE callback_inbox (
  idempotency_key TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  payload TEXT NOT NULL,
  result TEXT,
  received_at TEXT NOT NULL
);

CREATE TABLE idempotency (
  key TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  route TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (key, actor_id)
);

CREATE TABLE job_lock (name TEXT PRIMARY KEY, owner TEXT, locked_until TEXT NOT NULL);

-- Nguồn sự kiện giả lập cho giám sát (ĐKDN, CIC, blacklist, SIMO)
CREATE TABLE sim_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  merchant_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  detail TEXT,
  consumed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
`,
  },
  {
    id: 2,
    name: 'ui',
    // Cột ui: phần dữ liệu màn hình của mockup không nằm trong mô hình lõi (biểu mẫu khách khai, nhãn thiết bị mẫu, bản nháp).
    sql: `
ALTER TABLE applications ADD COLUMN ui TEXT;
ALTER TABLE merchants ADD COLUMN ui TEXT;
ALTER TABLE stores ADD COLUMN ui TEXT;
ALTER TABLE change_requests ADD COLUMN ui TEXT;
ALTER TABLE install_requests ADD COLUMN ui TEXT;
ALTER TABLE ma_users ADD COLUMN ui TEXT;
ALTER TABLE ma_users ADD COLUMN draft TEXT;
CREATE TABLE ui_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
`,
  },
];
