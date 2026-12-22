# Tailoring: the five defects left after PR 3 — implementation plan

> Built with the resumora `claude-build` skill (owner's rule): one task at a time, test-first, a fresh review agent per
> task, then a whole-branch review. Progress goes to `docs/plans/tailoring-fixes-2026-12-22.progress.md`.

**Goal:** Nothing is asked twice on the questions screen, a new job's score shows without a click, a question about work
is not worded as if it were a tool, and the ad's quoted line reads as a sentence.

**Why:** Cosmin asked on 22 Dec 2026 to continue with the fixes left after PR 136 (`d7b68fca`), found while the new
version was walked through on the local copy:

1. a certificate the ad asks for is asked twice, "Do you hold X?" and "Did you use X?";
2. a new job's page says "Your match score isn't available yet" until "Try again" is pressed;
3. "Did you use error handling?": a keyword that is not a tool is asked about as if it were one;
4. the ad's quoted line keeps its list dash ("- 2+ years…");
5. a language with its level among the keywords ("German B2") is asked as a skill, beside the language's own row.

**Spec:** `docs/superpowers/specs/2026-12-09-tailoring-score-questions-design.md`, sections 6.7, 6.8 and 6.11, with the
corrections added there on 22 Dec 2026.

**Architecture:** Three defects are rules in code (`question-rows.ts`, `languages.ts`, `ad-line.ts`), one is a page that
asks once too early (`JobPage.tsx`, `JobsPage.tsx`), one is the wording prompt (`question-prompts.ts`). The wording call
first says what the thing is (a product, work, a certificate) and then writes the question; code uses the same answer to
ask about a certificate once.

## Global constraints

- The score's rule stays `match/2`: no change to its weights, its prompt (`tailor_score`) or the similar check.
- `stripHeader` before every AI call. No name, contact detail or photo reaches an AI.
- No new AI task, no migration, no new npm package. No secret file is opened (`.env*`, `.dev.vars`).
- A prompt change raises its file's version and hash in `apps/api/src/prompts/registry.ts`. A prompt's examples use no
  word from the trial pairs, from Cosmin's CV or from his 7 Dec job.
- No new string on a screen. Two pages already follow a new job for two minutes, asking every three seconds: those two
  numbers are used again, no other limit is added.
- Rows stored before this change (a run's questions, a prepared draft) read as they do today.
- Lint, typecheck and `npm test` pass before every push.

## Review focus

1. One line asks for several certificates ("PMP or PRINCE2 certification"), or for certificates in tools ("Google
   Analytics or Google Ads certification"): each certificate is asked once, yes or no, and a tool is still asked by
   ticking roles. Task 4.
2. A score that never comes (scoring failed, or there is no CV): the page stops after its two minutes and offers "Try
   again"; a job saved long ago without a score offers it at once, as today. Task 2.
3. A keyword with a language's name and something else in it ("German tax law", "French cuisine") stays a skill. Task 3.
4. A quoted line that starts with a sign of its own (".NET", "“", "$", "(") is left as it is. Task 3.
5. The wording reply calls a tool or a standard a certificate: it is asked as one only when the ad has a line that asks
   for a certificate and names it, so a "Yes" can never put on the CV a certificate the ad does not name. Task 4.

## Task 1: A certificate whose name holds another keyword is asked once

- files: `apps/api/src/tailor/question-rows.ts`, `apps/api/test/question-rows.test.ts`
- deps: none · size: S (about 10 lines of code) · tests: `npm test`

**Goal:** For the line "Zapier Certified Expert" and the keywords "Zapier" and "Zapier Certified Expert", the
certificate's keyword joins the certificate's yes-or-no row, and "Zapier" keeps its own row.

**Why it happens:** a keyword joins a line only when it is the one keyword standing in it (`named.length === 1`). Two
keywords stand in that line, one inside the other, so neither joins, and each gets a "Did you use…" row.

**Change:** in a certificate's line, a keyword that stands inside another keyword of the same line does not count as one
of the line's keywords. Two spellings of one name ("Power BI", "Power-BI") stand in each other: neither goes.

**Acceptance tests** (invented names, "Trello" and "Trello Certified Administrator"):
- both keywords and the line → `holds [r0, k:Trello Certified Administrator]`, `skill [k:Trello]`;
- with a second line "Boards in Trello" (skill) → `k:Trello` joins that line, the certificate's row is the same;
- the certificate's keyword already shown on the CV → `holds [r0]`, `skill [k:Trello]`;
- a tick-the-roles line with the same two keywords is read as before (both rows stand for the line).

**Out of scope:** a line with several certificates (Task 4).

## Task 2: A new job's score shows by itself

- files: `apps/web/src/jobs/JobPage.tsx`, `apps/web/src/jobs/JobsPage.tsx`, `apps/web/src/jobs/job-page.test.tsx`,
  `apps/web/src/jobs/jobs-page.test.tsx`
- new_files: `apps/web/src/jobs/new-job.ts`
- deps: none · size: S (about 30 lines of code) · tests: `npm test`, `npm run typecheck`

**Goal:** After an ad is read, the job's page says "Checking the ad against your CV…" and then shows the score, with no
click and no second AI call. The job list shows the score the same way instead of keeping "–".

**Why it happens:** the queue marks the job ready, then works out the score and saves it (`jobs/consumer.ts`). The page
asks for the score once, when the job turns ready, a few seconds before there is one; the list stops asking at the same
moment.

**Change:**
- `new-job.ts`: `FOLLOW_MS` (120 000) and `isNewJob(job, at?)`, true when the job was added less than `FOLLOW_MS` before
  `at` (now, when not given).
- `JobPage`: a job is new when this page saw it being read, or when it was new as the page opened. While a new job has no
  Base score, the score is asked for again every three seconds, the state line reads "Checking the ad against your CV…"
  and "Try again" is not offered. The wait for the score has two minutes of its own, from the first answer without one:
  reading the ad can take most of the page's first two. Both waits go on in a background tab, since people leave the
  page while the ad is read.
- `JobsPage`: while a loaded job is being read, or is ready, new and without a score, the list is asked for again every
  three seconds, within its two minutes.

**Acceptance tests:**
- page, a job seen being read: "Checking…" without "Try again", then the total; `scoreJob` is never called; the score is
  not asked for again once it is in; the questions are asked for ahead under the new score's hash;
- page, a job already read but added a minute ago: the same;
- page, a new job whose score never comes: two minutes after the first answer without it, "Your match score isn't
  available yet." with "Try again", and no more requests;
- page, its tab in the background from the reading on: the score is there when the person comes back; one failed request
  does not end the wait;
- page, a job added long ago without a score: the text and "Try again" at once, one request (today's tests stay green);
- list: a new job's "–" becomes its score; an old job without a score asks for nothing again.

**Out of scope:** the order of work in the queue (the ad stays readable before the score is in).

## Task 3: A language with its level is one question, and the ad's line has no list mark

- files: `packages/shared/src/languages.ts`, `packages/shared/src/languages.test.ts`,
  `apps/api/src/tailor/question-rows.ts`, `apps/api/test/question-rows.test.ts`, `apps/api/src/tailor/ad-line.ts`,
  `apps/api/src/tailor/ad-line.test.ts`
- deps: Task 1 (same function) · size: S (about 35 lines of code) · tests: `npm test`, `npm run typecheck`

**Goal:** "German B2", "limba engleză" or "written English" among the keywords joins the language's level row (or asks
nothing when the CV shows the language at that level). A quoted line starts with its first word.

**Change:**
- `languages.ts`: `onlyLanguages(text)` replaces `languageOf`: true when the text names at least one language and every
  other word is a level, "language" or "level", a word for how a language is known or used (written, spoken, skills…, in
  English and Romanian), or an "and"/"or".
- `question-rows.ts`: a keyword is about a language when `onlyLanguages` says so, or when it names a language and stands
  whole in one of the job's language lines. It is then read as such a line is: `languageGaps` gives the level rows it
  joins, none when the CV shows it.
- `ad-line.ts`: each sentence of the ad loses the list marks it starts with: bullets, arrows, check marks, emoji and
  other symbols; a dash, an asterisk, a plus or a > with a space after it; a dash right before a word.

**Acceptance tests:**
- `onlyLanguages`: true for "Engleză", "German B2", "English (C1)", "fluent English", "limba engleză B2", "written
  English", "English and French"; false for "German tax law", "French cuisine", "Visual Basic", "nail polish", "B2", "";
- rows: "German B2 or higher" + keyword "German B2" → one level row with both labels; the keyword alone → a level row;
  the CV with German at C1 → no row; the CV with German at A2 → the row; "written English" in "Clear written English" →
  one level row; "German tax law" beside "Fluent German" → its own tick-the-roles row;
- `adLine`: "- 2+ years…", "• …", "– …", "✅ …" without the mark; ".NET…", "“Lean” …" and a dash inside a sentence as
  they are.

**Out of scope:** how the score counts such a keyword (`match/2` stays): see Open.

## Task 4: The question's verb fits the thing, and a certificate among several is asked once

- files: `apps/api/src/tailor/question-prompts.ts`, `apps/api/src/tailor/questions.ts`,
  `apps/api/src/tailor/question-rows.ts`, `apps/api/src/tailor/answer-bank.ts`, `apps/api/src/prompts/registry.ts`,
  `apps/api/test/question-rows.test.ts`, `apps/api/test/answer-bank.test.ts`, `apps/api/test/tailor-questions.test.ts`,
  `apps/api/test/questions-trial.test.ts`, `apps/api/test/tailor-score-guard.test.ts`
- deps: Tasks 1 and 3 · size: M (about 100 lines of code) · tests: `npm test`, `npm run typecheck`, then the trial

**Goal:** "Have you done error handling?" instead of "Did you use error handling?", and one yes-or-no row for each
certificate a line names.

**Change:**
- The reply of a "use" row starts with `what`: "product", "work" or "certificate", before `text`; the prompt ties the
  verb to it. A certificate's row has `what: null`.
- `question-rows.ts`, `certificateRows` (after the wording call): a keyword's own row (no line of its own) that the
  reply calls a certificate, and that a line asking for one names, becomes a yes-or-no row named by the keyword. As with
  a tick-the-roles line that names several keywords, a certificate's line is asked through the yes-or-no rows whose
  keyword it names: each stands for the line too, and the line has no row of its own then. A keyword that stands in the
  line only inside a longer one ("ITIL" in "ITIL 4 Foundation") joins that one's row.
- The rule of Task 1 is made exact: a keyword inside a longer one still counts in the line when it also stands there on
  its own ("CSM or A-CSM certification").
- A certificate's row that has a keyword goes by the reply's name only when that name holds the keyword (or one of its
  forms), else by the keyword: a "Yes" then shows on the CV what the row stands for.
- Lines without a keyword that the reply names alike are one row (`onePerCertificate`). `certificateKey` leaves out the
  word for "certificate", so "PMP" and "PMP certification" are one kept answer. No answer is kept on the live site yet,
  so no kept key changes.

**Acceptance tests** (stand-in model):
- "PMP or CAPM certification" + both keywords, both called certificates → two yes-or-no rows, `[r0, k:PMP]` and
  `[r0, k:CAPM]`, no tick-the-roles row and no row for the line alone; each known on its own from the bank;
- the same line with both keywords called products → they stay tick-the-roles rows, the line keeps its own row;
- a keyword called a certificate that no certificate's line names, or that has a line of its own → stays a
  tick-the-roles row with its text;
- two lines about one certificate, with or without a keyword → one row with both labels, asked once;
- "PMP certification" named by the reply after another certificate of the line → the row goes by its keyword;
- the prompt's version is 4 and its examples name nothing from the trial pairs.

**Added after the trial's first two runs (22 Dec), each with its test:**
- A row without a keyword is asked in everyday words and wholly in the question's language. The first version's
  Romanian examples kept an English noun ("Ai făcut supplier audits?"), and lines without a keyword copied that: "Ai
  făcut negotiation?" where the live wording asks "Ai purtat negocieri?". No Romanian example keeps one now.
- A keyword that a certificate's line names among others goes to the wording call together with that line
  (`certificateLineOf`, used by `certificateRows` too). Alone, "PRINCE2" and "CSM" came back as work in one run of five.

**Trial (real AI, paid; the calls and the cost are said first):** the live wording (v3, from the checkout of `d7b68fca`)
against the new one in the same hour, five runs a side, on ads with many keywords. Which terms are not "used" is set by
hand before the first run; the verdict is counted by code. It passes when the new wording asks about none of those terms
with "use" more often than the live one does, clearly fewer over all runs, and loses no more than 3 points on the
grader's three answers and on the shape. Weak wording is not published: the code of Tasks 1–3 goes out without it.

## End of the part

Whole-branch review (Opus, high); lint, typecheck, `npm test`; push; draft PR. Then the local walk-through, before
merging: a new job shows its score by itself, the certificate is asked once, a language with a level is asked once, the
quoted line has no dash, and a second job shows the kept answers filled in. Then merge, publish (no migration), and the
live site is checked.

## Open (known, not part of this plan)

- The score counts a keyword such as "German B2" as missing on a CV that has German at B2: a keyword is met only by its
  own words, and the name and the level are two texts. Changing that changes `match/2`.
- A tool that is the only keyword of a certificate's line ("AWS certification") joins the certificate's row, so its use is
  not asked about there.
