import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  AiBusyError, AiInputRejectedError, AiOutputTooLongError, AiUnavailableError, callModel, type AiCallLog, type ModelDeps, type UserPart,
} from "./call-model.ts";
import { AiStreamBrokenError, streamModel } from "./stream-model.ts";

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

  it.each([[401, "authentication_error"], [402, "billing_error"], [404, "not_found_error"]])(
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

  it("asks once more without the answer format when Claude refuses the request", async () => {
    // Claude refuses a format whose compiled form is too large. Without one, it can wrap the JSON in words and a fence.
    const wrapped = 'Here is the result:\n```json\n{"answer": "plain {yes}"}\n```';
    const { fetch, calls } = fakeFetch(failure(400, "invalid_request_error"), message(wrapped));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "plain {yes}" });

    expect(calls).toHaveLength(2);
    const [first, second] = calls as [Call, Call];
    expect(first.body.output_config).toMatchObject({ format: { type: "json_schema" } });
    expect(second.body.output_config).toEqual({ effort: "low" });
    expect(second.body).toMatchObject({ model: "cl-model", max_tokens: 8100, fallbacks: "default" });
    expect(second.body.messages).toEqual(first.body.messages);
    // The instructions keep the app's own text and gain the schema, in the strict form the other providers get.
    const system = second.body.system as string;
    expect(system.startsWith(SYSTEM)).toBe(true);
    expect(system).toContain('"required":["answer"]');
    expect(system).toContain('"additionalProperties":false');

    // One attempt, as the app counts it: the refused request cost nothing.
    expect(logs).toEqual([expect.objectContaining({ provider: "anthropic", status: "ok", inputTokens: 12, outputTokens: 3 })]);
  });

  it("fails with the status when Claude refuses the request with and without the format", async () => {
    const { fetch, calls } = fakeFetch(failure(400, "invalid_request_error"), failure(400, "invalid_request_error"), ok({ answer: "never" }));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(calls).toHaveLength(2);
    expect(logs).toHaveLength(1);
    expect(logs[0]!.error).toBe("HTTP 400");
    expect(JSON.stringify(logs)).not.toContain("private CV text");
  });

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
    // HTTP 400 is asked once more without the answer format, so the file is refused twice before it is blamed.
    const withFile = fakeFetch(failure(400, "invalid_request_error"), failure(400, "invalid_request_error"));
    await expect(callModel(deps(withFile.fetch).d, { ...request, user })).rejects.toBeInstanceOf(AiInputRejectedError);
    expect(withFile.calls).toHaveLength(2);

    const tooLarge = fakeFetch(failure(413, "request_too_large"));
    await expect(callModel(deps(tooLarge.fetch).d, { ...request, user })).rejects.toBeInstanceOf(AiInputRejectedError);
    expect(tooLarge.calls).toHaveLength(1);

    const noFile = fakeFetch(failure(400, "invalid_request_error"), failure(400, "invalid_request_error"));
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

const enc = new TextEncoder();

/** A streamed response from the given pieces; `fail` makes the body error after them, `hang` leaves it open. */
function sse(pieces: string[], opts: { fail?: boolean; hang?: boolean } = {}) {
  const queue = [...pieces];
  const body = new ReadableStream<Uint8Array>({
    // One piece per pull, so what follows the pieces is seen only once they were read.
    pull(controller) {
      const next = queue.shift();
      if (next !== undefined) controller.enqueue(enc.encode(next));
      else if (opts.fail) controller.error(new Error("connection reset"));
      else if (!opts.hang) controller.close();
      else return new Promise<void>(() => {});
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** One server-sent event, as Claude streams it. */
const event = (type: string, data: Record<string, unknown> = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
const start = event("message_start", {
  message: {
    id: "msg_1", type: "message", role: "assistant", model: "cl-model", content: [],
    stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, output_tokens: 1 },
  },
});
const thinkingBlock = [
  event("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }),
  event("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: "PRIVATE THOUGHT" } }),
  event("content_block_stop", { index: 0 }),
];
const textBlock = (index: number, ...texts: string[]) => [
  event("content_block_start", { index, content_block: { type: "text", text: "" } }),
  ...texts.map((text) => event("content_block_delta", { index, delta: { type: "text_delta", text } })),
  event("content_block_stop", { index }),
];
const end = (stop_reason: string) => [
  event("message_delta", { delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 5 } }),
  event("message_stop"),
];

/** A finished chat-completions stream, for the provider that answers after Claude. */
const chatStream = (text: string) =>
  sse([
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`,
    "data: [DONE]\n\n",
  ]);

const streamRequest = { userId: "u1", task: "test_stream", system: SYSTEM, user: USER, maxOutputTokens: 100 };

function streamSetup(responses: Response[], extra: Partial<ModelDeps> = {}) {
  const { fetch, calls } = fakeFetch(...responses);
  const { d, logs } = deps(fetch, [claude, openai], extra);
  return { d, calls, logs };
}
async function collect(it: AsyncIterable<string>) {
  const out: string[] = [];
  for await (const chunk of it) out.push(chunk);
  return out;
}

describe("streamModel with Claude", () => {
  it("yields the text in order, without the thinking, and logs once with tokens", async () => {
    const { d, calls, logs } = streamSetup([
      sse([start, ...thinkingBlock, event("ping"), ...textBlock(1, "Hel", "lo ", "world"), ...end("end_turn")]),
    ]);
    expect(await collect(streamModel(d, streamRequest))).toEqual(["Hel", "lo ", "world"]);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe("https://claude.test/v1/messages");
    expect(call.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(call.body).toMatchObject({
      model: "cl-model",
      stream: true,
      max_tokens: 8100,
      system: SYSTEM,
      messages: [{ role: "user", content: USER }],
      output_config: { effort: "low" },
      fallbacks: "default",
    });
    // Free text: no answer format, and still no temperature.
    expect(call.body.output_config).not.toHaveProperty("format");
    expect(call.body).not.toHaveProperty("temperature");
    expect(logs).toEqual([
      expect.objectContaining({ userId: "u1", task: "test_stream", provider: "anthropic", model: "cl-model", status: "ok", inputTokens: 12, outputTokens: 5 }),
    ]);
  });

  it("keeps the text on both sides of a hand-over to a fallback model", async () => {
    // Anthropic continues a declined answer on another model in the same stream; what was sent stays valid.
    const handOver = [
      event("content_block_start", {
        index: 1,
        content_block: { type: "fallback", from: { model: "cl-model" }, to: { model: "cl-other" }, trigger: { type: "refusal", category: null } },
      }),
      event("content_block_stop", { index: 1 }),
    ];
    const { d } = streamSetup([sse([start, ...textBlock(0, "One "), ...handOver, ...textBlock(2, "two"), ...end("end_turn")])]);
    expect(await collect(streamModel(d, streamRequest))).toEqual(["One ", "two"]);
  });

  it("moves to the next provider when Claude fails before any text", async () => {
    const { d, calls, logs } = streamSetup([failure(500, "api_error"), chatStream("from second")]);
    expect(await collect(streamModel(d, streamRequest))).toEqual(["from second"]);
    expect(calls.map((c) => c.url)).toEqual(["https://claude.test/v1/messages", "https://openai.test/v1/chat/completions"]);
    expect(logs.map((l) => [l.provider, l.status, l.error])).toEqual([["anthropic", "error", "HTTP 500"], ["openai", "ok", undefined]]);
    expect(JSON.stringify(logs)).not.toContain(USER);
  });

  it("moves on when Claude declines before any text", async () => {
    const { d, logs } = streamSetup([sse([start, ...end("refusal")]), chatStream("from second")]);
    expect(await collect(streamModel(d, streamRequest))).toEqual(["from second"]);
    expect(logs[0]).toMatchObject({ provider: "anthropic", status: "error", error: "refused by the model" });
  });

  it("is broken when Claude declines after text was already sent on", async () => {
    const { d, calls, logs } = streamSetup([sse([start, ...textBlock(0, "half"), ...end("refusal")]), chatStream("never")]);
    await expect(collect(streamModel(d, streamRequest))).rejects.toBeInstanceOf(AiStreamBrokenError);
    expect(calls).toHaveLength(1);
    expect(logs).toEqual([expect.objectContaining({ status: "error", error: "refused by the model" })]);
  });

  it("is broken when the answer is cut at the length limit", async () => {
    const { d, logs } = streamSetup([sse([start, ...textBlock(0, "half"), ...end("max_tokens")]), chatStream("never")]);
    await expect(collect(streamModel(d, streamRequest))).rejects.toBeInstanceOf(AiStreamBrokenError);
    expect(logs[0]!.error).toBe("output cut off at the length limit");
  });

  it("is broken when the stream stops without an ending", async () => {
    const { d, logs } = streamSetup([sse([start, ...textBlock(0, "half")]), chatStream("never")]);
    await expect(collect(streamModel(d, streamRequest))).rejects.toBeInstanceOf(AiStreamBrokenError);
    expect(logs[0]!.error).toBe("stream ended early");
  });

  it("is broken when the connection drops after text", async () => {
    const { d, logs } = streamSetup([sse([start, ...textBlock(0, "half")], { fail: true }), chatStream("never")]);
    await expect(collect(streamModel(d, streamRequest))).rejects.toBeInstanceOf(AiStreamBrokenError);
    expect(logs[0]!.error).toBe("network error");
  });

  it("logs an error event from Claude without its message", async () => {
    const overloaded = event("error", { error: { type: "overloaded_error", message: `Overloaded near: ${USER}` } });
    const { d, logs } = streamSetup([sse([start, overloaded]), chatStream("from second")]);
    expect(await collect(streamModel(d, streamRequest))).toEqual(["from second"]);
    expect(logs[0]).toMatchObject({ provider: "anthropic", status: "error", error: "provider error" });
    expect(JSON.stringify(logs)).not.toContain(USER);
  });

  it("gives up on Claude when no text arrives within the first-chunk deadline", async () => {
    // Thinking arrives, text never does: thinking does not count as the first chunk.
    const { d, logs } = streamSetup([sse([start, ...thinkingBlock], { hang: true }), chatStream("late answer")], { timeoutMs: 30 });
    expect(await collect(streamModel(d, streamRequest))).toEqual(["late answer"]);
    expect(logs.map((l) => [l.provider, l.status])).toEqual([["anthropic", "error"], ["openai", "ok"]]);
  });

  it("stops and logs an aborted call when the signal fires", async () => {
    const controller = new AbortController();
    const { d, calls, logs } = streamSetup([sse([start, ...textBlock(0, "one").slice(0, 2)], { hang: true }), chatStream("never")]);
    const got: string[] = [];
    for await (const chunk of streamModel(d, { ...streamRequest, signal: controller.signal })) {
      got.push(chunk);
      controller.abort();
    }
    expect(got).toEqual(["one"]);
    expect(calls).toHaveLength(1);
    expect(logs).toEqual([expect.objectContaining({ provider: "anthropic", status: "error", error: "aborted" })]);
  });
});

/** Claude's rate limit: a 429 that is not the spend cap, with the wait Claude names when there is one. */
const limited = (retryAfter?: string) =>
  new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: `limit near: ${USER}` } }), {
    status: 429,
    headers: { "content-type": "application/json", ...(retryAfter ? { "retry-after": retryAfter } : {}) },
  });

/** A sleep that moves the clock on, so the waiting can run out of time in a test that takes no time. */
function clockSleep() {
  vi.useFakeTimers({ toFake: ["Date"] });
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
    vi.setSystemTime(Date.now() + ms);
  };
  return { waits, sleep };
}

describe("Claude's rate limit", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("waits as long as Claude asks, a little more at random, and asks again until it answers", async () => {
    const { waits, sleep } = clockSleep();
    const { fetch, calls } = fakeFetch(limited("3"), limited("3"), limited("3"), ok({ answer: "at last" }));
    const { d, logs } = deps(fetch, [claude], { sleep });
    await expect(callModel(d, request)).resolves.toEqual({ answer: "at last" });

    expect(calls).toHaveLength(4);
    expect(waits).toHaveLength(3);
    for (const ms of waits) {
      expect(ms).toBeGreaterThanOrEqual(3000);
      expect(ms).toBeLessThanOrEqual(3750);
    }
    expect(logs.map((l) => [l.status, l.error])).toEqual([
      ["error", "HTTP 429"], ["error", "HTTP 429"], ["error", "HTTP 429"], ["ok", undefined],
    ]);
    expect(JSON.stringify(logs)).not.toContain("private CV text");
  });

  it("waits the app's usual pause when Claude names no wait", async () => {
    const { waits, sleep } = clockSleep();
    const { fetch } = fakeFetch(limited(), ok({ answer: "yes" }));
    await expect(callModel(deps(fetch, [claude], { sleep }).d, request)).resolves.toEqual({ answer: "yes" });
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(2000);
    expect(waits[0]).toBeLessThanOrEqual(2500);
  });

  it("does not wait for the monthly spend cap", async () => {
    const { waits, sleep } = clockSleep();
    const { fetch, calls } = fakeFetch(failure(429, "rate_limit_error", { error_code: "enforced_spend_limit_reached" }), ok({ answer: "never" }));
    await expect(callModel(deps(fetch, [claude], { sleep }).d, request)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it("stops asking when the next wait would end past the call's time limit", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { waits, sleep } = clockSleep();
    const { fetch, calls } = fakeFetch(limited("3"), limited("3"), limited("3"), limited("3"), ok({ answer: "too late" }));
    const { d, logs } = deps(fetch, [claude], { sleep, timeoutMs: 10_000 });
    // Busy, not down: the browser may ask again.
    await expect(callModel(d, request)).rejects.toBeInstanceOf(AiBusyError);
    expect(waits).toEqual([3000, 3000, 3000]);
    expect(calls).toHaveLength(4);
    expect(logs).toHaveLength(4);
  });

  it("still asks only once more after a server error", async () => {
    const { waits, sleep } = clockSleep();
    const { fetch, calls } = fakeFetch(failure(500, "api_error"), failure(500, "api_error"), ok({ answer: "never" }));
    const failed = await callModel(deps(fetch, [claude], { sleep }).d, request).catch((err: unknown) => err);
    expect(failed).toBeInstanceOf(AiUnavailableError);
    expect(failed).not.toBeInstanceOf(AiBusyError);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([]);
  });

  it("waits and asks again when a stream is refused before any text", async () => {
    const { waits, sleep } = clockSleep();
    const { fetch, calls } = fakeFetch(limited("1"), sse([start, ...textBlock(0, "Hi ", "there"), ...end("end_turn")]));
    const { d, logs } = deps(fetch, [claude], { sleep });
    expect(await collect(streamModel(d, streamRequest))).toEqual(["Hi ", "there"]);
    expect(calls).toHaveLength(2);
    expect(waits).toHaveLength(1);
    expect(waits[0]).toBeGreaterThanOrEqual(1000);
    expect(waits[0]).toBeLessThanOrEqual(1250);
    expect(logs.map((l) => [l.status, l.error])).toEqual([["error", "HTTP 429"], ["ok", undefined]]);
  });

  it("gives up on a stream when the waits would pass the first-text limit", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { waits, sleep } = clockSleep();
    const { fetch, calls } = fakeFetch(limited("8"), limited("8"), limited("8"), sse([start, ...textBlock(0, "late"), ...end("end_turn")]));
    const { d } = deps(fetch, [claude], { sleep, timeoutMs: 20_000 });
    await expect(collect(streamModel(d, streamRequest))).rejects.toBeInstanceOf(AiUnavailableError);
    expect(waits).toEqual([8000, 8000]);
    expect(calls).toHaveLength(3);
  });
});
