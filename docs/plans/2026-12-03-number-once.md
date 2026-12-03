# A number earns the Result points once: build plan (score/15)

Chosen by the owner on 3 Dec 2026 on the proposal page ("Regula 1: o cifră aduce puncte o singură dată"). Build mode: `claude-build`.

**Goal.** A scale said in several lines of a role stops earning the Result points in each of them. The points go to the first line that says the number; a later line with no number of its own, only one said already, is scored on Result like a line with no result, and the person is told which line already holds the number.

**Why in code.** The grader gives a line that only repeats an earlier number full Result points in 74 cases of 84 (132 gradings of the 22 trial roles, 3 Dec 2026). The rule reads the numbers in the lines, so it gives the same answer on every grading.

**What was promised on the page.** The CV's text does not change. Every role is scored again once (new score policy). A line with a number of its own keeps its points. The line's tip reads like "«10–25» e deja în rândul 1. Spune-l o singură dată." (Romanian and English) in place of the tip that asks for a result. Measured on the page's table: his role 83.6 (repetitive form) and 93.5 (clean role), the clean role higher in 9 runs of 11; the invented role 82.4 and 89.8, 7 of 11.

**My call, not on the page.** "The same number" means the same number counting the same thing: the number is said before only when an earlier line holds it followed by a same word ("40–60 outbound shipments" and "40–60 weekly shipments" share "shipments"; "3 projects" and "a team of 3" share nothing). Without this, a line with "a team of 3" would lose its points because another line says "3 projects". On the 132 stored gradings both readings hit the same 40 lines, so the page's numbers stand.

**Tech.** TypeScript, zod, React 19, Vitest. No new dependency, no model or provider change, no prompt text change, no migration.

## Global constraints

- Every new text exists in English and Romanian (`apps/web/src/i18n/en-basecv.ts`, `ro-basecv.ts`); no text bypasses `t()`.
- A stored result older than score/15 still parses (the new field is optional).
- Never commit the owner's real CV data. Never open secret files.
- The website is published before the API: a result with the new field must not reach a page that does not know it.

## Review focus

1. A number said by chance in two lines about different things ("3 projects", "a team of 3") must keep its points.
2. A range ("10–25") is two numbers: a later line that says the same range again loses the points; a line that says "10–25" and a number of its own keeps them.
3. A line graded again on its own (`mergeGrades`) must get back the grader's own Result grade when the earlier line no longer holds the number, and lose the points when an earlier line gains it.
4. A line that is a duplicate or a placeholder scores 0 as before and carries no mark.
5. The first line that says a number is never marked, whatever its grade.

---

## Task 1: The rule in the score (shared)
```
files: packages/shared/src/enrich.ts, packages/shared/src/enrich.test.ts, packages/shared/src/enrich-checks.ts, packages/shared/src/enrich-checks.test.ts, packages/shared/src/enrich-focus.ts, packages/shared/src/enrich-focus.test.ts, apps/api/src/enrich/grade-context.test.ts, apps/api/src/enrich/routes.ts, apps/api/src/enrich/whole-role.ts, apps/web/src/cv/enrich/order-step.test.tsx
new_files: none
deps: none
size: ~170 lines
```
**Goal.**

`enrich-checks.ts`:
- `countedNumbers(text: string): { number: string; shown: string; words: string[] }[]`: each number of the line as `numbersIn` reads it, `shown` as it is written in the line, and `words`: of the words after it, the first three that have four letters or more, lowercased, cut to their first five letters. The two ends of a range ("40–60 weekly shipments") get the same words.
- `saidBefore(line: string, earlier: readonly string[]): { text: string; line: number } | null`: null when the line has no number, or when one of its numbers is not said before. A number is said before when an earlier line holds the same number with at least one same word. Otherwise `text` is the line's numbers as written, a range joined as it stands ("10–25"; several joined with ", "), and `line` the position, from 1, of the first earlier line that says the line's first number.

`enrich.ts`:
- `SCORE_POLICY = "score/15"`.
- A result bullet may carry `said: { text: string, line: number (>= 1), impact: Grade }` (optional, strict): this line's numbers are all in an earlier line; `impact` here is the grader's own Result grade.
- `buildRoleResult`: for a line that is neither a placeholder nor a duplicate, when `saidBefore(its text, the texts of the lines above it)` is not null, the line's `impact` is stored and scored as `missing`, `said` is set, and the issue is worked out from the counted grades (so a line whose only gap is now Result has issue `impact`, with no tip and no question from the grader, as the existing "issue differs" rule gives). Every other line is as before.
- Coverage (`results`, `order`) is worked out from the grader's own grades, before the rule.

`enrich-focus.ts`: `mergeGrades` hands a stored line back with the grader's own Result grade (`said.impact` when the line has `said`).

The other files only name the policy ("score/14" in comments or test constants): bring them to score/15 where a test compares it.

**Acceptance tests** (`enrich.test.ts`, `enrich-checks.test.ts`, `enrich-focus.test.ts`):
- three lines graded all specific, "Consolidated budgets across 10–25 departments.", "Led reporting across 10–25 departments.", "Analysed variances in Excel.": line 2 scores 80 with `impact: "missing"`, `issue: "impact"`, `tip: null`, `question: null`, `said: { text: "10–25", line: 1, impact: "specific" }`; lines 1 and 3 score 100 and carry no `said`; the role's coverage still shows results.
- "Managed 3 projects." then "Led a team of 3.": no `said`, both keep their grade.
- "Served 40–60 outbound shipments a week." then "Booked carriers for the 40–60 weekly shipments.": line 2 is marked (`text: "40–60"`).
- "…for 12 stores" then "…for 12 stores, cutting returns by 8%": line 2 keeps its points (a number of its own).
- a duplicate line and a placeholder line that repeat a number: score 0, no `said`.
- `mergeGrades`: a stored result where line 2 has `said`; line 1 is graded again with a text that no longer holds the number: line 2 comes out with `impact: "specific"`, score 100 and no `said`. And the reverse: line 1 gains the number, line 2 (stored specific, not graded again) comes out marked.
- `RoleResultSchema` parses a stored result without `said` and one with it; rejects `said` with `line: 0`.
- `countedNumbers("for 5,000 EUR a month")` reads the number as `numbersIn` does and gives the word "month".

## Task 2: The tip on the page
```
files: apps/web/src/cv/enrich/tips.ts, apps/web/src/cv/enrich/RoleScoreList.tsx, apps/web/src/cv/enrich/ScoreCard.tsx, apps/web/src/cv/edit/sections/RoleItem.tsx, apps/web/src/i18n/en-basecv.ts, apps/web/src/i18n/ro-basecv.ts
new_files: apps/web/src/cv/enrich/tips.test.ts
deps: Task 1
size: ~60 lines
```
**Goal.** `lineTip(bullet: RoleResult["bullets"][number]): string` in `tips.ts`: for a line with `said` whose issue is `impact`, the text `enrich.tips.said` with `{ number: said.text, line: said.line }`; otherwise `issueTip(bullet.issue, bullet.tip)`. A role's next step (`nextStepOf` in `RoleScoreList.tsx`, `tipsOf` in `ScoreCard.tsx`) and a weak line's tip in the editor (`weakBullets` in `RoleItem.tsx`) use it: the next step looks its line up in `result.bullets` by `nextStep.bulletId` and falls back to `issueTip(nextStep.issue, nextStep.tip)` when the line is not there.

Texts: English `“{number}” is already in line {line}. Say it once.`; Romanian `„{number}” e deja în rândul {line}. Spune-l o singură dată.`

**Acceptance tests** (`tips.test.ts`, and the existing tests of the three screens stay green):
- `lineTip` gives the Romanian and the English sentence with the number and the line for a marked line with issue `impact`.
- a marked line whose issue is `specificity` gets the grader's tip, as today.
- `nextStepOf` for a result whose next step is a marked line gives the new sentence, and the grader's tip for an unmarked one.

## Task 3: The same measurement, with the rule in the app
```
files: apps/api/eval/enrich/RESULTS.md
new_files: apps/api/eval/enrich/score-lines.eval.ts
deps: Task 1
size: ~130 lines
```
**Goal.** `score-lines.eval.ts` (written for the proposal, not yet committed): grades roles listed in a file outside the repo several times with the real AI and saves every line's grades and the role's score. Run it on the same 22 roles in both forms, three gradings each, with score/15, and write the counts into `RESULTS.md` next to the page's table: the mean of the repetitive forms and of the clean roles for the owner's role and the invented role, in how many of the 11 runs the clean role scores higher, and how far three gradings of one role differ. No text of the owner's role goes into the repo.

**Done when** the counts are in `RESULTS.md` and they are read against the page's table before anything is published.
