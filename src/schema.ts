// The app creates its own tables the first time it runs, so there is no separate setup step.
// calendar is "live" for the real business, or "demo:<visitor>" for a private practice diary.
// Times are minutes after midnight in the business's own time zone. messages.id is WhatsApp's id, so repeats are ignored.
const tables = [
  `CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY,
    ref TEXT NOT NULL UNIQUE,
    calendar TEXT NOT NULL,
    customer TEXT NOT NULL,
    phone TEXT,
    name TEXT NOT NULL,
    service TEXT NOT NULL,
    date TEXT NOT NULL,
    start_min INTEGER NOT NULL,
    end_min INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS bookings_by_day ON bookings (calendar, date, status)`,
  `CREATE INDEX IF NOT EXISTS bookings_by_customer ON bookings (calendar, customer, status)`,
  `CREATE TABLE IF NOT EXISTS messages (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    calendar TEXT NOT NULL,
    customer TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('customer', 'agent')),
    text TEXT NOT NULL,
    answered INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS messages_by_customer ON messages (calendar, customer, seq)`,
  `CREATE TABLE IF NOT EXISTS locks (
    customer TEXT PRIMARY KEY,
    until INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS handoffs (
    id INTEGER PRIMARY KEY,
    calendar TEXT NOT NULL,
    customer TEXT NOT NULL,
    phone TEXT,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS usage (
    key TEXT PRIMARY KEY,
    replies INTEGER NOT NULL
  )`,
];

let done: Promise<unknown> | undefined;

/** Safe to call on every request: it only does work once, and never touches tables that already exist. */
export const setUp = (db: D1Database) =>
  (done ??= db.batch(tables.map((t) => db.prepare(t))).catch((err) => {
    done = undefined; // try again on the next request
    throw err;
  }));
