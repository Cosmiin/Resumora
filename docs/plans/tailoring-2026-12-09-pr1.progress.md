# Tailoring PR 1: progress

Built with `claude-build` in the project thread "Tailoring: honest score, better questions". The skill's "after 4 tasks,
continue in a fresh session" is not followed: a fresh session cannot reach Cosmin through the project thread, so the
thread keeps going and relies on its context being summarised.

## Task 1: Claude first, from a setting — done
session: project thread · builder: claude
commit: 7ceca0d3 (base ed3b93af) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: the web test "keeps loaded jobs across the 50th row when adding shifts page boundaries" failed once in the full
run and passed alone (a timing flake under load); Task 5 rewrites it.

## Task 2: Readers accept what the next PRs write — done
session: project thread · builder: claude
commit: c22a87f3 (base 9d6e1fe9) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: ruling: `apps/web/src/jobs/JobMatch.tsx` (outside the brief) now calls `labelState` in `statusOf`, because the
widened status type broke the web typecheck; Task 3 builds on it. The jobs-list flake failed again in the full run.

## Task 3: The job page shows three states — done
session: project thread · builder: claude
commit: e546772c (base ffd224a1) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: the jobs-list flake is a 5 s timeout ("Test timed out in 5000ms" at jobs-page.test.tsx:288) under the full
parallel run only; it already failed in Task 1, which touched no web code. Task 5 rewrites that test.

## Task 4: The final page agrees with the score — done
session: project thread · builder: claude
commit: a918037d (base fa31a6c6) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none (the jobs-list flake failed once more in the full run; Task 5 rewrites it)
