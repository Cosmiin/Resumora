# Tailoring, PR 1 of 3: faster and clearer — implementation plan

> Built with the resumora `claude-build` skill (owner's rule): one task at a time, test-first, a fresh review agent per
> task, then a whole-branch review. Progress goes to `docs/plans/tailoring-2026-12-09-pr1.progress.md`.

**Goal:** Claude answers first; a pasted ad opens its job page; the job page and the final page show keywords and
must-haves in three states that agree with the score; every reader of stored scores and questions accepts the values
PR 2 and PR 3 will write.

**Architecture:** No prompt and no score rule changes. The API gets a provider-order setting. The shared schemas widen
their enums (`similar`, `match/2`, `level`, `holds`) while the schema the score model answers in keeps today's three
statuses, so nothing writes the new values yet. The web reads every label through one helper, `labelState`, built on
`labelWorth`, so a screen can never disagree with the points.

**Tech stack:** TypeScript, zod, Hono (API Worker), React with react-router and TanStack Query (web), vitest and
Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-09-tailoring-score-questions-design.md`: sections 6.10 (paste → job page),
6.12 (keywords and must-haves), 6.13 (AI order), 7 (readers first) and 8, item 1.

## Global constraints

- No prompt, prompt-registry or score-rule change: `computeMatchScore` still writes `policy: "match/1"`.
- The `tailor_score` model still answers `status: "met" | "partial" | "missing"`.
- "Similar" is worth half, like "partial": `labelWorth` and `labelPoints` give it 0.5.
- No migration in this PR. No secret file is opened (`.env*`, `.dev.vars`).
- Every new string exists in en and ro, in the area's i18n files; Romanian uses ș and ț with a comma below.
- `npm run lint`, `npm run typecheck` and `npm test` pass from the worktree before the push.

## Review focus

Failure modes the spec implies that the tasks below pin with a test:

1. A stored label or question with a value from a later PR (`similar`, `match/2`, `level`) must not break the job page,
   the final page or the room bar. Task 2 (parse), Tasks 3 and 4 (render a `similar` label).
2. Today a guess labelled `missing` shows as "partly met" on the job page (`statusOf` reads `inferred` first). Task 3.
3. A typo or an unknown name in `AI_PROVIDER_ORDER` must never drop a provider. Task 1.
4. A final page whose must-haves are all shown, some only in part, must not say "covers every must-have". Task 4.
5. Pasting an ad that is already in the list keeps the dialog open with its link; it does not navigate. Task 5.

---

## Task 1: Claude first, from a setting

Goal: the API tries the AI providers in the order the setting `AI_PROVIDER_ORDER` names (comma-separated:
`openrouter`, `openai`, `anthropic`). The live API and local dev get `anthropic,openrouter,openai`. Without the
setting, today's order.

Scope:
- files: `apps/api/src/ai/call-model.ts`, `apps/api/src/env.ts`, `apps/api/wrangler.jsonc`, `apps/api/test/call-model.test.ts`
- new_files: none
- deps: none
- size: ~40 lines

Interfaces:
- `Env.AI_PROVIDER_ORDER?: string`, with a doc comment: the order providers are tried in; names it leaves out follow in
  the usual order.
- `providersFromEnv(env)` takes `AI_PROVIDER_ORDER` in its `Pick`; same return type `Provider[]`.

Rules:
- Split on commas, trim, lowercase; keep known names, the first time each appears; append the providers it does not
  name in today's order (openrouter, openai, anthropic); then drop providers without a key or a model, as today.
- `wrangler.jsonc` gets `"vars": { "AI_PROVIDER_ORDER": "anthropic,openrouter,openai" }`, with a comment: Claude first
  while OpenRouter and OpenAI have no credit (9 Dec 2026); set it back to `openrouter,openai,anthropic` when they are
  recharged.
- The doc comment above `providersFromEnv` describes the setting instead of a fixed "Claude is last".

Acceptance tests (`describe("providersFromEnv")`; `all` = the three providers with keys and models):
- `{ ...all, AI_PROVIDER_ORDER: "anthropic,openrouter,openai" }` → names `["anthropic", "openrouter", "openai"]`.
- `"anthropic"` → `["anthropic", "openrouter", "openai"]`; `"openai"` → `["openai", "openrouter", "anthropic"]`.
- `" Anthropic , claude, anthropic ,OPENAI"` → `["anthropic", "openai", "openrouter"]`.
- Setting absent, and `""` → `["openrouter", "openai", "anthropic"]`.
- `"anthropic,openai"` without `ANTHROPIC_API_KEY` → `["openai", "openrouter"]`.
- The three existing tests pass unchanged.

Out of scope: the eval runner's environment; retries and timings; speech to text.

## Task 2: Readers accept what the next PRs write

Goal: scores and questions that PR 2 and PR 3 will store parse everywhere: a label `status: "similar"`, a score
`policy: "match/2"`, a question `kind: "level" | "holds"`. Nothing writes them yet. One helper gives every screen a
label's state.

Scope:
- files: `packages/shared/src/tailor.ts`, `packages/shared/src/match-score.ts`, `packages/shared/src/index.ts`,
  `apps/api/src/tailor/score.ts`, `packages/shared/src/match-score.test.ts`, `packages/shared/src/tailor.test.ts`,
  `apps/api/src/tailor/score.test.ts`
- new_files: none
- deps: none
- size: ~40 lines plus tests

Interfaces (produced, used by Tasks 3 and 4 and by PR 2):
- `MatchLabelSchema.status`: `z.enum(["met", "partial", "similar", "missing"])`.
- `MatchScoreSchema.policy`: `z.enum(["match/1", "match/2"])`.
- `QuestionSchema.kind`: `z.enum(["options", "confirm_inferred", "flag", "skill", "level", "holds"])`.
- `labelWorth(label)`: `similar` → 0.5 (missing 0; inferred or partial 0.5; met 1, as today).
- `labelPoints` (private): `similar` → 0.5, also when the label is a kept guess.
- `export type LabelState = "met" | "partial" | "missing"` and
  `export function labelState(label: MatchLabel | undefined): LabelState` in `match-score.ts`, exported from
  `index.ts`: worth 1 → `met`, worth 0.5 → `partial`, worth 0 → `missing`.
- `apps/api/src/tailor/score.ts`: `ScoreLabelsSchema` uses
  `MatchLabelSchema.extend({ status: z.enum(["met", "partial", "missing"]) })`, so the model cannot answer `similar`.

Acceptance tests:
- `MatchScoreSchema.parse` accepts `policy: "match/2"` with a label `status: "similar"`; rejects `policy: "match/3"`
  and `status: "close"`.
- `TailorQuestionSchema.parse` accepts `kind: "level"` and `kind: "holds"`.
- `labelWorth` of a `similar` label is 0.5. `labelState`: met → `met`; met and inferred → `partial`; partial →
  `partial`; similar → `partial`; missing → `missing`; missing and inferred → `missing`; undefined → `missing`.
- `computeMatchScore`: a must-have labelled `similar` gives the same total as `partial`, and does not cap the score.
- `scoreMatch` with a fake model answering one label `status: "similar"` rejects with `ApiError` 502 `ai_failed`.

Out of scope: anything that writes these values; the new optional fields (`cvHash`, `by`, `cvTerm`, `jobTerm`,
`gaps`, `known`, `from`, `group`, `baseStale`, `keywordForms`). The schemas are not strict, so an older reader drops
unknown keys; each field comes with the PR that writes it. The eval scripts under `apps/api/eval` stay as they are.

## Task 3: The job page shows three states

Goal: on the job page, keywords and nice-to-haves are marked "on your CV", "something similar on your CV" or "not on
your CV yet", and must-haves are grouped the same way, all read through `labelState`. A guess the score counts as
missing shows as missing.

Scope:
- files: `apps/web/src/jobs/JobMatch.tsx`, `apps/web/src/jobs/job-score.test.tsx`, `apps/web/src/i18n/en-jobs.ts`,
  `apps/web/src/i18n/ro-jobs.ts`, `apps/web/src/styles/jobs.css`
- new_files: none
- deps: Task 2
- size: ~45 lines plus tests

Rules:
- `statusOf` is replaced by `labelState` (also in `mustCount`, `openMusts`, `MustHaves`).
- `Keywords`: each chip gets the class `is-has`, `is-part` or `is-miss`, and a screen-reader suffix
  `job.keywords.has`, `job.keywords.similar` or `job.keywords.miss`. The bar's value is the `met` count; its text is
  `job.keywords.count` when nothing is similar, else `job.keywords.countSimilar`.
- `NiceToHave`: the same three classes and suffixes.
- `jobs.css`: `.job-kw li.is-part` is half filled, like `.job-dot.is-partial`:
  `background: linear-gradient(90deg, var(--color-good-soft) 50%, var(--color-paper) 50%); border-color: var(--color-good);`

Copy:

| key | en | ro |
|---|---|---|
| `job.keywords.similar` (new) | ` (something similar on your CV)` | ` (ceva asemănător în CV)` |
| `job.keywords.countSimilar` (new) | `{n} of {total}, plus {similar} similar` | `{n} din {total}, plus {similar} asemănătoare` |
| `job.keywords.legend` (changed) | `Green: on your CV. Half green: something similar is. Dashed: not there yet.` | `Verde: în CV. Pe jumătate verde: ceva asemănător. Linie întreruptă: încă nu apare.` |

Acceptance tests (`job-score.test.tsx`, its fixture unchanged):
- Keywords: bar `aria-valuenow` "1", `aria-valuemax` "3", `aria-valuetext` "1 of 3, plus 1 similar"; chips
  `["SQL (on your CV)", "dbt (not on your CV yet)", "Excel (something similar on your CV)"]`, classes
  `["is-has", "is-miss", "is-part"]`.
- A keyword labelled `similar` is `is-part`; a guessed `met` keyword is `is-part`; a guessed `missing` one is `is-miss`.
- Without a similar keyword the bar text is "1 of 2".
- Nice-to-have: French labelled `similar` → `["French (something similar on your CV)", "Tableau (on your CV)"]`,
  classes `["is-part", "is-has"]`.
- Must-haves: a must labelled `similar` is in "Partly on your CV · 1" with the half dot; a guessed `missing` must is in
  "Not on your CV yet · 1".

Out of scope: the score card, the job list, the tailoring screens.

## Task 4: The final page agrees with the score

Goal: the final page counts keywords as exact, similar and missing, and shows each must-have as covered, partly
covered or not covered, by `labelState`. The title counts only the must-haves not covered at all (the ones that cap the
score); when none is missing but some are partly shown, it says so.

Scope:
- files: `apps/web/src/tailor/KeywordsStep.tsx`, `apps/web/src/tailor/DoneScreen.tsx`, `apps/web/src/tailor/TailorFlow.tsx`,
  `apps/web/src/tailor/keywords.test.ts`, `apps/web/src/tailor/done-screen.test.tsx`, `apps/web/src/i18n/en-tailor.ts`,
  `apps/web/src/i18n/ro-tailor.ts`, `apps/web/src/styles/tailor.css`
- new_files: none
- deps: Task 2
- size: ~60 lines plus tests

Interfaces:
- `keywordsOf(score: MatchScore | null): { has: string[]; similar: string[]; missing: string[] }`, by `labelState`.
- `mustHaves(final, job): { text: string; state: LabelState }[]` (was `met: boolean`).

Rules:
- Title: no must-haves → `titlePlain`; any `missing` → `titleOpenOne` / `titleOpenMany` with n = the missing count;
  else any `partial` → `titlePartlyOne` / `titlePartlyMany`; else `titleMet`. Lead: `leadOpen`, `leadPartly` or
  `leadMet` in the same order.
- A `partial` must-have row: its text, the pill `tailor.finish.partly` (plain `ui-pill`), and "Change my answer" when
  `onAnswers` is given. `met` and `missing` rows as today. Dots: `tailor-dot is-met`, `tailor-dot is-partly`
  (half filled), `tailor-dot`.
- "Must-haves shown: a → b" counts `met` only, before and after.
- Keywords line: total = has + similar + missing; with any similar after tailoring, `tailor.result.keywordsSimilar`,
  else `tailor.result.keywords` as today.
- The room bar (`TailorFlow`) shows `has` of the same total.

Copy:

| key | en | ro |
|---|---|---|
| `tailor.result.keywordsSimilar` | `Keywords from the ad: {a} of {total} → {b} of {total}, plus {s} similar` | `Cuvinte-cheie din anunț: {a} din {total} → {b} din {total}, plus {s} asemănătoare` |
| `tailor.finish.titlePartlyOne` | `Your CV shows every must-have, one of them only in part` | `CV-ul tău arată toate cerințele obligatorii, una doar în parte` |
| `tailor.finish.titlePartlyMany` | `Your CV shows every must-have, {n} of them only in part` | `CV-ul tău arată toate cerințele obligatorii, {n} doar în parte` |
| `tailor.finish.leadPartly` | `A clearer line or a changed answer can show the rest in full.` | `Un rând mai clar sau un răspuns schimbat le poate arăta pe deplin.` |
| `tailor.finish.partly` | `Partly covered` | `Acoperită parțial` |

Acceptance tests:
- `keywordsOf` of `[k:SQL met, k:dbt partial, k:Excel missing, r0 met]` → `{ has: ["SQL"], similar: ["dbt"],
  missing: ["Excel"] }`; a `similar` keyword and a guessed `met` one go to `similar`; `keywordsOf(null)` →
  `{ has: [], similar: [], missing: [] }`.
- The existing keywords test of the final page now reads "Keywords from the ad: 1 of 4 → 2 of 4, plus 1 similar".
- Final r0 `partial`, r1 `met`, with `onAnswers` → heading "Your CV shows every must-have, one of them only in part";
  the r0 row has "Payroll accuracy", "Partly covered" and a "Change my answer" button.
- The existing "names a must-have the CV does not show" test uses r0 `missing` and keeps its expectations.
- r0 `missing`, r1 `missing` → "2 must-haves aren't covered yet"; r0 `missing`, r1 `partial` → "One must-have isn't
  covered yet".
- A must-have labelled `similar`, and a guessed `met` one, show as partly covered; "Must-haves shown" does not count
  them.

Out of scope: `Insights` and `keywordInsights` (already three states), the questions screen.

## Task 5: After pasting an ad, its job page opens

Goal: "Add this job" with a new ad goes straight to `/jobs/<id>`, where the job page shows it being read. The jobs list
is marked stale so it is fresh when the person goes back. A duplicate or an error keeps the dialog open, as today.

Scope:
- files: `apps/web/src/jobs/AddJobDialog.tsx`, `apps/web/src/jobs/JobsPage.tsx`, `apps/web/src/jobs/jobs-page.test.tsx`
- new_files: none
- deps: none
- size: ~25 lines plus test changes

Interfaces:
- `AddJobDialog` prop `onAdded(id: string): void`, called with the new job's id; the dialog no longer calls `onClose`
  after a new job.
- `JobsPage.added(id)`: `void queryClient.invalidateQueries({ queryKey: ["jobs", userId] })`, then
  `navigate(`/jobs/${encodeURIComponent(id)}`)`. Its focus and poll-restart lines go (the page is left).

Acceptance tests (`jobs-page.test.tsx`; the `jobs-api` mock gains whatever the job page calls, left pending):
- After a new job is added, `router.state.location.pathname` is `/jobs/new`.
- From `/jobs?add=<link>` (the extension's way in), the dialog opens with the link and, once sent, the job page opens.
- "keeps a duplicate open with a link to the existing job" and the error tests pass unchanged.
- "adds, disables submit while sending, refetches and clears the dialog" becomes "adds, disables submit while sending,
  then opens the job's page".
- Tests that used an add only to start a list refetch ("keeps every loaded page…", "waits for a running refetch…")
  start it with the reading poll instead (fake timers, a job still being read), and keep their assertions. Tests of
  what an add did to the list page itself (focus after a first add, the poll restarting after an add) are removed:
  that page is left.

Out of scope: the job page itself (it already polls a job being read every 3 seconds).

---

## End of the part

1. Whole-branch review on Opus (high), as `claude-build` says, base = `74a50adc` (the design commit).
2. `npm run lint`, `npm run typecheck`, `npm test` from the worktree; push `claude/project-thread-wcmmrk`; draft PR.
3. When the checks pass: merge into main, publish the API (with the new `vars`) and the site, and check
   resumora.pages.dev and `/api/health` serve the new version (project rule). If auto mode blocks the merge or the
   publish, ask Cosmin once.
4. Project memory: how to set `AI_PROVIDER_ORDER` back when OpenRouter or OpenAI is recharged.
