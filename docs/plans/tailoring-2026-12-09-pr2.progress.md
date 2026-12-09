# Tailoring PR 2: progress

Built with `claude-build` in the project thread "Tailoring: honest score, better questions". As in PR 1, the skill's
"after 4 tasks, continue in a fresh session" is not followed: a fresh session cannot reach Cosmin through the project
thread, so the thread keeps going and relies on its context being summarised.

## Task 1: One term matcher — done
session: project thread · builder: claude
commit: e32ed0c4 (base c71c5db4) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none

## Task 2: The recruiter view — done
session: project thread · builder: claude
commit: ab3bd15f (base 9f7c2fd8) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: ruling: an unconfirmed AI change is undone only while the CV still holds the text the tailoring wrote (a line the
person edited in the editor since is theirs), and `visibleTexts` reads the sections in a fixed order so moving a section
does not make a score stale; both written into the plan's Task 2 before the build.
## Task 3: Languages and level decided by code — done
session: project thread · builder: claude
commit: cb0a9430 (base f8f6ef82) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: rulings, written into the plan's Task 3 before the review: each language is asked the level named in its own
clause ("fluent English, basic German"), "or" between the languages means one is enough; the level reader keeps the
folded-text search of `evidence.ts` (not `termAt`) so "C1+" still reads as C1; the word lists gained leader,
directoare, șefă, coordonatoare, internship, stagiară and practicantă. The plan's "about 11.9 years" was 12 (months
counted first and last included, as the 24-month case requires).
