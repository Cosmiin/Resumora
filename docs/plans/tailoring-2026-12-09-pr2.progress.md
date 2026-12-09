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
