// Dates are plain text (2026-12-30) and times are minutes after midnight, both in the business's own time zone.

const pad = (n: number) => String(n).padStart(2, "0");

export const localNow = (timeZone: string, at: number) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(at).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
};

export const isDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

export const weekday = (date: string) => new Date(date).getUTCDay();

export const prettyDate = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(date));

export const toTime = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

export const fromTime = (s: unknown): number | null => {
  const m = typeof s === "string" ? /^(\d{1,2}):(\d\d)$/.exec(s.trim()) : null;
  if (!m) return null;
  const min = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) < 24 && Number(m[2]) < 60 ? min : null;
};
