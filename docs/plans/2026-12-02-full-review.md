# Full review: enrich → tailor → edit (2 Dec 2026)

The owner's brief: make the whole path fast and rewarding, and enforce five hard rules in code. Builder: Claude
(`claude-build`). Branch `claude/project-thread-hme97l`, worktree `resumora-review`.

## What the code does today (found while exploring)

- Tailoring is already three screens (questions, one wait, final page), about 15 s of waiting for 13 parts.
- **2 pages**: the export only tightens spacing and shrinks the font to 10 pt. A long CV is exported at 3+ pages with a
  warning. Nothing is ever shortened. `eval/tailor/README.md` lists this as a known gap.
- **Bullets per role**: nothing limits them (the schema allows 20).
- **Keywords**: read from the ad, ranked, labelled against the CV. The final page counts them but does not say where
  each one was added.
- **Diacritics**: nothing turns ş/ţ (cedilla) into ș/ț (comma below).
- **Romanian interface**: about 350 texts fall back to English.
- **Prompts**: 20+ calls, all with a JSON schema and temperature 0, spread over 12 files; some have a version, most
  don't. There is no single list of them.

## Rulings (where the brief meets existing owner decisions)

- R1. The Base CV keeps every line the person wrote: it is the pool tailoring picks from, and cutting it would lose
  their text. The 1 to 4 rule holds for every tailored CV (in the data) and for every exported file (Base included).
- R2. Layout first, content second: the fit keeps the owner's earlier ruling (tighter spacing, font down to 10 pt,
  never smaller), and only then leaves lines out. Margins are never squeezed further.
- R3. Relevance is worked out in code from what the pipeline already produced (the ad's ranked keywords, its
  requirements, the score's evidence quotes), not by one more AI call: it costs no time and can be tested.
- R4. Insights are derived in code from the same outputs. The only prompt that gains a field is the gap questions
  (one sentence of advice per gap), which is not CV text.
- R5. No model or provider is switched. Recommendations go in the report.
- R6. No Europass template is added (a new template is a design the owner picks from mock-ups).
- R7 (owner, 2 Dec, second message). A score never ends lower after enrichment or after tailoring. It is detected in
  code; what our own changes caused is put right in code; whatever is left is asked as supplementary questions (one
  extra round, never a loop), and shown plainly when the person skips them.
- R8 (owner, same message: "focusing on each line tends to overcomplicate things"). The role is the unit. No model
  call, question or review step per line is added. The 1 to 4 limit and the choice of lines are decided per role, in
  one place in code, and nothing new is stored per line: the lines left out of a tailored role are simply the ones of
  the person's own role (the snapshot) that the tailored role no longer has. A role-wide writer (the model returns the
  role's lines for the job in one piece) is built as a candidate in the review eval, and replaces the current writer
  only if it wins there and reads well in trials.
- R9 (owner, same message). The scores explain themselves: the CV strength by what makes it, before and after; the job
  match with what the person can still do and what each step is worth.

## Task 1: CV rules in shared code

Goal: one place for the hard rules. `packages/shared/src/cv-rules.ts`:
- `MAX_ROLE_BULLETS = 4`, `MIN_ROLE_BULLETS = 1`, `bulletIssues(cv)` (roles with none or more than four).
- `romanianDiacritics(text)` (ş ţ Ş Ţ → ș ț Ș Ț), `fixDiacritics(cv)` for a Romanian CV's prose, `hasCedilla(text)`.
- `relevance(cv, job, score)`: a number per line from the ad's keywords (rank counts), requirement words, evidence
  quotes of the score, a number in the line, and its place in the role.
- `capBullets(cv, rank)`: at most four lines per role and volunteering role, the most relevant kept, in their order.
- `shortenSteps(cv, rank)`: the ordered cuts for the 2-page fit: least relevant lines first (older roles first, never
  below one line), then the oldest roles, then the summary down to its first two sentences.

Acceptance: unit tests for each (cap keeps order and the top four; a role never drops to zero; diacritics; a Romanian
ad with English terms ranks the right line first; steps are ordered).

```scope
files: packages/shared/src/index.ts
new_files: packages/shared/src/cv-rules.ts, packages/shared/src/cv-rules.test.ts
deps: none
size: 350
```

## Task 2: the tailored CV obeys the rules (API)

Goal: before the score, the tailored CV is settled: at most four lines per role (the most relevant kept) and, when it
is Romanian, comma-below letters. `finish` settles before it scores. `POST /v1/tailored/:id/fit` settles and returns
the ordered cuts the 2-page fit may use; called again with `apply: n` it applies the first n. Saving a tailored CV
from the editor refuses a role that grows past four lines (older CVs with more can still be saved as they are).

Acceptance: API tests: a 7-line role ends with 4, the most relevant, in order; finishing without a fit still caps; a
Romanian tailored CV has no cedilla letters; a role with one line is never emptied; `apply` leaves out exactly the
first n cuts; the editor's save refuses a fifth line.

```scope
files: apps/api/src/tailor/write-step.ts, apps/api/src/tailor/tailored-routes.ts, apps/web/src/tailor/tailored-api.ts
new_files: apps/api/src/tailor/fit.ts, apps/api/test/tailor-fit.test.ts
deps: Task 1
size: 300
```

## Task 2b: a copy in another language is translated first

Found while building: when the tailored CV's language differs from the Base CV's (an English CV for a Romanian ad, or
the reverse), only the lines tailoring rewords come out in that language; every other line, the headings and the dates
stay in the Base CV's language. Goal: the whole copy is in its language. Before the steps are written,
`POST /v1/tailor-runs/:id/prepare` translates the Base CV once (the existing translation call, told the ad's keywords
so a term the CV already names takes the ad's form) and stores it as the copy's content and as its "own wording"
snapshot, with the copy's language as its locale. The steps then read and rebuild from that translation (with the Base
CV's notes), not from the Base CV. Starting again (new tone or answers, a replaced CV) puts the copy and its snapshot
back to the Base CV, and prepare translates again. A copy in the Base CV's own language: prepare does nothing.

Acceptance: API tests: prepare translates content and snapshot and sets the locale; asked twice it translates once; a
same-language copy is untouched and costs no call; a role step after prepare is written from the translated role and
leaves the other roles translated; a restart resets the snapshot; a failed translation changes nothing. Web test: the
wait prepares the run before its first step.

```scope
files: apps/api/src/tailor/translate.ts, apps/api/src/tailor/translate-prompts.ts, apps/api/src/tailor/write-step.ts, apps/api/src/tailor/accept.ts, apps/api/src/tailor/routes.ts, apps/api/src/tailor/retailor.ts, apps/api/src/tailor/base-changed.ts, apps/api/src/tailor/repo.ts, apps/api/src/tailor/memory-repo.ts, apps/api/src/tailor/supabase-repo.ts, apps/web/src/tailor/tailor-api.ts, apps/web/src/tailor/run-all.ts, apps/web/src/tailor/run-all.test.ts, apps/web/src/tailor/TailorFlow.tsx
new_files: apps/api/src/tailor/prepare.ts, apps/api/test/tailor-prepare.test.ts
deps: Task 2
size: 350
```

## Task 3: a real 2-page fit (web)

Goal: `fitCvPdf` renders, counts pages, and when the tightest layout is still too long leaves content out in the
order of Task 1's steps (searching for the fewest cuts), then renders again. Used by every export (PDF and Word): a
file never shows more than four lines a role or more than two pages, and says what it left out; the CV itself is not
changed by a download. The tailoring wait runs the fit before the score and sends the cuts to the API
(`POST /v1/tailored/:id/fit`), so the stored tailored CV is the one that goes out. The final page lists the person's
own lines the tailored CV leaves out. The tailored editor keeps the rules live: no fifth line in a role (button and
Enter), the person's left-out lines can be put back while a role has room, and the page count is shown after each
save with a "Fit to two pages" action when it is over.

Acceptance: a long CV exports at 2 pages with a list of what was left out, in English and in Romanian (real PDFs,
their text read back: Romanian letters and headings); a short CV is untouched; the search needs about log2(n)
renders; the wait fits before it finishes and still finishes when the fit fails; the editor refuses a fifth line and
offers the left-out ones; the fake-model tailoring eval, moved to the web's current flow (prepare, steps, fit,
finish), passes for all six pairs (the long career no longer fails).

Rulings made while building:
- The Base CV export is capped and fitted like any file (R1), with the notice; nothing is stored.
- The export ranks lines with the ad's keywords and requirements only (the browser has no score evidence); the
  stored tailored CV was ranked on the server with the evidence too.
- The fit's page count in the wait is not a progress unit: it runs while the wait says "Fitting it to two pages and
  working out your new match…".
- `photoFor` is exported and takes (content, template), so the fit renders with the same photo as a download.
- The eval's `runPair` now uses `prepare`, `steps/write`, `/fit` and `finish`; the old per-section routes are no
  longer exercised by it.

```scope
files: apps/web/src/export/pdf.tsx, apps/web/src/export/pdf.test.tsx, apps/web/src/export/export-files.ts, apps/web/src/export/export-files.test.ts, apps/web/src/cvs/ExportPage.tsx, apps/web/src/jobs/TailoredJobView.tsx, apps/web/src/tailor/run-all.ts, apps/web/src/tailor/run-all.test.ts, apps/web/src/tailor/TailorFlow.tsx, apps/web/src/tailor/three-screens.test.tsx, apps/web/src/tailor/DoneScreen.tsx, apps/web/src/tailor/done-screen.test.tsx, apps/web/src/tailor/TailoredCvPage.tsx, apps/web/src/cv/Editor.tsx, apps/web/src/cv/edit/EditablePage.tsx, apps/web/src/cv/edit/BulletList.tsx, apps/web/src/cv/edit/sections/RoleItem.tsx, apps/web/src/i18n/*, apps/web/src/styles/*, apps/api/test/tailor-eval.test.ts, apps/api/eval/tailor/run.ts, apps/api/eval/tailor/README.md, docs/plans/*
new_files: apps/web/src/export/fit-content.ts, apps/web/src/export/fit-content.test.ts, apps/web/src/export/ExportNotes.tsx, apps/web/src/export/export-notes.test.tsx, apps/web/src/tailor/fit-run.ts, apps/web/src/tailor/fit-run.test.ts, apps/web/src/tailor/PageFit.tsx, apps/web/src/tailor/page-fit.test.tsx, apps/web/src/cv/edit/role-lines.ts, apps/web/src/cv/edit/role-lines.test.tsx
deps: Task 1, Task 2, Task 2b
size: 700
```

## Task 3b: the match never ends lower (tailoring)

Goal: the tailored score is steadier and never silently lower.
- The person's level is read once: a score keeps the level it read (`cvSeniority`, stored with the score's other
  metadata), and the tailored score takes the Base score's instead of the model's new reading of the same career.
- An earlier label stands while its words are still on the CV: the strongest still-quoted label of the copy's own last
  score and of the Base score stands against a weaker new one (a match against anything less; a partial match or a
  guess against "missing"). A guess that stands stays a guess (counted half).
- `finish` compares with the Base score: when the total is lower it returns `fell`, the requirements and keywords
  that count for less, in the ad's words (shared `fallen`).
- The wait then asks about exactly those: `POST /tailor-runs/:id/gap-questions { supplement: true }` (the same
  all-roles questions, marked `supplement`), once per tailoring. Answered, the run restarts from the person's own
  wording with the answers (the existing "Change my answers" path) and is scored again; skipped, or with nothing
  ticked, the final page opens. The final page names what fell and offers the answers or the editor.

Acceptance: API tests: the level is not judged again; a guess keeps standing while quoted and falls once its words are
gone; the Base label stands even after the copy's own score lost it; `finish` returns what fell (and again for a
finished run, without a second score); supplementary questions are asked only for what fell, marked, and only once;
nothing fell means no question and no model call. Shared tests for `fallen` and the stored level. The Supabase score
row keeps and returns the level. Web tests: a lower match opens the supplementary questions; answering tailors again
and does not ask twice; skipping, nothing ticked, or a failed ask end on the final page, which names what fell.

Rulings made while building:
- R7 (role-wide, simple): no per-line "put the evidence back" repair. What fell is asked about once, as whole-role
  questions; the answer is written by the normal role step.
- An older test pinned "the copy's own last score wins over the Base score's stronger label". Since 2 Dec 2026 the
  match must not end lower for words still on the CV, so a Base label still quoted on the copy stands; the test was
  rewritten to say so. A previously guessed label now stands against "missing" too (it stays a guess).
- `fallen` counts a guess as half whatever was kept: it may name something the person kept as a guess. It names
  nothing unless the total is lower.
- The questions screen opened by the wait says why it opened ("Your match came out lower: 62 → 55") and can be
  skipped; with nothing ticked "Tailor it again" opens the result (tailoring again would write the same CV).
- Scores stored before this change hold no level: the tailored score then takes the model's reading, as before.
- The eval's page count is now the fitted file's (`fitted.pages`): Task 3's review found it rendered the default
  layout instead.

```scope
files: packages/shared/src/tailor.ts, packages/shared/src/match-score.ts, packages/shared/src/match-score.test.ts, packages/shared/src/index.ts, apps/api/src/tailor/score.ts, apps/api/src/tailor/score.test.ts, apps/api/src/tailor/accept.ts, apps/api/src/tailor/write-step.ts, apps/api/src/tailor/questions.ts, apps/api/src/tailor/routes.ts, apps/api/src/tailor/supabase-repo.ts, apps/api/test/tailor-accept.test.ts, apps/api/eval/tailor/run.ts, apps/web/src/tailor/tailor-api.ts, apps/web/src/tailor/run-all.ts, apps/web/src/tailor/run-all.test.ts, apps/web/src/tailor/flow-phase.ts, apps/web/src/tailor/TailorFlow.tsx, apps/web/src/tailor/GapQuestions.tsx, apps/web/src/tailor/DoneScreen.tsx, apps/web/src/tailor/done-screen.test.tsx, apps/web/src/i18n/en-tailor.ts, apps/web/src/i18n/ro-tailor.ts, docs/plans/*
new_files: apps/api/test/tailor-score-guard.test.ts, apps/web/src/tailor/lower-match.test.tsx
deps: Task 2, Task 3
size: 450
```

## Task 4: what the person learns after tailoring

Goal: `packages/shared/src/tailor-insights.ts` works out, from the two scores, the job and the tailored CV, with no
model call: for each keyword of the ad, how the CV stands on it (shown, partly, missing), where it shows it (a role,
the skills, the summary) and whether tailoring added it; what still holds the match down, each step with the points
the score's own formula gives once that one thing is fully shown (so a must-have that caps the match is worth what
lifting the cap is worth), the biggest first; which of the ad's keywords a reworded text gained. The final page shows
them in one sheet (`Insights.tsx`): "What this job really asks for" (must-haves, nice-to-haves, level, three named
at most), "Where your CV shows each keyword", "Raise your match" (five steps at most, each with what to do: say it in
the answers, say it plainly, or confirm the guess). The list of changes says under a reworded text which of the ad's
words it gained ("Now in the ad's words: …") and under an added skill that it is a keyword of the ad. The link to the
editor reads "Keep editing". The keyword bar at the bottom of the page is gone: the keyword list says the same, with
more.

Acceptance: unit tests for the insights and the points; the final page shows them in English and in Romanian.

Rulings:
- No advice sentence per gap from the gap questions and no API change: what to do is said per step from its state,
  so nothing waits on a model.
- A step that gains no points while a must-have caps the match is listed without a number.
- A guess the person confirmed in the review still reads as a guess here until the CV is scored again (the stored
  score does not say which guesses were kept).

```scope
files: packages/shared/src/index.ts, apps/web/src/tailor/DoneScreen.tsx, apps/web/src/tailor/ChangesList.tsx, apps/web/src/tailor/done-screen.test.tsx, apps/web/src/i18n/en-tailor.ts, apps/web/src/i18n/ro-tailor.ts, apps/web/src/styles/tailor.css
new_files: packages/shared/src/tailor-insights.ts, packages/shared/src/tailor-insights.test.ts, apps/web/src/tailor/Insights.tsx, apps/web/src/tailor/insights.test.tsx
deps: Task 3b
size: 450
```

## Task 6a: reading trial with the real AI, the CV's voice, the score reads the model's quotes

Goal: `apps/api/eval/review/` adds three pairs to the six (a Romanian technical ad full of English terms, a Romanian CV
for an English ad, an English CV for a Romanian ad) and two manual runs with the real providers:
`EVAL_PAIRS=<ids> npm run eval:review -w @resumora/api` tailors the picked pairs and writes every CV's lines before and
after, with the match, pages, hard rules, invented facts and time per task, to be read as a recruiter would;
`EVAL_PROBE=<ids>` writes the score model's own labels next to whether each quote is on the CV. The fake-model run of
the three new pairs is part of `npm test`.

What the trials found, and the fixes in this task:
- English lines of a translated CV began with "I", and a Romanian summary came out in the third person: no prompt said
  how a CV is voiced. `apps/api/src/prompts/language.ts` holds one voice rule, used by the translation prompt and by
  every section writer.
- A CV that fits its ad scored 10: the score model put quotation marks around what it copied from the CV
  ("SAGA" | "Excel"), the check found no such characters on the CV and every label fell to "missing". `score.ts` now
  reads a quote that is not on the CV as given without the marks around it, in the CV's own letter case (whole words
  only), as a language with its level given as one ("Engleză B2"), or as copies joined by a bare bar; a quote that is
  on the CV in none of these ways is still dropped. The score prompt asks for the copy bare, in the CV's own language,
  and says what a language level written in words stands for (so "Engleză | Intermediar" meets "English B1").
  Probe on five pairs: 0 of 27 quotes accepted before, 47 of 48 after.
- The same CV and ad scored 44, 69 or 90 from one call to the next. Asked the same thing four times, the model joined
  two copied lines with " | ", with a bare bar or with a line break, and called "Engleză | Intermediar" a match for
  "English at B1 level or above" three times and a partial match once. `apps/api/src/tailor/evidence.ts` holds the two
  readings done in code: the quote as the CV has it (above, plus copies joined by a bare bar or a line break), and
  `languageLevel`: when a language requirement names a level (a CEFR code or a word for one) and exactly one language,
  and the CV has that language with a level that can be read, the CV's level at or above it is a match and below it a
  partial match, whatever the model said and whatever language either is written in. Two runs after: 90 → 90, 90 → 90.
- An English CV written in Romanian kept ordinary English phrases inside Romanian sentences ("pentru support
  engineers"). One more shared rule, `CV_BORROWED_WORDS`, in the translation prompt and every section prompt: only
  tools, technologies, methods and the ad's own English terms stay in English.
- The eval held a translated job title for an invented tool: tool names are now also looked for in the translation.
- The reading page lists every label that is not a match at both ends, Base CV → tailored CV, with its quote.

Rulings:
- Two older tests of the fluent rule ("leaves the AI's label for a lower level", "…for a requirement that is not
  fluent or advanced") now expect the level comparison: "Fluent English" with B2 on the CV is a partial match, "Basic
  English" with C2 is a match. The owner's rule itself (C1, C2, Native, Fluent or Advanced meets a fluent or advanced
  requirement) is unchanged and runs first. To tell the owner.
- A quote with a typing slip ("Reconciez" for "Reconciliez") is still dropped: reading it would mean guessing.

Acceptance: tests for each reading of a quote and for what is still dropped; a test that the voice rule is in the
translation prompt and in every section prompt; the three new pairs pass through the fake pipeline.

```scope
files: apps/api/src/tailor/score.ts, apps/api/src/tailor/score-prompts.ts, apps/api/src/tailor/score.test.ts, apps/api/src/tailor/section-prompts.ts, apps/api/src/tailor/translate-prompts.ts, apps/api/eval/tailor/run.ts, apps/api/test/tailor-eval.test.ts, apps/api/package.json
new_files: apps/api/src/tailor/evidence.ts, apps/api/src/prompts/language.ts, apps/api/test/prompt-voice.test.ts, apps/api/eval/review/*
deps: Task 2b
size: 650
```

## Task 5: what the person learns after enrichment

Goal: the end of the enrichment path says what the round taught, from the grades the scoring already gave each line
(no model call, nothing that can hold the screen up).

- `packages/shared/src/cv-strength.ts`:
  - `criteriaOf(results)`: for each of the five checks a line is graded on (what you did, clarity, specifics, result,
    length), the share 0–100 of the points the CV's lines earn on it (missing 0, partial half, specific whole). An
    older result without a length grade reads as short enough. Null without graded lines.
  - `improvements(before, after, cv)`: the lines that gained most, biggest first, three at most: a line whose score
    rose, with the check that rose most by the score's own weights, and a line the round added, with the strongest
    thing it shows (a result, then specifics, then what the person did). Only lines still on the CV; a line of a role
    that had no score before is not called new.
  - `strengths(criteria)`: the checks at 80 or above, strongest first, two at most.
  - `tipOf(results, cv)`: the weakest check and the line to work on (the line that lacks it most and is otherwise
    the strongest). Null when every line has every check.
  - `fellRoles(before, now)`: the roles whose score ended lower in this round.
- `apps/web/src/cv/enrich/Learned.tsx`, shown by `EndStep` under the skills found: a role that ended lower is named
  with its two numbers and leads into the questions that raise it (the path's own "more questions" round; without
  one, it points to the tip); "What the number is made of" in two plain lines; the five checks before → after; "What
  improved most" with the line, its two numbers or "New line", and a recruiter's reason; "What your CV does well";
  "One tip" with the line.
- The end's main button reads "Keep editing"; a "Download" button waits for the save, closes the path and opens the
  export page.

Acceptance: unit tests for the five functions; the screen shows the checks with real numbers, the improved lines, the
strengths and the tip in English and Romanian; a role that fell is named and its button starts the next round;
Download calls the editor's handler; `npm test` and `npm run typecheck` pass.

Rulings:
- Out of the brief's file list: `apps/web/src/cv/Editor.tsx` (the download handler lives where the save and the
  route are), `apps/web/src/styles/focus.css` (the screen's styles), and the tests of the end step and the path (the
  button's new name).
- "Before → after" for the CV as a whole stays the path's existing score header; this task adds what stands behind it.

```scope
files: packages/shared/src/index.ts, apps/web/src/cv/enrich/EndStep.tsx, apps/web/src/cv/enrich/EnrichPath.tsx, apps/web/src/cv/Editor.tsx, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts, apps/web/src/styles/focus.css, apps/web/src/cv/enrich/end-step.test.tsx, apps/web/src/cv/enrich/enrich-path.test.tsx
new_files: packages/shared/src/cv-strength.ts, packages/shared/src/cv-strength.test.ts, apps/web/src/cv/enrich/Learned.tsx, apps/web/src/cv/enrich/learned.test.tsx
deps: none
size: 500
```

## Task 6: every prompt in one list, with a version

Already built in part 1 (Task 6a): the shared language rule (`apps/api/src/prompts/language.ts`) and the review eval
(`apps/api/eval/review/`: reading trial and score probe on the six pairs plus the mixed-language and cross-language
ones, with pages, lines per role, match before and after, invented facts, cedilla letters, time and cost per kind of
call).

Goal: `apps/api/src/prompts/registry.ts` lists every AI call the API makes (the task it is logged under, its flow,
what it is for, the model tier that answers it, the files that hold its prompt text, how its answer is checked in
code) and every prompt file with a version and the hash of its text. The prompt text stays next to the code that
uses it; the list is the one place to see all of it. A prompt cannot change unnoticed: the test fails until the
file's version is raised and its new hash is written. The review eval's report names the prompt versions it ran.
`apps/api/eval/tailor/README.md` describes the run as it is now (prepare, the steps, the 2-page fit, one score) and
how to run the review eval and the score probe.

Rulings:
- No judge model. The brief asks for an LLM judge "where useful"; a judge is one more paid call per pair and its
  verdicts would need checking against a person's reading before they could gate anything. The review eval writes
  every line before and after for a person to read, and the hard rules are checked in code. Listed as a next step.
- The report stays Markdown (no JSON twin): runs are compared by reading two reports side by side.
- The registry records the tier, not a token limit or a return shape: both live in the call itself and would be a
  second copy to keep true.

Acceptance (`apps/api/test/prompt-registry.test.ts`): the tasks in the list are exactly the tasks the code makes
(found by scanning `apps/api/src`); every prompt file a task names exists and every listed file is named by a task;
every file's hash matches its text, and the failure says to raise the version and gives the new hash.

```scope
files: apps/api/eval/review/trial.eval.ts, apps/api/eval/tailor/README.md
new_files: apps/api/src/prompts/registry.ts, apps/api/test/prompt-registry.test.ts
deps: Task 6a
size: 300
```

## Task 7: the interface in Romanian, everywhere

Goal: every text of the interface has its Romanian, and the two languages cannot drift apart again.

- 296 texts had no Romanian (the Base CV editor: fields, helper panel, version history, score pills and cards,
  summary and skills tools): they are in `ro-enrich.ts` (the keys of `en-enrich.ts`) and `ro-core.ts` (the keys
  `en.ts` defines itself).
- `ro` is a full `Record<MessageKey, string>`: a text added in English without its Romanian no longer compiles.
  `translate` has no fallback to English any more, because nothing can be missing.
- Seen in the browser with made-up data and fixed: the reason next to a missing section ("Add your highest degree or
  school.") came from shared code in English only. The reasons are interface copy now (`cv.why.*`, read through
  `apps/web/src/cv/section-why.ts`) and left `packages/shared/src/categories.ts`. The day in version history
  ("1 December") is written in the interface language.
- One wording: the advice after tailoring names the section "Educație", as the CV's own heading does.

Acceptance: `apps/web/src/i18n/t.test.ts`: Romanian has every key English has, none empty; the same
`{placeholders}` in both languages; no cedilla letters (ş, ţ). `apps/web/src/cv/section-why.test.ts`: every
section that can be flagged has a reason in both languages, the others none. `apps/web/src/cv/historyFormat.test.ts`:
the month is named in the interface language.

Not in this task (listed for the owner): warnings written by code at import ("Only the first 30 … were kept.", a CV
in a third language) and the reason a CV cannot be saved are English only; the import warnings the model writes
follow the CV's language, not the interface's. All are rare.

```scope
files: apps/web/src/i18n/en.ts, apps/web/src/i18n/ro.ts, apps/web/src/i18n/t.ts, apps/web/src/i18n/t.test.ts, apps/web/src/i18n/ro-tailor.ts, apps/web/src/cv/edit/MissingBox.tsx, apps/web/src/cv/panel/Overview.tsx, apps/web/src/imports/ImportSummary.tsx, apps/web/src/cv/historyFormat.ts, packages/shared/src/categories.ts
new_files: apps/web/src/i18n/ro-enrich.ts, apps/web/src/i18n/ro-core.ts, apps/web/src/cv/section-why.ts, apps/web/src/cv/section-why.test.ts, apps/web/src/cv/historyFormat.test.ts
deps: Tasks 3, 4, 5 (their texts)
size: 450
```
