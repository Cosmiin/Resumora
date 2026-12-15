import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeMatchScore, emptyCv, SECTION_KEYS, type CvContent, type JobExtraction, type MatchLabel, type MatchScore, type Proposal, type TailorRun } from "@resumora/shared";
import { createApp, type AppDeps } from "../src/app.ts";
import { memoryCvRepo } from "../src/cv/memory-repo.ts";
import type { CvRepo } from "../src/cv/repo.ts";
import { memoryJobs } from "../src/jobs/memory-repo.ts";
import { roleWith } from "../src/enrich/fake-model.ts";
import { scoreTailored } from "../src/tailor/accept.ts";
import { fakeModel } from "../src/tailor/fake-model.ts";
import { memoryTailorDocs, memoryTailorRepo, type MemoryTailorDocs, type MemoryTailorStore } from "../src/tailor/memory-repo.ts";

const job: JobExtraction = {
  title: "Payroll Lead", company: "Beta", location: null, workMode: "remote", employmentType: "full_time",
  seniority: "mid", salary: null, isJobPosting: true, applyBy: null, benefits: [],
  summary: "We are looking for a payroll lead who will run the team and work with our clients.",
  requirements: [{ text: "Payroll accuracy", kind: "must", category: "skill" }], responsibilities: ["Run payroll"], keywords: ["Payroll"],
};
const role = roleWith(["Ran payroll for 40 staff", "Filed taxes"], { title: "Team Lead" });
const [first, second] = role.bullets as [CvContent["experience"][0]["bullets"][0], CvContent["experience"][0]["bullets"][0]];
const base: CvContent = {
  ...emptyCv("en"),
  basics: { ...emptyCv("en").basics, fullName: "Ana Pop", email: "ana@example.test", titles: ["Payroll Specialist"], summary: "Payroll person." },
  experience: [role], technicalSkills: [{ id: "s1", name: "Excel" }],
};
/**
 * The score model's reply (match/2): the requirement with `status` (a guess comes as partial). Its keyword label is not
 * asked for, since code finds "Payroll" on the CV, so it is dropped; it stays here for the earlier scores built from it.
 */
const scoreReply = (evidence = "payroll", status = "met") => ({
  labels: [
    { ref: "r0", kind: "requirement", status, evidence, inferred: false },
    { ref: "k:Payroll", kind: "keyword", status: "met", evidence, inferred: false },
  ],
});

type ModelProposal = Omit<Proposal, "flags">;
let replies: unknown[];
let model: ReturnType<typeof fakeModel>;
let jobs: ReturnType<typeof memoryJobs>;
let docs: MemoryTailorDocs;
let scores: MemoryTailorStore;
let cv: CvRepo;
let app: ReturnType<typeof createApp>;
let jobId: string;

beforeEach(async () => {
  replies = [];
  model = fakeModel(() => replies.shift() ?? { results: [] });
  jobs = memoryJobs({ now: () => new Date("2026-11-08T10:00:00Z") });
  docs = memoryTailorDocs();
  scores = new Map();
  cv = memoryCvRepo();
  await cv.save(base, 0);
  const deps: AppDeps = {
    appOrigin: "http://127.0.0.1:5173",
    verifyToken: async (token) => (token === "token-a" ? { id: "user-a", token } : null),
    cvRepo: () => cv,
    importRepo: () => { throw new Error("not used"); },
    jobRepo: (user) => jobs.repoFor(user.id),
    tailorRepo: (user) => memoryTailorRepo(user.id, scores, docs),
    insightsRepo: () => { throw new Error("not used"); },
    model: () => model.deps,
    queue: { send: async () => {} },
    jobQueue: { send: async () => {} },
    log: vi.fn(),
  };
  app = createApp(deps);
  jobId = crypto.randomUUID();
  await jobs.repoFor("user-a").create({ id: jobId, source: "link", url: "https://example.test/j", urlNormalized: "j", rawText: "x", jsonLd: null });
  await jobs.admin.finish(jobId, job);
});

const post = (path: string, body: unknown = {}) => app.request(path, {
  method: "POST", headers: { authorization: "Bearer token-a", "content-type": "application/json" }, body: JSON.stringify(body),
});
const reword = (itemId: string, text: string, over: Partial<ModelProposal> = {}): ModelProposal =>
  ({ itemId, field: "text", text, inferred: false, ...over });
const repo = () => memoryTailorRepo("user-a", scores, docs);
const tailored = () => [...docs.cvs.values()][0]!;

async function start(): Promise<string> {
  const body = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal" })).json() as { run: { id: string } };
  return body.run.id;
}
/** Experience steps name the run's current role, as the web does. */
const roleOf = async (runId: string, section: string) =>
  section === "experience" ? { roleId: (await repo().getRun(runId))!.currentRoleId } : {};
async function run(runId: string, section: string, ...items: ModelProposal[]) {
  // The real (strict) model always returns every field: proposals carry reason, null when unused.
  replies.push({ proposals: items.map((item) => ({ reason: null, guesses: null, ...item })) }, { results: [] });
  const res = await post(`/v1/tailor-runs/${runId}/sections/${section}/run`, await roleOf(runId, section));
  expect(res.status).toBe(200);
}
/**
 * The step's score reply is there for this step only: a step that makes no score call (the copy is as its last score
 * read it, or every label was carried or decided by code) leaves it, and it is taken back.
 */
async function accept(runId: string, section: string, body: Record<string, unknown> = {}, score: unknown = scoreReply()) {
  replies.push(score);
  const res = await post(`/v1/tailor-runs/${runId}/sections/${section}/accept`, { ...await roleOf(runId, section), ...body });
  const left = replies.indexOf(score);
  if (left >= 0) replies.splice(left, 1);
  return res;
}

describe("accept section", () => {
  it("keeps the document's confirmed match after its score history save failed", async () => {
    const runId = await start();
    const insert = vi.spyOn(scores, "set").mockImplementationOnce(() => { throw new Error("history insert failed"); });
    const failed = await accept(runId, "experience", {}, scoreReply(first.text));
    insert.mockRestore();
    expect(failed.status).toBe(500);
    const confirmed = tailored().score!.labels.find((label) => label.ref === "r0")!;
    expect(confirmed).toMatchObject({ status: "met", inferred: false, evidence: first.text });
    expect(await repo().getScore(jobId, "tailored", tailored().id)).toBeNull();

    const calls = model.logged.filter((call) => call.task === "tailor_score").length;
    const response = await accept(runId, "experience", {}, {
      ...scoreReply(), labels: scoreReply().labels.map((label) => ({ ...label, status: "missing", evidence: null })),
    });
    expect(response.status).toBe(200);
    const { score } = await response.json() as { score: MatchScore };
    // The copy is as the document's own score read it: that score is used again, with no model call.
    expect(score.labels.find((label) => label.ref === "r0")).toEqual(confirmed);
    expect(model.logged.filter((call) => call.task === "tailor_score")).toHaveLength(calls);
  });

  // Design 6.5: only a match/2 score read on the job's own ad lines is a start; any other is left alone.
  it.each([
    ["base", "same", "met"], ["tailored", "same", "met"],
    ["base", "edited", "missing"], ["tailored", "edited", "missing"],
    ["base", "legacy", "missing"], ["tailored", "legacy", "missing"],
    ["base", "same, under the old rule", "missing"], ["tailored", "same, under the old rule", "missing"],
  ] as const)("uses the %s score safely when requirement texts are %s", async (target, texts, expected) => {
    const runId = await start();
    const previous: MatchScore = {
      policy: texts === "same, under the old rule" ? "match/1" : "match/2", total: 100, band: "excellent", capped: false,
      parts: { requirements: null, keywords: null, seniority: null, langEdu: null },
      labels: scoreReply(first.text).labels as MatchScore["labels"],
      ...(texts === "legacy" ? {} : { requirementTexts: [job.requirements[0]!.text] }),
    };
    if (target === "tailored") await repo().saveScore(jobId, "base", null, { ...previous, labels: [] });
    await repo().saveScore(jobId, target, target === "tailored" ? tailored().id : null, previous);
    if (texts === "edited") {
      const current = (await jobs.repoFor("user-a").get(jobId))!;
      await jobs.repoFor("user-a").patch(jobId, current.version, { ...job, requirements: [{ ...job.requirements[0]!, text: "Payroll team leadership" }] });
    }
    const missing = { ...scoreReply(), labels: scoreReply().labels.map((label) => ({ ...label, status: "missing", evidence: null })) };
    const response = await accept(runId, "experience", {}, missing);
    expect(response.status).toBe(200);
    const { score } = await response.json() as { score: MatchScore };
    expect(score.labels.find((label) => label.ref === "r0")?.status).toBe(expected);
    expect(score.labels.find((label) => label.ref === "k:Payroll")?.status).toBe("met");
    expect(score.requirementTexts).toEqual([texts === "edited" ? "Payroll team leadership" : "Payroll accuracy"]);
  });

  // 2 Dec 2026: the match must not end lower for words that are still on the CV. The Base score met the requirement
  // with a line the copy still shows: the copy's first score carries that label, and each next score carries it on.
  it("lets the Base score's label stand while its words are still on the copy, at every step", async () => {
    const runId = await start();
    const met: MatchLabel[] = [
      { ref: "r0", kind: "requirement", status: "met", evidence: first.text, inferred: false, by: "ai" },
      { ref: "k:Payroll", kind: "keyword", status: "met", evidence: first.text, inferred: false, by: "text" },
    ];
    await repo().saveScore(jobId, "base", null, computeMatchScore({ job, labels: met, cvSeniority: null, keptInferred: new Set() }));
    for (const section of ["experience", "skills"]) {
      const response = await accept(runId, section, {}, { ...scoreReply(), labels: scoreReply().labels.map((label) => ({ ...label, status: "missing", evidence: null })) });
      expect(response.status).toBe(200);
      const { score } = await response.json() as { score: MatchScore };
      expect(score.labels.find((label) => label.ref === "r0")).toMatchObject({ status: "met", evidence: first.text, by: "carried" });
    }
  });

  it("keeps a line's earlier wording when a kept rewording drops the words that met a keyword, so the step can't lower the score", async () => {
    const runId = await start();
    const previous: MatchScore = {
      policy: "match/1", total: 100, band: "excellent", capped: false,
      parts: { requirements: null, keywords: null, seniority: null, langEdu: null }, requirementTexts: [job.requirements[0]!.text],
      labels: [
        { ref: "r0", kind: "requirement", status: "met", evidence: "Payroll person.", inferred: false },
        { ref: "k:Payroll", kind: "keyword", status: "met", evidence: first.text, inferred: false },
      ],
    };
    await repo().saveScore(jobId, "tailored", tailored().id, previous);
    await run(runId, "experience", reword(first.id, "Managed payroll records"), reword(second.id, "Filed payroll taxes"));
    const missing = { ...scoreReply(), labels: scoreReply().labels.map((label) => ({ ...label, status: "missing", evidence: null })) };
    const res = await accept(runId, "experience", { decisions: [{ itemId: first.id, keep: true }, { itemId: second.id, keep: true }] }, missing);
    expect(res.status).toBe(200);
    const { score } = await res.json() as { score: MatchScore };
    const doc = tailored();
    expect(doc.content.experience[0]!.bullets.map((b) => b.text)).toEqual([first.text, "Filed payroll taxes"]);
    expect(doc.review).toMatchObject({ experience: { [first.id]: { kept: false }, [second.id]: { kept: true } } });
    // The keyword stands on other texts of the CV too, so code meets it whatever the model said.
    expect(score.labels.find((label) => label.ref === "k:Payroll")).toMatchObject({ status: "met", by: "text" });
  });

  it("writes only the kept Experience proposals, saves Score 2 and moves to Skills", async () => {
    const runId = await start();
    await run(runId, "experience", reword(first.id, "Ran accurate payroll for 40 staff"), reword(second.id, "Filed payroll taxes"));
    const res = await accept(runId, "experience", { decisions: [{ itemId: first.id, keep: true }, { itemId: second.id, keep: false }] });
    expect(res.status).toBe(200);
    const body = await res.json() as { run: TailorRun; score: MatchScore };
    const doc = tailored();
    expect(doc.content.experience[0]!.bullets.map((b) => b.text)).toEqual(["Ran accurate payroll for 40 staff", "Filed taxes"]);
    expect(doc.content.technicalSkills).toEqual(base.technicalSkills);
    expect(doc.content.basics).toEqual(base.basics);
    expect(doc.version).toBe(2);
    expect(doc.review).toMatchObject({ experience: { [first.id]: { kept: true }, [second.id]: { kept: false } } });
    expect(body.run).toMatchObject({ currentSection: "skills", status: "running" });
    expect(body.score.total).not.toBeNull();
    expect(await repo().getScore(jobId, "tailored", doc.id)).toEqual(body.score);
    expect(doc.score).toEqual(body.score);
    expect(model.logged.at(-1)?.task).toBe("tailor_score");
  });

  it("makes the score current again when a suggestion is accepted after a hand edit", async () => {
    const runId = await start();
    const doc = tailored();
    const headers = { authorization: "Bearer token-a", "content-type": "application/json" };
    const edited = { ...doc.content, basics: { ...doc.content.basics, summary: "Payroll lead." } };
    const save = await app.request(`/v1/tailored/${doc.id}`, { method: "PUT", headers, body: JSON.stringify({ content: edited, expectedVersion: doc.version }) });
    expect(save.status).toBe(200);
    const stale = async () => (await (await app.request(`/v1/jobs/${jobId}/score`, { headers })).json() as { stale: boolean }).stale;
    expect(await stale()).toBe(true);
    expect((await accept(runId, "experience")).status).toBe(200);
    expect(await stale()).toBe(false);
  });

  it("writes a kept line with the person's own rewording, and ignores a rewording on a line they did not keep", async () => {
    const runId = await start();
    await run(runId, "experience", reword(first.id, "Ran accurate payroll for 40 staff"), reword(second.id, "Filed payroll taxes"));
    const res = await accept(runId, "experience", { decisions: [
      { itemId: first.id, keep: true, text: "  Ran payroll for 40 staff, always on time  " },
      { itemId: second.id, keep: false, text: "Filed every payroll tax" },
    ] });
    expect(res.status).toBe(200);
    const doc = tailored();
    expect(doc.content.experience[0]!.bullets.map((b) => b.text)).toEqual(["Ran payroll for 40 staff, always on time", "Filed taxes"]);
    expect(doc.review).toMatchObject({ experience: {
      [first.id]: { kept: true, reviewed: true, text: "Ran payroll for 40 staff, always on time" }, [second.id]: { kept: false },
    } });
  });

  it("never writes a flagged proposal: the item keeps its Base wording and no flag question exists", async () => {
    const runId = await start();
    const title = reword(role.id, "Payroll Lead", { field: "title" });
    const claim = reword(first.id, "Cut payroll errors by 30% for 40 staff");
    replies.push({ proposals: [title, claim].map((p) => ({ reason: null, guesses: null, ...p })) }, { results: [] });
    await run(runId, "experience", title, claim);
    expect((await repo().getRun(runId))!.questions ?? []).toEqual([]);
    const res = await accept(runId, "experience", { decisions: [{ itemId: first.id, keep: true }, { itemId: role.id, keep: true }] });
    expect(res.status).toBe(200);
    expect(tailored().content.experience[0]).toMatchObject({ title: role.title, bullets: role.bullets });
    expect((await cv.get()).content.experience[0]!.notes).toEqual([]);
  });

  it("writes a kept inferred skill into the copy and leaves a removed one out; the model's partial label quoting it counts half", async () => {
    const runId = await start();
    // The Experience step's score misses the requirement, so no earlier label stands for it.
    await accept(runId, "experience", {}, { ...scoreReply(), labels: scoreReply().labels.map((label) => ({ ...label, status: "missing", evidence: null })) });
    await run(runId, "skills",
      { itemId: "new-skill", field: "name", text: "Payroll software", inferred: true, reason: "Shown in: Team Lead · Acme Payroll" },
      { itemId: "new-skill", field: "name", text: "Tax filing", inferred: true, reason: "Shown in: Team Lead · Acme Payroll" });
    const res = await accept(runId, "skills", {
      inferred: [{ itemId: "new-skill:Payroll software", keep: true }, { itemId: "new-skill:Tax filing", keep: false }],
    }, scoreReply("Payroll software", "partial"));
    const body = await res.json() as { score: MatchScore };
    expect(tailored().content.technicalSkills.map((s) => s.name)).toEqual(["Excel", "Payroll software"]);
    // A guess is a partial label (match/2) and a kept text does not lift it: 0.5 is half the requirement's points.
    expect(body.score.parts.requirements).toMatchObject({ points: 0.5 });
    expect(tailored().review).toMatchObject({ skills: { "new-skill:Payroll software": { kept: true, inferred: true, reason: "Shown in: Team Lead · Acme Payroll" } } });
  });

  it("adds a new skill to the group its field names; an older \"name\" field goes to technical", async () => {
    const runId = await start();
    await accept(runId, "experience");
    await run(runId, "skills",
      { itemId: "new-skill", field: "professionalSkills", text: "Tax filing", inferred: true, reason: "Shown in: Team Lead · Acme Payroll" },
      { itemId: "new-skill", field: "technicalSkills", text: "Payroll reports", inferred: true, reason: "Shown in: Team Lead · Acme Payroll" },
      { itemId: "new-skill", field: "name", text: "Payroll software", inferred: true, reason: "Shown in: Team Lead · Acme Payroll" },
      { itemId: "new-skill", field: "technicalSkills", text: "Ex-cel", inferred: true, reason: "Shown in: Team Lead · Acme Payroll" });
    const keep = ["Tax filing", "Payroll reports", "Payroll software", "Ex-cel"].map((name) => ({ itemId: `new-skill:${name}`, keep: true }));
    expect((await accept(runId, "skills", { inferred: keep })).status).toBe(200);
    expect(tailored().content.professionalSkills.map((s) => s.name)).toContain("Tax filing");
    expect(tailored().content.technicalSkills.map((s) => s.name)).toEqual(["Excel", "Payroll reports", "Payroll software"]);
  });

  it("applies each summary guess on its own: removed, edited or left undecided (kept, unreviewed), one review item each", async () => {
    const runId = await start();
    for (const section of ["experience", "skills"]) await accept(runId, section);
    const text = "Payroll lead who works across borders and coaches new staff daily.";
    await run(runId, "summary", { itemId: "summary", field: "summary", text, inferred: false, guesses: [
      { text: "works across borders", reason: "Roles in Hamburg and Bucharest." },
      { text: "coaches new staff", reason: "You trained the team." },
      { text: "daily", reason: "Your notes." },
    ] });
    const res = await accept(runId, "summary", { decisions: [{ itemId: "summary", keep: true }],
      inferred: [{ itemId: "summary#0", keep: false }, { itemId: "summary#1", keep: true, text: "trains new staff" }] });
    expect(res.status).toBe(200);
    const doc = tailored();
    expect(doc.content.basics.summary).toBe("Payroll lead who and trains new staff daily.");
    expect(doc.review!.summary).toEqual({
      summary: { kept: true, inferred: false, reviewed: true, text: "Payroll lead who and trains new staff daily." },
      "summary#0": { kept: false, inferred: true, reviewed: true, text: "works across borders", reason: "Roles in Hamburg and Bucharest." },
      "summary#1": { kept: true, inferred: true, reviewed: true, text: "trains new staff", reason: "You trained the team." },
      "summary#2": { kept: true, inferred: true, reviewed: false, text: "daily", reason: "Your notes." },
    });
  });

  it("\"Use my original summary\" keeps the Base summary and stores no guesses", async () => {
    const runId = await start();
    for (const section of ["experience", "skills"]) await accept(runId, section);
    await run(runId, "summary", { itemId: "summary", field: "summary", text: "Lead who works across borders.", inferred: false,
      guesses: [{ text: "works across borders", reason: "Roles abroad." }] });
    expect((await accept(runId, "summary", { decisions: [{ itemId: "summary", keep: false }] })).status).toBe(200);
    expect(tailored().content.basics.summary).toBe(base.basics.summary);
    expect(Object.keys(tailored().review!.summary as object)).toEqual(["summary"]);
  });

  it("runs the layout step after Languages, then ends done and leaves the application status alone", async () => {
    const runId = await start();
    for (const section of ["experience", "skills", "summary", "achievements", "languages"]) {
      expect((await accept(runId, section)).status).toBe(200);
    }
    expect((await repo().getRun(runId))!.currentSection).toBe("layout");
    const order = [...SECTION_KEYS].reverse();
    replies.push({ order, headline: "Payroll Lead" });
    const layout = await post(`/v1/tailor-runs/${runId}/sections/layout/run`);
    expect(layout.status).toBe(200);
    const proposals = (await layout.json() as { proposals: Proposal[] }).proposals;
    expect(proposals.map((p) => p.itemId)).toEqual(["layout", "headline"]);
    expect(JSON.stringify(model.requests.at(-1))).not.toContain("Ana Pop");
    // Logged under a task the ai_calls allow-list knows.
    expect(model.logged.at(-1)?.task).toBe("tailor_section");

    const done = await accept(runId, "layout");
    expect(done.status).toBe(200);
    expect((await done.json() as { run: TailorRun }).run).toMatchObject({ status: "done", currentSection: null });
    expect(tailored().content.layout.order).toEqual(order);
    expect(tailored().content.basics.titles).toEqual(["Payroll Lead"]);
    expect((await jobs.repoFor("user-a").get(jobId))!.applicationStatus).toBe("saved");
  });

  it("drops a headline with words the CV doesn't have and an order that isn't a reordering", async () => {
    const runId = await start();
    for (const section of ["experience", "skills", "summary", "achievements", "languages"]) await accept(runId, section);
    replies.push({ order: ["experience"], headline: "Payroll Director" });
    const proposals = (await (await post(`/v1/tailor-runs/${runId}/sections/layout/run`)).json() as { proposals: Proposal[] }).proposals;
    expect(proposals).toEqual([]);
  });

  it("drops a headline that is a sentence or too long, keeping the existing title, and asks for a short one", async () => {
    const runId = await start();
    for (const section of ["experience", "skills", "summary", "achievements", "languages"]) await accept(runId, section);
    replies.push({ order: [...base.layout.order], headline: "Payroll specialist, ran payroll for 40 staff, filed taxes." });
    const proposals = (await (await post(`/v1/tailor-runs/${runId}/sections/layout/run`)).json() as { proposals: Proposal[] }).proposals;
    expect(proposals).toEqual([]);
    expect(JSON.stringify(model.requests.at(-1))).toContain("at most 8 words");
  });

  it("adds no new skill past the skills cap", async () => {
    const full = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, name: `Skill ${i}` }));
    await cv.save({ ...base, technicalSkills: full }, 1);
    const runId = await start();
    await accept(runId, "experience");
    await run(runId, "skills", { itemId: "new-skill", field: "name", text: "Payroll software", inferred: true, reason: "Shown in: Team Lead · Acme Payroll" });
    expect((await accept(runId, "skills")).status).toBe(200);
    expect(tailored().content.technicalSkills).toHaveLength(40);
  });

  it("refuses a section that isn't current with 409", async () => {
    const runId = await start();
    const res = await accept(runId, "skills");
    expect(res.status).toBe(409);
    expect(tailored().version).toBe(1);
    expect(await repo().getScore(jobId, "tailored")).toBeNull();
  });
});

describe("Score 2 reads the copy a recruiter gets", () => {
  const reworded = "Ran payroll for 40 staff in SAP";
  const missing = () => ({ ...scoreReply(), labels: scoreReply().labels.map((label) => ({ ...label, status: "missing", evidence: null })) });
  const quoting = (evidence: string): MatchScore => ({
    policy: "match/1", total: 100, band: "excellent", capped: false, requirementTexts: [job.requirements[0]!.text],
    parts: { requirements: null, keywords: null, seniority: null, langEdu: null },
    labels: [{ ref: "r0", kind: "requirement", status: "met", evidence, inferred: false }],
  });
  /** The copy with its first line reworded by an AI guess the person kept, and confirmed (`reviewed`) or not. */
  async function guessed(reviewed: boolean) {
    await start();
    const doc = tailored();
    const content = structuredClone(doc.content);
    content.experience[0]!.bullets[0]!.text = reworded;
    const review = { experience: { [first.id]: { kept: true, inferred: true, reviewed, text: reworded } } };
    expect(await repo().saveTailoredCv(doc.id, doc.version, { content, review, score: null })).toBe("ok");
    return (await repo().readTailoredCv(doc.id))!;
  }
  const sentLines = () => (JSON.parse((model.requests.at(-1)!.messages as { content: string }[])[1]!.content) as { cv: CvContent })
    .cv.experience[0]!.bullets.map((line) => line.text);

  it.each([[false, first.text], [true, reworded]])("sends an AI rewording only once the person confirmed it (confirmed=%s)", async (reviewed, wording) => {
    const copy = await guessed(reviewed);
    replies.push(scoreReply(wording));
    await scoreTailored({ model: model.deps, tailor: repo() }, { userId: "user-a", cv: copy, job });
    expect(sentLines()).toEqual([wording, second.text]);
  });

  it("counts the model's partial label for half, even when its quote is in a kept, unconfirmed text", async () => {
    const copy = await guessed(false);
    replies.push(scoreReply(first.text, "partial"));
    const score = await scoreTailored({ model: model.deps, tailor: repo() }, { userId: "user-a", cv: copy, job });
    expect(score.labels.find((label) => label.ref === "r0")).toMatchObject({ status: "partial", inferred: false, evidence: first.text });
    expect(score.parts.requirements).toMatchObject({ points: 0.5 });
  });

  it("leaves out a change that drops the only visible line with a quoted part, even when a note on the role still has those words", async () => {
    const note = { id: "n1", question: "What did you run?", answer: first.text, via: ["type" as const], askedAt: "2026-12-01T10:00:00.000Z" };
    await cv.save({ ...base, experience: [{ ...role, notes: [note] }] }, 1);
    const runId = await start();
    await repo().saveScore(jobId, "tailored", tailored().id, quoting(first.text));
    await run(runId, "experience", reword(first.id, "Managed payroll records"));
    expect((await accept(runId, "experience", { decisions: [{ itemId: first.id, keep: true }] }, missing())).status).toBe(200);
    expect(tailored().content.experience[0]!.bullets.map((line) => line.text)).toEqual([first.text, second.text]);
    expect(tailored().review).toMatchObject({ experience: { [first.id]: { kept: false } } });
  });

  it("keeps a change to a line past a role's four, which the recruiter never gets", async () => {
    const lines = roleWith(["Filed taxes", "Checked invoices", "Booked travel", "Ordered supplies", "Kept the audit files"], { title: "Team Lead" });
    const fifth = lines.bullets[4]!;
    await cv.save({ ...base, experience: [lines] }, 1);
    const runId = await start();
    await repo().saveScore(jobId, "tailored", tailored().id, quoting(fifth.text));
    await run(runId, "experience", reword(fifth.id, "Kept the files"));
    expect((await accept(runId, "experience", { decisions: [{ itemId: fifth.id, keep: true }] }, missing())).status).toBe(200);
    expect(tailored().content.experience[0]!.bullets[4]!.text).toBe("Kept the files");
    expect(tailored().review).toMatchObject({ experience: { [fifth.id]: { kept: true } } });
  });
});

describe("experience role by role", () => {
  const roleA = roleWith(["Ran payroll for 40 staff"], { title: "Payroll Lead", company: "Gamma", startDate: "2022-01", current: true, endDate: "" });
  const roleB = roleWith(["Filed taxes"], { title: "Payroll Officer", company: "Delta", startDate: "2019-01", endDate: "2021-12" });
  const roleC = roleWith(["Kept records"], { title: "Clerk", company: "Epsilon", startDate: "2016-01", endDate: "2018-12" });
  const three: CvContent = { ...base, experience: [roleA, roleB, roleC] };
  const sentEdit = () => {
    const body = JSON.parse(String((model.requests.at(-2)!.messages as { content: string }[])[1]!.content)) as {
      items: { edit: { id: string }[]; context?: unknown };
    };
    expect(body.items).not.toHaveProperty("context");
    return { edit: body.items.edit.map((r) => r.id) };
  };

  beforeEach(async () => { await cv.save(three, 1); });

  it("runs 3 roles in CV order, one run and accept each, with a score after every role, then Skills", async () => {
    const runId = await start();
    expect(await repo().getRun(runId)).toMatchObject({ roleOrder: [roleA.id, roleB.id, roleC.id], currentRoleId: roleA.id });
    const read = new Set<string | undefined>();
    for (const [i, current] of [roleA, roleB, roleC].entries()) {
      const bullet = current.bullets[0]!;
      await run(runId, "experience", reword(bullet.id, `${bullet.text} on time`));
      expect(sentEdit()).toEqual({ edit: [current.id] });
      const scored = model.logged.filter((call) => call.task === "tailor_score").length;
      const res = await accept(runId, "experience", { decisions: [{ itemId: bullet.id, keep: true }] });
      expect(res.status).toBe(200);
      const body = await res.json() as { run: TailorRun; score: MatchScore };
      // A score after every role, read on the copy as it now stands. Only the first role asks the model: the line
      // that met the requirement is still on the copy at the next roles, so its label is carried.
      read.add(body.score.cvHash);
      expect(model.logged.filter((call) => call.task === "tailor_score")).toHaveLength(scored + (i === 0 ? 1 : 0));
      const next = body.run;
      if (i < 2) expect(next).toMatchObject({ currentSection: "experience", currentRoleId: [roleB, roleC][i]!.id });
      else expect(next).toMatchObject({ currentSection: "skills", currentRoleId: null });
    }
    expect(read.size).toBe(3);
    const doc = tailored();
    expect(doc.content.experience.map((r) => r.bullets[0]!.text)).toEqual(["Ran payroll for 40 staff on time", "Filed taxes on time", "Kept records on time"]);
    expect(Object.keys(doc.review!.experience as object)).toEqual([roleA.bullets[0]!.id, roleB.bullets[0]!.id, roleC.bullets[0]!.id]);
  });

  it("accepts a role with nothing to change and moves on", async () => {
    const runId = await start();
    await run(runId, "experience");
    const res = await accept(runId, "experience");
    expect(res.status).toBe(200);
    expect((await res.json() as { run: TailorRun }).run).toMatchObject({ currentSection: "experience", currentRoleId: roleB.id });
  });

  it("refuses a role that isn't current with 409 role_not_current", async () => {
    const runId = await start();
    const runRes = await post(`/v1/tailor-runs/${runId}/sections/experience/run`, { roleId: roleB.id });
    expect(runRes.status).toBe(409);
    expect(await runRes.json()).toMatchObject({ error: { code: "role_not_current" } });
    const res = await accept(runId, "experience", { roleId: roleB.id });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: { code: "role_not_current" } });
    expect(await post(`/v1/tailor-runs/${runId}/sections/experience/accept`, {})).toMatchObject({ status: 409 });
    expect(tailored().version).toBe(1);
    expect((await repo().getRun(runId))!.currentRoleId).toBe(roleA.id);
  });

  it("names every role a confirmed skill was used in as a new skill's reason", async () => {
    const runId = await start();
    const question = { id: "q-sql", section: "skills" as const, roleId: null, text: "Do you know SQL?", kind: "skill" as const,
      options: ["Yes", "A little", "No"], reason: "Gap", skill: "SQL" };
    await repo().updateRun(runId, { currentSection: "skills", currentRoleId: null, questions: [question],
      answers: [{ questionId: "q-sql", value: "Yes", via: "option", roleIds: [roleA.id, roleB.id] }] });
    await run(runId, "skills", { itemId: "new-skill", field: "name", text: "SQL", inferred: true, reason: "Shown in: Clerk · Epsilon" });
    const proposals = (await repo().getRun(runId))!.proposals!;
    expect(proposals).toEqual([expect.objectContaining({ itemId: "new-skill", text: "SQL", reason: "Used in: Payroll Lead · Gamma, Payroll Officer · Delta", flags: [] })]);
  });
});
