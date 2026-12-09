import { describe, expect, it } from "vitest";
import { computeMatchScore, emptyCv, type CvContent, type JobExtraction, type MatchLabel } from "./index.ts";
import { keywordInsights, keywordsGained, placeOf, raiseSteps } from "./tailor-insights.ts";

const job: JobExtraction = {
  title: "QA Engineer", company: "Nord", location: null, workMode: "unknown", employmentType: "unknown", seniority: "junior", salary: null,
  summary: "", responsibilities: [], benefits: [], applyBy: null, isJobPosting: true,
  requirements: [
    { text: "Automation testing", kind: "must", category: "experience" },
    { text: "Postman", kind: "must", category: "skill" },
    { text: "SQL", kind: "nice", category: "skill" },
  ],
  keywords: ["Selenium", "Postman", "Cypress", "CI/CD"],
};
const label = (ref: string, status: MatchLabel["status"], evidence: string | null = null, inferred = false): MatchLabel =>
  ({ ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status, evidence, inferred });
const score = (labels: MatchLabel[]) => computeMatchScore({ job, labels, cvSeniority: "junior", keptInferred: new Set() });
const role = (id: string, title: string, lines: string[]) => ({ id, company: "Brândușa", title, location: "", startDate: "2024-03", endDate: "", current: true,
  description: "", notes: [], bullets: lines.map((text, i) => ({ id: `${id}-b${i}`, text })) });
const cv: CvContent = { ...emptyCv("en"), basics: { ...emptyCv("en").basics, summary: "Tester who automates checks with Selenium." },
  experience: [role("r1", "Tester", ["Automated 25 login scenarios with Selenium", "Checked REST responses in Postman"]), role("r2", "Intern", ["Tested forms by hand"])],
  technicalSkills: [{ id: "s1", name: "Postman" }, { id: "s2", name: "Cypress" }] };

describe("placeOf", () => {
  it("finds the words in a role first, then in the skills, then in the summary", () => {
    expect(placeOf(cv, "Checked REST responses in Postman")).toEqual({ kind: "role", roleId: "r1" });
    expect(placeOf(cv, "Selenium")).toEqual({ kind: "role", roleId: "r1" });
    expect(placeOf(cv, "Cypress")).toEqual({ kind: "skills" });
    expect(placeOf(cv, "automates checks")).toEqual({ kind: "summary" });
  });

  it("reads the first quoted part of several, and says nothing for words that are not on the CV", () => {
    expect(placeOf(cv, "Tested forms by hand | Cypress")).toEqual({ kind: "role", roleId: "r2" });
    expect(placeOf(cv, "Kubernetes")).toBeNull();
    expect(placeOf(cv, null)).toBeNull();
  });
});

describe("keywordInsights", () => {
  const base = score([label("r0", "partial", "Tested forms by hand"), label("r1", "met", "Postman"), label("r2", "missing"),
    label("k:Selenium", "missing"), label("k:Postman", "met", "Postman"), label("k:Cypress", "missing"), label("k:CI/CD", "missing")]);
  const final = score([label("r0", "met", "Automated 25 login scenarios with Selenium"), label("r1", "met", "Postman"), label("r2", "missing"),
    label("k:Selenium", "met", "Automated 25 login scenarios with Selenium"), label("k:Postman", "met", "Checked REST responses in Postman"),
    label("k:Cypress", "partial", "Cypress", true), label("k:CI/CD", "missing")]);

  it("lists the ad's keywords in the ad's order, each with where the CV shows it and whether tailoring added it", () => {
    expect(keywordInsights(base, final, cv)).toEqual([
      { word: "Selenium", state: "shown", place: { kind: "role", roleId: "r1" }, added: true },
      { word: "Postman", state: "shown", place: { kind: "role", roleId: "r1" }, added: false },
      { word: "Cypress", state: "partly", place: { kind: "skills" }, added: false },
      { word: "CI/CD", state: "missing", place: null, added: false },
    ]);
  });

  it("without a Base score nothing counts as added", () => {
    expect(keywordInsights(null, final, cv).some((item) => item.added)).toBe(false);
  });

  it("adds nothing across policies: a match/1 Base score is not compared with a match/2 final one", () => {
    expect(keywordInsights({ ...base, policy: "match/1" }, final, cv).map((item) => item.added)).toEqual([false, false, false, false]);
  });
});

describe("raiseSteps", () => {
  const labels = [label("r0", "partial", "Tested forms by hand"), label("r1", "missing"), label("r2", "met", "SQL"),
    label("k:Selenium", "met", "Selenium"), label("k:Postman", "missing"), label("k:Cypress", "met", "Cypress", true), label("k:CI/CD", "met", "CI")];
  const now = score(labels);

  it("names what is still open, each with the points the score's own formula gives for it, the biggest first", () => {
    const steps = raiseSteps(now, job);
    expect(steps.map((step) => [step.ref, step.need, step.state])).toEqual([
      ["r1", "must", "missing"], ["r0", "must", "partly"], ["k:Postman", "keyword", "missing"], ["k:Cypress", "keyword", "guess"],
    ]);
    expect(steps[0]).toMatchObject({ text: "Postman", category: "skill" });
    // A keyword is not a requirement: it has no category.
    expect(steps[2]!.category).toBeUndefined();
    // Each step's points are what the total gains when that one label alone becomes fully shown.
    for (const step of steps) {
      const with_ = score(labels.map((item) => (item.ref === step.ref ? { ...item, status: "met" as const, inferred: false, evidence: "x" } : item)));
      expect(step.points).toBe(with_.total! - now.total!);
    }
    // The must-have that is not shown at all holds the match under the cap: showing it is worth the most.
    expect(steps[0]!.points).toBeGreaterThan(steps[1]!.points);
  });

  it("is empty when everything is shown, and leaves requirements out once the ad's lines changed", () => {
    expect(raiseSteps(score(labels.map((item) => ({ ...item, status: "met" as const, inferred: false, evidence: "x" }))), job)).toEqual([]);
    const otherAd = { ...job, requirements: job.requirements.map((requirement, i) => (i === 1 ? { ...requirement, text: "Insomnia" } : requirement)) };
    expect(raiseSteps(now, otherAd).map((step) => step.ref)).toEqual(["k:Postman", "k:Cypress"]);
  });
});

describe("keywordsGained", () => {
  it("names the ad's words a new wording has and the person's own did not, whatever their case", () => {
    expect(keywordsGained("Checked the app before each launch", "Ran regression testing in Selenium before each release", ["Selenium", "regression testing", "Postman"]))
      .toEqual(["Selenium", "regression testing"]);
    expect(keywordsGained("Used selenium daily", "Automated checks with Selenium", ["Selenium"])).toEqual([]);
  });

  it("matches whole words only", () => {
    expect(keywordsGained("", "Wrote JavaScript tests", ["Java", "JavaScript"])).toEqual(["JavaScript"]);
  });

  it("counts a term written with a hyphen as the ad's words", () => {
    expect(keywordsGained("Used Excel", "Used Power-BI and Excel", ["Power BI"])).toEqual(["Power BI"]);
  });
});
