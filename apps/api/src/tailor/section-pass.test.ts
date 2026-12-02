import { describe, expect, it } from "vitest";
import { emptyCv, type CvContent, type JobExtraction } from "@resumora/shared";
import { fakeModel, roleWith } from "../enrich/fake-model.ts";
import { memoryTailorRepo } from "./memory-repo.ts";
import { confirmedIn, passProposals, withoutClaims } from "./section-pass.ts";
import { sectionSystemPrompt } from "./section-prompts.ts";

const job: JobExtraction = {
  title: "AI Engineer", company: "Cedar", location: null, workMode: "remote", employmentType: "full_time",
  seniority: "mid", salary: null, isJobPosting: true, applyBy: null, benefits: [],
  summary: "Build LLM integrations.", requirements: [], responsibilities: ["Agentic development"],
};

async function setUp(cv: CvContent, itemId: string) {
  const tailor = memoryTailorRepo("user-a");
  const tailoredCvId = await tailor.createTailoredCv({
    jobId: "job-a", language: "en", content: cv, baseSnapshotAt: "2026-11-10T10:00:00Z", tone: "neutral", instruction: null, steering: {},
  });
  const run = await tailor.createRun({ jobId: "job-a", tailoredCvId, kind: "tailor", sections: ["projects"], currentSection: "projects", currentRoleId: itemId });
  return { tailor, run };
}
const reword = (itemId: string, field: string, text: string) => ({ itemId, field, text, inferred: false, reason: null, guesses: null });

describe("the projects section prompt", () => {
  it("has a project rule of its own and keeps the volunteering rule", () => {
    const sys = sectionSystemPrompt("projects");
    expect(sys).toContain("same thing in other words");
    expect(sys).toContain("never a different tool");
    expect(sys).toContain("at most two bullets");
    expect(sys).toContain("A volunteering role: tailor it like a role.");
  });
});

describe("a project's section pass", () => {
  it("keeps at most two bullet rewordings for a project", async () => {
    const project = { ...roleWith(["Built agents with the Claude API.", "Wrote the tests.", "Shipped it."], { current: true, endDate: "" }), url: "" };
    const cv = { ...emptyCv("en"), projects: [project] };
    const { tailor, run } = await setUp(cv, project.id);
    const proposals = [
      reword(project.bullets[0]!.id, "text", "Built agents with the Claude API, with tests."),
      reword(project.bullets[1]!.id, "text", "Wrote the tests for the agents."),
      reword(project.bullets[2]!.id, "text", "Shipped it with tests."),
      reword(project.id, "description", "Built agents with the Claude API."),
    ];
    const replies = [{ proposals }, { results: [] }];
    const model = fakeModel(() => replies.shift());
    const result = await passProposals({ model: model.deps, tailor }, { userId: "user-a", run, job, cv, section: "projects", roleId: project.id });
    const bullets = result.proposals.filter((p) => p.field === "text");
    expect(bullets.map((p) => p.itemId)).toEqual([project.bullets[0]!.id, project.bullets[1]!.id]);
    expect(result.proposals.some((p) => p.field === "description")).toBe(true);
  });

  it("keeps every bullet rewording for a volunteering role", async () => {
    const helper = roleWith(["Sorted parcels.", "Led a team.", "Trained new helpers."], { current: true, endDate: "" });
    const cv = { ...emptyCv("en"), volunteering: [helper] };
    const { tailor, run } = await setUp(cv, helper.id);
    const proposals = helper.bullets.map((b) => reword(b.id, "text", b.text.replace(".", " every week.")));
    const replies = [{ proposals }, { results: [] }];
    const model = fakeModel(() => replies.shift());
    const result = await passProposals({ model: model.deps, tailor }, { userId: "user-a", run, job, cv, section: "projects", roleId: helper.id });
    expect(result.proposals.filter((p) => p.field === "text")).toHaveLength(3);
  });

  it("a proposal that repeats the line's own wording is no change: it is not returned", async () => {
    const helper = roleWith(["Sorted parcels.", "Led a team."], { current: true, endDate: "" });
    const cv = { ...emptyCv("en"), projects: [{ ...helper, url: "" }], technicalSkills: [{ id: "s1", name: "Excel" }] };
    const { tailor, run } = await setUp(cv, helper.id);
    // The model often sends a line back as it is (to say where it stands in the order): that is not a rewording.
    let replies: unknown[] = [{ proposals: [reword(helper.bullets[0]!.id, "text", "Sorted parcels."), reword(helper.bullets[1]!.id, "text", " Led a team. "),
      reword(helper.id, "description", "Payroll for 40 staff, every week.")] }, { results: [] }];
    let model = fakeModel(() => replies.shift());
    const result = await passProposals({ model: model.deps, tailor }, { userId: "user-a", run, job, cv, section: "projects", roleId: helper.id });
    expect(result.proposals.map((p) => p.itemId)).toEqual([helper.id]);

    replies = [{ proposals: [reword("s1", "name", "Excel")] }];
    model = fakeModel(() => replies.shift());
    const skills = await passProposals({ model: model.deps, tailor }, { userId: "user-a", run: { ...run, currentSection: "skills" }, job, cv, section: "skills", roleId: null });
    expect(skills.proposals).toEqual([]);
    // Nothing left to check, so the verifier is not called.
    expect(model.requests).toHaveLength(1);
  });
});

describe("confirmedIn", () => {
  it("counts a confirmed answer whatever the verb form", () => {
    expect(confirmedIn("maintained standard operating procedures", ["Did you also maintain the standard operating procedures for these workflows? Yes"])).toBe(true);
    expect(confirmedIn("monitor queue health", ["Do you have experience monitoring and maintaining queue health? Used queue health"])).toBe(true);
    expect(confirmedIn("tracking quality signals", ["Have you ever tracked quality signals to improve operational processes? Yes"])).toBe(true);
    expect(confirmedIn("uses knowledge management systems", ["Used knowledge management systems"])).toBe(true);
    expect(confirmedIn("planned processes and policies", ["Planning a process and a policy"])).toBe(true);
    expect(confirmedIn("used Kissflow", ["Do you have experience using Kissflow? Yes"])).toBe(true);
    expect(confirmedIn("added new reports", ["Did you add new reports? Yes"])).toBe(true);
    expect(confirmedIn("running payroll", ["Did you run payroll? Yes"])).toBe(true);
  });

  it("does not confirm a phrase with a word nobody said", () => {
    expect(confirmedIn("tracked quality signals", ["Used queue health"])).toBe(false);
    expect(confirmedIn("led payroll", ["Ran payroll for 40 staff"])).toBe(false);
    expect(confirmedIn("managed", ["Management"])).toBe(false);
  });
});

describe("withoutClaims", () => {
  const summary = (text: string, claims: string[], guesses?: { text: string; reason: string }[]) => ({
    itemId: "summary", field: "summary", text, inferred: false, ...(guesses ? { guesses } : {}),
    flags: claims.map((detail) => ({ rule: "achievement" as const, detail })),
  });

  it("cuts the sentence a claim is in, keeps a dotted name whole, and keeps only the guesses left in the text", () => {
    const text = "Automation specialist using Make.com and Airtable. Led AI teams in startups. Built 3.5x faster workflows.";
    const out = withoutClaims(summary(text, ["AI teams in startups"], [{ text: "faster workflows", reason: "r" }, { text: "AI teams", reason: "r" }]));
    expect(out).toEqual([{ itemId: "summary", field: "summary", inferred: false, flags: [],
      text: "Automation specialist using Make.com and Airtable. Built 3.5x faster workflows.", guesses: [{ text: "faster workflows", reason: "r" }] }]);
  });

  it("gives nothing when no sentence holds a claim, or when every sentence goes", () => {
    expect(withoutClaims(summary("Automation specialist.", ["led teams"]))).toEqual([]);
    expect(withoutClaims(summary("Led teams.", ["Led teams."]))).toEqual([]);
  });
});
