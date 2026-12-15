# Score trial

Checks the new match score (match/2) against today's on the bars of design 9
(`docs/superpowers/specs/2026-12-09-tailoring-score-questions-design.md`).

- **Pairs:** the six of `eval/tailor/fixtures.json`, each job with keywords picked by hand from its own lines in
  `pairs.json` (a real job gets them from the job reading), plus one local pair when `EVAL_REAL` names it.
- **Per pair:** 5 runs of the new score, each with a store of its own and no earlier score, and 5 of today's
  (`control.ts`: the live scorer and prompt version 2, frozen), in turn, in the same hour.
- **Similar check:** 5 runs, each one call with the 20 pairs of `pairs.json`. Their terms come from the six ads' own
  lines, and their labels (same, similar, unrelated) were set by hand before any run, by the check's own
  definitions. None of them is in the check's prompt.

| Bar | Pass |
|---|---|
| Spread of the new total over its 5 runs (highest less lowest), per pair | less than today's, or both 0 |
| Labels of the new score above missing whose quote is not in the recruiter view (`visibleTexts`) | 0 |
| Similar verdicts that agree with the hand labels | at least 9 in 10, in every run |

Also reported: today's quotes outside the recruiter view (it reads the whole CV, notes included), the pairs the
check got wrong, and the calls and cost by scorer (prices from `eval/providers.ts`). The 7 Dec Base score is read
by hand against its view as well: no code checks that.

## Run it (real AI, paid)

Say the number of calls and the cost to Cosmin first. With 7 pairs: 70 score calls, up to 35 similar checks inside
the new score, and 5 on the hand pairs; a failed call is tried once more. Run on Claude only:

```
$env:EVAL_PROVIDER = "anthropic"
$env:EVAL_DEV_VARS = "<a checkout's apps/api/.dev.vars>"
$env:EVAL_REAL = "<a local JSON file: { id, cv, job }>"
npm run eval:score
```

From `apps/api`. The keys are read as in the other trials and never printed. `EVAL_REAL` is optional: the person's
Base CV and a job of theirs, read once from the database into a local file that is never committed. The report is
`node_modules/.cache/eval/score-trial.md` (outside git, since it can quote that CV); the run fails when a bar fails.

## In `npm test`

`test/score-trial.test.ts` checks the measures, the files and the run with a stand-in model: no provider, no cost.
