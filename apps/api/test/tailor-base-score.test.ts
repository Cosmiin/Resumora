import { beforeEach, describe, expect, it } from "vitest";
import {
  computeMatchScore, cvHash, emptyCv, recruiterView, type CvContent, type Experience, type JobExtraction, type MatchLabel, type MatchScore,
} from "@resumora/shared";
import { memoryCvRepo } from "../src/cv/memory-repo.ts";
import type { CvRepo } from "../src/cv/repo.ts";
import { baseView, freshBaseScore, isStale } from "../src/tailor/base-score.ts";
import { fakeModel } from "../src/tailor/fake-model.ts";
import { memoryTailorDocs, memoryTailorRepo } from "../src/tailor/memory-repo.ts";
import type { TailorRepo } from "../src/tailor/repo.ts";

const job: JobExtraction = {
  title: "Engineer", company: "Acme", location: null, workMode: "remote", employmentType: "full_time",
  seniority: "unknown", salary: null, summary: "Build software", responsibilities: [], benefits: [], applyBy: null, isJobPosting: true,
  requirements: [{ text: "TypeScript", kind: "must", category: "skill" }, { text: "Mentoring", kind: "nice", category: "experience" }],
};
const role: Experience = {
  id: "role", company: "Example", title: "Developer", location: "", startDate: "2019-01", endDate: "", current: true, description: "",
  notes: [], bullets: [{ id: "b0", text: "Built TypeScript services." }, { id: "b1", text: "Ran the payroll export." }],
};
const base: CvContent = { ...emptyCv("en"), experience: [role] };
/** The Base CV with its second line worded otherwise: what a recruiter reads changed. */
const edited: CvContent = { ...base, experience: [{ ...role, bullets: [role.bullets[0]!, { id: "b1", text: "Mentored two new developers." }] }] };
const note = { id: "n1", question: "Did you mentor anyone?", answer: "Two juniors.", via: ["type" as const], askedAt: "2026-12-01T10:00:00.000Z" };

const met = (ref: string, evidence: string): MatchLabel => ({ ref, kind: "requirement", status: "met", evidence, inferred: false, by: "ai" });
const missing = (ref: string): MatchLabel => ({ ref, kind: "requirement", status: "missing", evidence: null, inferred: false, by: "ai" });
/** A Base score as it was read on `content`, for `on` (the job of these tests unless given). */
const scoreOn = (content: CvContent, labels: MatchLabel[], on: JobExtraction = job): MatchScore =>
  computeMatchScore({ job: on, labels, cvSeniority: "mid", keptInferred: new Set(), cvHash: cvHash(recruiterView(content, { job: on })) });
const keyword = (term: string, status: "met" | "missing"): MatchLabel =>
  ({ ref: `k:${term}`, kind: "keyword", status, evidence: status === "met" ? term : null, inferred: false, by: status === "met" ? "text" : "ai" });
const oldRule: MatchScore = {
  policy: "match/1", total: 40, band: "low", capped: true, labels: [missing("r0"), missing("r1")],
  parts: { requirements: null, keywords: null, seniority: null, langEdu: null },
};
/** What the model was asked: the user message of its first request. */
const asked = (model: ReturnType<typeof fakeModel>) =>
  JSON.parse((model.requests[0]!.messages as { content: string }[])[1]!.content) as { requirements: { ref: string }[] };
const reply = (...labels: { ref: string; status: MatchLabel["status"]; evidence: string | null }[]) =>
  () => ({ labels: labels.map((label) => ({ kind: "requirement", ...label })) });

describe("baseView", () => {
  it("is the Base CV as a recruiter gets it for the job, with the hash a score of it keeps", () => {
    const view = recruiterView(base, { job });
    expect(baseView(base, job)).toEqual({ view, hash: cvHash(view) });
  });

  it("keeps its hash when only a role's note changes, and changes it with a line a recruiter reads", () => {
    const { hash } = baseView(base, job);
    expect(baseView({ ...base, experience: [{ ...role, notes: [note] }] }, job).hash).toBe(hash);
    expect(baseView(edited, job).hash).not.toBe(hash);
  });
});

describe("isStale", () => {
  it("is true for a score under the old rule or read on another view; false for none, or one read on this view", () => {
    const { hash } = baseView(base, job);
    const current = scoreOn(base, [met("r0", "Built TypeScript services."), missing("r1")]);
    expect(isStale(null, hash, job)).toBe(false);
    expect(isStale(oldRule, hash, job)).toBe(true);
    expect(isStale(current, hash, job)).toBe(false);
    expect(isStale(current, baseView(edited, job).hash, job)).toBe(true);
  });

  it("is true once the job's requirement lines are not the ones the score read; a line's kind alone changes nothing", () => {
    const current = scoreOn(base, [met("r0", "Built TypeScript services."), missing("r1")]);
    const reworded: JobExtraction = { ...job, requirements: [job.requirements[0]!, { ...job.requirements[1]!, text: "Coaching" }] };
    const shorter: JobExtraction = { ...job, requirements: [job.requirements[0]!] };
    const musts: JobExtraction = { ...job, requirements: job.requirements.map((line) => ({ ...line, kind: "must" as const })) };
    // The view is the same (no role has more than four lines), so only the job tells.
    for (const other of [reworded, shorter, musts]) expect(baseView(base, other).hash).toBe(baseView(base, job).hash);
    expect(isStale(current, baseView(base, reworded).hash, reworded)).toBe(true);
    expect(isStale(current, baseView(base, shorter).hash, shorter)).toBe(true);
    expect(isStale(current, baseView(base, musts).hash, musts)).toBe(false);
  });

  it("is true once the score's keyword labels are not the job's keywords, letter case and repeats aside", () => {
    const withKeywords: JobExtraction = { ...job, keywords: ["TypeScript", "Kubernetes"] };
    const { hash } = baseView(base, withKeywords);
    const read = scoreOn(base, [met("r0", "Built TypeScript services."), missing("r1"), keyword("TypeScript", "met"), keyword("Kubernetes", "missing")], withKeywords);
    expect(isStale(read, hash, withKeywords)).toBe(false);
    expect(isStale(read, hash, { ...withKeywords, keywords: ["typescript", " ", "KUBERNETES", "TypeScript"] })).toBe(false);
    for (const keywords of [["TypeScript"], ["TypeScript", "Kubernetes", "Docker"], ["TypeScript", "Docker"], []]) {
      expect(isStale(read, hash, { ...withKeywords, keywords }), keywords.join()).toBe(true);
    }
    expect(isStale(read, hash, job)).toBe(true);
    // A score read before the job had keywords labels none of them.
    expect(isStale(scoreOn(base, [met("r0", "Built TypeScript services."), missing("r1")]), hash, withKeywords)).toBe(true);
  });
});

describe("freshBaseScore", () => {
  const jobId = "job-1";
  let cv: CvRepo;
  let tailor: TailorRepo;
  beforeEach(async () => {
    cv = memoryCvRepo();
    await cv.save(base, 0);
    tailor = memoryTailorRepo("user-a", new Map(), memoryTailorDocs());
  });
  const fresh = (model: ReturnType<typeof fakeModel>) => freshBaseScore({ model: model.deps, tailor, cv }, { userId: "user-a", jobId, job });

  it("returns a fresh Base score as it is, with no model call", async () => {
    const stored = scoreOn(base, [met("r0", "Built TypeScript services."), missing("r1")]);
    await tailor.saveScore(jobId, "base", null, stored);
    const model = fakeModel(reply());
    expect(await fresh(model)).toEqual(stored);
    expect(model.requests).toHaveLength(0);
  });

  it("works one out for a job with none yet, and saves it", async () => {
    const model = fakeModel(reply({ ref: "r0", status: "met", evidence: "Built TypeScript services." }, { ref: "r1", status: "missing", evidence: null }));
    const score = await fresh(model);
    expect(score).toMatchObject({ policy: "match/2", cvHash: baseView(base, job).hash });
    expect(score.labels.map(({ ref, status }) => [ref, status])).toEqual([["r0", "met"], ["r1", "missing"]]);
    expect(await tailor.getScore(jobId, "base")).toEqual(score);
    expect(model.logged.map((call) => call.task)).toEqual(["tailor_score"]);
  });

  it("works a stale one out again from where it was: a met line still on the CV is kept, and not asked", async () => {
    await tailor.saveScore(jobId, "base", null, scoreOn(base, [met("r0", "Built TypeScript services."), missing("r1")]));
    await cv.save(edited, 1);
    const model = fakeModel(reply({ ref: "r1", status: "met", evidence: "Mentored two new developers." }));
    const score = await fresh(model);
    expect(model.requests).toHaveLength(1);
    expect(asked(model).requirements.map(({ ref }) => ref)).toEqual(["r1"]);
    expect(score.labels).toEqual([
      expect.objectContaining({ ref: "r0", status: "met", evidence: "Built TypeScript services.", by: "carried" }),
      expect.objectContaining({ ref: "r1", status: "met", evidence: "Mentored two new developers.", by: "ai" }),
    ]);
    expect(score.cvHash).toBe(baseView(edited, job).hash);
    expect(await tailor.getScore(jobId, "base")).toEqual(score);
  });

  it("works one read under the old rule out again under the new one, asking everything", async () => {
    await tailor.saveScore(jobId, "base", null, oldRule);
    const model = fakeModel(reply({ ref: "r0", status: "met", evidence: "Built TypeScript services." }, { ref: "r1", status: "missing", evidence: null }));
    const score = await fresh(model);
    expect(asked(model).requirements.map(({ ref }) => ref)).toEqual(["r0", "r1"]);
    expect(score).toMatchObject({ policy: "match/2", cvHash: baseView(base, job).hash });
    expect(await tailor.getScore(jobId, "base")).toEqual(score);
  });

  it("works one out again once a line of the job was reworded: every line is asked, and the new score reads the job as it is", async () => {
    await tailor.saveScore(jobId, "base", null, scoreOn(base, [met("r0", "Built TypeScript services."), missing("r1")]));
    const reworded: JobExtraction = { ...job, requirements: [job.requirements[0]!, { text: "Payroll", kind: "nice", category: "experience" }] };
    const again = (model: ReturnType<typeof fakeModel>) => freshBaseScore({ model: model.deps, tailor, cv }, { userId: "user-a", jobId, job: reworded });
    const model = fakeModel(reply({ ref: "r0", status: "met", evidence: "Built TypeScript services." }, { ref: "r1", status: "met", evidence: "Ran the payroll export." }));
    const score = await again(model);
    expect(asked(model).requirements.map(({ ref }) => ref)).toEqual(["r0", "r1"]);
    expect(score.requirementTexts).toEqual(["TypeScript", "Payroll"]);
    expect(score.labels.map(({ ref, status }) => [ref, status])).toEqual([["r0", "met"], ["r1", "met"]]);
    expect(await tailor.getScore(jobId, "base")).toEqual(score);
    // Fresh from then on: nothing more is worked out.
    expect(await again(model)).toEqual(score);
    expect(model.requests).toHaveLength(1);
  });

  it("works one out again once the job's keywords changed: what still stands is carried, a keyword on the CV is met by code", async () => {
    await tailor.saveScore(jobId, "base", null, scoreOn(base, [met("r0", "Built TypeScript services."), missing("r1")]));
    const withKeywords: JobExtraction = { ...job, keywords: ["Payroll", "Kubernetes"] };
    const again = (model: ReturnType<typeof fakeModel>) => freshBaseScore({ model: model.deps, tailor, cv }, { userId: "user-a", jobId, job: withKeywords });
    const model = fakeModel(reply({ ref: "r1", status: "missing", evidence: null }));
    const score = await again(model);
    expect(asked(model).requirements.map(({ ref }) => ref)).toEqual(["r1"]);
    expect(score.labels.map(({ ref, status, by }) => [ref, status, by])).toEqual([
      ["r0", "met", "carried"], ["r1", "missing", "ai"], ["k:Payroll", "met", "text"], ["k:Kubernetes", "missing", "ai"],
    ]);
    expect(await again(model)).toEqual(score);
    expect(model.requests).toHaveLength(1);
  });

  it("never finds the score it just worked out stale, a blank keyword and two keywords differing only in letter case included", async () => {
    const odd: JobExtraction = { ...job, keywords: ["TypeScript", " ", "typescript", "Go"] };
    const again = (model: ReturnType<typeof fakeModel>) => freshBaseScore({ model: model.deps, tailor, cv }, { userId: "user-a", jobId, job: odd });
    const model = fakeModel(reply({ ref: "r0", status: "met", evidence: "Built TypeScript services." }, { ref: "r1", status: "missing", evidence: null }));
    const first = await again(model);
    expect(first.labels.map(({ ref }) => ref)).toEqual(["r0", "r1", "k:TypeScript", "k:Go"]);
    expect(isStale(first, baseView(base, odd).hash, odd)).toBe(false);
    expect(await again(model)).toEqual(first);
    expect(model.requests).toHaveLength(1);
  });

  it("keeps the stored score when the model fails, and says so", async () => {
    await tailor.saveScore(jobId, "base", null, oldRule);
    await expect(fresh(fakeModel(reply(), 500))).rejects.toMatchObject({ status: 502, code: "ai_failed" });
    expect(await tailor.getScore(jobId, "base")).toEqual(oldRule);
  });
});
