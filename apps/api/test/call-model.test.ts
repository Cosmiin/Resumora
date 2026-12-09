import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AiInputRejectedError, AiOutputTooLongError, AiUnavailableError, callModel, providersFromEnv, type AiCallLog, type ModelDeps } from "../src/ai/call-model.ts";
import { ModelScoreSchema } from "@resumora/shared";

const Answer = z.object({ answer: z.string() }).strict();

const providers: ModelDeps["providers"] = [
  { name: "openrouter", url: "https://openrouter.test/v1", apiKey: "or-key", model: "or-model" },
  { name: "openai", url: "https://openai.test/v1", apiKey: "oa-key", model: "oa-model" },
];

const SYSTEM = "SECRET SYSTEM PROMPT";
const USER = "Ștefan's private CV text";
const request = { userId: "u1", task: "test_task", schema: Answer, system: SYSTEM, user: USER, maxOutputTokens: 100 };

function ok(content: unknown) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }],
      usage: { prompt_tokens: 12, completion_tokens: 3 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}
const status = (code: number) => new Response(JSON.stringify({ error: { message: `upstream ${code}` } }), { status: code });

/** A fetch that answers with the given responses in order, recording which URL was called. */
function fakeFetch(...responses: Array<Response | (() => Promise<Response>)>) {
  const calls: { url: string; body: Record<string, unknown>; auth: string | null }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      auth: new Headers(init?.headers).get("authorization"),
    });
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return typeof next === "function" ? next() : next;
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

function deps(f: typeof fetch, extra: Partial<ModelDeps> = {}) {
  const logs: AiCallLog[] = [];
  const d: ModelDeps = { providers, fetch: f, logCall: async (e) => void logs.push(e), sleep: async () => undefined, ...extra };
  return { d, logs };
}

describe("callModel", () => {
  it("returns parsed output", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "yes" }));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "yes" });

    expect(calls[0]!.url).toBe("https://openrouter.test/v1/chat/completions");
    expect(calls[0]!.auth).toBe("Bearer or-key");
    expect(calls[0]!.body).toMatchObject({
      model: "or-model",
      temperature: 0,
      response_format: { type: "json_schema", json_schema: { name: "test_task", strict: true } },
    });
    expect(logs).toEqual([
      expect.objectContaining({ userId: "u1", task: "test_task", provider: "openrouter", model: "or-model", status: "ok", inputTokens: 12, outputTokens: 3 }),
    ]);
  });

  it("asks OpenRouter not to store or train on the data", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "yes" }));
    await callModel(deps(fetch).d, request);
    expect(calls[0]!.body).toMatchObject({
      max_tokens: 100,
      provider: { data_collection: "deny", zdr: true, require_parameters: true },
    });
  });

  it("uses OpenAI's own token-limit field, which its GPT-5 models require", async () => {
    const { fetch, calls } = fakeFetch(status(400), ok({ answer: "from openai" }));
    await expect(callModel(deps(fetch).d, request)).resolves.toEqual({ answer: "from openai" });
    expect(calls[1]!.body).toMatchObject({ max_completion_tokens: 100, store: false });
    expect(calls[1]!.body).not.toHaveProperty("max_tokens");
    expect(calls[1]!.body).not.toHaveProperty("provider");
  });

  it("retries once on 429 then succeeds", async () => {
    const { fetch, calls } = fakeFetch(status(429), ok({ answer: "second" }));
    const { d } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "second" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://openrouter.test/v1/chat/completions",
      "https://openrouter.test/v1/chat/completions",
    ]);
  });

  it("falls back to OpenAI", async () => {
    const { fetch, calls } = fakeFetch(status(500), status(503), ok({ answer: "from openai" }));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "from openai" });
    expect(calls[2]!.url).toBe("https://openai.test/v1/chat/completions");
    expect(calls[2]!.body.model).toBe("oa-model");
    expect(logs.map((l) => `${l.provider}:${l.status}`)).toEqual(["openrouter:error", "openrouter:error", "openai:ok"]);
  });

  it("treats schema-invalid output as a retry", async () => {
    const { fetch } = fakeFetch(ok({ wrong: 1 }), ok({ answer: "fixed" }));
    const { d } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "fixed" });
  });

  it("treats non-JSON output as a retry", async () => {
    const { fetch } = fakeFetch(ok("not json at all"), ok({ answer: "fixed" }));
    const { d } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "fixed" });
  });

  it("throws AiUnavailableError when all fail", async () => {
    const { fetch } = fakeFetch(status(500), status(500), status(500), status(500));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(logs).toHaveLength(4);
    expect(logs.every((l) => l.status === "error")).toBe(true);
  });

  it("does not retry 400", async () => {
    const { fetch, calls } = fakeFetch(status(400), ok({ answer: "openai" }));
    const { d } = deps(fetch);
    await expect(callModel(d, request)).resolves.toEqual({ answer: "openai" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://openrouter.test/v1/chat/completions",
      "https://openai.test/v1/chat/completions",
    ]);
  });

  it("times out", async () => {
    const never = () =>
      new Promise<Response>(() => {
        /* never resolves */
      });
    const { fetch } = fakeFetch(never, ok({ answer: "after timeout" }));
    // A fetch that ignores the abort signal must still be given up on.
    const { d, logs } = deps(fetch, { timeoutMs: 20 });
    await expect(callModel(d, request)).resolves.toEqual({ answer: "after timeout" });
    expect(logs[0]).toMatchObject({ status: "error", error: expect.stringMatching(/timeout/i) });
  });

  it("logs never include the prompt or CV text", async () => {
    const { fetch } = fakeFetch(ok(`{"answer": ${JSON.stringify(USER)}, "x": 1}`), status(500), status(500), status(500));
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).rejects.toBeInstanceOf(AiUnavailableError);
    for (const log of logs) {
      expect(JSON.stringify(log)).not.toContain(SYSTEM);
      expect(JSON.stringify(log)).not.toContain(USER);
    }
  });

  it("a failed log write does not fail the call", async () => {
    const { fetch } = fakeFetch(ok({ answer: "yes" }));
    const { d } = deps(fetch, { logCall: async () => Promise.reject(new Error("db down")) });
    await expect(callModel(d, request)).resolves.toEqual({ answer: "yes" });
  });
});

describe("callModel limits", () => {
  it("a cut-off answer is not retried", async () => {
    const cut = new Response(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "{\"answer\": \"trunc" } }] }), { status: 200 });
    const { fetch, calls } = fakeFetch(cut);
    const { d, logs } = deps(fetch);
    await expect(callModel(d, request)).rejects.toBeInstanceOf(AiOutputTooLongError);
    expect(calls).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "error", error: expect.stringMatching(/length/) });
  });

  it("a per-request timeout overrides the default", async () => {
    const slow = () => new Promise<Response>((resolve) => setTimeout(() => resolve(ok({ answer: "slow but fine" })), 60));
    const { fetch } = fakeFetch(slow);
    const { d } = deps(fetch, { timeoutMs: 20 });
    await expect(callModel(d, { ...request, timeoutMs: 500 })).resolves.toEqual({ answer: "slow but fine" });
  });
});

describe("callModel file parts", () => {
  const pdfRequest = {
    ...request,
    user: [
      { type: "text" as const, text: "Read this CV" },
      { type: "pdf" as const, filename: "cv.pdf", base64: "JVBERi0xLjQ=" },
    ],
  };
  const rejected = () => new Response(JSON.stringify({ error: { message: "File input not supported" } }), { status: 400 });

  it("sends a PDF part in the provider's file format", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "yes" }));
    await callModel(deps(fetch).d, pdfRequest);
    const content = (calls[0]!.body.messages as { content: unknown }[])[1]!.content as { file?: { filename: string; file_data: string } }[];
    expect(content[0]).toEqual({ type: "text", text: "Read this CV" });
    expect(content[1]).toEqual({
      type: "file",
      file: { filename: "cv.pdf", file_data: "data:application/pdf;base64,JVBERi0xLjQ=" },
    });
  });

  it("a plain string user message is sent as before", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "yes" }));
    await callModel(deps(fetch).d, request);
    expect((calls[0]!.body.messages as { content: unknown }[])[1]!.content).toBe(USER);
  });

  it("a rejected file part on both providers throws AiInputRejectedError", async () => {
    const { fetch, calls } = fakeFetch(rejected(), rejected());
    const { d, logs } = deps(fetch);
    await expect(callModel(d, pdfRequest)).rejects.toBeInstanceOf(AiInputRejectedError);
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(logs)).not.toContain("JVBERi0xLjQ=");
  });

  it("a rejected file part on OpenRouter falls through to OpenAI", async () => {
    const { fetch, calls } = fakeFetch(rejected(), ok({ answer: "from openai" }));
    await expect(callModel(deps(fetch).d, pdfRequest)).resolves.toEqual({ answer: "from openai" });
    expect(calls[1]!.url).toBe("https://openai.test/v1/chat/completions");
  });

  it("a plain text request is never an input rejection, even with an 'unsupported' body", async () => {
    const unsupported = () => new Response(JSON.stringify({ error: { message: "unsupported parameter in profile" } }), { status: 400 });
    const { fetch } = fakeFetch(unsupported(), unsupported());
    await expect(callModel(deps(fetch).d, request)).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it("a rejection on one provider and an outage on the other is not an input rejection", async () => {
    const { fetch } = fakeFetch(rejected(), status(500), status(500));
    await expect(callModel(deps(fetch).d, pdfRequest)).rejects.toBeInstanceOf(AiUnavailableError);
  });
});

describe.each(["OPENROUTER", "OPENAI"] as const)("callModel model tier (%s)", (provider) => {
  const env = {
    OPENROUTER_API_KEY: provider === "OPENROUTER" ? "or-key" : "",
    OPENROUTER_MODEL: "or-model",
    OPENAI_API_KEY: provider === "OPENAI" ? "oa-key" : "",
    OPENAI_MODEL: "oa-model",
  };
  const strongEnv = { ...env, OPENROUTER_MODEL_STRONG: "or-strong-model", OPENAI_MODEL_STRONG: "oa-strong-model" };

  it("uses the strong model when tier is strong", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "yes" }));
    const { d } = deps(fetch, { providers: providersFromEnv(strongEnv) });
    await expect(callModel(d, { ...request, tier: "strong" })).resolves.toEqual({ answer: "yes" });
    expect(calls[0]!.body.model).toBe(strongEnv[`${provider}_MODEL_STRONG`]);
  });

  it("falls back to the cheap model when the strong key is unset", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "yes" }));
    const { d } = deps(fetch, { providers: providersFromEnv(env) });
    await expect(callModel(d, { ...request, tier: "strong" })).resolves.toEqual({ answer: "yes" });
    expect(calls[0]!.body.model).toBe(env[`${provider}_MODEL`]);
  });

  it("uses the cheap model when no tier is given", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "yes" }));
    const { d } = deps(fetch, { providers: providersFromEnv(strongEnv) });
    await expect(callModel(d, request)).resolves.toEqual({ answer: "yes" });
    expect(calls[0]!.body.model).toBe(env[`${provider}_MODEL`]);
  });
});

describe("providersFromEnv", () => {
  it("skips a provider whose key is empty", () => {
    const list = providersFromEnv({ OPENROUTER_API_KEY: "", OPENROUTER_MODEL: "m1", OPENAI_API_KEY: "k", OPENAI_MODEL: "m2" });
    expect(list).toEqual([{ name: "openai", url: "https://api.openai.com/v1", apiKey: "k", model: "m2" }]);
  });

  const two = { OPENROUTER_API_KEY: "k1", OPENROUTER_MODEL: "m1", OPENAI_API_KEY: "k2", OPENAI_MODEL: "m2" };

  it("puts Claude last, after the two it backs up", () => {
    const list = providersFromEnv({ ...two, ANTHROPIC_API_KEY: "k3", ANTHROPIC_MODEL: "m3", ANTHROPIC_MODEL_STRONG: "m3-strong" });
    expect(list.map((p) => p.name)).toEqual(["openrouter", "openai", "anthropic"]);
    expect(list[2]).toEqual({ name: "anthropic", url: "https://api.anthropic.com", apiKey: "k3", model: "m3", strongModel: "m3-strong" });
  });

  it("skips Claude without a key or without a model", () => {
    expect(providersFromEnv(two).map((p) => p.name)).toEqual(["openrouter", "openai"]);
    expect(providersFromEnv({ ...two, ANTHROPIC_API_KEY: "k3" }).map((p) => p.name)).toEqual(["openrouter", "openai"]);
    expect(providersFromEnv({ ...two, ANTHROPIC_MODEL: "m3" }).map((p) => p.name)).toEqual(["openrouter", "openai"]);
  });

  type ProviderEnv = Parameters<typeof providersFromEnv>[0];
  const all: ProviderEnv = { ...two, ANTHROPIC_API_KEY: "k3", ANTHROPIC_MODEL: "m3" };
  const order = (setting: string | undefined, env: ProviderEnv = all) =>
    providersFromEnv(setting === undefined ? env : { ...env, AI_PROVIDER_ORDER: setting }).map((p) => p.name);

  it("tries the providers in the order the setting names", () => {
    expect(order("anthropic,openrouter,openai")).toEqual(["anthropic", "openrouter", "openai"]);
  });

  it("puts the providers the setting leaves out after it, in the usual order", () => {
    expect(order("anthropic")).toEqual(["anthropic", "openrouter", "openai"]);
    expect(order("openai")).toEqual(["openai", "openrouter", "anthropic"]);
  });

  it("ignores unknown names, repeats, spaces and letter case", () => {
    expect(order(" Anthropic , claude, anthropic ,OPENAI")).toEqual(["anthropic", "openai", "openrouter"]);
  });

  it("keeps the usual order without the setting or with an empty one", () => {
    expect(order(undefined)).toEqual(["openrouter", "openai", "anthropic"]);
    expect(order("")).toEqual(["openrouter", "openai", "anthropic"]);
  });

  it("still skips a provider without a key, wherever the setting puts it", () => {
    expect(order("anthropic,openai", { ...two, ANTHROPIC_MODEL: "m3" })).toEqual(["openai", "openrouter"]);
  });
});

/** Every object in a JSON schema, with the path to it. */
function objectsIn(node: unknown, path = "$"): { path: string; node: Record<string, unknown> }[] {
  if (!node || typeof node !== "object") return [];
  const n = node as Record<string, unknown>;
  const here = n.properties ? [{ path, node: n }] : [];
  const props = Object.entries((n.properties ?? {}) as Record<string, unknown>).flatMap(([k, v]) => objectsIn(v, `${path}.${k}`));
  const items = n.items ? objectsIn(n.items, `${path}[]`) : [];
  const branches = ((n.anyOf ?? []) as unknown[]).flatMap((b) => objectsIn(b, path));
  return [...here, ...props, ...items, ...branches];
}
const acceptsNull = (node: Record<string, unknown>) => (Array.isArray(node.type) && node.type.includes("null")) ||
  node.type === "null" || ((node.anyOf ?? []) as Record<string, unknown>[]).some((b) => b.type === "null");
const sentSchema = (body: Record<string, unknown>) =>
  (body.response_format as { json_schema: { schema: unknown } }).json_schema.schema;

// OpenAI's strict structured output refuses (HTTP 400) a schema where an object leaves a property out of `required`.
describe("callModel: schemas OpenAI's strict mode accepts", () => {
  const WithOptional = z.object({
    answer: z.string(),
    note: z.string().optional(),
    maybe: z.string().nullable().optional(),
    kept: z.string().nullable(),
    items: z.array(z.object({ id: z.string(), extra: z.number().optional() }).strict()),
  }).strict();

  it("sends every property as required, and optional ones as nullable", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "a", note: null, maybe: null, kept: null, items: [] }));
    await callModel(deps(fetch).d, { ...request, schema: WithOptional });
    const objects = objectsIn(sentSchema(calls[0]!.body));
    expect(objects.length).toBeGreaterThan(1);
    for (const { path, node } of objects) {
      expect(node.required, path).toEqual(Object.keys(node.properties as object));
    }
    const top = objects[0]!.node.properties as Record<string, Record<string, unknown>>;
    expect(acceptsNull(top.note!)).toBe(true);
    expect(acceptsNull(top.answer!)).toBe(false);
  });

  it("reads null for an optional property as absent, and keeps null where the schema allows it", async () => {
    const { fetch } = fakeFetch(ok({ answer: "a", note: null, maybe: null, kept: null, items: [{ id: "x", extra: null }, { id: "y", extra: 2 }] }));
    const out = await callModel(deps(fetch).d, { ...request, schema: WithOptional });
    expect(out).toEqual({ answer: "a", maybe: null, kept: null, items: [{ id: "x" }, { id: "y", extra: 2 }] });
    expect("note" in out).toBe(false);
  });

  it("sends the role score schema with every property required", async () => {
    const { fetch, calls } = fakeFetch(ok({ answer: "unused" }), status(400), status(400));
    await callModel(deps(fetch).d, { ...request, schema: ModelScoreSchema }).catch(() => undefined);
    for (const { path, node } of objectsIn(sentSchema(calls[0]!.body))) {
      expect(node.required, path).toEqual(Object.keys(node.properties as object));
      expect(node.additionalProperties, path).toBe(false);
    }
  });
});

// OpenRouter's 429 means Google's shared capacity is full for a moment: wait before trying it again.
describe("callModel: pause after OpenRouter says too many", () => {
  it("waits 2 seconds before retrying OpenRouter after a 429", async () => {
    const order: string[] = [];
    const { fetch, calls } = fakeFetch(status(429), ok({ answer: "yes" }));
    const sleep = vi.fn(async (ms: number) => void order.push(`sleep ${ms}`));
    const wrapped = (async (...args: Parameters<typeof fetch>) => { order.push("fetch"); return fetch(...args); }) as typeof fetch;
    await expect(callModel(deps(wrapped, { sleep }).d, request)).resolves.toEqual({ answer: "yes" });
    expect(order).toEqual(["fetch", "sleep 2000", "fetch"]);
    expect(calls.map((c) => c.url)).toEqual(["https://openrouter.test/v1/chat/completions", "https://openrouter.test/v1/chat/completions"]);
  });

  it("goes on to OpenAI without waiting after OpenRouter's last attempt", async () => {
    const { fetch, calls } = fakeFetch(status(429), status(429), ok({ answer: "yes" }));
    const sleep = vi.fn(async () => undefined);
    await expect(callModel(deps(fetch, { sleep }).d, request)).resolves.toEqual({ answer: "yes" });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(calls[2]!.url).toBe("https://openai.test/v1/chat/completions");
  });

  it("does not wait on other errors, or on a 429 from OpenAI", async () => {
    const { fetch } = fakeFetch(status(500), status(400), status(429), ok({ answer: "yes" }));
    const sleep = vi.fn(async () => undefined);
    await expect(callModel(deps(fetch, { sleep }).d, request)).resolves.toEqual({ answer: "yes" });
    expect(sleep).not.toHaveBeenCalled();
  });
});
