# Claude's rate limits: wait as Claude asks, then ask again (2026-12-04)

**Asked by the owner (4 Dec 2026, 14:48 UTC):** "Adauga ceva sa te asiguri ca nu avem aceste rate limits te rog".

**What happened (live log, 14:37 UTC):** a round of enrichment sent about eight requests at once. Claude answered most of
them with HTTP 429 (a rate limit, not the spend cap: the app retried them). The app's second try followed at once, met
the same limit, and eight steps failed with `ai_unavailable` ("Some changes could not be prepared").

**Why (Claude's rate-limit page, read 4 Dec):** the per-minute limits of the owner's tier are far above what the app
sends (Sonnet 5.5 on the Start tier: 4,000 requests, 2,000,000 input tokens a minute). The 429 is the *ramp limit*: an
organization's usage of a model may grow only a step a minute above its recent peak, and "a burst of requests within
a few seconds can also count as a sharp increase". A new account has almost no recent peak, so a burst is refused. The
ceiling rises as the account is used. The page's advice: "Wait at least the number of seconds in the `retry-after`
header before retrying." The SDK's own retries do the same, but they are off here (the app's loop logs every try).

**Goal:** a Claude request refused for its rate limit is asked again after the wait Claude names, until the step's own
time limit runs out, so a burst is spread out instead of failing.

## Task 1: Wait as Claude asks before asking again

```
files: apps/api/src/ai/claude.ts, apps/api/src/ai/call-model.ts, apps/api/src/ai/stream-model.ts, apps/api/src/ai/claude.test.ts, docs/plans/2026-12-04-claude-rate-limits.md
size: 140 lines
```

- `claude.ts`: a 429 that is not the spend cap (`enforced_spend_limit_reached`) is a rate limit. The failure carries
  how long to wait: the `retry-after` header in seconds; without the header, the 2 seconds the app already waits after
  an OpenRouter rate limit. On top, up to a quarter more at random, as the library's own retries do, so requests
  refused together do not come back together. JSON calls (`askClaude`) and streamed calls (`claudeChunks`, a refusal
  before the stream starts) both carry it.
- `call-model.ts`: after a Claude rate limit, wait, then ask Claude again. Such a try does not count toward the two
  attempts. Stop asking when the wait would end past the call's own time limit (`timeoutMs`: 45 s, 150 s for a CV
  import), counted from Claude's first try. Each try is logged as today (`HTTP 429`).
- `stream-model.ts`: the same before any text has been sent on, within the first-text limit (20 s) counted from
  Claude's first try. Each try gets its own first-text deadline, as an attempt does today.
- OpenRouter and OpenAI are unchanged.

**Acceptance tests** (`claude.test.ts`, against a stand-in `fetch` and a recorded `sleep`):
1. A JSON call refused with 429 and `retry-after: 3` three times, then answered: four requests, the sleeps are each
   3 to 3.75 s, the answer is returned; four log rows, three `HTTP 429` then `ok`.
2. A 429 without `retry-after`: the wait is 2 to 2.5 s.
3. The spend cap (429 with `enforced_spend_limit_reached`) is still one request, no wait.
4. Rate limits that would wait past the call's time limit: the call stops asking and throws `AiUnavailableError`; the
   sleeps add up to less than the limit.
5. A plain HTTP 500 is still asked once more only (two requests).
6. A stream refused with 429 and `retry-after: 1` before any text, then answered: the text arrives, one wait of 1 to
   1.25 s, two log rows (`HTTP 429`, `ok`).
7. A stream whose waits would pass the first-text limit gives up and throws `AiUnavailableError`.

## Not in this change

- Fewer requests at once from the website, prompt caching (cache reads do not count toward the ramp limit): possible
  later steps if waits turn out long.
