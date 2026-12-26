import type { AskModel, ModelReply } from "./agent.ts";

type Call = { id?: string; function?: { name?: string; arguments?: unknown } };
type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: string };

const parse = (args: unknown): Record<string, unknown> => {
  try {
    const value = typeof args === "string" ? JSON.parse(args) : args;
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {}; // the booking code then rejects it and tells the AI what is missing
  }
};

/** The agent keeps one message format. This turns it into the one Cloudflare's models read. */
export const toChat = (system: string, messages: { role: string; content: string | Block[] }[]) => {
  const out: Record<string, unknown>[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (typeof m.content === "string") out.push({ role: m.role, content: m.content });
    else if (m.role === "assistant") {
      out.push({
        role: "assistant",
        content: m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n") || null,
        tool_calls: m.content.filter((b) => b.type === "tool_use")
          .map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input) } })),
      });
    } else for (const b of m.content) out.push({ role: "tool", tool_call_id: b.tool_use_id, content: b.content });
  }
  return out;
};

export const fromChat = (raw: any): ModelReply => {
  const choice = raw?.choices?.[0];
  if (!choice?.message) throw new Error("The free AI sent an empty answer");
  const text = String(choice.message.content ?? "").replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trim();
  const calls: Call[] = choice.message.tool_calls ?? [];
  return {
    content: [
      ...(text ? [{ type: "text", text }] : []),
      ...calls.map((c) => ({ type: "tool_use", id: c.id ?? crypto.randomUUID(), name: c.function?.name ?? "", input: parse(c.function?.arguments) })),
    ],
    stop_reason: calls.length ? "tool_use" : choice.finish_reason === "length" ? "max_tokens" : "end_turn",
  };
};

/** How long the first try may take before a quicker one replaces it. */
const FIRST_TRY_MS = 10_000;

/** Cloudflare Workers AI. It needs no key, and on the free plan it stops at the daily allowance instead of charging. */
export const askFreeAi = (ai: Ai, model: string, firstTry = FIRST_TRY_MS): AskModel => async ({ system, tools, messages }, signal) => {
  const attempt = async (think: boolean, stop: AbortSignal) => {
    stop.throwIfAborted();
    const request = ai.run(model as any, {
      messages: toChat(system, messages as any),
      tools: (tools as any[]).map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })),
      tool_choice: "auto",
      max_completion_tokens: 2000,
      temperature: 0.2,
      chat_template_kwargs: { enable_thinking: think },
    } as any);
    const late = new Promise<never>((_, no) => stop.addEventListener("abort", () => no(new Error("The free AI took too long")), { once: true }));
    const reply = fromChat(await Promise.race([request, late]));
    if (reply.stop_reason === "max_tokens" || !reply.content.length) throw new Error("The free AI did not finish its answer");
    return reply;
  };
  try {
    return await attempt(true, AbortSignal.any([signal, AbortSignal.timeout(firstTry)]));
  } catch (err) {
    // It sometimes thinks for too long. Nothing has been saved at this point, so asking again is safe.
    console.warn("[free-ai] trying again:", err instanceof Error ? err.message : err);
    return attempt(false, signal);
  }
};
