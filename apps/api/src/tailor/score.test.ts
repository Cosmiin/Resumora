import { afterEach, describe, expect, it, vi } from "vitest";
import { computeMatchScore, cvHash, emptyCv, type JobExtraction, type MatchLabel, type MatchScore } from "@resumora/shared";
import { fakeModel } from "./fake-model.ts";
import { memoryTailorDocs, memoryTailorRepo, type MemoryTailorStore } from "./memory-repo.ts";
import { readsJob, scoreMatch } from "./score.ts";
import { pairKey } from "./similar.ts";
import { supabaseTailorAdmin, supabaseTailorRepo } from "./supabase-repo.ts";

const job: JobExtraction = {
  title: "Engineer", company: "Acme", location: null, workMode: "remote", employmentType: "full_time",
  seniority: "unknown", salary: null, summary: "Build software", responsibilities: ["Use SQL"],
  requirements: [{ text: "TypeScript", kind: "must", category: "skill" }],
  benefits: ["Private insurance"], applyBy: null, isJobPosting: true,
};
const label = (ref = "r0", changes: Partial<MatchLabel> = {}): MatchLabel => ({
  ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status: "met",
  evidence: "Built TypeScript services with SQL.", inferred: false, ...changes,
});
/** A label as the score keeps it once the model decided it. */
const ai = (ref = "r0", changes: Partial<MatchLabel> = {}): MatchLabel => label(ref, { by: "ai", ...changes });
const input = () => {
  const view = emptyCv();
  view.basics.summary = "Built TypeScript services with SQL.";
  return { userId: "user-a", view, job };
};
const answer = () => ({ labels: [label()] });
/** What a score needs: the model, and a store of pair verdicts that starts empty. */
const deps = (model: ReturnType<typeof fakeModel>) => ({ model: model.deps, similar: memoryTailorRepo("user-a", new Map(), memoryTailorDocs()) });
/** What the model was asked: the user message of its first request. */
const asked = (model: ReturnType<typeof fakeModel>) => JSON.parse((model.requests[0]!.messages as { content: string }[])[1]!.content);
const today = new Date("2026-12-09T12:00:00Z");
const role = (id: string, title: string, startDate: string, endDate: string, lines: string[] = []) => ({
  id, company: "Example", title, location: "", startDate, endDate, current: false, description: "", notes: [],
  bullets: lines.map((text, i) => ({ id: `${id}-b${i}`, text })),
});

describe("scoreMatch", () => {
  it("asks the cheap model, logs the task, and writes a match/2 score with the hash of the CV it read", async () => {
    const model = fakeModel(answer);
    model.deps.providers[0]!.strongModel = "expensive";
    const work = input();
    const score = await scoreMatch(deps(model), work);
    expect(score).toMatchObject({ policy: "match/2", total: 100, band: "excellent", capped: false, cvHash: cvHash(work.view) });
    expect(score.labels).toEqual([ai("r0")]);
    expect(model.requests[0]?.model).toBe("m");
    expect(model.logged[0]).toMatchObject({ task: "tailor_score", userId: "user-a", status: "ok" });
  });

  it("tells the model the four statuses, that the keywords sent are not on the CV as written, and never to quote the ad", async () => {
    const model = fakeModel(answer);
    await scoreMatch(deps(model), input());
    const system = (model.requests[0]?.messages as { role: string; content: string }[]).find((m) => m.role === "system")!.content;
    for (const status of ["met", "partial", "similar", "missing"]) expect(system).toContain(`- ${status}:`);
    expect(system).toContain("suggests it without saying it");
    expect(system).toContain("were not found on the CV as written");
    expect(system).toContain("use only similar or missing for them");
    expect(system).toContain("of the same kind as the keyword");
    expect(system).not.toContain("use partial, similar or missing");
    // The keyword limit must not spill onto requirements: with it alone, a requirement the CV only suggests flipped between partial and missing.
    expect(system).toContain("That limit is for keywords only");
    expect(system).toContain("keep partial for one the CV suggests without saying it");
    expect(system).toContain("Never quote the job ad");
    expect(system).not.toContain("inferred");
    expect(system).not.toContain("cvSeniority");
  });

  it("keeps the header out of the user message and evidence check", async () => {
    const work = input();
    const privateFields = {
      fullName: "Ada Lovelace", firstName: "Ada", lastName: "Lovelace", email: "ada@example.test",
      phone: "+40 123456789", location: "Private address", website: "https://ada.example.test",
      linkedin: "https://linkedin.com/in/ada",
    };
    Object.assign(work.view.basics, privateFields, { titles: ["Software Engineer"] });
    const original = structuredClone(work.view);
    const model = fakeModel(() => ({ labels: [label("r0", { evidence: privateFields.fullName })] }));
    const score = await scoreMatch(deps(model), work);
    const messages = model.requests[0]?.messages as { role: string; content: string }[];
    const user = messages.find((message) => message.role === "user")!.content;
    for (const value of Object.values(privateFields)) expect(user).not.toContain(value);
    expect(user).toContain("Software Engineer");
    expect(score.labels[0]?.status).toBe("missing");
    expect(work.view).toEqual(original);
  });

  it("rejects layout-only evidence in an empty CV and omits layout from the user message", async () => {
    const work = { ...input(), view: emptyCv() };
    const model = fakeModel(() => ({ labels: [label("r0", { evidence: "languages" })] }));
    const score = await scoreMatch(deps(model), work);
    expect(score.labels[0]).toMatchObject({ status: "missing", evidence: null });
    expect(score.total).toBe(0);
    expect(asked(model).cv).not.toHaveProperty("layout");
  });

  it("labels exactly the job's own ATS keywords: one on the CV is met by code, the model's extras are dropped, its skipped ones are missing", async () => {
    const work = { ...input(), job: { ...job, keywords: ["SQL", "Power BI", "Kanban"] } };
    // "SQL" is on the CV, so it is not asked; "TypeScript" is not one of the job's keywords; "Power BI" is skipped.
    const model = fakeModel(() => ({ labels: [label(), label("k:SQL"), label("k:TypeScript"), label("k:Kanban", { status: "missing", evidence: null })] }));
    const score = await scoreMatch(deps(model), work);
    expect(score.labels.filter((item) => item.kind === "keyword")).toEqual([
      label("k:SQL", { evidence: "SQL", by: "text" }), ai("k:Power BI", { status: "missing", evidence: null }), ai("k:Kanban", { status: "missing", evidence: null }),
    ]);
    expect(asked(model).keywords).toEqual([{ ref: "k:Power BI", term: "Power BI" }, { ref: "k:Kanban", term: "Kanban" }]);
  });

  it("drops unknown and repeated keyword labels instead of failing, and reads a keyword ref in any letter case", async () => {
    // A keyword the CV does not write keeps only a similar pair, so the kept labels are pairs (the check says similar).
    const work = { ...input(), job: { ...job, keywords: ["Kanban", "Scrum"] } };
    work.view.experience = [...work.view.experience, role("b", "Coordinator", "2023-01", "2024-12", ["Planned sprints in Trello"])];
    const pair = (ref: string, jobTerm: string) => ({ ...label(ref, { status: "similar", evidence: "Planned sprints in Trello" }), cvTerm: "Trello", jobTerm });
    const model = fakeModel(() => (model.requests.length > 1 ? { verdicts: [{ id: "p0", verdict: "similar" }, { id: "p1", verdict: "similar" }] }
      : { labels: [label(), pair("k:Kanban", "Kanban"), label("k:kanban", { status: "missing", evidence: null }), label("k:Insurance"), pair("k:scrum", "Scrum")] }));
    const score = await scoreMatch(deps(model), work);
    const kept = (ref: string, jobTerm: string) => ai(ref, { status: "similar", evidence: "Planned sprints in Trello", cvTerm: "Trello", jobTerm });
    expect(score.labels).toEqual([ai("r0"), kept("k:Kanban", "Kanban"), kept("k:Scrum", "Scrum")]);
  });

  it("scores on requirements alone when the job has no keywords of its own: the model's keyword labels are dropped", async () => {
    const model = fakeModel(() => ({ labels: [label(), label("k:insurance")] }));
    const score = await scoreMatch(deps(model), input());
    expect(score.labels.map((item) => item.ref)).toEqual(["r0"]);
    expect(asked(model).keywords).toEqual([]);
  });

  it.each([
    [], [label(), label()], [label("r9")], [label(), label("r9"), label("k:SQL")],
  ])("rejects missing, duplicate or unknown requirement labels: %j", async (...labels) => {
    const model = fakeModel(() => ({ labels }));
    await expect(scoreMatch(deps(model), input())).rejects.toMatchObject({ code: "ai_failed" });
  });

  it("reports fake provider failures as ai_failed", async () => {
    const model = fakeModel(answer, 503);
    await expect(scoreMatch(deps(model), input())).rejects.toMatchObject({ code: "ai_failed" });
  });
});

describe("scoreMatch: what code decides", () => {
  it("meets a keyword whose words stand on the CV, written apart or together, and does not ask the model about it", async () => {
    const work = { ...input(), job: { ...job, keywords: ["Power BI"] } };
    work.view.experience = [role("a", "Analyst", "2020-01", "2022-12", ["Built PowerBI dashboards"])];
    const model = fakeModel(answer);
    const score = await scoreMatch(deps(model), work);
    expect(score.labels).toEqual([ai("r0"), label("k:Power BI", { evidence: "PowerBI", by: "text" })]);
    expect(asked(model)).toMatchObject({ requirements: [{ ref: "r0", text: "TypeScript", kind: "must", category: "skill" }], keywords: [] });
    expect(JSON.stringify(asked(model))).not.toContain("Power BI");
  });

  it("meets a keyword by its other form: a CV that writes only the long form shows the short keyword, quoted as the CV writes it, and the model is not asked about it", async () => {
    const work = { ...input(), job: { ...job, keywords: ["BI", "Tableau"], keywordForms: { BI: ["Business Intelligence"] } } };
    work.view.experience = [role("a", "Analyst", "2020-01", "2022-12", ["Built business intelligence dashboards"])];
    const model = fakeModel(answer);
    const score = await scoreMatch(deps(model), work);
    expect(score.labels).toEqual([
      ai("r0"), label("k:BI", { evidence: "business intelligence", by: "text" }), ai("k:Tableau", { status: "missing", evidence: null }),
    ]);
    expect(asked(model).keywords).toEqual([{ ref: "k:Tableau", term: "Tableau" }]);
  });

  it("quotes the keyword itself when the CV writes both forms, and asks as before when the job keeps no other form for it", async () => {
    const lines = ["Built business intelligence dashboards for the BI team"];
    const both = { ...input(), job: { ...job, keywords: ["BI"], keywordForms: { BI: ["Business Intelligence"] } } };
    both.view.experience = [role("a", "Analyst", "2020-01", "2022-12", lines)];
    expect((await scoreMatch(deps(fakeModel(answer)), both)).labels[1]).toEqual(label("k:BI", { evidence: "BI", by: "text" }));

    const plain = { ...input(), job: { ...job, keywords: ["BI"] } };
    plain.view.experience = [role("a", "Analyst", "2020-01", "2022-12", ["Built business intelligence dashboards"])];
    const model = fakeModel(answer);
    const score = await scoreMatch(deps(model), plain);
    expect(asked(model).keywords).toEqual([{ ref: "k:BI", term: "BI" }]);
    expect(score.labels[1]).toEqual(ai("k:BI", { status: "missing", evidence: null }));
    // Another keyword's forms are not this one's.
    const other = { ...plain, job: { ...plain.job, keywordForms: { Tableau: ["Business Intelligence"] } } };
    expect((await scoreMatch(deps(fakeModel(answer)), other)).labels[1]).toEqual(ai("k:BI", { status: "missing", evidence: null }));
  });

  it("asks about a keyword whose words are not on the CV, and reads the model's met or partial for it as missing: a keyword counts only on the CV or as a similar pair", async () => {
    const work = { ...input(), job: { ...job, keywords: ["Java", "Kotlin"] } };
    work.view.experience = [role("a", "Developer", "2020-01", "2022-12", ["JavaScript developer for online shops"])];
    const model = fakeModel(() => ({ labels: [label(), label("k:Java", { evidence: "JavaScript developer" }),
      label("k:Kotlin", { status: "partial", evidence: "JavaScript developer" })] }));
    const score = await scoreMatch(deps(model), work);
    expect(asked(model).keywords).toEqual([{ ref: "k:Java", term: "Java" }, { ref: "k:Kotlin", term: "Kotlin" }]);
    expect(score.labels[1]).toEqual(ai("k:Java", { status: "missing", evidence: null }));
    expect(score.labels[2]).toEqual(ai("k:Kotlin", { status: "missing", evidence: null }));
  });

  it("decides a language requirement by the language rule and does not ask the model about it, nor heed it when it answers anyway", async () => {
    const work = { ...input(), job: { ...job, requirements: [...job.requirements, { text: "Fluent English", kind: "must" as const, category: "language" as const }] } };
    work.view.languages = [{ id: "l1", name: "Engleză", level: "C1" }];
    const model = fakeModel(() => ({ labels: [label(), label("r1", { status: "missing", evidence: null })] }));
    expect((await scoreMatch(deps(model), work)).labels[1]).toEqual(label("r1", { evidence: "Engleză | C1", by: "rule" }));
    expect(asked(model).requirements).toEqual([{ ref: "r0", text: "TypeScript", kind: "must", category: "skill" }]);
    work.view.languages = [{ id: "l1", name: "English", level: "" }];
    expect((await scoreMatch(deps(model), work)).labels[1]).toEqual(label("r1", { status: "partial", evidence: "English", by: "rule" }));
  });

  it("reads the level from the roles' dates when it is not given, and never asks the model for one", async () => {
    const work = { ...input(), job: { ...job, seniority: "senior" as const }, today };
    work.view.experience = [role("a", "Analyst", "2018-01", "2021-12"), role("b", "Engineer", "2022-01", "2024-12")];
    const model = fakeModel(() => ({ ...answer(), cvSeniority: "junior" }));
    const score = await scoreMatch(deps(model), work);
    expect(score.cvSeniority).toBe("senior");
    expect(score.parts.seniority).toMatchObject({ points: 1 });
    expect(JSON.stringify(model.requests[0])).not.toContain("cvSeniority");
    const given = await scoreMatch(deps(model), { ...work, seniority: "mid" });
    expect(given.cvSeniority).toBe("mid");
    expect(given.parts.seniority).toMatchObject({ points: 0.5 });
  });

  it("scores a junior CV lower than a senior CV for a senior job, by the years its roles span", async () => {
    const work = (endDate: string) => {
      const base = input();
      base.view.experience = [role("a", "Engineer", "2018-01", endDate)];
      return { ...base, job: { ...job, seniority: "senior" as const }, today };
    };
    const model = fakeModel(answer);
    expect((await scoreMatch(deps(model), work("2019-12"))).total).toBe(83);
    expect((await scoreMatch(deps(model), work("2024-12"))).total).toBe(100);
  });

  it("writes match/2 with the hash of the CV it read, and makes no model call when code decided everything", async () => {
    const work = { ...input(), job: { ...job, requirements: [{ text: "Fluent English", kind: "must" as const, category: "language" as const }], keywords: ["SQL"] } };
    work.view.languages = [{ id: "l1", name: "English", level: "C2" }];
    const model = fakeModel(answer);
    const score = await scoreMatch(deps(model), work);
    expect(model.requests).toHaveLength(0);
    expect(score).toMatchObject({ policy: "match/2", total: 100, cvHash: cvHash(work.view) });
    expect(score.labels).toEqual([label("r0", { evidence: "English | C2", by: "rule" }), label("k:SQL", { evidence: "SQL", by: "text" })]);
  });

  describe("language requirements", () => {
    const languageJob = (text: string): JobExtraction => ({ ...job, requirements: [{ text, kind: "must", category: "language" }] });
    const missing = () => ({ labels: [label("r0", { status: "missing", evidence: null })] });
    const run = async (text: string, languages: { name: string; level: string }[]) => {
      const work = { ...input(), job: languageJob(text) };
      work.view.languages = languages.map((language, i) => ({ id: `l${i}`, ...language }));
      return (await scoreMatch(deps(fakeModel(missing)), work)).labels[0];
    };

    it.each(["C2", "C1", "Native", "Fluent", "Advanced", "c1 (advanced)"])("count English at %s as met for a fluent requirement", async (level) => {
      expect(await run("Fluent English, both spoken and written (advanced level).", [{ name: "English", level }]))
        .toEqual(label("r0", { evidence: `English | ${level}`, by: "rule" }));
    });

    it("need every language they name: one the CV lacks is missing, a level below the one asked is partial", async () => {
      const text = "Fluent English and Romanian";
      expect(await run(text, [{ name: "English", level: "C2" }])).toEqual(label("r0", { status: "missing", evidence: null, by: "rule" }));
      expect(await run(text, [{ name: "English", level: "C2" }, { name: "Romanian", level: "B1" }]))
        .toEqual(label("r0", { status: "partial", evidence: "English | C2 | Romanian | B1", by: "rule" }));
      expect(await run(text, [{ name: "English", level: "C2" }, { name: "Romanian", level: "Native" }]))
        .toEqual(label("r0", { evidence: "English | C2 | Romanian | Native", by: "rule" }));
      expect(await run("Fluent German", [{ name: "English", level: "C2" }])).toEqual(label("r0", { status: "missing", evidence: null, by: "rule" }));
    });

    it("compare levels both ways: below the one asked is partial, above a lower one is met", async () => {
      expect(await run("Fluent English", [{ name: "English", level: "B2" }])).toEqual(label("r0", { status: "partial", evidence: "English | B2", by: "rule" }));
      expect(await run("Basic English", [{ name: "English", level: "C2" }])).toEqual(label("r0", { evidence: "English | C2", by: "rule" }));
    });

    it("are only the ones of the language category: a skill that also names a language goes to the model", async () => {
      const work = { ...input(), job: { ...job, requirements: [{ text: "Advanced English and Excel skills", kind: "must" as const, category: "skill" as const }] } };
      work.view.languages = [{ id: "l0", name: "English", level: "C2" }];
      const score = await scoreMatch(deps(fakeModel(missing)), work);
      expect(score.labels[0]).toEqual(ai("r0", { status: "missing", evidence: null }));
    });
  });
});

describe("scoreMatch: what the model decides", () => {
  it("keeps no guess flag: a label the model marks inferred is stored as it says, with inferred false", async () => {
    const model = fakeModel(() => ({ labels: [label("r0", { inferred: true })] }));
    const score = await scoreMatch(deps(model), input());
    expect(score.labels).toEqual([ai("r0")]);
    expect(score.total).toBe(100);
  });

  it("awards no points for a missing label even if the model marks it inferred", async () => {
    const model = fakeModel(() => ({ labels: [label("r0", { status: "missing", evidence: null, inferred: true })] }));
    const score = await scoreMatch(deps(model), input());
    expect(score.labels).toEqual([ai("r0", { status: "missing", evidence: null })]);
    expect(score).toMatchObject({ total: 0, capped: true });
  });

  it.each(["met", "partial", "similar"] as const)("downgrades invented %s evidence", async (status) => {
    const model = fakeModel(() => ({ labels: [{ ...label("r0", { status, evidence: "Managed 50 engineers." }), cvTerm: "engineers", jobTerm: "TypeScript" }] }));
    const score = await scoreMatch(deps(model), input());
    expect(score.labels).toEqual([ai("r0", { status: "missing", evidence: null })]);
    expect(score).toMatchObject({ total: 0, capped: true });
  });

  it.each([null, ""])("does not award points without evidence (%s)", async (evidence) => {
    const model = fakeModel(() => ({ labels: [label("r0", { evidence })] }));
    expect((await scoreMatch(deps(model), input())).total).toBe(0);
  });

  it("checks evidence against unescaped CV text", async () => {
    const work = input();
    work.view.basics.summary = 'Built "TypeScript" services.\nUsed SQL.';
    const model = fakeModel(() => ({ labels: [label("r0", { evidence: work.view.basics.summary })] }));
    expect((await scoreMatch(deps(model), work)).total).toBe(100);
  });

  it("accepts evidence quoted from several CV values joined with \" | \", only when every part is on the CV", async () => {
    const work = { ...input(), job: { ...job, requirements: [{ text: "Docker and Kubernetes", kind: "must" as const, category: "skill" as const }] } };
    work.view.technicalSkills = [{ id: "s1", name: "Docker" }, { id: "s2", name: "Kubernetes" }];
    const reply = (evidence: string) => () => ({ labels: [label("r0", { evidence })] });
    expect((await scoreMatch(deps(fakeModel(reply("Docker | Kubernetes"))), work)).labels).toEqual([ai("r0", { evidence: "Docker | Kubernetes" })]);
    expect((await scoreMatch(deps(fakeModel(reply("Docker | Nomad"))), work)).labels).toEqual([ai("r0", { status: "missing", evidence: null })]);
    const model = fakeModel(reply("Docker"));
    await scoreMatch(deps(model), work);
    expect(JSON.stringify(model.requests[0])).toContain(" | ");
  });

  it("reads a quote written with cedilla letters on a CV written with comma-below ones, and keeps the CV's own letters", async () => {
    const work = input();
    work.view.experience = [role("a", "Operator", "2020-01", "2022-12", ["Șef de tură la depozit"])];
    const model = fakeModel(() => ({ labels: [label("r0", { evidence: "Şef de tură" })] }));
    expect((await scoreMatch(deps(model), work)).labels).toEqual([ai("r0", { evidence: "Șef de tură" })]);
  });

  describe("a similar label", () => {
    const work = (lines: string[] = []) => {
      const base = input();
      base.view.experience = [role("a", "Coordinator", "2020-01", "2022-12", ["Planned sprints in Trello", ...lines])];
      return { ...base, job: { ...job, requirements: [{ text: "Experience with Asana", kind: "must" as const, category: "skill" as const }] } };
    };
    const similar = (terms: { cvTerm?: string; jobTerm?: string } = {}) => () => ({ labels: [
      { ...label("r0", { status: "similar", evidence: "Planned sprints in Trello" }), cvTerm: "Trello", jobTerm: "Asana", ...terms },
    ] });

    it("names the two things it pairs: the CV's, inside the quote, and the ad's, in the requirement and not on the CV", async () => {
      // The second request is the similar check, which finds them similar too.
      const model = fakeModel(() => (model.requests.length > 1 ? { verdicts: [{ id: "p0", verdict: "similar" }] } : similar()()));
      const score = await scoreMatch(deps(model), work());
      expect(score.labels).toEqual([ai("r0", { status: "similar", evidence: "Planned sprints in Trello", cvTerm: "Trello", jobTerm: "Asana" })]);
      expect(score.parts.requirements).toMatchObject({ points: 0.5 });
      expect(model.logged.map((call) => call.task)).toEqual(["tailor_score", "tailor_similar"]);
    });

    it("is missing when a term is longer than the 120 characters a pair can keep, and is not checked", async () => {
      const long = `Trello boards${" and Trello cards".repeat(7)}`;
      const line = `Planned sprints in ${long}`;
      const model = fakeModel(() => ({ labels: [{ ...label("r0", { status: "similar", evidence: line }), cvTerm: long, jobTerm: "Asana" }] }));
      const score = await scoreMatch(deps(model), work([line]));
      expect(long.length).toBeGreaterThan(120);
      expect(score.labels).toEqual([ai("r0", { status: "missing", evidence: null })]);
      expect(model.logged.map((call) => call.task)).toEqual(["tailor_score"]);
    });

    it.each([
      ["the ad's thing is not in the requirement", { jobTerm: "Monday" }, []],
      ["the CV's thing is not in the quote", { cvTerm: "Jira" }, []],
      ["the ad's thing is on the CV too", {}, ["Moved the team off Asana"]],
    ] as const)("is missing when %s", async (_, terms, lines) => {
      const score = await scoreMatch(deps(fakeModel(similar(terms))), work([...lines]));
      expect(score.labels).toEqual([ai("r0", { status: "missing", evidence: null })]);
    });
  });

  describe("quotes come only from the texts a recruiter reads", () => {
    const note = { id: "n1", question: "Have you used Jira?", answer: "Yes, Jira every day.", via: ["type" as const], askedAt: "2026-12-01T10:00:00.000Z" };
    const withRole = () => {
      const work = input();
      work.view.experience = [{ id: "role", company: "Example", title: "Engineer", location: "", startDate: "2020", endDate: "2022", current: false,
        description: "Owned the Jira workflows", notes: [note], facts: { items: ["Ran the Jira boards"], fromNotes: "n1", updatedAt: "2026-12-01T10:00:00.000Z" },
        bullets: [{ id: "b1", text: "Shipped TypeScript services" }] }];
      work.view.unclearSkills = [{ id: "u1", name: "Jira wrangling" }];
      return work;
    };

    it.each([
      ["a note's question", note.question], ["a note's answer", note.answer], ["a fact", "Ran the Jira boards"],
      ["an unclear skill", "Jira wrangling"], ["a role's description", "Owned the Jira workflows"],
    ])("a quote from %s is not on the CV", async (_, quote) => {
      const model = fakeModel(() => ({ labels: [label("r0", { evidence: quote })] }));
      expect((await scoreMatch(deps(model), withRole())).labels[0]).toEqual(ai("r0", { status: "missing", evidence: null }));
    });

    it("a quote from one of the role's lines is", async () => {
      const model = fakeModel(() => ({ labels: [label("r0", { evidence: "Shipped TypeScript services" })] }));
      expect((await scoreMatch(deps(model), withRole())).labels[0]).toEqual(ai("r0", { evidence: "Shipped TypeScript services" }));
    });

    it("an earlier label quoting a note no longer stands", async () => {
      const model = fakeModel(() => ({ labels: [label("r0", { status: "missing", evidence: null })] }));
      const previous = computeMatchScore({ job, labels: [label("r0", { evidence: note.answer })], cvSeniority: null, keptInferred: new Set() });
      const result = await scoreMatch(deps(model), { ...withRole(), previous });
      expect(result.labels[0]).toEqual(ai("r0", { status: "missing", evidence: null }));
    });
  });
});

// Design 6.5: the same input gives the same score; a met label still quoted is carried; the guards keep the model's
// wobble out of the number. `previous` counts only when it is match/2 and was read on the job's own ad lines.
describe("scoreMatch: what the previous score keeps", () => {
  const two: JobExtraction = { ...job, requirements: [job.requirements[0]!, { text: "Kubernetes", kind: "nice", category: "skill" }] };
  /** A stored score of these labels, read on the job's ad lines; no hash, so it is never the same input by chance. */
  const previousOf = (on: JobExtraction, labels: MatchLabel[], changes: Partial<MatchScore> = {}): MatchScore =>
    ({ ...computeMatchScore({ job: on, labels, cvSeniority: null, keptInferred: new Set() }), ...changes });

  describe("the same input", () => {
    it("is scored again with no model call: the same labels, the same total", async () => {
      const model = fakeModel(answer);
      const first = await scoreMatch(deps(model), input());
      const again = await scoreMatch(deps(model), { ...input(), previous: first });
      expect(model.logged).toHaveLength(1);
      expect(again).toEqual(first);
    });

    it("counts its pairs as their verdicts say today, still with no model call", async () => {
      const work = () => {
        const base = input();
        base.view.experience = [role("a", "Coordinator", "2020-01", "2022-12", ["Planned sprints in Trello"])];
        return { ...base, job: { ...job, requirements: [{ text: "Experience with Asana", kind: "must" as const, category: "skill" as const }] } };
      };
      const similar = memoryTailorRepo("user-a", new Map(), memoryTailorDocs());
      const model = fakeModel(() => (model.requests.length > 1 ? { verdicts: [{ id: "p0", verdict: "similar" }] }
        : { labels: [{ ...label("r0", { status: "similar", evidence: "Planned sprints in Trello" }), cvTerm: "Trello", jobTerm: "Asana" }] }));
      const first = await scoreMatch({ model: model.deps, similar }, work());
      await similar.saveSimilarVerdicts([{ key: pairKey("Trello", "Asana"), cvTerm: "Trello", jobTerm: "Asana", verdict: "unrelated", by: "person" }]);
      const again = await scoreMatch({ model: model.deps, similar }, { ...work(), previous: first });
      expect(model.logged.map((call) => call.task)).toEqual(["tailor_score", "tailor_similar"]);
      expect(again.labels).toEqual([ai("r0", { status: "missing", evidence: null, cvTerm: "Trello", jobTerm: "Asana" })]);
      expect(again.total).toBeLessThan(first.total!);
    });

    it("takes the level given now, with no model call", async () => {
      const model = fakeModel(answer);
      const first = await scoreMatch(deps(model), { ...input(), seniority: "junior" });
      const again = await scoreMatch(deps(model), { ...input(), previous: first, seniority: "senior" });
      expect(model.logged).toHaveLength(1);
      expect(again).toEqual({ ...first, cvSeniority: "senior" });
    });

    it("weighs its labels as the ad says today: a line made a must-have counts double, still with no model call", async () => {
      const model = fakeModel(() => ({ labels: [label("r0"), label("r1", { status: "missing", evidence: null })] }));
      const first = await scoreMatch(deps(model), { ...input(), job: two });
      const musts: JobExtraction = { ...two, requirements: two.requirements.map((item) => ({ ...item, kind: "must" as const })) };
      const again = await scoreMatch(deps(model), { ...input(), job: musts, previous: first });
      expect(model.logged).toHaveLength(1);
      expect(again.labels).toEqual(first.labels);
      expect(again.total).toBeLessThan(first.total!);
    });
  });

  it("carries a previous met label whose quote still stands, and asks only about the rest", async () => {
    const model = fakeModel(() => ({ labels: [label("r1", { status: "missing", evidence: null })] }));
    const previous = previousOf(two, [ai("r0"), ai("r1", { status: "missing", evidence: null })]);
    const score = await scoreMatch(deps(model), { ...input(), job: two, previous });
    expect(score.labels).toEqual([label("r0", { by: "carried" }), ai("r1", { status: "missing", evidence: null })]);
    expect(asked(model).requirements.map((item: { ref: string }) => item.ref)).toEqual(["r1"]);
  });

  it("makes no model call when every label is carried or decided by code", async () => {
    const model = fakeModel(answer);
    const score = await scoreMatch(deps(model), { ...input(), previous: previousOf(job, [ai("r0")]) });
    expect(model.requests).toEqual([]);
    expect(score.labels).toEqual([label("r0", { by: "carried" })]);
  });

  describe("a rise stands only on new text", () => {
    const work = () => {
      const base = input();
      base.view.experience = [role("a", "Engineer", "2020-01", "2022-12", ["Led the TypeScript migration"])];
      return { ...base, previous: previousOf(job, [ai("r0", { status: "partial" })]) };
    };
    const start = ["Built TypeScript services with SQL."];

    it.each([
      ["a line already on the start", "Built TypeScript services with SQL.", start, label("r0", { status: "partial", by: "carried" })],
      ["a new line", "Led the TypeScript migration", start, ai("r0", { evidence: "Led the TypeScript migration" })],
      ["a line of the start, with no start given", "Built TypeScript services with SQL.", null, ai("r0")],
    ])("met quoting %s", async (_, quote, startTexts, expected) => {
      const model = fakeModel(() => ({ labels: [label("r0", { evidence: quote })] }));
      expect((await scoreMatch(deps(model), { ...work(), startTexts })).labels).toEqual([expected]);
    });
  });

  it.each([true, false])("lets a fall stand only once the previous quote is gone (quote still there=%s)", async (present) => {
    const work = input();
    if (!present) work.view.basics.summary = "Built services.";
    const model = fakeModel(() => ({ labels: [label("r0", { status: "missing", evidence: null })] }));
    const score = await scoreMatch(deps(model), { ...work, previous: previousOf(job, [ai("r0", { status: "partial" })]) });
    expect(score.labels).toEqual([present ? label("r0", { status: "partial", by: "carried" }) : ai("r0", { status: "missing", evidence: null })]);
  });

  it("a translated copy: the previous Romanian quotes are not on the English view, so the model's lower label stands, and a rise on a line the translated start lacks stands", async () => {
    const work = input();
    work.view.experience = [role("a", "Engineer", "2020-01", "2022-12", ["Led the TypeScript migration"])];
    const startTexts = ["Built TypeScript services with SQL."];
    const romanian = "Am dezvoltat servicii TypeScript și SQL.";
    const down = fakeModel(() => ({ labels: [label("r0", { status: "partial" })] }));
    expect((await scoreMatch(deps(down), { ...work, startTexts, previous: previousOf(job, [ai("r0", { evidence: romanian })]) })).labels)
      .toEqual([ai("r0", { status: "partial" })]);
    const up = fakeModel(() => ({ labels: [label("r0", { evidence: "Led the TypeScript migration" })] }));
    expect((await scoreMatch(deps(up), { ...work, startTexts, previous: previousOf(job, [ai("r0", { status: "partial", evidence: romanian })]) })).labels)
      .toEqual([ai("r0", { evidence: "Led the TypeScript migration" })]);
  });

  it("counts a keyword met by text whose word left the view as missing, with no model call", async () => {
    const work = { ...input(), job: { ...job, keywords: ["SQL"] } };
    work.view.basics.summary = "Built TypeScript services.";
    const model = fakeModel(answer);
    const previous = previousOf(work.job, [ai("r0", { evidence: "Built TypeScript services" }), label("k:SQL", { by: "text" })]);
    const score = await scoreMatch(deps(model), { ...work, previous });
    expect(model.requests).toEqual([]);
    expect(score.labels).toEqual([
      label("r0", { evidence: "Built TypeScript services", by: "carried" }),
      label("k:SQL", { status: "missing", evidence: null, by: "text" }),
    ]);
  });

  it.each([
    ["a match/1 score", { policy: "match/1" as const }],
    ["a score read on other ad lines", { requirementTexts: ["Go"] }],
  ])("ignores %s: every label code does not decide is asked", async (_, changes) => {
    const model = fakeModel(answer);
    const score = await scoreMatch(deps(model), { ...input(), previous: previousOf(job, [ai("r0")], changes) });
    expect(asked(model).requirements.map((item: { ref: string }) => item.ref)).toEqual(["r0"]);
    expect(score.labels).toEqual([ai("r0")]);
  });
});

describe("readsJob", () => {
  const two: JobExtraction = { ...job, requirements: [job.requirements[0]!, { text: "Kubernetes", kind: "nice", category: "skill" }] };
  const withKeywords: JobExtraction = { ...two, keywords: ["SQL", " ", "sql", "Power BI"] };
  const scoreOf = (on: JobExtraction, labels: MatchLabel[], changes: Partial<MatchScore> = {}): MatchScore =>
    ({ ...computeMatchScore({ job: on, labels, cvSeniority: null, keptInferred: new Set() }), ...changes });
  const read = scoreOf(withKeywords, [ai("r0"), ai("r1", { status: "missing", evidence: null }), label("k:SQL", { by: "text" }), ai("k:Power BI", { status: "missing", evidence: null })]);

  it("is true for a score just worked out for the job, a blank keyword and two keywords differing only in letter case included", async () => {
    const model = fakeModel(() => ({ labels: [label("r0"), label("r1", { status: "missing", evidence: null })] }));
    const score = await scoreMatch(deps(model), { ...input(), job: withKeywords });
    expect(score.labels.map(({ ref }) => ref)).toEqual(["r0", "r1", "k:SQL", "k:Power BI"]);
    expect(readsJob(score, withKeywords)).toBe(true);
    expect(readsJob(read, withKeywords)).toBe(true);
    // The same keywords in another order and letter case are still the job's keywords.
    expect(readsJob(read, { ...withKeywords, keywords: ["power bi", "SQL"] })).toBe(true);
    const bare = scoreOf(two, [ai("r0"), ai("r1", { status: "missing", evidence: null })]);
    expect(readsJob(bare, two)).toBe(true);
    expect(readsJob(bare, { ...two, keywords: [] })).toBe(true);
    expect(readsJob(bare, { ...two, keywords: ["  "] })).toBe(true);
  });

  it("is false once a requirement line was reworded, added, removed or moved; a line's kind alone changes nothing", () => {
    const [first, second] = withKeywords.requirements as [JobExtraction["requirements"][number], JobExtraction["requirements"][number]];
    for (const requirements of [
      [first, { ...second, text: "Docker" }], [first], [first, second, { ...second, text: "Docker" }], [second, first], [],
    ]) expect(readsJob(read, { ...withKeywords, requirements }), JSON.stringify(requirements)).toBe(false);
    expect(readsJob(read, { ...withKeywords, requirements: [first, { ...second, kind: "must" }] })).toBe(true);
  });

  it("is false once the job's keywords are not the ones the score labels: one more, one less, another one, none", () => {
    for (const keywords of [["SQL", "Power BI", "Excel"], ["SQL"], ["SQL", "Tableau"], [], undefined]) {
      expect(readsJob(read, { ...withKeywords, keywords }), JSON.stringify(keywords)).toBe(false);
    }
    const bare = scoreOf(two, [ai("r0"), ai("r1", { status: "missing", evidence: null })]);
    expect(readsJob(bare, { ...two, keywords: ["SQL"] })).toBe(false);
  });

  it("is false for a score under the old rule, and for one that keeps no lines", () => {
    expect(readsJob({ ...read, policy: "match/1" }, withKeywords)).toBe(false);
    expect(readsJob({ ...read, requirementTexts: undefined }, withKeywords)).toBe(false);
  });
});

describe("score repositories", () => {
  afterEach(() => vi.unstubAllGlobals());

  const storedScore: MatchScore = {
    policy: "match/1", total: 0, band: "low", capped: true, cappedBy: ["TypeScript"], requirementTexts: ["TypeScript"], cvSeniority: "senior",
    parts: { requirements: { points: 0, max: 100 }, keywords: null, seniority: null, langEdu: null },
    labels: [label("r0", { status: "missing", evidence: null })],
  };

  it("isolates users, jobs, targets and tailored copies and returns independent scores", async () => {
    const store: MemoryTailorStore = new Map();
    const repo = memoryTailorRepo("a", store);
    expect(await repo.getScore("job", "base")).toBeNull();
    const score = structuredClone(storedScore);
    await repo.saveScore("job", "base", null, score);
    score.total = 99;
    expect(await repo.getScore("job", "base")).toEqual(storedScore);
    expect(await memoryTailorRepo("b", store).getScore("job", "base")).toBeNull();
    expect(await repo.getScore("other", "base")).toBeNull();
    expect(await repo.getScore("job", "tailored")).toBeNull();
    await repo.saveScore("job", "tailored", "copy-a", storedScore);
    await repo.saveScore("job", "tailored", "copy-b", { ...storedScore, total: 50 });
    expect(await repo.getScore("job", "tailored", "copy-a")).toEqual(storedScore);
    expect((await repo.getScore("job", "tailored"))?.total).toBe(50);
    expect(await repo.getScore("job", "tailored", "copy-c")).toBeNull();
    const read = (await repo.getScore("job", "base"))!;
    read.labels.length = 0;
    expect(await repo.getScore("job", "base")).toEqual(storedScore);
    await repo.saveScore("job", "base", null, { ...storedScore, total: 60 });
    expect((await repo.getScore("job", "base"))?.total).toBe(60);
  });

  it("round-trips all score fields through Supabase using the user's token", async () => {
    let row: Record<string, unknown> | null = null;
    const urls: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get("authorization")).toBe("Bearer user-token");
      urls.push(new URL(url));
      if (init.method === "POST") {
        row = JSON.parse(String(init.body));
        return new Response(null, { status: 201 });
      }
      return Response.json(row);
    }));
    const repo = supabaseTailorRepo(
      { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public-key" },
      { id: "a", token: "user-token" },
    );
    expect(await repo.getScore("job", "base")).toBeNull();
    await repo.saveScore("job", "tailored", "copy-a", storedScore);
    expect(row).toMatchObject({ user_id: "a", job_id: "job", target: "tailored", tailored_cv_id: "copy-a" });
    // The level the score read is kept with the other metadata: the tailored score of the same career reuses it.
    expect(row).toHaveProperty("parts", { ...storedScore.parts, capped: true, cappedBy: ["TypeScript"], requirementTexts: ["TypeScript"], cvSeniority: "senior" });
    expect(await repo.getScore("job", "tailored", "copy-a")).toEqual(storedScore);
    const params = urls.at(-1)!.searchParams;
    expect(params.get("job_id")).toBe("eq.job");
    expect(params.get("target")).toBe("eq.tailored");
    expect(params.get("tailored_cv_id")).toBe("eq.copy-a");
    expect(params.get("order")).toBe("created_at.desc");
    expect(params.get("limit")).toBe("1");
  });

  it("surfaces Supabase read and write failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "permission denied" }, { status: 403 })));
    const repo = supabaseTailorRepo(
      { SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public-key" },
      { id: "a", token: "user-token" },
    );
    await expect(repo.getScore("job", "base")).rejects.toThrow("match_scores select failed");
    await expect(repo.saveScore("job", "base", null, storedScore)).rejects.toThrow("match_scores insert failed");
  });

  it("round-trips base score metadata through the queue repository", async () => {
    let row: Record<string, unknown> | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "POST") {
        row = JSON.parse(String(init.body));
        return new Response(null, { status: 201 });
      }
      return Response.json(row);
    }));
    const repo = supabaseTailorAdmin({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "queue-key" }).tailorRepo("a");
    await repo.saveScore("job", storedScore);
    expect(row).toMatchObject({ target: "base", parts: { cappedBy: ["TypeScript"], requirementTexts: ["TypeScript"], cvSeniority: "senior" } });
    expect(await repo.getScore("job")).toEqual(storedScore);
    expect((await repo.getScore("job"))?.parts).toEqual(storedScore.parts);
  });

  it("loads older scores without the new metadata in both repositories", async () => {
    const older = { ...storedScore };
    delete older.cappedBy;
    delete older.requirementTexts;
    delete older.cvSeniority;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...older, parts: { ...older.parts, capped: older.capped } })));
    const repo = supabaseTailorRepo({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "public-key" }, { id: "a", token: "user-token" });
    const admin = supabaseTailorAdmin({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "queue-key" }).tailorRepo("a");
    expect(await repo.getScore("job", "base")).toEqual(older);
    expect(await admin.getScore("job")).toEqual(older);
  });
});

// Found with the real model on 2 Dec 2026: it put quotation marks around what it copied ("SAGA" | "Excel"), no such
// characters are on the CV, every label fell to "missing" and a CV that fits its ad scored 10.
describe("scoreMatch: a quote the model wrapped in quotation marks", () => {
  const accountant = () => {
    const cv = emptyCv("ro");
    cv.technicalSkills = [{ id: "s1", name: "SAGA" }, { id: "s2", name: "Excel" }];
    cv.languages = [{ id: "l1", name: "Română", level: "Limbă maternă" }];
    cv.experience = [{ id: "role", company: "Făgurel", title: "Contabilă", location: "", startDate: "2020", endDate: "", current: true, description: "", notes: [],
      bullets: [{ id: "b1", text: "Reconciliez extrasele bancare cu înregistrările contabile." }, { id: "b2", text: "Am primit premiul \"Angajatul anului\" în 2022." }] }];
    const ad: JobExtraction = { ...job, requirements: [
      { text: "Cunoștințe de SAGA și Excel.", kind: "must", category: "skill" },
      { text: "Reconciliere bancară.", kind: "must", category: "experience" },
      { text: "Comunicare clară în limba română.", kind: "must", category: "skill" },
      { text: "Rezultate recunoscute.", kind: "nice", category: "other" },
      { text: "SAP.", kind: "nice", category: "skill" },
    ], responsibilities: [], keywords: ["SAGA"] };
    return { userId: "user-a", view: cv, job: ad };
  };
  const scored = async (evidence: (string | null)[]) => {
    const model = fakeModel(() => ({ cvSeniority: "mid", labels: [
      ...evidence.map((quote, i) => label(`r${i}`, quote === null ? { status: "missing", evidence: null } : { evidence: quote })),
      label("k:SAGA", { evidence: "\"SAGA\"" }),
    ] }));
    return (await scoreMatch(deps(model), accountant())).labels;
  };

  it("reads the words inside the marks: each part, a pair around the whole, and typographic marks", async () => {
    const labels = await scored(["\"SAGA\" | \"Excel\"", "„Reconciliez extrasele bancare cu înregistrările contabile.”", "\"Română | Limbă maternă\"", "“Angajatul anului”", null]);
    expect(labels.map((item) => [item.ref, item.status, item.evidence])).toEqual([
      ["r0", "met", "SAGA | Excel"],
      ["r1", "met", "Reconciliez extrasele bancare cu înregistrările contabile."],
      ["r2", "met", "Română | Limbă maternă"],
      ["r3", "met", "Angajatul anului"],
      ["r4", "missing", null],
      ["k:SAGA", "met", "SAGA"],
    ]);
  });

  it("reads copies joined by a bare bar as the CV has them", async () => {
    const labels = await scored(["SAGA|Excel", "Reconciliez extrasele bancare|SAP", null, null, null]);
    expect(labels.slice(0, 2).map((item) => [item.ref, item.status, item.evidence])).toEqual([["r0", "met", "SAGA | Excel"], ["r1", "missing", null]]);
  });

  it("reads a quote that differs only in letter case, that is joined by a line break, or that gives a language and its level as one, as the CV has it", async () => {
    const labels = await scored(["saga\nEXCEL", "reconciliez extrasele bancare", "Română (Limbă maternă)", "CAR", "Engleză B2"]);
    expect(labels.map((item) => [item.ref, item.status, item.evidence])).toEqual([
      ["r0", "met", "SAGA | Excel"],
      ["r1", "met", "Reconciliez extrasele bancare"],
      ["r2", "met", "Română | Limbă maternă"],
      // Letters inside another word ("bancare") are not the word.
      ["r3", "missing", null],
      // A language the CV does not have is still not on the CV.
      ["r4", "missing", null],
      ["k:SAGA", "met", "SAGA"],
    ]);
  });

  it("keeps marks that are the CV's own, and still drops words that are not on the CV", async () => {
    const labels = await scored(["SAGA", "\"Reconciliez conturile clienților\"", "Română", "\"Angajatul anului\" în 2022", "\"SAP\""]);
    expect(labels.map((item) => [item.ref, item.status, item.evidence])).toEqual([
      ["r0", "met", "SAGA"],
      ["r1", "missing", null],
      ["r2", "met", "Română"],
      ["r3", "met", "\"Angajatul anului\" în 2022"],
      ["r4", "missing", null],
      ["k:SAGA", "met", "SAGA"],
    ]);
  });
});

// Asked the same thing four times, the real model called "Engleză | Intermediar" a match for "English at B1 level or
// above" three times and a partial match once: a language requirement that names a language is decided in code.
describe("scoreMatch: a language level the ad asks for", () => {
  const scored = async (requirement: string, languages: { name: string; level: string }[], said: Partial<MatchLabel> = { status: "missing", evidence: null }) => {
    const cv = emptyCv("ro");
    cv.languages = languages.map((language, i) => ({ id: `l${i}`, ...language }));
    const ad: JobExtraction = { ...job, requirements: [{ text: requirement, kind: "must", category: "language" }], responsibilities: [], keywords: ["teamwork"] };
    const model = fakeModel(() => ({ labels: [label("r0", said)] }));
    const result = await scoreMatch(deps(model), { userId: "user-a", view: cv, job: ad });
    return [result.labels[0]!.status, result.labels[0]!.evidence, result.labels[0]!.by];
  };

  it("is met by a CV level at or above it, whatever language either is written in and whatever the model said", async () => {
    expect(await scored("English at B1 level or above.", [{ name: "Engleză", level: "Intermediar" }])).toEqual(["met", "Engleză | Intermediar", "rule"]);
    expect(await scored("Engleză la nivel B2.", [{ name: "English", level: "Native" }], { status: "partial", evidence: "English", inferred: true })).toEqual(["met", "English | Native", "rule"]);
    expect(await scored("Limba germană, nivel mediu", [{ name: "German", level: "B2 (upper-intermediate)" }])).toEqual(["met", "German | B2 (upper-intermediate)", "rule"]);
  });

  it("is partly met by a CV level below it", async () => {
    expect(await scored("Engleză la nivel B2.", [{ name: "Engleză", level: "B1" }], { status: "met", evidence: "Engleză | B1" })).toEqual(["partial", "Engleză | B1", "rule"]);
    expect(await scored("Upper-intermediate German", [{ name: "Germană", level: "Mediu" }])).toEqual(["partial", "Germană | Mediu", "rule"]);
  });

  it("decides every one that names a language: no level asked, two languages, a language the CV lacks, a level it cannot read; one that names none goes to the model", async () => {
    const said = { status: "met" as const, evidence: "Română" };
    expect(await scored("Comunicare clară în limba română.", [{ name: "Română", level: "Limbă maternă" }], said)).toEqual(["met", "Română | Limbă maternă", "rule"]);
    expect(await scored("English B2 and German B1", [{ name: "English", level: "C1" }, { name: "German", level: "A2" }])).toEqual(["partial", "English | C1 | German | A2", "rule"]);
    expect(await scored("French at B2 level", [{ name: "English", level: "C1" }])).toEqual(["missing", null, "rule"]);
    expect(await scored("English at B2 level", [{ name: "English", level: "good" }])).toEqual(["partial", "English | good", "rule"]);
    expect(await scored("Good written communication in the client's language", [{ name: "Română", level: "Limbă maternă" }], said)).toEqual(["met", "Română", "ai"]);
  });

  it("keeps the owner's rule for a fluent or advanced requirement", async () => {
    expect(await scored("Fluent English", [{ name: "English", level: "C1" }])).toEqual(["met", "English | C1", "rule"]);
    expect(await scored("Fluent English", [{ name: "English", level: "B2" }])).toEqual(["partial", "English | B2", "rule"]);
  });
});
