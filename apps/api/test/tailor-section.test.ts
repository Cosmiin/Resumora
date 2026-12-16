import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyCv, type CvContent, type JobExtraction, type MatchLabel, type MatchScore, type Proposal, type TailorQuestion, type TailorSection } from "@resumora/shared";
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
};
const role = roleWith(["Ran payroll for 40 staff"]);
const bullet = role.bullets[0]!;
const base: CvContent = { ...emptyCv("en"), basics: { ...emptyCv("en").basics, fullName: "Ana Pop", email: "ana@example.test" },
  experience: [role], technicalSkills: [{ id: "s1", name: "Excel" }] };

type ModelProposal = Omit<Proposal, "flags">;
let replies: unknown[];
let model: ReturnType<typeof fakeModel>;
let jobs: ReturnType<typeof memoryJobs>;
let docs: MemoryTailorDocs;
let scores: MemoryTailorStore;
let cv: CvRepo;
let app: ReturnType<typeof createApp>;
let jobId: string;
let log: ReturnType<typeof vi.fn<(entry: Record<string, unknown>) => void>>;

beforeEach(async () => {
  replies = [];
  model = fakeModel(() => replies.shift() ?? { results: [] });
  jobs = memoryJobs({ now: () => new Date("2026-11-08T10:00:00Z") });
  docs = memoryTailorDocs();
  scores = new Map();
  cv = memoryCvRepo();
  await cv.save(base, 0);
  log = vi.fn<(entry: Record<string, unknown>) => void>();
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
    log,
  };
  app = createApp(deps);
  jobId = crypto.randomUUID();
  await jobs.repoFor("user-a").create({ id: jobId, source: "link", url: "https://example.test/j", urlNormalized: "j", rawText: "x", jsonLd: null });
  await jobs.admin.finish(jobId, job);
});

const post = (path: string, body: unknown = {}) => app.request(path, {
  method: "POST", headers: { authorization: "Bearer token-a", "content-type": "application/json" }, body: JSON.stringify(body),
});
/** Starts a run, moves it to `current` (as accepting the earlier sections would), then runs `section`. */
async function runSection(section = "experience", current: TailorSection = section as TailorSection) {
  const start = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal", instruction: "Keep it short" })).json() as { run: { id: string } };
  await memoryTailorRepo("user-a", new Map(), docs).updateRun(start.run.id, { currentSection: current });
  const res = await post(`/v1/tailor-runs/${start.run.id}/sections/${section}/run`, await roleOf(start.run.id));
  return { res, runId: start.run.id };
}
/** The run's current role, which the web sends with every Experience step. */
const roleOf = async (runId: string) => ({ roleId: (await memoryTailorRepo("user-a", new Map(), docs).getRun(runId))!.currentRoleId });
// The real (strict) model always returns every field: reason is null when unused.
const proposals = (...items: ModelProposal[]) => ({ proposals: items.map((item) => ({ reason: null, guesses: null, ...item })) });
const reword = (text: string, over: Partial<ModelProposal> = {}): ModelProposal =>
  ({ itemId: bullet.id, field: "text", text, inferred: false, ...over });
/** The first model request's user message, as the section step sent it. */
const sentMessage = () => JSON.parse(String((model.requests[0]!.messages as { content: string }[])[1]!.content));
const label = (ref: string, status: MatchLabel["status"] = "missing", inferred = false): MatchLabel =>
  ({ ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status, evidence: null, inferred });
/** Stores the job's Base score, as the job page does before tailoring starts. */
const baseScore = (labels: MatchLabel[]) => memoryTailorRepo("user-a", scores).saveScore(jobId, "base", null,
  { policy: "match/1", total: 70, band: "strong", parts: { requirements: null, keywords: null, seniority: null, langEdu: null }, capped: false,
    requirementTexts: job.requirements.map((r) => r.text), labels } satisfies MatchScore);

describe("section pass", () => {
  it.each(["experience", "summary"] as const)("scopes %s evidence and answers to the permitted roles", async (section) => {
    const roleA = roleWith(["Built reports on Kubernetes"], { company: "Northwind Traders", title: "Reporting Lead" });
    const roleB = roleWith(["Ran payroll"], { company: "Contoso Labs", description: "Handled monthly payroll",
      notes: [{ id: "note-b", question: "What else?", answer: "Checked tax codes", via: ["type"], askedAt: "2026-11-10T10:00:00Z" }],
      facts: { items: ["Filed returns"], fromNotes: "note-b", updatedAt: "2026-11-10T10:00:00Z" },
    });
    const project = { ...roleWith(["Built a scheduling app"], { company: "Fabrikam", title: "Scheduler" }), url: "" };
    const volunteer = roleWith(["Taught budgeting"], { company: "Woodgrove", title: "Mentor" });
    await cv.save({ ...base, experience: [roleA, roleB], projects: [project], volunteering: [volunteer] }, 1);
    const start = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal", focusRoleIds: [roleA.id] })).json() as { run: { id: string } };
    const questions: TailorQuestion[] = [
      { id: "q-a", roleId: roleA.id, text: "What reports?", section: "experience", kind: "options", options: [], reason: "Gap" },
      { id: "q-b", roleId: roleB.id, text: "What checks?", section: "experience", kind: "options", options: [], reason: "Gap" },
      { id: "q-all", roleId: null, text: "Which skills?", section: "skills", kind: "skill", options: [], reason: "Gap" },
      { id: "q-flag", roleId: roleB.id, text: "Unsupported claim?", section: "experience", kind: "flag", options: [], reason: "Flag" },
    ];
    await memoryTailorRepo("user-a", new Map(), docs).updateRun(start.run.id, {
      currentSection: section, currentRoleId: section === "experience" ? roleB.id : null, questions,
      answers: questions.map((q, i) => ({ questionId: q.id, value: ["Client reports", "Reconciled totals", "Excel formulas", "Invented outcome"][i]!, via: "typed" })),
    });
    const proposal = reword("Ran payroll on Kubernetes", { itemId: section === "experience" ? roleB.bullets[0]!.id : "summary", field: section === "experience" ? "text" : "summary" });
    replies = [proposals(proposal), { results: [] }, proposals(proposal), { results: [] }];
    const res = await post(`/v1/tailor-runs/${start.run.id}/sections/${section}/run`, { roleId: roleB.id });
    expect(res.status).toBe(200);
    const sent = JSON.parse(String((model.requests[0]!.messages as { content: string }[])[1]!.content));
    const verified = JSON.parse(String((model.requests[1]!.messages as { content: string }[])[1]!.content));
    const ownAnswer = { question: "What checks?", answer: "Reconciled totals" };
    expect(verified.sources).toEqual(expect.arrayContaining(["Contoso Labs", "Ran payroll", "Checked tax codes", "Filed returns", ownAnswer.answer]));
    // A role's description is not on the CV, so it is no evidence either.
    expect(verified.sources).not.toContain("Handled monthly payroll");
    expect(JSON.stringify(sent)).not.toContain("Invented outcome");
    expect(verified.sources).not.toContain("Invented outcome");
    if (section === "experience") {
      expect(sent.items).toEqual({ edit: [expect.objectContaining({ id: roleB.id })] });
      expect(sent.answers).toEqual([ownAnswer]);
      for (const other of [roleA.company, roleA.title, roleA.bullets[0]!.text, project.company, volunteer.company, "Client reports", "Excel formulas"]) {
        expect(JSON.stringify(sent)).not.toContain(other);
        expect(verified.sources).not.toContain(other);
      }
      expect(sent.steering).not.toMatch(/lean/i);
      const retry = JSON.parse(String((model.requests[2]!.messages as { content: string }[])[1]!.content));
      expect(retry.fix.proposals[0].flags).toContainEqual({ rule: "tool", detail: "Kubernetes" });
      expect(await res.json()).toMatchObject({ proposals: [], removed: 1 });
      expect(model.logged.map((call) => call.task)).toEqual(["tailor_section", "tailor_verify", "tailor_section", "tailor_verify"]);
    } else {
      expect(sent.items.context.roles.map((item: { id: string }) => item.id)).toEqual([roleA.id, roleB.id]);
      expect(sent.answers).toEqual([{ question: "What reports?", answer: "Client reports" }, ownAnswer, { question: "Which skills?", answer: "Excel formulas" }]);
      expect(verified.sources).toContain(roleA.bullets[0]!.text);
      expect(await res.json()).toMatchObject({ proposals: [expect.objectContaining({ text: proposal.text, flags: [] })], removed: 0 });
    }
  });

  it("uses the strong tier, retries a flagged proposal once, then drops it: no flag question, counted in removed", async () => {
    replies = [proposals(reword("Cut payroll errors by 30% for 40 staff")), { results: [] },
      proposals(reword("Cut payroll errors by 30% for 40 staff")), { results: [] }];
    const { res, runId } = await runSection();
    expect(res.status).toBe(200);
    const body = await res.json() as { proposals: Proposal[]; questions: TailorQuestion[]; removed: number };
    expect(model.logged.map((call) => call.task)).toEqual(["tailor_section", "tailor_verify", "tailor_section", "tailor_verify"]);
    expect(JSON.stringify(model.requests[0])).toContain("Keep it short");
    expect(JSON.stringify(model.requests[0])).not.toContain("Ana Pop");
    expect(JSON.stringify(model.requests[0])).not.toContain("ana@example.test");
    expect(JSON.stringify(model.requests[2])).toContain("30");
    expect(body).toEqual({ proposals: [], questions: [], removed: 1 });
    const run = await memoryTailorRepo("user-a", new Map(), docs).getRun(runId);
    expect(run).toMatchObject({ status: "waiting_user", currentSection: "experience", proposals: [] });
    expect(run?.questions ?? []).toEqual([]);
    replies = [{ questions: Array.from({ length: 8 }, (_, i) => ({ roleId: null, bulletId: null, skill: null, text: `Q${i}?`, kind: "options", options: ["Yes"], reason: "Gap", gap: "r0" })) }];
    const asked = await (await post(`/v1/tailor-runs/${runId}/sections/skills/questions`)).json() as { questions: unknown[] };
    expect(asked.questions).toHaveLength(5);
  });

  it("keeps a proposal that passes on retry and drops unknown item ids (Review focus 5)", async () => {
    replies = [proposals(reword("Ran payroll on Kubernetes for 40 staff"), reword("Invented", { itemId: "ghost" })), { results: [] },
      proposals(reword("Ran accurate payroll for 40 staff")), { results: [] }];
    const body = await (await runSection()).res.json() as { proposals: Proposal[]; questions: TailorQuestion[] };
    expect(body.proposals).toEqual([{ itemId: bullet.id, field: "text", text: "Ran accurate payroll for 40 staff", inferred: false, flags: [] }]);
    expect(body.questions).toEqual([]);
  });

  it("keeps the model's order after a retry", async () => {
    const two = roleWith(["Ran payroll for 40 staff", "Filed taxes"]);
    await cv.save({ ...base, experience: [two] }, 1);
    const [first, second] = two.bullets;
    replies = [proposals(reword("Ran payroll on Kubernetes", { itemId: first!.id }), reword("Filed taxes on time", { itemId: second!.id })),
      { results: [] }, proposals(reword("Ran payroll for 40 staff monthly", { itemId: first!.id })), { results: [] }];
    const body = await (await runSection()).res.json() as { proposals: Proposal[] };
    expect(body.proposals.map((p) => p.itemId)).toEqual([first!.id, second!.id]);
  });

  it("does not retry when nothing is flagged, and an unknown id alone gives no proposals", async () => {
    replies = [proposals(reword("Invented", { itemId: "ghost" })), { results: [] }];
    const body = await (await runSection()).res.json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([]);
    expect(model.requests).toHaveLength(1);
  });

  it("drops a new outcome claim found by the verifier", async () => {
    replies = [proposals(reword("Ran payroll for 40 staff and won the team award")),
      { results: [{ itemId: bullet.id, claims: ["won the team award"] }] },
      proposals(reword("Ran payroll for 40 staff and won the team award")),
      { results: [{ itemId: bullet.id, claims: ["won the team award"] }] }];
    const body = await (await runSection()).res.json() as { proposals: Proposal[]; removed: number };
    expect(body).toMatchObject({ proposals: [], removed: 1 });
  });

  it("a summary still flagged after its retry loses only the flagged sentence, and the rest is checked once more (30 Nov: the summary never changed)", async () => {
    const text = "Payroll specialist for 40 staff. Led AI-enabled payroll workflows in high-growth teams.";
    const claim = "Led AI-enabled payroll workflows in high-growth teams.";
    const summary = { itemId: "summary", field: "summary", text, inferred: false };
    replies = [proposals(summary), { results: [{ itemId: "summary", claims: [claim] }] },
      proposals(summary), { results: [{ itemId: "summary", claims: [claim] }] }, { results: [] }];
    const body = await (await runSection("summary")).res.json() as { proposals: Proposal[]; removed: number };
    expect(body.proposals).toEqual([{ itemId: "summary", field: "summary", text: "Payroll specialist for 40 staff.", inferred: false, flags: [] }]);
    expect(model.logged.map((call) => call.task)).toEqual(["tailor_section", "tailor_verify", "tailor_section", "tailor_verify", "tailor_verify"]);
  });

  it("a claim the verifier names that the proposal doesn't hold (it is in the Base wording) flags nothing", async () => {
    await cv.save({ ...base, basics: { ...base.basics, summary: "Expert with a proven track record of measurable business impact." } }, 1);
    const summary = { itemId: "summary", field: "summary", text: "Payroll specialist for 40 staff.", inferred: false };
    replies = [proposals(summary), { results: [{ itemId: "summary", claims: ["Proven track record", "measurable business impact"] }] }];
    const body = await (await runSection("summary")).res.json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([{ ...summary, flags: [] }]);
    expect(model.logged.map((call) => call.task)).toEqual(["tailor_section", "tailor_verify"]);
  });

  it("a summary whose cut sentence leaves nothing, or whose rest is flagged again, keeps the Base summary", async () => {
    const claim = "Led AI-enabled payroll workflows in high-growth teams.";
    const alone = { itemId: "summary", field: "summary", text: claim, inferred: false };
    replies = [proposals(alone), { results: [{ itemId: "summary", claims: [claim] }] }, proposals(alone), { results: [{ itemId: "summary", claims: [claim] }] }];
    expect((await (await runSection("summary")).res.json() as { proposals: Proposal[] }).proposals).toEqual([]);
  });

  it("keeps a backed inferred new skill and rejects the layout section here", async () => {
    replies = [proposals({ itemId: "new-skill", field: "name", text: "Payroll", inferred: true, reason: "Shown in: Payroll Specialist · Acme Payroll" } as ModelProposal,
      { itemId: "s1", field: "name", text: "Microsoft Excel", inferred: false, reason: null, guesses: null } as unknown as ModelProposal)];
    const body = await (await runSection("skills")).res.json() as { proposals: Proposal[] };
    expect(body.proposals.map((p) => [p.itemId, p.text, p.flags])).toEqual([["new-skill", "Payroll", []], ["s1", "Microsoft Excel", []]]);
    expect(JSON.stringify(model.requests[0])).toContain("Ran payroll for 40 staff");
    // The layout step has its own pass (Task 15) and runs only once it is the current section.
    expect((await runSection("layout", "experience")).res.status).toBe(409);
  });

  it("keeps a short reason on suggested new skills only, and asks for short skill names", async () => {
    replies = [proposals({ itemId: "new-skill", field: "name", text: "Payroll", inferred: true, reason: "Shown in: Payroll Officer · Acme" } as ModelProposal,
      { itemId: "s1", field: "name", text: "Microsoft Excel", inferred: false, reason: "Reworded to the job's words" } as ModelProposal)];
    const body = await (await runSection("skills")).res.json() as { proposals: Proposal[] };
    expect(body.proposals[0]).toMatchObject({ itemId: "new-skill", reason: "Shown in: Payroll Officer · Acme" });
    expect(body.proposals[1]).not.toHaveProperty("reason");
    const system = JSON.stringify(model.requests[0]);
    expect(system).toContain("a noun of 1 to 3 words");
    expect(system).toContain("reason");
    expect(system).not.toContain("\"default\"");
  });

  it("keeps a new skill's group as its field, and sends a field that names no group to technical", async () => {
    replies = [proposals({ itemId: "new-skill", field: "professionalSkills", text: "Payroll", inferred: true, reason: "Shown in: Payroll Officer · Acme" } as ModelProposal,
      { itemId: "new-skill", field: "skill", text: "Payroll runs", inferred: true, reason: "Shown in: Payroll Officer · Acme" } as ModelProposal)];
    const body = await (await runSection("skills")).res.json() as { proposals: Proposal[] };
    expect(body.proposals.map((p) => [p.text, p.field])).toEqual([["Payroll", "professionalSkills"], ["Payroll runs", "technicalSkills"]]);
  });

  it("refuses a section that isn't the current step, and a finished run, without calling the model", async () => {
    expect((await runSection("summary", "experience")).res.status).toBe(409);
    const { runId } = await runSection("experience", "skills");
    const repo = memoryTailorRepo("user-a", new Map(), docs);
    expect((await repo.getRun(runId))!.currentSection).toBe("skills");
    await repo.updateRun(runId, { status: "done", currentSection: null });
    expect((await post(`/v1/tailor-runs/${runId}/sections/experience/run`)).status).toBe(409);
    expect((await repo.getRun(runId))!.status).toBe("done");
    expect(model.requests).toHaveLength(0);
  });

  it("gives the summary the roles as context", async () => {
    replies = [proposals({ itemId: "summary", field: "summary", text: "Payroll specialist for 40 staff", inferred: false })];
    const body = await (await runSection("summary")).res.json() as { proposals: Proposal[] };
    expect(body.proposals[0]?.flags).toEqual([]);
    expect(JSON.stringify(model.requests[0])).toContain("Ran payroll for 40 staff");
  });

  it("keeps the summary's guesses that are exact spans of its text, each with its reason; the guesses carry the inference", async () => {
    const text = "Payroll lead who works across borders and runs payroll for 40 staff.";
    replies = [proposals({ itemId: "summary", field: "summary", text, inferred: true, guesses: [
      { text: "works across borders", reason: "From your roles in Hamburg and Bucharest." },
      { text: "speaks German", reason: "Not in the text." },
      { text: "across borders and", reason: "Overlaps the first guess." },
    ] }), { results: [] }];
    const body = await (await runSection("summary")).res.json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([{ itemId: "summary", field: "summary", text, inferred: false, flags: [],
      guesses: [{ text: "works across borders", reason: "From your roles in Hamburg and Bucharest." }] }]);
    expect(String((model.requests[0]!.messages as Array<{ content: string }>)[0]!.content)).toContain("guesses");
  });

  it("never treats digits inside item ids as known numbers", async () => {
    const id = "00000000-0000-4000-8000-000000000030";
    await cv.save({ ...base, experience: [{ ...role, bullets: [{ id, text: "Ran payroll for 40 staff" }]}] }, 1);
    replies = [proposals(reword("Cut payroll errors by 30% for 40 staff", { itemId: id })), { results: [] },
      proposals(reword("Cut payroll errors by 30% for 40 staff", { itemId: id })), { results: [] }];
    const body = await (await runSection()).res.json() as { proposals: Proposal[]; removed: number };
    expect(body).toMatchObject({ proposals: [], removed: 1 });
  });

  it("keeps a summary rewrite the model returned under field \"text\" (the item has one editable field)", async () => {
    replies = [proposals({ itemId: "summary", field: "text", text: "Payroll specialist for 40 staff", inferred: false }), { results: [] }];
    const body = await (await runSection("summary")).res.json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([{ itemId: "summary", field: "summary", text: "Payroll specialist for 40 staff", inferred: false, flags: [] }]);
    expect(model.logged.map((call) => call.task)).toEqual(["tailor_section", "tailor_verify"]);
    expect(log).not.toHaveBeenCalled();
  });

  it("maps a bullet's other field name to its text, drops a role-level bullets blob, and logs the drop without CV text", async () => {
    replies = [proposals(
      reword("Ran accurate payroll for 40 staff", { field: "bullet" }),
      { itemId: role.id, field: "bullets", text: "Ran payroll for 40 staff; filed taxes", inferred: false },
    ), { results: [] }];
    const body = await (await runSection()).res.json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([{ itemId: bullet.id, field: "text", text: "Ran accurate payroll for 40 staff", inferred: false, flags: [] }]);
    expect(log).toHaveBeenCalledWith({ msg: "tailor proposals dropped", section: "experience", count: 1, dropped: [{ itemId: role.id, field: "bullets" }] });
    expect(JSON.stringify(log.mock.calls)).not.toContain("filed taxes");
  });

  it("tells the model the exact item ids and fields it may edit", async () => {
    replies = [proposals()];
    await runSection();
    const system = JSON.stringify(model.requests[0]);
    expect(system).toContain("itemId = the bullet's id, field \\\"text\\\"");
    expect(system).toContain("A role has no description: never return one.");
  });

  it("drops a proposal adding a tool no source mentions", async () => {
    const powerBi = reword("Ran payroll reporting for 40 staff in Power BI");
    replies = [proposals(powerBi), { results: [] }, proposals(powerBi), { results: [] }];
    const body = await (await runSection()).res.json() as { proposals: Proposal[]; removed: number };
    expect(body).toMatchObject({ proposals: [], removed: 1 });
  });

  it("writes nothing unconfirmed into a role: a line marked as a guess is dropped and logged without CV text", async () => {
    const guesses = [
      reword("Led payroll for 40 staff", { inferred: true }),
      reword("Led payroll for 40 staff", { inferred: true, reason: "Ran payroll for 40 staff" }),
      reword("Led payroll for 40 staff", { inferred: true, reason: "Ran payroll for 40 staff",
        guesses: [{ text: "Led payroll", reason: "Your line says you ran payroll; it does not say you led it." }] }),
    ];
    for (const guess of guesses) {
      log.mockClear();
      await cv.save({ ...base, experience: [{ ...role, bullets: [bullet, { id: "b-plain", text: "Checked payroll runs" }] }] }, (await cv.get()).version);
      replies = [proposals(guess, { ...reword("Checked payroll runs for 40 staff"), itemId: "b-plain" })];
      const body = await (await runSection()).res.json() as { proposals: Proposal[]; removed: number };
      // The line keeps its Base wording; the plain rewording beside it stays; a dropped guess is no failed check.
      expect(body.proposals.map((p) => p.itemId)).toEqual(["b-plain"]);
      expect(body.removed).toBe(0);
      expect(log).toHaveBeenCalledWith({ msg: "tailor guesses dropped", section: "experience", count: 1, items: [bullet.id] });
      expect(JSON.stringify(log.mock.calls)).not.toContain("Led payroll");
    }
  });

  it("a phrase the person already confirmed is no guess: the line is a plain rewording; any other guessed phrase drops it", async () => {
    const note = (answer: string) => ({ id: "n1", question: "Did you use knowledge management systems?", answer, via: ["pick" as const], askedAt: "2026-11-10T10:00:00Z" });
    const line = "Ran payroll for 40 staff and kept knowledge management systems up to date for lifecycle events";
    const kms = { text: "knowledge management systems", reason: "You confirmed experience with knowledge management systems." };
    const events = { text: "lifecycle events", reason: "The job asks for it." };
    await cv.save({ ...base, experience: [{ ...role, notes: [note("Yes, in Confluence")] }] }, 1);

    replies = [proposals(reword(line, { inferred: true, reason: "From your answer", guesses: [kms, events] }))];
    let body = await (await runSection()).res.json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([]);

    replies = [proposals(reword(line.replace(" for lifecycle events", ""), { inferred: true, reason: "From your answer", guesses: [kms] })), { results: [] }];
    body = await (await runSection()).res.json() as { proposals: Proposal[] };
    expect(body.proposals[0]).toMatchObject({ inferred: false });
    expect(body.proposals[0]!.inferredParts).toBeUndefined();
    expect(body.proposals[0]!.reason).toBeUndefined();

    // A guess the model lists but the line does not hold word for word can't be checked: the line is dropped too.
    replies = [proposals(reword(line.replace(" for lifecycle events", ""), { inferred: true, reason: "From your answer",
      guesses: [kms, { text: "kept everything current", reason: "Reworded from the line." }] }))];
    body = await (await runSection()).res.json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([]);

    // A "No" confirms nothing.
    await cv.save({ ...base, experience: [{ ...role, notes: [note("No")] }] }, 2);
    replies = [proposals(reword(line.replace(" for lifecycle events", ""), { inferred: true, reason: "From your answer", guesses: [kms] }))];
    body = await (await runSection()).res.json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([]);
  });

  it("an answer confirms a guessed phrase whatever the verb form", async () => {
    const start = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal" })).json() as { run: { id: string } };
    const question: TailorQuestion = { id: "q-sop", roleId: role.id, section: "experience", kind: "confirm_inferred", options: [], reason: "Gap",
      text: "Did you also maintain the standard operating procedures for payroll?" };
    await memoryTailorRepo("user-a", scores, docs).updateRun(start.run.id, { questions: [question], answers: [{ questionId: "q-sop", value: "Yes", via: "option" }] });
    const line = "Ran payroll for 40 staff and maintained standard operating procedures";
    replies = [proposals(reword(line, { inferred: true, reason: "From your answer",
      guesses: [{ text: "maintained standard operating procedures", reason: "You said you maintained them." }] })), { results: [] }];
    const body = await (await post(`/v1/tailor-runs/${start.run.id}/sections/experience/run`, { roleId: role.id })).json() as { proposals: Proposal[] };
    expect(body.proposals).toEqual([{ itemId: bullet.id, field: "text", text: line, inferred: false, flags: [] }]);
  });

  it("tells a role step that nothing is inferred there, and leaves the summary its guesses", async () => {
    replies = [proposals()];
    await runSection();
    expect(JSON.stringify(model.requests[0])).toContain("Nothing unconfirmed goes into a role, a project or a volunteering role");
    model.requests.length = 0;
    replies = [proposals()];
    await runSection("summary");
    expect(JSON.stringify(model.requests[0])).not.toContain("Nothing unconfirmed goes into a role");
  });

  it("states the truth rule in the section prompt", async () => {
    replies = [proposals()];
    await runSection();
    const system = JSON.stringify(model.requests[0]);
    expect(system).toContain("Only what is true.");
    expect(system).toContain("Do not invent or guess numbers, tools, employers, titles, dates or outcomes, not even as an inference.");
    expect(system).toContain("A change must be a real improvement");
    expect(system).toContain("A role that has ended stays in the past tense.");
    expect(system).toContain("reason");
  });

  it("counts a flagged proposal the retry leaves out as removed", async () => {
    replies = [proposals(reword("Cut payroll errors by 30% for 40 staff")), { results: [] }, proposals(), { results: [] }];
    expect(await (await runSection()).res.json()).toMatchObject({ proposals: [], removed: 1 });
  });

  it("counts a dropped claim when a clean proposal shares its item (two new skills)", async () => {
    const clean = { itemId: "new-skill", field: "name", text: "Payroll", inferred: true, reason: "Shown in: Payroll Specialist" };
    const guessed = { itemId: "new-skill", field: "name", text: "Power BI", inferred: true, reason: "Reports" };
    replies = [proposals(clean, guessed), { results: [] }, proposals(clean, guessed), { results: [] }];
    const body = await (await runSection("skills")).res.json() as { proposals: { text: string }[]; removed: number };
    expect(body.proposals.map((p) => p.text)).toEqual(["Payroll"]);
    expect(body.removed).toBe(1);
  });

  it("sends a role step only the job's open gaps, not every requirement", async () => {
    await baseScore([label("r0", "met"), label("k:Kissflow"), label("k:Excel", "met"), label("k:Payroll runs", "partial")]);
    replies = [proposals()];
    await runSection();
    expect(sentMessage().job).toEqual({ title: job.title, summary: job.summary, gaps: [
      { ref: "k:Kissflow", kind: "keyword", text: "Kissflow", status: "missing" },
      { ref: "k:Payroll runs", kind: "keyword", text: "Payroll runs", status: "partial" },
    ] });
  });

  it("leaves a role as it is, without calling the model, when the job has no open gap", async () => {
    await baseScore([label("r0", "met"), label("k:Excel", "met")]);
    const { res } = await runSection();
    expect(await res.json()).toMatchObject({ proposals: [], removed: 0 });
    expect(model.requests).toHaveLength(0);
  });

  it("still sends every requirement to the summary, and to a role of a job that has no Base score", async () => {
    replies = [proposals()];
    await runSection();
    expect(sentMessage().job).toEqual({ title: job.title, summary: job.summary, requirements: job.requirements, responsibilities: job.responsibilities });
    model.requests.length = 0;
    await baseScore([label("r0", "met")]);
    replies = [proposals()];
    await runSection("summary");
    expect(sentMessage().job.requirements).toEqual(job.requirements);
    expect(sentMessage().job.gaps).toBeUndefined();
  });

  it("tells a role step to change a line only for a gap the item itself states", async () => {
    replies = [proposals()];
    await runSection();
    const system = JSON.stringify(model.requests[0]);
    expect(system).toContain("Change a bullet only so that it shows one of the gaps under job.gaps");
    expect(system).toContain("With no gap this item can show, return no proposals.");
    expect(system).not.toContain("exact keywords inside natural sentences");
    expect(system).not.toContain("Condense old");
  });

  describe("the skills step never gives two skills the same name", () => {
    // Each rename below keeps a word of the skill's name: a rename to an unrelated name is another rule (further down).
    const skills = [{ id: "s1", name: "Automation" }, { id: "s2", name: "Workflow automation" }, { id: "s3", name: "Automation tools" }, { id: "s4", name: "Power-BI" },
      { id: "s5", name: "Anthropic Claude" }];
    const rename = (itemId: string, text: string): ModelProposal => ({ itemId, field: "name", text, inferred: false });
    const added = (text: string) => ({ itemId: "new-skill", field: "name", text, inferred: true, reason: "Shown in: Payroll Specialist · Acme Payroll" } as ModelProposal);
    const names = async () => ((await (await runSection("skills")).res.json()) as { proposals: Proposal[]; removed: number });
    // The names used below stand in the CV, so the tool check has nothing to say about them.
    beforeEach(() => cv.save({ ...base, technicalSkills: skills, experience: [{ ...role, bullets: [...role.bullets, { id: "b-tools", text: "Built workflow automation tools and Power BI reports" }] }] }, 1));

    it("keeps the first of several renames to one name; the other skills keep their names", async () => {
      replies = [proposals(rename("s1", "Workflow Automation Tools"), rename("s2", "workflow automation tools"), rename("s3", "Workflow-Automation Tools"))];
      const body = await names();
      expect(body.proposals.map((p) => [p.itemId, p.text])).toEqual([["s1", "Workflow Automation Tools"]]);
      expect(body.removed).toBe(0);
      expect(log).toHaveBeenCalledWith({ msg: "tailor duplicate skills dropped", section: "skills", count: 2, items: ["s2", "s3"] });
      expect(JSON.stringify(log.mock.calls)).not.toContain("orkflow");
    });

    it("drops a rename to another skill's name, and keeps a skill's own name in another spelling", async () => {
      replies = [proposals(rename("s2", "power bi"), rename("s4", "Power BI"))];
      expect((await names()).proposals.map((p) => [p.itemId, p.text])).toEqual([["s4", "Power BI"]]);
    });

    it("drops a new skill the CV already has, and the second of two new skills with one name", async () => {
      replies = [proposals(added("automation"), added("Payroll"), added("Pay-roll"))];
      const body = await names();
      expect(body.proposals.map((p) => [p.itemId, p.text])).toEqual([["new-skill", "Payroll"]]);
      expect(body.removed).toBe(0);
    });

    it("a retried rename can't take the name a first-reply rename already has", async () => {
      // "5000" is a number no source has, so the first rename of the second skill is flagged and asked again.
      replies = [proposals(rename("s1", "Workflow Automation Tools"), rename("s2", "Automation 5000")), { results: [] },
        proposals(rename("s2", "workflow automation tools")), { results: [] }];
      expect((await names()).proposals.map((p) => [p.itemId, p.text])).toEqual([["s1", "Workflow Automation Tools"]]);
    });

    it("never replaces a skill with another one: a rename keeps a word of the skill's own name", async () => {
      // 27 Nov, local runs: "Anthropic Claude" came back as "Prompt Engineering", "Business Intelligence" as "Decision Support".
      replies = [proposals(rename("s5", "Workflow Automation"), rename("s4", "Power BI Reports"), rename("s3", "Workflow Automation Tools"))];
      const body = await names();
      expect(body.proposals.map((p) => [p.itemId, p.text])).toEqual([["s4", "Power BI Reports"], ["s3", "Workflow Automation Tools"]]);
      expect(body.removed).toBe(0);
      expect(log).toHaveBeenCalledWith({ msg: "tailor skill replacements dropped", section: "skills", count: 1, items: ["s5"] });
    });

    it("says so in the skills prompt", async () => {
      replies = [proposals()];
      await runSection("skills");
      const system = JSON.stringify(model.requests[0]);
      expect(system).toContain("Never give two skills the same name");
      expect(system).toContain("A tool's, product's or technology's own name stays as it is");
    });
  });
});

describe("what the writers are told of the answers to the rows asked before tailoring", () => {
  const row = (id: string, over: Partial<TailorQuestion>): TailorQuestion =>
    ({ id, section: "experience", roleId: null, text: id, kind: "skill", options: [], reason: id, scope: "all", ...over });
  const rows = [
    row("tool", { text: "Did you use Trello?", skill: "Trello", gap: "k:Trello", gaps: ["k:Trello"] }),
    row("level", { kind: "level", text: "German", skill: "German", language: "German", gap: "r1", gaps: ["r1"] }),
    row("held", { kind: "holds", text: "PMP", skill: "PMP", gap: "r2", gaps: ["r2"] }),
  ];
  const used = (questionId: string) => ({ questionId, value: "Yes", via: "option", use: "used", roleIds: [role.id] });
  /** The message one step's writer got, for a run with these answers: the CV's one role, or the Skills step. */
  async function told(section: "experience" | "skills", answers: Array<Record<string, unknown>>) {
    const start = await (await post(`/v1/jobs/${jobId}/tailor`, { tone: "formal" })).json() as { run: { id: string } };
    await memoryTailorRepo("user-a", new Map(), docs).updateRun(start.run.id, { questions: rows, answers: answers as never, currentSection: section });
    replies = [proposals()];
    expect((await post(`/v1/tailor-runs/${start.run.id}/sections/${section}/run`, await roleOf(start.run.id))).status).toBe(200);
    return JSON.parse((model.requests.at(-1) as { messages: { content: string }[] }).messages[1]!.content) as { answers: unknown; confirmed?: unknown };
  }
  const answered = [used("tool"), { questionId: "level", value: "C1", via: "option" }, { questionId: "held", value: "Yes", via: "option" }];

  it("names a tool the person used to the writers; a language's level and a certificate are in no writer's message", async () => {
    // The role ticked: the tool is named to its writer as confirmed for that role.
    const toRole = await told("experience", answered);
    expect(toRole).toMatchObject({ answers: [], confirmed: [{ gap: "Trello", question: "Did you use Trello?" }] });
    // Another step reads the answer itself.
    const toSkills = await told("skills", answered);
    expect(toSkills.answers).toEqual([{ question: "Did you use Trello?", answer: "Yes, in the roles ticked" }]);
    expect(model.requests).toHaveLength(2);
    expect(JSON.stringify(model.requests)).not.toContain("German");
    expect(JSON.stringify(model.requests)).not.toContain("PMP");
  });

  it("a tab opened before those rows existed sends them a yes with roles: that reaches no writer either", async () => {
    const toRole = await told("experience", [used("level"), used("held")]);
    expect(toRole.answers).toEqual([]);
    expect(toRole).not.toHaveProperty("confirmed");
    expect((await told("skills", [used("level"), used("held")])).answers).toEqual([]);
    expect(model.requests).toHaveLength(2);
    expect(JSON.stringify(model.requests)).not.toContain("German");
    expect(JSON.stringify(model.requests)).not.toContain("PMP");
  });
});
