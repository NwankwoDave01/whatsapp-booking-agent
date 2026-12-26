import { type Business, businessFor, timeZone } from "./business.ts";
import { addDays, isDate, localNow, toTime, weekday } from "./time.ts";

/** Who is writing. This always comes from WhatsApp or the demo session, never from the AI. */
export type Customer = { calendar: string; id: string; phone?: string };

export type Booking = {
  ref: string; customer: string; phone: string | null; name: string; service: string;
  date: string; start_min: number; end_min: number;
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string) => ({ ok: false, error }) as const;

export const findService = (business: Business, id: unknown) => business.services.find((s) => s.id === id);

/** Practice diaries start with some busy times, so the demo behaves like a working day. */
export const demoBusy = (calendar: string, date: string): [number, number][] => {
  if (!calendar.startsWith("demo:")) return [];
  const seed = [...`${calendar.split(":")[1]}${date}`].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const [open, close] = businessFor(calendar).hours[weekday(date)] ?? [0, 0];
  const first = open + ((seed >>> 3) % 4) * 30;
  const second = first + 210 + ((seed >>> 7) % 4) * 30;
  return ([[first, first + 90], [second, second + 120]] as [number, number][]).filter(([, end]) => end <= close);
};

const checkDate = (business: Business, date: unknown, now: number): Result<string> => {
  if (!isDate(date)) return fail("The date must look like 2026-12-30.");
  const today = localNow(timeZone, now).date;
  if (date < today) return fail("That date has passed.");
  if (date > addDays(today, business.daysAhead)) return fail(`Bookings open ${business.daysAhead} days ahead.`);
  return { ok: true, value: date };
};

/** Free start times for a service on a day. `ignore` skips a booking that is being moved. */
export const freeTimes = async (
  db: D1Database, calendar: string, serviceId: unknown, date: unknown, now: number, ignore = "",
): Promise<Result<number[]>> => {
  const business = businessFor(calendar);
  const service = findService(business, serviceId);
  if (!service) return fail("Unknown service.");
  const day = checkDate(business, date, now);
  if (!day.ok) return day;
  const open = business.hours[weekday(day.value)];
  if (!open || business.closedDates.includes(day.value)) return fail("Closed that day.");

  const { results } = await db
    .prepare("SELECT start_min, end_min FROM bookings WHERE calendar = ? AND date = ? AND status = 'booked' AND ref != ?")
    .bind(calendar, day.value, ignore)
    .all<{ start_min: number; end_min: number }>();
  const busy = [...results.map((r): [number, number] => [r.start_min, r.end_min]), ...demoBusy(calendar, day.value)];

  const local = localNow(timeZone, now);
  const earliest = day.value === local.date ? local.minutes + business.notice : 0;
  const times: number[] = [];
  for (let t = open[0]; t + service.minutes <= open[1]; t += business.step) {
    if (t >= earliest && !busy.some(([a, b]) => t < b && t + service.minutes > a)) times.push(t);
  }
  return { ok: true, value: times };
};

export const upcoming = async (db: D1Database, who: Customer, now: number) => {
  const local = localNow(timeZone, now);
  const { results } = await db
    .prepare(
      `SELECT * FROM bookings WHERE calendar = ? AND customer = ? AND status = 'booked'
       AND (date > ? OR (date = ? AND start_min > ?)) ORDER BY date, start_min`,
    )
    .bind(who.calendar, who.id, local.date, local.date, local.minutes)
    .all<Booking>();
  return results;
};

const newRef = () => {
  const letters = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no 0/O or 1/I/L
  return [...crypto.getRandomValues(new Uint8Array(6))].map((b) => letters[b % letters.length]).join("");
};

const notFree = async (db: D1Database, calendar: string, service: unknown, date: unknown, now: number, ignore = "") => {
  const free = await freeTimes(db, calendar, service, date, now, ignore);
  const list = free.ok && free.value.length ? ` Free times: ${free.value.map(toTime).join(", ")}.` : " Nothing else is free that day.";
  return fail(`That time is not free.${list}`);
};

export const book = async (
  db: D1Database, who: Customer, input: { service: unknown; date: unknown; start: number | null; name: unknown }, now: number,
): Promise<Result<Booking>> => {
  const business = businessFor(who.calendar);
  const service = findService(business, input.service);
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g, " ").slice(0, 60) : "";
  if (!service) return fail("Unknown service.");
  if (!name) return fail("Ask for the customer's name first.");
  const free = await freeTimes(db, who.calendar, input.service, input.date, now);
  if (!free.ok) return free;
  if (input.start === null || !free.value.includes(input.start)) return notFree(db, who.calendar, input.service, input.date, now);
  if ((await upcoming(db, who, now)).length >= business.maxPerCustomer) {
    return fail(`This customer already has ${business.maxPerCustomer} upcoming bookings, which is the limit.`);
  }

  const row: Booking = {
    ref: newRef(), customer: who.id, phone: who.phone ?? null, name, service: service.id,
    date: input.date as string, start_min: input.start, end_min: input.start + service.minutes,
  };
  // The check and the save are one database step, so two people can never take the same time.
  const saved = await db
    .prepare(
      `INSERT INTO bookings (ref, calendar, customer, phone, name, service, date, start_min, end_min, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
       WHERE NOT EXISTS (SELECT 1 FROM bookings WHERE calendar = ?2 AND date = ?7 AND status = 'booked'
                         AND start_min < ?9 AND end_min > ?8)`,
    )
    .bind(row.ref, who.calendar, who.id, row.phone, row.name, row.service, row.date, row.start_min, row.end_min, now)
    .run();
  if (!saved.meta.changes) return notFree(db, who.calendar, input.service, input.date, now);
  return { ok: true, value: row };
};

/** Finds a booking only if it belongs to this customer. */
const own = async (db: D1Database, who: Customer, ref: unknown, now: number) =>
  (await upcoming(db, who, now)).find((b) => b.ref === String(ref ?? "").trim().toUpperCase());

export const move = async (
  db: D1Database, who: Customer, input: { ref: unknown; date: unknown; start: number | null }, now: number,
): Promise<Result<Booking>> => {
  const old = await own(db, who, input.ref, now);
  if (!old) return fail("This customer has no upcoming booking with that reference.");
  const free = await freeTimes(db, who.calendar, old.service, input.date, now, old.ref);
  if (!free.ok) return free;
  if (input.start === null || !free.value.includes(input.start)) {
    return notFree(db, who.calendar, old.service, input.date, now, old.ref);
  }
  const end = input.start + (old.end_min - old.start_min);
  const saved = await db
    .prepare(
      `UPDATE bookings SET date = ?1, start_min = ?2, end_min = ?3
       WHERE ref = ?4 AND calendar = ?5 AND customer = ?6 AND status = 'booked'
       AND NOT EXISTS (SELECT 1 FROM bookings o WHERE o.calendar = ?5 AND o.date = ?1 AND o.status = 'booked'
                       AND o.ref != ?4 AND o.start_min < ?3 AND o.end_min > ?2)`,
    )
    .bind(input.date, input.start, end, old.ref, who.calendar, who.id)
    .run();
  if (!saved.meta.changes) return notFree(db, who.calendar, old.service, input.date, now, old.ref);
  return { ok: true, value: { ...old, date: input.date as string, start_min: input.start, end_min: end } };
};

export const cancel = async (db: D1Database, who: Customer, ref: unknown, now: number): Promise<Result<Booking>> => {
  const old = await own(db, who, ref, now);
  if (!old) return fail("This customer has no upcoming booking with that reference.");
  await db
    .prepare("UPDATE bookings SET status = 'cancelled' WHERE ref = ? AND calendar = ? AND customer = ?")
    .bind(old.ref, who.calendar, who.id)
    .run();
  return { ok: true, value: old };
};
