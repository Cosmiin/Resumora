# Tailoring: an honest, steady score, better questions, fewer steps

Date: 9 Dec 2026. For: Cosmin (owner). Decisions A–F and the rules card were approved on 9 Dec 2026 at 12:04 UTC
on the decision page https://claude.ai/artifact/PNMF24pcEUy3cS6FjTSpRE. This document turns them into a build design.
Paths are relative to the product repo.

## 1. Why

Cosmin's ask (9 Dec): questions that fit the enriched CV, the ad and its keywords (at most 20, reusable across jobs);
a keyword list taken from the job first, then matched against the CV; the fewest steps (paste the ad, answer,
download); a score that is steady, rises visibly only when answers really help, and is never inflated.

What was verified on his job of 7 Dec (4701b024, "Lifecycle Operations Lead"):

1. **Hidden answers inflate the score.** The score reads the whole Base CV: notes (questions and answers stored hidden
   on roles, also those of a deleted job), role facts, skipped marks, hidden sections. 8 labels quoted a note's
   question text. Base 51 would be about 41 without them. (`score.ts:11-21`, `score-prompts.ts:16-23`.)
2. **The AI, not the points, picks the questions.** The 12 gaps asked were worth 25 points; the 9 left out were worth
   29 (the English level alone +15, and it lifts the 69 cap). Languages, certificates and degrees are never asked
   (`question-prompts.ts:105`, `questions.ts:240`).
3. **Answers are tied to the job.** 7 of 12 questions repeated earlier "Yes" answers; "No" is never stored
   (`questions.ts:47-63, 276-321`).
4. **The same CV and job score 4–10 points apart** on 6 of 9 test pairs.
5. **Every AI call loses 1–2 s** failing on OpenRouter (402) and OpenAI (429 twice) before Claude answers
   (`call-model.ts:112-135`).

## 2. What Cosmin decided

- **A. The "similar" label.** A second AI check, only on "similar" labels, before the score is shown. Its answer is
  kept per pair (Kissflow ↔ Make.com) and reused at every job. The pairs appear on the final page with "Nu e similar"
  to correct a wrong one. "Similar" is worth what "partial" is (half).
- **B. Which questions.** Up to 20, chosen and ordered by code by the points they can bring, must-haves first.
  Languages (the person picks a level from a list) and certificates (a Yes adds the certificate to the job's CV) are
  asked too. Two gaps that say the same thing become one question. Degrees are not asked: they are named at the end,
  with a link to where they are added.
- **C. Answers for all jobs.** Each answer (Yes with the roles ticked, or No) is kept once per tool or skill, not per
  job. At the next job it comes pre-filled and can be changed. Earlier answers and what was said while enriching the
  CV come in too.
- **D. The questions screen.** One list: every new question open, the most valuable on top; below, "Deja știm",
  folded, each with "Schimbă".
- **E. Keywords.** Only what a recruiter would search for (tools, skills, domains, certifications). The job title and
  team names leave the list (the title is matched through the CV title, which the person picks). A short and a long
  form (BI, Business Intelligence) count once. All keywords weigh the same; the must-have ones are asked first.
  Jobs saved before keep their old lists.
- **F. AI order.** Claude first while the others have no credit; when they are recharged, back to today's order.

The rules card, approved as written:

- **An honest score.** The score reads only the CV the recruiter receives: no hidden answers, and the same limit as
  the downloaded file (at most 4 lines a role), before and after. Name, contact details and photo never reach an AI.
  A "Yes" to a tool or skill always shows in the job's CV: in a fitting line of the role, else in the skills list,
  with the ad's name and "Anulează". What the AI adds without the person's confirmation ("de verificat") counts only
  after "Confirm". Exactly four verdicts: met, partial, similar, missing; what the AI only guesses today is partial.
- **A steady score.** The same CV and job give the same score: code decides all it can (a word written exactly on the
  CV, the language level, the years of work), and verdicts given once are kept. One language rule: C1 or above meets
  "fluent", however the language is written. The after-score changes only where the text changed, and every extra
  point shows the line that brings it. The before-score is redone when the main CV changed, the next time the job is
  opened. An old job is rescored with the new rule when it is tailored, so the score does not seem to drop.
- **Fewer steps.** After pasting the ad, the job page opens (not the list). The questions are prepared in the
  background while the job page is open: the screen opens without waiting, and jobs never opened cost nothing. The
  final page shows the keywords as "x of y" (exact, similar, missing; today a partial one shows as missing) and what is
  still missing, with a link to where it is fixed (for example, studies).

Still open since 27 Nov: a ticked requirement with no fitting line in the role gets 1–2 clarifying questions and a
line written from the answer; 4 detail picks wait on https://claude.ai/artifact/PqjkFyd9Cn3uTUqSU8ctjE. Until then,
such a "Yes" (a requirement that is an activity, not a tool or skill) has no place on the CV, so the score does not
rise for it.

## 3. Goals, non-goals, anti-goals

Goals
- The score reads only what a recruiter receives, and the same inputs give the same score.
- Points rise only from new words on the job's CV, and each rise names its line.
- Up to 20 questions chosen and ordered by code, covering languages and certificates; one answer per tool or skill,
  reused across jobs.
- One questions screen that opens without a wait; known answers folded under "Deja știm".
- Keywords a recruiter would search for, matched by code.
- Claude first while the others have no credit.

Non-goals
- No change to how the writers word a role, beyond receiving the answers.
- No new line written into a role for a requirement without a fitting line (waits for the 27 Nov picks).
- Tailoring answers never change the Base CV (a level answer goes into the job's copy only).
- Old jobs keep their keyword lists.
- No trial of a cheaper Claude model (offered separately, not part of this).

Anti-goals: a failure even if everything else works
- A score that rises without new words on the CV.
- A question the person already answered, asked again (unless they change it).
- A "Yes" to a tool or skill that leaves no trace on the job's CV.
- A name, contact detail or photo reaching an AI.
- A must-have left unasked because the AI chose other questions.
- Zero questions shown silently because a background step failed or was late.

## 4. Constraints

- Privacy: `stripHeader` runs before every AI call; the photo never leaves; new tables are owner-only (RLS), part of
  the account export (`apps/api/src/account/repo.ts` USER_TABLES) and deleted with the account.
- Database: a new migration file for every change; never edit an applied one (ADR 0008); never `db:reset`. A new AI
  task needs a new `log_ai_call` allowlist migration with a pgTAP test (`prompt-registry.test.ts` checks the newest).
- Stored scores are parsed strictly by the API and the web (`MatchScoreSchema`, `JobScoreSchema`). Every reader is
  widened and live before any writer stores a new value. Scores of different policies are never compared.
- Prompts live in the registry: every prompt change bumps its version and hash. A prompt change is kept only if it
  wins or ties in a trial against today's prompt (eval/tailor README).
- Every AI call goes through `callModel` (ADR 0007) and is logged in `ai_calls`.
- Real-AI trials: call counts and cost are announced to Cosmin first; only Claude has credit (watch its 429 ramp).
- Lint, typecheck and tests pass before every push.

## 5. Approaches considered

Three whole designs were drafted on 9 Dec and attacked by a red team:

- **Smallest change:** keep the AI deciding the labels, filter the notes out, raise the question cap. Cheap, but the
  4–10 point noise and the AI-chosen questions stay.
- **Determinism first:** code decides everything it can (exact words, languages, years), AI verdicts are stored and
  reused, the after-score only moves where text moved. Steady, more code.
- **Person first:** the screens and answers drive the shape: an answer bank across jobs, questions ready before the
  click, one list.

Chosen: determinism first for the score, person first for the questions and screens, with the red team's blockers
built in (answers in their own table, a new policy marker with readers first, no silent zero questions, one term
matcher, one language rule, the line cap protecting nothing it should not). Cosmin's picks A–F match this.

## 6. Design

### 6.1 The recruiter view

A shared function `recruiterView(cv, { job, review?, baseSnapshot? })` (new, `packages/shared/src/recruiter-view.ts`)
returns the CV as the recruiter receives it:

- no notes on roles, projects or volunteering; no role facts; no skipped marks; no unclear skills;
- no role or volunteering description (they are not on the CV since 2 Dec; projects keep theirs);
- no section listed in `layout.hidden`; no hidden course, award, publication or interest (`withoutHidden`);
- at most four lines a role, chosen as the download chooses them: `capBullets(cv, relevance(cv, { job }))`, the same
  call as `outgoing()` in `apps/web/src/export/fit-content.ts`;
- for a tailored copy (when `review` and `baseSnapshot` are given): an AI change the person has not confirmed (its
  review entry is kept, inferred and not reviewed) does not count. A line takes back its Base wording (a line that
  is new is left out), an unconfirmed summary guess is cut out (`applyGuesses`), an unconfirmed new skill is left out.

`visibleTexts(view)` lists its text values in document order. `stripHeader` (API) still runs first for privacy.

Every score call site uses the view: `jobs/consumer.ts` (Score 1 after the ad is read), `jobs/routes.ts`
POST `/:id/score`, `tailor/routes.ts` `rescoreBase`, `tailor/accept.ts` `scoreTailored` (also used by
`tailored-routes.ts` for the re-check after an edit). The AI gets the view, never the full CV. Quotes are checked
against `visibleTexts`, never against note texts.

### 6.2 Policy `match/2` and four verdicts

- `status`: `met | partial | similar | missing`. Points: met 1, partial 0.5, similar 0.5, missing 0. Weights,
  the 69 cap (a must-have worth 0) and the bands stay as in `match/1`.
- No guesses: the model has no `inferred` flag any more; what was a guess is `partial`. Stored `match/2` labels keep
  `inferred: false`, so every reader keeps working.
- New optional label fields: `by` (`text`: decided by code from the words; `rule`: a code rule such as languages;
  `ai`; `carried`: kept from the previous score), `cvTerm` and `jobTerm` (on a similar label).
- A score stores `cvHash`: a hash of `visibleTexts` of the view it read.
- Two scores of different policies are never compared: `fallen()`, the final page's before → after, `raiseSteps`
  and the carry rule (6.5) need both on `match/2`. A `match/1` Base score is redone before a tailoring (6.11).

### 6.3 What code decides

1. **Keywords: met only by code.** A keyword is met when the term, or another form of it (6.6), stands as a whole
   word or phrase in one visible text, ignoring letter case, accents, the Romanian cedilla/comma-below letters, and
   spaces versus hyphens ("Power BI" = "Power-BI" = "PowerBI"; "Java" is not in "JavaScript"). One shared matcher
   (`packages/shared/src/terms.ts`) replaces the private copies in `cv-rules.ts`, `evidence.ts`, `section-pass.ts`,
   `tailor-insights.ts` and `score.ts`. The AI never makes a keyword met.
2. **Languages: one rule.** For a language requirement, every language it names must be on the CV, found under any
   of its names (one table of language names in the languages CVs and ads are written in; it replaces
   `fluentEvidence` in `score.ts` and `languageLevel` in `evidence.ts`). The level asked comes from the ad's words:
   fluent, advanced, proficient = C1; native, mother tongue = C2; CEFR codes and the level words already in
   `evidence.ts`. A CV level at or above the one asked meets it (so C1 meets "fluent"). Below it: partial. The
   language on the CV with no readable level: partial, and the questions ask its level (6.7). Not on the CV:
   missing. No level asked: met when the language is on the CV.
3. **Years of work and level.** Years are counted from the dates of the roles in `experience` (overlaps once; a
   missing month reads as January for a start and December for an end; a current role ends today; roles without a
   start date are left out). Level: `intern` under 1 year when every title says intern, trainee, stagiar or
   practicant; `junior` under 3 years; `mid` under 6; `senior` from 6; `lead` from 6 years when a role of the last
   five years has a leading title (lead, head, director, manager, chief, principal, șef, coordonator); `unknown` when
   no role has dates. The AI no longer judges the level.
4. **Quotes.** Every quote the AI gives must stand in one visible text (as today, plus the cedilla/comma folding of
   `romanianDiacritics`); otherwise the label is missing.
5. Points, cap, bands, the carry rule and the guards (6.5).

### 6.4 What the AI decides, and the similar check (A)

One `tailor_score` call gets the view, the requirements code did not decide, and the keywords code did not find. For
each it returns `met | partial | similar | missing` with a verbatim quote. `similar` also names `cvTerm` (on the CV,
inside the quote) and `jobTerm` (the ad's thing). Code checks that `cvTerm` is inside the quote, that `jobTerm` is in
the requirement's text (or is the keyword), and that `jobTerm` is not on the CV (else code would have found it); a
failed check makes the label missing. Only code meets a keyword; one code did not find counts only as a similar pair
(decision G, after the 9 Dec trial: a keyword partial on a loose line flipped between runs), so the AI's met or partial
for a keyword is read as missing, and the prompt asks only similar or missing for keywords.

Every similar label then goes through the second check, before the score is saved and shown:

- New AI task `tailor_similar` (tier cheap). Input: the pairs not yet judged for this person, each with the ad's line
  it comes from. No CV text, no header.
- Its answer per pair: `same` (another name for the same thing), `similar` (a different tool or method of the same
  kind, used for the same work), `unrelated`.
- On a requirement: same → met, similar → similar, unrelated → missing. On a keyword: same or similar → similar (an
  ATS looking for the ad's word would not find it), unrelated → missing.
- Verdicts are kept per person and pair in a new table `similar_pairs` (terms folded as `sameSkill` folds them) and
  reused at every job: the same pair always gets the same answer. A pair the person marked "Nu e similar" is
  unrelated from then on and is never sent to the AI again.
- The mapping is applied in code when a score is computed, so a verdict changed by the person moves every stored
  score of theirs on the next read or re-check without an AI call.
- Cost: one small call when a score meets new pairs (about $0.005 and 2 s, in the background); nothing when every pair
  is known.

### 6.5 Same input, same score; the after-score moves only where the text moved

- **Same input:** a score asked again for a job with the same requirement texts and keywords, the same `cvHash` and
  the same policy reuses the stored labels: no AI call, the same total.
- **Score 2, and Score 1 redone after the person edited the CV,** start from the previous labels (Score 1's for
  Score 2; the previous Score 1's when it is redone):
  - code-decided labels are recomputed (they move only when the words move);
  - a met label whose quoted parts all still stand in the new view is carried without asking;
  - only the other labels go to the AI;
  - **rise guard:** an AI label above its previous status stands only when at least one quoted part is new text, that
    is, not in any visible text of the copy's starting point (`baseSnapshot`, which for a translated copy is the
    translated Base CV). Otherwise the previous label stays. Off for a Score 1 redone after the person's own edits.
  - **fall guard:** an AI label below its previous status stands only when the previous quote is gone from the new
    view. Otherwise the previous label stays. For a translated copy the previous quotes are in another language and
    cannot be found: there the fall guard compares with nothing and the AI label stands (a known limit).
- This replaces the previous-label ratchet (`score.ts:107-116`), `keptInferred` and `keptInferredTexts`.
- The final page lists every label whose worth rose, with the points it brings and its quote: the line that brings it.

### 6.6 Keywords (E)

- `job_keywords` lists only terms a recruiter would search a CV for: tools, software, methods, standards,
  certifications, hard skills, domain terms. Never the job's title, a team or department name, a company name.
  When the ad uses two forms of one term (BI and Business Intelligence), one entry, with the other form in `also`.
- Stored: `keywords` (the terms, the ad's spelling, most important first, as today) plus an optional
  `keywordForms` (`{ term: [other forms] }`). Labels keep the ref `k:<term>`. Old jobs keep their lists.
- All keywords weigh the same in the score. A keyword that stands in a must-have's text counts as a must-have for
  the order of the questions.
- The job's title is matched through the CV title the person picks on the final page (unchanged).

### 6.7 Questions (B)

Built in code from the Base score (`match/2`), every label that is not met:

- a tool, skill, experience or other requirement, and every keyword → a **use** row: tick the roles where it is true,
  or No;
- a language requirement → a **level** row, built by code without AI: A1, A2, B1, B2, C1, C2/native, or "I don't
  speak it";
- a certification requirement → a **holds** row: Yes or No;
- education → no row: the final page names it, with a link to the editor.

Grouping: a keyword (or another form of it) that stands in a requirement's text joins that requirement's row. A row
can therefore cover several refs (`gaps: string[]`).

Order: the points a row can bring, by the score's own formula (all its refs met, the cap included, as `raiseSteps`
does for one ref); then must-have rows first; then the keyword's place in the ad. At most 20 new rows. Rows already
answered (6.8) do not count towards the 20.

Wording: one `tailor_questions` call writes the new use rows: `text` (at most 12 words, "Did you…/Have you…", about
the tool or skill itself so that the answer holds for any job), `skill` (the name as on a CV, in the ad's language),
`group` (technical or professional), `roleIds` and `hint` (as today, kept only when the words stand in that role), and
`answeredBy` (a known skill from the bank that already covers it under another name; kept only when it is one of the
names sent). Level and holds rows need no AI: the web shows them from the language or certificate name.

Which paths change: the rows replace the main gap screen (`askGaps`). The second round after a run whose score fell
(`askGaps` with `supplement`) keeps its place and builds its rows the same way, only for the labels that fell, without
the known ones. `askAcross` and the per-role `askQuestions` are no longer called by the web and stay as they are. The
"I used something similar" answer is not offered since 27 Nov (a stored one reads as No); the bank stores yes, no, a
level or holds.

Requirements that are activities (category `experience` or `other`) are asked as today and ranked by points like the
rest (Cosmin's pick B): the writers use a Yes where the role has a fitting line. Only the Skills fallback (6.9) is
limited to tools and skills.

Corrections, 22 Dec 2026 (found on the local copy after PR 3 was live; plan `tailoring-fixes-2026-12-22`):

- One certificate, one row. A keyword inside a certificate's name ("Zapier" in "Zapier Certified Expert") does not keep
  the certificate's own keyword from joining its row. A line that names several of the job's keywords ("PMP or CAPM
  certification") is asked through the ones the wording call says are certificates: each has its own Yes or No row,
  which stands for the line too, and the line has none of its own. A keyword is taken for a certificate only when a line
  that asks for one names it; any other stays a use row. Such a keyword goes to the wording call together with that
  line: alone, "PRINCE2" was once read as the method. The kept answer's key leaves out the word "certification", so
  "PMP" and "PMP certification" are one answer.
- A keyword about a language and nothing else ("German B2", "written English") is read as a language requirement is: it
  joins the language's level row, or asks nothing when the CV shows the language.
- The wording call says first what the row asks about (a product, work or a certificate), so its verb fits: a product
  is used, work is done, a certificate is held. A row without a keyword is asked in everyday words and wholly in the
  app's language ("Ai corectat texte?", never "Ai făcut proofreading?"); only a keyword stays as the ad writes it.

### 6.8 One answer per tool or skill, for every job (C)

- New table `answer_bank`: owner, key, kind (`use | level | holds`), name, answer (yes, no, or a level), role ids,
  updated at, the job it was last given for. Owner-only.
- Key: `sameSkill(name)` for a use row (the keyword's term, or the question's skill); `lang:<language>` for a level;
  `cert:<name>` for a certificate.
- When the person sends the screen ("Tailor my CV"), every answered row is saved: Yes with the roles ticked, No, a
  level, or holds. Skipped rows are not saved.
- When questions are built, a row whose key is in the bank (or whose `answeredBy` names a bank row) is a known row:
  its answer comes pre-filled under "Deja știm", and changing it updates the bank.
- A Yes whose roles have all left the CV is asked again.
- Earlier answers come in once: the first time a person with no bank rows tailors, the answers of their earlier runs
  are copied in (the newest per key).
- What they said while enriching the CV: a row whose term stands, as a whole word, in a role's enrichment notes or
  facts comes pre-filled as Yes for those roles under "Deja știm", marked as coming from the enrichment. It is saved
  in the bank only when the screen is sent.
- The job notes the answers leave on roles (today's `saveAnswers`) are still written, because the writers read them;
  they no longer count in the score (6.1).

### 6.9 What an answer changes in the job's CV

- **Yes (use) with roles:** each ticked role's writer gets it as confirmed (as today). When the run finishes, if the
  term is not on the job's CV as the recruiter sees it, it is added to the skills list (technical or professional, by
  the row's group) with the ad's name, as a new skill with "Anulează" (the existing Remove of a new skill). Never the
  Base CV. This fallback applies only to a row that carries a keyword or a requirement of category `skill`; the name
  added is the keyword's term, else the row's `skill`. A row about an activity gets no fallback (section 2, still open
  since 27 Nov).
- **Level:** the job's copy gets the language at that level (added when missing), before the roles are written.
- **Holds Yes:** the certificate goes into the copy's certifications, with the ad's name.
- **No:** nothing is written; it is kept in the bank.

### 6.10 The questions screen (D) and fewer steps

- One list: every new row open (no "show more"), the most valuable on top; under it "Deja știm (N)", folded, each
  known row with its answer and "Schimbă" to change it in place.
- After pasting the ad the job page opens (`AddJobDialog` goes to `/jobs/:id`).
- While the job page is open and its Base score is ready, the page asks the server to prepare the questions
  (POST `/jobs/:id/questions`). The server builds the rows (6.7–6.8) and stores the draft (new table
  `question_drafts`: job, owner, the Base score's `cvHash`, the question language, the rows). Starting the tailoring
  copies a draft that still matches (same `cvHash` and language, known rows refreshed from the bank) into the run, so
  the screen opens at once. While the preparation runs, the flow waits for that same request. Without a matching
  draft (page reloaded, CV changed, other language) the rows are built live, as today. The draft is written in the
  language the language step pre-selects (the person's preference); another pick builds the rows live.
- Never zero questions silently: when building fails, the flow shows the error with "Try again".
- Jobs never opened cost nothing; a job opened and not tailored costs one questions call (about $0.02–0.03).

### 6.11 A fresh before-score

- Opening a job whose Base score has a `cvHash` that differs from the current Base CV's (the person edited the CV)
  shows the old score as updating and redoes it (POST `/jobs/:id/score` may now rescore when the score is stale; the
  score reply says `baseStale`).
- An old job (`match/1` Base score, which has no `cvHash`) counts as stale too: it is rescored with `match/2` the next
  time the job is opened, and at the latest when the person starts tailoring it, before the questions, so before and
  after use one rule. The page says the score was recalculated with the new rule.
- A tailored copy whose score is still `match/1` is re-checked (6.5) the next time its final page or editor opens.
- Jobs never opened keep their old number in the list, without a marker; nothing is rescored in bulk.

### 6.12 The final page

- The match before → after, and each point gained with the line that brings it (6.5).
- Keywords as "x of y": exact (met), similar (partial or similar), missing. The same three states on the job page.
- The similar pairs ("Kissflow ↔ Make.com") with "Nu e similar": saves the person's verdict and re-checks both scores
  in code (6.4).
- What is still missing, grouped, with where to fix it: studies, languages and certificates link to the editor.
- "De verificat" items: confirming one re-checks the score at once (it counts from then on).
- The must-haves list agrees with the cap: met, partly (partial or similar), not covered (missing).

### 6.13 AI order (F)

`providersFromEnv` takes the order from a setting, `AI_PROVIDER_ORDER` (for example `anthropic,openrouter,openai`);
without it, today's order. Providers it does not name follow in today's order, and unknown names are ignored, so a typo
never drops a provider. The setting is a plain config value in `apps/api/wrangler.jsonc` (`vars`), shipped with PR 1
and set to Claude first. When OpenRouter or OpenAI is recharged, the line goes back to today's order and is published:
noted in the project memory so it is not forgotten.

## 7. Data changes

| What | Change | Migration |
|---|---|---|
| Match label | status `similar`; optional `by`, `cvTerm`, `jobTerm` | none (jsonb) |
| Match score | policy `match/1 \| match/2`; optional `cvHash` | none (jsonb) |
| Job score reply | optional `baseStale` | none |
| Question | kinds `level`, `holds`; optional `gaps`, `known`, `from` (`bank \| enrich`), `group` | none (jsonb) |
| Job reading | optional `keywordForms` | none (jsonb) |
| `answer_bank` | new table, owner-only, export, cascade | new |
| `similar_pairs` | new table, owner-only, export, cascade | new |
| `question_drafts` | new table, owner-only, cascade | new |
| `log_ai_call` allowlist | adds `tailor_similar` | new, with pgTAP test |

Readers first: the widened schemas ship and are live before any writer stores a new value.

## 8. Order of work: three pull requests

1. **Faster and clearer** (no AI text changes, no trial): F; paste → job page; keywords in three states on the job
   page and the final page; the must-haves list agrees with the cap; every reader widened (section 7).
2. **An honest, steady score** (`match/2`): 6.1–6.5, 6.11, 6.12. Real-AI trial before publishing.
3. **Questions, answers and keywords:** 6.6–6.10. Real-AI trial before publishing.

Each is merged, its migrations pushed, the API and the site published, and the live site checked, before the next
one is published.

## 9. Tests and trials

- Unit and route tests for every rule above, test first. The cases that matter most: a note's question quoted as
  evidence is missing; "Power BI" met on "PowerBI"; "Java" missing on "JavaScript"; "Fluent English" with "Engleză |
  C1" met, with "English" and no level partial; a guess is partial; a cached pair makes no AI call; the same input
  twice gives the same total with one AI call; a rise quoting only old text is refused; a fall with the old quote
  still there is refused; 26 candidates give 20 rows in points order with the English level first; a banked Yes is
  not asked again; a Yes not on the CV lands in Skills; a translated copy keeps role ids for the ticks.
- `match/1` rows still parse and keep their totals; the web shows them as before.
- Real-AI trials run on Claude only, with the call count and cost told to Cosmin first (method:
  `ai-trial-method` in the project memory: 5 runs per role, examples never from trial roles, verdicts computed in
  code, a same-hour control with today's prompt). The bar for each changed prompt:
  - `tailor_score` (`match/2`), on the 7 Dec job and others, without reusing stored labels: the spread of the total
    over 5 runs is smaller than today's prompt's on the same pairs; every label above missing quotes the recruiter
    view (checked by code); the 7 Dec Base score is read by hand against its view.
  - `tailor_similar`: on pairs taken from the trial ads and labelled by hand beforehand (same, similar, unrelated),
    at least 9 in 10 verdicts agree with the hand label, in every run.
  - `tailor_questions`: the wording of the rows, graded on whole roles as in the method, ties or beats today's. The
    choice and order of the rows is code, tested by unit tests.
  - AI-written CV text that reads poorly is shown to Cosmin before anything is published.

## 10. Calls made in this design (for Cosmin to check)

- The level from years of work and titles (6.3.3), since code now decides it.
- A language on the CV without a level is partial and asked.
- A keyword's "same" verdict counts as similar, not met: an ATS looking for the ad's word would not find it.
- Level and certificate answers go into the job's copy before the roles are written; the Skills fallback runs when
  the run finishes, after the writers.
- Earlier answers are copied once from earlier runs; enrichment notes pre-fill but are saved only when sent.
- Known rows do not count towards the 20.
- Job notes from answers are still written for the writers; they no longer count in the score.
- A translated copy gets the rise guard but not the fall guard (6.5).
- An old job is rescored with the new rule the next time it is opened, not only when it is tailored (6.11): about
  $0.03 per old job opened; jobs never opened cost nothing.
- Activity requirements are asked and ranked like the rest; only tools and skills get the Skills fallback (6.7, 6.9).
- The second round after a run whose score fell stays, built the same way (6.7).
- The background draft uses the language the person would pick by default (6.10).
- The trial bars in section 9.
- The AI order is a config value shipped with the code (6.13).

## 11. Left to the builder

Names of helpers and files beyond those named; the hash function (a stable hash of the joined texts); the table of
language names; how the web shows "updating"; test fixtures.
