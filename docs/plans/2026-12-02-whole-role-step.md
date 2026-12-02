# The role read as a whole: build plan (Part 1)

Design: `docs/superpowers/specs/2026-12-02-whole-role-step-design.md` (approved by the owner on 2 Dec 2026). Build mode: `claude-build`.

**Goal.** After a role's questions, one step reads the role as a whole (each fact once, preferably 3 lines, at most 4, score not lower), and the person approves the whole role once, with a short explanation. Repetition stops earning points.

**Architecture.** One new server step, `POST /v1/enrich/whole-role`, takes the round's prepared change set, asks the model for the final lines, checks them in code, scores them through the existing `checkChanges` prediction, retries once with remarks, and answers either a change set against the saved role (with the explanation and the predicted result) or "not this time". Both flows call it at the end of a role's questions and fall back to today's behaviour when it says no or fails. The Shape step at the start of the main path goes away.

**Tech.** TypeScript, Hono (Cloudflare Worker), React 19, zod, Vitest. No new dependency, no model or provider change. One migration (Task 5b, added 2 Dec 2026 while building: the database's `log_ai_call` refuses a task name it does not list).

## Global constraints

- Lines are written in the CV's language; the explanation and the "left out" list in the language the person uses the app in (`deps.questionLanguage ?? content.locale`).
- Every new text exists in English and Romanian (`apps/web/src/i18n/en-basecv.ts`, `ro-basecv.ts`); no text bypasses `t()`.
- A line is at most `CONCISE_CHARS.partial` (440) characters. A role comes out of the step with 1 to `ROLE_LINES_MAX` (4) lines; the aim is `ROLE_LINES_AIM` (3).
- The Base CV schema keeps `MAX_BULLETS = 20`: what the person types by hand is not limited.
- A prompt file whose text changes gets its version raised and its new hash in `apps/api/src/prompts/registry.ts`; a new task gets its entry.
- Tailoring, download and the editor's single-line "improve" are not touched.
- Never commit the owner's real CV data. Never open secret files.
- Nothing prepared in a round of the main path goes onto the CV before the person has seen it.

## Review focus

1. The model names a line id twice, an id the role does not have, or no id at all: the change set must still be valid against the saved role, and a line must never vanish without being merged, removed on purpose or reported.
2. The CV changes while the step runs (409 `not_saved`): the role's own run waits for the save and tries once; the main path falls back to the line changes. No crash, no stale change set applied.
3. A role with nothing to order (4 lines or fewer, no repeat, no prepared change): no model call and no approval screen.
4. "Stay with the old one": nothing of the declined role reaches the CV, its predicted score is not shown anywhere, its answers stay saved, and "a few more questions" afterwards starts from the role as it is.
5. A second round of the main path: a role approved in round 1 shows in round 2's approval only if round 2 changed it again; a role declined in round 1 is prepared again from the saved role.

---

## Task 1: The whole-role step on the server
```
files: packages/shared/src/enrich-shape.ts, packages/shared/src/enrich-shape.test.ts, apps/api/src/enrich/routes.ts, apps/api/src/enrich/routes.test.ts, apps/api/src/prompts/registry.ts
new_files: apps/api/src/enrich/whole-role.ts, apps/api/src/enrich/whole-role.test.ts
deps: none
size: ~300 lines
```
**Goal.**

Shared (`enrich-shape.ts`):
- `ROLE_LINES_AIM = 3`, `ROLE_LINES_MAX = 4`.
- `needsOrder(role: Experience, result: RoleResult | undefined): boolean`: more than `ROLE_LINES_MAX` lines with text, or a line stored as `duplicate`.
- `WholeRoleBodySchema` = `{ roleId, fingerprint, changes: Change[] (max 30), questions: string[] (max 20) }`, strict (the shape of `UseAnswersBodySchema`).
- `WholeRoleAnswerSchema`, a union on `ok`:
  - `{ ok: true, changes: Change[] (max 30), why: string (1..300), leftOut: string[] (max 4, each 1..160), before: number | null, result: RoleResult }`
  - `{ ok: false, reason: "nothing" | "checks" | "score" }`

API (`whole-role.ts`): `wholeRoleSystemPrompt(locale, appLanguage)` and `wholeRole(deps: ScoreDeps, body: WholeRoleBody): Promise<WholeRoleAnswer>`; route `POST /v1/enrich/whole-role` wired like `/use-answers` (400 `invalid_request` on a bad body, 5xx logged as "whole role failed"). Task name `enrich_whole_role` (base tier), registered in `PROMPTS` and its file in `PROMPT_FILES`.

`wholeRole`:
1. Reads the saved role; a missing role, a project or another fingerprint answers 409 `not_saved`.
2. `stored` = the role's score (`scoreRole`, cached). `proposed` = `applyChanges(role, body.changes)`. No line with text in `proposed`: `{ ok: false, reason: "nothing" }`, no model call.
3. Asks the model (schema `{ lines: [{ from: string[], text }] (max 8), why, leftOut: string[] }`, lenient: rules are checked in code). The user message holds the role (title, company, period), the proposed lines as `{ id, text }`, this round's answers (the role's notes whose question is in `body.questions`, compared with `questionKey`), which of the four things the stored score marks as shown, and, on the second try, a `<remarks>` block. The system prompt holds the rules of the design ("What it writes"), `GRADING_RULES`, the four things a role must show, the four examples, and says `why` (one sentence, at most 200 characters) and `leftOut` are written in the app language.
4. Code checks, each failure a remark in plain English: 1 to `ROLE_LINES_MAX` lines after dropping empty ones; each at most 440 characters; no number unknown to `[company, ...roleSources(role), ...proposed lines]` (`hasUnknownNumber`); every number of the proposed lines in the final lines taken together (`keepsNumbers`); no two lines with the same `repeatKey`; `why` not empty.
5. The change set against the **saved** role: each final line is anchored to the first id in its `from` that is a line of `proposed` and not yet an anchor (ids not in `proposed` are ignored). Anchored to a saved line: a `bullet` change when the text differs. Anchored to a line the body's changes added: a `new` change with that id. Not anchored: a `new` change with a fresh id. Every saved line that is no anchor: a `remove` change. One `order` change with the final order when it differs from the order the other changes give. An empty change set: `{ ok: false, reason: "nothing" }`.
6. The prediction: `checkChanges(deps, { roleId, fingerprint, changes, hold: false })`. It passes when the predicted score is not below `stored.score` (null counts as 0) and no line of the predicted result is a `duplicate`. Otherwise the remarks are: the two scores, each line below 100 with its weak parts and its tip, and each line read as a repeat.
7. A failed try (step 4 or 6) is tried once more with the remarks. After the second failure: `{ ok: false, reason: "checks" }` when the last failure was a code check, `"score"` when it was the prediction. A model that cannot be reached throws as everywhere else (`aiError`).
8. On success: `{ ok: true, changes, why (trimmed, cut at 300), leftOut (trimmed, empty ones dropped, at most 4), before: stored.score, result }`.

**Acceptance tests** (`whole-role.test.ts`, fake model; `enrich-shape.test.ts`; `routes.test.ts`).
- `needsOrder`: 5 lines true; 4 lines false; 2 lines with a stored duplicate true; empty lines not counted.
- A merge of 5 proposed lines into 3 (two of them added by the body's changes) answers ok with `bullet`, `new`, `remove` and `order` changes that, applied to the saved role with `applyChanges`, give exactly the three final texts in the final order.
- A split (one line, `from` the same id twice) gives one `bullet` and one `new`.
- The model is told the answers of this round only, the proposed lines (not the saved ones) and the app language for `why`.
- 5 lines returned, a line of 441 characters, an unknown number, a lost number, two identical lines, an empty `why`: each is retried once with a remark naming the problem; a good second answer is used; two bad answers give `{ ok: false, reason: "checks" }` and exactly two `enrich_whole_role` calls.
- A predicted score below the stored one is retried with the scores in the remarks; twice gives `{ ok: false, reason: "score" }`. A predicted duplicate fails the same way.
- Review focus 1: `from` naming an unknown id, the same id on two lines, and `from: []` each give a valid change set; a saved line no final line names is removed, never left as a 5th line.
- Review focus 3: a role whose proposed lines are all empty answers `nothing` with no model call; a final role equal to the saved one answers `nothing`.
- Another fingerprint answers 409 with no model call. The route answers 400 for a bad body and 200 with the answer.
- `prompt-registry.test.ts` passes with the new task and file.

## Task 2: Repetition stops earning points
```
files: apps/api/src/enrich/prompts.ts, apps/api/src/prompts/registry.ts, packages/shared/src/enrich.ts, packages/shared/src/enrich.test.ts, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, apps/web/src/cv/enrich/Checklist.tsx
new_files: none
deps: none
size: ~40 lines
```
**Goal.**
- The score prompt's repetition rule: a later bullet is a duplicate when most of what it says is already said by an earlier bullet (the same work, tool, scale or result told again in other words, or with a small addition). Related work with a different responsibility, audience, deliverable or purpose is still not a duplicate.
- `buildCoverage`: `shape.amount` is true for 3 to `ROLE_LINES_MAX` real lines (the constant moves to, or is read from, where `enrich.ts` can use it without an import cycle).
- `SCORE_POLICY = "score/14"`, so every role is scored again once.
- The checklist text: "3 to 4 lines" / "3–4 rânduri"; the comment in `Checklist.tsx` follows.
- `enrich/prompts.ts` version 2 with its new hash.

**Acceptance tests.** `shape.amount` true at 3 and 4, false at 2 and 5; a stored result of policy `score/13` is not reused (existing policy test, updated); the prompt text contains the new rule and no longer says "adds no meaningful information"; the registry test passes; every test that pinned `score/13` or "3 to 6" is updated, none deleted.

## Task 3: The role's own run approves the whole role
```
files: apps/web/src/cv/enrich/useRoleRun.ts, apps/web/src/cv/enrich/RoleRun.tsx, apps/web/src/cv/enrich/ReviewPieces.tsx, apps/web/src/cv/enrich/enrich-api.ts, apps/web/src/cv/enrich/role-run.test.tsx, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, apps/web/src/styles/focus.css
new_files: apps/web/src/cv/enrich/RoleOrder.tsx, apps/web/src/cv/enrich/role-order.test.tsx
deps: 1
size: ~260 lines
```
**Goal.**
- `enrich-api.ts`: `orderRole(body: WholeRoleBody): Promise<WholeRoleAnswer>` for the new route.
- `RoleOrder.tsx`: `OrderSummary({ why, before, after, leftOut, linesOnly? })` (the explanation; the code-counted line "N lines → M · no number lost"; "Left out: …" when there is any; with `linesOnly` the one sentence saying the role could not be put in order this time) and `OrderApprove({ name, meta, before, after, summary, score, busy, onKeep, onOld })`: eyebrow and title of today's approval screen, the summary, the sheet with the role's name, meta, the score before → after and the new lines, "Keep the new role", "Stay with the old one", and "See how it was" showing the old lines. Both pieces are reused by Task 4.
- `useRoleRun.finish`: after the placed facts, when there is at least one prepared change or `needsOrder(role, result)`, it calls `orderRole` through `saved` (so a 409 waits for the save and tries once) with the prepared changes and this run's questions. `ok` with changes: step `{ kind: "order", changes, why, leftOut, result, before }`. Anything else (not ok, an error, a closed run): today's path, and the `approve` step carries `linesOnly: true` when the step was tried and prepared changes exist. With no prepared change and no order: the done screen, as today.
- `keepOrder()`: dispatches `applyRoleChanges`, hands the predicted result to `onScore`, marks the changed and removed lines, goes to done with the number of changes. `keepOld()`: goes to done with nothing applied (the answers stay; the score is asked for as today).
- `Approve` shows the `linesOnly` sentence above the sheet when asked.

**Acceptance tests** (`role-run.test.tsx`, `role-order.test.tsx`).
- After the last answer the run calls the step once with the prepared changes and the run's questions, and shows the new role, the explanation, "N lines → M", the scores and no per-line button.
- "Keep the new role" puts exactly the step's lines on the CV in order and the done screen shows the predicted score at once, with no score call.
- "Stay with the old one" changes no line, keeps the notes, and the done screen says the answers are saved (review focus 4); "a few more questions" then starts from the unchanged role.
- The step answers not ok, or fails: today's per-line screen with the sentence; with no prepared change, the done screen.
- Review focus 2: a 409 from the step is tried once after the save.
- Review focus 3: 3 lines, no repeat, no change: the step is not called.
- "See how it was" shows the old lines; every new text renders in Romanian with no English left.

## Task 4: The main path shows every changed role once
```
files: apps/web/src/cv/enrich/EnrichPath.tsx, apps/web/src/cv/enrich/enrich-path.test.tsx, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, apps/web/src/styles/focus.css
new_files: apps/web/src/cv/enrich/OrderStep.tsx, apps/web/src/cv/enrich/order-step.test.tsx
deps: 1, 3
size: ~280 lines
```
**Goal.**
- The path no longer shows the Shape step: `begin` goes to the tools; the `shape` and `shaping` stages and their code leave `EnrichPath`.
- `prepareRole` runs for a role with answers, a weak line, or `needsOrder`. After the rewrites and the placed facts it calls `orderRole` when there is a change or `needsOrder`. `ok` with changes: the role's review item holds the step's change set, `why`, `leftOut`, the scores, and no held line. Otherwise today's `checkChanges({ hold: true })`: the kept changes become the item (marked `linesOnly` when the step was tried), the held ones stay with the item; a 409 keeps the changes with no predicted score; any other failure marks the role failed, as today.
- **Nothing is dispatched while preparing.** A new stage `review` comes after `preparing` when any role has an item: `OrderStep` shows a card per role in CV order (name, meta, `OrderSummary`, "See the new role and how it was", "Stay with the old one" which can be undone on the card) and one "Looks good". On it, every role not declined gets its changes dispatched and its predicted score handed to `onScore`; the held lines of those roles go on to the facts stage, the declined roles' held lines are dropped; then facts or end, as today.
- A second round prepares from the saved CV as it is then.

**Acceptance tests** (`enrich-path.test.tsx`, `order-step.test.tsx`).
- The start goes straight to the tools; no Shape request is made.
- While preparing and until "Looks good" the CV is unchanged; after it the approved roles' lines are on the CV and their predicted scores are in place.
- A declined role keeps its lines and its old score, and none of its held lines is asked about (review focus 4).
- A role with 5 lines and no question gets a card; a role with nothing to change gets none; with no item at all the path goes from preparing to the end.
- The step failing for one role gives that role a `linesOnly` card and its held lines come after the approval.
- Review focus 5: after "Raise it", a role approved in round 1 and not changed in round 2 has no card; a role declined in round 1 is prepared again.
- A card's toggle shows the new and the old lines; Romanian texts render.

## Task 5: The Shape step's code leaves
```
files: apps/api/src/enrich/routes.ts, apps/api/src/enrich/routes.test.ts, apps/api/src/prompts/registry.ts, packages/shared/src/enrich-shape.ts, packages/shared/src/enrich-shape.test.ts, apps/web/src/cv/enrich/enrich-api.ts, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, apps/web/src/styles/focus.css, apps/api/eval/enrich/RESULTS.md, apps/web/src/cv/enrich/enrich-path.test.tsx, apps/web/src/lib/report-error.ts, apps/web/src/cv/enrich/ToolsStep.tsx, apps/web/src/cv/enrich/BudgetStep.tsx, apps/web/src/cv/enrich/OrderStep.tsx, apps/web/src/cv/enrich/order-step.test.tsx, apps/web/src/cv/enrich/budget-step.test.tsx, apps/web/src/cv/enrich/budget-review.test.tsx, apps/web/src/cv/enrich/path-steps.test.tsx
new_files: none (deleted: apps/api/src/enrich/shape.ts, apps/api/src/enrich/shape.test.ts, apps/api/eval/enrich/shape.eval.ts, apps/web/src/cv/enrich/ShapeStep.tsx, apps/web/src/cv/enrich/shape-step.test.tsx)
deps: 4
size: ~60 lines changed, the rest deletions
```
**Goal.** Nothing calls the Shape step any more: its route, its prompt and task, its shared schemas and helpers (`ShapeBodySchema`, `ShapeAnswerSchema`, `needsShape`, `SHAPE_TARGET`, and `strongestFirst` if nothing else uses it), its screen, its texts (`enrich.path.shape.*`), its styles (and the `.sh-error` entry in `report-error.ts`) and its eval go; the path test's mock loses `proposeShape`. `keepsNumbers` and `applyChanges` stay.

The path now has three steps, so its step labels follow (added 2 Dec 2026 while building: with Shape gone the first screen would read "Step 3 of 4"): the tools read "Step 1 of 3", the questions "Step 2 of 3", the approval screen "Step 3 of 3".

**Acceptance tests.** `POST /v1/enrich/shape` answers 404; the registry test passes without `enrich_shape`; the tools, the questions and the approval screen show steps 1, 2 and 3 of 3; no source file mentions the removed names (a grep in the task's check); the whole suite, typecheck and lint pass.

## Task 5b: The database logs the new step's calls
```
files: apps/api/test/prompt-registry.test.ts
new_files: supabase/migrations/20261202180000_whole_role_ai_task.sql, supabase/tests/database/whole_role_ai_task.test.sql
deps: 1
size: ~15 lines of test, a migration that repeats the function with a longer list (~40 lines), a database test (~50 lines)
```
**Goal.** Added 2 Dec 2026 while building. The database function `public.log_ai_call` raises `unknown ai task` for a task name that is not in its list, and `callModel` swallows that failure, so the call works but leaves no row in `ai_calls`. The list lacks `enrich_whole_role` (Task 1) and `enrich_better_line` (missing since that call was added). A new migration replaces the function with the same body, security (`security definer`, empty `search_path`, signed-in check) and grants as `20261119000000_enrich_shape_ai_tasks.sql`, and a list that adds the two names and keeps every earlier one (also `enrich_shape`: rows of that task exist). No table, policy or grant changes.

So this cannot happen unnoticed again, the registry test reads the newest migration that defines `log_ai_call` and fails when a task in `PROMPTS` is not in its list.

**Acceptance tests.** Database test: the two new names can be logged and are stored as rows of the signed-in person; every earlier name is still accepted; a made-up name is still refused with `22023`. Registry test: every listed task is accepted by the newest `log_ai_call`. `npx supabase migration up` and `npm run db:test` pass on the local stack; the whole suite, typecheck and lint pass.

**For the owner.** A migration: publishing this branch starts with the database (`npx supabase db push`), before the website and the API.

## Task 6: The trial, as a repeatable eval
```
files: apps/api/eval/enrich/cases.ts, apps/api/eval/enrich/RESULTS.md
new_files: apps/api/eval/enrich/whole-role.eval.ts
deps: 1, 2
size: ~160 lines
```
**Goal.** `whole-role.eval.ts` (run by hand with real AI, never in the test suite) takes sample roles in English and Romanian, each with answers, runs today's writers' kind of output through `wholeRole` end to end (in-memory repos, real model), and writes a report under the eval cache: for each role the lines before, the proposed lines, the final lines, `why`, `leftOut`, the scores (start, line changes only, final), the number of tries, the outcome (`ok`, `nothing`, `checks`, `score`) and the seconds taken. Cases cover: a one-line role with three answers that all carry the same scale number (the owner's case, with invented data), a role of 6 lines with two pairs that repeat, a role of 3 good lines (must come back unchanged or `nothing`), a line that packs three things (a split), and a Romanian role. A scratch file outside the repo can feed the owner's real role through the same code.

**Acceptance.** The eval runs to the end against the real model and writes the report; the suite, typecheck and lint pass (the eval is excluded from `npm test` as the others are). The results of the run that the owner sees are summarised in `RESULTS.md` without any real CV text.

---

After Task 6: whole-branch review, draft PR, the trial output shown to the owner. Merge and publishing wait for his word on the lines (rule: weak trial output is never published). Part 2 (questions from the parts of a line) gets its own plan.
