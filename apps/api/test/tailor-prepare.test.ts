import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyCv, type CvContent, type JobExtraction, type TailorSection } from "@resumora/shared";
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
  keywords: ["payroll", "timesheets"],
};
// A Romanian CV for an English ad: the copy is English.
const newer = roleWith(["Am rulat salarizarea pentru 40 de angajați"], { company: "Northwind", title: "Specialist salarizare", description: "Salarizare." });
const older = roleWith(["Am verificat pontajele în fiecare săptămână"], { company: "Contoso", title: "Asistent salarizare", description: "Pontaje." });
const base: CvContent = { ...emptyCv("ro"), basics: { ...emptyCv("ro").basics, fullName: "Ana Pop", email: "ana@example.test", titles: ["Specialist salarizare"], summary: "Specialist în salarizare." },
  experience: [newer, older], technicalSkills: [{ id: "s1", name: "Excel" }] };

type Text = { path: string; text: string };
let replies: unknown[];
/** The fake translator's English for the two lines; any other text comes back with "EN " in front. */
const ENGLISH: Record<string, string> = {
  "Am rulat salarizarea pentru 40 de angajați": "Ran payroll for 40 employees",
  "Am verificat pontajele în fiecare săptămână": "Checked timesheets every week",
};
/** What the fake translator answers. */
let translation: (texts: Text[]) => Text[];
let model: ReturnType<typeof fakeModel>;
let jobs: ReturnType<typeof memoryJobs>;
let docs: MemoryTailorDocs;
let scores: MemoryTailorStore;
let cv: CvRepo;
let app: ReturnType<typeof createApp>;
let jobId: string;

const system = (request: Record<string, unknown>) => (request.messages as { content: string }[])[0]!.content;
const user = (request: Record<string, unknown>) => (request.messages as { content: string }[])[1]!.content;
const translator = () => fakeModel(() => {
  const request = model.requests.at(-1)!;
  if (!system(request).startsWith("You translate")) return replies.shift() ?? { results: [] };
  return { texts: translation((JSON.parse(user(request)) as { texts: Text[] }).texts) };
});

beforeEach(async () => {
  replies = [];
  translation = (texts) => texts.map(({ path, text }) => ({ path, text: ENGLISH[text] ?? `EN ${text}` }));
  model = translator();
  jobs = memoryJobs({ now: () => new Date("2026-12-02T10:00:00Z") });
  docs = memoryTailorDocs();
  scores = new Map();
  cv = memoryCvRepo();
  await cv.save(base, 0);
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
});

const post = (path: string, body: unknown = {}, token = "token-a") => app.request(path, {
  method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
});
const repo = () => memoryTailorRepo("user-a", scores, docs);
async function start(language = "en") {
  const started = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal", language })).json() as { run: { id: string }; tailoredCvId: string };
  return { runId: started.run.id, docId: started.tailoredCvId };
}
const prepare = (runId: string, token = "token-a") => post(`/v1/tailor-runs/${runId}/prepare`, {}, token);
const write = (runId: string, section: TailorSection, roleId?: string) => post(`/v1/tailor-runs/${runId}/steps/write`, { section, ...(roleId ? { roleId } : {}) });
const tailored = async (docId: string) => (await repo().readTailoredCv(docId))!;
const translations = () => model.logged.filter((call) => call.task === "tailor_translate").length;

describe("POST /v1/tailor-runs/:id/prepare", () => {
  it("translates the whole CV into the copy's language, as its content and as the person's own wording", async () => {
    const { runId, docId } = await start();
    expect((await tailored(docId)).content.locale).toBe("ro");
    const res = await prepare(runId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ translated: true, flagged: 0 });

    const doc = await tailored(docId);
    expect(doc.content.locale).toBe("en");
    expect(doc.content.basics.summary).toBe("EN Specialist în salarizare.");
    expect(doc.content.experience.map((role) => [role.id, role.title, role.bullets[0]!.text])).toEqual([
      [newer.id, "EN Specialist salarizare", "Ran payroll for 40 employees"],
      [older.id, "EN Asistent salarizare", "Checked timesheets every week"],
    ]);
    // Names, employers and the role descriptions that are not on the CV stay as they are.
    expect(doc.content.basics.fullName).toBe("Ana Pop");
    expect(doc.content.experience[0]).toMatchObject({ company: "Northwind", description: "Salarizare." });
    expect(doc.baseSnapshot).toEqual(doc.content);
    expect(docs.scoreStale.has(docId)).toBe(true);
    // The translator is told the ad's own terms, and never the person's name or contact details.
    const sent = user(model.requests.at(-1)!);
    expect(JSON.parse(sent)).toMatchObject({ language: "English", terms: ["payroll", "timesheets"] });
    expect(sent).not.toContain("Ana Pop");
    expect(sent).not.toContain("ana@example.test");
    // The Base CV is the person's: never written.
    expect((await cv.get()).content).toEqual(base);
  });

  it("asked again, translates nothing", async () => {
    const { runId, docId } = await start();
    await prepare(runId);
    const { version } = await tailored(docId);
    expect(await (await prepare(runId)).json()).toEqual({ translated: false, flagged: 0 });
    expect(translations()).toBe(1);
    expect((await tailored(docId)).version).toBe(version);
  });

  it("leaves a copy in the CV's own language alone, at no cost", async () => {
    const { runId, docId } = await start("ro");
    const before = await tailored(docId);
    expect(await (await prepare(runId)).json()).toEqual({ translated: false, flagged: 0 });
    expect(model.requests).toHaveLength(0);
    expect(await tailored(docId)).toEqual(before);
  });

  it("keeps the person's wording where a translation brings in a number, and uses the comma-below letters in Romanian", async () => {
    // The reverse pair: an English CV for a Romanian copy.
    const english: CvContent = { ...base, locale: "en", experience: [roleWith(["Ran payroll for 40 staff", "Checked timesheets"], { company: "Northwind", title: "Payroll Specialist" })] };
    await cv.save(english, 1);
    translation = (texts) => texts.map(({ path, text }) => ({ path, text: text === "Checked timesheets" ? "Am verificat 12 pontaje" : `Soluţii şi ${text}` }));
    const { runId, docId } = await start("ro");
    expect(await (await prepare(runId)).json()).toEqual({ translated: true, flagged: 1 });
    const doc = await tailored(docId);
    expect(doc.content.locale).toBe("ro");
    expect(doc.content.experience[0]!.bullets.map((bullet) => bullet.text)).toEqual(["Soluții și Ran payroll for 40 staff", "Checked timesheets"]);
  });

  it("changes nothing when the translation fails, and can be asked again", async () => {
    const { runId, docId } = await start();
    const before = await tailored(docId);
    model = fakeModel(() => ({}), 500);
    const res = await prepare(runId);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("ai_failed");
    expect(await tailored(docId)).toEqual(before);
    model = translator();
    expect(await (await prepare(runId)).json()).toEqual({ translated: true, flagged: 0 });
  });

  it("leaves a copy that already holds tailoring or edits as it is, when a few of its steps are tailored again", async () => {
    // Tailored before translation existed: the copy's own lines are in the Base CV's language.
    const { docId } = await start();
    const doc = await tailored(docId);
    const edited = structuredClone(doc.content);
    edited.experience[0]!.bullets[0]!.text = "Am rulat salarizarea lunară pentru 40 de angajați";
    expect(await repo().saveTailoredCv(docId, doc.version, { content: edited, review: {}, score: null })).toBe("ok");
    const before = await tailored(docId);

    const again = await post(`/v1/tailored/${docId}/retailor`, { sections: ["experience"] });
    expect(again.status).toBe(200);
    const { run } = await again.json() as { run: { id: string } };
    expect(await (await prepare(run.id)).json()).toEqual({ translated: false, flagged: 0 });
    expect(model.requests).toHaveLength(0);
    expect(await tailored(docId)).toEqual(before);
  });

  it("leaves a copy alone when a step has already proposed something on it", async () => {
    const { runId, docId } = await start();
    const doc = await tailored(docId);
    const review = { layout: { headline: { text: "Payroll Lead", inferred: false, reviewed: false } } };
    expect(await repo().saveTailoredCv(docId, doc.version, { content: doc.content, review, score: null })).toBe("ok");
    const before = await tailored(docId);
    expect(await (await prepare(runId)).json()).toEqual({ translated: false, flagged: 0 });
    expect(model.requests).toHaveLength(0);
    expect(await tailored(docId)).toEqual(before);
  });

  it("is not found for someone else's run", async () => {
    const { runId } = await start();
    expect((await prepare(runId, "token-b")).status).toBe(404);
    expect(model.requests).toHaveLength(0);
  });
});

describe("the steps of a translated copy", () => {
  const reword = (itemId: string, text: string) => ({ itemId, field: "text", text, inferred: false, reason: null, guesses: null });

  it("a role is written from its translated wording, with the notes of the person's own role", async () => {
    const { runId, docId } = await start();
    await cv.addJobNotes(older.id, [{ id: "n1", question: "Ai folosit SAP?", answer: "Da, zilnic", via: ["pick"], askedAt: "2026-12-02T10:00:00.000Z", jobId }]);
    await prepare(runId);
    replies = [{ proposals: [reword(older.bullets[0]!.id, "Checked payroll timesheets every week")] }, { results: [] }];
    const res = await write(runId, "experience", older.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ changed: 1, removed: 0 });

    const writer = model.requests.find((request) => system(request).includes("You tailor one section"))!;
    expect(user(writer)).toContain("Checked timesheets every week");
    expect(user(writer)).not.toContain("Am verificat pontajele");
    expect(user(writer)).toContain("Da, zilnic");
    const doc = await tailored(docId);
    expect(doc.content.locale).toBe("en");
    expect(doc.content.experience[1]!.bullets[0]!.text).toBe("Checked payroll timesheets every week");
    expect(doc.content.experience[1]!.title).toBe("EN Asistent salarizare");
    expect(doc.content.experience[0]!.bullets[0]!.text).toBe("Ran payroll for 40 employees");
    // The translation holds no notes of its own: they stay on the Base CV.
    expect(doc.baseSnapshot.experience[1]!.notes).toEqual([]);
  });

  it("a role written again goes back to its translated wording, not to the Base CV's language", async () => {
    const { runId, docId } = await start();
    await prepare(runId);
    replies = [{ proposals: [reword(newer.bullets[0]!.id, "Ran accurate payroll for 40 employees")] }, { results: [] }];
    expect(await (await write(runId, "experience", newer.id)).json()).toEqual({ changed: 1, removed: 0 });
    expect((await tailored(docId)).content.experience[0]!.bullets[0]!.text).toBe("Ran accurate payroll for 40 employees");
    replies = [{ proposals: [] }];
    expect(await (await write(runId, "experience", newer.id)).json()).toEqual({ changed: 0, removed: 0 });
    expect((await tailored(docId)).content.experience[0]!.bullets[0]!.text).toBe("Ran payroll for 40 employees");
  });

  it("starting again puts the copy and its snapshot back to the Base CV, and prepare translates again", async () => {
    const { runId, docId } = await start();
    await prepare(runId);
    const restarted = await (await post(`/v1/tailor-runs/${runId}/steering`, { tone: "neutral" })).json() as { run: { id: string } };
    const reset = await tailored(docId);
    expect([reset.content.locale, reset.baseSnapshot.locale]).toEqual(["ro", "ro"]);
    expect(reset.baseSnapshot.experience[0]!.bullets[0]!.text).toBe("Am rulat salarizarea pentru 40 de angajați");
    expect(await (await prepare(restarted.run.id)).json()).toEqual({ translated: true, flagged: 0 });
    expect(translations()).toBe(2);
    expect((await tailored(docId)).baseSnapshot.locale).toBe("en");
  });
});
