import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeMatchScore, cvHash, emptyCv, recruiterView, type CvContent, type JobExtraction, type MatchLabel, type MatchScore, type TailorQuestion } from "@resumora/shared";
import { createApp, type AppDeps } from "../src/app.ts";
import { memoryCvRepo } from "../src/cv/memory-repo.ts";
import type { CvRepo } from "../src/cv/repo.ts";
import { memoryJobs } from "../src/jobs/memory-repo.ts";
import { roleWith } from "../src/enrich/fake-model.ts";
import { fakeModel } from "../src/tailor/fake-model.ts";
import { memoryTailorDocs, memoryTailorRepo, type MemoryTailorDocs, type MemoryTailorStore } from "../src/tailor/memory-repo.ts";

const job: JobExtraction = {
  title: "Payroll Lead", company: "Beta", location: null, workMode: "remote", employmentType: "full_time",
  seniority: "senior", salary: null, isJobPosting: true, applyBy: null, benefits: [],
  summary: "We are looking for a payroll lead who will run the team and work with our clients.",
  requirements: [{ text: "Payroll accuracy", kind: "must", category: "skill" }, { text: "SAP", kind: "nice", category: "skill" }],
  responsibilities: ["Run payroll"], keywords: ["payroll", "audit"],
};
const newer = roleWith(["Checked payroll accuracy before every run", "Ran monthly payroll in SAP", "Prepared the yearly audit files"],
  { company: "Northwind", title: "Payroll Specialist", startDate: "2021-01", endDate: "", current: true });
const older = roleWith(["Checked timesheets every week"], { company: "Contoso", title: "Payroll Assistant", startDate: "2018-01", endDate: "2020-12" });
const base: CvContent = { ...emptyCv("en"), basics: { ...emptyCv("en").basics, fullName: "Ana Pop", titles: ["Payroll Specialist"] }, experience: [newer, older] };

const label = (ref: string, status: MatchLabel["status"], evidence: string | null, inferred = false): MatchLabel =>
  ({ ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status, evidence, inferred });
/** The Base CV's match as the job page worked it out: everything shown, the person read as senior. */
const baseLabels = [
  label("r0", "met", "Checked payroll accuracy before every run"), label("r1", "met", "Ran monthly payroll in SAP"),
  label("k:payroll", "met", "Ran monthly payroll in SAP"), label("k:audit", "met", "Prepared the yearly audit files"),
];
const scoreOf = (labels: MatchLabel[], cvSeniority: JobExtraction["seniority"] = "senior") =>
  computeMatchScore({ job, labels, cvSeniority, keptInferred: new Set() });
/** The Base score read on the Base CV as it stands: the gap questions take it as it is (design 6.11). */
const onBase = (labels: MatchLabel[]) => ({ ...scoreOf(labels), cvHash: cvHash(recruiterView(base, { job })) });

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
  jobs = memoryJobs({ now: () => new Date("2026-12-02T10:00:00Z") });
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
const repo = () => memoryTailorRepo("user-a", scores, docs);
/** A run over a job whose Base match is stored, as the job page leaves it. */
async function start(baseScore: MatchScore = scoreOf(baseLabels)) {
  await repo().saveScore(jobId, "base", null, baseScore);
  const started = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal" })).json() as { run: { id: string }; tailoredCvId: string };
  return { runId: started.run.id, docId: started.tailoredCvId };
}
type Finished = { run: { status: string }; score: MatchScore; fell: { ref: string; kind: string; text: string }[] };
const finish = async (runId: string) => (await post(`/v1/tailor-runs/${runId}/finish`)).json() as Promise<Finished>;
/** The tailored CV without one of the newer role's lines, as if tailoring had lost it. */
async function without(docId: string, text: string) {
  const doc = (await repo().readTailoredCv(docId))!;
  const content = structuredClone(doc.content);
  content.experience[0]!.bullets = content.experience[0]!.bullets.filter((line) => line.text !== text);
  expect(await repo().saveTailoredCv(docId, doc.version, { content, review: {}, score: null })).toBe("ok");
}
const scoreCalls = () => model.logged.filter((call) => call.task === "tailor_score").length;
const questionCalls = () => model.logged.filter((call) => call.task === "tailor_questions").length;

describe("the tailored match is steady", () => {
  it("reads the person's level once: the tailored score uses the Base score's, whatever the model says this time", async () => {
    const { runId } = await start();
    replies = [{ labels: baseLabels, cvSeniority: "junior" }];
    const { score, fell } = await finish(runId);
    expect(score.cvSeniority).toBe("senior");
    expect(score.parts.seniority!.points).toBe(1);
    expect(score.total).toBe(scoreOf(baseLabels).total);
    expect(fell).toEqual([]);
  });

  it("reads the level from the roles' dates when the Base score holds none (a score stored before levels were kept), never from the model", async () => {
    const old: Partial<MatchScore> = { ...scoreOf(baseLabels) };
    delete old.cvSeniority;
    const { runId } = await start(old as MatchScore);
    replies = [{ labels: baseLabels, cvSeniority: "junior" }];
    // Roles since January 2018: more than six years, and no lead title.
    expect((await finish(runId)).score.cvSeniority).toBe("senior");
  });

  // A guess is a partial label (match/2). A keyword whose words are on the CV is met by code, so the guess is a requirement.
  const guessed = [baseLabels[0]!, label("r1", "partial", "Ran monthly payroll in SAP"), ...baseLabels.slice(2)];
  const missing = [baseLabels[0]!, label("r1", "missing", null), ...baseLabels.slice(2)];

  it("a guess keeps standing while its words are still on the CV", async () => {
    const { runId } = await start(scoreOf(guessed));
    replies = [{ labels: missing, cvSeniority: "senior" }];
    const kept = await finish(runId);
    expect(kept.score.labels.find((item) => item.ref === "r1")).toMatchObject({ status: "partial", evidence: "Ran monthly payroll in SAP" });
    expect(kept.score.total).toBe(scoreOf(guessed).total);
    expect(kept.fell).toEqual([]);
  });

  it("and falls once those words are gone", async () => {
    const { runId, docId } = await start(scoreOf(guessed));
    await without(docId, "Ran monthly payroll in SAP");
    replies = [{ labels: missing, cvSeniority: "senior" }];
    const done = await finish(runId);
    expect(done.score.labels.find((item) => item.ref === "r1")).toMatchObject({ status: "missing" });
    expect(done.score.total).toBeLessThan(scoreOf(guessed).total!);
    expect(done.fell).toEqual([{ ref: "r1", kind: "requirement", text: "SAP" }]);
  });

  it("starts from the copy's own score: a met label it holds is carried while its quote stands, though the Base CV's lacks it", async () => {
    const { runId, docId } = await start(scoreOf(missing));
    await repo().saveScore(jobId, "tailored", docId, scoreOf(baseLabels));
    const done = await finish(runId);
    expect(done.score.labels.find((item) => item.ref === "r1")).toMatchObject({ status: "met", by: "carried" });
    expect(scoreCalls()).toBe(0);
  });

  it("starts from the Base score when the copy's own is an old (match/1) one", async () => {
    const { runId, docId } = await start();
    await repo().saveScore(jobId, "tailored", docId, { ...scoreOf(missing), policy: "match/1" });
    const done = await finish(runId);
    expect(done.score.labels.find((item) => item.ref === "r1")).toMatchObject({ status: "met", by: "carried" });
    expect(scoreCalls()).toBe(0);
  });

  it.each([
    ["a line of the Base CV: the rise is the model's wobble, so the partial label stays", "Ran monthly payroll in SAP", { status: "partial", by: "carried" }],
    ["a line tailoring added: the rise stands", "Moved payroll onto SAP S/4HANA", { status: "met", by: "ai" }],
  ])("a rise quoting %s", async (_, quote, expected) => {
    const { runId, docId } = await start(scoreOf(guessed));
    const doc = (await repo().readTailoredCv(docId))!;
    const content = structuredClone(doc.content);
    content.experience[0]!.bullets.push({ id: "added", text: "Moved payroll onto SAP S/4HANA" });
    expect(await repo().saveTailoredCv(docId, doc.version, { content, review: {}, score: null })).toBe("ok");
    replies = [{ labels: [baseLabels[0]!, label("r1", "met", quote), ...baseLabels.slice(2)] }];
    const done = await finish(runId);
    expect(done.score.labels.find((item) => item.ref === "r1")).toMatchObject({ ...expected, evidence: expected.status === "met" ? quote : "Ran monthly payroll in SAP" });
    expect(scoreCalls()).toBe(1);
  });
});

describe("a match that ends lower is never silent", () => {
  it("the finish names the requirements and keywords that count for less than with the Base CV", async () => {
    const { runId, docId } = await start();
    await without(docId, "Checked payroll accuracy before every run");
    replies = [{ labels: [label("r0", "missing", null), ...baseLabels.slice(1)], cvSeniority: "senior" }];
    const done = await finish(runId);
    expect(done.score.total).toBeLessThan(scoreOf(baseLabels).total!);
    expect(done.fell).toEqual([{ ref: "r0", kind: "requirement", text: "Payroll accuracy" }]);
    // Asked again for the finished run: the same answer, and no second score.
    expect((await finish(runId)).fell).toEqual(done.fell);
    expect(scoreCalls()).toBe(1);
  });

  it("supplementary questions are asked about exactly what fell, marked as such, and only once", async () => {
    const { runId, docId } = await start(onBase(baseLabels));
    await without(docId, "Prepared the yearly audit files");
    replies = [{ labels: [...baseLabels.slice(0, 3), label("k:audit", "missing", null)], cvSeniority: "senior" }];
    expect((await finish(runId)).fell).toEqual([{ ref: "k:audit", kind: "keyword", text: "audit" }]);

    const worded = (row: string, name: string) =>
      ({ row, what: "work", text: `Have you worked with ${name}?`, skill: null, group: null, roleIds: [], hint: null, answeredBy: null, name: null });
    // The model also words a row it was never sent, about something that did not fall: that one is dropped.
    replies = [{ rows: [worded("q1", "audits"), worded("q2", "SAP")] }];
    const asked = await (await post(`/v1/tailor-runs/${runId}/gap-questions`, { supplement: true })).json() as { questions: TailorQuestion[] };
    expect(asked.questions).toHaveLength(1);
    expect(asked.questions[0]).toMatchObject({ gap: "k:audit", text: "Have you worked with audits?", skill: "audit", scope: "all", supplement: true });
    // The model was shown only what fell.
    const sent = JSON.parse((model.requests.at(-1) as { messages: { content: string }[] }).messages.at(-1)!.content) as { rows: { row: string; term?: string }[] };
    expect(sent.rows).toEqual([{ row: "q1", kind: "use", term: "audit" }]);
    expect((await repo().getRun(runId))!.questions).toHaveLength(1);

    const again = await (await post(`/v1/tailor-runs/${runId}/gap-questions`, { supplement: true })).json() as { questions: TailorQuestion[] };
    expect(again.questions).toEqual([]);
    expect(questionCalls()).toBe(1);
  });

  it("nothing fell: no supplementary question, and no model call for one", async () => {
    const { runId } = await start(onBase(baseLabels));
    replies = [{ labels: baseLabels, cvSeniority: "senior" }];
    expect((await finish(runId)).fell).toEqual([]);
    const asked = await (await post(`/v1/tailor-runs/${runId}/gap-questions`, { supplement: true })).json() as { questions: TailorQuestion[] };
    expect(asked.questions).toEqual([]);
    expect(questionCalls()).toBe(0);
  });
});

describe("every score reads the CV a recruiter gets", () => {
  it("the job page's score never quotes a note: a note asking about Jira does not meet the keyword Jira", async () => {
    const note = { id: "n1", question: "Have you used Jira?", answer: "Not yet.", via: ["type" as const], askedAt: "2026-12-01T10:00:00.000Z" };
    await cv.save({ ...base, experience: [{ ...newer, notes: [note] }, older] }, 1);
    const current = (await jobs.repoFor("user-a").get(jobId))!;
    await jobs.repoFor("user-a").patch(jobId, current.version, { ...job, keywords: [...job.keywords!, "Jira"] });
    replies = [{ labels: [...baseLabels, label("k:Jira", "met", "Have you used Jira?")], cvSeniority: "senior" }];
    expect((await post(`/v1/jobs/${jobId}/score`)).status).toBe(200);
    expect((await repo().getScore(jobId, "base"))!.labels.find((item) => item.ref === "k:Jira")).toMatchObject({ status: "missing", evidence: null });
    expect(JSON.stringify(model.requests)).not.toContain("Have you used Jira?");
  });
});
