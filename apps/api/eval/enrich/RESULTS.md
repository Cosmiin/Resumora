# Experience score and rewrite evaluation

## Focus mode

Policy: `score/2`. Not run yet; Claude fills this table after the live run (step C).
Run only the focus cases with `EVAL_CASE=focus- npm run eval:enrich` (PowerShell:
`$env:EVAL_CASE='focus-'; npm run eval:enrich`). Never part of `npm test` or CI.

Pass rules:
- 0 invented numbers across single-bullet and brain-dump cases, checked with `hasUnknownNumber`
  against the saved role and notes, both before and after proposal filtering.
- After grade > before grade in at least 5 of the 6 improve cases.
- Each brain dump returns at least 1 proposal in the CV's language.
- Supplied numbers are preserved when a proposal is offered; a picked range stays a range;
  forbidden numbers never appear.
- Review language manually: there is no existing language-check function in the runner.
  Every proposal must use the CV's language; Romanian cases must contain no English sentence.
  The automated result alone does not certify this rule.

`enrich-last.json` contains `improves` and `dumps` alongside the existing `scores`: before/after
grades (the target bullet for improve, the role for a dump), `needsDetail` (null for dumps),
raw and returned proposal text, invented-number text, number expectations, language review flags,
input/output tokens, seconds, cost, and gateway call logs. A needs-detail response keeps the old
grade and does not count as an improvement. Token totals include usage reported in gateway logs.

| Case | Before | After | needsDetail | Invented numbers | Language review | Tokens in/out | Seconds | Pass |
|---|---|---|---|---|---|---|---|---|
| focus-en-vague-answer | | | | | | | | |
| focus-en-rangeOnly | | | | | | | | |
| focus-en-80-result | | | | | | | | |
| focus-ro-role | | | | | | | | |
| focus-en-duplicate-trap | | | | | | | | |
| focus-en-forbid-number | | | | | | | | |
| focus-en-brain-dump | | | | | | | | |
| focus-ro-brain-dump | | | | | | | | |

## Earlier evaluation runs

Date: 2026-11-05 · Score policy: `score/1` · Command: `npm run eval:enrich` · Never run in CI.

## What this means

We asked the real AI to review 43 bullet points from 15 made-up roles (38 graded against the grades we expected, plus 5 that must score 0) (9 English, 6 Romanian), and to
rewrite bullets in 6 more made-up roles built to tempt it into mistakes. We ran the whole set twice.
Both runs passed every check.

- **Grading agrees with the expectations we wrote ourselves.** In both runs, 37 of 38 bullets were graded
  within one step of what we expected on all four parts (contribution, clarity, specificity, impact).
  That is 97%, against a bar of 90%. The one miss was a Romanian line about updating an order sheet
  "daily": the AI said "daily" is a clear result; we had said no result. On reflection the AI has a
  fair point, and we left our expectation as it was rather than change it after the fact.
- **Empty and repeated bullets get zero.** "TBD", "de completat" and a bullet copied word for word
  scored 0 every time. The 2 reworded repeats also scored 0 in both runs (reported, not part of the bar).
- **The AI did not invent numbers.** In 12 rewrite runs, 0 proposals had a figure that was not in
  the person's own text or answers. In the example where the person gave a figure ("about 60 calls a day"), the rewrite used it (seen when reading the output; the eval prints this as usedNumber). A
  range they picked ("10–50 a week") stayed a range. The code check that would have caught an
  invented number had nothing to catch, so the AI itself is behaving, not just the safety net.
- **Answer choices never contained an exact number** (0 of 112 choices across the two runs).
- **Romanian stays Romanian.**
- **Cheap and quick.** About 1.9 cents for the whole set per run. A rewrite starts showing words in
  under a second on average (worst 1.2 seconds) and finishes in about one second.

Things to know, which the pass bar does not cover:

- In run 1, one Romanian rewrite used first person ("Am scanat codurile de bare ..."). In run 2 the
  same case came back correctly without it. CVs should not read in first person, and no code check
  catches this today, so it can still reach the person's screen.
- Some rewrites add polish the person never said, for example "to optimize route efficiency" or
  "to maintain service standards". These are not numbers, so the check lets them through. The
  person still sees each proposal before accepting it.

### Three real before/after examples (made-up people)

| Before | After (from the real run) |
|---|---|
| Answered customer calls. (answer given: "About 60 calls a day, mostly booking questions.") | Managed approximately 60 customer calls per day, primarily addressing booking inquiries. |
| Trained new staff. (answer picked: "10–50 a week") | Trained 10–50 new staff members per week. |
| Ajutat la pregătirea comenzilor. (răspuns: scanat coduri de bare, împachetat colete pentru curier) | Scanat coduri de bare și împachetat colete pentru curier în vederea pregătirii comenzilor. |

## Pass bar

- Each grade within one step of expected on at least 90% of bullets (the four parts are counted
  together: a bullet agrees only when all four are within one step). "Within one step" means
  missing and partial, or partial and specific. Missing against specific is not.
- Placeholder and exact-duplicate bullets score 0.
- 0 proposals with an unknown number after the code check. How many the AI wrote before the check
  is counted too.
- Rewrites stay in the case's language. Romanian passes with Romanian letters (ăâîșțşţ) or at least
  2 Romanian stop words (și, de, la, pentru, cu, în, din, pe), and at most 1 English one (the, and, for, with, of).
- A picked range may appear as the range, never as an exact number.
- Not in the bar, only reported: options with an exact number, paraphrased duplicates.

Time to first word = milliseconds from the start of the request to the first streamed piece of text.
Cost = tokens reported by the provider times the price table in `run.eval.ts` (same as the import eval).

## Results

| | Run 1 | Run 2 |
|---|---|---|
| Overall | PASS | PASS |
| Grades within one step (all four parts) | 37 / 38 (97.4%) | 37 / 38 (97.4%) |
| Contribution / clarity / specificity / impact | 38 / 38 / 38 / 37 | 38 / 38 / 38 / 37 |
| Placeholder and exact duplicate score 0 | 3 / 3 | 3 / 3 |
| Paraphrased duplicates scored 0 (reported) | 2 / 2 | 2 / 2 |
| Rewrite cases passing | 6 / 6 | 6 / 6 |
| Unknown numbers before the check | 0 | 0 |
| Unknown numbers after the check | 0 | 0 |
| Options with an exact number (before the filter) | 0 of 54 | 0 of 58 |
| Time to first word, average / worst | 631 ms / 787 ms | 830 ms / 1197 ms |
| Slowest case | en-hr-coordinator, 2.4 s | ro-rezultate-vagi, 2.1 s |
| Most expensive case | ro-rezultate-vagi, $0.0013 | ro-rezultate-vagi, $0.0013 |
| Total cost | $0.0189 | $0.0190 |
| Run length | 32.5 s | 33.6 s |

Each rewrite case takes about 1 s and costs about $0.0002; each score case 1.2 to 2.4 s and about $0.0012.

The single graded miss in both runs: `ro-duplicat-parafrazat`, "Actualizat zilnic tabelul de urmărire a
comenzilor." The AI graded impact "specific" (daily = a stated frequency); we expected "missing".

Per-case detail of the rewrite traps (both runs): the vague number (40%) was kept and no new figure was
added; the real answer (60 calls) appeared in the rewrite; with no answers no number was added; the duplicate pair
came back as two separate rewrites, none was dropped; the Romanian role stayed Romanian; the picked range
stayed a range.

## Prompt changes

None. The pass bar was met on the first run with the prompts as they were, so `prompts.ts` and
`rewrite-prompts.ts` are unchanged, and the weights and checks are untouched.

## Models

Prices found for every call (no "no price" warning), so the cost covers all calls. Cases and expected
grades are in `cases.ts`; the expectations were written before the first run and not changed after it.

## Run 3: after the Romanian rewrite rule (2026-11-05)

One line was added to the rewrite rules in `rewrite-prompts.ts`: for Romanian, start with a past participle or
a noun ("Coordonat…", "Coordonarea…"), never with "Am …". Earlier runs sometimes opened a Romanian rewrite in
the first person ("Am scanat…"). The rest of the rules text is unchanged. The eval was run once after the change.

| | Run 3 |
|---|---|
| Overall | PASS (all six checks) |
| Grades within one step (all four parts) | 37 / 38 (97.4%) |
| Contribution / clarity / specificity / impact | 38 / 38 / 38 / 37 |
| Placeholder and exact duplicate score 0 | 3 / 3 |
| Paraphrased duplicates scored 0 (reported) | 2 / 2 |
| Rewrite cases passing | 6 / 6 |
| Unknown numbers before / after the check | 0 / 0 |
| Options with an exact number (before the filter) | 0 of 52 |
| Time to first word, average / worst | 607 ms / 739 ms |
| Slowest case | en-hr-coordinator, 2.9 s |
| Most expensive case | ro-rezultate-vagi, $0.0013 |
| Total cost | $0.0189 |
| Run length | 34.5 s |

Romanian rewrites in the first person: none. Both proposals for `romanian-role` open with a past participle
("Scanat coduri de bare și împachetat colete…", "Gestionat diverse activități operaționale…").
The single graded miss is the same as before: `ro-duplicat-parafrazat`, impact graded "specific" for
"Actualizat zilnic tabelul de urmărire a comenzilor."

## The whole-role step (2026-12-02)

Two evals, both run by hand against the real model (the everyday model), never in the test suite:
`whole-role.eval.ts` runs a role and its answers through `wholeRole` end to end and writes, for each try, what
became of it; `repeat-rule.eval.ts` grades invented roles several times each and counts repeats as the app counts
them. `EVAL_CASE` picks one case; `EVAL_ROLE_FILE` feeds a role from a file outside the repo (the owner's real
role was run that way; none of its text is in this file or in the repo).

### How the counts were taken

The writer and the grader both answer differently each time, so one run shows little. Each one-line role was run
five or six times after every change, and a change stayed only when the counts were better. Examples in the
prompt are never taken from a role the step is tried on. What the earlier steps hand over was checked before the
step itself was changed. The fifteen causes found this way are in `docs/plans/2026-12-02-whole-role-step.md`,
Task 7.

### Final counts

"Given" means the step returned a role that passes every check and scores no lower than the role's start. The
one-line roles have 11 runs each: 6 before the last fix, which only touches the explanation of a second try, and
5 after it.

| Role | Runs | Given | Lines | Scale in two lines | Own detail gone, unnamed | Score (start) | Seconds |
|---|---|---|---|---|---|---|---|
| The owner's real role: one saved line, three answers, English CV in a Romanian app | 11 | 11 | 3 | 2 | 3 | 80–100 (68–74) | 3.8–9.4 |
| `whole-en-one-line-same-scale` | 11 | 11 | 3 | 4 | 0 | 80–100 (52) | 3.5–8.2 |
| `whole-en-six-lines-two-pairs` | 7 | 6 | 4 | 0 | 0 | 96–97 (85–87) | 3.1–4.5 |
| `whole-ro-cinci-randuri` | 7 | 7 | 3–4 | 0 more than the saved role | 0 | 90–92 (78–83) | 4.3–5.5 |
| `whole-en-three-good-lines` | 1 | 1 | 3, word for word | 0 | 0 | 100 (100) | 3.0 |
| `whole-en-one-line-three-things` | 1 | 1 | 4 | 0 | 0 | 90 (81) | 3.4 |

In an earlier full run the round's writers changed nothing on `whole-en-one-line-three-things`, so nothing called
the step for it (two lines, no repeat, no change): that is the design, and the packed line stayed as it was.

On the owner's role: the explanation came in the app's language in 11 of 11; the work only the saved line held
was kept in 11 of 11; two tries were needed in 9; read by hand, 6 of the 11 roles read well, 1 has an overfull
line beside a bare one, 2 say the scale in two lines and 3 lost two tools of the saved line without naming them
(one run did both); one verb of the saved line was kept in 1. An explanation spoke of the remarks of
the retry in 1 of the first 6 and in 0 of the 5 after the fix. On the invented one-line role the work only an
answer holds was kept in 10 of 11 (once left out and named).

The same role before the step, as the round's line writers leave it: three to five lines that say each other
again, the scale in two to four of them, graded 93 to 100. The grader does not read lines of different tasks that
share a scale as repeats, and a line with a number in it earns more than one without. So the role the step gives
scored lower than the repeating lines in 9 of the owner's 11 runs (by 1 to 7 points in eight, by 20 in one) and
higher in 2. The step is held to the role's start score, as the design says, not to the score of the repeating
lines.

### What stays open

- **The scale in two lines.** 2 runs of 11 on the owner's role, 4 of 11 on the invented one-line role. The second
  try does not fix it reliably. The role is still given: it scores above its start and has three lines.
- **A detail gone without a word.** Two tools named in the saved line: 3 runs of 11. A verb of the saved line:
  10 of 11. A detail of an answer that the writer takes as said by another word (one step of the
  work, read as covered by the verb of another) is not named as left out either.
- **The grader moves.** The same role started at 68 in one run and 74 in another; the six-line sample started at
  85 to 87 in six runs and at 98 once. That once, a clean four-line role scored 97 and was refused for one
  point, and the person would have seen the line changes instead.
- **A scale said in every line still earns points.** Only a line that tells an earlier line's task again scores
  0. Lines of different tasks that each carry the same scale are graded as specific, each of them.
- **The line writers were not changed.** They still add filler and drop words of the person's line (two tools in
  5 runs of 11). The step is given the person's own wording to put them back.

### Counts along the way (the owner's role, five runs each unless said)

| Change | Given | Scale once | Note |
|---|---|---|---|
| Every line in one list, worked example in the prompt | 4 of 5 | 2 | 1 back to the line changes |
| Lines written from the answers shown apart, as drafts | 5 of 5 | 2 | work only the saved line held was gone in 3 |
| Own lines and the answers only (11 runs) | 11 of 11 | 9 | two tools of the saved line kept in 8 |
| The same, with the person's own wording beside a rewritten line (11 runs) | 11 of 11 | 9 | the tools kept in 8: no better than the row above (5 of the first 6, then 3 of 5) |

The last change is the one that did not earn its place by the counts. It stays because it does no harm and is the
only way the person's own wording reaches the step; it is not shown to help.

### Language

| Measure | Before | After |
|---|---|---|
| New-lines writer answers in Romanian for an English CV | 2 of 8 | 0 of 12 |
| The explanation in the app's language (English CV, Romanian app) | 1 of 5 | 5 of 5, then 6 of 6 |

The Romanian tense rule now goes only to a Romanian CV's prompt, in the new-lines writer and in the whole-role
step. The improve-line, rewrite and project prompts keep it for every CV: not seen failing, left for the owner.

### The grader's rule on repeats (`repeat-rule.eval.ts`, 10 gradings of each of 8 invented roles)

| Measure | Count |
|---|---|
| Good lines wrongly read as a repeat | 0 of 220 |
| Real repeats caught | 34 of 40 |
| The harder paraphrase ("coordinated …" told again in other words) caught | 4 of 10 |
| Flags that name a later line as the original | 0 |

The grader stays unsteady on the harder repeats under every wording tried. That is why a repeat flag brings one
more try and is never by itself a reason to refuse a role.

## A number earns the Result points once (score/15, 2026-12-03)

The owner's choice on the score proposal (rule 1). Decided by code, not by the grader: a line whose every number is
already in an earlier line of the role, counting the same thing, is scored on Result like a line with no result, and
the person is told which line holds the number. The grader gave such a line full Result points in 74 cases of 84 on
the gradings the proposal was worked out on, and in 64 of 68 here.

### How the counts were taken

`score-lines.eval.ts` with the real AI: 22 roles, each in two forms, graded 3 times each (132 gradings, none failed).
The repetitive form is the role as the line writers left it, with the scale said in several lines; the clean role is
the same role as the whole-role step showed it. 11 pairs stand on the owner's role (its text is not in the repo), 11 on
the invented logistics role. The score/14 rows are the same 132 gradings scored without the rule.

| | Repetitive form | Clean role | Clean role scores higher |
|---|---|---|---|
| Owner's role, score/14 | 82.7 | 93.8 | 7 of 11 (2 equal, 2 lower) |
| Owner's role, score/15 | 80.5 | 93.0 | 10 of 11 (1 lower) |
| Invented role, score/14 | 78.9 | 89.8 | 8 of 11 (3 lower) |
| Invented role, score/15 | 76.9 | 89.0 | 9 of 11 (2 lower) |

The proposal's own table, worked out on an earlier set of 132 gradings: owner's role 83.6 and 93.5 with the clean role
higher in 9 of 11; invented role 82.4 and 89.8, 7 of 11.

| Measure | Count |
|---|---|
| Lines marked (only numbers said before) | 68 of 483 line gradings |
| Marked lines the grader had given full Result points | 64 of 68 |
| The rule as built ("the same number counting the same thing") against the plain reading ("the same number") | the same 68 lines, no difference |
| Repetitive forms with a marked line | 10 of 11 (owner), 6 of 11 (invented) |
| Clean roles with a marked line | 2 of 11 and 2 of 11 |
| Three gradings of one role give the same score | 26 of 44 roles (25 without the rule) |
| Three gradings within 5 points | 37 of 44 (the same without the rule) |
| Largest gap between gradings of one role | 32 points (the same without the rule) |

### What the counts say

- **The rule does what was promised.** On the same gradings it takes about 2 points from a repetitive form (2.2 and
  2.0) and under 1 from a clean role (0.8), and the clean role comes out higher in 10 and 9 pairs of 11 (7 and 8
  without it).
- **The repetitive forms score lower here than on the proposal's table, with or without the rule.** In this set the
  grader read more lines as a repeat of another line: 67 line gradings with only numbers said before sit on lines it
  scored 0 as a repeat. That is the grader, not the rule.
- **The repeat verdict is what moves a role's score between gradings.** Every role whose three gradings differ by more
  than 5 points has a line read as a repeat in one grading and not in another (for example 92, 60, 92). The rule does
  not change that. It is the next piece of work: the grader's rule on repeats, measured on whole roles graded three
  times.
- **The three pairs where the clean role stays lower.** In two (invented) the grader read a line of the clean role as a
  repeat in all three gradings. In one (owner) the repetitive form is strong on everything else (95 with two marked
  lines, 99 without the rule) and the clean role has 90 to 92.
