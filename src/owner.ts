import { businessFor, timeZone } from "./business.ts";
import { type Booking, findService } from "./bookings.ts";
import { localNow, prettyDate, toTime } from "./time.ts";

const business = businessFor("live");
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const liveBookings = async (db: D1Database, now: number) =>
  (await db
    .prepare("SELECT * FROM bookings WHERE calendar = 'live' AND status = 'booked' AND date >= ? ORDER BY date, start_min LIMIT 500")
    .bind(localNow(timeZone, now).date)
    .all<Booking>()).results;

/** The owner's diary, as a plain page that works on any phone. */
export const ownerPage = async (db: D1Database, now: number) => {
  const bookings = await liveBookings(db, now);
  const { results: asks } = await db
    .prepare("SELECT * FROM handoffs WHERE calendar = 'live' ORDER BY id DESC LIMIT 20")
    .all<{ phone: string | null; reason: string; created_at: number }>();
  const phone = (p: string | null) => (p ? `<a href="https://wa.me/${esc(p)}">+${esc(p)}</a>` : "No number shared");
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Diary</title><style>body{font:17px/1.5 system-ui;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#1b1b1b}
li{padding:.7rem 0;border-top:1px solid #ddd}ul{list-style:none;padding:0}</style>
<h1>${esc(business.name)}</h1><h2>Upcoming</h2><ul>${
    bookings.map((b) => `<li><b>${esc(prettyDate(b.date))}, ${toTime(b.start_min)} to ${toTime(b.end_min)}</b><br>${esc(findService(business, b.service)?.name ?? b.service)} for ${esc(b.name)}<br>${phone(b.phone)}, reference ${esc(b.ref)}</li>`).join("") || "<li>No bookings yet.</li>"
  }</ul><h2>Asked for a person</h2><ul>${
    asks.map((h) => `<li>${esc(h.reason)}<br>${phone(h.phone)}</li>`).join("") || "<li>Nobody is waiting.</li>"
  }</ul></html>`;
};

const ics = (s: string) => s.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
const stamp = (date: string, min: number) => `${date.replaceAll("-", "")}T${toTime(min).replace(":", "")}00`;

/** A calendar feed the owner can add to Google Calendar, Outlook or an iPhone. */
export const calendarFeed = async (db: D1Database, now: number) => {
  const events = (await liveBookings(db, now)).flatMap((b) => [
    "BEGIN:VEVENT",
    `UID:${b.ref}@booking-agent`,
    `DTSTAMP:${new Date(now).toISOString().replace(/[-:]|\.\d+/g, "")}`,
    `DTSTART;TZID=${timeZone}:${stamp(b.date, b.start_min)}`,
    `DTEND;TZID=${timeZone}:${stamp(b.date, b.end_min)}`,
    `SUMMARY:${ics(`${findService(business, b.service)?.name ?? b.service}: ${b.name}`)}`,
    `DESCRIPTION:${ics(`Reference ${b.ref}${b.phone ? `\nWhatsApp +${b.phone}` : ""}`)}`,
    "END:VEVENT",
  ]);
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//booking-agent//EN", `X-WR-CALNAME:${ics(business.name)}`, ...events, "END:VCALENDAR", ""].join("\r\n");
};
