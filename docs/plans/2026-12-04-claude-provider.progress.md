# Progress: Claude as a third AI provider (2026-12-04)

## Task 1: Claude answers the JSON calls — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: c1ea99b6 (base b7a5e1ee) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
ruling: the acceptance test says the key is sent as a bearer token, not `x-api-key`: that is how version 1.17.0 of the library sends it (read in its source, then confirmed against the real service with a made-up key).
open: none (the review's one low note, that streamed calls would still post a chat body to Claude, was closed by Task 2)

## Task 2: Claude streams text — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 4fcf5aa5 (base c1ea99b6) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
ruling: `claudeChunks` reads the raw stream of `beta.messages.create({ stream: true })`, not the library's `stream()` helper: the helper's reader can drop an error that arrives between two reads, which would turn a broken stream into a finished one.
open: none

## Task 3: Settings, docs, and a check with a real key — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 7f301eab (base 4fcf5aa5) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: the four-call check (`npm run eval:claude -w apps/api`) has not run with a real key. With a made-up key it reached Claude's service and reported `HTTP 401` for each step, so the request path and the report are proven; nothing else is.

## End of part
Whole-branch review (Opus high): pass, no findings.
Cost: review agents 4 (3 Sonnet, 1 Opus for the branch); guard denials 0; no Codex. Real-AI calls: 0 that Claude answered (4 refused for the made-up key).
Tests: api 1166 (+4 skipped), web 1335, shared and extension unchanged, all pass; lint, typecheck and the Worker build clean. Bundle 1,327 KiB gzip (was 1,125).
Auth, RLS, migrations: none touched. Three new optional settings on the server (`ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `ANTHROPIC_MODEL_STRONG`); without the first two Claude is not in the list.
Not done, waiting on the owner's key: whether the fallback header and the largest answer format are accepted, speed against the 45 s and 20 s limits, how prompts tuned on `gpt-5.4-mini` read on Claude. The whole-role trial's trace reads chat-completions bodies and records nothing on Claude.

## The check with the owner's key (4 Dec 2026, `claude-sonnet-5-5`)
First run, 4 calls: the small JSON answer (2.2 s), the PDF (2.2 s) and the streamed text (first piece after 1.6 s) passed, so the key, the fallback header and the request shape are accepted. The CV import's answer format was refused in 0.3 s: HTTP 400, "The compiled grammar is too large". That is Task 4.

## Task 4: An answer format Claude refuses — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: see the log (base d58bec13) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
ruling: the trigger is HTTP 400, not the message text; a request refused for another reason is refused again about 0.3 s later and fails as before. The refused request is not a log row of its own: it has no tokens and costs nothing.
open (low, from the review, left as they are): the JSON object is cut from the first `{` to the last `}`, so a brace in words before the answer fails the JSON check and the attempt is asked again; the plain path is not marked in `ai_calls`.

Second run of the check, 4 calls: all pass. The import of the short made-up CV took 3.4 s without the format (5,281 tokens in, 422 out, $0.015) and matched the import schema on the first answer. Both runs together: 8 calls, under 3 cents.
Tests after Task 4: api 1167 (+4 skipped), shared 588, extension 229, web 1335 (one web test timed out once under the full run and passes alone, as before); lint, typecheck and the Worker build clean.
Which formats Claude takes (scratch probe, same day, `claude-sonnet-5-5`, one very short call per format, 25 calls, about 3 cents): 24 of the 25 formats the app sends are taken as they are; only the CV import's (`cv_extract`) is refused. So every step but the import runs with the format enforced.
Still not known: speed on a full-length CV; how the prompts read on Claude.
