# Tailoring, PR 3 of 3: questions from code, kept answers, keyword rules — implementation plan

> Built with the resumora `claude-build` skill (owner's rule): one task at a time, test-first, a fresh review agent per
> task, then a whole-branch review. Progress goes to `docs/plans/tailoring-2026-12-09-pr3.progress.md`.

**Goal:** The questions before tailoring are chosen and ordered by code from the Base score (up to 20 new ones, the
most valuable first), an answer is kept once and reused at every job, a "Yes" always leaves a trace on the job's CV,
the keyword list holds only what a recruiter would search for, and the questions are ready when the person starts.

**Architecture:** Code turns the Base score's labels into rows (use, level, holds), joins a keyword to the requirement
that says the same thing, ranks them with the score's own formula and takes the first 20; one `tailor_questions` call
only writes their wording. Answers go into a new owner-only table (`answer_bank`) when the screen is sent and come back
pre-filled under "We already know". When a run finishes, code writes level, certificate and unshown "Yes" answers into
the job's copy before the score. The job page asks the server to prepare the rows in the background
(`question_drafts`); the run copies a draft that still matches.

**Tech stack:** TypeScript, zod 4, Hono (API Worker), Supabase Postgres (migration + pgTAP), React with react-router
and TanStack Query (web), vitest and Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-09-tailoring-score-questions-design.md`, sections 6.6–6.10, with 3, 7, 9, 10,
11. Notes taken while reading the code: `docs/plans/tailoring-2026-12-09-pr3.notes.md`.

## Global constraints

- The score's rule stays `match/2`: no change to its weights, its prompt (`tailor_score`) or the similar check.
- `stripHeader` before every AI call. No name, contact detail or photo reaches an AI; the wording call gets skill
  names from the bank, never an answer's roles.
- No new AI task: `tailor_questions` and `job_keywords` keep their names and tiers, so `log_ai_call` is untouched.
- One new migration file, `supabase/migrations/20261216090000_answer_bank.sql`. Never edit an applied migration, never
  `npm run db:reset`, never `supabase migration down`.
- No secret file is opened (`.env*`, `.dev.vars`). No new npm package.
- A prompt change raises its file's version and hash in `apps/api/src/prompts/registry.ts`. A prompt's examples use no
  word from the trial pairs (`eval/tailor/fixtures.json`, `eval/jobs/cases`), from Cosmin's CV or from his 7 Dec job.
- A failed model call inside a request is `ApiError(502, "ai_failed", …)`.
- Every new string exists in `en-*.ts` and `ro-*.ts`, Romanian with ș and ț (comma below).
- Readers first (spec 7): every new field is optional, and rows and jobs stored before this PR read as they do today.
- The only product limit is the spec's: at most 20 new rows. Technical bounds are listed under the calls below.
- Lint, typecheck and `npm test` pass before every push.

## Review focus

Failure modes the spec implies that no single task's main tests exercise, each pinned by a test in the task named:

1. A browser tab opened before the deploy shows a level or certificate row as a tick-the-roles row and sends "Yes" with
   roles: nothing is kept in the bank, nothing reaches the writers and nothing is added to the copy. Tasks 4 and 7.
2. Tailoring starts while the background preparation is still running, after it failed, or after the CV, the ad or the
   app's language changed: the flow waits for the request that is running, builds the rows live when no draft matches,
   and a failure shows the error with "Try again", never an empty screen. Tasks 8 and 10.
3. A kept "Yes" whose roles are gone (roles deleted, or the Base CV replaced): with every role gone the row is asked
   again as new; with some gone it comes pre-filled with the roles that remain, never with an id the CV lacks. Task 5.
4. The person removes a skill the answers added, then the run is finished again, or a role is tailored again and the
   same "Yes" is sent once more: the skill is not put back. A restart (the copy starts over) adds it again while the
   answer is still "Yes". Task 7.
5. A copy in another language than the Base CV: the ticks keep the Base CV's role ids, a level answer adds the language
   under its name in the copy's language, and a skill is added with the ad's name. Tasks 7 and 9.

## Calls this plan makes (the design left them open; listed in the PR for Cosmin)

- **Answers change the copy when the run finishes**, in `finishRun` before `settle` and the score, not "before the
  roles are written" (spec 6.9): the writers read the Base CV, never the copy; `prepareRun` translates only a copy that
  still equals its snapshot; `mergeStep` replaces `review.skills` at the skills step; a restart resets the copy. One
  pure function, safe to run twice. Limit: it runs after the two-page fit (a download fits its file again).
- **Answer values, with no schema change.** Level: `value` "A1"…"C2", `via: "option"`, no `use`. Holds yes:
  `value: "Yes"`, no `use`. Any no ("I don't speak it" too): `value: "No"`, `use: "none"`. Every row has `scope: "all"`
  and `section: "experience"`, as today.
- **Level and holds answers never reach a writer**: `passProposals` and the ticked list take only `kind === "skill"`
  rows. Without this a level answer would read as "Yes, in the roles ticked".
- **A known row carries its answer on the question** (`known`, `from`, `prefill`, `bankKey`), not in `run.answers`:
  the flow skips the screen when every question has an answer, and a pre-fill must be seen before it is sent.
- **Rows are chosen in code, then worded.** A requirement's use row that does not come back from the wording call
  fails the call (502, "Try again"), as the scorer does for a requirement; a keyword's row that does not come back
  uses its term as its text. A row found answered after wording (`answeredBy`, or its skill is a bank key) moves to
  "We already know"; its place among the 20 is not refilled.
- **A row carries at most one keyword.** A keyword joins a requirement's row when it is the one keyword of the job
  standing in that line (then the two say the same thing: "Experience with Power BI" and "Power BI"). A line that
  names several keywords is asked through them: each of those keywords' rows stands for the line too and the line
  has no question of its own, so a "Yes" never claims a tool the person did not tick and nothing is asked twice
  (Task 12, after the first trial: until then the line kept a row of its own beside theirs). This narrows the spec's
  grouping (6.7), which made one row of them all.
- **A keyword that is the job's own title is never asked about** (Task 12): the whole title, or, for a keyword of two
  words or more, the role's name the title starts with, up to its first bracket, comma, bar or spaced dash ("Data
  Engineer" in "Data Engineer (m/f/d) - Cluj"). Jobs read before this change keep the title among their keywords
  (design 6.6), and the title is matched through the CV's title (Cosmin's pick E). One word before such a mark stays
  a keyword: it can as well be a tool or a field ("Python (Django) Developer", "Sales - Account Executive").
- **A keyword that is a language's name** ("English") is never a use row: it joins that language's level row, gives a
  level row of its own when the CV lacks the language, and gives no row when the CV lists it.
- **A use row with a keyword has that keyword's term as its `skill`** (set by code); only a row without a keyword gets
  its `skill` from the wording call. The Skills fallback adds that `skill`.
- **Bank keys.** Use: `sameSkill(skill)`. Level: `lang:<folded English name>`. Holds: `cert:<sameSkill(name)>`.
- **A certificate is named by the wording call**, kept only when the name stands in the requirement's line
  (`hasTerm`); without one, the row's joined keyword is the name; without either there is no row (the final page names
  the requirement, as today). The spec's "holds rows need no AI" would put the ad's sentence in the CV's certificates.
- **A level answer never lowers a level the CV shows**: it sets the level when the copy's entry has none readable or a
  lower one, and adds the language when the copy lacks it.
- **Enrichment pre-fill** reads a role's `facts.items` and the answers of its notes without `jobId` that do not start
  with a no. The bank wins over it.
- **One-time import**: with an empty bank, the person's 200 newest earlier runs with answers are read, the newest
  answer per key kept; a stored "something similar" reads as no.
- **A Base score is also worked out again when the job's requirement lines or keywords changed since it was read**
  (before: only when the CV changed). The rows name the job's lines by their place, so a score of other lines would ask
  about the wrong ones. One score call after a job edit.
- **The other form of a keyword is kept only when it stands on the ad's page** as a whole word, at most 4 per keyword.
- **The draft** is written in the app's language (the `x-interface-language` header, as today's questions), is tied to
  the Base score's `cvHash` and a hash of the ad's lines and keywords (`ad_hash`, a column the spec does not name), is
  kept after use, and is matched by the run's first questions call. Its known rows are worked out again from the bank
  and the CV when it is used. The server prepares nothing for a job that already has a tailored CV.
- **Technical bounds**: 120 answers a request (was 12); the 1000 newest bank rows are read; a known row has no limit.
- **Old tabs during the deploy**: an answer of another kind than its row is ignored (review focus 1).
- **Trial bars** (Tasks 11 and 14): the new wording ties or beats today's when its share is at most 3 points lower,
  counted on the questions about labels both wordings asked about (code chooses the new rows, today's prompt chooses
  its own questions); no run loses a requirement's row; no `answeredBy` names a skill that is not the same one. The
  keywords trial gets a same-hour control with today's prompt, and fails a list of more than 20 or fewer than 5
  keywords (the prompt's "8 to 20" is its guide: a short ad has fewer terms worth searching).
- **Not changed**: `askAcross`, the per-role `askQuestions`, the line ranking (`relevance`) and the changes list keep
  reading a keyword's term only; an added level or certificate has no entry in "What changed" (it shows in the gains
  and can be changed through the answers or the editor).

---

## Task 1: Shared: the row's fields, keyword forms, language gaps and names, the points of a row

Goal: The shared package can describe every row PR 3 builds and answer the three questions code needs: which
languages a requirement still asks for, what a language is called on a CV, and what a set of labels is worth.

Scope:
- files: `packages/shared/src/tailor.ts`, `packages/shared/src/jobs.ts`, `packages/shared/src/languages.ts`,
  `packages/shared/src/tailor-insights.ts`, `packages/shared/src/recruiter-view.ts`, `packages/shared/src/index.ts`,
  `packages/shared/src/tailor.test.ts`, `packages/shared/src/jobs.test.ts`, `packages/shared/src/languages.test.ts`,
  `packages/shared/src/tailor-insights.test.ts`, `packages/shared/src/recruiter-view.test.ts`
- new_files: none
- deps: none
- size: ~200 lines plus tests

Interfaces (produced; used by Tasks 2–10):
- `QuestionSchema` gains, all optional: `gaps: string[]` (every label the row stands for, the main one first, equal to
  `gap`), `known: boolean`, `from: "bank" | "enrich"`, `prefill: { value: string; roleIds?: string[] }` ("Yes" with
  the roles, "No", or a level), `group: "technical" | "professional"`, `bankKey: string`, `language: string` (a level
  row's language, its English name).
- `JobExtractionSchema` gains `keywordForms?: Record<string, string[]>` (key: a keyword exactly as in `keywords`, at
  most 80 letters; value: at most 4 forms of at most 80 letters), and `formsOf(job, term): string[]` (the other forms
  of that keyword; `[]` when the job has none).
- `LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const`, `type Level`.
- `languageGaps(text: string, languages: readonly { name: string; level: string }[]): string[]`: the languages the
  text names that the CV does not show at the level asked (no entry, a lower level, or a level that cannot be read),
  as English names in the text's order. Empty when the text names no language or the CV shows each one.
- `languageName(english: string, locale: Locale): string | null`: the name a CV in that language writes ("English",
  "ro" → "Engleză"), for the 31 languages `languagesIn` knows in the 6 locales, with their diacritics.
- `languageOf(text: string): string | null`: the English name when the whole text is one language's name in any of
  the 6 locales, letter case and accents aside ("engleză" → "English"); null for anything longer.
- `raisedBy(score: MatchScore, job: JobExtraction, refs: readonly string[]): number`: what the total gains when every
  label in `refs` is fully shown at once, by the score's formula (the cap included).
- `adHash(job: Pick<JobExtraction, "requirements" | "keywords" | "keywordForms">): string`: 16 hex characters over each
  requirement's text, kind and category, the keywords and their forms.

Rules:
- `languageGaps` reads each language as `languageVerdict` does (same clause levels, same "or" between languages): a
  requirement the rule calls met gives no gap; for "A or B" with neither met, both are gaps.
- `raisedBy` follows `raiseSteps`: a requirement label counts only while the score read the job's lines as they are; a
  ref the score lacks adds nothing; a label already fully shown adds nothing.
- `QuestionSchema` and `JobExtractionSchema` stay non-strict; nothing new is required.

Acceptance tests:
- `languages.test.ts`: for each of the 31 languages and 6 locales, `languagesIn(languageName(name, locale)!)` equals
  `[name]`; `languageName("Klingon", "ro")` is null; `languageOf("Limba engleză")` is null and `languageOf("ENGLEZA")`
  is "English"; `languageGaps("Fluent English (C1) and German", [{ name: "English", level: "B2" }])` is
  `["English", "German"]`; with English at C1 it is `["German"]`; `languageGaps("English or German", [])` is both and
  with German listed it is `[]`; a CV entry "Engleză — avansat" (no level read) against "English B2" is a gap;
  `languageGaps("Team player", [])` is `[]`.
- `tailor-insights.test.ts`: `raisedBy(score, job, [step.ref])` equals `step.points` for every step of `raiseSteps`;
  for a must-have that caps the score, its ref alone gives the cap's lift; two refs give at least the larger of the
  two alone; an unknown ref gives 0; with `requirementTexts` changed, a requirement ref gives 0 and a keyword ref its
  points.
- `tailor.test.ts`: a question with every new field parses and keeps them; a question stored today parses unchanged;
  a run with `kind: "level"` and `kind: "holds"` rows parses.
- `jobs.test.ts`: a job with `keywordForms` parses and keeps it; a job without parses; a form of 81 letters is
  refused; `formsOf(job, "BI")` gives its forms and `[]` for an unknown term.
- `recruiter-view.test.ts`: `adHash` is the same for the same lines and keywords, and changes when a line's text, kind
  or category, a keyword, or a form changes; it does not read the job's title or summary.

Out of scope: any use of these in the API or the web.

## Task 2: Keywords a recruiter would search for, with their other form; a score follows a job edit

Goal: `job_keywords` lists tools, methods, standards, certifications, hard skills and domain terms, never the job's
title, a team or a company; two forms of one term are one keyword; the score counts either form; and a Base score is
worked out again when the job's lines or keywords were edited.

Scope:
- files: `apps/api/src/jobs/prompts.ts`, `apps/api/src/jobs/process.ts`, `apps/api/src/tailor/score.ts`,
  `apps/api/src/tailor/base-score.ts`, `apps/api/src/jobs/routes.ts`, `apps/api/src/prompts/registry.ts`,
  `apps/api/eval/keywords/run.eval.ts`, `apps/api/test/jobs-process.test.ts`, `apps/api/test/jobs.test.ts`,
  `apps/api/test/tailor-base-score.test.ts`, `apps/api/src/tailor/score.test.ts`
- new_files: `apps/api/eval/keywords/control.ts`, `apps/api/test/keywords-trial.test.ts`
- deps: Task 1
- size: ~190 lines plus tests

Interfaces (produced; used by Tasks 5, 6, 8):
- The model's reply: `{ keywords: [{ term: string; also: string[] }] }` (at most 30 entries, a term of at most 80
  letters). The job keeps at most 4 forms of at most 80 letters for a keyword.
- `processJob` returns `keywords` as today and `keywordForms` when at least one keyword has a form.
- `readsJob(score: MatchScore, job: JobExtraction): boolean` (score.ts): the score is `match/2`, read the job's
  requirement lines as they are, and its keyword labels are the job's keywords (letter case aside, each once).
- `isStale(score, hash, job)` (base-score.ts): also true when `readsJob` is false.

Rules:
- Prompt: the role's own name is no longer asked for; never the job's title, a team's or department's name, or a
  company's name. `term` is copied as the page writes it (1 to 4 words, as today). `also` holds the other form the page
  itself uses for the same term (its short form beside its long one), copied exactly, and is empty when the page uses
  one form; the two forms are never two keywords. `JOB_PROMPT_VERSION` becomes `job.v6`.
- Code: blanks and repeats are dropped and the model's order kept, as today. An entry whose term repeats an earlier
  term or form is dropped. A form is kept only when it is not blank, differs from its term, repeats no kept term or
  form, and stands on the page as a whole word (`hasTerm(work.rawText, form)`). Two failed tries still save the job
  without keywords. "Repeats" and "differs" are read as for terms today: letter case and spacing aside.
- `splitByCode` looks for `[term, ...formsOf(job, term)]`; the label keeps the ref `k:<term>` and quotes the form
  found. Nothing else in the score changes.
- `freshBaseScore` and the job's score routes pass the job to `isStale`. A score just worked out for a job is never
  stale for that job (a job with a blank keyword and two keywords differing only in letter case included). A line whose
  kind or category alone was edited is still the line the score read: not stale.
- `eval/keywords`: the reply is parsed in its new shape. New checks, in code: no keyword equals the job's title or
  company; every form stands on the page. `control.ts` holds today's prompt and reply shape, frozen from `abf8400a`,
  and is run once per case in the same run; the report puts the two lists side by side with the title and company
  hits of each. The run fails when the new list has such a hit or leaves the 8 to 20 range (since Task 14: when it
  has more than 20 keywords or fewer than 5).

Rulings made while building (16 Dec):
- The keyword tests stand in `jobs-process.test.ts`, where `processJob` is tested; `test/process.test.ts` is the CV
  import's file and is not touched. The routes' staleness after a job edit is tested in `test/jobs.test.ts`, where the
  score routes are tested.
- The trial's control and its title-or-company check (`nameHits`) get a unit test with no provider,
  `test/keywords-trial.test.ts`: a verdict a trial computes in code is tested before the trial is paid for.
- The reply's `also` is read leniently (any number of forms, of any length) and code keeps the first four that hold,
  each of at most 80 letters: one long list does not fail the whole keyword call and cost the job its keywords.
- The keyword call's output limit goes from 800 to 1200 tokens: each keyword is now an object with its forms.
- The prompt's examples changed with it. "process mapping" and "SOP" went: the first stands in Cosmin's job and CV, the
  second is the short form of a keyword of that job. In their place "demand forecasting" and "ISO 9001", and for the
  other form "CRM" beside "customer relationship management": none of them stands in the trial ads, the trial pairs,
  his CV or his job (checked by search on 16 Dec).
- The page's title is no longer named as a source of keywords ("its requirements and duties"): with the title named
  as a source and forbidden as a keyword, the instruction would pull both ways.

Acceptance tests:
- `jobs-process.test.ts`: `{ term: "BI", also: ["Business Intelligence"] }` on a page that writes both gives
  `keywords: ["BI"]` and `keywordForms: { BI: ["Business Intelligence"] }`; a form the page lacks is dropped; a later
  entry "Business Intelligence" is dropped; a form equal to its term is dropped; with no form at all `keywordForms` is
  absent; both tries failing saves the job without keywords.
- `jobs-process.test.ts`: `JOB_PROMPT_VERSION` is `job.v6`; the prompt asks for no job title, team or company name.
- `jobs.test.ts`: after a requirement line is edited, GET `/:id/score` says `baseStale` and POST works the score out
  on the job as it is; GET says `baseStale` once the job's keywords are not the ones the score labels.
- `keywords-trial.test.ts`: the control sends its own prompt and cleans its list as the live code did; `nameHits`
  names a keyword equal to the title or the company (letter case, accents and spacing aside) and no other.
- `score.test.ts`: a CV that writes only "Business Intelligence" meets `k:BI` by code, quoting it, and the keyword is
  not sent to the model; without the form it is asked as today.
- `tailor-base-score.test.ts`: a fresh score whose `requirementTexts` differ from the job's lines is stale and is
  worked out again; one whose keyword labels are not the job's keywords is stale; a score just made for the job is not
  (blank and repeated keywords included).
- `prompt-registry.test.ts` passes with `jobs/prompts.ts` at version 3 and its new hash.

Out of scope: running the keywords trial (after the whole-branch review, announced first); `relevance`,
`keywordsGained` and `keywordInsights` (they keep reading the term).

## Task 3: Tables and stores for the answer bank and the question drafts

Goal: Two owner-only tables exist, with stores in the Supabase and the memory repo, and the bank is part of the
account export.

Scope:
- files: `apps/api/src/tailor/repo.ts`, `apps/api/src/tailor/supabase-repo.ts`, `apps/api/src/tailor/memory-repo.ts`,
  `apps/api/src/account/repo.ts`, `apps/api/test/account.test.ts`
- new_files: `supabase/migrations/20261216090000_answer_bank.sql`, `supabase/tests/database/answer_bank.test.sql`,
  `apps/api/src/tailor/answer-bank.ts`, `apps/api/test/answer-bank-store.test.ts`
- deps: Task 1
- size: ~250 lines plus tests

Interfaces (produced; used by Tasks 4–8):
- `answer-bank.ts`: `type BankRow = { key: string; kind: "use" | "level" | "holds"; name: string;
  answer: "yes" | "no" | Level; roleIds: string[]; jobId: string | null; updatedAt: string }`,
  `type BankSave = Omit<BankRow, "updatedAt">`,
  `type QuestionDraft = { cvHash: string; adHash: string; language: Locale; rows: Question[]; updatedAt: string }`,
  `type AnsweredRun = { jobId: string; questions: Question[]; answers: Answer[]; updatedAt: string }`.
- `TailorRepo` gains `bankRows(): Promise<BankRow[]>` (newest first, at most 1000),
  `saveBankRows(rows: readonly BankSave[]): Promise<void>` (one row per key: a key the person has is replaced; a key
  named twice in one call keeps its last row), `questionDraft(jobId): Promise<QuestionDraft | null>`,
  `saveQuestionDraft(jobId, draft: Omit<QuestionDraft, "updatedAt">): Promise<void>` (one draft per job, replaced),
  `answeredRuns(): Promise<AnsweredRun[]>` (the person's runs that have answers, newest first, at most 200).

Rules:
- `answer_bank`: `id uuid` primary key, `user_id uuid not null default auth.uid()` referencing `auth.users` on delete
  cascade, `key text` (1 to 200 letters), `kind text` in ('use', 'level', 'holds'), `name text` (1 to 200 letters),
  `answer text`, `role_ids jsonb not null default '[]'` (an array), `job_id uuid` referencing `public.jobs` on delete
  set null, `updated_at timestamptz not null default now()`, `unique (user_id, key)`, an index on `job_id`. One check
  ties the answer to the kind: 'no' for any kind, 'yes' for use and holds, 'A1'…'C2' for level.
- `question_drafts`: `id`, `user_id` as above, `job_id uuid not null` referencing `public.jobs` on delete cascade,
  `cv_hash text` and `ad_hash text` (at most 64 letters each), `language text` in the six locales, `rows jsonb` (an
  array), `updated_at`, `unique (user_id, job_id)`, an index on `job_id`.
- Both: row level security on; `revoke all … from anon, authenticated`, then `grant select, insert, update, delete …
  to authenticated`; four policies each, as `similar_pairs` has them (`user_id = auth.uid()`), and on insert and
  update the job named must be the person's own (as `tailored_cvs` checks it; a bank row may name no job).
- The Supabase stores go through the person's own client, so the policies apply; the queue's service-key repo gets
  none of them. A draft whose rows no longer parse reads as none; a run whose questions or answers do not parse is
  left out of `answeredRuns`.
- `USER_TABLES` gains `answer_bank` after `similar_pairs`. `question_drafts` is not exported: the app rebuilds it.
- Auth, RLS and migration changes are listed for the owner in the progress block.

Acceptance tests:
- `answer_bank.test.sql` (pgTAP, two users, as `match_v2.test.sql`): the owner inserts, reads, updates and deletes in
  both tables; the other user reads nothing and changes nothing; `anon` is refused (42501); a second row with the same
  key, and a second draft for the same job, are refused (23505); a wrong kind, a level for a use row, 'yes' for a
  level row, `role_ids` that is no array, a wrong language and `rows` that is no array are refused (23514); a row
  naming the other user's job is refused in both tables (42501); deleting a job leaves its bank rows with no job and
  removes its draft; deleting the user removes both.
- `answer-bank-store.test.ts`, the same cases on the memory repo and on the Supabase repo behind a stand-in PostgREST
  (as `similar-store.test.ts` does): rows come back newest first; saving a key again replaces its answer, name and
  roles; a key named twice in one call keeps its last row, in one request; two users never see each other's rows or
  drafts; a draft is replaced per job; a draft whose rows do not parse reads as none; `answeredRuns` leaves out runs
  without answers and other users' runs, and asks for no proposals.
- `account.test.ts`: `USER_TABLES` contains `answer_bank` and not `question_drafts`.

Out of scope: who reads or writes the stores (Tasks 4–8). Applying the migration to production (after the merge).

## Task 4: The answer bank's rules: keys, what an answer keeps, the first import, saving on send

Goal: Sending the questions screen keeps each answer once under a stable key, and a person with an empty bank gets
the answers of their earlier runs.

Scope:
- files: `apps/api/src/tailor/answer-bank.ts`, `apps/api/src/tailor/questions.ts`, `apps/api/src/tailor/routes.ts`,
  `apps/api/test/tailor-questions.test.ts`
- new_files: `apps/api/test/answer-bank.test.ts`
- deps: Tasks 1, 3
- size: ~130 lines plus tests

Interfaces (produced; used by Tasks 5–8):
- `skillKey(name: string): string`, `languageKey(english: string): string`, `certificateKey(name: string): string`.
- `bankKeyOf(question: Question): string | null`: the row's `bankKey`; for a use row stored before the bank, its
  skill's key; null for a row the bank does not keep.
- `bankAnswer(question: Question, answer: Answer): { answer: BankRow["answer"]; roleIds: string[] } | null`.
- `bankRowsOf(run: Pick<TailorRun, "jobId" | "questions">, answers: readonly Answer[]): BankSave[]`.
- `loadBank(tailor: Pick<TailorRepo, "bankRows" | "saveBankRows" | "answeredRuns">): Promise<BankRow[]>`.
- `MAX_ANSWERS = 120` (routes.ts).

Rules:
- `bankAnswer`, for a row with `scope: "all"`; anything else is null. A skip or an empty value is null. Use row
  (`kind: "skill"`): `use: "used"` with at least one role is yes with those roles; `use: "none"` or `"similar"` is no;
  anything else null. Level row: `use: "none"` is no; a value in `LEVELS` with no `use` is that level; anything else
  null. Holds row: `use: "none"` is no; `value: "Yes"` with no `use` is yes; anything else null.
- `bankRowsOf`: one row per answer that keeps something and has a key; `name` is the row's `skill` (use, holds) or
  `language` (level); `jobId` is the run's job; the last answer of a key wins.
- `saveAnswers` saves the bank rows after the run's answers. The notes it writes today are unchanged.
- `loadBank`: the stored rows. When there are none, `bankRowsOf` over each earlier run, newest first, the first row
  seen per key kept, saved, then read back. With no earlier answers the bank stays empty.
- The answers route accepts up to `MAX_ANSWERS`.

Acceptance tests:
- `answer-bank.test.ts`: each line of the `bankAnswer` rules, the old-tab cases among them (a level row answered
  "Yes" with roles, a holds row answered with `use: "used"`: null); `skillKey("Power-BI")` equals `skillKey("power bi")`;
  `languageKey("English")` is `lang:english`; `bankKeyOf` of a use row stored before the bank is its skill's key;
  `loadBank` with an empty bank and two earlier runs answering the same skill keeps the newer answer, saves it and
  returns it; a second call imports nothing; a stored "similar" comes in as no.
- `tailor-questions.test.ts`: sending Yes with two roles, No, a level and a skipped row keeps three bank rows and no
  row for the skip; sending a changed answer for the same key replaces it; 120 answers are accepted and 121 refused;
  an answer to an unknown question is still 400.

Rulings made while building (16 Dec):
- The key of a tool or skill is `skillKey`, not `useKey` as first planned: the project's lint reads every function
  whose name starts with `use` as a React hook, in the API too.
- `bankKeyOf` is null for every row that is not asked for all roles (`scope: "all"`), whatever else it carries.
- `bankRowsOf` leaves out a row with nothing to name it (no `skill`; a level row without its `language`) and a row
  the table would refuse (`bankRowFits`: a key or a name over 200 letters), so the other rows are still kept. The
  roles of a yes are kept once each.
- `saveAnswers` calls `loadBank` before it keeps its first row, and only when the request keeps something: an empty
  bank takes in the earlier runs' answers first. Without that, a person who sends answers before any rows are built
  (a run that was open at the deploy) would never get them, because the bank is no longer empty afterwards.

Out of scope: reading the bank when rows are built (Task 5); the copy (Task 7).

## Task 5: The rows, built in code: kinds, joins, what is already known, order, the 20

Goal: From the Base score, the job, the CV and the bank, code decides every row: its kind, the labels it stands for,
whether its answer is already known, and its place; at most 20 new rows.

Scope:
- files: `apps/api/src/tailor/section-pass.ts` (export `NEGATIVE` only)
- new_files: `apps/api/src/tailor/question-rows.ts`, `apps/api/test/question-rows.test.ts`
- deps: Tasks 1, 3, 4
- size: ~230 lines plus tests

Interfaces (produced; used by Tasks 6, 8):
- `MAX_NEW_ROWS = 20`.
- `type RowDraft = { kind: "skill" | "level" | "holds"; gaps: string[]; requirement?: { ref: string; text: string;
  kind: "must" | "nice"; category: string }; term?: string; language?: string; must: boolean; points: number;
  place: number; bankKey?: string; known?: { from: "bank" | "enrich"; value: string; roleIds?: string[] } }`.
- `rowCandidates(input: { score: MatchScore; labels: readonly MatchLabel[]; job: JobExtraction; cv: CvContent;
  bank: readonly BankRow[]; asked?: ReadonlySet<string> }): RowDraft[]` (`score`: the score the points are counted
  on; `labels`: the labels to ask about; `cv`: header stripped).
- `pickRows(rows: readonly RowDraft[], max?: number): { fresh: RowDraft[]; known: RowDraft[] }`.
- `knownUse(bank: readonly BankRow[], key: string, cv: CvContent): RowDraft["known"] | undefined`.
- `enrichedRoles(cv: CvContent, terms: readonly string[]): string[]`.

Rules:
- A label is asked about when it is in `labels`, not in `asked`, and not fully shown (`labelWorth(label) < 1`). A
  requirement label counts only while `readsJob(score, job)`; a keyword label only for a keyword the job still has.
- Kinds. A keyword whose whole term is a language's name (`languageOf`): no row when `languageGaps(term, cv.languages)`
  is empty, else a level row for that language. Any other keyword: a use row. A requirement of category `skill`,
  `experience` or `other`: a use row. `language`: one level row per language in `languageGaps(text, cv.languages)`,
  none when it names no language. `certification`: a holds row. `education`: none.
- Level rows of one language are one row; its `gaps` hold the requirement refs in the ad's order, then the keywords.
- A keyword's use row joins a requirement's use or holds row when the keyword (its term or a form) stands in that
  requirement's line as a whole word and no other keyword of the job does (met ones count); the first such
  requirement in the ad's order. The joined row has `gaps: [requirement ref, keyword ref]` and the keyword as `term`.
- `must`: one of the row's requirements is a must-have, or its term stands in the line of any must-have of the job.
  `points`: `raisedBy(score, job, gaps)`. `place`: where `gaps[0]` stands among the score's labels.
- Known before wording. Level row: `bankKey` is `languageKey(language)`; a bank row gives its level, or "No". Use row
  with a term: `bankKey` is `skillKey(term)`; `knownUse` gives "No" for a kept no, and "Yes" with the kept roles that
  are still roles of the CV (`cv.experience`), or nothing when none is left; without a bank answer, `enrichedRoles`
  for the term and its forms gives "Yes" for those roles, from "enrich". A row without a term is decided after its
  wording (Task 6).
- `enrichedRoles`: the ids of the CV's roles where one of the terms stands as a whole word in one of the role's
  `facts.items`, or in the answer of one of its notes that has no `jobId` and does not start with a no (`NEGATIVE`).
- `pickRows`: rows without `known` in the order points (highest first), then must-haves, then `place`, cut to `max`;
  rows with `known` in the same order, uncut.

Acceptance tests (`question-rows.test.ts`, fixtures of its own: a job with must and nice requirements of all six
categories and 14 keywords, a CV with three roles):
- 26 open candidates give 20 new rows in points order, with the English level row first when a missing must-have
  "Fluent English" caps the score (spec 9).
- "Experience with Power BI" (not shown) and the keyword "Power BI" are one row with both refs and the term; a line
  naming two keywords gives three rows, none with two keywords; a keyword standing in two lines joins the first.
- A keyword met on the CV still counts as "another keyword in the line".
- A keyword "English" with a language requirement naming English is one level row with both refs; alone, with a CV
  that lists English, it gives no row; alone, with a CV that lacks it, a level row.
- "English or German" unmet gives two level rows with the same requirement ref.
- An education requirement gives no row; a certification requirement gives a holds row, and its one keyword joins it.
- A keyword in a must-have's line that could not join (two keywords in the line) sorts as a must-have.
- A kept no is known "No"; a kept yes with one of two roles left is known with that role only; with none left the row
  is new (review focus 3); a kept level is known with that level.
- A term standing in a role's fact, or in an enrichment note's answer, is known from "enrich" for that role; a note
  that answers "Nu, niciodată" or carries a `jobId` is not read; a kept no wins over the enrichment.
- Labels in `asked`, met labels, a requirement label of a score that read other lines, and a keyword the job no longer
  has give no row.

Rulings made while building (16 Dec):
- `rowCandidates` gives the requirements' rows in the ad's order, then the rows of the keywords that joined none, in
  the ad's keyword order. The ranking is `pickRows`' alone.
- A keyword's ref is compared whatever its letter case (in `asked`, for `place`, and for "a keyword the job still
  has"), as the scorer does. The job's keywords count once each whatever their letter case, in their first spelling.
- A level row also carries `requirement` (its first requirement in the ad's order) and `term` (its first keyword), so
  the wording step can name what it stands for, and its `must` is read from them like any other row's.
- A kept answer is read only from a bank row of the row's own kind: `use` for a tick-the-roles row, `level` for a
  level row.
- A kept yes whose roles have all left the CV gives nothing, and the row is new. When the enrichment names the tool in
  a role that is still on the CV, the row comes pre-filled from the enrichment instead, as it would with no kept
  answer: the design's enrichment rule (6.8) sets no condition on the bank. A kept no still wins over the enrichment.
- The kept roles of a yes come back in the CV's order.
- A certificate's row gets no `bankKey` and nothing known here, also when a keyword joined it: its key is the
  certificate's name, set after the wording (Task 6).
- The two level rows of one "English or German" line each count that line's full points. A row worth 0 points alone
  (behind a cap that another must-have holds) is still a row.

Out of scope: the wording call, storing rows (Task 6); drafts (Task 8).

## Task 6: The wording call, and the run's questions built from the rows

Goal: One `tailor_questions` call writes the wording of the new rows chosen by code; `askGaps` returns the new rows in
order and the known rows after them, for the first round and for the second one after a lower match.

Scope:
- files: `apps/api/src/tailor/question-prompts.ts`, `apps/api/src/tailor/questions.ts`,
  `apps/api/src/tailor/routes.ts`, `apps/api/src/prompts/registry.ts`, `apps/api/test/tailor-questions.test.ts`,
  `apps/api/test/skill-name.test.ts`, `apps/api/src/tailor/question-rows.ts`,
  `apps/api/test/question-rows.test.ts`, `apps/api/test/tailor-score-guard.test.ts` (the last three by the first
  ruling below)
- new_files: none
- deps: Tasks 1, 4, 5
- size: ~240 lines plus tests

Interfaces (produced; used by Tasks 8, 11):
- `rowsSystemPrompt: string` and `rowsUserMessage(input: { cv: CvContent; job: JobExtraction; rows: Array<RowDraft &
  { row: string }>; known: string[]; questionLanguage: Locale }): string` (they replace `gapSystemPrompt` and
  `gapUserMessage`, which go).
- The reply: `{ rows: [{ row: string; text: string | null; skill: string | null;
  group: "technical" | "professional" | null; roleIds: string[]; hint: string | null; answeredBy: string | null;
  name: string | null }] }` (`skill` at most 80 letters, `name` at most 120).
- `buildRows(deps: { model: ModelDeps; tailor: TailorRepo }, input: { userId: string; job: JobExtraction;
  cv: CvContent; base: MatchScore; fallen?: readonly MatchLabel[]; language: Locale; adText?: string | null;
  asked?: ReadonlySet<string> }): Promise<Question[]>` (`fallen`: the second round, after a lower match).
- `askGaps` keeps its signature and what it stores on the run.

Rules:
- `buildRows`: no roles on the CV gives no rows. The bank comes from `loadBank`. Candidates and the pick are Task 5's:
  the first round asks about the Base score's labels and counts points on it; with `fallen` it asks about those labels
  and counts points on the Base score with them in place of its own, marks each row `supplement`, and drops the known
  rows before the pick. The call (`maxOutputTokens` 6000) is made only when a picked new row is a use row or a holds
  row; it gets the CV's roles with their lines (as today), the rows (each with its id, its requirement,
  its term, and "use" or "certificate"), the names of the bank's use rows, and the job's title, summary and
  responsibilities.
- The prompt asks, per row and with every row returned once under its id: for a use row a `text` of at most 12 words
  that starts with "Did you" or "Have you" (their natural form in the question's language, informal), about the tool
  or skill itself so the answer holds for any job (no years, level, employer or "this role"), naming the row's term
  exactly when it has one; a `skill` for a row without a term (`skillNameRule`, in the ad's language); its `group`
  (`SKILL_GROUP_RULE`); `roleIds` and a `hint` copied from those roles' lines, as today; `answeredBy`, one of the
  known names copied exactly when it is the same tool or skill under another name, never a related one. For a
  certificate row only `name`: the certificate's own name as the line writes it, copied exactly, the first when the
  line names several, null when it names none.
- After the call. A reply row with an unknown or repeated id is dropped. A use row with a requirement that is missing,
  or has no text, or has neither a term nor a skill, fails the call. A use row with only a keyword that is missing or
  has no text uses its term as its text. `skill` is the term when the row has one. `roleIds` keeps roles of the CV;
  `hint` is kept only when it stands in a line of one of them, and only with `roleIds` (as today).
- Known after wording, for a use row without a term: `answeredBy`, kept only when it is one of the names sent, makes
  the row known with that bank row's key and answer (through `knownUse`); else `bankKey` is `skillKey(skill)` and a bank
  row of that key makes it known; else `enrichedRoles` for the skill. A use row with a term takes `answeredBy` the
  same way when it is still new.
- A holds row: its name is the reply's `name` when it stands in the requirement's line (`hasTerm`), else the row's
  term, else the row is dropped. `skill` and `text` are the name; `bankKey` is `certificateKey(name)`; a bank row
  makes it known ("Yes" or "No").
- A level row needs no call: `skill` and `text` are `languageName(language, questionLanguage)` (the English name when
  the table lacks one), `options` are `LEVELS`, `language` is set.
- Every row: a new id, `section: "experience"`, `roleId: null`, `scope: "all"`, `gap: gaps[0]`, `gaps`, `reason` (the
  requirement's line, else the term or the language), `bankKey`, `group` when given, and `known`, `from` and `prefill`
  for a known row; then `withWhy`. New rows first in their order, known rows after.
- `askGaps`: the guards of today (a second supplement gives none; stored all-roles rows are returned as they are).
  `asked` holds every ref of the non-flag rows already on the run (`gaps`, else `gap`), in both rounds. The rows are
  added to the run's questions.
- `MAX_GAP_QUESTIONS` goes; `registry.ts` gets `tailor/question-prompts.ts` at version 2 with its new hash and the
  checks of `tailor_questions` as they are now.

Acceptance tests (`tailor-questions.test.ts`, a stand-in model):
- 26 candidates: the model is sent 20 rows or fewer and no known row; the run stores the new rows in points order,
  then the known ones.
- A keyword kept in the bank is not sent to the model and comes back known with its answer and roles (spec 9: a
  banked Yes is not asked again); with only known and level rows no call is made.
- A requirement row missing from the reply is 502 `ai_failed` and nothing is stored; a keyword row missing from the
  reply is stored with its term as text and skill.
- `answeredBy` naming a sent name makes the row known with that row's key; a name that was not sent is ignored; a
  requirement row whose worded skill is a bank key is known.
- A certificate row takes the reply's name when the line holds it, the joined keyword when not, and is dropped with
  neither; its bank row makes it known.
- A level row has the six levels as options, its language, and its name in the question's language.
- A hint that stands in none of the named roles' lines is dropped with its roles; a role id the CV lacks is dropped.
- The supplement asks only about fallen labels not asked before, shows no known row, and is asked once.
- The message sent to the model holds no name, email, phone or photo of the CV's header.
- `skill-name.test.ts` and the "Did you / Have you" check read `rowsSystemPrompt`.

Rulings made while building (16 Dec):
- Three files outside this task's first list are changed. `apps/api/test/tailor-score-guard.test.ts`: its supplement
  test pinned the old reply (`questions`, `gaps`) and now reads the new one. `apps/api/src/tailor/question-rows.ts`:
  `pickRows` keeps the type of the rows it is given, `refKey` is exported, and `keptUse` is new (next ruling), with
  its tests in `apps/api/test/question-rows.test.ts`. `routes.ts` needed no change.
- A kept answer is found by its name too (`keptUse`): under the name's own key, else the use row that carries the
  name. An answer kept under another name's key (`answeredBy`) carries the name it was last sent under, so at the next
  job that asks under that name its key alone would not find it, and the question would be asked again unless the
  model repeated itself. `rowCandidates` uses it for a row with a keyword, `buildRows` for a name worded only now.
- A valid `answeredBy` gives the row that kept answer's key also when nothing is known through it (a kept yes whose
  roles have all left the CV): the row is new, and its answer will replace that kept one. Of two kept answers that
  carry the name given, the newest is taken.
- A row still new after the wording is looked up in one way, with or without a keyword: the kept answer the reply
  names, else the kept answer about its name, else the enrichment under that name. For a row with a keyword the last
  two were already tried before the wording, so only `answeredBy` can change it, as the Rules say. A kept answer
  comes before the enrichment here too.
- In the second round the known rows are dropped after the wording, not before the pick: a known row never counts
  among the 20, so the rows asked are the same, and a row found known only once it is worded is dropped as well.
- The rows sent are numbered `q1`, `q2`… in their order. A reply row under an id that was not sent needs no check:
  only the ids sent are looked up. Of two reply rows under one id the first is read.
- A known row that was never worded (known by its keyword) has that keyword as its `text`, and no `group`.
- `reason` is the requirement's line, else the row's keyword: for a language asked through a keyword, the keyword as
  the job spells it.
- The message no longer carries `max` or `answered`: code chooses the rows, and what was answered is the bank's.
- The prompt has one sentence the Rules do not name: a row without a keyword always gets a `skill`, also when its
  line is about a way of working ("Teamwork", "Time management"). `skillNameRule` says a personal trait is never a
  skill, and without that sentence such a line could come back without a name and fail the call at every try.
- `tailor_questions` in `registry.ts`: its purpose and checks now describe both of its prompts (the rows' wording,
  and the questions of one role or section).

Out of scope: drafts (Task 8); the screen (Task 9); the trial (Task 11).

## Task 7: Answers written into the job's copy at the finish; level and holds answers kept from the writers

Goal: When a run finishes, a level answer, a held certificate and a "Yes" that is not on the CV are on the job's copy
before it is scored. Never on the Base CV.

Scope:
- files: `apps/api/src/tailor/write-step.ts`, `apps/api/src/tailor/section-pass.ts`,
  `apps/api/test/tailor-write-step.test.ts`, `apps/api/test/tailor-section.test.ts`
- new_files: `apps/api/src/tailor/apply-answers.ts`, `apps/api/test/apply-answers.test.ts`
- deps: Tasks 1, 4
- size: ~150 lines plus tests

Interfaces (produced):
- `applyAnswers(doc: Pick<TailoredCv, "content" | "review" | "baseSnapshot" | "language">,
  run: Pick<TailorRun, "questions" | "answers">, job: JobExtraction): { content: CvContent; review: Review;
  changed: boolean }`: pure; the same input twice gives `changed: false` the second time.

Rules:
- It reads each answer through `bankAnswer`, so an answer of another kind than its row does nothing.
- Level: the copy's entry of that language (`languagesIn(entry.name)`) gets the level when it shows none that can be
  read or a lower one; without an entry one is added, named `languageName(language, doc.language)` (the English name
  when the table lacks one), while the list has room (`MAX_ITEMS`). A no does nothing.
- Holds yes: the certificate is added with the row's `skill` as its name, no issuer and no date, unless a certificate
  of the copy already holds that name (`hasTerm`), while the list has room.
- Use yes, for a row that has a keyword or a requirement of category `skill` among its `gaps`: when the row's `skill`
  (with its keyword's forms) stands nowhere on the copy as a recruiter gets it (`recruiterView` with the copy's review
  and snapshot, then `visibleTexts`), it goes to the skills list of the row's `group` (technical without one) with
  the review entry `skills["new-skill:<skill>"] = { kept: true, inferred: false, reviewed: false, text: skill }`.
  When that entry exists and is not kept, nothing is added (the person removed it). When it exists as a kept guess,
  it stops being a guess. When the skill is already in a skills list but not on the recruiter's page, nothing is
  added (the person hid it).
- `finishRun` applies the answers after the "already done" answer and before `settle`, saves the copy when either
  changed it (with the review), and scores what was saved.
- `passProposals`: an all-roles answer of a row that is not `kind: "skill"` gives the writers nothing; the ticked list
  takes only `kind: "skill"` rows.

Acceptance tests:
- `apply-answers.test.ts`: a level for a language the copy lacks adds it under its name in the copy's language (a
  Romanian copy gets "Engleză"); a lower or unreadable level is raised; a higher one is left; "No" adds nothing; a
  held certificate is added once; a "Yes" whose skill no line shows lands in Skills with its review entry (spec 9),
  in the professional list for that group; a "Yes" whose skill a line of the copy shows adds nothing; a row about an
  activity (`experience`, no keyword) adds nothing; a removed entry is not put back; a kept guess of the same name
  becomes a kept fact; a second run of the function changes nothing; the Base snapshot and the input are untouched;
  a level row answered "Yes" with roles and a holds row answered with `use: "used"` change nothing (review focus 1).
- `tailor-write-step.test.ts`: a finished run with a level answer and an unshown "Yes" saves a copy that has both and
  a score that counts them; finishing it again scores nothing and changes nothing; after the person removed the
  added skill, a later run over one role that sends the same "Yes" again does not put it back, and a restart (the
  copy starts over) does (review focus 4); a copy in
  another language keeps the Base CV's role ids in its answers and gets the skill under the ad's name (review focus 5).
- `tailor-section.test.ts`: a level answer and a holds answer are in no writer's message; a use answer still is.

Rulings made while building (16 Dec):
- `finishRun` settles the copy first and applies the answers to the settled copy; the Rules said "before `settle`".
  `recruiterView` keeps a role's four lines by the job alone, `settle` by the job and the lines the score quotes, so
  on a copy not yet settled a line the view still shows could be cut afterwards and the tool would stand nowhere.
  Nothing the answers add needs settling afterwards (next ruling), so the copy is settled once and saved when either
  changed it.
- An added skill is written in the copy's letters: on a Romanian copy (its language, else its content's locale, as
  `settle` reads it) its name is `romanianDiacritics(skill)`, and the list, the review's key and its text carry that
  one spelling, because the final page finds a new skill by its exact name. The keyword's other forms are still
  looked up under the ad's own spelling. A language's name comes from the code's table, and a certificate's name is
  left as written (`fixDiacritics` leaves certificates alone).
- What the review holds about the skill is found by `sameSkill` (letter case, accents, spaces and hyphens aside). An
  entry that is kept or reviewed means the skill was added or decided on before: nothing is added, and only a kept
  guess nobody confirmed becomes a fact. So a skill the person deleted in the editor stays away too; the Rules'
  wording ("exists and is not kept") would have put it back.
- A proposal the checks refused and the person never decided on (`kept: false`, `reviewed: false`; the final page
  does not list it) does not stand in the way: the skill is added and that entry gives way to one under the name on
  the copy. The Rules' wording would have left such a yes without a trace.
- An unsorted skill of the same name (`unclearSkills`) does not stand in the way: a recruiter does not get it.
- The levels and certificates are put on first and the tools and skills are looked for afterwards, so the order of
  the answers decides nothing: a certificate just added shows its own name, and a yes to using it adds no skill.
- A label that is neither a keyword's nor `r` and digits names no requirement.
- Limits kept: a language, certificate or skill added into a section the person hid stays hidden; a certificate or a
  language taken off the copy by hand comes back when the copy is tailored again with the same answer (nothing
  records that removal: "Not changed" in the calls above).

Out of scope: listing an added language or certificate under "What changed".

## Task 8: Question drafts: prepared from the job page, copied into the run while they match

Goal: The server can prepare a job's rows ahead of tailoring, and a run's first questions call uses a draft that
still matches the CV, the ad and the app's language.

Scope:
- files: `apps/api/src/tailor/questions.ts`, `apps/api/src/tailor/question-rows.ts`, `apps/api/src/tailor/routes.ts`,
  `apps/api/test/tailor-questions.test.ts`, `apps/api/test/question-rows.test.ts`
- new_files: none
- deps: Tasks 3, 5, 6
- size: ~120 lines plus tests

Interfaces (produced; used by Task 10):
- `POST /v1/jobs/:id/questions` answers `{ ok: true }`. 404 `job_not_found` for an unknown job, 409 `job_not_ready`
  for one without a reading.
- `prepareQuestions(deps: { model: ModelDeps; tailor: TailorRepo }, input: { userId: string; jobId: string;
  job: JobExtraction; cv: CvContent; base: MatchScore; language: Locale; adText?: string | null }): Promise<void>`.
- `refreshKnown(rows: readonly Question[], input: { bank: readonly BankRow[]; cv: CvContent; job: JobExtraction }):
  Question[]`.

Rules:
- The route reads the job's fresh Base score (`freshBaseScore`), then `prepareQuestions`. The language is the app's
  (`interfaceLanguage`), else the CV's.
- `prepareQuestions` does nothing when the score has no `cvHash`, when the job has a tailored CV in any language, or
  when the job's draft has the same `cvHash`, `adHash` and language. Else it builds the rows (`buildRows`, first
  round) and saves the draft. A failed call is 502 and saves nothing.
- `askGaps`, first round only: a draft with the Base score's `cvHash`, the job's `adHash` and the question's language
  gives its rows through `refreshKnown`, with no model call; else the rows are built live. The draft stays.
- `refreshKnown`: each row's known state is worked out again from its `bankKey` (bank), then from the enrichment for
  a use row (its skill and its keyword's forms): a row the bank now answers becomes known, one it no longer answers
  becomes new. New rows keep their order, rows that became new come after them, and the new rows are cut to 20; the
  known rows follow.

Acceptance tests:
- `tailor-questions.test.ts`: the route builds and saves a draft with one model call, and a second request makes
  none; a job with a tailored CV gets no draft; a run's first questions call with a matching draft makes no model
  call and stores the draft's rows; a draft with another `cvHash`, another `adHash` (a requirement edited) or another
  language is not used and the rows are built live (review focus 2); the supplement never reads a draft; an unknown
  job is 404; a failing model is 502 and leaves no draft.
- `question-rows.test.ts`: `refreshKnown` moves a row to known when the bank has its key since the draft, with the
  roles the CV still has; moves a known row back to new when its enrichment note is gone; keeps at most 20 new rows.

Rulings made while building (16 Dec):
- "First round only" is read as: a draft serves a run that has asked about no gap yet, and never the supplement. A
  draft knows nothing of what a run already asked, so a run that carries a question about a gap (a role's own, from
  an older flow or a restart) gets its rows built live, with those gaps left out, as before.
- `refreshKnown` reads a tool's or skill's kept answer under the row's key first and, when nothing is kept under it,
  by the row's name (`keptUse`), whose key the row then takes: the two steps `buildRows` takes for a row it has just
  worded. The Rules said "from its `bankKey`" only, which would miss an answer kept since under another key that
  carries the row's name. A row whose key is another name's (the wording call said it repeats that answer) is read
  under that key, also when another answer is kept under the row's own name.
- The enrichment is read as `buildRows` reads it: under the row's `skill` and the other forms the job keeps for it
  (`formsOf`), for a tick-the-roles row only, and after the kept answers.
- A row's suggested roles (`suggestedRoleIds`, `hint`) are checked again on the CV as it is: a role stays only while
  one of its own lines holds the hint, and the hint goes with the last of them. That is `buildRows`'s own rule; the
  draft's hash covers what a recruiter reads, not the roles' ids or a role's lines past the four shown. The Rules do
  not name this.
- A row that was known when the draft was written and is new now keeps the text it had. A keyword's known row never
  went to the wording call, so it is asked under its own term, as `buildRows` asks a keyword's row that came back
  without a wording.
- Two runs of one job that both use the job's draft share its question ids. Every reader of a question's id reads it
  inside one run (`saveAnswers`, `bankRowsOf`, `applyAnswers`, the writers, `redo.ts`, `retailor.ts`, `accept.ts`),
  and the web keeps only the run's id.
- "Has a tailored CV in any language" is `listTailoredCvs`: a copy exists from the moment a tailoring starts, so
  nothing is prepared once one has started. A draft saved just before stays, and that run's first questions use it.
- A draft's `need` and `adLine` are the ones worked out when it was written: both stand on the ad's lines and
  keywords, which `adHash` covers, and on the ad's text, which never changes after a job is created.
- `knownLevel` and `knownHolds` (new, in `question-rows.ts`) hold the two rules `rowCandidates` and `buildRows` had
  inline, so a draft reads a kept level or certificate by the same rule as a live build.

Out of scope: the web's request (Task 10).

## Task 9: The questions screen: one list, level and certificate rows, "We already know"

Goal: Every new row is open on one screen, the most valuable on top; under them a folded "Deja știm (N)" with each
known answer and "Schimbă"; a language is answered with a level and a certificate with yes or no.

Scope:
- files: `apps/web/src/tailor/GapQuestions.tsx`, `apps/web/src/tailor/TailorFlow.tsx`,
  `apps/web/src/i18n/en-tailor.ts`, `apps/web/src/i18n/ro-tailor.ts`, `apps/web/src/styles/tailor.css`,
  `apps/web/src/tailor/gap-questions.test.tsx`, `apps/web/src/tailor/three-screens.test.tsx`,
  `apps/web/src/tailor/lower-match.test.tsx`
- new_files: none
- deps: Task 1
- size: ~260 lines plus tests

Rules:
- New rows (`!question.known`) are all shown, in the order received; `tailor.gaps.showMore` and the six-row fold go.
  The title counts the new rows. With no new row the title is "We already know your answers for this job" /
  „Știm deja răspunsurile tale pentru acest job" and the lead "Check them below, then tailor your CV." / „Verifică-le
  mai jos, apoi adaptează CV-ul."
- A use row is as today (the text, the why line, the hint, the roles, "No").
- A level row: "{language}: what is your level?" / „{language}: ce nivel ai?" with `question.skill`; one button per
  option (A1…C1, "C2 / native" / „C2 / nativ") and "I don't speak it" / „Nu o vorbesc". One choice at a time.
- A holds row: "Do you hold {name}?" / „Ai certificarea {name}?" with "Yes" / „Da" and "No" / „Nu".
- "We already know ({n})" / „Deja știm ({n})": a button that opens and closes the list (`aria-expanded`), closed at
  first, with the line "Your earlier answers, filled in for this job. Change any that is no longer true." /
  „Răspunsurile tale de până acum, completate pentru acest job. Schimbă-le pe cele care nu mai sunt adevărate."
  Each known row shows its name (`skill`, else `text`), its answer ("Yes, in: {roles}" / „Da, în: {roles}", "No",
  the level, or "I don't speak it") and "Change" / „Schimbă", which opens the row in place as a row of its kind with
  the answer filled in. A row from the enrichment adds "from your CV's enrichment" / „din îmbogățirea CV-ului".
- A row's first state: the run's own answer to it when there is one, else its `prefill`, else empty.
- Sending: one answer per row. Use: as today. Level: `{ value: <level>, via: "option" }`, or
  `{ value: "No", via: "option", use: "none" }`. Holds: `{ value: "Yes", via: "option" }` or the same no. A new row
  left untouched is a skip. A known row left as it is sends its answer.
- `TailorFlow`: after a lower match, an answer counts as something new when it is a tick, a level or a held
  certificate (`nothingNew`).
- The second round (lower match) keeps its title, lead and buttons.

Acceptance tests:
- `gap-questions.test.tsx`: eight new rows are all visible with no "show more"; a level row sends the level picked,
  and "I don't speak it" sends the no; a holds row sends yes without `use`; the known list is closed, opens on its
  button, shows each answer in words with the role names, and marks the enrichment's; an unchanged known row is sent
  with its answer and roles; "Schimbă" opens it filled in and the changed answer is sent; a known "Yes" whose row the
  run already answered "No" shows "No"; with only known rows the other title shows and the send button works; role
  ids sent are the ones received, for a CV whose shown role names are translated (review focus 5).
- `three-screens.test.tsx`: a run whose rows are all known still shows the screen before tailoring; sent answers
  reach `sendAnswers` with the known ones.
- `lower-match.test.tsx`: a level answer alone counts as something new.
- Every new key exists in both `en-tailor.ts` and `ro-tailor.ts`; `tailor.gaps.showMore` is in neither.

Rulings made while building (16 Dec):
- A stored answer is read by its row's kind: a tick (`use: "used"`) only on a row with roles to tick, by its roles
  and whatever its `value` says (as the server reads it); a level only when it is one of the row's own options; a
  certificate only from "Yes"; `use: "none"` and the older "similar" as "No". Anything else is no answer: a tick an
  older screen sent for a language or a certificate is not shown and not sent again (review focus 1, the web's side).
- A skip the run holds for a row is the run's own answer: the row opens with nothing picked, also when an answer is
  known for it. The person took that answer back in this run (or an older screen sent the skip); showing the known
  answer again would send it on a visit made to change another row.
- A known row with nothing to send (the run's skip, or a kept yes none of whose roles the CV has) is shown open, as
  a row of its kind, inside the folded list. It stays open while it is answered, as a row "Change" opened does; only
  "Change" moves the keyboard to a row.
- A yes none of whose roles is on the CV is sent as a skip. The screen sent "Yes" with no roles before; the server
  read nothing from that either.
- The enrichment's mark shows while the answer on the line is the one the enrichment gave. Once the run's own answer
  differs, the line is the person's own and carries no mark. The Rules said "A row from the enrichment adds" it.
- A level, or a certificate's yes or no, picked a second time leaves the row untouched, as a ticked role and "No" do.
- "Change" moves the keyboard to the row it opened, because its own button is gone with the line. The Rules do not
  name this.
- The line under "We already know (n)" shows while the list is folded too: it says what the folded answers are, and
  they are sent with the new ones.
- The roles of a known yes are named by title and company (`roleName`, as on the final page), joined by "; ".
- Something new after a lower match (`nothingNew`) is a tick, or an answer picked without `use`: a level or a held
  certificate. A "no" and a row left untouched are not.
- Left as it is, for the local look and the whole-branch review: a tool's or skill's row that was known before the
  wording has its term as `text` (Tasks 6 and 8), so "Change" opens it under that term alone, with the roles to tick.

Out of scope: the final page; the background request (Task 10).

## Task 10: The job page prepares the questions; the flow waits for a preparation that is running

Goal: Opening an untailored job with a ready Base score starts the preparation once, and starting to tailor waits
for it instead of asking twice.

Scope:
- files: `apps/web/src/tailor/tailor-api.ts`, `apps/web/src/jobs/JobPage.tsx`, `apps/web/src/tailor/TailorFlow.tsx`,
  `apps/web/src/jobs/job-page.test.tsx`, `apps/web/src/tailor/three-screens.test.tsx`,
  `apps/web/src/tailor/lower-match.test.tsx`
- new_files: `apps/web/src/tailor/tailor-api.test.ts`
- deps: Task 8
- size: ~60 lines plus tests

Interfaces (produced):
- `prepareQuestions(jobId: string, key: string): Promise<void>`: one request per job and key, remembered while the
  page lives; a failed one is forgotten.
- `preparedQuestions(jobId: string): Promise<void> | undefined`: the request made for that job, if any.

Rules:
- `JobPage`: once the job is ready, its score answer has a Base score that is not stale, the job has no tailored CV
  (`tailoredCvId` is null) and this browser has no open run for it, it calls `prepareQuestions` with the job's id and,
  as the key, the Base score's hash with the job's version (an edited job is prepared again), and ignores its
  failure. A Base score without a hash prepares nothing. Nothing on the page shows or waits for it.
- `TailorFlow.ask`: before asking for the run's questions it waits for `preparedQuestions(jobId)` when there is one,
  whatever its outcome. It never starts a preparation itself.

Acceptance tests:
- `tailor-api.test.ts`: two calls with the same job and key make one request; another key makes a new one; a failed
  request is asked again on the next call; `preparedQuestions` is undefined for a job never prepared.
- `job-page.test.tsx`: the request goes out once for a ready, untailored job with a fresh Base score; not while the
  score is stale or being worked out; not for a tailored job; not with an open run; a failing request leaves the page
  as it is.
- `three-screens.test.tsx`: with a preparation still running, the questions are asked only after it ends; with one
  that failed, they are asked at once and the screen shows them (review focus 2); with none, as today.

Rulings made while building (16 Dec):
- `lower-match.test.tsx` is touched, outside the first scope: it stands in for the whole tailoring API by a list of
  names, the flow now reads `preparedQuestions`, and a stand-in that does not name it fails every test of that file.
  One name is added to its list; nothing else in the file changes.
- `preparedQuestions` names the newest request made for the job. Another key takes the place of the one before (the
  server keeps one set of rows a job), and a failed request is forgotten only while it is still the job's newest: an
  older request that fails later leaves the newer one in place.
- "No open run" is known only once the page has looked the remembered run up. Until then nothing is prepared; a
  remembered run that is gone or done counts as none.
- A run that asks no questions (it redoes only sections without roles) waits for no preparation.
- In `job-page.test.tsx` the request made ahead is a plain function, not a spy: the test tool's spy takes the
  failure of every promise it returns, so a page that left the failure untaken could not be told apart. The test of a
  failing request also checks that no failure is left untaken.
- Left as it is: the job's version rises on a change of the application status too, so that change asks again (the
  server builds nothing again while the rows still stand). The app's language is no part of the key: after a change
  of language on an open job page nothing new is prepared, and the run's first questions call builds the rows live
  (review focus 2). After an edit the page keeps showing the Base score it had (as today); the request goes out
  under the new version at once, and the server works the score out again before it prepares.

Out of scope: any waiting state on the job page.

## Task 11: The questions trial: the new wording against today's, in the same hour

Goal: One command measures the new wording against today's prompt on the same gaps, and fails when a bar fails.

Scope:
- files: `apps/api/package.json` (the script `eval:questions`)
- new_files: `apps/api/eval/questions-trial/README.md`, `apps/api/eval/questions-trial/run.ts`,
  `apps/api/eval/questions-trial/run.eval.ts`, `apps/api/eval/questions-trial/control.ts`,
  `apps/api/eval/questions-trial/grader.ts`, `apps/api/eval/questions-trial/known.json`,
  `apps/api/test/questions-trial.test.ts`
- deps: Task 6
- size: ~330 lines plus tests

Rules:
- Pairs: the six of `eval/tailor/fixtures.json` with the keywords of `eval/score-trial/pairs.json`, and one local pair
  when `EVAL_REAL` names it (never committed). Each pair is scored once (`scoreMatch`), so both arms word the same
  gaps; then 5 runs an arm, nothing kept between runs.
- New arm: `buildRows` with a bank made from `known.json` (per pair: names that are another name of one of its gaps,
  with the ref they cover, and names that are only related). Control arm: `control.ts`, today's prompt, message,
  reply shape and keep rules, frozen from `abf8400a`, on the same labels.
- `grader.ts`: one call per run and arm; per question three yes-or-no answers: it asks about one thing; it can be
  answered without knowing this job (no years, level, employer, "this role"); its skill names what it asks about, as
  a CV would. The raw answers are kept in the report; the verdicts are computed in code.
- Measures, in `run.ts` (loading it calls no model): the share of use questions of at most 12 words that start as
  asked for their language; the share that pass all three graded answers; the runs of the new arm in which a
  requirement's row did not come back; the `answeredBy` picks against `known.json` (right, wrong, missed); the share
  of rows without a keyword whose skill key is the same in all 5 runs (reported, no bar); the certificate names.
- Bars: graded share new ≥ control − 0.03; shape share new ≥ control − 0.03; no run lost a requirement's row; no
  wrong `answeredBy`. The run exits non-zero when one fails.
- The report goes to `node_modules/.cache/eval/questions-trial.md` (outside git: it can quote the real CV), with every
  question of both arms per pair, the calls made and their cost.
- About 155 calls a run (14 to score, 70 to word, 70 to grade).

Acceptance tests (`questions-trial.test.ts`, a stand-in model):
- The measures on hand-made runs: a 13-word question and one starting with "Which" fail the shape; the graded share
  counts a question only when all three answers are yes; a run missing a requirement's row is counted; a pick of a
  related name counts as wrong and fails its bar; the skill-key share is 1 for five equal skills and less when one
  differs; a bar 0.04 below the control fails and 0.03 passes.
- Loading `run.ts` makes no model call.

Rulings made while building (16 Dec):
- The questions are asked in the CV's language (`cv.locale`), in both wordings. The app itself writes them in the
  language the person uses it in (English unless the person picks Romanian on the site), so `EVAL_REAL_LANGUAGE`
  names that language for the local pair: the pair is then asked, and held to the start, in that language.
  `EVAL_PAIR` runs one pair alone. Cosmin's CV is in English and his 7 Dec questions came back in English, so the
  full run reads his pair in English, as he would see it; a second, short run of his pair alone asks it in Romanian,
  the case of a Romanian speaker with an English CV, which the one Romanian pair (three rows) barely measures.
- The start asked for: "Did you" or "Have you" in English, "Ai" in Romanian (a whole word, letter case aside). A
  language neither prompt gives a start for is held to the 12 words alone.
- What is counted: the tick-the-roles questions a person is asked. A row that comes filled in, a language's level and
  a certificate are not questions of the wording: they are not graded and are in no share.
- The 3 points are counted in whole questions over every pair and run together (76 of 100 against 80 of 100 fails,
  77 passes). A wording that asked nothing has no share and passes. Since Task 14 the graded bar counts the questions
  about a label both wordings asked about; the shape bar counts every question, as here.
- The kept answers a run starts from are each a "No" without roles: a "No" fills its row in whatever roles the CV
  has. A pick is read from the row's kept-answer key, and only when the row is filled in from the kept answers (a
  row the CV's enrichment already answers names none). A name `known.json` does not hold is not judged. A kept
  answer that should have filled a row in and did not ("missed") is reported and has no bar.
- A requirement's row is lost when code gives the requirement a row (`rowCandidates` and `pickRows`, on the same
  score, job, CV without its header and kept answers) and no returned row stands for it. A failed wording call is
  listed once, as the failed call: that is how the app loses a row (the call fails and nothing is asked).
- The grader asks the provider's stronger model when it has one (the cost table names the model, and says when a
  model has no price), under the trial-only task name `questions_grade`, with a 120 s limit. Its message holds each
  question's text and skill only: nothing says which wording they come from. A question the reply leaves out has no
  answers and passes nothing; a failed grader call is a problem of the run.
- `control.ts` is written by a script from the live commit's own file, and a test holds the fingerprint of its
  prompt. It leaves out what the trial neither gives nor reads: the stored run and its earlier answers, the roles a
  question suggests with their hint, the line that says why a question is asked. Its failures are not wrapped.
- `known.json` holds only names code alone would not match (none is under a keyword's own key) and that stand in
  none of the three prompts. A name given as the same thing is for a label that has a row when the model finds
  nothing on the CV: a label code itself finds there never has one, so a tool the CV already lists (Postgres, Excel)
  is kept only as a related name. Tests check all of it, and that the label of each name is one of its pair's job.
- The share of rows without a keyword that keep one name is counted over the runs that came back, and shown for
  both wordings. The screen gets the report without the list of questions; the file gets all of it.

Out of scope: running it (a separate step after the whole-branch review, announced first).

## Task 12: Rows: a line that names several keywords is asked through them; the job's title is never asked about

Goal: A requirement line that names two or more of the job's keywords no longer gets a question of its own beside
theirs: each of those keywords' rows stands for the line too. A keyword that is the job's own title gets no row.

Why (the first trial, 16 Dec): such a line got three rows, its own and one for each keyword ("Have you handled
escalations or coached colleagues?" beside "Have you handled escalations?" and "Have you done coaching?"). The
line's own question repeats the two others, asks two things at once, and a kept answer about one of them filled the
whole line in. Most lines of an ad name two things: 14 of the 26 lines in the six trial pairs. On Cosmin's job of
7 Dec, read before Task 2, the first keyword is the role's name its title starts with (the title goes on with a
bracket and a region), and a row asked "Have you worked as a Lifecycle Operations Lead?".

Scope:
- files: `apps/api/src/tailor/question-rows.ts`, `apps/api/test/question-rows.test.ts`,
  `apps/api/test/questions-trial.test.ts` (its stand-in runs name the support pair's rows, which change)
- deps: Task 5
- size: ~35 lines plus tests

Rules:
- A tick-the-roles line (category `skill`, `experience` or `other`) in which two or more of the job's keywords
  stand (a term or a form, as a whole word; met ones count) is asked through them. Each tick-the-roles row that has
  one of those keywords (a row of its own, or the row of the line it joined) stands for the line too: the line's ref
  is among the row's `gaps`, with the row's other lines in the ad's order, before the keyword. The line then has no
  row of its own.
- The line keeps its own row, as before, when no such row exists: every keyword in it is fully shown, was asked
  before, is a language's name, or joined a certificate's row.
- A row still has at most one keyword and can now stand for several lines. `requirement` is its first line in the
  ad's order; `must`, `points` (`raisedBy` on its `gaps`) and `place` (of `gaps[0]`) follow from its `gaps` as before.
- A keyword that is the job's own title gets no row and joins none. It is the title when `foldTerm` of both is
  equal (letter case, accents and spacing aside), or when it has two words or more and equals, the same way, what
  the title starts with up to its first bracket (`(` or `[`), comma, bar or dash with spaces around it. For the
  rows it is as if the job did not list it: it also counts in no line.
- Unchanged: the one keyword of a line joins that line's row (the first such line); a certificate's line and its
  keywords; level rows; what is known before the wording; `pickRows`; `refreshKnown`.

Acceptance tests (`question-rows.test.ts`):
- "Dashboards in Tableau or Looker" (a must-have) with both keywords open gives two rows, `[r0, k:Tableau]` and
  `[r0, k:Looker]`, each with its term, the line as its `requirement` and `must`; no row stands for the line alone.
- With one of the two keywords fully shown, the other's row stands for the line: one row.
- With both keywords fully shown, or both asked before, and the line open: the line's own row, without a term.
- A keyword that joined the line it stands alone in, and also stands in another line beside a second keyword, has
  one row with both lines in the ad's order, then the keyword.
- A certificate's line that names two keywords keeps its yes-or-no row; the keywords' rows do not stand for it.
- A line whose only keywords with a row are language names keeps its own row.
- A row that stands for a line is worth more than its keyword alone, and at least what the line alone is worth.
- A row known from a kept answer about its keyword still stands for the line: the line has no row.
- A keyword equal to the job's title, letter case aside, has no row; the line that names it alone keeps its own row,
  without a term; with one other keyword in that line, that keyword joins the line's row as its one keyword.
- "Support Team Lead" has no row under the title "Support Team Lead (maternity cover) - Cluj", nor "product
  analyst" under "Product Analyst" followed by a square bracket, a comma, a bar, or a spaced hyphen or dash.
- A keyword keeps its row when one word stands before the mark ("Python" under "Python (Django) Developer", "Sales"
  under "Sales - Account Executive"), when it is not what the title starts with ("Data Engineer" under "Senior Data
  Engineer (m/f/d)"), and when an unspaced hyphen follows it ("Machine Learning" under "Machine Learning-Ops
  Engineer").

Out of scope: the wording (Task 13); the score; the job's stored keyword list (old jobs keep theirs, design 6.6).

## Task 13: The wording: one thing a question, a name that says it, a kept answer only for the very same thing

Goal: The wording call asks about one thing in each question, names that one thing, leaves the line's level and size
words out, takes a kept answer only for the very same tool or skill, and never translates a name.

Why (the first trial, 16 Dec): of 169 questions of the new wording the grader failed 51 for asking two things, 60
for a name that is not what the question asks, 17 for a level or a kind of employer copied from the line. A kept
answer about one product was taken for the row of its whole kind in every run of one pair ("Snowflake" for a cloud
data warehouse, "Apache Airflow" for workflow orchestration), and "GitHub" for Git in 3 runs of 5: the model is
never told what the answer was, so a kept "No" about the product would hide the wider question. Asked in Romanian,
one run of five wrote the names in Romanian for an English ad.

Scope:
- files: `apps/api/src/tailor/question-prompts.ts` (`rowsSystemPrompt` only), `apps/api/src/prompts/registry.ts`
  (the file's version and hash), `apps/api/test/tailor-questions.test.ts` (the sentences it holds the prompt to)
- deps: Task 6
- size: ~10 lines

Rules (what `rowsSystemPrompt` says; its examples use no word of the trial pairs, of Cosmin's CV or of his job):
- The prompt says that several rows can share one line, each with its own term (Task 12).
- text: one question about one thing. A row with a "term" asks about that term and nothing else, named as written;
  its line may give the verb, never a second thing, a purpose or a place. A row without one asks about one thing
  its line wants, the one its skill names; when the line lists several things, about one of them only (the one a
  recruiter would most likely search a CV for, or the first one named when they are alike). No row joins two things
  or two verbs with "and" or "or". No number of years, level, size, employer or "in this role", also when the line
  states one.
- skill: the name of the one thing text asks about: nothing broader, and nothing text leaves out.
- answeredBy: only the very same tool or skill under another name, spelling or version. A related, similar, broader
  or narrower one is not the same one: one product of the kind the row asks about, or a product built on the row's
  tool or method, gets null.
- Only text is written in the language of the questions: skill and name stay in the language of the job's line,
  and a "term" is never translated.
- Unchanged: the start ("Did you", "Have you"), the 12 words, group, roleIds, hint, the certificate's row, the
  reply's shape, and every other prompt of the file.

Acceptance tests:
- `tailor-questions.test.ts` holds the prompt to each of the sentences above (the tests that name the old sentences
  change with them); `prompt-registry.test.ts` passes with the file at version 3.
- `questions-trial.test.ts`: no name of `known.json` stands in the prompt (as before).

Out of scope: the rows (Task 12); `questionSystemPrompt` and `acrossSystemPrompt`; the reply's schema; running the
trial (after Task 14, announced first).

## Task 14: The trials' bars: the wordings are compared on the labels both asked about; a short ad's keyword list

Goal: The questions trial compares the two wordings on the questions about the same labels, and the keywords trial
no longer fails an ad that has fewer than 8 terms worth searching.

Why (the first trial, 16 Dec): code now chooses the rows, so the new wording has to word every must-have's line, the
hard ones included; today's prompt chooses its own questions and leaves those out. One share over all questions
therefore measured the choice of rows together with their wording: 61% against 67% overall, while on the labels
both asked about the new wording stood at 62% against 59%. The design's bar is on the wording (section 9: "the
wording of the rows … ties or beats today's. The choice and order of the rows is code"). In the keywords trial two
short ads have 7 terms worth searching; today's prompt finds no eighth either (its other entries are the job's
title, a language's level and two places). Both bars are set here, before the second run.

Scope:
- files: `apps/api/eval/questions-trial/run.ts`, `apps/api/eval/questions-trial/README.md`,
  `apps/api/test/questions-trial.test.ts`, `apps/api/eval/keywords/control.ts`, `apps/api/eval/keywords/run.eval.ts`,
  `apps/api/test/keywords-trial.test.ts`
- deps: Tasks 2, 11
- size: ~40 lines plus tests

Rules:
- `shared(fresh, today)`: of the tick-the-roles questions a person is asked in one run, each wording's questions
  that stand for a label the other wording asked about too in that run (a keyword's ref whatever its letter case).
- The graded bar is on those: over every pair and run together, the new wording's share of them is at most 3 points
  under today's. The share over all questions stays in the table, with no bar; the report also gives each wording's
  share on the questions only it asked.
- The shape bar, the lost rows, the wrong kept answers and the failed calls are as before.
- What both asked about is read run by run, on the questions a person is asked: a label whose new row comes filled
  in, or asks for a level or a certificate, is one only today's wording asked about.
- The report has a second table, "Graded, by the labels asked about": per pair and for all pairs, each wording's
  share on the labels both asked about (the bar) and on the questions only it asked. The first table keeps the share
  over all questions. The README says why the bar is where it is, and that it was set between the two runs.
- No bar is set on the questions only the new wording asks: they are read by hand on the local pair (step 5 below).
- Keywords: `countProblem(count)` gives the trial's line for a list of more than 20 or fewer than 5 keywords, and
  nothing between; `run.eval.ts` uses it. The prompt (8 to 20) is not changed.

Acceptance tests:
- `shared`: a new row standing for a requirement and its keyword is shared when today's asked about either; a row
  only one wording asked is not; a row that comes filled in, a level and a certificate never are; a keyword's ref
  is matched whatever its letter case.
- The graded bar fails when the new wording is 4 points under today's on the shared questions and passes at 3; a
  low share on questions only the new wording asked does not fail it.
- The report shows the three shares (all, shared, only this wording) for both wordings, each pair's own and all
  pairs' together (two pairs made by hand, with different shares).
- A run under the bar is made up for by the others (the shares are of all questions together); a label one wording
  asked in one run and the other in another run is not shared.
- `countProblem`: 4 and 21 give a line; 5, 7 and 20 give none.

Out of scope: the grader's prompt; `known.json`; the keyword prompt; running the trials (announced first).

---

## After the tasks

1. Whole-branch review (Opus, high) on the combined briefs; at most two rounds.
2. Push, draft PR with the calls above; CI green.
3. The pgTAP file runs on the local stack when Docker runs (`docker exec -i supabase_db_resumora psql`, inside
   `begin … rollback`, never `db:reset`); if the stack can't run, say so in the PR.
4. The new screen is looked at in a browser, in English and in Romanian, through a temporary preview page with a
   stand-in API (never committed), before anything ships.
5. The trials (Task 11, and `eval:keywords` of Task 2), on Claude only: tell Cosmin the number of calls and the cost
   first, then run; publish only if every bar holds and the real pair's questions read right by hand. Weak output is
   shown to him before anything ships.
6. Merge; `supabase db push` (the migration first: the new API reads and writes both tables); deploy the API, then the
   site; confirm `/health`, the version at 100%, the live `index-*.js` and, signed in through Cosmin's Chrome, that
   his job page loads and its preparation request answers; tell Cosmin. No question is answered on his account.
7. Update `Resumora-rezumat*.md` and the project memory.
