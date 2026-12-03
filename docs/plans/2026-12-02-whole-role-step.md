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
new_files: apps/api/eval/enrich/whole-role.eval.ts, apps/api/eval/enrich/repeat-rule.eval.ts
deps: 1, 2
size: ~160 lines for the first eval as planned; it grew to ~300 with the per-try printout, and the second eval is ~160
```
**Goal.** `whole-role.eval.ts` (run by hand with real AI, never in the test suite) takes sample roles in English and Romanian, each with answers, runs today's writers' kind of output through `wholeRole` end to end (in-memory repos, real model), and writes a report under the eval cache: for each role the lines before, the proposed lines, the final lines, `why`, `leftOut`, the scores (start, line changes only, final), the number of tries, the outcome (`ok`, `nothing`, `checks`, `score`) and the seconds taken. Cases cover: a one-line role with three answers that all carry the same scale number (the owner's case, with invented data), a role of 6 lines with two pairs that repeat, a role of 3 good lines (must come back unchanged or `nothing`), a line that packs three things (a split), and a Romanian role. A scratch file outside the repo can feed the owner's real role through the same code.

For each try the report also says what became of it (read from the step's own log line, see Task 7), the pieces of work it listed, the lines it wrote, the remarks sent with the next try, and which line the grader read as a repeat of which.

`repeat-rule.eval.ts` (added during the trial) grades invented sample roles several times each, the way the step has a role graded, and counts two things as the app counts them: good lines wrongly read as a repeat (different tasks that share a tool, a scale or a number) and real repeats that were caught (a later line that tells an earlier line's task again). The grader's answer on repeats changes from one grading to the next, so the score prompt's rule on repeats is worded against these counts, not against one grading.

**Acceptance.** The eval runs to the end against the real model and writes the report; the suite, typecheck and lint pass (the eval is excluded from `npm test` as the others are). The results of the run that the owner sees are summarised in `RESULTS.md` without any real CV text.

## Task 7: What the trial found
```
files: apps/api/src/enrich/whole-role.ts, apps/api/src/enrich/whole-role.test.ts, apps/api/src/enrich/prompts.ts, apps/api/src/enrich/focus-prompts.ts, apps/api/src/enrich/grade-context.test.ts, apps/api/src/enrich/rewrite-rules.test.ts, apps/api/src/enrich/routes.test.ts, apps/api/src/prompts/registry.ts, apps/web/src/cv/enrich/OrderStep.tsx, apps/web/src/cv/enrich/order-step.test.tsx, apps/web/src/cv/enrich/enrich-path.test.tsx, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, apps/web/src/styles/focus.css, apps/api/eval/enrich/RESULTS.md
new_files: none
deps: 1, 2, 4, 6
size: ~150 lines of code, ~200 of tests
```
**Goal.** Added 2 Dec 2026, from the runs of Task 6's eval with the real model. Fifteen causes of weak output, each fixed at its cause:

1. *Everything in one line.* The line writers put every answer about the whole role into the first line, and the step kept that line "because it reads well", then dropped the other lines as repeats: the owner's role came back as one long line. The step now lists the role's pieces of work first (`work` in its answer, before `lines`) and writes one line for each; a line that packs several is taken apart. In code: fewer lines than the pieces of work it listed is a failed check, with a remark; three lines are never too few (the count is compared with `ROLE_LINES_AIM`).
2. *A made-up detail on the second try.* The remarks of a refused try carried the grader's tip for each weak line ("say what the reports held"), which asks the person for a new fact; the step, having none, made one up. The tips are no longer passed on, the remarks end by saying no fact may be added, and the prompt says the grading rules are never a reason to add anything.
3. *A fact dropped instead of moved.* Told that a line "repeats an earlier line", the step deleted it, with what only it said. The remark now says to join the two lines into one that keeps what each says, or to give each its own piece of work, and not just to delete one; the prompt calls leaving out the last resort, and `leftOut` is only for a fact that is nowhere in the role any more.
4. *A better role thrown away* (third run, the owner's role). The first try, three good lines, was refused by check 1, which then wanted four lines for four listed pieces. The second, four lines, was refused because the grader read a line as a repeat, and the grader reads the same lines as a repeat in one call and not in the next. The person was left with the line changes, which repeat far more. Now only a try that breaks a rule of the design (at most four lines, 440 characters, no number lost, none invented, no two lines the same, an explanation, not everything in too few lines) or scores below the start is refused. A try that passes those can be used; it may still have open points: a line the grader reads as a repeat, or a number that stands in more lines than the person's own saved lines hold it in (never fewer than one). With an open point the step asks once more, with the open points as remarks, and gives the answer with fewer open points, then the higher score; a second answer that is the first one again, or the role as saved, leaves the first standing and is not scored again.
5. *The same scale in several lines.* The line writers put a scale the person gave once into every line they write, and the step kept it in two or three. That is the open point about numbers above; the prompt also says that tools which served all the work are named once, and that two steps of the same work are one piece of work.
6. *Romanian lines in an English CV* (fourth run; a fault that is live today, in the new-lines writer `enrich_brain_dump`). The Romanian tense rule and the note on "Am coordonat…" stood in the prompt of every CV, and with them the writer answered wholly in Romanian for an English CV in 2 runs of 8. `openingRules(locale)` in `enrich/prompts.ts` gives those two sentences only to a Romanian CV's prompt, and one plain sentence on first person pronouns to the others; the new-lines prompt and the whole-role prompt use it (0 Romanian answers in 12 runs after). The improve-line, rewrite and project prompts keep both sentences as they were: not seen failing, and not this plan's to change without the owner.
7. *The grader's word on repeats.* Task 2's wording ("a later bullet that repeats most of what an earlier bullet says") made the grader read a good line as a repeat when it only shared a scale and a tool with an earlier one (5 gradings of 10 on one sample), and the rule that is live today names the EARLIER line as the repeat most of the time, which the code ignores. The rule now compares the tasks two lines describe, says that different tasks are never duplicates whatever they share, says that the later line is the duplicate, and carries one pair of each kind. Measured with `repeat-rule.eval.ts` (Task 6); the counts are in `RESULTS.md`. The grader stays unsteady on the harder repeats under every wording tried: that is why a repeat flag is an open point (item 4), never a refusal.

One run shows little, because the writer and the grader both answer differently each time. The owner's role and the Romanian sample were therefore run five times each, and three more causes showed:

8. *The explanation in the wrong language.* With an English CV in a Romanian app, "why" came back in English in 4 runs of 5, each time on the try that followed the (English) remarks. The language of "why" and "leftOut" is now the last thing the writer reads on every try (`explanationLanguageReminder` in `enrich/prompts.ts`, nothing when the two languages match).
9. *The prompt's examples came from the roles the step is tried on.* The two "wrong" examples and the examples of a piece of work were written from the owner's own role (its three pieces of work and its scale), and the good merge from a role like one of the eval's samples. So the trial on those roles proved less than it seemed, and a line that opens like a "wrong" example may be what cost the owner's role its own opening words (two of them gone in 3 runs of 5). All examples are now invented and from other fields (a kitchen, an IT help desk, schools), and a test keeps the trial roles' words out of the prompt.
10. *Two lines glued with "and".* Two Romanian lines about the same 15 suppliers came back as one sentence that names the 15 suppliers twice (4 runs of 5); the grader read that line as a repeat, the role scored below its start and fell back to the line changes (3 runs of 5). A number said in one line more often than any one of the person's own lines says it is now an open point as well, with the line and the number in the remark, and the prompt shows a merge that says once what its lines share.
11. *A number the round's own rewrite dropped.* In one Romanian run the line writer, working an answer into a result line, dropped "cu 8% într-un an". The step is given the lines as the round leaves them, so its "no number lost" held and the person's result was gone from the role; before this plan that rewrite would have been held back for the person. The numbers of the person's own saved lines now count as the role's numbers too, and the writer is shown the saved lines that lost one. A role that still lacks the number after two tries is not given: the caller checks the line changes as before, where such a rewrite is held.

12. *With honest examples the owner's kind of role came out weaker.* One packed line plus lines that say parts of it again is the usual case after a thin role's questions. With the examples no longer written from it, five runs gave the scale in two or three lines every time, and a piece of work that only the packed line held (its third piece of work) was gone in three. Four changes: the prompt works out the usual case in another field (a packed line and three lines that repeat parts of it become three lines, nothing of the first line gone, the scale and the tool said once); listing the work, the writer goes through every line and every part of a packed line, and something said once counts as much as something said five times; the remark on a repeated number names the line that keeps it and the lines that are written again without it; and something left out of a role with fewer than four lines is an open point (the design: left out only when it no longer fits). What a line of the role still says is not shown to the person as left out, whatever the writer names.
13. *The step could not untangle the lines written twice from the same answers.* For a role with little on it the round writes its answers twice: into the role's own line (the line rewrite) and into new lines made from the answers alone (the new-lines step, the leftover-facts step). The owner's role came to the step as one packed line plus two to four lines that said its parts again, each with the scale. Counted over five runs: clean in 2, the scale in two or three lines in 2, back to the line changes in 1. A diagnosis run that held those new lines back from the step (it still got the answers) gave 5 clean runs of 5. So when the role has a line of its own, the step reads the role's own lines as the round rewrote them and the answers, not the lines written from the answers alone; a role with no line of its own is read as the round wrote it. The numbers of the lines it does not read must still stay in the role (they are in the answers), and when the step gives no role the caller shows the line changes, new lines included, as before. Work that only an answer holds still got its line in 5 runs of 5 on the invented one-line role (the customs paperwork).
14. *A word the round's rewrite dropped from the person's own line.* The live line rewrite, working the answers into the owner's line, left out two of its tools in 5 runs of 11 and one of its verbs in most. With the lines written from the answers alone no longer read (cause 13), the step saw only the rewritten line, and those tools were gone from the role in 3 runs of 6. A line the round rewrote is now shown to the writer with `before`, the person's own saved wording, and the prompt says that what `before` says must still be in the role; it also says that a tool, a number or a piece of work only an answer holds belongs in the role, in the line of the work it belongs to or in a line of its own. After: the tools stayed in 5 runs of 6, then in 3 of 5 more: 8 of 11, the same as before the change. It is not shown to help; it stays because it does no harm and is the only way the person's own wording reaches the step. The cause itself, the line rewrite that drops the words, is live today and not this plan's to change.
15. *The explanation spoke of the remarks.* On a second try the writer sometimes explained itself against the remarks it had been sent: one explanation in six told the person it kept the scale in the first line "as the note asks". The remarks now end by saying that "why" still tells the person what changed in their role, as on a first answer, and never speaks of the remarks or of an earlier answer. After: 0 of 10 (five runs on the owner's role, five on the invented one-line role).

Final counts (2 Dec 2026, the everyday model, 11 runs for each one-line role: 6 before the fifteenth fix, which only touches a second try's explanation, and 5 after): the owner's role was given in 11 of 11, three lines each time, none back to the line changes, the explanation in the app's language in 11 of 11, scores 80 to 100 against a start of 68 to 74, 3.8 to 9.4 seconds, two tries in 9; the scale in two lines in 2, two tools of the person's own line gone without a word in 3, one verb of that line kept in 1. The invented one-line role: given in 11 of 11, the scale in two lines in 4, the work only an answer holds kept in 10 (once left out and named). The six-line role: 6 of 6 on the first try, four lines, 96 to 97 against 85 to 87. What stays open is in `RESULTS.md`.

Tried and taken out again: showing those lines apart, as drafts to take only new work from (five runs: the writer then listed the work from the drafts, and a piece of work only the person's own line held was gone in 3).

Tried and taken out again: telling the writer which lines are the person's own and which were written from the answers, with a rule that everything an own line says stays. Over five runs on the owner's role the own words stayed a little more often, but the scale stood in two lines in 4 runs of 5 (1 of 5 before) and three runs had an overfull or repetitive line.

The step logs one line for each try that was not given as it came (`whole role try`: the attempt, what became of it, kinds and counts, never the role's text), so the eval and the live logs show why a role fell back to its line changes.

Also, on the path's approval screen: a card whose role is shown line by line has its own sentence (the shared one spoke of "the lines below", which a closed card does not show) and no box inside the card.

**Acceptance tests.** `whole-role.test.ts`: one line for three listed pieces of work is refused with a remark and a good second answer is used; three lines for four listed pieces are taken in one call, two lines for four are refused; the remarks of a lower score do not hold the grader's tip and say that no fact may be added; a line read as a repeat with a score that is not lower brings one more try, whose remark says to join or separate and not to delete and ends by saying that the explanation never speaks of the remarks, and the role is kept when the second answer is the same (scored once), replaced when the second has no repeat, kept when the second breaks a rule or gives the role back as saved; a number in more lines than the saved role holds it in brings one more try whose remark names the line that keeps it and the lines to write again without it, the answer that says it once is given, the first is kept when the second repeats it too, a number the saved role holds in two lines may stay in two and in three is only said to be in too many; something left out of a role of three lines brings one more try with what was left out in the remark and the answer that leaves nothing out is given, while a role of four lines may leave something out; what a line of the role still says is dropped from what was left out; a role with a line of its own is read without the lines the round wrote from the answers alone (the writer gets the own line as rewritten and the answers, and its new lines take ids of their own), a role with no line of its own is read as the round wrote it and its lines keep their ids, and a number only an unread line holds is still asked for; a line the round rewrote is shown with the person's own wording as `before` and an untouched line without it; the prompt says what `before` is, that what it says must still be in the role, and that what only an answer holds belongs in the role; the prompt tells the writer to go through every part of a packed line and works out the usual case; the log lines hold kinds and counts, no text of the role; a Romanian CV's prompt holds both Romanian sentences; with an app language that is not the CV's, every try's message ends with the language of the explanation, after the remarks, and with one language nothing is added; the prompt holds none of the trial roles' words; a number the round's rewrite dropped from one of the person's own lines is shown to the writer with that line, a role without it is refused as a lost number, one that has it back is given, and after two tries without it the answer is not ok; a number said twice in one line brings one more try with the line and the number in the remark, the answer that says it once is given, the first is kept when the second does the same, and a number one of the person's own lines says twice may stay. `rewrite-rules.test.ts`: the prompts that write whole new lines (new lines from answers, the whole role) hold no Romanian rule for a CV in another language, and the plain sentence on pronouns instead. `grade-context.test.ts`: the score prompt's rule on repeats in its new wording (the task compared, the later line named, different tasks never duplicates, both example pairs), and the rest of the score prompt word for word. `routes.test.ts`: the route's fake answer carries `work`. `order-step.test.tsx` and `enrich-path.test.tsx`: the card's own sentence. The eval's last run is summarised in `RESULTS.md`. The whole suite, typecheck and lint pass.

---

After Task 7: whole-branch review, draft PR, the trial output shown to the owner. Merge and publishing wait for his word on the lines (rule: weak trial output is never published). Part 2 (questions from the parts of a line) gets its own plan.

**After the whole-branch review (2 Dec 2026).** One low finding, fixed: a usable first answer was lost when the extra second try could not run, because the AI service failed while the role was written again or while it was scored; the request failed and the person got the line-by-line changes with the sentence that the role could not be put in order. Now the answer in hand is given, and the log line of that try says `failed`. With no usable answer in hand the request fails as before, and so does anything that is not the AI service failing (the role changed underneath, for one). Tests in `whole-role.test.ts`: the writer cannot be reached for the second try; the second answer cannot be scored; the writer cannot be reached and no answer is in hand.
