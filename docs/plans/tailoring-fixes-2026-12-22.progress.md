# Progress: the five defects left after PR 3

Plan: `docs/plans/tailoring-fixes-2026-12-22.md` · worktree `resumora-tailor2`, branch `claude/project-thread-wcmmrk` ·
part base `d7b68fca` (origin/main, 22 Dec 2026)

## Task 1: A certificate whose name holds another keyword is asked once — done
session: Tailoring rebuild · builder: claude
commit: cee89409 (base 7fd2327c) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: none

## Task 2: A new job's score shows by itself — done
session: Tailoring rebuild · builder: claude
commit: 5795abde (base cee89409) · reviews: 1 (agents) · fix rounds: 0 · guard denials: 0
open: someone without a Base CV reads "Checking the ad against your CV…" for up to two minutes, then what they read before

## Task 3: A language with its level is one question, and the ad's line has no list mark — done
session: Tailoring rebuild · builder: claude
commit: e94513bb (base 5795abde) · reviews: 1 (agents) · fix rounds: 0 (one missing test added after the review) · guard denials: 0
open: none

## Task 4: The question's verb fits the thing, and a certificate among several is asked once — done
session: Tailoring rebuild · builder: claude
commit: 303e38fd (base e94513bb) · reviews: 1 (agents), then the whole-branch review · fix rounds: 0 · guard denials: 0
open: the two notes of the whole-branch review, below
- The trial changed the wording twice after the task's own review (everyday words for a row without a keyword; a
  certificate's line sent with its keywords). The whole-branch review covers both.
- Trial on Claude, 22 Dec: 295 calls, about $4.04, none failed. Reports stay outside git.
  1. First look and first full run (20 + 179 calls): "use" on things that are not tools: live 13 of 289, new 0 of 289;
     tools keep it, 141 of 141 on both. The grader's three answers together: 92% on both. Every bar passed, but the
     questions read by hand were worse in Romanian for lines without a keyword ("Ai făcut negotiation?"). Cause: two
     Romanian examples of mine with an English noun. Removed, and the rule added.
  2. Second run (77 calls): live 13 of 133, new 0 of 133; tools 68 of 68 on both; the three answers together 83% against
     82%; Romanian questions for English lines that keep an English word: 4 of 81 against 7 of 81. One run took PRINCE2
     and CSM for methods. Cause: each keyword went without the line that asks for it. Now they go together.
  3. Third run (19 calls): every certificate asked yes or no, once, in every run; the tools and methods of such lines
     still asked by ticking roles.

## End of the part
- Whole-branch review (Opus, base d7b68fca): pass. Two low notes, left as they are because both are rare:
  1. In a line with several certificates, one that the CV's enrichment already mentions comes filled in as "Yes" in that
     role, not as a yes-or-no row; kept so, its name goes among the skills.
  2. When the ad's keywords hold two spellings of one certificate ("PMP", "PMP certification"), the one row goes by the
     first spelling.
- Walk-through on a local copy before the merge, made-up CV and two made-up ads. Job 1: the score showed by itself (35),
  13 questions, each certificate and German once, 86 after tailoring; a blank answer left no trace. Job 2: the list
  filled in by itself (3), 7 new questions, 6 already known, one of them changed on the spot, 60 after tailoring.
- Seen on the way, older than this part: the database's `log_ai_call` does not know the `enrich_v2_*` task names, so the
  calls of the new enrichment are not in `ai_calls`, on the live site either. The calls themselves work.
- cost: weekly usage at the start not noted, 27% at the end (all models) · review agents: 5 (4 Sonnet, 1 Opus) · guard
  denials: 0 · Claude context: compacted once, 51% at the end
