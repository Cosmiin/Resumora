# Progress: full review (2 Dec 2026)

## Task 1: CV rules in shared code — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 2f4f4b26 (base 07974177) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none

## Task 2: the tailored CV obeys the rules (API) — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 9b86f14a (base 2f4f4b26) · reviews: 2 (agents) · fix rounds: 1 · guard denials: 0
open: none. Review finding fixed: Romanian letters follow the copy's language, not only the content's locale.

## Task 2b: a copy in another language is translated first — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 6d625850 (base 9b86f14a; first commit 553193e8) · reviews: 2 (agents) · fix rounds: 1 · guard denials: 0
open: `redoRole` and `acceptSection` with redo still read the Base CV for a translated copy (the web never calls them; `redo.ts` was out of scope). The translation prompt's new "terms" rule needs a real-AI trial on a cross-language pair before publishing.

## Task 3: a real 2-page fit (web) — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 05844e64 (base 6d625850) · reviews: 1 (agent) · fix rounds: 0 · guard denials: 0
open: one low finding (the eval counted pages at the default layout, not the fitted one), fixed with Task 3b's commit. The Base CV export is capped at four lines a role with a notice (R1): to tell the owner.

## Task 3b: the match never ends lower (tailoring) — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: 1ea250a0 (base 05844e64) · reviews: 1 (agent) · fix rounds: 0 · guard denials: 0
open: none. To tell the owner: an older test ("the copy's own last score wins over the Base score's stronger label") was rewritten, because a Base label still quoted on the copy now stands. No auth, RLS or migration change: the level is kept in the score row's existing JSON.

## Task 4 and Task 6a: what the person learns after tailoring; the score reads quotes and language levels in code — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: a797d745 (base 1ea250a0) · reviews: 1 (agent) · fix rounds: 0 · guard denials: 0
open: none from the review. To tell the owner: two older tests of the fluent rule now expect the level comparison ("Fluent English" with B2 is a partial match, "Basic English" with C2 a match); a quote with a typing slip is still dropped; in a Romanian copy of an English CV a few English nouns can stay ("production request logs"). No auth, RLS or migration change.

## Task 5: what the person learns after enrichment — done
session: Îmbunătățește fluxul îmbogățire–adaptare–editare · builder: claude
commit: cc49aca9 (base a797d745) · reviews: 1 (agent) · fix rounds: 1 · guard denials: 0
open: none. One low finding fixed with the part's review fixes: the Download handler now handles a save that did not finish.

## Part 1 (Tasks 1 to 5, 6a): whole-branch review — pass
reviews: 1 whole-branch (Opus), 1 of the fixes · PR: Cosmiin/Resumora#115
fixes after it, in one commit:
- low finding: "mediu" / "medie" / "medium" in an ad's sentence ("pentru un mediu internațional") was read as a
  language level and lowered the level asked for; such a word now counts only next to the word for level.
  `apps/api/src/tailor/evidence.test.ts` holds the cases.
- seen in the browser (both screens, Romanian and English, wide and phone): "Raise your match" now says where on the
  CV each thing goes (a language under Languages, a diploma or certificate under Education or Certifications), and the
  five checks of the enrichment end read on one row each.
- the pull request's check failed on two unused variables in tests (lint was not part of the local run): fixed, and
  `npm run lint` now runs with `npm run typecheck` and `npm test` before each push.
open: `editor.test.tsx` "keeps every character typed…" timed out once in a full local run under load and passes
alone (seen on main's code path too: the test types for about 5 s against a 5 s limit). No auth, RLS or migration
change in the part.
