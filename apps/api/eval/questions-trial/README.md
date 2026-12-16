# Questions trial

Checks the wording of the new question rows against today's questions, on the bar of design 9
(`docs/superpowers/specs/2026-12-09-tailoring-score-questions-design.md`): the wording ties or beats today's. Which
rows there are and their order is code, tested by unit tests; the trial only reads what the wording call may change.
So the two wordings are compared on the labels both asked about (see the bars).

- **Pairs:** the six of `eval/tailor/fixtures.json` with the keywords of `eval/score-trial/pairs.json`, plus one local
  pair when `EVAL_REAL` names it. The six are asked in their CV's language. The app writes the questions in the
  language the person uses it in, so the local pair is asked in that one when `EVAL_REAL_LANGUAGE` names it.
- **Per pair:** one score (the new match score, on the recruiter view), so both wordings get the same labels. Then 5
  runs of the new rows (`buildRows`) and 5 of today's questions (`control.ts`: the live prompt, message, reply shape
  and keep rules, frozen at `abf8400a`), in turn, in the same hour, with nothing kept between runs.
- **Kept answers:** each run of the new rows starts from the answers `known.json` gives the pair's person, by name:
  some are another name or spelling of one of the job's keywords (the row may come back filled in), some are only
  related to one (no row may). They were set by hand before any run, and none is in a prompt. A local pair has none.
- **Grader** (`grader.ts`): one call per run and wording, on the stronger model when the provider has one, without
  being told which wording it reads. Three yes-or-no answers per question: it asks about one thing; it can be
  answered without knowing this job; its skill names what it asks about, as a CV would. The answers are in the
  report as they came back, and what they add up to is worked out in code.

Counted: the tick-the-roles questions a person is asked. A row that comes filled in, a language's level and a
certificate are not questions of the wording.

| Bar | Pass |
|---|---|
| Questions with three yeses from the grader, of the ones about a label both wordings asked about in the same run, over all pairs and runs | new at most 3 points under today's |
| Questions of at most 12 words that start as asked ("Did you", "Have you"; in Romanian "Ai") | new at most 3 points under today's |
| Runs of the new rows in which a requirement's row did not come back (a failed wording call is one) | 0 |
| Rows filled in from a kept answer that is about something else | 0 |

Why the graded bar is on the labels both asked about: code chooses the new rows, every must-have's line among them,
the hard ones included; today's prompt chooses its own questions and leaves those out. A share over all questions
measures that choice together with the wording (the first run, 16 Dec 2026: 61% against 67% over all questions, 62%
against 59% on the labels both asked about). The bar was set after that run and before the second one. A new row
that stands for a line and its keyword is one of them when today's wording asked about either.

Also reported, without a bar: the graded share over all questions, and on the questions only one wording asked; the
kept answers that should have filled a row in and did not; the rows without a keyword that came back under one name
in all 5 runs; the certificates' names; every question of both wordings; and the calls and cost by part (prices from
`eval/providers.ts`). The local pair's questions are read by hand as well: the questions only the new wording asks
have no bar but that reading.

## Run it (real AI, paid)

Say the number of calls and the cost to Cosmin first. With 7 pairs: 7 scores (each may add one similar check), 70
wording calls and up to 70 grader calls; a failed call is tried once more. Run on Claude only:

```
$env:EVAL_PROVIDER = "anthropic"
$env:EVAL_DEV_VARS = "<a checkout's apps/api/.dev.vars>"
$env:EVAL_REAL = "<a local JSON file: { id, cv, job }>"
$env:EVAL_REAL_LANGUAGE = "<the language that person uses the app in, when it is not the CV's: ro, en, ...>"
$env:EVAL_PAIR = "<one pair's id, for a short run of that pair alone>"
npm run eval:questions
```

From `apps/api`. The keys are read as in the other trials and never printed. `EVAL_REAL` is optional: the person's
Base CV and a job of theirs, read once from the database into a local file that is never committed. The report is
`node_modules/.cache/eval/questions-trial.md` (outside git, since its questions can be about that CV); the screen
gets it without the list of questions. The run fails when a bar fails.

`EVAL_REAL_LANGUAGE` and `EVAL_PAIR` are optional too. Together they give a second look at the local pair in
another language (5 wording calls of each kind, up to 10 grader calls, one score); the bars then hold for that pair
alone, and the report is `questions-trial-one.md`, so the full run's report stays.

## In `npm test`

`test/questions-trial.test.ts` checks the measures, `known.json`, the frozen keep rules and the run with a stand-in
model: no provider, no cost.
