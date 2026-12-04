import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  AiInputRejectedError, AiOutputTooLongError, AiUnavailableError, callModel, type AiCallLog, type ModelDeps, type UserPart,
} from "./call-model.ts";

const Answer = z.object({ answer: z.string() }).strict();

const claude: ModelDeps["providers"][number] = { name: "anthropic", url: "https://claude.test", apiKey: "cl-key", model: "cl-model" };
const openai: ModelDeps["providers"][number] = { name: "openai", url: "https://openai.test/v1", apiKey: "oa-key", model: "oa-model" };

const SYSTEM = "SECRET SYSTEM PROMPT";
const USER = "Ștefan's private CV text";
const request = { userId: "u1", task: "test_task", schema: Answer, system: SYSTEM, user: USER, maxOutputTokens: 100 };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A Claude answer: an empty thinking block (thinking is always on), then the text. */
function message(text: string | null, extra: Record<string, unknown> = {}) {
  return json({
    id: "msg_1", type: "message", role: "assistant", model: "cl-model",
    content: [{ type: "thinking", thinking: "", signature: "sig" }, ...(text === null ? [] : [{ type: "text", text }])],
    stop_reason: "end_turn", stop_sequence: null,
    usage: { input_tokens: 12, output_tokens: 3 },
    ...extra,
  });
}
const ok = (answer: unknown) => message(JSON.stringify(answer));
/** An error as Claude sends it. The message echoes the prompt, as a real one can. */
const failure = (status: number, type: string, details?: Record<string, unknown>) =>
  json({ type: "error", error: { type, message: `bad request near: ${USER}`, ...(details ? { details } : {}) } }, status);
const chat = (answer: unknown) =>
  json({ choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 7, completion_tokens: 2 } });

type Call = { url: string; body: Record<string, unknown>; headers: Headers };

/** A fetch that answers with the given responses in order and records what it was sent. */
function fakeFetch(...responses: Array<Response | (() => Promise<Response>)>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url: url.origin + url.pathname, body: JSON.parse(String(init?.body)) as Record<string, unknown>, headers: new Headers(init?.headers) });
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return typeof next === "function" ? next() : next;
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

function deps(f: typeof fetch, providers: ModelDeps["providers"] = [claude], extra: Partial<ModelDeps> = {}) {
  const logs: AiCallLog[] = [];
  const d: ModelDeps = { providers, fetch: f, logCall: async (e) => void logs.push(e), sleep: async () => undefined, ...extra };
  return { d, logs };
}

describe("callModel with Claude", () => {
  it("sends what Claude expects and returns the parsed answer", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "yes" }));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "yes" });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe("https://claude.test/v1/messages");
    // This version of the library sends the key as a bearer token.
    expect(call.headers.get("authorization")).toBe("Bearer cl-key");
    expect(call.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(call.body).toMatchObject({
      model: "cl-model",
      max_tokens: 8100,
      system: SYSTEM,
      messages: [{ role: "user", content: USER }],
      output_config: { effort: "low", format: { type: "json_schema" } },
      fallbacks: "default",
    });
    // The current Claude models refuse a temperature, and thinking cannot be turned off on all of them.
    expect(call.body).not.toHaveProperty("temperature");
    expect(call.body).not.toHaveProperty("thinking");
    expect(call.body).not.toHaveProperty("stream");

    expect(logs).toEqual([
      expect.objectContaining({ userId: "u1", task: "test_task", provider: "anthropic", model: "cl-model", status: "ok", inputTokens: 12, outputTokens: 3 }),
    ]);
  });

  it("sends the strict schema without the rules Claude does not take, and drops the null of an optional property", async () => {
    const Schema = z.object({
      name: z.string().min(1).max(40),
      note: z.string().max(200).optional(),
      tags: z.array(z.object({ label: z.string() })).max(5),
    });
    const { fetch, calls } = fakeFetch(ok({ name: "Ana", note: null, tags: [{ label: "a" }] }));
    const { d } = deps(fetch);
    const out = await callModel(d, { ...request, schema: Schema });
    expect(out).toEqual({ name: "Ana", tags: [{ label: "a" }] });
    expect(out).not.toHaveProperty("note");

    const format = (calls[0]!.body.output_config as { format: { schema: Record<string, unknown> } }).format;
    const schema = format.schema as { required: string[]; additionalProperties: unknown; properties: Record<string, Record<string, unknown>> };
    expect(schema.required).toEqual(["name", "note", "tags"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.note!.anyOf).toEqual([expect.objectContaining({ type: "string" }), { type: "null" }]);
    expect((schema.properties.tags!.items as Record<string, unknown>).additionalProperties).toBe(false);
    const sent = JSON.stringify(format.schema);
    for (const key of ["minLength", "maxLength", "maxItems"]) expect(sent).not.toContain(`"${key}"`);
    // The helper on the answer side: a parse function must not travel in the request.
    expect(Object.keys(format).sort()).toEqual(["schema", "type"]);
  });

  it("sends a PDF as a document, before the text", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "read" }));
    const { d } = deps(fetch);
    const user: UserPart[] = [{ type: "text", text: "What is in the file?" }, { type: "pdf", filename: "cv.pdf", base64: "UERG" }];
    await callModel(d, { ...request, user });
    expect((calls[0]!.body.messages as Array<{ content: unknown }>)[0]!.content).toEqual([
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: "UERG" } },
      { type: "text", text: "What is in the file?" },
    ]);
  });

  it("moves to the next provider when Claude declines, without asking Claude again", async () => {
    const { fetch, calls } = fakeFetch(message(null, { stop_reason: "refusal", content: [] }), chat({ answer: "from openai" }));
    const { d, logs } = deps(fetch, [claude, openai]);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "from openai" });
    expect(calls.map((c) => c.url)).toEqual(["https://claude.test/v1/messages", "https://openai.test/v1/chat/completions"]);
    expect(logs.map((l) => [l.provider, l.status, l.error])).toEqual([["anthropic", "error", "refused by the model"], ["openai", "ok", undefined]]);
  });

  it("throws AiOutputTooLongError when the answer is cut at the limit", async () => {
    const { fetch, calls } = fakeFetch(message('{"answer": "half', { stop_reason: "max_tokens" }));
    const { d, logs } = deps(fetch, [claude, openai]);
    await expect(callModel(d, request)).rejects.toBeInstanceOf(AiOutputTooLongError);
    expect(calls).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "error", error: "output cut off at the length limit" });
  });

  it("retries a server error once", async () => {
    const { fetch, calls } = fakeFetch(failure(500, "api_error"), ok({ answer: "second try" }));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "second try" });
    expect(calls).toHaveLength(2);
    expect(logs.map((l) => l.error)).toEqual(["HTTP 500", undefined]);
  });

  it("retries a rate limit once, but not the monthly spend cap", async () => {
    const limited = fakeFetch(failure(429, "rate_limit_error"), ok({ answer: "after the limit" }));
    await expect(callModel(deps(limited.fetch).d, request)).resolves.toEqual({ answer: "after the limit" });
    expect(limited.calls).toHaveLength(2);

    const capped = fakeFetch(failure(429, "rate_limit_error", { error_code: "enforced_spend_limit_reached" }), ok({ answer: "never" }));
    await expect(callModel(deps(capped.fetch).d, request)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(capped.calls).toHaveLength(1);
  });

  it.each([[400, "invalid_request_error"], [401, "authentication_error"], [402, "billing_error"], [404, "not_found_error"]])(
    "does not retry HTTP %i, and logs the status only",
    async (status, type) => {
      const { fetch, calls } = fakeFetch(failure(status, type), ok({ answer: "never" }));
      const { d, logs } = deps(fetch);
      await expect(callModel(d, request)).rejects.toBeInstanceOf(AiUnavailableError);
      expect(calls).toHaveLength(1);
      expect(logs).toHaveLength(1);
      expect(logs[0]!.error).toBe(`HTTP ${status}`);
      expect(JSON.stringify(logs)).not.toContain("private CV text");
    },
  );

  it("retries an answer that is not JSON, and one that does not match the schema", async () => {
    const notJson = fakeFetch(message("Here is the answer: yes"), ok({ answer: "now json" }));
    const first = deps(notJson.fetch);
    await expect(callModel(first.d, request)).resolves.toEqual({ answer: "now json" });
    expect(first.logs.map((l) => l.error)).toEqual(["output is not valid JSON", undefined]);

    const wrongShape = fakeFetch(ok({ answer: 5 }), ok({ answer: "now a string" }));
    const second = deps(wrongShape.fetch);
    await expect(callModel(second.d, request)).resolves.toEqual({ answer: "now a string" });
    expect(second.logs.map((l) => l.error)).toEqual(["output does not match the schema at answer", undefined]);
  });

  it("retries an answer with no text in it", async () => {
    const { fetch, calls } = fakeFetch(message(null), ok({ answer: "second" }));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "second" });
    expect(calls).toHaveLength(2);
    expect(logs[0]!.error).toBe("no text in the answer");
  });

  it("says the file could not be read when Claude refuses a request that carries one", async () => {
    const user: UserPart[] = [{ type: "pdf", filename: "cv.pdf", base64: "UERG" }, { type: "text", text: "Read it." }];
    const withFile = fakeFetch(failure(400, "invalid_request_error"));
    await expect(callModel(deps(withFile.fetch).d, { ...request, user })).rejects.toBeInstanceOf(AiInputRejectedError);

    const tooLarge = fakeFetch(failure(413, "request_too_large"));
    await expect(callModel(deps(tooLarge.fetch).d, { ...request, user })).rejects.toBeInstanceOf(AiInputRejectedError);

    const noFile = fakeFetch(failure(400, "invalid_request_error"));
    await expect(callModel(deps(noFile.fetch).d, request)).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it("gives up on a call that never answers", async () => {
    const hang = () => new Promise<Response>(() => {});
    const { fetch, calls } = fakeFetch(hang, hang);
    const { d, logs } = deps(fetch, [claude], { timeoutMs: 30 });
    await expect(callModel(d, request)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(calls).toHaveLength(2);
    expect(logs.map((l) => l.error)).toEqual(["timeout after 30 ms", "timeout after 30 ms"]);
  });

  it("retries a dropped connection", async () => {
    const { fetch, calls } = fakeFetch(() => Promise.reject(new TypeError("fetch failed")), ok({ answer: "back" }));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "back" });
    expect(calls).toHaveLength(2);
    expect(logs[0]!.error).toBe("network error");
  });

  it("uses the strong model for the strong tier", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "strong" }));
    const { d, logs } = deps(fetch, [{ ...claude, strongModel: "cl-strong" }]);
    await callModel(d, { ...request, tier: "strong" });
    expect(calls[0]!.body.model).toBe("cl-strong");
    expect(logs[0]!.model).toBe("cl-strong");
  });
});
