-- Smart City Waterworks + Waste (SQLite)
-- Core entities: staff/auth, customers, water+meter, waste fee, readings, invoices (with line items),
-- payments (multi-channel), zoning/routes, GIS coordinates, logs, settings.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS staff (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK(role IN ('admin','manager','meter_reader','cashier','staff')),
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS zones (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE,
  description TEXT,
  geojson     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS routes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  zone_id     INTEGER,
  name        TEXT NOT NULL,
  description TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(zone_id) REFERENCES zones(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_routes_zone_name ON routes(zone_id, name);

CREATE TABLE IF NOT EXISTS customers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name   TEXT NOT NULL,
  address     TEXT NOT NULL,
  status      TEXT NOT NULL CHECK(status IN ('active','cancelled','overdue')) DEFAULT 'active',
  zone_id     INTEGER,
  route_id    INTEGER,
  lat         REAL,
  lng         REAL,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(zone_id) REFERENCES zones(id) ON DELETE SET NULL,
  FOREIGN KEY(route_id) REFERENCES routes(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS water_accounts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL UNIQUE,
  meter_no    TEXT NOT NULL UNIQUE,
  status      TEXT NOT NULL CHECK(status IN ('active','cancelled','overdue')) DEFAULT 'active',
  is_cutoff   INTEGER NOT NULL DEFAULT 0, -- ตัดมาตรน้ำ
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS waste_accounts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL UNIQUE,
  status      TEXT NOT NULL CHECK(status IN ('active','cancelled','overdue')) DEFAULT 'active',
  monthly_fee REAL NOT NULL DEFAULT 0 CHECK(monthly_fee >= 0),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS route_stops (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  route_id   INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  stop_order INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(route_id) REFERENCES routes(id) ON DELETE CASCADE,
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_route_stops_route_customer ON route_stops(route_id, customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_route_stops_route_order ON route_stops(route_id, stop_order);

CREATE TABLE IF NOT EXISTS readings (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id  INTEGER NOT NULL,
  meter_no     TEXT NOT NULL,
  reading_value INTEGER NOT NULL CHECK(reading_value >= 0),
  reading_date TEXT NOT NULL, -- ISO date string
  staff_id     INTEGER NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  FOREIGN KEY(staff_id) REFERENCES staff(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_readings_customer_date ON readings(customer_id, reading_date);

CREATE TABLE IF NOT EXISTS water_service_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL,
  event_type  TEXT NOT NULL CHECK(event_type IN ('cutoff','cutoff_cancelled')),
  event_date  TEXT NOT NULL, -- ISO date
  staff_id    INTEGER,
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  FOREIGN KEY(staff_id) REFERENCES staff(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_no     TEXT NOT NULL UNIQUE,
  customer_id    INTEGER NOT NULL,
  invoice_type   TEXT NOT NULL CHECK(invoice_type IN ('monthly','arrears')) DEFAULT 'monthly',
  period_start   TEXT NOT NULL,
  period_end     TEXT NOT NULL,
  prev_reading_id INTEGER,
  curr_reading_id INTEGER,
  subtotal       REAL NOT NULL CHECK(subtotal >= 0),
  discount       REAL NOT NULL DEFAULT 0 CHECK(discount >= 0),
  vat_rate       REAL NOT NULL DEFAULT 7 CHECK(vat_rate >= 0),
  vat_amount     REAL NOT NULL CHECK(vat_amount >= 0),
  total          REAL NOT NULL CHECK(total >= 0),
  status         TEXT NOT NULL CHECK(status IN ('unpaid','paid','cancelled')) DEFAULT 'unpaid',
  due_date       TEXT NOT NULL,
  qr_payload     TEXT,
  created_by_staff_id INTEGER NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  FOREIGN KEY(prev_reading_id) REFERENCES readings(id) ON DELETE SET NULL,
  FOREIGN KEY(curr_reading_id) REFERENCES readings(id) ON DELETE SET NULL,
  FOREIGN KEY(created_by_staff_id) REFERENCES staff(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_invoices_customer_period ON invoices(customer_id, period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_invoices_status_due ON invoices(status, due_date);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id  INTEGER NOT NULL,
  service     TEXT NOT NULL CHECK(service IN ('water','waste','other')),
  code        TEXT,
  description TEXT NOT NULL,
  quantity    REAL NOT NULL DEFAULT 1 CHECK(quantity >= 0),
  unit_price  REAL NOT NULL DEFAULT 0 CHECK(unit_price >= 0),
  amount      REAL NOT NULL CHECK(amount >= 0),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice ON invoice_lines(invoice_id);

CREATE TABLE IF NOT EXISTS payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no  TEXT NOT NULL UNIQUE,
  invoice_id  INTEGER NOT NULL,
  method      TEXT NOT NULL CHECK(method IN ('qr','cash','transfer','app','seven')),
  amount      REAL NOT NULL CHECK(amount > 0),
  paid_at     TEXT NOT NULL DEFAULT (datetime('now')),
  reference   TEXT,
  staff_id    INTEGER NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
  FOREIGN KEY(staff_id) REFERENCES staff(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);

CREATE TABLE IF NOT EXISTS logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  staff_id   INTEGER,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  meta_json  TEXT,
  ip         TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(staff_id) REFERENCES staff(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_logs_created_at ON logs(created_at);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS telegram_subscriptions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    TEXT NOT NULL,
  type       TEXT NOT NULL CHECK(type IN ('overdue','reading_cycle')),
  zone_id    INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY(zone_id) REFERENCES zones(id) ON DELETE SET NULL
);

