import type { Env } from "./index.ts";

export type Incoming = { id: string; customer: string; phone?: string; text: string | null };

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Compares two secrets without leaking how much of them matched. */
export const same = async (a: string, b: string) => {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]!), 0) === 0;
};

/** True only if Meta signed exactly these bytes with the app secret. */
export const signedByMeta = async (body: ArrayBuffer, header: string | null, secret: string) => {
  if (!header || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return same(header, `sha256=${hex(await crypto.subtle.sign("HMAC", key, body))}`);
};

/** Customer messages in a webhook, for this phone number only. Delivery receipts are skipped. */
export const readMessages = (payload: any, phoneNumberId: string): Incoming[] => {
  const out: Incoming[] = [];
  for (const entry of payload?.entry ?? []) {
    for (const { value } of entry?.changes ?? []) {
      if (value?.metadata?.phone_number_id !== phoneNumberId) continue;
      for (const m of value.messages ?? []) {
        // People with a WhatsApp username may have no phone number here, only a user id.
        const customer = m.from_user_id ?? m.from;
        if (!m.id || !customer || m.type === "system" || m.type === "reaction") continue;
        const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
        out.push({ id: m.id, customer, phone: m.from, text: typeof text === "string" ? text.slice(0, 1000) : null });
      }
    }
  }
  return out;
};

export const send = async (env: Env, to: { phone?: string | null; id?: string }, body: string) => {
  const res = await fetch(`https://graph.facebook.com/${env.GRAPH_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      ...(to.phone ? { to: to.phone } : { recipient: to.id }),
      type: "text",
      text: { body: body.slice(0, 4096), preview_url: false },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`WhatsApp ${res.status}: ${(await res.text()).slice(0, 300)}`);
};
