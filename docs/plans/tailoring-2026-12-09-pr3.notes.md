# Tailoring PR 3 (questions, answer bank, keywords): notes before the plan

Paused on 15 Dec 2026, 17:01 UTC, at the owner's request. Nothing of PR 3 is built: no plan file, no code, no PR.

- Spec: `docs/superpowers/specs/2026-12-09-tailoring-score-questions-design.md`, sections 6.6–6.10, 7, 9, 10.
- Plan format to copy: `docs/plans/tailoring-2026-12-09-pr2.md`.
- Next step: write `docs/plans/tailoring-2026-12-09-pr3.md` from these notes, then build it with `claude-build`.

## Calls settled while reading (each goes under "Calls this plan makes")

1. **Where answers change the copy.** Level, certificate and Skills-fallback answers are applied by one pure,
   idempotent function called in `finishRun` (write-step.ts) before `settle` and the score. Not "before the roles":
   the writers read the source CV, never the copy; `prepareRun` translates only while the copy equals its snapshot, so
   an earlier write would skip the translation; `mergeStep` replaces `review.skills` at the skills step;
   `restartWithSteering` resets the copy, so answers are applied again in every run. Server-side, so an old web tab
   gets it too. Limit: it runs after the two-page fit (a download fits its file again).
2. **Answer values, no schema change.** Level: `value` "A1".."C2", `via: "option"`, no `use`. Holds yes: `value: "Yes"`,
   no `use`. Any no ("I don't speak it" too): `value: "No"`, `use: "none"`. Level and holds rows get `scope: "all"`.
3. **Guards those values need.** `passProposals` and `ticked` (section-pass.ts) must take only `kind === "skill"` rows,
   else a level answer reaches the writers as "Yes, in the roles ticked". Web `nothingNew` must count a level or
   holds answer as something new.
4. **Known rows carry their answer on the question** (`known`, `from: "bank" | "enrich"`, plus the stored answer and
   role ids), not in `run.answers`: `ask()` in TailorFlow skips the screen when every question has an answer, and an
   enrichment pre-fill must be seen before it is sent.
5. **Rows are chosen in code before wording.** At most 20 new rows by points, then must-have, then the keyword's place
   in the ad; known rows are extra. One `tailor_questions` call words the new use rows. A row the call finds answered
   under another name (`answeredBy`, or its `skill` is a bank key) moves to "Deja știm"; its place is not refilled.
   A row with a requirement that does not come back fails the call (502, Try again), as the scorer does; a
   keyword-only row that does not come back uses its term as text and skill.
6. **Bank keys.** Use: `sameSkill(first keyword term of the row, else the worded skill)`. Level:
   `lang:<folded English name>`. Holds: `cert:<sameSkill(name)>`.
7. **Holds rows are named by the wording call**, checked with `hasTerm` against the requirement's line; no verified
   name means no row (the final page names it, as today). Departs from "holds rows need no AI": the ad's line is a
   sentence, and a sentence must not land in the CV's certificates.
8. **Level rows.** One per language a not-met language requirement names and the CV lacks at that level. Needs two
   exports in `languages.ts`: `languageGaps(requirement, cvLanguages): string[]` and `languageName(english, locale)`
   (31 languages × 6 locales, with diacritics; test: `languagesIn(display)` gives the English name back). The web
   builds the sentence ("{language}: ce nivel ai?").
9. **The draft's language is the app's language** (the `x-interface-language` header, as today's questions), not the
   tailored CV's: rows do not depend on the CV language, so another CV language still uses the draft. The draft is
   kept after use and matched in `askGaps` (the run's first gap-questions call), not in `startTailoring`.
   POST `/jobs/:id/questions` goes in `tailorRoutes`, answers at once when a matching draft exists; the web memoizes
   the request per job and `ask()` waits for it.
10. **Enrichment pre-fill** reads a role's `facts.items` and the answers of its notes without `jobId` that do not
    start with a no (`NEGATIVE` in section-pass.ts).
11. **Skills fallback names**: the row's keyword terms that stand in the question's text or skill, else the row's
    skill; only for a row with a keyword or a `skill`-category requirement. Entry:
    `review.skills["new-skill:<name>"] = { kept: true, inferred: false, reviewed: false, text: name }` (the existing
    Remove works; the recruiter view keeps it, so code finds the keyword).
12. **A keyword joins a requirement's row only when that requirement has a row** (education has none: the keyword
    keeps its own use row).
13. **One-time import**: with an empty bank, the person's earlier runs are read (new repo method), newest per key;
    a stored "similar" reads as no.
14. Smaller: `splitByCode` calls `findTerm(texts, [term, ...forms])`; `KeywordsSchema` becomes
    `{ keywords: [{ term, also }] }`; `AnswersBodySchema` cap rises from 12 to 120; `raisedBy(score, job, refs)` is
    exported from tailor-insights.ts for the row order; `answer_bank` joins `USER_TABLES`, `question_drafts` does not.

## Still to read before the plan

`packages/shared/src/languages.ts` and `tailor-insights.ts` (exact exports), `packages/shared/src/tailor.ts`
(`QuestionSchema.options`), `apps/api/eval/keywords/run.eval.ts` and the design's section 9 bars for `job_keywords`,
where `JOB_PROMPT_VERSION` is used, `apps/web/src/jobs/JobPage.tsx` (where the draft request fires).

## Task split (draft)

1. Shared: question fields, `keywordForms`, language gaps and names, `raisedBy`.
2. `job_keywords` prompt with `also`, forms in the score, registry version.
3. Migration (`answer_bank`, `question_drafts`), pgTAP, repo methods, account export.
4. Rows built in code: kinds, grouping, order, the 20, known rows from the bank and the enrichment, the import.
5. `tailor_questions` wording call and prompt (group, answeredBy, certificate name), registry version.
6. Answers saved to the bank; answers applied at the finish; the section-pass guards.
7. Draft route and its use by the run's questions.
8. Web: one list, level and holds rows, "Deja știm" with "Schimbă", the job page's background request.
9. Trial script for the wording, with a same-hour control.
