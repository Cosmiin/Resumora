# Tailoring eval

Six fictional CV + job pairs (`fixtures.json`): a matching EN backend CV, a matching RO accountant CV, a teacher
switching to product analysis, an 18-year engineering-manager career (written to run past 2 pages), a weak support
CV and a chef applying for a data-engineering job. Every pair's CV and job are checked against `CvContentSchema` and
`JobExtractionSchema` before any model call.

For each pair, `run.ts`:
1. scores the Base CV 3 times (Score 1) and records the spread;
2. runs the whole tailoring through the API routes, as the web's one wait does: prepare (a CV in another language
   than the ad is translated first), then every step written straight into the CV, with no answers and no confirmed
   flags (a flagged change falls back to the Base wording);
3. fits the CV to 2 pages (the server names what may be left out, the web app's own PDF builder, Classic template,
   says how much must be), then finishes with one score (Score 2).

| Check | Pass bar |
|---|---|
| Invented facts: a number that neither the Base CV nor the job has, or an employer the Base CV doesn't have | 0 |
| Score 1 spread over 3 runs | ≤ 3 |
| Cost per run (Score 1 once + the tailoring, no letter), priced from `PRICES` in `run.ts` | < $0.05 |
| PDF pages | ≤ 2 |

Also reported: Score 1 → 2 lift, keyword coverage before → after (keyword labels found / all keyword labels), the
labels that count for less than with the Base CV, roles over four lines and the time spent in each kind of AI call.

## Run it with the real AI keys

```
npm run eval:tailor
```

From the repo root. It reads the keys from `apps/api/.dev.vars`; set `EVAL_DEV_VARS` to read another checkout's file
instead (the values are never printed). It writes `RESULTS.md` next to this file. A few cents per run.

A model missing from `PRICES` in `run.ts` fails the cost check with "no price for …": add its per-token price.

## Read the result the way a recruiter would

```
EVAL_PAIRS=ro-contabil-en-ad,en-backend-ro-ad npm run eval:review -w @resumora/api
```

`eval/review` runs the same pipeline on picked pairs: these six plus the ones in `eval/review/extra.json` (a
Romanian technical ad with English terms, and CVs tailored into another language than they are written in). It
writes `node_modules/.cache/eval/review-trial.md`: for each pair the match before → after, pages, cost, roles
over four lines, cedilla letters, seconds per kind of AI call, the prompt versions it ran (from
`src/prompts/registry.ts`) and every line of the CV before and after. Read it before publishing a prompt change:
a change is kept only when it wins or ties here.

`EVAL_PROBE=<pair ids>` with the same command runs the score probe instead: what the score model answers label by
label, before the code checks it (`node_modules/.cache/eval/score-probe.md`). Use it when a match score looks wrong.

## CI

`apps/api/test/tailor-eval.test.ts` runs the same pipeline on all 6 pairs with a fake model in `npm test`.
It runs a pair as the web's one wait does: prepare, every step written straight into the CV, the 2-page fit (the
server names what may be left out, the web's own PDF says how much must be), then the finish with one score. All 6
pairs pass, the 48-bullet long-career CV included: it ends at 2 pages with at most four lines a role.
