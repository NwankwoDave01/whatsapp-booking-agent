-- calendar is "live" for the real business, or "demo:<visitor>" for a private practice diary.
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  calendar TEXT NOT NULL,
  customer TEXT NOT NULL,
  phone TEXT,
  name TEXT NOT NULL,
  service TEXT NOT NULL,
  date TEXT NOT NULL,            -- 2026-12-30
  start_min INTEGER NOT NULL,    -- minutes after midnight, business time
  end_min INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  created_at INTEGER NOT NULL
);
CREATE INDEX bookings_by_day ON bookings (calendar, date, status);
CREATE INDEX bookings_by_customer ON bookings (calendar, customer, status);

CREATE TABLE messages (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,       -- WhatsApp's own id, so a repeated delivery is ignored
  calendar TEXT NOT NULL,
  customer TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('customer', 'agent')),
  text TEXT NOT NULL,
  answered INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX messages_by_customer ON messages (calendar, customer, seq);

-- One reply at a time per customer.
CREATE TABLE locks (
  customer TEXT PRIMARY KEY,
  until INTEGER NOT NULL
);

CREATE TABLE handoffs (
  id INTEGER PRIMARY KEY,
  calendar TEXT NOT NULL,
  customer TEXT NOT NULL,
  phone TEXT,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE usage (
  key TEXT PRIMARY KEY,
  replies INTEGER NOT NULL
);
