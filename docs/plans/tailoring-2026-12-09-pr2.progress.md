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