# Tailoring PR 3: progress

Built with `claude-build` in the project thread "Tailoring: honest score, better questions", resumed there on 16 Dec
2026 at Cosmin's word ("please continue here"). As in PR 1 and PR 2, the skill's "after 4 tasks, continue in a fresh
session" is not followed: a fresh session cannot reach Cosmin through the project thread, so the thread keeps going and
relies on its context being summarised. The plan is `tailoring-2026-12-09-pr3.md` (11 tasks), its base fa39a959.

## Task 1: Shared: row fields, keyword forms, language names, a row's points, the ad's hash — done
session: project thread · builder: claude
commit: 96e6b4e9 (base fa39a959) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: rulings. `languageGaps` names only the languages the table knows (a language the CV names in its own words, which
the table lacks, has no level row); it reads the requirement through the same code as `languageVerdict`
(`readLanguages`), so no gap exactly when the rule calls the line met. `languageOf` reads a text that is one language's
name and nothing else ("Limba engleză" is not one). `formsOf` reads only the job's own entries (a keyword named
"constructor" has no forms). `adHash` counts a job without keywords like one with an empty list, and sorts the forms by
their keyword so the order they were stored in changes nothing. After the review, one word of the name table changed in
bd63821e: Dutch on a Romanian CV is "Olandeză" (the everyday name, the table's first Romanian name for it), not
"Neerlandeză"; the 31 languages by 6 locales test covers it.
