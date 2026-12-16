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

## Task 2: Keywords a recruiter would search for, with their other form; a score follows a job edit — done
session: project thread · builder: claude
commit: c070fa57 (base ad82a145) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: the keywords trial (`npm run eval:keywords`, Claude only, about 40 calls) is not run yet: it runs after the
whole-branch review, with the calls and cost told to Cosmin first. Known limit: a line whose kind (must or nice) or
category alone was edited keeps its stored total until the score is next worked out (`readsJob` compares the lines'
texts and the keywords). Rulings, also written into the plan's Task 2 section:
- The keyword tests stand in `test/jobs-process.test.ts`, where `processJob` is tested; the brief's
  `test/process.test.ts` is the CV import's file and is untouched. The routes' staleness after a job edit is tested in
  `test/jobs.test.ts` (outside the brief's list): GET says `baseStale` after a line is reworded and after the keywords
  change, POST works the score out once on the job as it is.
- One more new file than the brief names, `test/keywords-trial.test.ts`: the trial's control and its title-or-company
  check (`nameHits`) are tested with no provider, so a verdict the trial computes in code is tested before it is paid
  for.
- The model's `also` is read leniently (any number of forms, of any length) and code keeps the first four that hold,
  each of at most 80 letters: one long list no longer fails the whole keyword call. The keyword call's output limit
  went from 800 to 1200 tokens (each keyword is now an object with its forms).
- "Repeats" and "differs" are read as for terms today: letter case and spacing aside. A later keyword that repeats an
  earlier keyword's kept form is dropped; a form that repeats an earlier keyword is not kept (no merging backwards).
- The prompt's examples changed: "process mapping" and "SOP" went (the first stands in Cosmin's job and CV, the second
  is the short form of a keyword of that job); in their place "demand forecasting", "ISO 9001" and, for the other form,
  "CRM" beside "customer relationship management", none of which stands in the trial ads, the trial pairs, his CV or
  his job (searched on 16 Dec). The page's title is no longer named as a source of keywords.
- `jobs/prompts.ts` is at version 3 in the registry (hash df2f5058ee95), `JOB_PROMPT_VERSION` is `job.v6`.
- The trial keeps its 8 to 20 check and fails on a keyword equal to the job's title or company (the reading's own names
  and the case's expected ones, letter case, accents and spacing aside) and on a kept form the page does not write. The
  control (`eval/keywords/control.ts`) is the keyword call as it was at abf8400a, one try, on the same page text and
  date; a failed control call is reported as a problem of the case, not hidden.
- A comment in `jobs/process.ts` said a job without keywords gets keywords the score names itself; since match/2 it
  has no keyword part, and the comment now says so.
- Noted for Task 10 (web): the job page asks for a fresh score once per page open, so a job edited on the page shows
  its new score on the next open unless the page refetches the score after a save.
