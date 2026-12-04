# Progress: Claude's rate limits (2026-12-04)

## Task 1: Wait as Claude asks before asking again — done
session: Resumora project thread · builder: claude
commit: 8ad7abbb (base d84e3fc03fc5f052f978f4465c1f2cd255adf80b) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. The full run's one failure was the known slow web jobs-list test (6.2 s under load); alone it passes, 56 of 56.

## Task 2: Tell the person what to do when a round's changes could not be prepared — done
session: Resumora project thread · builder: claude
commit: (this commit) (base 8ad7abbb, rebased onto the merge b3d6c290 of PR 120 with the same tree) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Task 1 is live since 15:07 UTC (PR 120, API version c54e7c38).

## Task 3: When Claude is busy, the round says so and asks again by itself — done
session: Resumora project thread · builder: claude
commit: (this commit) (base 5aae5e42) · reviews: 2 (agents) · fix rounds: 1 · guard denials: 0
open: none. Ruling: the fix round went outside the brief's files. `enrich/whole-role.ts` counts a busy answer on its extra try as a failed try (else a usable first answer was thrown away; review finding), with a test in `whole-role.test.ts`, and `prompts/registry.ts` raises whole-role.ts to version 2 because the prompt-file guard counts any change to the file (the prompt text is unchanged). Low notes left as they are: a busy Claude with another provider down still answers `ai_busy` (asking again is right while Claude is only busy); the wait text stays up until the preparing screen ends.

## Task 4: The wait line says what the app is doing, not that the AI is busy — done
session: Resumora project thread · builder: claude
commit: (this commit) (base 2ce10326) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Tasks 2 and 3 are live since 15:33 UTC (PR 121, API c158aa85); whole-branch review of PR 121 passed, its low note (a partly failed role can be offered again on Try again; the approval screen guards it) left as it is.
