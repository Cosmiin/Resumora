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

## Task 5: After pasting an ad, its job page opens — done
session: project thread · builder: claude
commit: c2220de8 (base 09cdabfe) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: ruling: rewritten on the poll, the Load-more test showed a real bug (a refresh started by the 3-second poll does
not re-render the list, so `query.isRefetching` was stale and the first Load more press was lost); `loadMore` now reads
`queryClient.isFetching(...)`. The flake is gone: the two 60-row tests read the titles in one pass (1974 → 313 ms and
1045 → 203 ms alone) and the full suite passed (1246 tests).

## End of part — whole-branch review: pass
review: 1 whole-branch (Opus, high, base ed3b93af, brief = the five task briefs with their rulings): no findings ·
fix rounds: 0
local look: a temporary page with made-up scores showed the job page's blocks and the final page in Romanian and
English. The half-green chips, the half dots, "Partly covered" and the counts read as planned, and no text was left
untranslated. The page was deleted before committing.
cost: weekly usage 2% at the end (the weekly window restarted on 9 Dec at 10:00 UTC, before the part began) · review
agents: 6 (5 Sonnet, 1 Opus) · guard denials: 0 · Claude context: 50% of the window at the end, after one summary
open: none
