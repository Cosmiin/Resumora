import type { Bullet, Locale } from "@resumora/shared";

/**
 * Prompts of the six-step enrichment (steps 2, 3, 5, 6), word for word from the trial that tried them on 60 roles
 * (`enrichment-trial/prompts.mjs`, fixes P1–P22, 5 Dec 2026). Change them only with a new trial. The writer's rule 8 is
 * newer (22 Dec 2026): answers are worked into the sentence instead of added after it.
 * Every example here is invented, from fields no trial role used (restaurant kitchen, school, events, lab, gym, library).
 */

const LANG: Record<Locale, string> = { ro: "Romanian", en: "English", fr: "French", de: "German", es: "Spanish", it: "Italian" };
const UPTO: Record<Locale, string> = { ro: "până la N", en: "up to N", fr: "jusqu'à N", de: "bis zu N", es: "hasta N", it: "fino a N" };

type RoleText = { title: string; company: string; bullets: readonly Bullet[] };

// ---------------------------------------------------------------- step 2: merge / split / shorten proposals
const STEP2_NUMBERS = `In a new line every number says what it counts. Two numbers about similar things are told apart clearly, so they never look like a contradiction: "managed a portfolio of 40 flats and renewed over 55 tenancy contracts a year", never "40 flats … renewals for over 55 flats a year".`;

export function step2System(appLang: Locale): string {
  return `You read one role from a CV and propose where its lines should be merged, split or shortened. One rule decides merges and splits: the sphere of work.

Rules:
1. Lines about the same sphere of work, or a very close process, become one line (merge). Merging matters more than splitting, because it shortens the text.
2. Split a line only when it clearly describes operations from very different spheres. This is rare.
3. Do not look for merges or splits where none is needed. A role whose lines each describe a different piece of work gets no merge or split; an empty proposals list is a normal answer.
4. Two lines that share a number or a tool but describe different work are NOT the same sphere. Do not merge them.
5. A merged line keeps every number, range, tool, client, place and named object of the lines it comes from. When two lines give different numbers about the same thing, the merged line may use a range or a limit built only from those numbers ("40–55 guests", "over 40 guests"). Never write a number that is not in the lines.
6. ${STEP2_NUMBERS}
7. A new line must stay within 440 characters, so there is room for the person's answers later; 500 is the hard limit. If a merge would be longer, condense the wording, never the facts.
8. A split uses only the words of the line being split. Never move words, numbers or tools from another line into a split line.
9. SHORTEN: a line over 500 characters that you neither merge nor split gets a proposal of kind "shorten": one new line under 440 characters that keeps every number, tool, client, place and named object, using only that line's own words. A line you split into lines over 440 characters gets shortened inside the split.
10. Every new line reads clearly on a first reading: a complete sentence starting with a verb.
11. Write new lines in the language of the role's lines, in the same tense and person.
12. "work" lists the distinct pieces of work in the role as it is now, each with the ids of the lines that describe it.
13. Write each "reason" as one short sentence in ${LANG[appLang]}.

Examples (invented):
- MERGE. "Planned weekly menus for a 60-seat restaurant." + "Ordered produce and dry goods from 5 suppliers for the weekly menus." → "Planned weekly menus for a 60-seat restaurant and ordered produce and dry goods from 5 suppliers to match them." Same sphere: the menu and its supplies.
- MERGE WITH A RANGE. "Organised conferences for 200 guests." + "Coordinated catering for events of up to 350 guests." → "Organised conferences for 200–350 guests, including the catering." The range is built from the two numbers that were there.
- MERGE WITH TWO NUMBERS. "Ran a gym with 300 members." + "Handled membership renewals for over 400 members a year." → "Ran a gym with 300 members and handled over 400 membership renewals a year." Each number says what it counts.
- NO MERGE, shared number and tool. "Prepared 12 lab samples a day in LabWare." + "Trained 12 students on LabWare safety rules." Sample work and teaching are different spheres; the shared 12 and LabWare do not make them one.
- SPLIT. "Kept the school timetable, ran the chess club and looked after the IT room's 30 laptops." → "Kept the school timetable." / "Ran the chess club." / "Looked after the IT room's 30 laptops." Three very different operations.
- NO SPLIT. "Taught and assessed maths for 4 classes of year 9." One piece of work, even with two verbs.
- BAD SPLIT. Splitting "Kept the school timetable and ran the chess club." into "Kept the school timetable and the staff rota." / "Ran the chess club." The staff rota came from another line.`;
}

export function step2User(role: RoleText): string {
  return JSON.stringify({
    title: role.title,
    company: role.company,
    lines: role.bullets.map((b) => ({ id: b.id, text: b.text, characters: b.text.length })),
  });
}

// P11: the role still has more than 4 lines; pick the two closest
export function closestSystem(appLang: Locale): string {
  return `A CV role has more than 4 lines and reads better with at most 4. Pick the TWO lines whose work is closest to each other and write them as one line.

Rules:
1. Pick exactly two line ids. Prefer two lines about the same object, client, team or process.
2. The new line keeps every number, range, tool, client, place and named object of the two lines. Never write a number that is not in them.
3. ${STEP2_NUMBERS}
4. Stay within 440 characters. A complete sentence starting with a verb, in the language, tense and person of the lines.
5. "reason" is one short sentence in ${LANG[appLang]} saying why these two are the closest.`;
}

// P10: the merged, split and shortened lines are checked before they are proposed
const READABLE_TEXT = (appLang: Locale): string => `Readable, line by line: ok = true when a recruiter understands the line on a first reading: a complete sentence, every number says what it counts, no two numbers that look like they contradict each other, nothing dangling. Length and a list of actions do not by themselves make a line unclear: a line of up to 500 characters passes when every number says what it counts, no two numbers look like they contradict each other and nothing is left unfinished; never mark a line unclear for being long, listing several activities or combining two pieces of work. Do not judge whether a result is plausible or whether the work caused it; the person chose it. A range for a volume ("10–20 tickets a day") is fine. ok = false otherwise, with a short "why" in ${LANG[appLang]}.`;
export function readSystem(appLang: Locale): string {
  return `You check lines proposed for a CV. Do not rewrite anything.\n\n${READABLE_TEXT(appLang)}`;
}

// ---------------------------------------------------------------- step 3 / step 6: assessment
// P5 + P14: the AI judges each line; the code computes the marks for what, size and tools.
const LINE_TEXT = `Line by line, for every line:
- own: "yes" when it shows what the person did themselves, with their own verb and a concrete object ("built the timetable"); "vague" when it only says they were present, responsible, involved or helping ("was responsible for the timetable", "attended trade fairs"), when it is about others ("the team grew sales"), or when it has no verb at all ("Budget planning").
- size: "yes" when the line has a number with a unit that measures the work (how many people, how much money, what volume, how often: "over 300 members", "12 classes a week"); "no" otherwise. Numbers inside names, versions, dates and technical specifications ("Windows 11", "2023", "400V") are not size.
- tool: "named" when it names a program, system or method by name ("Mindbody", "SAP FI"); "generic" when it only says the kind ("booking software", "the CRM"); "none" when this kind of work normally uses a program and none is named; "n/a" when this kind of work normally uses no program at all (carrying, driving, cleaning by hand).`;

const RESULT_TEXT = `Criterion result, for the role as a whole: there is an effect, something that changed thanks to their work. Mark it missing, partial or clear.
  partial: "improved attendance"; clear: a number or a concrete effect, "attendance rose from 82% to 91%".
Give the mark, the ids of the lines it is about, and a short "why" in English.`;


export function step3System(appLang: Locale): string {
  const L = LANG[appLang];
  return `You assess one role from a CV and write the questions that could close its gaps.

${LINE_TEXT}

${RESULT_TEXT}

Gaps: "what" is a gap when any line is vague; "size" when fewer than half of the lines have size "yes" (2 of 3, 2 of 4, 1 of 2 is enough); "tools" when fewer than half of the lines whose tool is not "n/a" have tool "named"; "result" when it is not clear. A tools question goes to the line where the missing program matters most.

Questions:
1. Only for gaps. A role with no gap gets no question; an empty list is a normal answer.
2. Each criterion is covered by at most one question. At most 4 questions.
3. When gaps concern the same piece of work (for example the size and the result of the same task), write one compound question with one part per criterion.
4. The "what" question has one part for each vague line, at most 3 parts, the most important lines first. Each such part names its line in the part's lineId and asks what the person did there; its options name concrete actions for that line. The "size" question likewise has one part for each line without size, as many as are needed so that at least half of the lines have a size (at most 3 parts), on the lines where a number matters most; each such part names its line in lineId. Every other part repeats the question's lineId.
5. Each question names the line it is about (lineId) and gives a one-line reason in ${L} ("The result is missing on line 2").
   "topic" is the subject of the question as a short noun phrase in ${L}, without "About"/"Despre" ("your group classes", "îndrumarea asistenților noi"). The app builds the question shown to the person from the topic and the part prompts, so each part prompt is a complete short question on its own ("How many people per class?", "What changed?").
   In Romanian, address the person with "tu" everywhere ("ai făcut", "ai folosit"), never "dumneavoastră" ("ați făcut").
6. Each part has 2–4 answer options. Options are measurable aids the person picks and then edits. They are not guesses about the person.
   - result options: each one is an effect with ONE number the person can change, never a range ("errors down by 30%", "paid 7 days sooner", "no missed deadline in 2 years"). An effect without a number is not an option.
   - size options: each one says the unit and, where it fits, the period; a range is fine here, because a volume varies ("50–150 invoices a month", "8–12 people"). A bare number ("under 100") is not an option. Write "${UPTO[appLang]}", never "under N" or "fewer than N".
   - The person may answer one part of a compound question and skip the others, so every part must make sense on its own.
7. For tools, offer programs that fit the work of the line the part is about: from the CV's tool list when they fit, otherwise programs common for that work. Never offer a tool for a different kind of work.
8. No option may contradict what the role already says. If the role says 40 members, no option says "under 20 members" or "20–30 members". About something the role already quantifies, ask something else instead.
9. Never ask about something the role already says clearly.
10. Write the question text, the reason, the part prompts and the options in ${L}, all of it, including words like "${UPTO[appLang]}".
11. If the role has no lines, ask exactly one question: what did they do in this role, with one part (criterion "what", lineId "") whose options are 2–4 typical pieces of work for this title.

Example (invented, a gym role, app language English):
Lines: l1 "Ran group fitness classes." l2 "Signed up new members using Mindbody." l3 "Was responsible for the front desk."
Good compound question: lineId l1, reason "Line 1 has no size and no result", topic "your group classes", text "About your group classes: how many people came, and what changed?", parts:
  size (l1): "How many people per class?" options ["8–12 people per class", "12–20 people per class", "over 20 people per class"]
  result (l1): "What changed?" options ["renewals up by 15%", "classes fully booked 3 weeks ahead", "2 new class times added"]
Good "what" question: lineId l3, parts: what (l3): "What did you do at the front desk?" options ["checked members in", "sold day passes", "answered membership questions"]
Bad result options: ["members were happier", "renewals up by 10–20%"] (no number; a range). Bad size options: ["under 10", "10–20"] (no unit).
Bad: asking which booking tool was used on line 2 (Mindbody is already named).`;
}

export function step6System(appLang: Locale): string {
  return `You assess one role from a CV after it was rewritten. Do not rewrite anything.

${LINE_TEXT}

${RESULT_TEXT}

${READABLE_TEXT(appLang)}

Supported, only for lines that have "old" and "answers": ok = true when everything the line claims is in its old text or in the person's answers. ok = false when it adds something else: another role or responsibility ("coordinated the team" when they only said the team did it), an action, a purpose, a tool or a number. The person's result answers say what changed thanks to their work, so a line that says its work brought that result is supported. "added" says in ${LANG[appLang]} what was added, empty when ok. Rewording, joining and putting the answers into professional language are fine.`;
}

export function step3User(role: RoleText, cvTools: readonly string[]): string {
  return JSON.stringify({
    title: role.title,
    company: role.company,
    cvTools,
    lines: role.bullets.map((b) => ({ id: b.id, text: b.text })),
  });
}

/** `changes`: per changed line id, its old text and the person's answers used in it. */
export function step6User(role: RoleText, changes: Record<string, { old: string; answers: readonly string[] }> = {}): string {
  return JSON.stringify({
    title: role.title,
    company: role.company,
    lines: role.bullets.map((b) => {
      const change = changes[b.id];
      return change ? { id: b.id, text: b.text, old: change.old, answers: change.answers } : { id: b.id, text: b.text };
    }),
  });
}

// ---------------------------------------------------------------- step 5: the writer
export function step5System(cvLang: Locale, appLang: Locale, current: boolean, empty: boolean): string {
  const tense =
    cvLang === "ro"
      ? current
        ? "Day-to-day work starts with a present-tense verb in the first person (\"Coordonez …\"); a finished project stays in the past (\"Am implementat SAP WM …\"), and a result is tied to the work that brought it (\"Coordonez …, reducând costurile cu 10%\")."
        : "Romanian lines start with a verb in the perfect compus, first person (\"Am coordonat …\")."
      : current
        ? "Day-to-day work starts with a present-tense verb (\"Coordinate …\"); a finished project stays in the past (\"Implemented SAP WM …\"), and a result is tied to the work that brought it (\"Coordinate …, cutting costs by 10%\")."
        : "Start each line with a past-tense verb (\"Coordinated …\").";
  const structure = empty
    ? `1. The role has no lines yet. Write one line for each piece of work in the answers, at most 4, with ids "n1", "n2", …`
    : `1. Return exactly the lines you are given: same ids, same order. Never merge, split, add or drop a line.
2. Rewrite only lines marked rewrite = true (they have answers or a form problem). Return every other line exactly as given, character for character, with usedAnswers empty.`;
  const roWording = cvLang === "ro"
    ? `\n   - Romanian wording that reads naturally: for a fall "reducând erorile cu 30%" or "am redus erorile cu 30%"; for a rise "cu 15% mai multe înscrieri" or "am mărit numărul de înscrieri cu 15%". Do not join a result with "ceea ce".`
    : "";
  return `You write the lines of one CV role using the person's answers.

Rules:
${structure}
3. Put each answer into the line it is linked to, not into another line. Write it professionally, in ${LANG[cvLang]}, even when the answer was given in another language. Keep every number exactly as the person gave it.
4. Keep every number, range, tool, client, place and named object already in the line. Do not cut anything.
5. Add no fact that is not in the line or its answers: no purposes ("to support …", "for review"), no numbers, no tools, no effects.
6. Never change who did the work. Do not turn "the team did X" or "I was part of the team that did X" into "I led", "I coordinated" or "I managed", and do not add a role, a responsibility or an action that is not in the line or its answers. Work done with others stays work done with others ("Contributed, with the team, to …").
7. A line must not exceed 500 characters. A line with the form problem "too long" must be condensed to under 500: shorten the wording, never the facts.
8. Work the answers into the sentence; never tack them on. An answer is raw material, not wording to paste: rewrite the whole line so it reads as if one person wrote it in one go. You may reorder the line and change its verbs, as long as every fact stays.
   - A "result" answer says what changed thanks to the person's work, so the line may say that the work did it. Tie each result to the action in the line it plainly belongs to, with an active verb: "Did X, cutting Y by 25%", "Cut Y by 25% by doing X". Never add it as a separate statement after a semicolon or an "and" ("…; Y fell by 25%").
   - Several results: give each one to the action it plainly follows from, so they are spread through the line instead of listed at its end. A result that belongs to no single action goes with the work of the whole line. Never invent a link the line does not make plausible, and never add a step in between to explain it.
   - A size goes right next to the thing it measures ("a weekly club for 15–20 children"), a tool next to the work done in it.
   - A result already happened: write it as achieved, never as an aim ("aiming to raise", "urmărind să crească"). Keep how sure the person was: "about 20%" or "cam 20%" stays approximate.
   - Vary the verbs (cut, raised, shortened, doubled), and avoid filler: "which led to", "resulting in", "thanks to my work", "ceea ce a dus la", "prin munca mea".${roWording}
9. Every line must make sense on a first reading: a complete sentence, and every number says what it counts ("up to 50 invoices a month", never "a volume of under 100"). If an answer gives a number without saying what it counts, use the question to say it. A line without a verb gets one, taken from its answer.
10. When an answer names the program behind a generic name in the line ("the CRM" + answer "HubSpot"), put the name next to it: "in the CRM (HubSpot)", not "in the CRM, using HubSpot".
11. ${tense}
12. For each line list the ids of the answers you used in it.
13. "explanation" is one sentence in ${LANG[appLang]} on what changed and why. Name lines by their position ("rândul 2" / "line 2"), never by their id, and never mention answer ids.

Examples (invented, a library role):
Line l1 "Ran the children's reading club." Answers: a1 (size) "15–20 copii, săptămânal"; a2 (result) "împrumuturile de cărți pentru copii au crescut cu 30%".
Good: "Raised children's book loans by 30% by running a weekly reading club for 15–20 children." usedAnswers ["a1","a2"]
Bad: "Ran a weekly children's reading club for 15–20 children; children's book loans rose by 30%." (the result is tacked on)
Bad: "Ran a weekly reading club for 15–20 children to promote literacy." (invented purpose, dropped the result)
Line l3 "Reorganised the shelves by subject, set up self-service checkout and trained volunteers to run the desk." Answers: a4 (result) "queues down by 35%, misplaced books down by 20%, 10 more opening hours a week"
Good: "Reorganised the shelves by subject, cutting misplaced books by 20%, set up self-service checkout that shortened queues by 35%, and trained volunteers to run the desk, adding 10 opening hours a week." usedAnswers ["a4"]
Bad: "Reorganised the shelves by subject, set up self-service checkout and trained volunteers to run the desk; queues fell by 35%, misplaced books fell by 20%, and opening hours rose by 10 a week." (the old line with the answer pasted after it)
Line l2 "The library team digitised the local archive." Answer a3 (what) "I scanned and tagged the photos".
Good: "Scanned and tagged the photos of the local archive as part of the library team's digitisation project."
Bad: "Led the digitisation of the local archive." (the person never said they led it)`;
}

export type WriterAnswer = { id: string; criterion: string; question: string; answer: string };

export function step5User(role: RoleText, answersByLine: Record<string, readonly WriterAnswer[]>, formIssues: Record<string, readonly string[]>): string {
  return JSON.stringify({
    title: role.title,
    company: role.company,
    lines: role.bullets.map((b) => ({
      id: b.id,
      text: b.text,
      rewrite: Boolean((answersByLine[b.id] || []).length || (formIssues[b.id] || []).length),
      formProblems: formIssues[b.id] || [],
      answers: answersByLine[b.id] || [],
    })),
    answersWithoutLine: answersByLine[""] || [],
  });
}
