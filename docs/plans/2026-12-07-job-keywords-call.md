# Job keywords in their own call, no benefits (7 Dec 2026)

Asked by Cosmin in the project thread (7 Dec, 08:18–08:50): the keywords get their own prompt, separate from reading the
job ad; matching stays the separate call it already is; benefits are no longer read from the ad. A failed keyword call is
tried again. Old jobs are left as they are. Then 10 real tests to check it works with the score.

## Task 1: keywords in their own AI call

Goal: when a job is read, the ad is read by one call (`job_extract`, now without keywords and benefits) and its ATS
keywords by a second call (`job_keywords`), both from the same page text and at the same time, so adding a job waits no
longer than before.

- `job_keywords` answers `{ keywords: string[] }`. The code keeps a term only when it stands in the text the model was
  sent (letter case and spacing aside), trims it, and keeps one of each, at most 30, in the model's order.
- A keyword call that fails is tried once more. If it fails again, the job is still saved (with no keywords, as jobs
  read before job.v4 are: the score then names its own) and the failure is logged without page text.
- A page that is not a job, or an extraction that fails, ends as before, whatever the keyword call did.
- Prompt version job.v5; the registry lists `job_keywords`.

Acceptance tests: two calls with their own task names and schemas; the keyword prompt carries the keyword rules; a
keyword not in the page is dropped; duplicates and blanks dropped; a failing keyword call is tried twice, then the job
is ready without keywords; a failed extraction still fails; no page text in logs.

```
files: apps/api/src/jobs/process.ts, apps/api/src/jobs/prompts.ts, apps/api/src/prompts/registry.ts,
       apps/api/test/jobs-process.test.ts
new_files: none
deps: none
size: ~150 lines
```

## Task 2: no benefits

Goal: the job reading no longer asks for benefits (stored as an empty list, so the saved shape is unchanged), and the
job page and the edit form no longer show them. Old jobs keep what they have; the edit form sends it back unchanged.

```
files: apps/api/src/jobs/prompts.ts, apps/api/src/jobs/process.ts, apps/web/src/jobs/JobSummary.tsx,
       apps/web/src/jobs/JobEditForm.tsx, apps/web/src/i18n/en-jobs.ts, apps/web/src/i18n/ro-jobs.ts, web tests
new_files: none
deps: Task 1
size: ~60 lines
```

## Task 3: 10 real tests

Goal: 10 job ads from `apps/api/eval/jobs/cases` read with the new two calls, then scored against one CV with the
real model. Checked per ad: the job is read, 8–20 keywords, every keyword stands in the ad, the score labels every
keyword exactly once and every requirement, each quoted evidence stands in the CV. About 30 calls.

```
files: none (eval only, not run in CI)
new_files: apps/api/eval/jobs/keywords.eval.ts
deps: Task 1, Task 2
size: ~120 lines
```
