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
