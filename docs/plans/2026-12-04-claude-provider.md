# Claude as a third AI provider (2026-12-04)

**Asked by the owner (4 Dec 2026):** both AI accounts the app uses are out of credit (OpenRouter since 27 Nov, OpenAI since
3 Dec), so every AI step answers "Our AI service is busy". He has credit on Claude and asked for the app to be able to use it.

**Goal:** the app can call Claude, through Anthropic's own library, for every step that calls a model today: JSON answers
(`callModel`) and streamed text (`streamModel`). Nothing changes on a server that has no Claude key.

## Decisions

- **Order:** OpenRouter, OpenAI, then Claude. Claude answers what the other two refuse, so with two empty accounts it answers
  everything, and the app goes back to the models its prompts were tuned on as soon as one of them has credit again.
  The owner can ask for another order; it is one list in `providersFromEnv`.
- **Model:** the owner's choice, set as `ANTHROPIC_MODEL` (and optionally `ANTHROPIC_MODEL_STRONG`) next to the key.
  The example file names `claude-opus-5-5`.
- **Library:** `@anthropic-ai/sdk` 1.17.0 (the official one; it runs on Cloudflare Workers). No OpenAI-compatible shim.
- **What Claude is sent, and why it differs from the other two:**
  - no `temperature` (the current Claude models refuse it);
  - thinking cannot be turned off on every current model, so it is left on at `output_config.effort: "low"`, and
    `max_tokens` is the step's limit plus 8,000 tokens of room for that thinking (thinking counts toward the limit);
  - the JSON schema is the same strict form OpenAI gets (every property required, an optional one nullable), so the
    property order and the "null means absent" habit the prompts were tuned with stay the same. The library's
    `jsonSchemaOutputFormat` moves the rules Claude's structured output does not take (lengths, patterns, number ranges)
    into the description text; zod still checks them on the answer. Measured on 2026-12-04: all 28 schemas the app sends
    are inside Claude's limits (at most 8 union-typed properties against a limit of 16, no optional properties against 24);
  - a PDF goes as a `document` block, placed before the text;
  - `fallbacks: "default"` with the beta header `server-side-fallback-2026-07-01`: when a safety filter declines a
    request (a CV in security or biology can trip one by mistake), Anthropic runs it again on the model it recommends.
- **Retries:** the library's own retries are off (`maxRetries: 0`); the app's loop (two attempts per provider, every
  attempt logged in `ai_calls`) stays the only one.
- **Logs:** provider name `anthropic`. Errors carry the HTTP status or a fixed reason, never the provider's message
  (it can echo the prompt).

## Task 1: Claude answers the JSON calls

```
files: apps/api/src/ai/call-model.ts, apps/api/src/env.ts, apps/api/test/call-model.test.ts, apps/api/package.json, package-lock.json
new_files: apps/api/src/ai/claude.ts, apps/api/src/ai/claude.test.ts
deps: @anthropic-ai/sdk@1.17.0
size: 330 lines
```

**Goal:** `callModel` tries a provider named `anthropic` the same way it tries the others: two attempts, every attempt
logged, the same parsing and schema check on the answer.

- `Provider.name` gains `"anthropic"`. `providersFromEnv` adds it last, from `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`,
  `ANTHROPIC_MODEL_STRONG` (all optional in `Env`), with `url: "https://api.anthropic.com"`. No key or no model: skipped.
- `claude.ts` owns the transport: `askClaude(ask)` returns `{ ok: true, text, inputTokens, outputTokens }` or
  `{ ok: false, reason, retry, tooLong?, inputRejected? }`. `call-model.ts` keeps `AttemptError` and the shared tail
  (JSON.parse, `dropAbsentNulls`, zod).
- Failures: `stop_reason: "refusal"` is `refused by the model`, no retry; `max_tokens` is the cut-off answer
  (`AiOutputTooLongError`); HTTP 429 and 5xx retry once, except a 429 whose code is `enforced_spend_limit_reached`
  (the monthly cap, not a rate limit); other statuses move on; a timeout or a dropped connection retries.
  With a file in the request, HTTP 400 and 413 count as "could not read the file".

**Acceptance tests** (`claude.test.ts`, against a stand-in `fetch`):
1. the request: `POST {url}/v1/messages`, the key as a bearer token (how this version of the library sends it), the
   fallback beta header, `model`, `max_tokens` = limit + 8000,
   `system`, the user text, `output_config.effort: "low"`, `output_config.format.type: "json_schema"`,
   `fallbacks: "default"`; no `temperature`, no `thinking`; the parsed answer is returned; the log row says
   `anthropic`, `ok`, with both token counts;
2. the schema sent: every object lists all its properties as required and has `additionalProperties: false`; no
   `minLength` / `maxLength` keys; a null for an optional property comes back as an absent key;
3. a PDF part becomes a `document` block before the text;
4. a refusal: one call to Claude, then the next provider answers; the log says `refused by the model`;
5. an answer cut at the limit throws `AiOutputTooLongError`;
6. HTTP 500 is retried once; HTTP 402 and 400 are not; a 429 with `enforced_spend_limit_reached` is not; a plain 429 is;
7. the log never holds the provider's message, even when it echoes the prompt;
8. an answer that is not JSON, or does not match the schema, is retried once;
9. with a PDF, HTTP 400 from the only provider throws `AiInputRejectedError`; without a file it is `AiUnavailableError`;
10. a call that never answers is given up on after the timeout and logged as `timeout after <n> ms`;
11. the strong tier uses `strongModel`.
And in `call-model.test.ts`: `providersFromEnv` puts Claude last and skips it without a key or a model.

## Task 2: Claude streams text

```
files: apps/api/src/ai/stream-model.ts, apps/api/src/ai/stream-model.test.ts, apps/api/src/ai/claude.ts, apps/api/src/ai/claude.test.ts
size: 220 lines
```

**Goal:** `streamModel` streams from Claude with the rules it already has: one deadline until the first text, a gap
deadline after it, a failure before the first text moves to the next provider, a failure after it is
`AiStreamBrokenError`, one log row per attempt.

- `stream-model.ts`: the part that talks chat-completions becomes a generator of text chunks (`chatChunks`); the loop
  around it (deadlines, abort, log, broken stream) is shared. Behaviour of the two existing providers does not change:
  their tests stay as they are and pass.
- `claude.ts`: `claudeChunks(ask, attempt)` yields the `text_delta` texts of `client.beta.messages.stream`, records the
  token counts on `attempt`, and throws `ClaudeFailure(reason)`: `refused by the model`, `output cut off at the length
  limit`, `stream ended early`, `no text in the answer`, `HTTP <status>`, `provider error`, `network error`.

**Acceptance tests** (`claude.test.ts`):
1. text chunks arrive in order, thinking deltas are not yielded; the request has `stream: true`, `max_tokens` = limit +
   8000, effort `low`, no `format`; one `ok` log row with both token counts;
2. HTTP 500 before any text: the next provider answers;
3. a refusal before any text moves on; a refusal after text is `AiStreamBrokenError`;
4. a stream cut at the limit after text is `AiStreamBrokenError`;
5. nothing within the first-chunk deadline: the next provider answers;
6. the caller's abort stops the stream and logs `aborted`.

## Task 3: Settings, docs, and a check with a real key

```
files: apps/api/.dev.vars.example, README.md, AGENTS.md, apps/api/package.json, apps/api/eval/enrich/once.eval.ts, apps/api/eval/enrich/repeat-rule.eval.ts, apps/api/eval/enrich/run.eval.ts, apps/api/eval/enrich/score-lines.eval.ts, apps/api/eval/enrich/whole-role.eval.ts, apps/api/eval/golden/run.eval.ts, apps/api/eval/import/run.eval.ts, apps/api/eval/jobs/run.eval.ts, apps/api/eval/review/score-probe.eval.ts, apps/api/eval/review/trial.eval.ts, apps/api/eval/tailor/run.eval.ts, apps/api/eval/tailor/run.ts
new_files: apps/api/eval/providers.ts, apps/api/eval/claude/check.eval.ts
size: 200 lines
```

**Goal:** the three `ANTHROPIC_*` names are documented where the other six are; a trial can run on Claude; one check
proves the real service accepts what the app sends.

- `eval/providers.ts`: `evalProviders()` is the app's own provider list from the trial's environment, in place of the
  eleven copies of that call in the trial files. `EVAL_PROVIDER=anthropic` (a comma-separated list of names) narrows it,
  so a trial can measure Claude on its own while the other two have credit. The three copies of the price table become
  one, `PRICES`, with the three Claude models added (a trial fails a case whose model has no price).
- `eval/claude/check.eval.ts` (`npm run eval:claude -w apps/api`) makes four real calls through `callModel` /
  `streamModel` with only the Claude provider: a small JSON answer, the largest schema (`ImportDraftSchema`, with the
  app's own import prompt) on a short made-up CV, a PDF, a streamed sentence. It prints passed or the logged reason for
  each (with Claude's own error text: nothing in the check is private), the time, the tokens and the cost. It never
  prints a key. A failed call is retried once by the app's loop, so the worst case is eight calls.

**Known gap:** the whole-role trial's trace (`tracing` in `eval/enrich/whole-role.eval.ts`) reads chat-completions
bodies, so on Claude it records no tries. To adapt when that trial is next run on Claude.

**Acceptance:** `npm test`, `npm run typecheck`, `npm run lint` and `npm run build -w apps/api` pass. The check is run
once the owner has put a key in place.

## Task 4: An answer format Claude refuses

```
files: apps/api/src/ai/claude.ts, apps/api/src/ai/claude.test.ts, apps/api/eval/claude/check.eval.ts, docs/plans/2026-12-04-claude-provider.md
size: 90 lines
```

**Found by the check with the owner's key (4 Dec 2026, `claude-sonnet-5-5`):** three of the four calls passed. The CV
import's answer format was refused in 0.3 s with HTTP 400, "The compiled grammar is too large". Claude compiles an
answer format before it answers and has a size limit on the compiled form that is not published, so the count made
for the Decisions above (unions and optional properties) could not see it: the import's format has 80 properties and
no union at all. Without a fix, a CV import fails on Claude.

**Goal:** a JSON call whose format Claude refuses is still answered by Claude.

- `claude.ts`, inside one attempt: when the request with the format comes back as HTTP 400, the same question is sent
  once more without the format. The strict schema goes into the instructions as text ("one JSON object and nothing
  else … must match this JSON Schema"), and the JSON object is taken out of the answer (Claude can still put a code
  fence or a few words around it). The caller's checks on the answer (JSON, then zod) hold the shape, as they do for
  every provider.
- The trigger is the status, never the message: HTTP 400 says Claude did not take the request as it was sent. If the
  cause was something else (a prompt that is too long, a file it cannot read), the second request is refused too, and
  the attempt fails with `HTTP 400` exactly as before, about 0.3 s later.
- One attempt in the log, as before: the refused request costs nothing and has no tokens.
- `check.eval.ts`: a step that passed after a refused request says so in its note.

**Acceptance tests** (`claude.test.ts`):
1. HTTP 400, then an answer wrapped in a code fence with words before it: the parsed answer is returned; the second
   request has no `format`, keeps effort `low`, the same messages, and instructions that hold the app's own text and
   the strict schema; one `ok` log row with the token counts of the answer;
2. HTTP 400 twice: `AiUnavailableError`, two requests, one log row `HTTP 400`, nothing of the prompt in the log;
3. with a PDF, HTTP 400 twice is still `AiInputRejectedError`;
4. HTTP 401, 402 and 404 are still one request.

## Not in this change

- The live server gets nothing new until the owner sends a Claude key to it (workspace tool `tools/claude-key.ps1`).
- No prompt is changed. Every prompt was tuned on `gpt-5.4-mini`; how they read on Claude is a trial for after the key.
