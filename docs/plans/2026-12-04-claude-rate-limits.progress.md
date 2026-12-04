# Progress: Claude's rate limits (2026-12-04)

## Task 1: Wait as Claude asks before asking again — done
session: Resumora project thread · builder: claude
commit: 8ad7abbb (base d84e3fc03fc5f052f978f4465c1f2cd255adf80b) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. The full run's one failure was the known slow web jobs-list test (6.2 s under load); alone it passes, 56 of 56.

## Task 2: Tell the person what to do when a round's changes could not be prepared — done
session: Resumora project thread · builder: claude
commit: (this commit) (base 8ad7abbb, rebased onto the merge b3d6c290 of PR 120 with the same tree) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Task 1 is live since 15:07 UTC (PR 120, API version c54e7c38).
