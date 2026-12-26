import { type AskModel, type Change, type Turn, answer } from "./agent.ts";
import type { Customer } from "./bookings.ts";

const BUSY = "We have had a very busy day and I cannot reply any more today. Please call us or write again tomorrow.";
const LOCK_MS = 40_000;
const HISTORY = 24;
const HISTORY_AGE = 3 * 86_400_000;

/** Saves a message. Returns false if it was already saved, because WhatsApp can deliver one twice. */
export const saveIncoming = async (db: D1Database, who: Customer, id: string, text: string, now: number) =>
  (await db
    .prepare("INSERT OR IGNORE INTO messages (id, calendar, customer, role, text, created_at) VALUES (?, ?, ?, 'customer', ?, ?)")
    .bind(id, who.calendar, who.id, text, now)
    .run()).meta.changes > 0;

/** Counts one more use and says whether it is still within the limit. */
export const within = async (db: D1Database, key: string, limit: number) => {
  const row = await db
    .prepare("INSERT INTO usage (key, replies) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET replies = replies + 1 RETURNING replies")
    .bind(key)
    .first<{ replies: number }>();
  return (row?.replies ?? 1) <= limit;
};

type Sent = { text: string; changes: Change[] };
type Options = {
  db: D1Database; ask: AskModel; who: Customer; dailyLimit: number;
  deliver: (reply: Sent) => Promise<void>;
  onHandoff?: (reason: string) => Promise<void>;
};

/**
 * Answers everything this customer has sent that has no answer yet.
 * Only one copy runs per customer, and messages sent close together get one reply.
 */
export const reply = async ({ db, ask, who, dailyLimit, deliver, onHandoff }: Options) => {
  const lock = `${who.calendar}|${who.id}`;
  const signal = AbortSignal.timeout(24_000);

  for (let round = 0; round < 3; round++) {
    const now = Date.now();
    const got = await db
      .prepare("INSERT INTO locks (customer, until) VALUES (?1, ?2) ON CONFLICT (customer) DO UPDATE SET until = ?2 WHERE until < ?3")
      .bind(lock, now + LOCK_MS, now)
      .run();
    if (!got.meta.changes) return; // another copy is answering and will pick this message up

    try {
      const { results } = await db
        .prepare(
          `SELECT * FROM (SELECT seq, role, text, answered FROM messages
           WHERE calendar = ? AND customer = ? AND created_at > ? ORDER BY seq DESC LIMIT ?) ORDER BY seq`,
        )
        .bind(who.calendar, who.id, now - HISTORY_AGE, HISTORY)
        .all<Turn & { seq: number; answered: number }>();
      const waiting = results.filter((m) => m.role === "customer" && !m.answered);
      if (!waiting.length) return;

      const kind = who.calendar === "live" ? "live" : "demo"; // demo visitors can never use up the real customers' limit
      const day = new Date(now).toISOString().slice(0, 10);
      const allowed = await within(db, `${kind}|${day}`, dailyLimit);
      const out = allowed
        ? await answer(db, ask, who, results, now, signal)
        : { text: BUSY, words: BUSY, changes: [] as Change[], handoff: undefined };

      // Record first. If sending fails, the booking and the conversation are still correct.
      await db.batch([
        db.prepare("UPDATE messages SET answered = 1 WHERE calendar = ? AND customer = ? AND role = 'customer' AND seq <= ?")
          .bind(who.calendar, who.id, waiting.at(-1)!.seq),
        db.prepare("INSERT INTO messages (id, calendar, customer, role, text, answered, created_at) VALUES (?, ?, ?, 'agent', ?, 1, ?)")
          .bind(crypto.randomUUID(), who.calendar, who.id, out.words, Date.now()),
      ]);
      if (out.handoff) {
        await db.prepare("INSERT INTO handoffs (calendar, customer, phone, reason, created_at) VALUES (?, ?, ?, ?, ?)")
          .bind(who.calendar, who.id, who.phone ?? null, out.handoff, Date.now()).run();
        await onHandoff?.(out.handoff).catch((e) => console.error("[handoff]", e.message));
      }
      await deliver(out);
    } finally {
      await db.prepare("DELETE FROM locks WHERE customer = ?").bind(lock).run();
    }
    // A message can arrive while this one is being answered. Checked after the lock is gone, so none is missed.
    const more = await db
      .prepare("SELECT 1 FROM messages WHERE calendar = ? AND customer = ? AND role = 'customer' AND answered = 0 LIMIT 1")
      .bind(who.calendar, who.id).first();
    if (!more) return;
  }
};
