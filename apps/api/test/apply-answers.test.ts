import { describe, expect, it } from "vitest";
import { emptyCv, LEVELS, MAX_ITEMS, type Answer, type CvContent, type JobExtraction, type TailorQuestion as Question } from "@resumora/shared";
import { roleWith } from "../src/enrich/fake-model.ts";
import { applyAnswers } from "../src/tailor/apply-answers.ts";

const job: JobExtraction = {
  title: "Operations Lead", company: "Beta", location: null, workMode: "remote", employmentType: "full_time", seniority: "mid", salary: null,
  isJobPosting: true, applyBy: null, benefits: [], summary: "We are looking for an operations lead.", responsibilities: ["Run the team's boards"],
  requirements: [
    { text: "Fluent German", kind: "must", category: "language" },
    { text: "PMP certification", kind: "nice", category: "certification" },
    { text: "Experience with Trello", kind: "must", category: "skill" },
    { text: "Leading a small team", kind: "nice", category: "experience" },
    { text: "Clear written communication", kind: "nice", category: "skill" },
  ],
  keywords: ["Trello", "BI"], keywordForms: { BI: ["Business Intelligence"] },
};
const role = roleWith(["Ran payroll for 40 staff"]);
const line = role.bullets[0]!;
const cv: CvContent = { ...emptyCv("en"), experience: [role], technicalSkills: [{ id: "s1", name: "Excel" }] };

type Doc = Parameters<typeof applyAnswers>[0];
const doc = (over: Partial<Doc> = {}): Doc => ({ content: cv, review: null, baseSnapshot: cv, language: "en", ...over });
const apply = (copy: Doc, questions: Question[], answers: Answer[]) => applyAnswers(copy, { questions, answers }, job);

const row = (id: string, over: Partial<Question>): Question => ({ id, section: "experience", roleId: null, text: id, kind: "skill", options: [], reason: id, scope: "all", ...over });
const german = row("german", { kind: "level", text: "German", skill: "German", language: "German", options: [...LEVELS], gap: "r0", gaps: ["r0"], bankKey: "lang:german" });
const pmp = row("pmp", { kind: "holds", text: "PMP", skill: "PMP", gap: "r1", gaps: ["r1"], bankKey: "cert:pmp" });
const trello = row("trello", { text: "Did you use Trello?", skill: "Trello", gap: "r2", gaps: ["r2", "k:Trello"], bankKey: "trello", group: "technical" });
const leading = row("leading", { text: "Have you led a team?", skill: "Team leadership", gap: "r3", gaps: ["r3"], bankKey: "teamleadership", group: "professional" });
const writing = row("writing", { text: "Have you written for clients?", skill: "Written communication", gap: "r4", gaps: ["r4"], bankKey: "writtencommunication", group: "professional" });
const bi = row("bi", { text: "Did you use BI?", skill: "BI", gap: "k:BI", gaps: ["k:BI"], bankKey: "bi" });

const yes = (questionId: string): Answer => ({ questionId, value: "Yes", via: "option", use: "used", roleIds: [role.id] });
const no = (questionId: string): Answer => ({ questionId, value: "No", via: "option", use: "none" });
const picked = (questionId: string, value: string): Answer => ({ questionId, value, via: "option" });
const fact = { kept: true, inferred: false, reviewed: false, text: "Trello" };
const names = (content: CvContent) => ({ technical: content.technicalSkills.map((skill) => skill.name), professional: content.professionalSkills.map((skill) => skill.name) });

describe("a language's level, put on the job's copy", () => {
  it("adds a language the copy lacks, under its name in the copy's language", () => {
    const english = { ...german, id: "english", language: "English" };
    const romanian = apply(doc({ language: "ro" }), [english], [picked("english", "B2")]);
    expect(romanian.changed).toBe(true);
    expect(romanian.content.languages).toEqual([{ id: expect.any(String), name: "Engleză", level: "B2" }]);
    expect(apply(doc(), [german], [picked("german", "C1")]).content.languages).toEqual([{ id: expect.any(String), name: "German", level: "C1" }]);
    // A language the table has no name for keeps the name the row carries.
    expect(apply(doc({ language: "ro" }), [{ ...german, language: "Klingon" }], [picked("german", "A2")]).content.languages)
      .toEqual([{ id: expect.any(String), name: "Klingon", level: "A2" }]);
  });

  it("raises a lower level, and one that can't be read, on the copy's own entry, under any name of the language", () => {
    const lower = apply(doc({ content: { ...cv, languages: [{ id: "l1", name: "Germană", level: "B1" }] } }), [german], [picked("german", "C1")]);
    expect(lower).toMatchObject({ changed: true, content: { languages: [{ id: "l1", name: "Germană", level: "C1" }] } });
    const unread = apply(doc({ content: { ...cv, languages: [{ id: "l0", name: "English", level: "C2" }, { id: "l1", name: "German", level: "good" }] } }), [german], [picked("german", "A2")]);
    expect(unread.content.languages).toEqual([{ id: "l0", name: "English", level: "C2" }, { id: "l1", name: "German", level: "A2" }]);
  });

  it("never lowers a level the copy shows", () => {
    for (const level of ["Native", "C1", "Fluent (C1)"]) {
      const copy = doc({ content: { ...cv, languages: [{ id: "l1", name: "German", level }] } });
      const out = apply(copy, [german], [picked("german", "C1")]);
      expect(out.changed).toBe(false);
      expect(out.content).toBe(copy.content);
    }
  });

  it("adds nothing for 'I don't speak it', and nothing to a list that is full", () => {
    expect(apply(doc(), [german], [no("german")])).toMatchObject({ changed: false, content: { languages: [] } });
    const full = Array.from({ length: MAX_ITEMS }, (_, index) => ({ id: `l${index}`, name: `Language ${index}`, level: "" }));
    expect(apply(doc({ content: { ...cv, languages: full } }), [german], [picked("german", "C1")])).toMatchObject({ changed: false });
  });
});

describe("a certificate the person holds, put on the job's copy", () => {
  it("is added once, under the row's name, with no issuer and no date", () => {
    const out = apply(doc(), [pmp], [picked("pmp", "Yes")]);
    expect(out.changed).toBe(true);
    expect(out.content.certifications).toEqual([{ id: expect.any(String), name: "PMP", issuer: "", date: "" }]);
    expect(apply(doc({ content: out.content }), [pmp], [picked("pmp", "Yes")])).toMatchObject({ changed: false });
  });

  it("is not added when a certificate of the copy already holds that name", () => {
    const held = [{ id: "c1", name: "PMP (Project Management Professional)", issuer: "PMI", date: "2020" }];
    const out = apply(doc({ content: { ...cv, certifications: held } }), [pmp], [picked("pmp", "Yes")]);
    expect(out).toMatchObject({ changed: false, content: { certifications: held } });
  });

  it("adds nothing for a no, nothing for a row without a name, and nothing to a list that is full", () => {
    expect(apply(doc(), [pmp], [no("pmp")])).toMatchObject({ changed: false, content: { certifications: [] } });
    expect(apply(doc(), [{ ...pmp, skill: " " }], [picked("pmp", "Yes")])).toMatchObject({ changed: false, content: { certifications: [] } });
    const full = Array.from({ length: MAX_ITEMS }, (_, index) => ({ id: `c${index}`, name: `Certificate ${index}`, issuer: "", date: "" }));
    expect(apply(doc({ content: { ...cv, certifications: full } }), [pmp], [picked("pmp", "Yes")])).toMatchObject({ changed: false });
  });
});

describe("a yes to a tool or skill that no line of the copy shows", () => {
  it("lands in Skills, recorded as a change the person can remove (spec 9)", () => {
    const out = apply(doc(), [trello], [yes("trello")]);
    expect(out.changed).toBe(true);
    expect(out.content.technicalSkills).toEqual([{ id: "s1", name: "Excel" }, { id: expect.any(String), name: "Trello" }]);
    expect(out.content.professionalSkills).toEqual([]);
    expect(out.review).toEqual({ skills: { "new-skill:Trello": fact } });
  });

  it("goes to the list of its group: professional for a professional skill, technical without a group", () => {
    const out = apply(doc(), [writing, bi], [yes("writing"), yes("bi")]);
    expect(names(out.content)).toEqual({ technical: ["Excel", "BI"], professional: ["Written communication"] });
    expect(Object.keys(out.review.skills as object)).toEqual(["new-skill:Written communication", "new-skill:BI"]);
  });

  it("is written in the copy's letters: a Romanian copy gets comma-below letters, whatever the ad writes", () => {
    // The ad writes the word with a cedilla (\u0163); a Romanian CV goes out with the comma-below letter (\u021b).
    const buying = row("buying", { text: "Did you do the buying?", skill: "Achizi\u0163ii", gap: "k:Achizi\u0163ii", gaps: ["k:Achizi\u0163ii"] });
    const entry = { kept: true, inferred: false, reviewed: false, text: "Achizi\u021bii" };
    for (const copy of [doc({ language: "ro" }), doc({ content: { ...cv, locale: "ro" } })]) {
      const out = apply(copy, [buying], [yes("buying")]);
      // One spelling in the list, in the review's key and in its text: the final page finds the skill by them.
      expect(names(out.content).technical).toEqual(["Excel", "Achizi\u021bii"]);
      expect(out.review).toEqual({ skills: { "new-skill:Achizi\u021bii": entry } });
      expect(apply({ ...copy, content: out.content, review: out.review }, [buying], [yes("buying")]).changed).toBe(false);
    }
    // Any other copy keeps the name as the ad has it.
    expect(names(apply(doc(), [buying], [yes("buying")]).content).technical).toEqual(["Excel", "Achizi\u0163ii"]);
    // The keyword's other form is still looked up under the ad's own spelling.
    const formed = { ...job, keywords: ["Achizi\u0163ii"], keywordForms: { "Achizi\u0163ii": ["Procurement"] } };
    const shown = doc({ language: "ro", content: { ...cv, basics: { ...cv.basics, summary: "Ten years in procurement" } } });
    expect(applyAnswers(shown, { questions: [buying], answers: [yes("buying")] }, formed).changed).toBe(false);
    expect(applyAnswers(doc({ language: "ro" }), { questions: [buying], answers: [yes("buying")] }, formed).changed).toBe(true);
  });

  it("keeps what the copy's review already holds", () => {
    const review = { experience: { [line.id]: { kept: true, inferred: false, reviewed: true, text: line.text } }, skills: { "new-skill:SQL": { ...fact, text: "SQL" } } };
    expect(apply(doc({ review }), [trello], [yes("trello")]).review).toEqual({ ...review, skills: { ...review.skills, "new-skill:Trello": fact } });
  });

  it("adds nothing when the copy shows it: in a line, in a skill, or under another form the job keeps for the keyword", () => {
    const shown = (content: Partial<CvContent>, question: Question) => apply(doc({ content: { ...cv, ...content } }), [question], [yes(question.id)]);
    expect(shown({ experience: [{ ...role, bullets: [{ ...line, text: "Ran the team's trello boards" }] }] }, trello).changed).toBe(false);
    expect(shown({ professionalSkills: [{ id: "s2", name: "Trello boards" }] }, trello).changed).toBe(false);
    expect(shown({ experience: [{ ...role, bullets: [{ ...line, text: "Built business intelligence reports" }] }] }, bi).changed).toBe(false);
    // Whole words only: "Trellos" is another word, and the row is about Trello.
    expect(shown({ basics: { ...cv.basics, summary: "Fan of Trellos" } }, trello).changed).toBe(true);
  });

  it("counts only what a recruiter gets: a guess nobody confirmed does not show it", () => {
    const guessed = "Ran payroll with Trello for 40 staff";
    const copy = doc({
      content: { ...cv, experience: [{ ...role, bullets: [{ ...line, text: guessed }] }] },
      review: { experience: { [line.id]: { kept: true, inferred: true, reviewed: false, text: guessed } } },
    });
    expect(names(apply(copy, [trello], [yes("trello")]).content).technical).toEqual(["Excel", "Trello"]);
    // Once the person has confirmed the line, it shows the tool.
    const confirmed = { experience: { [line.id]: { kept: true, inferred: true, reviewed: true, text: guessed } } };
    expect(apply({ ...copy, review: confirmed }, [trello], [yes("trello")]).changed).toBe(false);
  });

  it("adds nothing for an activity: only a line can show it", () => {
    expect(apply(doc(), [leading], [yes("leading")])).toMatchObject({ changed: false });
    // A row stored before rows had several labels is read by its one label.
    const old: Question = { ...trello, gaps: undefined };
    expect(apply(doc(), [{ ...old, gap: "k:Trello" }], [yes("trello")]).changed).toBe(true);
    expect(apply(doc(), [{ ...old, gap: "r3" }], [yes("trello")]).changed).toBe(false);
    expect(apply(doc(), [{ ...trello, skill: " " }], [yes("trello")]).changed).toBe(false);
    // A label it cannot read names no requirement, not the ad's first.
    const skillFirst = { ...job, requirements: [job.requirements[2]!] };
    expect(applyAnswers(doc(), { questions: [{ ...trello, gaps: ["?"] }], answers: [yes("trello")] }, skillFirst).changed).toBe(false);
    expect(applyAnswers(doc(), { questions: [{ ...trello, gaps: ["r0"] }], answers: [yes("trello")] }, skillFirst).changed).toBe(true);
  });

  it("adds nothing for a no, for 'something similar', for a skipped row, and for a row asked about one role", () => {
    const similar: Answer = { questionId: "trello", value: "No", via: "option", use: "similar" };
    const skipped: Answer = { questionId: "trello", value: null, via: "skip" };
    for (const answer of [no("trello"), similar, skipped]) expect(apply(doc(), [trello], [answer]).changed).toBe(false);
    expect(apply(doc(), [{ ...trello, scope: undefined, roleId: role.id }], [yes("trello")]).changed).toBe(false);
    expect(apply(doc(), [trello], [yes("another question")]).changed).toBe(false);
  });

  it("is not put back once the person removed it, on the final page or in the editor", () => {
    const removed = doc({ review: { skills: { "new-skill:Trello": { ...fact, kept: false, reviewed: true } } } });
    expect(apply(removed, [trello], [yes("trello")])).toMatchObject({ changed: false, content: { technicalSkills: [{ id: "s1", name: "Excel" }] } });
    // Deleted in the editor: the change is still recorded as kept, and the skill is gone from the list.
    const deleted = doc({ review: { skills: { "new-skill:trello": fact } } });
    expect(apply(deleted, [trello], [yes("trello")])).toMatchObject({ changed: false, content: { technicalSkills: [{ id: "s1", name: "Excel" }] } });
    // A guess the person confirmed, or declined: decided on, so it stays as they left it.
    for (const decided of [{ ...fact, inferred: true, reviewed: true }, { ...fact, kept: false, inferred: true, reviewed: true }]) {
      const out = apply(doc({ review: { skills: { "new-skill:Trello": decided } } }), [trello], [yes("trello")]);
      expect(out).toMatchObject({ changed: false, review: { skills: { "new-skill:Trello": decided } }, content: { technicalSkills: [{ id: "s1", name: "Excel" }] } });
    }
  });

  it("is added over a proposal the checks refused and the person never decided on", () => {
    const refused = { kept: false, inferred: true, reviewed: false, text: "trello", reason: "The ad asks for it." };
    const other = { ...fact, text: "SQL" };
    const out = apply(doc({ review: { skills: { "new-skill:SQL": other, "new-skill:trello": refused } } }), [trello], [yes("trello")]);
    expect(names(out.content).technical).toEqual(["Excel", "Trello"]);
    // One entry for the skill, under the name it has on the copy.
    expect(out.review).toEqual({ skills: { "new-skill:SQL": other, "new-skill:Trello": fact } });
  });

  it("makes a kept guess of the same name a kept fact, without adding it twice", () => {
    const guess = { kept: true, inferred: true, reviewed: false, text: "trello", reason: "The ad asks for it." };
    const copy = doc({ content: { ...cv, technicalSkills: [...cv.technicalSkills, { id: "s2", name: "trello" }] }, review: { skills: { "new-skill:trello": guess } } });
    const out = apply(copy, [trello], [yes("trello")]);
    expect(out.changed).toBe(true);
    expect(out.review).toEqual({ skills: { "new-skill:trello": { ...guess, inferred: false } } });
    expect(names(out.content).technical).toEqual(["Excel", "trello"]);
    expect(apply({ ...copy, content: out.content, review: out.review }, [trello], [yes("trello")]).changed).toBe(false);
  });

  it("adds nothing when the skill is in a list the person hid; an unsorted skill of that name does not stand in the way", () => {
    const listed = { ...cv, technicalSkills: [...cv.technicalSkills, { id: "s2", name: "Trello" }] };
    const hidden = apply(doc({ content: { ...listed, layout: { ...cv.layout, hidden: ["skills" as const] } } }), [trello], [yes("trello")]);
    expect(hidden.changed).toBe(false);
    const unsorted = apply(doc({ content: { ...cv, unclearSkills: [{ id: "u1", name: "Trello" }] } }), [trello], [yes("trello")]);
    expect(names(unsorted.content).technical).toEqual(["Excel", "Trello"]);
  });

  it("adds nothing to a list that is full, and the same skill once when two rows name it", () => {
    const full = Array.from({ length: MAX_ITEMS }, (_, index) => ({ id: `s${index}`, name: `Skill ${index}` }));
    expect(apply(doc({ content: { ...cv, technicalSkills: full } }), [trello], [yes("trello")]).changed).toBe(false);
    const twice = apply(doc(), [trello, { ...writing, id: "again", skill: "trello" }], [yes("trello"), yes("again")]);
    expect(names(twice.content)).toEqual({ technical: ["Excel", "Trello"], professional: [] });
    // A skill added by an earlier row shows the next row's: "BI" stands in "BI dashboards".
    const within = apply(doc(), [{ ...writing, skill: "BI dashboards" }, bi], [yes("writing"), yes("bi")]);
    expect(names(within.content)).toEqual({ technical: ["Excel"], professional: ["BI dashboards"] });
  });
});

describe("the answers of a run, applied to its copy", () => {
  const questions = [german, pmp, trello, leading];
  const answers = [picked("german", "C1"), picked("pmp", "Yes"), yes("trello"), yes("leading")];

  it("changes nothing the second time, and never the copy it was given or its Base snapshot", () => {
    const copy = doc({ review: { skills: {} } });
    const before = structuredClone(copy);
    const first = apply(copy, questions, answers);
    expect(first.changed).toBe(true);
    expect(copy).toEqual(before);
    expect(first.content).not.toBe(copy.content);
    const second = apply({ ...copy, content: first.content, review: first.review }, questions, answers);
    expect(second.changed).toBe(false);
    expect(second.content).toBe(first.content);
    expect(second.review).toBe(first.review);
  });

  it("gives the same copy whatever the order of the answers: a certificate just added shows its own name", () => {
    // The ad asks for the certificate and keeps its name as a keyword too: one row about holding it, one about using it.
    const used = row("pmp-used", { text: "Did you run projects the PMP way?", skill: "PMP", gap: "k:PMP", gaps: ["k:PMP"], bankKey: "pmp" });
    for (const answers of [[yes("pmp-used"), picked("pmp", "Yes")], [picked("pmp", "Yes"), yes("pmp-used")]]) {
      const out = apply(doc(), [pmp, used], answers);
      expect(out.content.certifications.map((one) => one.name)).toEqual(["PMP"]);
      expect(names(out.content).technical).toEqual(["Excel"]);
      expect(out.review).toEqual({});
    }
    // Without the certificate the same yes lands in Skills.
    expect(names(apply(doc(), [pmp, used], [yes("pmp-used"), no("pmp")]).content).technical).toEqual(["Excel", "PMP"]);
  });

  it("gives back the copy as it is when nothing applies, with an empty review for a copy without one", () => {
    const copy = doc();
    const out = apply(copy, questions, []);
    expect(out).toEqual({ content: cv, review: {}, changed: false });
    expect(out.content).toBe(copy.content);
    expect(applyAnswers(copy, { questions: null, answers: null }, job).changed).toBe(false);
  });

  it("ignores an answer of another kind than its row: a tab opened before level and certificate rows existed", () => {
    // That tab shows every row with roles to tick, and sends "Yes" with the roles.
    const ticked = (questionId: string): Answer => ({ questionId, value: "Yes", via: "option", use: "used", roleIds: [role.id] });
    expect(apply(doc(), [german, pmp], [ticked("german"), ticked("pmp")])).toMatchObject({ changed: false, content: { languages: [], certifications: [] } });
    // And a tool's row answered with a level or a bare yes says nothing about its roles.
    expect(apply(doc(), [trello], [picked("trello", "C1")]).changed).toBe(false);
    expect(apply(doc(), [trello], [picked("trello", "Yes")]).changed).toBe(false);
    expect(apply(doc(), [german], [picked("german", "Fluent")]).changed).toBe(false);
  });
});
