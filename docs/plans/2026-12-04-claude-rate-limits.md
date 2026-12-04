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

## Task 2: Tell the person what to do when a round's changes could not be prepared

**Asked by the owner (4 Dec 2026, 14:50 UTC):** "you can even make some indications to the user to understand what he
needs to do." Reading chosen: the end screen of a round, the one place where a failure leaves no way forward ("Some
changes could not be prepared. Your answers are saved; you can try again later."), says which roles failed and gives a
button to try again right there. The other failure notices already sit next to a Try again button.

```
files: apps/web/src/cv/enrich/EnrichPath.tsx, apps/web/src/cv/enrich/EndStep.tsx, apps/web/src/cv/enrich/end-step.test.tsx, apps/web/src/cv/enrich/enrich-path.test.tsx, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, docs/plans/2026-12-04-claude-rate-limits.md
size: 90 lines
```

- `EnrichPath.tsx`: a round keeps the ids of the roles that failed (today a yes/no). The end screen's Try again prepares
  only those roles again, with this round's answers (saved as notes, and still known to the round), and shows what comes
  of them on the approval screen as usual; nothing goes onto the CV before it. The score "before" stays the one from the
  start of the round, so the end shows the whole round's change. Lines waiting on the end screen (an answer that failed
  to place) are still there after the retry.
- `EndStep.tsx`: the notice names the roles (their titles, joined in the person's language) and says the answers are
  saved and what to do: press Try again; if it fails again, wait a few minutes and try once more. A Try again button
  sits in the notice.
- English and Romanian texts.

**Acceptance tests:**
1. `end-step.test.tsx`: with one failed role, the notice names it, says the answers are saved, and Try again calls
   `onRetry`; with two, both names show.
2. `enrich-path.test.tsx`: one role's check fails, then succeeds: Try again prepares only that role (the other role's
   check is not asked again), its changes come up for approval, and after "Looks good" they are on the CV and the end
   shows no notice.

## Task 3: When Claude is busy, the round says so and asks again by itself

**Asked by the owner (4 Dec 2026, 15:11 UTC):** "cu privire la indicatii, ideea e urmatoarea, probabil pica in momentul
cand se incarca sau se rescriu chestii, daca detectezi asta pur si simplu spune-i utilizatorului sa mai astepte pana cand
aduci totul". The live failures of 14:37 were all round steps (line rewrites, answers placed, the whole role, the check).

```
files: apps/api/src/ai/call-model.ts, apps/api/src/ai/claude.test.ts, apps/api/src/enrich/score.ts, apps/api/src/enrich/score.test.ts, apps/web/src/cv/enrich/prepare.ts, apps/web/src/cv/enrich/prepare.test.ts, apps/web/src/cv/enrich/EnrichPath.tsx, apps/web/src/cv/enrich/enrich-path.test.tsx, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, docs/plans/2026-12-04-claude-rate-limits.md
size: 110 lines
```

- API: when a JSON call gives up only because Claude's rate limit would keep it waiting past its time limit (Task 1),
  it throws `AiBusyError` (a kind of `AiUnavailableError`, so every other check still holds). `aiError` answers it as
  503 `ai_busy`; everything else is unchanged.
- Web, the round: a step answered `ai_busy` is not a failure. It is asked again after the 2 seconds the app already
  waits after a rate limit (the server does the real waiting), holding its place among the requests under way, for as
  long as the round is on screen; leaving it, or a new round, stops the asking. The preparing screen then says: "The AI
  service is busy right now. Wait a little: I'm bringing everything."
- The end's notice (Task 2) stays for failures that are not this one.

**Acceptance tests:**
1. `claude.test.ts`: the call that stops at its time limit (Task 1, test 4) throws `AiBusyError`; a plain failure
   (HTTP 500 twice) does not.
2. `score.test.ts`: `aiError(new AiBusyError())` is 503 `ai_busy`; `AiUnavailableError` is still 503 `ai_unavailable`.
3. `prepare.test.ts`: a task answered `ai_busy` twice, then a value: the value comes back, `onBusy` was called twice,
   two pauses of 2 s; another error is thrown at once; when `going()` turns false, the `ai_busy` error is thrown.
4. `enrich-path.test.tsx`: one line rewrite answers `ai_busy` once: the preparing screen shows the busy text, no failure
   is reported, the role's changes come up for approval, and the end shows no notice.

## Task 4: The wait line says what the app is doing, not that the AI is busy

**Asked by the owner (4 Dec 2026, 15:59 UTC):** "Nu, mesajul trebuie să fie ceva de genul pregătesc întrebările sau
pregătesc, rescriu conținutul rolului sau ceva de genul ăsta. Nu trebuie să fie serviciul AI e ocupat acum. Trebuie doar
să pară că programul lucrează și că construiește conținutul de care e nevoie."

```
files: apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, apps/web/src/cv/enrich/enrich-path.test.tsx, docs/plans/2026-12-04-claude-rate-limits.md
size: 6 lines
```

- The line shown on the preparing screen while a step is asked again (Task 3) becomes "Rewriting your roles and
  checking each line…" / "Rescriu conținutul rolurilor și verific fiecare rând…". Nothing else changes.

**Acceptance test:** `enrich-path.test.tsx`: the busy test finds the new English line, and no text on the screen says
"busy".
