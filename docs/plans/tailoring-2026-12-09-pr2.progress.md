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

## Task 4: Score data: the cv_hash column, similar pairs, the AI task name — done
session: project thread · builder: claude
commit: cfb9bf13 (base cdf634f4) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: for the owner: a migration with new access rules, `supabase/migrations/20261210090000_match_v2.sql` (the
`match_scores.cv_hash` column; the table `similar_pairs` with row-level security, each person reads and changes only
their own rows; `log_ai_call` accepts `tailor_similar`). The pgTAP test `match_v2.test.sql` is written but not run:
Docker is not running on the laptop; the reviewer read the SQL. Deploy order: the database first (the new API reads
and writes `cv_hash`). Rulings: the Supabase store quotes every value of the `pair_key` filter itself (PostgREST 9+
escapes), so a term with a comma, a bracket or a quotation mark is found; a pair named twice in one save keeps the
person's last word or the AI's first (Postgres refuses to update one row twice in one statement); the queue's memory
store takes the same `docs` as the person's, so both see one person's verdicts.

## Task 5: Every score reads the recruiter view — done
session: project thread · builder: claude
commit: 3e9de171 (base 6309db81) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Rulings: `eval/keywords/run.eval.ts` (outside the brief's list) calls `scoreMatch` and `scoredTexts` and is
type-checked with the API, so it got the same two one-line changes; `score-probe.eval.ts` now builds its request and
its quote check from the recruiter view, as `scoreMatch` does. The test "counts a kept inferred skill in Score 2"
gave full credit through the earlier-label check as well as through the kept text: it now makes the Experience
step miss the requirement first, so it shows the guess counting half. The acceptance test "a note still has the
words" passes before and after (the old count saw the line and the note, so it dropped the change too); the test
"keeps a change to a line past a role's four" is the one that fails on the old code. The rescore after a replaced Base
CV (`rescoreBase`) changed by one line and has no test of its own.

## Task 6: match/2: code decides what it can, the model answers four verdicts — done
session: project thread · builder: claude
commit: 12145412 (base b3df2399) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Rulings:
- `cvTerm` and `jobTerm` are `nullish` in the answer schema: the provider gets the same strict schema (both required,
  nullable), and fake answers without them in other test files keep parsing.
- A label for a requirement code decided (the language rule) is ignored and code's verdict stands; a ref the job lacks,
  a repeated one or an asked one missing still fails with 502.
- Jobs read before the job's own keyword list existed get no keyword labels: the model no longer adds keywords (the
  keyword work is PR 3's).
- The 120-character limit on a pair's terms (`similar_pairs`) is left to Task 7, which saves pairs; the labels JSON of
  a score has no such limit.
- The earlier-label check stays until Task 8 but keeps match/2's rules: only a label of the model's can be lifted, what
  it brings back is `by: "carried"` with `inferred: false`, a guess comes back partial, a keyword never above partial.
- `splitByCode` and `ScoreLabelsSchema` are exported so `eval/review/score-probe.eval.ts` (outside the list, type-checked
  with the API) asks exactly what `scoreMatch` asks; it lists what code decided and checks quotes with `cvQuote`.
- Test files outside the list that leaned on match/1: `jobs-consumer` (a guess comes as partial; the failing-score test
  reads a job with a requirement, since a job that asks nothing makes no call; the queue test expects match/2 and two
  model calls), `jobs` (the score tests read a job with a keyword the empty CVs lack), `tailor-accept` (the job lists
  "Payroll" as its keyword; guesses come as partial; a confirmed label that stands is `by: "carried"`; a keyword on the
  CV is met by code), `tailor-score-guard` (the level comes from the roles' dates when the Base score has none; the
  guess tests use requirement r1, since a keyword on the CV is met by code).
- The prompt's examples are architecture tools (AutoCAD, SketchUp, ArchiCAD, Revit): none is in the trial pairs, and
  the database's one Base CV and one job contain none of them (counted on 9 Dec).
- The review's one low note is kept as designed: a similar label whose `jobTerm` is longer than the keyword it pairs
  ("Tableau Desktop" for "Tableau") falls to missing, since the ad's side of a pair must be written in the ad. The
  real-AI trial will show whether the model writes it so.

## Task 7: The similar check — done
session: project thread · builder: claude
commit: 9d70bb67 (base 417535a7) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Rulings:
- The pairs come from every label that names both terms, not only from labels still "similar": a label carried from an
  earlier score keeps its pair, so a verdict given since then counts there too. Labels whose pair has no verdict and
  whose status is not similar do not occur (every pair is checked before its score is kept).
- The verdicts are applied after the earlier-label check (`earlier()`), which Task 8 replaces with carry and guards.
- The ad's line of a keyword's pair is the first requirement or duty that names the keyword, else the keyword itself
  (design 6.4: "the ad's line it comes from").
- The 120-character limit is applied where the label is made (`fromModel`): a similar label with a longer term is
  missing and never checked, so no pair the database would refuse is saved. No other limit on the terms (no word count).
- `withVerdicts` is exported from `similar.ts` besides the brief's four functions, so `scoreMatch` stays short.
- `eval/keywords/run.eval.ts` reads the score call's own reply (the check answers after it) and parses it with
  `ScoreLabelsSchema`: the old parse with `MatchLabelSchema` failed on any match/2 answer (no `inferred`, terms may be
  null), a leftover of Task 6. Its "skipped by the model" list still counts keywords that code decided: left to the
  trial script of Task 12.
- `eval/tailor/run.ts` makes one store per pair before score 1, so runs 2 and 3 reuse run 1's verdicts, as one person's
  scores would; the spread it reports is the score call's own.
- The call log has no tier, so the test pins the cheap tier through the model name (a strong model is on offer and
  neither call takes it).
- The prompt's examples are music and photo software (Cubase, Steinberg Cubase, Logic Pro, Lightroom, Ableton): none is
  in the trial pairs, and the database's one Base CV and one job contain none of them (counted on 9 Dec).

## Task 8: Same input, same score; the after-score moves only where the text moved — done
session: project thread · builder: claude
commit: 86e9c3af (base 3285b0e8) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Rulings:
- `withVerdicts` became `verdictsFor` in `similar.ts` (outside the brief's files): it returns the pair verdicts, so the
  score judges the model's label and the previous one by today's verdicts before the guards compare them, and applies
  them once more to the final labels (a carried label whose pair the person has since turned down counts as missing).
- The same input scores the reused labels again under today's ad and level (one `computeMatchScore`), not only
  `remapSimilar`: a line made a must-have since, or a new level, would otherwise keep the old total. Test: "weighs its
  labels as the ad says today".
- A ref that code decided before (by text or by the language rule) and no longer decides is missing, with no call:
  the brief's test is for keywords, and requirements follow the same rule.
- Known limit: when a step drops the Base line that met a requirement, the copy's score falls (the quote is gone). If
  a later step brings that Base line back, the model's rise quotes a start line and is blocked, so the copy keeps the
  lower label until a new line supports it. The accept step already keeps most such drops out (it leaves out a change
  that drops the only visible line with a quoted part).
- Two test files outside the brief changed with the rule: `test/tailor-accept.test.ts` and
  `test/tailor-projects.test.ts`. Their step helpers take back a score reply the step did not use (a step on an
  unchanged copy, or with every label carried, makes no score call), and four tests follow the new start: the copy's
  confirmed score is reused as is after a failed history save; the requirement-text table uses match/2 scores and adds
  match/1 rows (left alone); the 2 Dec rule runs through the carry chain (Base, then the copy's first score, then the
  next); the three-roles test checks a new score per role and one model call in all.
- `write-step.ts` needed no change: the finish request scores through `scoreTailored`, which now starts from the
  copy's own score.

## Task 9: A fresh before-score — done
session: project thread · builder: claude
commit: d6acb1f2 (base 5634a5a4) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Rulings:
- The job-page acceptance tests are in `apps/web/src/jobs/job-page.test.tsx`, which has the page harness
  (`job-score.test.tsx` renders single components). Its `match` fixture is now `match/2`, so the tailored-layout tests
  that are not about the old rule don't start the new re-check.
- `apps/web/src/tailor/tailor-api.ts` (outside the brief's files): `getScores` keeps `baseStale`; its schema dropped the
  field, so the flow could not see it.
- `apps/web/src/jobs/jobs-api.ts` (outside the brief's files): only `scoreJob`'s doc comment, which said it never rescores.
- Two test files outside the brief changed with the rule: `test/tailor-score-guard.test.ts` (the two supplement tests
  store a Base score with its CV hash, else it is stale and worked out again first) and
  `src/tailor/lower-match.test.tsx` (its score helper is `match/2`, else the final page re-checks it).
- GET reads the Base CV only for a `match/2` Base score: one under the old rule is stale whatever the CV says.
- The gap questions call `freshBaseScore` every time, also with stored questions or for a supplement: a fresh score
  costs two reads and no model call.
- `rescoreBase` (a run on a replaced Base CV) goes through `freshBaseScore`, which reads the Base CV itself; its declared
  type in `start.ts` and `base-changed.ts` is unchanged and the argument is unused.
- The tailored re-check route answers without `baseStale` (out of scope). The job page takes only `base` from the
  rescore's answer, so a copy picked with `?cv=` keeps its own tailored score.
- Known limit: the job page, the flow's start and the gap questions can work out the same stale Base score at the same
  time (one extra cheap call per old job, once; the last save wins).

## Task 10: The person's "Nu e similar", and a decision re-checks the score — done
session: project thread · builder: claude
commit: 2166f8ba (base 44ced8f5) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Rulings:
- A copy edited since its score keeps its mark: the remap (POST similar, GET) shows its moved score but does not save
  it, as saving a tailored score marks the copy up to date. Its re-check applies the verdict; until then the Jobs list
  keeps its old total.
- Only a score `usableScore` keeps (match/2, read on the job's lines as they are now) is remapped: `remapSimilar` with
  today's ad would otherwise give an older score today's `requirementTexts`.
- `reviewItem` marks every decision as edited since the score, Keep included (a kept guess changes what a recruiter
  reads); the route scores the copy again at once, which clears the mark when it works. The three old "edited mark"
  tests became the brief's three acceptance tests.
- The two terms are trimmed. The body is read before the job, so a bad body and an unknown job answer 400. The verdict
  is saved even when no score of this job names the pair: it is the person's, for every job.
- A failed re-score after a decision is not logged by the route (the tailored routes have no logger); the AI call log
  keeps the failed call.
- `test/tailor-write-step.test.ts` sends decisions with no score reply queued: their re-score fails and the decision
  stands, as designed. No change there.
- Known limit: other jobs follow a verdict on their next read of the job page; the Jobs list shows their old totals
  until then.

## Task 11: The final page shows what brought each point — done
session: project thread · builder: claude
commit: 21877430 (base ddd06390) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Rulings:
- Outside the brief's files: a review decision's answer says whether its score is fresh (`scoreStale`, an optional
  field of `TailoredCvSchema`; `tailored-routes.ts` sets it, `tailored.test.ts` checks it). The copy alone can't tell
  a score worked out again from the old one kept after a failed re-check. An answer without the field (an older API)
  reads as out of date, so the "score is old" note shows as before.
- `pointsGained` and `Gain` are exported from `index.ts`; `raiseSteps` now shares with it the "read on today's ad
  lines" check and the formula run.
- A gain worth no point alone is left out (a "+0" row would mislead). Known limit: two must-haves lifted together
  (69 → 100) bring no row each, so the list is empty; the lift shows in before → after and in "Must-haves shown".
- Known limit: each gain is worked out alone and rounded, so the rows need not add up to the before → after
  difference (the preview showed +7, +7, +4, +4 against +20).
- The quote is the evidence's first part (a quote joining several CV values shows the first).
- The grouped "Raise your match" list shows every step: the five-step cut and `raiseMore` are gone (en, ro). The
  groups come in a fixed order, each a region named by its heading; the links open the tailored editor at Languages,
  Education or Certifications; "Change my answers" sits under Skills and experience when questions can be reopened.
- Similar pairs are listed once by both terms (letter case aside): one press turns the pair down everywhere it counts.
  While a press is saved, every "Not similar" button waits.
- Across two rules the page shows the final number alone with "Recalculated with the new rule"; "What moved it" and
  the better/lower line hide. A match/1 final checked again here also gets the note; while it is checked, only its
  number shows.
- `Editor.tsx` (the editor `TailoredCvPage` renders) reads `?section=`: it opens that part even while empty, scrolls
  to it once and removes the parameter. Known limit: a part the person hid stays hidden.
- TailorFlow takes the Base score of a "Not similar" answer even when it is out of date (review note, low): in the
  likelier case (the Base CV edited during the run) it is the score the page already shows, with the person's word
  applied; refusing it would keep counting a pair the final no longer counts.
- Preview with made-up data (a temporary page, moved out before the commit): every new text in Romanian and English;
  "Nu e similar" lowered both numbers (43 → 63 became 40 → 60) and hid the pair; a decision's fresh score replaced
  the match with no "score is old" note.

## Task 12: The trial script — done
session: project thread · builder: claude
commit: d29c3b1f (base a94844a0) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none. Rulings:
- The main part is `eval/score-trial/run.eval.ts`, outside the brief's new files, instead of a `TRIAL_LIB` switch: only the eval config runs `*.eval.ts`, and it is what loads the keys. `run.ts` is a library with no main part, so loading it calls no model; the test proves it with a network trap set before the import.
- `pairs.json` also holds keywords for the six fixture ads (none has any), picked by hand from each ad's own lines: a real job gets them from the job reading, and without them today's score would make up its own keywords on every run and the comparison would not be fair.
- `control.ts` is the live scorer at c71c5db4 copied word for word (reply schema, prompt v2, checks, `fluentEvidence`, `languageLevel` and its helpers, which the shared language rule has since replaced), less what the trial never gives it (earlier labels, kept guesses, a level read before), and without the route's error wrapping so the report shows the cause. It runs on the whole CV, notes included, as today. It reuses the current `asOnCv`, `stripHeader` and `computeMatchScore`, checked unchanged since base apart from the policy name.
- Size: 443 lines of code against the brief's ~200 (2.2×, tests and README apart): `control.ts` copies about 175 lines verbatim, among them the language rules, which no longer exist in the codebase. Rethought before going on: importing the base from another checkout or using today's shared language rule would not be the live scorer. The new code is about 270 lines (1.35×).
- The spread bar per pair: the new total moves less over its 5 runs than today's, or neither moves (design 9 says "smaller than today's prompt's on the same pairs"). A pair with fewer than two totals on a side is not compared; its failed calls fail the trial on their own.
- Quotes outside the view are reported for both scorers; the bar (0) applies to the new one only. A label above missing with no quote counts as outside.
- The 20 hand pairs (7 same, 6 similar, 7 unrelated) were labelled by the similar check's own definitions before any run; one near-synonym pair (recruiting ↔ hiring) was swapped for a plain translation (feedback de performanță ↔ performance feedback) because "same" means two names for one thing. A test checks every job term stands in its ad line and no term is in the check's prompt.
- The similar check runs only when there are hand pairs (an empty call would still cost one).
- Keywords trial fix (outside the files): a keyword decided by code (`by` text or rule) is no longer counted as skipped by the model.
- Not run: the real trial is a separate step after the whole-branch review, with the calls and cost told first.

## End of part — whole-branch review: pass
review: 1 whole-branch (Opus, high, base c71c5db4, brief = the twelve task sections): no high or medium findings, 2
low, both fixed in 3918ad87: the job page's "Match score {base} → {latest}" no longer compares a match/2 Base with a
match/1 copy (shown when there is no Base, as before, or both share a rule), and the similar pairs' intro says each
counted as a full or a half match (a requirement pair judged "same" is met). The fix reviewed on its own (Opus, high,
base eb5f6e5c): pass, no findings. No second whole-branch review: the fix touches only web text and one condition.
database: the pgTAP tests ran on the local stack (Docker started for it, then stopped; no image downloaded): the two
pending migrations applied, 18 files and 287 tests pass, match_v2 included.
local look: the final page's new similar-pairs sentence, in Romanian, on the stand-in preview.
cost: weekly usage 7% at the end (2% at the start of the part) · review agents: 14 (12 Sonnet, 2 Opus) · guard
denials: 0 · Claude context: 89% of the window at the end, after one summary
open: the real-AI trial (`npm run eval:score`, Claude only), after the push, with the calls and cost told first.

## Trial on Claude — similar check and view pass, steadiness fails, not published
run: `npm run eval:score`, Claude only, the six fixture pairs plus the 7 Dec job (`real-2026-12-07`: the Base CV and the job copied
to the scratchpad by a temporary reader, never committed): exit 1 after 6 min, 89 calls, $1.07, no failed call.
passed: the similar check agrees with the hand labels 20/20 in each of 5 runs; the new score quotes nothing outside the
recruiter view (today's quotes 8 hidden answers per run on the real pair: AI workflows, AI metrics, Google Workspace, BI
tools, dashboards, change management, operational metrics).
totals, new vs today: backend 97 vs 100, contabil 91 vs 100, teacher 64 vs 78, EM 86 vs 91, support 44,44,44,44,35 vs 38
x5, chef 6 x5 vs 11,11,6,11,11, real 46,48,47,47,47 vs 52,51,51,51,51. Spread bar fails on support (9 vs 0) and real (2 vs 1).
diagnosis: 20 more calls ($0.15), support x6 and real x4 with every label recorded. Support stayed 44 in all 6 (its 35
is rare, cause not seen). Real 45-47: only AI keyword verdicts moved: operational metrics (partial/missing), reporting
dashboards (missing x3, partial x1), knowledge management (missing x1, partial x3), process maps (similar/partial, same points).
hand reading, real pair: requirement labels match the visible text (AI workflows and AI metrics missing: the CV names no
AI; Fluent English partial by the rule: the CV's English has no level). Keywords: the job title and the team name are
still keywords (part 3 removes them); Kissflow is paired with "Low-Code Automation" and the check rejects it, though
Make.com and Zapier are on the CV; several keyword partials rest on loose lines (data management, knowledge management).
cause: design 6.4 lets the AI give a keyword code did not find met (read as partial), partial, similar or missing; a
partial on a loose line flips between runs. Decision for Cosmin before any merge.
spend so far: 109 real calls, about $1.22 (announced: 75-110 calls, $1-1.5).

## Task G: a keyword the CV does not write counts only as a similar pair — done, waiting for Cosmin's pick
session: project thread · builder: claude
commit: 4a7e06a4 (base 8333003c) · reviews: 2 (agents) · fix rounds: 1 · guard denials: 0
open: built ahead of Cosmin's answer on the decision page (option 1, recommended): if he picks another option, revert
4a7e06a4 before the merge. Then the trial again on Claude (about 90-110 calls, $1.1-1.4), only after his pick.
rulings: `apps/api/src/prompts/registry.ts` was outside the brief's files: the registry test asks for the score prompt's
version to be raised with any text change (3 to 4, hash d9a63497282f), and its check line said the model's met for a
keyword counts as partial (now: only a similar pair counts). The prompt's example stays outside the trial's jobs
(ArchiCAD for Revit, already in the prompt), so the trial does not test the prompt's own example. The test that drops
unknown and repeated keyword labels now keeps similar pairs: with partials gone it would have passed whatever the code did.
fix round 1: the full suite failed on the prompt registry (version not raised); raised, re-reviewed, all suites green.

## Decision G and trial 2 on Claude (15 Dec) — steadiness fails on 2 of 7 pairs, not published
decision: Cosmin picked option 1 on the decision page (15 Dec, 15:59 UTC): a keyword counts only written on the CV or as a
similar pair the second check confirms; requirements keep the four statuses. Task G (4a7e06a4) stays.
run: `npm run eval:score`, Claude only, the same 7 pairs, at df09dd04: exit 1 after 6 min, 100 calls, $1.08, no failed call.
passed: the similar check agrees with the hand labels 20/20 in each of 5 runs; the new score quotes nothing outside the
recruiter view (today's: 43 lines).
totals, new vs today: backend 97 vs 100, contabil 88 vs 100, teacher 62 vs 78, EM 80 vs 91, support 32,38,32,38,32 vs 38
x5, chef 6 x5 vs 11,11,11,6,11, real 41,41,42,41,41 vs 51 x5. Spread bar fails on support (6 vs 0) and real (1 vs 0).
diagnosis: 14 more calls ($0.1), support x4 and real x3, with every label and the model's own answer recorded. Support
(38,38,38,32): only the must "Experience handling escalations and coaching colleagues" moved, partial on "Helped customers
with problems." in 3 runs and missing in 1 (6.25 points); the similar pair and the other labels stood. Real (41 x3): no
label moved; Kissflow is now paired with a tool (Make.com or Airtable), as the decision meant.
likely cause: with the keyword line of task G in the prompt ("use only similar or missing for them") the model grew
stricter on requirements as well. Support fell in 4 of 9 runs after task G, against 1 of 11 before it (cause of that one
not seen). On the real pair the nice-to-have "startup or high-growth environment" moved the same way (1.25 points).

## Task G, fix 2: the keyword limit stays on keywords — done
session: project thread · builder: claude
commit: 981e3a1a (base df09dd04) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none
rulings: one sentence added to the keyword line of the score prompt (version 4 to 5, hash 4769a0626731): the limit is
for keywords only, a requirement keeps the four statuses, and one the CV suggests without saying it stays partial (the
approved rule: what the AI only guesses is partial). No code path changed. The sentence was tried first on the two moving
pairs (24 calls, $0.2): support 38 x8, real 42 x4, no label moved. It was then taken out and written again test-first.

## Trial 3 on Claude (15 Dec) — every bar holds
run: `npm run eval:score`, Claude only, the same 7 pairs, at 981e3a1a: exit 0 after 5 min, 90 calls, $1.06, no failed call.
totals, new vs today (5 runs each): backend 94 x5 vs 100 x5, contabil 88 x5 vs 100 x5, teacher 62 x5 vs 75,78,78,75,78,
EM 80 x5 vs 91 x5, support 38 x5 vs 38 x5, chef 6 x5 vs 6,11,6,11,11, real 42 x5 vs 51,51,51,52,51. The new spread is 0
on all 7 pairs; today's is 3, 5 and 1 on teacher, chef and real.
similar check: 20/20 agree with the hand labels in each of 5 runs. Quotes outside the recruiter view: new 0; today's 42
lines (2 on EM, 40 on real: 8 hidden answers per run).
backend, 97 in trial 2 and 94 now: the keyword "query optimization" (the CV says "rewriting PostgreSQL queries and adding
indexes") is no longer offered as a similar pair, in all 5 runs; every requirement stays met. Worked out from the parts,
not from a label listing: the job has no language or education requirement, so the weights are over 90, and all
requirements met with 5 of 6 keywords give 94.4.
hand reading, real pair (42; the labels of the 4 runs of the fix try, the same prompt): requirements 10.5 of 20 weighted
points. Met: workflow and data processing systems (the skills line), operational workflows, remote work. Partial: the
high-volume operational team (no global regions), data analysis (no BI tool), projects with little supervision,
communication (Stakeholder Management), Fluent English by the rule (the CV's English has no level), startup or high growth
(a loose line on lead generation: the weakest label, a nice-to-have worth 1.25 points). Missing: both AI requirements
(the CV names no AI). Keywords 4 of 20: standard operating procedures, automation and data analysis are written on the
CV; process maps (with Business Process Modeling) and Kissflow (with Softr or Make.com) are similar pairs the check
confirms; the job title and the team name still count as missing keywords (part 3 takes them out of the list).
spend on 15 Dec: 228 real calls, about $2.44 (trial 2 and its diagnosis 114, the fix try 24, trial 3 90), announced as
about 100 and then about 125 calls. With 9 Dec: 337 calls, about $3.66 for this part.

## Published — part 2 is live (15 Dec 2026, 16:33 UTC)
merge: PR 135 into main, abf8400a (16:32 UTC), after both checks passed on c844fda9.
order: the database first (`npx supabase db push`: one migration, `20261210090000_match_v2.sql`; a dry run before showed
only that one, and one after shows the remote up to date), then the API (`resumora-api`, version 426b988f, 100%), then
the site (`index-_xmbGqht.js`, built at c844fda9 before the merge; main's tree is the same).
confirmed live: the site serves `index-_xmbGqht.js` (same size as the build), the Worker's `/health` answers ok, and,
signed in through Cosmin's Chrome, his 7 Dec job went from 51 to 42 with "Recalculated with the new rule"; a reload gave
the stored 42 with no new calculation (the CV hash read back from the database).
cost: weekly usage 20% of all models at the end (7% at the end of the build, 9 Dec) · review agents: 17 (15 Sonnet, 2
Opus) · guard denials: 0 · real AI: 337 calls, about $3.66 over three trial runs, plus one live rescore of his job.
open: part 3 (questions, the answer bank, the keyword rules, background drafts), with its own plan and trial.
