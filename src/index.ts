import { businessFor, businesses, isBusiness, timeZone } from "./business.ts";
import { type Customer, demoBusy, findService } from "./bookings.ts";
import type { AskModel, Change } from "./agent.ts";
import { askClaude } from "./claude.ts";
import { askFreeAi } from "./free-ai.ts";
import { reply, saveIncoming, within } from "./conversation.ts";
import { calendarFeed, ownerPage } from "./owner.ts";
import { setUp } from "./schema.ts";
import { addDays, localNow, prettyDate, toTime, weekday } from "./time.ts";
import { type Incoming, readMessages, same, send, signedByMeta } from "./whatsapp.ts";

export type Env = {
  DB: D1Database;
  AI: Ai; AI_PROVIDER: string; FREE_MODEL: string; CLAUDE_MODEL: string;
  GRAPH_VERSION: string; DAILY_REPLY_LIMIT: string; DEMO_MESSAGES_PER_DAY: string; OWNER_WHATSAPP: string;
  ANTHROPIC_API_KEY?: string; OWNER_KEY?: string;
  WHATSAPP_TOKEN?: string; WHATSAPP_PHONE_NUMBER_ID?: string; WHATSAPP_APP_SECRET?: string; WHATSAPP_VERIFY_TOKEN?: string;
  /** Tests put a scripted AI here. */
  TEST_AI?: AskModel;
};

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
/** Free unless someone sets AI_PROVIDER to "claude" and adds a key, so it can never start costing money by accident. */
const model = (env: Env): AskModel | null => {
  if (env.TEST_AI) return env.TEST_AI;
  if (env.AI_PROVIDER === "claude") return env.ANTHROPIC_API_KEY ? askClaude(env.ANTHROPIC_API_KEY, env.CLAUDE_MODEL) : null;
  return askFreeAi(env.AI, env.FREE_MODEL);
};
const limit = (env: Env) => Number(env.DAILY_REPLY_LIMIT) || 100;

// ---- WhatsApp ----

const handleWhatsApp = async (env: Env, messages: Incoming[]) => {
  const ask = model(env);
  if (!ask) return console.error("[whatsapp] AI_PROVIDER is claude, but ANTHROPIC_API_KEY is not set");
  const people = new Map<string, Customer>();
  for (const m of messages) {
    const who: Customer = { calendar: "live", id: m.customer, phone: m.phone };
    const text = m.text ?? "(The customer sent a photo, voice note or file. You cannot open it. Ask them to type instead.)";
    if (await saveIncoming(env.DB, who, m.id, text, Date.now())) people.set(who.id, who);
  }
  await Promise.all([...people.values()].map((who) =>
    reply({
      db: env.DB, ask, who, dailyLimit: limit(env),
      deliver: (r) => send(env, who, r.text),
      onHandoff: async (reason) => {
        if (!env.OWNER_WHATSAPP) return;
        await send(env, { phone: env.OWNER_WHATSAPP }, `A customer needs you: ${reason}\n${who.phone ? `https://wa.me/${who.phone}` : "They have not shared a phone number."}`);
      },
    }).catch((e) => console.error("[whatsapp]", e.message)),
  ));
};

const webhook = async (request: Request, env: Env, ctx: ExecutionContext) => {
  if (request.method === "GET") {
    const q = new URL(request.url).searchParams;
    const ok = q.get("hub.mode") === "subscribe" && env.WHATSAPP_VERIFY_TOKEN &&
      (await same(q.get("hub.verify_token") ?? "", env.WHATSAPP_VERIFY_TOKEN));
    return ok ? new Response(q.get("hub.challenge")) : new Response("Forbidden", { status: 403 });
  }
  const body = await request.arrayBuffer();
  if (!(await signedByMeta(body, request.headers.get("x-hub-signature-256"), env.WHATSAPP_APP_SECRET ?? ""))) {
    return new Response("Forbidden", { status: 403 });
  }
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(body)); } catch { return new Response("Bad request", { status: 400 }); }
  const messages = readMessages(payload, env.WHATSAPP_PHONE_NUMBER_ID ?? "");
  if (messages.length) ctx.waitUntil(handleWhatsApp(env, messages)); // answer Meta at once, reply after
  return new Response("OK");
};

// ---- Demo page ----

const diary = async (db: D1Database, calendar: string) => {
  const business = businessFor(calendar);
  const today = localNow(timeZone, Date.now()).date;
  const { results } = await db
    .prepare("SELECT ref, name, service, date, start_min, end_min FROM bookings WHERE calendar = ? AND status = 'booked' AND date >= ?")
    .bind(calendar, today).all<{ ref: string; name: string; service: string; date: string; start_min: number; end_min: number }>();
  return Array.from({ length: business.daysAhead + 1 }, (_, i) => addDays(today, i)).map((date) => {
    const open = business.closedDates.includes(date) ? null : business.hours[weekday(date)] ?? null;
    return {
      date, label: prettyDate(date), open,
      items: open ? [
        ...demoBusy(calendar, date).map(([start, end]) => ({ start, end, title: "Busy", yours: false, time: `${toTime(start)} to ${toTime(end)}` })),
        ...results.filter((b) => b.date === date).map((b) => ({
          start: b.start_min, end: b.end_min, yours: true, ref: b.ref,
          title: `${findService(business, b.service)?.name}, ${b.name}`, time: `${toTime(b.start_min)} to ${toTime(b.end_min)}`,
        })),
      ].sort((a, b) => a.start - b.start) : [],
    };
  });
};

/** The page also runs on Vercel, which has no AI or database, so it calls this Worker from there. The daily limits still apply. */
const fromVercel = (origin: string) => /^https:\/\/([a-z0-9-]+-)?whatsapp-booking-agent(-[a-z0-9-]+)?\.vercel\.app$/.test(origin);
const allowed = (request: Request) => {
  const origin = request.headers.get("origin") ?? "";
  return origin === new URL(request.url).origin || fromVercel(origin);
};
const share = (request: Request, response: Response) => {
  const origin = request.headers.get("origin") ?? "";
  response.headers.append("vary", "Origin");
  if (fromVercel(origin)) {
    response.headers.set("access-control-allow-origin", origin);
    response.headers.set("access-control-allow-headers", "content-type, x-session");
    response.headers.set("access-control-max-age", "86400");
  }
  return response;
};

const demo = async (request: Request, env: Env) => {
  const url = new URL(request.url);
  const session = request.headers.get("x-session") ?? "";
  if (!/^[a-f0-9-]{36}$/.test(session)) return json({ error: "Reload the page and try again." }, 400);
  const id = url.searchParams.get("business") ?? "hair";
  if (!isBusiness(id)) return json({ error: "Unknown business." }, 400);
  const business = businesses[id];
  const who: Customer = { calendar: `demo:${id}:${session}`, id: session };

  if (request.method === "GET") return json({ name: business.name, starters: business.starters, days: await diary(env.DB, who.calendar) });
  if (request.method !== "POST" || !allowed(request)) return json({ error: "Not allowed." }, 403);

  const ask = model(env);
  if (!ask) return json({ error: "The demo is not switched on yet." }, 503);
  const body = await request.json<{ text?: unknown }>().catch(() => null);
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, 500) : "";
  if (!text) return json({ error: "Type a message first." }, 400);

  const day = new Date().toISOString().slice(0, 10);
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  if (!(await within(env.DB, `demo|${ip}|${day}`, Number(env.DEMO_MESSAGES_PER_DAY) || 20))) return json({ error: "You have reached today's demo limit. It opens again tomorrow." }, 429);

  await saveIncoming(env.DB, who, crypto.randomUUID(), text, Date.now());
  const sent: { text: string; changes: Change[] }[] = [];
  await reply({ db: env.DB, ask, who, dailyLimit: limit(env), deliver: async (r) => { sent.push(r); } });
  return json({
    replies: sent.map((r) => r.text),
    show: sent.flatMap((r) => r.changes).at(-1)?.booking.date ?? null,
    days: await diary(env.DB, who.calendar),
  });
};

// ---- Owner ----

const owner = async (request: Request, env: Env, url: URL) => {
  if (!env.OWNER_KEY) return new Response("Set OWNER_KEY first.", { status: 503 });
  const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
  if (url.pathname === "/calendar.ics") {
    if (!(await same(url.searchParams.get("key") ?? "", env.OWNER_KEY))) return new Response("Forbidden", { status: 403 });
    return new Response(await calendarFeed(env.DB, Date.now()), { headers: { ...headers, "content-type": "text/calendar; charset=utf-8" } });
  }
  const auth = request.headers.get("authorization") ?? "";
  let password = "";
  try { password = atob(auth.replace(/^Basic /, "")).split(":").slice(1).join(":"); } catch { /* wrong format */ }
  if (!(await same(password, env.OWNER_KEY))) {
    return new Response("Sign in", { status: 401, headers: { "www-authenticate": 'Basic realm="Diary"' } });
  }
  return new Response(await ownerPage(env.DB, Date.now()), { headers: { ...headers, "content-type": "text/html; charset=utf-8" } });
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/demo" && request.method === "OPTIONS") return share(request, new Response(null, { status: 204 }));
      await setUp(env.DB);
      if (url.pathname === "/webhook") return await webhook(request, env, ctx);
      if (url.pathname === "/api/demo") return share(request, await demo(request, env));
      if (url.pathname === "/owner" || url.pathname === "/calendar.ics") return await owner(request, env, url);
      return new Response("Not found", { status: 404 });
    } catch (err) {
      console.error("[server]", err instanceof Error ? err.stack : err);
      return share(request, json({ error: "Something went wrong. Please try again." }, 500));
    }
  },
} satisfies ExportedHandler<Env>;
