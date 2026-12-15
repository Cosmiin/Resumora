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
/** A Base score as it was read on `content`. */
const scoreOn = (content: CvContent, labels: MatchLabel[]): MatchScore =>
  computeMatchScore({ job, labels, cvSeniority: "mid", keptInferred: new Set(), cvHash: cvHash(recruiterView(content, { job })) });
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
    expect(isStale(null, hash)).toBe(false);
    expect(isStale(oldRule, hash)).toBe(true);
    expect(isStale(current, hash)).toBe(false);
    expect(isStale(current, baseView(edited, job).hash)).toBe(true);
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

  it("keeps the stored score when the model fails, and says so", async () => {
    await tailor.saveScore(jobId, "base", null, oldRule);
    await expect(fresh(fakeModel(reply(), 500))).rejects.toMatchObject({ status: 502, code: "ai_failed" });
    expect(await tailor.getScore(jobId, "base")).toEqual(oldRule);
  });
});
