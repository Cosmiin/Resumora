import { describe, expect, it } from "vitest";
import { computeMatchScore, emptyCv, type CvContent, type JobExtraction, type MatchLabel } from "./index.ts";
import { keywordInsights, keywordsGained, placeOf, pointsGained, raisedBy, raiseSteps } from "./tailor-insights.ts";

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

describe("raisedBy", () => {
  const labels = [label("r0", "partial", "Tested forms by hand"), label("r1", "missing"), label("r2", "met", "SQL"),
    label("k:Selenium", "met", "Selenium"), label("k:Postman", "missing"), label("k:Cypress", "met", "Cypress", true), label("k:CI/CD", "met", "CI")];
  const now = score(labels);

  it("gives one label what its raise step gives", () => {
    const steps = raiseSteps(now, job);
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) expect(raisedBy(now, job, [step.ref])).toBe(step.points);
  });

  it("counts several labels shown at once, the lifted cap included", () => {
    const shown = (refs: string[]) => score(labels.map((item) => (refs.includes(item.ref) ? { ...item, status: "met" as const, inferred: false, evidence: "x" } : item)));
    // The must-have that is not shown at all holds the match under the cap: its ref alone is worth lifting it.
    expect(now.capped).toBe(true);
    expect(raisedBy(now, job, ["r1"])).toBe(shown(["r1"]).total! - now.total!);
    expect(raisedBy(now, job, ["r1", "k:Postman"])).toBe(shown(["r1", "k:Postman"]).total! - now.total!);
    expect(raisedBy(now, job, ["r1", "k:Postman"])).toBeGreaterThanOrEqual(Math.max(raisedBy(now, job, ["r1"]), raisedBy(now, job, ["k:Postman"])));
    expect(raisedBy(now, job, ["r0", "k:Cypress"])).toBe(shown(["r0", "k:Cypress"]).total! - now.total!);
  });

  it("adds nothing for a label the score lacks, one already fully shown, or no label at all", () => {
    expect(raisedBy(now, job, ["k:Kubernetes"])).toBe(0);
    expect(raisedBy(now, job, ["r9"])).toBe(0);
    expect(raisedBy(now, job, ["r2", "k:Selenium"])).toBe(0);
    expect(raisedBy(now, job, [])).toBe(0);
  });

  it("leaves requirements out once the ad's lines changed, and still counts keywords", () => {
    const otherAd = { ...job, requirements: job.requirements.map((requirement, i) => (i === 1 ? { ...requirement, text: "Insomnia" } : requirement)) };
    expect(raisedBy(now, otherAd, ["r1"])).toBe(0);
    const step = raiseSteps(now, otherAd).find((item) => item.ref === "k:Postman")!;
    expect(raisedBy(now, otherAd, ["k:Postman"])).toBe(step.points);
    expect(raisedBy(now, otherAd, ["r1", "k:Postman"])).toBe(step.points);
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

describe("pointsGained (design 6.12)", () => {
  // One must-have and four nice-to-haves (2 + 4 weight), two keywords; no level part.
  const ad: JobExtraction = { ...job, seniority: "unknown", keywords: ["Power BI", "SQL"], requirements: [
    { text: "Payroll system migration", kind: "must", category: "experience" },
    ...["Excel", "SAP", "Reporting", "Audits"].map((text) => ({ text, kind: "nice" as const, category: "skill" as const })),
  ] };
  const on = (labels: MatchLabel[], job2: JobExtraction = ad) => computeMatchScore({ job: job2, labels, cvSeniority: null, keptInferred: new Set() });
  const met = (ref: string, evidence = "x") => label(ref, "met", evidence);
  const migration = met("r0", "Led the payroll migration");
  const nices = ["r1", "r2", "r3", "r4"].map((ref) => met(ref));

  it("names a keyword the tailored CV shows now, with the line that shows it and the points it brings", () => {
    const base = on([migration, ...nices, label("k:Power BI", "missing"), met("k:SQL")]);
    const final = on([migration, ...nices, met("k:Power BI", "Led the Power BI rollout"), met("k:SQL")]);
    expect(pointsGained(base, final, ad)).toEqual([{ ref: "k:Power BI", text: "Power BI", points: final.total! - base.total!, quote: "Led the Power BI rollout" }]);
    expect(final.total! - base.total!).toBe(19);
  });

  it("gives a must-have lifted from missing the cap's lift too", () => {
    // Without the migration the match stops at 69 (79 by the parts); the must-have's own weight is worth 21 of them.
    const base = on([label("r0", "missing"), ...nices, met("k:Power BI"), met("k:SQL")]);
    const final = on([migration, ...nices, met("k:Power BI"), met("k:SQL")]);
    expect(base).toMatchObject({ total: 69, capped: true });
    expect(pointsGained(base, final, ad)).toEqual([{ ref: "r0", text: "Payroll system migration", points: 31, quote: "Led the payroll migration" }]);
  });

  it("puts the biggest gain first, each worked out alone, and leaves out requirements read on other ad lines", () => {
    const base = on([migration, label("r1", "missing"), ...nices.slice(1), label("k:Power BI", "missing"), label("k:SQL", "partial", "SQL")]);
    const final = on([migration, met("r1", "Excel models"), ...nices.slice(1), met("k:Power BI", "Power BI dashboards"), met("k:SQL", "SQL reports")]);
    expect(pointsGained(base, final, ad).map(({ ref, points }) => [ref, points])).toEqual([["k:Power BI", 19], ["r1", 11], ["k:SQL", 10]]);
    const older = { ...base, requirementTexts: ["Payroll migration", "Excel", "SAP", "Reporting", "Audits"] };
    expect(pointsGained(older, final, ad).map(({ ref }) => ref)).toEqual(["k:Power BI", "k:SQL"]);
  });

  it("leaves out a gain worth no point alone: another must-have still holds the match at 69", () => {
    const twoMusts: JobExtraction = { ...ad, requirements: [ad.requirements[0]!, { text: "Team lead", kind: "must", category: "experience" }, ...ad.requirements.slice(1)] };
    const base = on([label("r0", "missing"), label("r1", "missing"), ...["r2", "r3", "r4", "r5"].map((ref) => met(ref)), met("k:Power BI"), met("k:SQL")], twoMusts);
    const final = on([migration, met("r1", "Led a team of 4"), ...["r2", "r3", "r4", "r5"].map((ref) => met(ref)), met("k:Power BI"), met("k:SQL")], twoMusts);
    expect([base.total, final.total]).toEqual([69, 100]);
    expect(pointsGained(base, final, twoMusts)).toEqual([]);
  });

  it("compares nothing across two rules, or without both scores", () => {
    const base = on([label("r0", "missing"), ...nices, met("k:Power BI"), met("k:SQL")]);
    const final = on([migration, ...nices, met("k:Power BI"), met("k:SQL")]);
    expect(pointsGained({ ...base, policy: "match/1" }, final, ad)).toEqual([]);
    expect(pointsGained(null, final, ad)).toEqual([]);
    expect(pointsGained(base, null, ad)).toEqual([]);
  });
});
