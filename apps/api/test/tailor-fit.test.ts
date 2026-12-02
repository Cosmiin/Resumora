import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyShorten, bulletIssues, emptyCv, hasCedilla, type CvContent, type JobExtraction, type ShortenStep, type TailoredCv } from "@resumora/shared";
import { createApp, type AppDeps } from "../src/app.ts";
import { memoryCvRepo } from "../src/cv/memory-repo.ts";
import type { CvRepo } from "../src/cv/repo.ts";
import { memoryJobs } from "../src/jobs/memory-repo.ts";
import { roleWith } from "../src/enrich/fake-model.ts";
import { fakeModel } from "../src/tailor/fake-model.ts";
import { memoryTailorDocs, memoryTailorRepo, type MemoryTailorDocs, type MemoryTailorStore } from "../src/tailor/memory-repo.ts";

const job: JobExtraction = {
  title: "Payroll Lead", company: "Beta", location: null, workMode: "remote", employmentType: "full_time",
  seniority: "mid", salary: null, isJobPosting: true, applyBy: null, benefits: [],
  summary: "We are looking for a payroll lead who will run the team and work with our clients.",
  requirements: [{ text: "Payroll accuracy", kind: "must", category: "skill" }], responsibilities: ["Run payroll"],
  keywords: ["SAP", "payroll", "audit"],
};
// Seven lines: the ad's keywords stand in lines 2, 4, 6 and 7; line 5 has a number, so it is the best of the rest.
const long = roleWith([
  "Answered questions from colleagues",
  "Ran monthly payroll in SAP for the whole company",
  "Kept the team calendar",
  "Prepared the yearly audit files",
  "Trained 3 new colleagues",
  "Checked payroll accuracy before every run",
  "Moved the payroll archive to SAP",
], { company: "Northwind", title: "Payroll Specialist", startDate: "2021-01", endDate: "", current: true });
const short = roleWith(["Checked timesheets every week"], { company: "Contoso", title: "Payroll Assistant", startDate: "2018-01", endDate: "2020-12" });
const base: CvContent = { ...emptyCv("en"), basics: { ...emptyCv("en").basics, fullName: "Ana Pop", email: "ana@example.test", titles: ["Payroll Specialist"] },
  experience: [long, short], technicalSkills: [{ id: "s1", name: "Excel" }] };
const kept = [1, 3, 5, 6].map((i) => long.bullets[i]!.id);

let replies: unknown[];
let model: ReturnType<typeof fakeModel>;
let jobs: ReturnType<typeof memoryJobs>;
let docs: MemoryTailorDocs;
let scores: MemoryTailorStore;
let cv: CvRepo;
let app: ReturnType<typeof createApp>;
let jobId: string;

async function setUp(content: CvContent) {
  replies = [];
  model = fakeModel(() => replies.shift() ?? { results: [] });
  jobs = memoryJobs({ now: () => new Date("2026-12-02T10:00:00Z") });
  docs = memoryTailorDocs();
  scores = new Map();
  cv = memoryCvRepo();
  await cv.save(content, 0);
  const deps: AppDeps = {
    appOrigin: "http://127.0.0.1:5173",
    verifyToken: async (token) => (token === "token-a" ? { id: "user-a", token } : token === "token-b" ? { id: "user-b", token } : null),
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
}
beforeEach(() => setUp(base));

const send = (method: string, path: string, body: unknown = {}, token = "token-a") => app.request(path, {
  method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
});
const post = (path: string, body: unknown = {}, token = "token-a") => send("POST", path, body, token);
const repo = () => memoryTailorRepo("user-a", scores, docs);
async function start() {
  const started = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal" })).json() as { run: { id: string }; tailoredCvId: string };
  return { runId: started.run.id, docId: started.tailoredCvId };
}
const tailored = async (docId: string) => (await repo().readTailoredCv(docId))!;
const lineIds = (content: CvContent, roleId: string) => content.experience.find((role) => role.id === roleId)!.bullets.map((bullet) => bullet.id);
const scoreReply = () => ({
  labels: [
    { ref: "r0", kind: "requirement", status: "met", evidence: "payroll accuracy", inferred: false },
    { ref: "k:SAP", kind: "keyword", status: "met", evidence: "SAP", inferred: false },
    { ref: "k:payroll", kind: "keyword", status: "met", evidence: "payroll", inferred: false },
    { ref: "k:audit", kind: "keyword", status: "met", evidence: "audit", inferred: false },
  ],
  cvSeniority: "mid",
});
type Fit = { cv: TailoredCv; steps: ShortenStep[] };
const fit = async (docId: string, body: { version: number; apply?: number }, token = "token-a") => post(`/v1/tailored/${docId}/fit`, body, token);

describe("finishing a run settles the tailored CV before it is scored", () => {
  it("leaves a role of seven lines with its four most relevant, in the person's order", async () => {
    const { runId, docId } = await start();
    replies = [scoreReply()];
    expect((await post(`/v1/tailor-runs/${runId}/finish`)).status).toBe(200);

    const doc = await tailored(docId);
    expect(lineIds(doc.content, long.id)).toEqual(kept);
    expect(lineIds(doc.content, short.id)).toEqual([short.bullets[0]!.id]);
    expect(bulletIssues(doc.content)).toEqual([]);
    // The score reads the CV as it goes out: a line left out is not in what the model was sent.
    const scored = JSON.stringify(model.requests.at(-1));
    expect(scored).toContain("Prepared the yearly audit files");
    expect(scored).not.toContain("Kept the team calendar");
    // The person's own role keeps every line: only this job's copy is shortened.
    expect(doc.baseSnapshot.experience[0]!.bullets).toHaveLength(7);
    expect((await cv.get()).content.experience[0]!.bullets).toHaveLength(7);
    expect(docs.scoreStale.has(docId)).toBe(false);
  });

  it("finishing again changes nothing and scores nothing", async () => {
    const { runId, docId } = await start();
    replies = [scoreReply()];
    await post(`/v1/tailor-runs/${runId}/finish`);
    const { version } = await tailored(docId);
    const calls = model.requests.length;
    expect((await post(`/v1/tailor-runs/${runId}/finish`)).status).toBe(200);
    expect((await tailored(docId)).version).toBe(version);
    expect(model.requests).toHaveLength(calls);
  });
});

describe("POST /v1/tailored/:id/fit", () => {
  it("settles the CV and returns, in order, what the 2-page fit may still leave out", async () => {
    const { docId } = await start();
    const before = await tailored(docId);
    const res = await fit(docId, { version: before.version });
    expect(res.status).toBe(200);
    const body = await res.json() as Fit;

    expect(lineIds(body.cv.content, long.id)).toEqual(kept);
    expect(body.cv.version).toBe(before.version + 1);
    expect((await tailored(docId)).content).toEqual(body.cv.content);
    expect(docs.scoreStale.has(docId)).toBe(true);
    // Three lines of the long role can still go (it keeps one); the role with a single line is never emptied.
    const lines = body.steps.filter((step) => step.kind === "line");
    expect(lines).toHaveLength(3);
    expect(lines.every((step) => step.kind === "line" && step.roleId === long.id)).toBe(true);
    // No model call: the order comes from the job's keywords and requirements, in code.
    expect(model.requests).toHaveLength(0);
  });

  it("asked again for a CV already settled, saves nothing and returns the same steps", async () => {
    const { docId } = await start();
    const first = await (await fit(docId, { version: (await tailored(docId)).version })).json() as Fit;
    const again = await (await fit(docId, { version: first.cv.version })).json() as Fit;
    expect(again.cv.version).toBe(first.cv.version);
    expect(again.steps).toEqual(first.steps);
  });

  it("with `apply`, leaves out exactly the first steps of that list", async () => {
    const { docId } = await start();
    const first = await (await fit(docId, { version: (await tailored(docId)).version })).json() as Fit;
    const res = await fit(docId, { version: first.cv.version, apply: 2 });
    expect(res.status).toBe(200);
    const body = await res.json() as Fit;
    expect(body.cv.content).toEqual(applyShorten(first.cv.content, first.steps.slice(0, 2)));
    expect(lineIds(body.cv.content, long.id)).toHaveLength(2);
    expect(body.steps).toEqual(first.steps);
    // More steps than there are: everything the list holds is applied, and every role still has a line.
    const all = await (await fit(docId, { version: body.cv.version, apply: 50 })).json() as Fit;
    expect(all.cv.content.experience.map((role) => role.bullets.length)).toEqual([1, 1]);
  });

  it("gives a Romanian CV its comma-below letters", async () => {
    const role = roleWith(["Am condus o echipă de 5 ingineri şi am redus costurile", "Am pregătit soluţii pentru clienţi"], { company: "Şişecam", title: "Inginer şef" });
    await setUp({ ...base, locale: "ro", experience: [role], basics: { ...base.basics, summary: "Specialist în achiziţii." } });
    const { docId } = await start();
    const body = await (await fit(docId, { version: (await tailored(docId)).version })).json() as Fit;
    const prose = [body.cv.content.basics.summary, body.cv.content.experience[0]!.title, ...body.cv.content.experience[0]!.bullets.map((bullet) => bullet.text)];
    expect(prose.some(hasCedilla)).toBe(false);
    expect(prose[0]).toBe("Specialist în achiziții.");
    // An employer's name is left as it is written.
    expect(body.cv.content.experience[0]!.company).toBe("Şişecam");
  });

  it("also when the copy is Romanian but its content still carries the English CV's locale", async () => {
    const started = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal", language: "ro" })).json() as { tailoredCvId: string };
    const doc = await tailored(started.tailoredCvId);
    expect([doc.language, doc.content.locale]).toEqual(["ro", "en"]);
    // A line as the writer returned it, in Romanian with the old letters.
    const content = { ...doc.content, experience: doc.content.experience.map((role) => (role.id === short.id
      ? { ...role, bullets: [{ ...role.bullets[0]!, text: "Am verificat pontajele în fiecare săptămână şi am pregătit situaţii" }] } : role)) };
    await repo().saveTailoredCv(doc.id, doc.version, { content, review: {}, score: null });
    const body = await (await fit(doc.id, { version: doc.version + 1 })).json() as Fit;
    expect(body.cv.content.experience[1]!.bullets[0]!.text).toBe("Am verificat pontajele în fiecare săptămână și am pregătit situații");
  });

  it("refuses an older version, and is not found for someone else", async () => {
    const { docId } = await start();
    const { version } = await tailored(docId);
    const stale = await fit(docId, { version: version + 1 });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: { code: string } }).error.code).toBe("version_conflict");
    expect((await fit(docId, { version }, "token-b")).status).toBe(404);
    expect((await fit(docId, {} as { version: number })).status).toBe(400);
  });
});

describe("saving a tailored CV from the editor", () => {
  const save = (docId: string, content: CvContent, expectedVersion: number) => send("PUT", `/v1/tailored/${docId}`, { content, expectedVersion });
  const withLines = (content: CvContent, roleId: string, change: (lines: CvContent["experience"][number]["bullets"]) => CvContent["experience"][number]["bullets"]): CvContent =>
    ({ ...content, experience: content.experience.map((role) => (role.id === roleId ? { ...role, bullets: change(role.bullets) } : role)) });
  const line = (text: string) => ({ id: crypto.randomUUID(), text });

  it("refuses a role that grows past four lines", async () => {
    const { docId } = await start();
    const settled = (await (await fit(docId, { version: (await tailored(docId)).version })).json() as Fit).cv;
    const res = await save(docId, withLines(settled.content, long.id, (lines) => [...lines, line("One more line")]), settled.version);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("too_many_lines");
    expect((await tailored(docId)).version).toBe(settled.version);
    // An empty line being typed does not count yet, and a fourth line in a shorter role is fine.
    expect((await save(docId, withLines(settled.content, long.id, (lines) => [...lines, line("")]), settled.version)).status).toBe(200);
    const next = await tailored(docId);
    expect((await save(docId, withLines(next.content, short.id, (lines) => [...lines, line("a"), line("b"), line("c")]), next.version)).status).toBe(200);
  });

  it("still saves a CV from before the rule as it is, or shorter, but not longer", async () => {
    const { docId } = await start();
    const doc = await tailored(docId);
    expect(doc.content.experience[0]!.bullets).toHaveLength(7);
    const reworded = withLines(doc.content, long.id, (lines) => lines.map((entry, i) => (i === 0 ? { ...entry, text: "Answered payroll questions" } : entry)));
    expect((await save(docId, reworded, doc.version)).status).toBe(200);
    const shorter = withLines(reworded, long.id, (lines) => lines.slice(0, 6));
    expect((await save(docId, shorter, doc.version + 1)).status).toBe(200);
    const longer = withLines(shorter, long.id, (lines) => [...lines, line("Back to seven")]);
    expect((await save(docId, longer, doc.version + 2)).status).toBe(400);
  });

  it("refuses a new role with more than four lines", async () => {
    const { docId } = await start();
    const doc = await tailored(docId);
    const added = roleWith(["1", "2", "3", "4", "5"], { company: "New", title: "Role" });
    expect((await save(docId, { ...doc.content, volunteering: [added] }, doc.version)).status).toBe(400);
  });
});
