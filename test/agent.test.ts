import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker, { type Env } from "../src/index.ts";
import { type Customer, book, cancel, freeTimes, move, upcoming } from "../src/bookings.ts";
import { type AskModel, answer, languageRule } from "../src/agent.ts";
import { askFreeAi, fromChat } from "../src/free-ai.ts";
import { reply, saveIncoming } from "../src/conversation.ts";
import { setUp } from "../src/schema.ts";
import { signedByMeta } from "../src/whatsapp.ts";
import { fromTime, isDate, localNow } from "../src/time.ts";

const NOW = Date.parse("2026-12-26T09:00:00Z"); // Saturday, 10:00 in Lagos
const TUE = "2026-12-29";
const ada: Customer = { calendar: "live", id: "2348010000001", phone: "2348010000001" };
const bola: Customer = { calendar: "live", id: "2348010000002", phone: "2348010000002" };

let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let db: D1Database;
let env: Env;
beforeAll(async () => {
  proxy = await getPlatformProxy<Env>({ persist: false, remoteBindings: false });
  db = proxy.env.DB;
  await setUp(db);
  await setUp(db); // running it again is harmless
});
afterAll(() => proxy.dispose());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  for (const t of ["bookings", "messages", "locks", "handoffs", "usage"]) await db.prepare(`DELETE FROM ${t}`).run();
  env = {
    ...proxy.env, OWNER_KEY: "owner-key", WHATSAPP_APP_SECRET: "app-secret", WHATSAPP_VERIFY_TOKEN: "verify-me",
    WHATSAPP_PHONE_NUMBER_ID: "111", WHATSAPP_TOKEN: "token",
  };
  return () => { vi.useRealTimers(); vi.unstubAllGlobals(); };
});

const make = (who: Customer, start: number, service = "wash-set", date = TUE) => book(db, who, { service, date, start, name: "Ada" }, NOW);
const use = (name: string, input: object) => ({ stop_reason: "tool_use", content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "tool_use", id: "t", name, input }] });
const says = (text: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const script = (...steps: any[]) => { const seen: any[] = []; const ask: AskModel = async (r) => { seen.push(structuredClone(r)); const s = steps.shift(); if (!s || s instanceof Error) throw s ?? new Error("no more steps"); return s; }; return { ask, seen }; };
const signal = () => new AbortController().signal;

// ---- Dates ----
test("dates and times are read strictly", () => {
  expect(isDate("2026-02-30")).toBe(false);
  expect(isDate("2026-12-30")).toBe(true);
  expect(fromTime("9:30")).toBe(570);
  expect(fromTime("25:00")).toBeNull();
  expect(localNow("Africa/Lagos", Date.parse("2026-12-26T23:30:00Z"))).toEqual({ date: "2026-12-27", minutes: 30 });
});

// ---- Booking rules ----
test("only offers times that fit inside opening hours", async () => {
  const r = await freeTimes(db, "live", "knotless", TUE, NOW);
  expect(r.ok && [r.value[0], r.value.at(-1)]).toEqual([540, 840]); // 09:00 to 14:00 for a 4 hour service
});
test("respects closed days, past days, far days and short notice", async () => {
  for (const d of ["2026-12-27", "2027-01-01", "2026-12-25", "2027-03-01", "tomorrow"]) expect((await freeTimes(db, "live", "cornrows", d, NOW)).ok).toBe(false);
  const today = await freeTimes(db, "live", "wash-set", "2026-12-26", NOW);
  expect(today.ok && today.value[0]).toBe(660); // 11:00, an hour from now
});
test("books, then stops offering overlapping times", async () => {
  expect((await make(ada, 600)).ok).toBe(true);
  const r = await freeTimes(db, "live", "wash-set", TUE, NOW);
  expect(r.ok && r.value).not.toContain(570);
  expect(r.ok && r.value).toContain(540);
  expect(r.ok && r.value).toContain(660);
});
test("20 people asking for the same time at once: exactly one gets it", async () => {
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => make({ calendar: "live", id: `c${i}` }, 600 + (i % 2) * 30)));
  expect(all.filter((r) => r.ok)).toHaveLength(1);
});
test("a booking can move into its own old time but not into someone else's", async () => {
  const mine = await make(ada, 600); await make(bola, 720);
  if (!mine.ok) throw 0;
  expect((await move(db, ada, { ref: mine.value.ref, date: TUE, start: 630 }, NOW)).ok).toBe(true);
  expect((await move(db, ada, { ref: mine.value.ref, date: TUE, start: 720 }, NOW)).ok).toBe(false);
});
test("nobody can see, move or cancel another person's booking", async () => {
  const mine = await make(ada, 600); if (!mine.ok) throw 0;
  expect((await cancel(db, bola, mine.value.ref, NOW)).ok).toBe(false);
  expect((await move(db, bola, { ref: mine.value.ref, date: TUE, start: 900 }, NOW)).ok).toBe(false);
  expect(await upcoming(db, bola, NOW)).toHaveLength(0);
  expect(await upcoming(db, ada, NOW)).toHaveLength(1);
});
test("cancelling frees the time, and one person can hold three bookings at most", async () => {
  const a = await make(ada, 540); await make(ada, 600); await make(ada, 660);
  expect((await make(ada, 720)).ok).toBe(false);
  if (a.ok) await cancel(db, ada, a.value.ref, NOW);
  expect((await make(ada, 540)).ok).toBe(true);
});

test("each business has its own services, hours and diary", async () => {
  const dental: Customer = { calendar: "demo:dental:v", id: "v" };
  const car: Customer = { calendar: "demo:car:v", id: "v" };
  expect((await make(dental, 900, "wash-set")).ok).toBe(false); // hair service at the dentist
  expect((await freeTimes(db, dental.calendar, "checkup", "2026-12-27", NOW)).ok).toBe(false); // closed on Sunday
  const sunday = await freeTimes(db, car.calendar, "exterior", "2026-12-27", NOW);
  expect(sunday.ok && sunday.value.every((t) => t >= 720)).toBe(true);
  for (const [who, s] of [[dental, "checkup"], [car, "exterior"]] as const) {
    const free = await freeTimes(db, who.calendar, s, TUE, NOW);
    expect(free.ok && (await make(who, free.value[0]!, s)).ok).toBe(true);
    expect(await upcoming(db, who, NOW)).toHaveLength(1);
  }
  const seen = script(says("hi"));
  await answer(db, seen.ask, dental, [{ role: "customer", text: "hi" }], NOW, signal());
  expect(seen.seen[0].system).toContain("Brightside Dental"); expect(seen.seen[0].system).not.toContain("Kemi");
  expect(seen.seen[0].tools[0].input_schema.properties.service.enum).toContain("cleaning");
});

// ---- The agent ----
test("a normal booking sends one message with a receipt from the database", async () => {
  const { ask, seen } = script(use("check_times", { service: "cornrows", date: TUE }), use("book", { service: "cornrows", date: TUE, time: "10:00", name: "Ada" }), says("See you then!"));
  const r = await answer(db, ask, ada, [{ role: "customer", text: "Cornrows Tuesday 10am, Ada" }], NOW, signal());
  expect(r.text).toMatch(/^See you then!\n\nBooked: Cornrows\nTue,? 29 Dec, 10:00 to 12:00\nName: Ada\nPrice: ₦15,000/);
  expect(r.words).toBe("See you then!");
  expect(seen[1].messages.at(-2).content[0].type).toBe("thinking"); // passed back untouched
});
test("the AI cannot book a taken time, and is told what is free", async () => {
  await make(bola, 600);
  const { ask, seen } = script(use("book", { service: "wash-set", date: TUE, time: "10:00", name: "Ada" }), says("See you at 10!"));
  const r = await answer(db, ask, ada, [{ role: "customer", text: "10 please" }], NOW, signal());
  expect(r.changes).toHaveLength(0);
  expect(r.text).toContain("Nothing has been booked or changed yet."); // even though the AI sounded sure
  expect(seen[1].messages.at(-1).content[0]).toMatchObject({ is_error: true, content: expect.stringContaining("Free times: 09:00") });
});
test("a receipt invented by the AI never reaches the customer", async () => {
  const r = await answer(db, script(says("Booked: Cornrows\nReference: ABC123")).ask, ada, [{ role: "customer", text: "book me" }], NOW, signal());
  expect(r.text).toMatch(/^Sorry, I could not answer/);
});
const zainab = [{ role: "customer" as const, text: "Wash and set Tuesday 3pm, I am Zainab" }];
test("if the AI says it booked but did not, it is sent back and books for real", async () => {
  const { ask, seen } = script(says("Tomorrow at 3pm is free, so I've booked that for you, Zainab."), use("book", { service: "wash-set", date: TUE, time: "15:00", name: "Zainab" }), says("See you then!"));
  const r = await answer(db, ask, ada, zainab, NOW, signal());
  expect(r.changes).toHaveLength(1); expect(r.text).toMatch(/^See you then!\n\nBooked: Wash and set/);
  expect(seen[1].messages.at(-1).content).toContain("have not saved");
});
test("if the AI insists on a booking that does not exist, the customer is told the truth", async () => {
  const claim = says("I've booked that for you!");
  const r = await answer(db, script(claim, claim).ask, ada, zainab, NOW, signal());
  expect(r.changes).toHaveLength(0); expect(r.text).toContain("Nothing has been booked or changed yet.");
  const silent = await answer(db, script(claim, new Error("down")).ask, ada, zainab, NOW, signal());
  expect(silent.text).toMatch(/^Sorry, I could not answer/);
});
test("describing a real booking is still allowed, and normal replies are not checked twice", async () => {
  await make(ada, 600);
  const same = says("You are booked for Tuesday at 10:00.");
  expect((await answer(db, script(same, same).ask, ada, [{ role: "customer", text: "when is my booking?" }], NOW, signal())).text).toBe("You are booked for Tuesday at 10:00.");
  const { ask, seen } = script(says("We are fully booked on Tuesday. Is Wednesday okay?"));
  await answer(db, ask, bola, [{ role: "customer", text: "Tuesday?" }], NOW, signal());
  expect(seen).toHaveLength(1);
});
test("English and Pidgin are told apart", () => {
  for (const t of ["Abeg, I wan do cornrows tomorrow", "My name na Ada", "Una dey open today?"]) expect(languageRule(t)).toContain("Nigerian Pidgin");
  for (const t of ["How much are cornrows? Can I come on Wednesday at 12 noon? I am Ada", "I want it done today", "Donald, 3pm"]) expect(languageRule(t)).toContain("normal English");
});
test("if the AI fails after saving, the customer still gets the receipt", async () => {
  const r = await answer(db, script(use("book", { service: "wash-set", date: TUE, time: "10:00", name: "Ada" }), new Error("down")).ask, ada, [{ role: "customer", text: "yes" }], NOW, signal());
  expect(r.text).toMatch(/^Booked: Wash and set/);
});
test("an AI that never stops using tools is cut off", async () => {
  const { ask, seen } = script(...Array(20).fill(use("check_times", { service: "wash-set", date: TUE })));
  expect((await answer(db, ask, ada, [{ role: "customer", text: "hi" }], NOW, signal())).text).toMatch(/^Sorry/);
  expect(seen).toHaveLength(7);
});

// ---- The free AI ----
test("the free AI can book, using Cloudflare's message format", async () => {
  const asked: any[] = [];
  const steps = [
    { choices: [{ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "book", arguments: JSON.stringify({ service: "wash-set", date: TUE, time: "10:00", name: "Ada" }) } }] } }] },
    { choices: [{ finish_reason: "stop", message: { content: "<think>done</think>See you soon!" } }] },
  ];
  const ai = { run: async (model: string, input: any) => { asked.push({ model, input }); return steps.shift(); } };
  const r = await answer(db, askFreeAi(ai as any, "m"), ada, [{ role: "customer", text: "10 on Tuesday, Ada" }], NOW, signal());
  expect(r.text).toMatch(/^See you soon!\n\nBooked: Wash and set/);
  expect(asked[0].input.tools[0]).toMatchObject({ type: "function", function: { name: "check_times", parameters: { type: "object" } } });
  expect(asked[1].input.messages.slice(-2)).toMatchObject([{ role: "assistant", tool_calls: [{ id: "c1" }] }, { role: "tool", tool_call_id: "c1", content: expect.stringContaining("Done.") }]);
});
test("broken or missing answers from the free AI never book anything", async () => {
  expect(fromChat({ choices: [{ message: { tool_calls: [{ function: { name: "book", arguments: "{oops" } }] } }] }).content[0]!.input).toEqual({});
  const down = { run: async () => { throw new Error("daily allowance used"); } };
  const r = await answer(db, askFreeAi(down as any, "m"), ada, [{ role: "customer", text: "hi" }], NOW, signal());
  expect(r.text).toMatch(/^Sorry, I could not answer/); expect(r.changes).toHaveLength(0);
});
test("if the free AI is slow or stops halfway, it is asked once more and books only once", async () => {
  const good = { choices: [{ finish_reason: "stop", message: { content: "We do not do that here." } }] };
  const cut = { choices: [{ finish_reason: "length", message: { content: "" } }] };
  for (const first of [() => new Promise(() => {}), async () => cut]) {
    const thinking: boolean[] = [];
    const ai = { run: (_: string, i: any) => { thinking.push(i.chat_template_kwargs.enable_thinking); return thinking.length === 1 ? first() : Promise.resolve(good); } };
    const r = await answer(db, askFreeAi(ai as any, "m", 30), ada, [{ role: "customer", text: "dental?" }], NOW, signal());
    expect(r.text).toBe("We do not do that here."); expect(thinking).toEqual([true, false]);
  }
});
test("a Claude key alone never switches on paid AI", async () => {
  const used: string[] = [];
  graph(); env.AI = { run: async (m: string) => { used.push(m); return { choices: [{ finish_reason: "stop", message: { content: "Hi!" } }] }; } } as any;
  env.ANTHROPIC_API_KEY = "test-key";
  await deliverHook([{ id: "wamid.free", from: ada.id, type: "text", text: { body: "Hello" } }]);
  expect(used).toEqual(["@cf/zai-org/glm-4.7-flash"]);
});

// ---- Conversations ----
test("three quick messages get one reply", async () => {
  const sent: string[] = []; let calls = 0;
  const ask: AskModel = async () => { calls++; await new Promise((r) => setTimeout(r, 40)); return says("Hello!"); };
  const go = async (id: string) => { await saveIncoming(db, ada, id, id, NOW); await reply({ db, ask, who: ada, dailyLimit: 99, deliver: async (r) => { sent.push(r.text); } }); };
  await Promise.all([go("a"), go("b"), go("c")]);
  expect(calls).toBeLessThanOrEqual(2);
  expect(sent.length).toBe(calls);
  expect((await db.prepare("SELECT COUNT(*) n FROM messages WHERE role='customer' AND answered=0").first<{ n: number }>())!.n).toBe(0);
});
test("the daily limit stops AI calls, and demo use never blocks real customers", async () => {
  const { ask, seen } = script(says("one"), says("two"));
  const one = async (who: Customer, id: string) => { let t = ""; await saveIncoming(db, who, id, "hi", NOW); await reply({ db, ask, who, dailyLimit: 1, deliver: async (r) => { t = r.text; } }); return t; };
  const visitor = { calendar: "demo:hair:x", id: "x" };
  expect(await one(visitor, "1")).toBe("one");
  expect(await one(visitor, "2")).toMatch(/very busy day/);
  expect(await one(ada, "3")).toBe("two");
  expect(seen).toHaveLength(2);
});

// ---- WhatsApp ----
const deliverHook = async (messages: object[], opt: { secret?: string; phone?: string } = {}) => {
  const body = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: opt.phone ?? "111" }, messages } }] }] });
  const jobs: Promise<unknown>[] = [];
  const res = await worker.fetch!(new Request("https://x.test/webhook", { method: "POST", body, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", opt.secret ?? "app-secret").update(body).digest("hex")}` } }) as any, env, { waitUntil: (p: Promise<unknown>) => jobs.push(p) } as any);
  await Promise.all(jobs);
  return res.status;
};
const graph = () => { const out: any[] = []; vi.stubGlobal("fetch", async (_: string, i: RequestInit) => { out.push(JSON.parse(i.body as string)); return Response.json({}); }); return out; };

test("answers a real message once, even if WhatsApp delivers it twice", async () => {
  const out = graph(); env.TEST_AI = script(says("Hi!"), says("again")).ask;
  const m = { id: "wamid.1", from: ada.id, type: "text", text: { body: "Hello" } };
  expect(await deliverHook([m])).toBe(200); await deliverHook([m]);
  expect(out).toEqual([{ messaging_product: "whatsapp", to: ada.id, type: "text", text: { body: "Hi!", preview_url: false } }]);
});
test("replies to people whose phone number is hidden", async () => {
  const out = graph(); env.TEST_AI = script(says("Hi!")).ask;
  await deliverHook([{ id: "wamid.2", from_user_id: "NG.123", type: "text", text: { body: "Hello" } }]);
  expect(out[0]).toMatchObject({ recipient: "NG.123" }); expect(out[0].to).toBeUndefined();
});
test("rejects forged messages and ignores other numbers", async () => {
  const out = graph(); env.TEST_AI = script(says("no")).ask;
  const m = { id: "wamid.3", from: "1", type: "text", text: { body: "x" } };
  expect(await deliverHook([m], { secret: "wrong" })).toBe(403);
  expect(await deliverHook([m], { phone: "999" })).toBe(200);
  expect(await signedByMeta(new ArrayBuffer(0), "sha256=", "")).toBe(false);
  expect(out).toHaveLength(0);
});
test("asking for a person tells the owner", async () => {
  const out = graph(); env.OWNER_WHATSAPP = "2348099999999"; env.TEST_AI = script(use("ask_a_person", { reason: "Wants a refund" }), says("The owner will follow up.")).ask;
  await deliverHook([{ id: "wamid.4", from: ada.id, type: "text", text: { body: "I want a refund" } }]);
  expect(out.map((o) => o.to).sort()).toEqual([ada.id, "2348099999999"].sort());
});
test("Meta's setup check needs the right word", async () => {
  const get = (t: string) => worker.fetch!(new Request(`https://x.test/webhook?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=42`) as any, env, {} as any);
  expect(await (await get("verify-me")).text()).toBe("42"); expect((await get("nope")).status).toBe(403);
});

// ---- Owner and demo ----
test("the owner's diary and calendar are locked and escape names", async () => {
  await book(db, ada, { service: "wash-set", date: TUE, start: 600, name: "<script>Ada, B" }, NOW);
  const get = (path: string, headers = {}) => worker.fetch!(new Request(`https://x.test${path}`, { headers }) as any, env, {} as any);
  expect((await get("/owner")).status).toBe(401); expect((await get("/calendar.ics?key=bad")).status).toBe(403);
  const page = await (await get("/owner", { authorization: `Basic ${btoa("me:owner-key")}` })).text();
  expect(page).toContain("Wash and set"); expect(page).not.toContain("<script>");
  const cal = await (await get("/calendar.ics?key=owner-key")).text();
  expect(cal).toContain("DTSTART;TZID=Africa/Lagos:20261229T100000"); expect(cal).toContain("Ada\\, B");
});
test("demo bookings stay in the visitor's own diary", async () => {
  env.TEST_AI = script(use("book", { service: "wash-set", date: TUE, time: "12:30", name: "Vee" }), says("Done!")).ask;
  const post = (origin: string) => worker.fetch!(new Request("https://x.test/api/demo", { method: "POST", headers: { origin, "x-session": "0a0a0a0a-0000-4000-8000-000000000000" }, body: JSON.stringify({ text: "book" }) }) as any, env, {} as any);
  expect((await post("https://evil.test")).status).toBe(403);
  const data: any = await (await post("https://x.test")).json();
  expect(data.show).toBe(TUE);
  const live = await freeTimes(db, "live", "wash-set", TUE, NOW);
  expect(live.ok && live.value).toContain(750);
});
