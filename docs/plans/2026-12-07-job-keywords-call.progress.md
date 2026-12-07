## Task 1: The job's keywords in their own call — done
session: Tailoring flow thread · builder: claude
commit: 48708af9 (base eae40e25) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Migration 20261207090000_job_keywords_ai_task.sql lets log_ai_call accept the new task (owner's yes needed to push it).

## Task 2: No benefits — done
session: Tailoring flow thread · builder: claude
commit: 48708af9 (base eae40e25) · reviews: 1 (agents, with Task 1) · fix rounds: 0 · guard denials: 0
open: none

## Task 3: 10 real tests — done
session: Tailoring flow thread · builder: claude
commit: see the branch (base 48708af9) · reviews: 1 (agents) · fix rounds: 1 · guard denials: 0
Trial: `npm run eval:keywords` (apps/api/eval/keywords/run.eval.ts; own folder so `eval:jobs` doesn't run it too), Claude only,
39 calls in all (30 for the 10 ads, then 3 + 6 to check the fix), about 0.32 USD.
First run: 9/10 clean. The score labelled every keyword exactly once in all 10 (none skipped, none extra), every requirement
was labelled, no evidence was off the CV, and the keyword call (1.4–3.8 s) always finished before the job reading
(2.8–4.9 s), so it adds no wait. The one problem: the whole-word page check dropped 9 good keywords the model wrote in their
base form ("picking" for "Pick", "teste automate" for "testelor automate"); the Romanian ad fell to 6 keywords.
Fix (ruling): the page check is removed, as the code before this branch had none and the owner adds no unasked safeguards;
repeats are still dropped. Re-run of the Romanian and the warehouse ads: 10 keywords each, all checks clean.
open: none
