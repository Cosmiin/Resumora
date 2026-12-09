# Tailoring, PR 2 of 3: an honest, steady score — implementation plan

> Built with the resumora `claude-build` skill (owner's rule): one task at a time, test-first, a fresh review agent per
> task, then a whole-branch review. Progress goes to `docs/plans/tailoring-2026-12-09-pr2.progress.md`.

**Goal:** the match reads only what a recruiter receives, code decides everything it can (keywords, languages, level),
the model answers four verdicts, every "similar" goes through a cheap second check kept per pair, the same input gives
the same score, the after-score moves only where the text moved, a changed Base CV gets a fresh before-score, and the
final page shows the line behind each point gained.

**Architecture:** Four pure shared modules (`terms.ts`, `recruiter-view.ts`, `languages.ts`, `seniority.ts`) feed one
scorer (`apps/api/src/tailor/score.ts`) that every call site reaches through the recruiter view. The scorer decides
what code can, carries what still stands, sends only the rest to `tailor_score`, checks the model's "similar" labels
with `tailor_similar` (verdicts in a new `similar_pairs` table), and writes `policy: "match/2"` with a `cvHash`. The
web reads the new fields through the readers PR 1 widened.

**Tech stack:** TypeScript, zod 4, Hono (API Worker), Supabase Postgres (migration + pgTAP), React with react-router
and TanStack Query (web), vitest and Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-09-tailoring-score-questions-design.md`, sections 6.1–6.5, 6.11, 6.12, 7
and 8 (item 2).

## Global constraints

- From Task 6 on every new score is `policy: "match/2"`; stored `match/1` rows keep parsing and keep their totals.
- Only code makes a keyword met. The model answers `met | partial | similar | missing` and never `inferred` (stored
  labels keep `inferred: false`). A guess is `partial`.
- `stripHeader` runs before every AI call; the photo and the contact fields never reach a model; `tailor_similar`
  gets no CV text at all.
- One new migration file, `supabase/migrations/20261210090000_match_v2.sql`; no applied migration is edited; never
  `db:reset`. No secret file is opened (`.env*`, `.dev.vars`).
- A prompt change bumps its version and hash in `apps/api/src/prompts/registry.ts`. Prompt examples never use words
  from the trial pairs (`apps/api/eval/tailor/fixtures.json`) or from Cosmin's CV and 7 Dec job.
- A failed model call (score or similar check) is `ApiError(502, "ai_failed")`, as today.
- Every new string exists in en and ro in the area's i18n files; Romanian uses ș and ț with a comma below.
- `npm run lint`, `npm run typecheck` and `npm test` pass from the worktree before every push.

## Review focus

Failure modes the spec implies that no single task's main tests exercise, each pinned by a test in the task named:

1. An old tailored copy (`match/1`) next to a fresh Base score (`match/2`): no screen or helper compares them
   (`fallen`, `keywordInsights().added`, `pointsGained`, the final page's before → after). Tasks 6 and 11.
2. A rollback of the API to today's code must still read every score the new code saved: `cvHash` lives in its own
   column, never inside `parts` (zod 4 rejects an unknown key there), and the labels' new fields are optional. Task 4.
3. Two scorings of one job at once (the queue's Score 1 and the job page's POST) meeting the same new pair: the second
   save must not fail. Task 4 (an AI verdict is insert-or-ignore) and Task 7.
4. A Base CV edit that touches only role notes, role facts, unclear skills or hidden items must not make the job's
   score stale (no model call, no new number). Tasks 2 and 9.
5. "Nu e similar" on a must-have's pair lowers the match by the cap rule at once, on the final page and the job page,
   with no model call. Tasks 7 and 10.

## Calls this plan makes (the design left them open; listed in the PR for Cosmin)

- `cvHash` gets its own nullable column `match_scores.cv_hash` (rollback-safe), not a key in the `parts` JSON.
- A language requirement that names a language the CV lacks is missing even when another language it names is met
  (the design's "every language it names must be on the CV"), unless it offers them with "or" ("English or German":
  one is enough); each language is asked the level named next to it ("fluent English, basic German").
- fluent and proficient read as C1 on both sides (an ad asking "fluent" and a CV saying "Fluent"); native, mother
  tongue and bilingual read as C2.
- A role with a start date, no end date and no "current" mark counts until today.
- A pair is the same pair whichever side is on the CV: `pairKey` sorts the two folded terms.
- A failed similar check fails the score like a failed score call (Try again), so an unchecked "similar" is never shown.
- Score 2 starts from the copy's own latest `match/2` score (the Base score the first time) and keeps the Base
  score's level: tailoring changes wording, not the career.
- A review decision (keep, remove, edit) on the final page or in the guided review re-scores the copy at once; when the
  view did not change, the same-input rule makes that free.
- `section-pass.ts` keeps its own matcher: it compares answer phrases by word stems, which is another job than finding a
  term on a CV.

---

## Task 1: One term matcher

Goal: one shared rule for "this term is on this text": whole words, letter case, accents and the Romanian cedilla or
comma-below letters ignored, and words written apart, hyphenated or together counted alike ("Power BI" = "Power-BI" =
"PowerBI"; "Java" is not in "JavaScript"). The private copies in `cv-rules.ts` and `tailor-insights.ts` use it.

Scope:
- files: `packages/shared/src/cv-rules.ts`, `packages/shared/src/tailor-insights.ts`, `packages/shared/src/index.ts`,
  `packages/shared/src/cv-rules.test.ts`, `packages/shared/src/tailor-insights.test.ts`
- new_files: `packages/shared/src/terms.ts`, `packages/shared/src/terms.test.ts`
- deps: none
- size: ~90 lines plus tests

Interfaces (produced; used by Tasks 2, 3, 6, 7):
- `foldTerm(text: string): string`: NFD, combining marks removed (so ș, ş and s fold alike), lower case, runs of
  white space as one space, trimmed.
- `hasTerm(text: string, term: string): boolean`.
- `termAt(text: string, term: string): { start: number; end: number } | null`: positions in the original `text`.
- `findTerm(texts: readonly string[], forms: readonly string[]): { text: string; quote: string } | null`: the first
  text, in the order given, that holds any form; `quote` is the matched span as written there.

Rules:
- Words are runs of letters and digits; a run may end in `+` or `#` (`c++`, `c#`). Words are found on the original
  text and folded one by one, so positions stay those of the original.
- A term matches a run of consecutive text words whose folded words, joined, equal the term's folded words joined
  ("powerbi"). Between two matched text words only spaces, hyphens, slashes, dots, `&` or `_` may stand; a comma,
  semicolon, colon or bracket breaks the run. The run starts and ends on whole words.
- `relevance()` in `cv-rules.ts` uses `hasTerm` for keywords (its private `hasTerm` goes); `keywordsGained()` in
  `tailor-insights.ts` uses `hasTerm` (its `names` goes).

Acceptance tests (`terms.test.ts`, plus one regression each in the two modified files' tests):
- `hasTerm` true: ("Built dashboards in PowerBI", "Power BI"), ("Power-BI reports", "Power BI"), ("power bi",
  "Power BI"), ("Java, Spring", "Java"), ("Raportare financiară lunară", "raportare financiara"), ("Şef de tură"
  written with a cedilla, "șef"), ("C# and .NET", "C#"), ("CI/CD pipelines", "CI CD").
- `hasTerm` false: ("JavaScript and React", "Java"), ("C and C++", "C#"), ("C++", "C"), ("SAPUI5", "SAP"),
  ("Excel, Word", "Excel Word"), ("", "Excel"), ("Excel", "").
- `termAt("Built PowerBI dashboards", "Power BI")` gives the span of "PowerBI".
- `findTerm(["Summary text", "Led the Power-BI rollout"], ["Business Intelligence", "Power BI"])` →
  `{ text: "Led the Power-BI rollout", quote: "Power-BI" }`; no form anywhere → null.
- `relevance()`: a line naming "Power-BI" gets the weight of the keyword "Power BI".
- `keywordsGained("Used Excel", "Used Power-BI and Excel", ["Power BI"])` → `["Power BI"]`.

Out of scope: `section-pass.ts` (stem matching of answers), `evidence.ts` (Task 3 moves its language code), `score.ts`
(Task 6).

## Task 2: The recruiter view

Goal: one shared function gives the CV exactly as a recruiter receives it, and the texts and hash every score reads.

Scope:
- files: `packages/shared/src/index.ts`
- new_files: `packages/shared/src/recruiter-view.ts`, `packages/shared/src/recruiter-view.test.ts`
- deps: Task 1 (`foldTerm`)
- size: ~120 lines plus tests

Interfaces (produced; used by Tasks 5–11):
- `type ViewInput = { job?: Pick<JobExtraction, "keywords" | "requirements"> | null; review?: Record<string, unknown> | null; baseSnapshot?: CvContent | null }`.
- `recruiterView(cv: CvContent, input?: ViewInput): CvContent`: a new object; `cv` is never changed.
- `visibleTexts(view: CvContent): string[]`: the non-empty texts a CV page shows, in a fixed order (the titles, then
  each section in `SECTION_KEYS` order, so moving a section changes nothing): never ids, dates, `layout`,
  `schemaVersion`, `locale`, `enrichedAt`, the photo, the private header fields (`fullName`, `firstName`, `lastName`,
  `email`, `phone`, `location`, `website`, `linkedin`, as in `strip-header.ts`), notes, facts, unclear skills, or a
  role's or volunteering role's description.
- `cvHash(view: CvContent): string`: 16 lower-case hex characters, a stable hash (pure JS, at least 53 bits, e.g.
  cyrb53 twice with two seeds) of `visibleTexts(view)` and every experience role's `[startDate, endDate, current]`,
  so a date change (which moves the level) changes it too.

Rules (design 6.1), in this order:
1. For a tailored copy (`review` and `baseSnapshot` given): every review entry that is `kept && inferred && !reviewed`
   (the same test as `unreviewedItems` in `apps/web/src/export/export-files.ts`) is undone the way the guided review's
   Remove undoes it (`apps/api/src/tailor/review-item.ts`), but only while the CV still holds the text the tailoring
   wrote (the entry's `text`): a text the person changed since is theirs, and counts.
   - `summary#<n>` (a summary guess): cut out of the summary with `applyGuesses` (`keep: false`), unless `summary`
     itself is undone;
   - `summary`: the Base summary; `headline` (the first title is the entry's text): the Base titles;
   - `new-skill:<name>`: that skill leaves the technical and professional lists (compared with `foldTerm`) unless the
     Base CV has it;
   - any other key is an item id among the roles, projects and volunteering roles and their lines, the technical and
     professional skills, awards, languages, and the lines of awards, courses, publications and interests: the field
     holding the entry's text takes the Base item's value; a line the Base CV does not have goes (this covers the
     `new-bullet:<roleId>:<n>` lines).
2. Role, project and volunteering items lose `notes`, `facts` and `skipped`; `unclearSkills` empties; roles and
   volunteering roles lose their description (projects keep theirs).
3. Every section listed in `layout.hidden` empties (`summary` → empty summary; `skills` → the three skill lists;
   `other` → `custom`; every other key → its list). Then `withoutHidden`.
4. At most four lines a role: `capBullets(view, relevance(view, { job }))`, the call `outgoing()` makes.

Acceptance tests (`recruiter-view.test.ts`):
- A role with a note (question "Have you used Jira?", answer "Yes"), facts, a skipped mark and a description, plus an
  unclear skill: none of their texts is in `visibleTexts(recruiterView(cv))`; the role's title and lines are.
- A hidden course and a section listed in `layout.hidden` are not in the texts.
- A role with six lines keeps the four that `capBullets(cv, relevance(cv, { job }))` keeps (same ids).
- Tailored copy: line `b1` reworded with an unconfirmed entry → the Base text; the same entry with `reviewed: true` →
  the new text; an unconfirmed `new-bullet:r1:0` is gone; an unconfirmed summary guess is cut; an unconfirmed
  `new-skill:Kubernetes` is gone and a confirmed one stays; an unconfirmed entry for a skill the Base CV already has
  leaves it; an unconfirmed headline gives the Base titles; a line the person edited after an unconfirmed change keeps
  the person's text.
- Without `review`/`baseSnapshot` nothing of step 1 runs.
- The input CV deep-equals its clone taken before the call.
- `cvHash`: same view twice → same value; a line changed → another value; only a note changed (view from the CV
  before and after) → same value; a role's end date changed → another value; the value matches `/^[0-9a-f]{16}$/`.

Out of scope: the web export (`outgoing()` stays as it is); any call site (Task 5).

## Task 3: Languages and level decided by code

Goal: one language rule and one level rule in shared code, replacing `fluentEvidence` (score.ts) and `languageLevel`
(evidence.ts) as Task 6 wires them in.

Scope:
- files: `packages/shared/src/index.ts`
- new_files: `packages/shared/src/languages.ts`, `packages/shared/src/languages.test.ts`,
  `packages/shared/src/seniority.ts`, `packages/shared/src/seniority.test.ts`
- deps: Task 1 (`foldTerm`, `hasTerm`)
- size: ~150 lines plus tests

Interfaces (produced; used by Task 6 and by PR 3's level rows):
- `type LevelRank = 0 | 1 | 2 | 3 | 4 | 5` (A1 … C2).
- `levelsIn(text: string, sentence?: boolean): LevelRank[]`: as in `evidence.ts` (two-word names first, the loose
  words "mediu", "medie", "medium" only next to "nivel"/"level" in a sentence), with this table: C2 = c2, native,
  nativ, nativă, bilingual, bilingv, mother tongue, limbă maternă, langue maternelle, Muttersprache, madrelingua,
  lengua materna; C1 = c1, advanced, avansat, fluent, fluentă, proficient; B2 = b2, upper-intermediate, mediu-avansat;
  B1 = b1, intermediate, intermediar, mediu, medium, conversational; A2 = a2, elementary, elementar, basic, de bază;
  A1 = a1, beginner, începător.
- `type LanguageVerdict = { status: "met" | "partial" | "missing"; evidence: string | null; noLevel: string[] }`
  (`noLevel`: the CV's names of named languages that have no readable level).
- `languageVerdict(requirement: string, languages: CvContent["languages"]): LanguageVerdict | null`.
- `workYears(experience: Pick<Experience, "startDate" | "endDate" | "current">[], today: Date): number | null`.
- `seniorityOf(experience: Pick<Experience, "title" | "startDate" | "endDate" | "current">[], today: Date): Seniority`.

Rules:
- One table of language names (folded): each row a language under its names in English, Romanian, French, German,
  Spanish and Italian; at least every language of `COMMON_LANGUAGES` in `score.ts` plus the rows of `evidence.ts`.
- `languageVerdict`: the named languages are the table rows found in the requirement with `hasTerm`, plus any CV
  language whose own name stands there and is in no row, in the requirement's order. None named → `null` (the model
  decides). Per language: no CV entry under any of its names → `missing`; no level asked of it → `met`; else the
  CV's best level (`max(levelsIn(level))` over its entries) against the lowest level asked of it: at or above →
  `met`, below or no readable level → `partial`. The levels asked of a language are those in its own clause (the
  requirement split at `,` `;` `/`, line breaks, "and", "și", "or", "sau": "fluent English, basic German"), or every
  level of the requirement when its clause names none. The requirement's status is the lowest language status, or
  the highest when "or", "sau" or "ori" stands between the first and the last language named ("English or German":
  one is enough). Evidence: null when missing; else each named language's best CV entry as `name | level` (just
  `name` when the level is empty), joined with ` | `.
- `workYears`: months covered by any role with a start date, overlaps counted once; a missing month is January for a
  start and December for an end; a current role, or one with no end date, ends at `today`; null when no role has a
  start date.
- `seniorityOf`: `unknown` when `workYears` is null; under 1 year → `intern` when every dated role's title has intern,
  trainee, stagiar or practicant (whole words, folded; also internship, stagiară, practicantă), else `junior`; under
  3 → `junior`; under 6 → `mid`; from 6 → `lead` when a role ending within the five years before `today` has lead,
  head, director, manager, chief, principal, șef or coordonator in its title (also leader, directoare, șefă,
  coordonatoare), else `senior`.

Acceptance tests:
- `languageVerdict`: "Fluent English" with Engleză C1 → met, evidence "Engleză | C1"; with English and no level →
  partial, noLevel ["English"]; "Fluent English and German" with English C2 only → missing; "English at B1 level or
  above" with Engleză Intermediar → met; "Limba engleză nivel avansat" with Engleză B2 → partial; "English" with
  English B1 → met; "Native Romanian" with Română C1 → partial, with Română "Limbă maternă" → met; "Excellent
  communication skills" → null; "Lucru într-un mediu internațional, engleză" with English B1 → met (no level asked);
  "Fluent English, basic German" with English B1 and German A2 → partial, with English C1 → met; "Limba engleză sau
  germană" with Engleză B2 only → met; a language the table lacks ("Swahili") is read by the CV's own name.
- `levelsIn("Fluent")` → [4]; `levelsIn("upper-intermediate")` → [3]; `levelsIn("un mediu dinamic", true)` → [].
- `seniorityOf` with today 2026-12-09: 2015-01–2018-12 and 2017-06–current, titles "Developer" → senior (12 years: the
  months of both roles, the overlap once, first and last month included); the current title "Team Lead" → lead; "Manager" 2005–2010 then "Engineer" 2011–current →
  senior; one role 2026-03–current "Stagiar contabil" → intern, "Analyst" → junior; a role "2020"–"2021" counts 24
  months; no dated role → unknown; a role without a start date is left out of the years.

Out of scope: wiring into the scorer (Task 6); deleting `evidence.ts` code (Task 6).

## Task 4: Score data: new fields, the cv_hash column, similar pairs, the AI task name

Goal: the stored shapes and the database are ready for `match/2` and the similar check; nothing writes them yet.

Scope:
- files: `packages/shared/src/tailor.ts`, `packages/shared/src/tailor.test.ts`, `apps/api/src/tailor/repo.ts`,
  `apps/api/src/tailor/supabase-repo.ts`, `apps/api/src/tailor/memory-repo.ts`, `apps/api/src/jobs/consumer.ts`
  (the store type only), `apps/api/src/account/repo.ts`, `apps/api/test/supabase-repo.test.ts`,
  `apps/api/test/account.test.ts`
- new_files: `supabase/migrations/20261210090000_match_v2.sql`, `supabase/tests/database/match_v2.test.sql`,
  `apps/api/src/tailor/similar.ts` (types and `pairKey` only), `apps/api/test/similar-store.test.ts`
- deps: none
- size: ~120 lines plus SQL and tests

Interfaces (produced; used by Tasks 6–10):
- `MatchLabelSchema` adds `by: z.enum(["text", "rule", "ai", "carried"]).optional()`, `cvTerm: z.string().optional()`,
  `jobTerm: z.string().optional()`. `MatchScoreSchema` adds `cvHash: z.string().optional()`. `JobScoreSchema` adds
  `baseStale: z.boolean().optional()`.
- In `similar.ts`: `type PairVerdict = "same" | "similar" | "unrelated"`;
  `type SimilarVerdict = { key: string; cvTerm: string; jobTerm: string; verdict: PairVerdict; by: "ai" | "person" }`;
  `pairKey(cvTerm: string, jobTerm: string): string`: both folded with `sameSkill`, sorted, joined with " ↔ ".
- `TailorRepo` adds `similarVerdicts(keys: string[]): Promise<Map<string, SimilarVerdict>>` and
  `saveSimilarVerdicts(rows: SimilarVerdict[]): Promise<void>` (an AI row never replaces an existing row; a person's
  row replaces any). The consumer's store (`deps.tailorRepo(userId)` in `jobs/consumer.ts`, built in
  `supabase-repo.ts` near line 287) gets the same two methods, with an explicit `user_id`.
- `saveScore` writes `score.cvHash` to the column `cv_hash`; `getScore` reads it back as `cvHash`; both stores.

Migration `20261210090000_match_v2.sql`:
- `alter table public.match_scores add column cv_hash text;`
- `public.similar_pairs`: `id uuid pk default gen_random_uuid()`, `user_id uuid not null default auth.uid()
  references auth.users (id) on delete cascade`, `pair_key text not null` (≤ 300 chars), `cv_term text not null`
  (≤ 120), `job_term text not null` (≤ 120), `verdict text not null check in ('same','similar','unrelated')`,
  `decided_by text not null check in ('ai','person')`, `updated_at timestamptz not null default now()`,
  `unique (user_id, pair_key)`; RLS on; all revoked from anon and authenticated, then select, insert, update, delete
  granted to authenticated; four policies on `user_id = auth.uid()` (update also `with check`).
- `public.log_ai_call` redefined exactly as in `20261207090000_job_keywords_ai_task.sql` with `'tailor_similar'`
  added to the list.
- `USER_TABLES` gets `"similar_pairs"`.

Acceptance tests:
- Schemas: a label with `by`, `cvTerm`, `jobTerm` parses and keeps them; a score with `cvHash` keeps it; a JobScore
  with `baseStale: true` keeps it; a stored `match/1` row without them parses as before.
- Supabase store (mocked client as in `supabase-repo.test.ts`): the insert has `cv_hash` as a column and `parts` has
  no `cvHash` key; `getScore` on a row with `cv_hash` gives `cvHash`, on a row with null gives none.
- Memory store and Supabase store: verdicts round-trip by key; saving an AI verdict for a key a person decided keeps
  the person's; a person's verdict replaces an AI one; saving the same AI row twice does not throw (Supabase:
  `upsert` with `ignoreDuplicates: true` for AI rows, plain upsert on `user_id,pair_key` for a person's).
- `pairKey("Make.com", "Kissflow") === pairKey(" kissflow", "MAKE.COM")`.
- `USER_TABLES` includes `similar_pairs`.
- pgTAP `match_v2.test.sql` (style of `whole_role_ai_task.test.sql`): `match_scores` has `cv_hash`; user A inserts and
  reads a pair; user B reads none of A's and cannot update or delete them; B cannot insert a row with A's id;
  `tailor_similar` is logged; every earlier task name is still accepted; a made-up name is refused with `22023`.

Out of scope: anything that computes or reads a verdict (Task 7); `question_drafts` and `answer_bank` (PR 3).

## Task 5: Every score reads the recruiter view

Goal: no score reads a note, a fact, an unclear skill, a hidden item, a role description, a fifth line or an
unconfirmed AI change any more; quotes are checked against `visibleTexts`. Same prompt, same rules otherwise.

Scope:
- files: `apps/api/src/tailor/score.ts`, `apps/api/src/tailor/accept.ts`, `apps/api/src/tailor/write-step.ts`,
  `apps/api/src/tailor/routes.ts`, `apps/api/src/tailor/tailored-routes.ts`, `apps/api/src/jobs/consumer.ts`,
  `apps/api/src/jobs/routes.ts`, `apps/api/eval/tailor/run.ts`, `apps/api/eval/review/*.ts` (where they call
  `scoreMatch`), `apps/api/src/tailor/score.test.ts`, `apps/api/test/tailor-score-guard.test.ts`,
  `apps/api/test/jobs-consumer.test.ts`, `apps/api/test/tailor-accept.test.ts`
- new_files: none
- deps: Task 2
- size: ~80 lines plus tests

Interfaces:
- `scoreMatch(deps: { model: ModelDeps }, input: { userId: string; view: CvContent; job: JobExtraction; previous?: MatchLabel[]; seniority?: Seniority | null }): Promise<MatchScore>`
  (`cv` renamed `view`; `keptInferred` and `keptInferredTexts` removed). Quotes and the earlier-label check read
  `visibleTexts(view)`; `scoredTexts` goes.
- `scoreTailored(deps, input: { userId; cv: { id; jobId; content; review; score; baseSnapshot: CvContent }; job; base? })`:
  scores `recruiterView(cv.content, { job, review: cv.review, baseSnapshot: cv.baseSnapshot })`.
- Score 1 call sites (consumer, POST `/jobs/:id/score`, `rescoreBase`) score `recruiterView(base, { job })`.
- `evidenceDropped` takes the job and counts parts in `visibleTexts(recruiterView(cv, { job }))`.

Acceptance tests:
- Route test: a Base CV whose role note asks "Have you used Jira?" and a job keyword "Jira"; the fake model answers
  met with evidence "Have you used Jira?" → the stored keyword label is missing.
- The model's request carries no note text, no unclear skill, no role description, no hidden course, and four lines
  of a six-line role.
- `scoreTailored`: an unconfirmed reworded line → the request has the Base wording; reviewed → the new wording.
- A label the model marks `inferred` counts half even when its quote is in a kept, unconfirmed text.
- `evidenceDropped`: a change removing the only visible line with an evidence part is left out even when a note on
  the role still has those words.
- `npm test` runs `test/tailor-eval.test.ts` (fake model) green with the eval's new call.

Out of scope: prompt text, code-decided labels, policy (Task 6).

## Task 6: match/2: code decides what it can, the model answers four verdicts

Goal: keywords are met only by code, languages and level are decided by code, the model labels the rest with four
verdicts and a verbatim quote, a "similar" names both things, and the score is written as `match/2` with its hash.

Scope:
- files: `apps/api/src/tailor/score.ts`, `apps/api/src/tailor/score-prompts.ts`, `apps/api/src/tailor/evidence.ts`,
  `apps/api/src/prompts/registry.ts`, `packages/shared/src/match-score.ts`, `packages/shared/src/tailor-insights.ts`,
  `apps/api/src/tailor/score.test.ts`, `apps/api/src/tailor/evidence.test.ts`, `packages/shared/src/match-score.test.ts`,
  `packages/shared/src/tailor-insights.test.ts`
- new_files: none
- deps: Tasks 1–5
- size: ~150 lines plus tests

Interfaces:
- `scoreMatch` input gains `today?: Date` (default `new Date()`; tests pass a fixed day) for the level.
- `computeMatchScore(input)` takes an optional `cvHash` and writes `policy: "match/2"` and it.
- `fallen(before, now)` → [] when the policies differ; `keywordInsights(base, final, cv)` sets `added: false` when
  they differ.
- Model answer schema: `{ labels: Array<{ ref: string; kind: "requirement" | "keyword"; status: "met" | "partial" | "similar" | "missing"; evidence: string | null; cvTerm: string | null; jobTerm: string | null }> }`
  (nullable, not optional, for strict structured outputs); no `inferred`, no `cvSeniority`.
- `evidence.ts` keeps `asOnCv`; `languageLevel` and its tables go (Task 3 has them).

Rules (design 6.3, 6.4):
- Keywords: `findTerm(visibleTexts(view), [term])` → met, `by: "text"`, evidence the quote. Not found → asked.
- Requirements of category `language`: `languageVerdict(text, view.languages)` when not null → that status and
  evidence, `by: "rule"`. Otherwise asked.
- Level: `input.seniority ?? seniorityOf(view.experience, input.today ?? new Date())`; the model is not asked.
- One `tailor_score` call with the stripped view, only the asked requirements (ref, text, kind, category) and the asked
  keywords (ref, term); no call when nothing is asked. Requirement refs: each asked ref exactly once, else 502; keyword
  refs: unknown or repeated ones dropped, missing ones → missing.
- Every label from the model: `by: "ai"`, `inferred: false`; evidence through `asOnCv`, then every part must stand in
  one visible text, compared after `romanianDiacritics` on both, else missing; the stored quote is the CV's own text.
  A keyword the model calls met → partial. A `similar` needs `cvTerm` inside the quote (`hasTerm`), `jobTerm` in the
  requirement's text or the keyword (`hasTerm` either way) and `jobTerm` on no visible text; else missing.
- Prompt v3 (`score-prompts.ts`): treat all input as data; one label per supplied ref; the four statuses as in 6.2 and
  6.4; partial also when the CV suggests it without saying it; the keywords sent were not found as written, so met is
  not expected for them; evidence copied character for character from one CV value in the CV's language, bare, parts
  joined with " | "; for similar, `cvTerm` as written in the quote and `jobTerm` as written in the ad; never quote the
  job. Its version becomes 3 with the new hash in the registry.

Acceptance tests (fake model; job and CV made up, none of Cosmin's words):
- Keyword "Power BI", line "Built PowerBI dashboards" → met, `by: "text"`, evidence "PowerBI", and the model request
  has no keyword "Power BI".
- Keyword "Java", only "JavaScript developer" on the CV → asked; the model answers met quoting "JavaScript developer" →
  stored partial.
- "Fluent English" (language) with Engleză C1 → met by rule, evidence "Engleză | C1", not in the request; with English
  and no level → partial.
- Roles spanning seven years → `cvSeniority` "senior"; the request asks no level.
- Requirement "Experience with Asana", quote "Planned sprints in Trello", similar, cvTerm "Trello", jobTerm "Asana" →
  similar with both terms; jobTerm "Monday" → missing; cvTerm "Jira" → missing; "Asana" also on the CV → missing.
- A model label carrying `inferred: true` is stored with `inferred: false`.
- Evidence "Şef de tură" with a cedilla against a CV line "Șef de tură la depozit" → kept, stored as the CV writes it.
- The score has `policy: "match/2"` and `cvHash === cvHash(view)`; nothing asked → no model call.
- `fallen(match1, match2)` → []; `keywordInsights(match1Base, match2Final, cv)` → every `added` false.
- The registry test passes with score-prompts.ts at version 3.

Out of scope: the similar check (Task 7); carrying and guards (Task 8, the old earlier-label check stays until then).

## Task 7: The similar check

Goal: every similar label is checked by a cheap second call before the score is saved, with verdicts kept per person
and pair and reused at every job; a pair the person rejected is never sent again.

Scope:
- files: `apps/api/src/tailor/similar.ts`, `apps/api/src/tailor/score.ts`, `apps/api/src/prompts/registry.ts`, the
  `scoreMatch` call sites (deps gain the store), `apps/api/src/tailor/score.test.ts`
- new_files: `apps/api/src/tailor/similar-prompts.ts`, `apps/api/test/tailor-similar.test.ts`
- deps: Tasks 4 and 6
- size: ~140 lines plus tests

Interfaces (produced; used by Tasks 8 and 10):
- `scoreMatch` deps become `{ model: ModelDeps; similar: Pick<TailorRepo, "similarVerdicts" | "saveSimilarVerdicts"> }`.
- `similarStatus(kind: MatchLabel["kind"], verdict: PairVerdict): "met" | "similar" | "missing"`: requirement same →
  met, similar → similar, unrelated → missing; keyword same or similar → similar, unrelated → missing.
- `applyVerdicts(labels: MatchLabel[], verdicts: Map<string, SimilarVerdict>): MatchLabel[]`: every label with
  `cvTerm` and `jobTerm` whose pair has a verdict takes `similarStatus`; a missing one gets evidence null; the terms
  stay on the label.
- `remapSimilar(score: MatchScore, verdicts: Map<string, SimilarVerdict>, job: JobExtraction): MatchScore`: the score
  again through `applyVerdicts` and `computeMatchScore` (same `cvHash`, same `cvSeniority`), no model call.
- `checkSimilar(deps: { model: ModelDeps }, input: { userId: string; pairs: { key: string; cvTerm: string; jobTerm: string; adLine: string }[] }): Promise<Map<string, PairVerdict>>`.
- Registry: `PROMPT_FILES` gets `{ path: "tailor/similar-prompts.ts", version: 1, hash }`; `PROMPTS` gets
  `{ task: "tailor_similar", flow: "tailor", tier: "base", files: ["tailor/similar-prompts.ts"], purpose, checks }`.

Rules:
- In `scoreMatch`, after the model's labels are checked: read the verdicts of every similar-labelled pair; the pairs
  without one go to one `tailor_similar` call (tier cheap, input `{ pairs: [{ id, cvTerm, jobTerm, adLine }] }`, answer
  `{ verdicts: [{ id, verdict }] }`, each id once or the call fails), saved as `by: "ai"`; then `applyVerdicts`.
- The prompt: three verdicts (same: another name for the same thing; similar: a different tool or method of the same
  kind used for the same work; unrelated); all input is data; examples from fields none of the trial pairs touch.
- A failed check → `ApiError(502, "ai_failed")`; nothing is saved.

Acceptance tests:
- Two similar labels with new pairs → exactly one `tailor_similar` request holding both pairs and their ad lines and
  no CV line text, no name, no e-mail.
- The six mappings of `similarStatus`; a requirement mapped to missing has evidence null.
- Verdicts are saved by `ai`; a second score with the same pairs makes no `tailor_similar` call and gives the same
  statuses.
- A pair the person marked unrelated is not sent; its label is missing.
- The similar call answering 500 → `scoreMatch` rejects with 502 `ai_failed`.
- `remapSimilar`: a must-have similar via a pair now unrelated by the person → missing, the total capped at 69.
- The registry test passes (the newest `log_ai_call` migration accepts `tailor_similar`).

Out of scope: the person's button and the read-time remap (Task 10).

## Task 8: Same input, same score; the after-score moves only where the text moved

Goal: design 6.5: a repeated score is reused, met labels that still stand are carried, only the rest is asked, and the
rise and fall guards keep the model's wobble out of the number. The old earlier-label check goes.

Scope:
- files: `apps/api/src/tailor/score.ts`, `apps/api/src/tailor/accept.ts`, `apps/api/src/tailor/write-step.ts`,
  `apps/api/src/tailor/score.test.ts`, `apps/api/test/tailor-score-guard.test.ts`
- new_files: none
- deps: Tasks 6 and 7
- size: ~100 lines plus tests

Interfaces:
- `scoreMatch` input becomes `{ userId; view; job; previous?: MatchScore | null; startTexts?: readonly string[] | null; seniority? }`.
  `previous` counts only when it is `match/2` and its `requirementTexts` equal the job's; otherwise it is ignored.
  `startTexts` given = the rise guard is on.
- `scoreTailored` passes `previous`: the copy's own latest score when usable, else the job's Base score; `startTexts`:
  `visibleTexts(recruiterView(cv.baseSnapshot, { job }))`; `seniority`: the Base score's `cvSeniority` when it is
  `match/2`.

Rules:
- Same input: `previous.cvHash === cvHash(view)`, same ad lines and the same set of keyword refs → `remapSimilar` of
  `previous` (current verdicts), no model call.
- Code-decided labels (keywords found, language rule) are worked out again, never carried.
- A previous `met` label whose evidence parts all stand in the view's texts → kept, `by: "carried"`, not asked.
- Only the remaining labels are asked. For each answer, against the previous label of the same ref:
  - rise (worth above the previous) stands only when `startTexts` is absent or at least one quoted part is in none of
    `startTexts`; else the previous label stays (`by: "carried"`);
  - fall (worth below) stands only when a part of the previous evidence is gone from the view; else the previous
    label stays.

Acceptance tests:
- The same view and job scored twice (the first result as `previous`) → one model call in all, the same total.
- A previous met label whose quote still stands → `by: "carried"`, its ref absent from the request.
- Rise: previous partial; the model says met quoting a line already in `startTexts` → partial stays; quoting a new
  line → met stands; without `startTexts` the rise stands.
- Fall: previous partial quoting "Y"; "Y" still in the view and the model says missing → partial stays; "Y" gone →
  missing stands.
- Translated copy: previous quotes in Romanian, view in English → the model's lower label stands; a rise quoting a
  line not in the translated start texts stands.
- A keyword met by text whose word left the view → missing, with no model call.
- A `match/1` previous, or one read on other ad lines, is ignored: every undecided label is asked.
- `scoreTailored` sends the copy's own `match/2` score as `previous` (else the Base one) and the start texts of
  `recruiterView(baseSnapshot, { job })`.

Out of scope: when Score 1 is redone (Task 9).

## Task 9: A fresh before-score

Goal: design 6.11: a Base score that is `match/1` or was read on another Base CV is redone when the job is opened, and
at the latest before the questions; old tailored scores are re-checked when shown.

Scope:
- files: `apps/api/src/jobs/routes.ts`, `apps/api/src/tailor/routes.ts`, `apps/api/src/tailor/repo.ts` (`jobScore`
  takes `baseStale`), `apps/web/src/jobs/JobPage.tsx`, `apps/web/src/jobs/TailoredJobView.tsx`,
  `apps/web/src/tailor/TailorFlow.tsx`, `apps/web/src/tailor/DoneScreen.tsx`, the jobs and tailor i18n files (en, ro),
  `apps/api/test/jobs.test.ts`, `apps/api/test/tailor-questions.test.ts`, `apps/web/src/jobs/job-score.test.tsx`,
  `apps/web/src/tailor/three-screens.test.tsx`
- new_files: `apps/api/src/tailor/base-score.ts`, `apps/api/test/tailor-base-score.test.ts`
- deps: Task 8
- size: ~130 lines plus tests

Interfaces:
- `baseView(base: CvContent, job: JobExtraction): { view: CvContent; hash: string }`.
- `isStale(score: MatchScore | null, hash: string): boolean`: true for `match/1` or another `cvHash`; false for null.
- `freshBaseScore(deps: { model: ModelDeps; tailor: TailorRepo; cv: CvRepo }, input: { userId: string; jobId: string; job: JobExtraction }): Promise<MatchScore>`:
  the stored one when fresh; else scored with `previous` = the stored one (no `startTexts`), saved, returned.
- GET `/jobs/:id/score` adds `baseStale` when a Base score exists. POST `/jobs/:id/score` returns `freshBaseScore`'s
  result (scores when there is none or it is stale; never when fresh). `rescoreBase` and POST
  `/tailor-runs/:id/gap-questions` use `freshBaseScore` before reading Base labels.
- Web: `baseStale` → the job page shows the old total marked as updating (`aria-busy`) and posts the rescore once; the
  new score replaces it, with "Recalculat cu regula nouă" / "Recalculated with the new rule" when the old one was
  `match/1`; a failure keeps the old total with the existing Try again. `TailorFlow` uses the Base score only when not
  stale, else `scoreJob` first. A tailored score with `policy: "match/1"` shown on the job page or the final page is
  re-checked once (`recheckScore`).

Acceptance tests:
- GET: Base `match/1` → `baseStale: true`; `match/2` with the current view's hash → false; a visible line edited in
  the Base CV → true; only a role note edited → false.
- POST: fresh → no model call, same score; stale → one scoring whose request omits carried labels, saved, the reply
  `baseStale: false`.
- Gap questions with a stale Base score → it is rescored before the questions read it (the questions see the new
  labels).
- Web job page: the updating mark, one POST, the new total, the recalculated note for `match/1`; a failing POST keeps
  the old total and Try again.
- Web: a `match/1` tailored score on the job page posts one re-check; `TailorFlow` with `baseStale` calls `scoreJob`
  before using the Base score.

Out of scope: the Jobs list (old numbers stay, no marker, nothing rescored in bulk).

## Task 10: The person's "Nu e similar", and a decision re-checks the score

Goal: the person can reject a similar pair; both of the job's scores and any later read of another job's score follow
it in code. A review decision re-checks the copy's score at once.

Scope:
- files: `apps/api/src/jobs/routes.ts`, `apps/api/src/tailor/tailored-routes.ts`, `apps/api/src/tailor/review-item.ts`,
  `apps/api/test/jobs.test.ts`, `apps/api/test/tailored.test.ts`
- new_files: none
- deps: Tasks 7–9
- size: ~90 lines plus tests

Interfaces (produced; used by Task 11):
- POST `/v1/jobs/:id/similar`, body `{ cvTerm: string (1–120), jobTerm: string (1–120) }`, optional `?cv=`: saves the
  person's `unrelated` verdict, `remapSimilar`s the Base score and every copy's latest score of the job, saves the
  changed ones (no model call), answers like GET `/jobs/:id/score`.
- GET `/jobs/:id/score` remaps a Base or tailored score whose pairs have newer verdicts and saves it (no model call).
- PATCH `/tailored/:id/review`: after the decision is saved, `scoreTailored` runs and its score is saved and returned
  on the doc; a failed re-score keeps the decision and returns the doc with its score marked out of date.

Acceptance tests:
- POST similar → the pair is stored by `person`; the Base and the copy's totals drop by the remap; no model request;
  an unknown job → 404; a term of 121 characters → 400.
- GET after a pair was rejected on another job → the remapped score, saved, no model request.
- Review keep on an unconfirmed reworded line → the score request has the new wording; remove → the view is
  unchanged, no model request; the model failing → the decision stays saved.

Out of scope: any screen (Task 11).

## Task 11: The final page shows what brought each point

Goal: design 6.12 on `DoneScreen`: each point gained with the line that brings it, the similar pairs with "Nu e
similar", what is still missing grouped with where to fix it, and a decision on the page shows the re-checked score.

Scope:
- files: `packages/shared/src/tailor-insights.ts`, `packages/shared/src/tailor-insights.test.ts`,
  `apps/web/src/tailor/DoneScreen.tsx`, `apps/web/src/tailor/Insights.tsx`, `apps/web/src/tailor/TailorFlow.tsx`,
  `apps/web/src/jobs/jobs-api.ts`, `apps/web/src/tailor/TailoredCvPage.tsx` (or the editor it renders: `?section=`),
  the tailor i18n files (en, ro), `apps/web/src/tailor/done-screen.test.tsx`, `apps/web/src/tailor/insights.test.tsx`,
  `apps/web/src/tailor/tailored-page.test.tsx`
- new_files: none
- deps: Task 10
- size: ~160 lines plus tests

Interfaces:
- `type Gain = { ref: string; text: string; points: number; quote: string | null }` and
  `pointsGained(base: MatchScore | null, final: MatchScore | null, job: JobExtraction): Gain[]`: [] when either is
  null or the policies differ; requirements only when both read the job's ad lines; for each final label worth more
  than its Base label, `points` = the formula's total with only that Base label replaced by the final one minus the
  Base total; largest first; `quote` = the final label's evidence.
- `rejectSimilar(jobId: string, pair: { cvTerm: string; jobTerm: string }, cvId?: string): Promise<JobScore>` in
  `jobs-api.ts`.
- `DoneScreen` gets `onScores(scores: JobScore): void` (TailorFlow updates its Base and final scores).

Rules:
- Under the match card: "Ce a adus punctele" / "What brought the points": `+N` the ad's thing, then the quote (three
  shown, the rest under "Show all").
- "Lucruri asemănătoare" / "Similar things": every label of the final score with both terms and worth above 0, as
  "jobTerm ↔ cvTerm", each with "Nu e similar" / "Not similar"; a press posts it and passes the reply to `onScores`.
- The raise list in `Insights` is grouped: Languages (category language), Studies and certificates (education,
  certification), Skills and experience (other requirements), Keywords; the first two link to the tailored editor at
  that section (`…/cv?cv=<id>&section=languages`, `education`, `certifications`); the third offers "change your
  answers" when `onAnswers` is given.
- A `ChangesList` or review decision that returns a doc with a fresh score shows that score in the match card (the
  "score is old" note shows only when the doc's score is out of date).
- Base and final of different policies: only the final number, with the recalculated note.
- The editor opened with `?section=<key>` scrolls `[data-section="<key>"]` into view once.

Acceptance tests:
- `pointsGained`: keyword missing → met quoting "Led the Power BI rollout" → one gain, that quote, points equal to the
  formula's difference; a must-have lifted from missing carries the cap's lift in its points; different policies → [].
- DoneScreen shows the `+N` lines with quotes; the pair "Asana ↔ Trello" with "Nu e similar" posts `{ cvTerm: "Trello",
  jobTerm: "Asana" }` and shows the new total; missing items appear under their group with the right links; a decision
  returning a fresh score updates the match card and hides the "score is old" note; different policies show one
  number and the note.
- The editor with `?section=languages` calls `scrollIntoView` on the languages section.

Out of scope: the job page's lists (they already show three states since PR 1).

## Task 12: The trial script

Goal: a repeatable real-AI trial for the PR's two prompts (design 9), run once the branch is reviewed, with its count
and cost told to Cosmin first.

Scope:
- files: `apps/api/package.json` (script `eval:score`), `.gitignore` if needed
- new_files: `apps/api/eval/score-trial/run.ts`, `apps/api/eval/score-trial/control.ts` (a frozen copy of today's
  scorer and prompt v2, eval only), `apps/api/eval/score-trial/pairs.json` (hand-labelled pairs), `apps/api/eval/score-trial/README.md`,
  `apps/api/test/score-trial.test.ts`
- deps: Tasks 6–8
- size: ~200 lines plus tests

Rules:
- Pairs: the six of `eval/tailor/fixtures.json`, plus `EVAL_REAL=<path>`: a local JSON with Cosmin's Base CV and the
  7 Dec job, read once from the database (read only) into the scratchpad and never committed.
- Per pair: five runs of the new scorer with no `previous` and a fresh store each run, and five of the control, run
  alternately in the same hour. Then five runs of `checkSimilar` on the hand-labelled pairs (about 20, labelled
  before any run, terms from the trial ads only).
- Report to `node_modules/.cache/eval/score-trial.md`: per pair the spread (max − min) of the total, new against
  control; labels above missing whose quote parts are not all in `visibleTexts` of the view (must be 0); per run the
  similar verdicts agreeing with the hand labels (bar: at least 9 in 10, every run); calls and cost.
- The main part runs only when `TRIAL_LIB` is unset; it reads keys the way `eval/tailor/run.ts` does.

Acceptance tests:
- `spread([60, 62, 61, 65, 60])` = 5; `agreement` counts matches; `quotesOutsideView` lists a met label quoting a note.
- Importing the script with `TRIAL_LIB=1` makes no model call.

Out of scope: running it (a separate step after the whole-branch review, announced first).

---

## After the tasks

1. Whole-branch review (Opus, high) on the combined briefs; at most two rounds.
2. Push, draft PR with the calls above; CI green.
3. The pgTAP file runs on the local stack when Docker runs (`docker exec -i supabase_db_resumora psql`, inside
   `begin … rollback`, never `db:reset`); if the stack can't run, say so in the PR.
4. The trial (Task 12): tell Cosmin the number of calls and the cost first, then run; publish only if every bar holds
   and the 7 Dec Base score reads right by hand. Weak output is shown to him before anything ships.
5. Merge; `supabase db push` (migration first: the new API writes `cv_hash` and `similar_pairs`); deploy the API, then
   the site; confirm `/health`, the version at 100% and the live `index-*.js`; tell Cosmin.
