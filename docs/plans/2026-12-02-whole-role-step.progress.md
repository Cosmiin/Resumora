# The role read as a whole: progress

## Task 1: The whole-role step on the server — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 99ed308e (base 1ae0230e) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none

## Task 2: Repetition stops earning points — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 81694d21 (base 4a2f29fe) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: ruling: also touched enrich-shape.ts and its test (the line-count constants moved to enrich.ts, as the brief allows) and the three tests that pinned "3 to 6" or the score prompt's hash

## Task 3: The role's own run approves the whole role — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 50679e8a (base dede3422) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: rulings (both noted by the reviewer as low, kept on purpose): (1) when the step answers "nothing" the per-line screen shows no "could not put it in order" sentence, since nothing failed; the sentence shows for "checks", "score" and a failed call. (2) `OrderSummary` and `OrderApprove` take the old and new line lists as `old` / `next` (the lines are counted and compared in code there), plus `locale` and `answers` (a role put in order with no answer this time is not introduced as "What your answers changed"). Task 4 uses these names. Also my call: "no number lost" shows only when the role has numbers and every one is still there; the score reads "Score stays at N" when it did not move.

## Task 4: The main path shows every changed role once — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 7c2d611d (base f5c62f4c) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: rulings: (1) also touched `RoleOrder.tsx` (exports `ScoreLine` and the new `NewLines`, so the path's cards and the role's own screen draw the score and the yellow lines the same way). (2) As in Task 3, a card says "shown line by line" only when the step was tried and failed (checks, score, a failed call, an outdated role); "nothing to put in order" shows the line changes with no sentence. (3) The skills request moved to after "Looks good": it reads the saved CV, and the lines are saved only then. (4) A failed whole-role call is reported ("whole-role") but does not mark the role failed: its line changes are still prepared and shown. (5) The start screen's lead no longer promises "tidy your lines"; it says the roles are shown in order at the end. Size: about 315 changed lines of product code against ~280 planned, plus tests. For Task 5: the tools and the questions still read "Step 3 of 4" and "Step 4 of 4"; the plan's Task 5 now renumbers them (1, 2 and 3 of 3).

## Task 5: The Shape step's code leaves — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: e399c916 (base 9b266fcf) · reviews: 2 (agents) · fix rounds: 1 · guard denials: 0
open: rulings: (1) the fix round: removing the Shape styles by class prefix also took `.sh-actions`, which the end screen still uses for the buttons under a held line; the rule is back, with a comment saying who uses it. (2) Step numbers as the amended plan says: tools 1 of 3, questions 2 of 3, the approval screen 3 of 3. (3) `RESULTS.md` had no mention of Shape, so it was not edited. (4) The old migration and its database test still name `enrich_shape` on purpose: rows of that task exist, and the list of accepted names only grows.

## Task 5b: The database logs the new step's calls — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 615e7c8f (base e399c916) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: **for the owner, a migration:** `supabase/migrations/20261202180000_whole_role_ai_task.sql` replaces `public.log_ai_call` with the same body, security and grants, and a list of accepted task names that adds `enrich_whole_role` and `enrich_better_line` (the second was missing since that call was added, so those calls left no row in `ai_calls`). No table, policy or grant changes. Publishing this branch starts with the database (`npx supabase db push`), then the website, then the API. Checked on the local stack: `npx supabase migration up`, then `npm run db:test` (17 files, 275 tests pass). The plan said "no migration"; this task was added while building, and the registry test now fails when a listed task is not accepted by the newest `log_ai_call`.
