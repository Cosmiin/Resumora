# The role read as a whole (design)

Approved by the owner on 2 Dec 2026 (proposal page "Propunere: rolul citit ca întreg", decisions d1 = build as proposed, d2 = every role changed in a round goes through the end-of-round approval screen).

## Why

A role with one line and three answers came back with five lines that said the same three things, and its score went from 68 to 85. Three writers work on a role after its questions (the line rewrite, the new lines of a thin role, the step that places leftover facts) and none sees what the others wrote. Nothing reads the role as a whole after the answers, the Base CV has no 4-line limit, and the score gives full points to lines that overlap.

The owner's ask: after a role is enriched or improved, one AI call over the whole role that keeps the score, keeps the role to preferably 3 and at most 4 lines, and removes repetition. And questions that start from the parts of a line (Part 2, its own design section below).

## Goals

- At the end of a role's questions the role is read once as a whole: each fact once, preferably 3 lines, at most 4.
- The person approves the whole role once, with a short explanation of what changed and why it reads better.
- The score never drops because of this step.
- Repetition stops earning points.

## Non-goals

- Roles already written are not touched until they pass through questions or enrichment again.
- No version history.
- No limit on what the person types by hand (a role may hold 5 lines; the next enrichment brings it to 4).
- Tailoring and download are unchanged.
- No model or provider change, no paid service.

## Approaches

- **A. One step at the end, over what today's writers produce (chosen: the owner's idea).** Today's writers stay as they are. Cleans repetition from any source and brings the 4-line limit. If the step fails the person gets what they get today. Cost: one more AI call per role at the role's answer button, two in the main path.
- B. One writer for the whole role, replacing the three. Repetition cannot appear and there are fewer calls, but it replaces three recently tuned steps and needs a long trial. Kept as a later trial.
- C. Patch each writer to see the others' output. No extra call, but still nothing reads the role at the end and there is no 4-line limit.

## Part 1: the whole-role step

### When it runs

At the end of a role's questions: behind the role's answer button (the role's own run), and in every round of the main enrichment path, including "Raise it: N more questions". It runs when the round prepared at least one change for the role, or when the role has more than 4 real lines or a line the score reads as repeating another (so in the main path also for a role with no question).

### What it gets

The role (title, company, period), its lines with the round's prepared changes applied, this round's answers, the score's rules (the five checks of a line and the four things a role must show: what the person did, tools, results, scale), and four examples: two good (a merge, a split) and two wrong (the same number in every line; everything crammed into one long line).

### What it writes

The final role: each fact once; preferably 3 lines, at most 4; merge first; a detail is left out only when the role still does not fit, never a number, and it is named. For every line, the lines it came from. One sentence of explanation for the person, in the language the person uses the app in.

### What the code checks before anything is shown

- 1 to 4 lines; each within 440 characters.
- Every number of the lines it was given is still in the role.
- No number that is in neither the role's text nor its answers.
- No line identical to another, and no line the score marks as repeating another.
- **The score is not lower.** The new role is scored before it is shown (only changed lines are graded; the prediction is stored, so the score after saving costs no call). Below the score the role started the round with: one more try, with the checks' and the score's remarks. Still below: the role gets only the line-level changes, as today, and the screen says so.
- If the AI does not answer, or the result fails the checks twice: the same fallback. No answer is lost.

### Approval

**The role's own run.** Today's "This is how the role will read" screen, showing the whole role in its new order: the explanation (the AI's sentence, then a line counted by code: lines before and after, no number lost), what was left out if anything, the score before and after, the new lines, two buttons ("Keep the new role", "Stay with the old one") and "See how it was". The per-line buttons are gone from this screen; answers stay saved either way. In the fallback the person sees today's per-line screen with one sentence saying the role could not be put in order this time.

**The main path.** The "First, tidy the lines" screen at the start is removed. Nothing a round prepares goes onto the CV unseen any more: after preparing and before the held lines and the scores, one screen "Your roles, put in order" shows a card per changed role (explanation, counts, score before and after, "See the new role and how it was", "Stay with the old one") and one "Looks good" button that puts every role not declined onto the CV. A role in the fallback gets a card too (its line changes, and that it could not be put in order); its held lines are asked about after this screen, as today, unless the role was declined.

### Scoring

- A later line that mostly says what an earlier line says is a repeat and gets no points (today: only when it adds nothing at all).
- The "what the role shows" checklist counts 3 to 4 lines as right (today 3 to 6).
- New score policy, so every role is scored again once. A role with repeated lines may score lower until it passes through the step.

## Part 2: questions from the parts of a line (built after Part 1 is live)

A line that packs several things gets a question for each part, at most 3 for one line; each question shows the line with its part marked, has 2 to 4 options and room for the person's own words; at the end the line is split into 2 or 3. The general "normal week" question stays only for a role with no real line and gets options. The app's own gap questions (results, tools, scale) get options. Today's limits stay (6 a run, 8 in the main path).

## Trial before publishing (both parts)

Real AI on the owner's Philip Morris role (the one line from before his run and his three answers; never committed) and on the sample CVs, in English and Romanian. The owner sees the lines, the explanations, the scores and the wait times, and decides.

## Left to the builder

The step's request and answer shapes, where the retry lives (server), the names, the layout of the new screens within the existing run and path styles, and the wording of new texts in English and Romanian.
