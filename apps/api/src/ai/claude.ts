import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import type { Provider, UserPart } from "./call-model.ts";
import type { StreamAttempt } from "./stream-model.ts";

/*
 * Claude, through Anthropic's own library. Only the transport lives here: what is sent, and what a failure means.
 * call-model.ts and stream-model.ts keep the attempts, the logging and the checks on the answer.
 */

/**
 * How hard Claude thinks before it answers. Thinking cannot be turned off on every current model, so it stays on
 * at the lightest level: the app's steps are short and a person waits on each of them.
 */
const EFFORT = "low";
/** Thinking counts toward `max_tokens`, so a step's own limit gets this much room on top of it. */
const THINKING_ROOM = 8000;
/**
 * A safety filter can decline a harmless request (a CV in security or in biology research can trip one). With
 * `fallbacks: "default"` under this header, Anthropic runs a declined request again on the model it recommends,
 * inside the same call. A model without that service answers on its own, as if the field were not there.
 */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export type ClaudeAnswer =
  | { ok: true; text: string; inputTokens?: number; outputTokens?: number }
  | ClaudeFailed;
/**
 * `reason` goes into the log: a status or a fixed phrase, never Claude's own message (it can echo the prompt).
 * `rateLimited`: refused for Claude's rate limit, worth asking again after a wait; `retryAfterMs` is the wait Claude
 * named, when it named one.
 */
type ClaudeFailed = {
  ok: false; reason: string; retry: boolean; tooLong?: boolean; inputRejected?: boolean; rateLimited?: boolean; retryAfterMs?: number;
};

/**
 * Whether a refusal is Claude's rate limit, and the wait it named. A new account meets the ramp limit: a burst of
 * requests is refused until the account's usage has grown into it. A 429 with this code is the monthly spend cap
 * instead, which no wait lifts.
 */
function rateLimit(err: InstanceType<typeof Anthropic.APIError>): { rateLimited: boolean; retryAfterMs?: number } {
  if (err.status !== 429 || err.errorCode === "enforced_spend_limit_reached") return { rateLimited: false };
  const seconds = Number(err.headers?.get("retry-after"));
  return seconds > 0 ? { rateLimited: true, retryAfterMs: seconds * 1000 } : { rateLimited: true };
}

export type ClaudeAsk = {
  provider: Provider;
  fetch: typeof fetch;
  system: string;
  user: string | UserPart[];
  maxOutputTokens: number;
  /** The strict JSON schema of the answer (see structuredOutputSchema in call-model.ts). */
  schema: Record<string, unknown>;
  timeoutMs: number;
};

function client(provider: Provider, fetchFn: typeof fetch, timeoutMs: number): Anthropic {
  return new Anthropic({
    apiKey: provider.apiKey,
    baseURL: provider.url,
    fetch: fetchFn,
    // The app's own loop retries and logs every attempt, so the library must not retry underneath it.
    maxRetries: 0,
    timeout: timeoutMs,
    // The library can print a piece of an answer it fails to read. Nothing of a CV may reach the server's log.
    logLevel: "off",
  });
}

/** The user message as Claude takes it. A file goes first: Claude reads a document best before the question about it. */
function userContent(user: string | UserPart[]): string | Anthropic.Beta.BetaContentBlockParam[] {
  if (typeof user === "string") return user;
  const files = user.flatMap((part) =>
    part.type === "pdf"
      ? [{ type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data: part.base64 } }]
      : [],
  );
  const texts = user.flatMap((part) => (part.type === "text" ? [{ type: "text" as const, text: part.text }] : []));
  return [...files, ...texts];
}

const timedOut = (timeoutMs: number): ClaudeFailed => ({ ok: false, reason: `timeout after ${timeoutMs} ms`, retry: true });

/** What a thrown error means for the attempt. */
function failed(err: unknown, timeoutMs: number, hasFile: boolean): ClaudeFailed {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return timedOut(timeoutMs);
  if (err instanceof Anthropic.APIConnectionError) return { ok: false, reason: "network error", retry: true };
  if (err instanceof Anthropic.APIError && typeof err.status === "number") {
    const status = err.status;
    const limit = rateLimit(err);
    return {
      ok: false,
      reason: `HTTP ${status}`,
      // The spend cap is a 429 too, but asking again cannot help with it.
      retry: limit.rateLimited || status >= 500,
      // The same request without a file is answered all day, so a refused request that carries one is about the file.
      inputRejected: hasFile && (status === 400 || status === 413),
      ...limit,
    };
  }
  return { ok: false, reason: "request failed", retry: false };
}

/** The instructions for a question asked without an answer format: the schema is told, since nothing enforces it. */
const plainSystem = (system: string, schema: Record<string, unknown>): string =>
  `${system}\n\nAnswer with one JSON object and nothing else: no words before or after it, no code fence. ` +
  "It must match this JSON Schema. Write every property the schema lists; where it allows null and there is nothing to say, write null.\n" +
  JSON.stringify(schema);

/** The JSON object in an answer given without a format: Claude can still put a code fence or a few words around it. */
function jsonObjectIn(text: string): string {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

async function send(ask: ClaudeAsk, hasFile: boolean): Promise<ClaudeAnswer> {
  try {
    const api = client(ask.provider, ask.fetch, ask.timeoutMs);
    const create = (system: string, format?: { type: "json_schema"; schema: { [key: string]: unknown } }) =>
      api.beta.messages.create({
        model: ask.provider.model,
        max_tokens: ask.maxOutputTokens + THINKING_ROOM,
        system,
        messages: [{ role: "user", content: userContent(ask.user) }],
        output_config: format ? { effort: EFFORT, format } : { effort: EFFORT },
        betas: [FALLBACK_BETA],
        fallbacks: "default",
      });
    // Moves the rules Claude's structured output does not take (lengths, patterns, ranges) into the description
    // text. The answer is still checked against the zod schema, by the caller.
    const { type, schema } = jsonSchemaOutputFormat(ask.schema as { type: "object" });
    let message: Anthropic.Beta.BetaMessage;
    let plain = false;
    try {
      message = await create(ask.system, { type, schema });
    } catch (err) {
      if (!(err instanceof Anthropic.APIError && err.status === 400)) throw err;
      // Claude compiles a format before it answers and refuses one whose compiled form is too large (the CV
      // import's is). The limit is not published, so a format cannot be known to pass beforehand. HTTP 400 says the
      // request was not taken as sent: ask once more without the format. A request refused for another reason is
      // refused again, and fails below with its status.
      plain = true;
      message = await create(plainSystem(ask.system, ask.schema));
    }
    // A declined request is an HTTP 200 with no usable text: look at why it stopped before reading it.
    if (message.stop_reason === "refusal") return { ok: false, reason: "refused by the model", retry: false };
    if (message.stop_reason === "max_tokens") return { ok: false, reason: "output cut off at the length limit", retry: false, tooLong: true };
    if (message.stop_reason !== "end_turn" && message.stop_reason !== "stop_sequence") {
      return { ok: false, reason: `stopped by the provider: ${message.stop_reason ?? "no reason"}`, retry: false };
    }
    const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    if (text === "") return { ok: false, reason: "no text in the answer", retry: true };
    return { ok: true, text: plain ? jsonObjectIn(text) : text, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens };
  } catch (err) {
    return failed(err, ask.timeoutMs, hasFile);
  }
}

/** One attempt at a JSON answer from Claude. Never throws: a failure says whether asking again is worth it. */
export async function askClaude(ask: ClaudeAsk): Promise<ClaudeAnswer> {
  const hasFile = Array.isArray(ask.user) && ask.user.some((part) => part.type === "pdf");
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Raced as well as given to the library, so a fetch that ignores the abort is still given up on.
  const timeout = new Promise<ClaudeAnswer>((resolve) => {
    timer = setTimeout(() => resolve(timedOut(ask.timeoutMs)), ask.timeoutMs);
  });
  try {
    return await Promise.race([send(ask, hasFile), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export type ClaudeStreamAsk = {
  provider: Provider;
  fetch: typeof fetch;
  system: string;
  user: string;
  maxOutputTokens: number;
  /** Ends the request: the caller's own abort, or the reading loop letting go. */
  signal: AbortSignal;
  /** How long Claude has to start answering. The reading loop keeps the deadlines after that. */
  timeoutMs: number;
};

/**
 * A failed stream attempt on Claude. The message is a status or a fixed phrase, so it is safe to log.
 * `rateLimited` and `retryAfterMs` say the stream was refused for Claude's rate limit before it started (see rateLimit).
 */
export class ClaudeFailure extends Error {
  constructor(message: string, readonly rateLimited = false, readonly retryAfterMs?: number) {
    super(message);
  }
}

/** What a thrown error means for a stream attempt. */
function streamFailure(err: unknown, timeoutMs: number): ClaudeFailure {
  if (err instanceof ClaudeFailure) return err;
  if (err instanceof Anthropic.APIUserAbortError) return new ClaudeFailure("aborted");
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new ClaudeFailure(`timeout after ${timeoutMs} ms`);
  if (err instanceof Anthropic.APIConnectionError) return new ClaudeFailure("network error");
  if (err instanceof Anthropic.APIError) {
    // An error sent inside the stream (Claude overloaded half-way, for example) carries no HTTP status.
    if (typeof err.status !== "number") return new ClaudeFailure("provider error");
    const limit = rateLimit(err);
    return new ClaudeFailure(`HTTP ${err.status}`, limit.rateLimited, limit.retryAfterMs);
  }
  return new ClaudeFailure("network error");
}

/**
 * The text of one streamed answer from Claude, chunk by chunk. Thinking is not text and is not yielded.
 * Records the token counts on `attempt` as they arrive. Throws ClaudeFailure when the answer fails or does not
 * end as a finished answer; stream-model.ts decides what that means for the reader.
 */
export async function* claudeChunks(ask: ClaudeStreamAsk, attempt: StreamAttempt): AsyncGenerator<string, void, undefined> {
  let stop: string | null = null;
  let yielded = false;
  try {
    const stream = await client(ask.provider, ask.fetch, ask.timeoutMs).beta.messages.create(
      {
        model: ask.provider.model,
        max_tokens: ask.maxOutputTokens + THINKING_ROOM,
        system: ask.system,
        messages: [{ role: "user", content: ask.user }],
        output_config: { effort: EFFORT },
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        stream: true,
      },
      { signal: ask.signal },
    );
    for await (const event of stream) {
      if (event.type === "message_start") {
        attempt.inputTokens = event.message.usage.input_tokens;
      } else if (event.type === "message_delta") {
        // After a hand-over to a fallback model, the last count is the one of the model that answered.
        if (event.usage.input_tokens != null) attempt.inputTokens = event.usage.input_tokens;
        attempt.outputTokens = event.usage.output_tokens;
        stop = event.delta.stop_reason;
      } else if (event.type === "content_block_delta" && event.delta.type === "text_delta" && event.delta.text !== "") {
        yielded = true;
        yield event.delta.text;
      }
    }
  } catch (err) {
    throw streamFailure(err, ask.timeoutMs);
  }
  // A declined answer is a normal end of the stream: why it stopped says what it was.
  if (stop === "refusal") throw new ClaudeFailure("refused by the model");
  if (stop === "max_tokens") throw new ClaudeFailure("output cut off at the length limit");
  if (stop === null) throw new ClaudeFailure("stream ended early");
  if (stop !== "end_turn" && stop !== "stop_sequence") throw new ClaudeFailure(`stopped by the provider: ${stop}`);
  if (!yielded) throw new ClaudeFailure("no text in the answer");
}
