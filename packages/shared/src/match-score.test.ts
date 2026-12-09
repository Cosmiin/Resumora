import { describe, expect, it } from "vitest";
import { bandOf, computeMatchScore, fallen, labelState, labelWorth, MatchScoreSchema, type JobExtraction, type MatchLabel } from "./index.ts";

const job: JobExtraction = {
  title: "Developer", company: null, location: null, workMode: "unknown",
  employmentType: "unknown", seniority: "senior", salary: null, summary: "",
  responsibilities: [], benefits: [], applyBy: null, isJobPosting: true,
  requirements: [
    { text: "TypeScript", kind: "must", category: "skill" },
    { text: "React", kind: "nice", category: "skill" },
    { text: "English", kind: "must", category: "language" },
    { text: "Degree", kind: "nice", category: "education" },
  ],
};
const labels: MatchLabel[] = [
  ...job.requirements.map((requirement, index): MatchLabel => ({
    ref: `r${index}`, kind: "requirement", status: "met", evidence: requirement.text, inferred: false,
  })),
  { ref: "TypeScript", kind: "keyword", status: "met", evidence: "TypeScript", inferred: false },
];
const input = { job, labels, cvSeniority: "senior" as const, keptInferred: new Set<string>() };

describe("computeMatchScore", () => {
  it("scores all met inputs at 100 with the policy weights", () => {
    const score = computeMatchScore(input);
    expect(score).toEqual({
      policy: "match/2", total: 100, band: "excellent", capped: false, cappedBy: [], labels, cvSeniority: "senior",
      requirementTexts: job.requirements.map((requirement) => requirement.text),
      parts: {
        requirements: { points: 1, max: 50 }, keywords: { points: 1, max: 30 },
        seniority: { points: 1, max: 10 }, langEdu: { points: 1, max: 10 },
      },
    });
    expect(MatchScoreSchema.parse(score)).toEqual(score);
  });

  it("caps at 69 when one must is missing and everything else is met", () => {
    const score = computeMatchScore({
      ...input, labels: labels.map((label) => label.ref === "r0" ? { ...label, status: "missing" } : label),
    });
    expect(score).toMatchObject({ total: 69, band: "fair", capped: true });
  });

  it("counts a similar must like a partial one: half its points, and no cap", () => {
    const as = (status: MatchLabel["status"]) =>
      computeMatchScore({ ...input, labels: labels.map((label) => label.ref === "r0" ? { ...label, status } : label) });
    expect(as("similar").total).toBe(as("partial").total);
    expect(as("similar")).toMatchObject({ capped: false, cappedBy: [] });
    expect(as("similar").total).toBeLessThan(100);
  });

  it("counts a kept guess labelled similar at half, like partial", () => {
    const guess = labels.map((label) => label.ref === "r0" ? { ...label, status: "similar" as const, inferred: true } : label);
    const partial = labels.map((label) => label.ref === "r0" ? { ...label, status: "partial" as const, inferred: true } : label);
    const kept = new Set(["r0"]);
    expect(computeMatchScore({ ...input, labels: guess, keptInferred: kept }).total)
      .toBe(computeMatchScore({ ...input, labels: partial, keptInferred: kept }).total);
  });

  it("weighs must requirements twice as much as nice requirements", () => {
    const score = computeMatchScore({
      ...input, job: { ...job, requirements: job.requirements.slice(0, 2), seniority: "unknown" },
      labels: [labels[0]!, { ...labels[1]!, status: "missing" }],
    });
    expect(score.parts.requirements).toEqual({ points: 2 / 3, max: 100 });
    expect(score).toMatchObject({ total: 67, band: "fair", capped: false });
  });

  it("names every zero-point must requirement in job order", () => {
    const requirements = ["TypeScript", "React", "SQL"].map((text) => ({ text, kind: "must" as const, category: "skill" as const }));
    const score = computeMatchScore({
      ...input, job: { ...job, requirements },
      labels: labels.slice(0, 3).map((label, index) => ({ ...label, status: index === 1 ? "missing" : "met" })),
    });
    expect(score).toMatchObject({ capped: true, cappedBy: ["React"], requirementTexts: ["TypeScript", "React", "SQL"] });
    expect(computeMatchScore({ ...input, job: { ...job, requirements }, labels: [] }).cappedBy)
      .toEqual(["TypeScript", "React", "SQL"]);
  });

  it("rescales requirements and keywords to 62.5 and 37.5", () => {
    const score = computeMatchScore({
      ...input, job: { ...job, requirements: job.requirements.slice(0, 2), seniority: "unknown" },
    });
    expect(score.parts).toEqual({
      requirements: { points: 1, max: 62.5 }, keywords: { points: 1, max: 37.5 },
      seniority: null, langEdu: null,
    });
  });

  it("returns no score when nothing can be measured", () => {
    const score = computeMatchScore({
      ...input, job: { ...job, requirements: [], seniority: "unknown" }, labels: [], cvSeniority: null,
    });
    expect(score).toEqual({
      policy: "match/2", total: null, band: null, capped: false, cappedBy: [], requirementTexts: [], labels: [],
      parts: { requirements: null, keywords: null, seniority: null, langEdu: null },
    });
  });

  it.each([
    ["intern", 0], ["junior", 0], ["mid", 0.5], ["senior", 1], ["lead", 0.5],
  ] as const)("scores CV seniority %s against senior", (cvSeniority, points) => {
    const score = computeMatchScore({ ...input, cvSeniority });
    expect(score.parts.seniority).toEqual({ points, max: 10 });
  });

  it.each([null, "unknown"] as const)("omits seniority when the CV level is %s", (cvSeniority) => {
    expect(computeMatchScore({ ...input, cvSeniority }).parts.seniority).toBeNull();
  });

  it("scores language and education labels without including other categories", () => {
    const score = computeMatchScore({
      ...input, labels: labels.map((label) => {
        if (label.ref === "r0" || label.ref === "r3") return { ...label, status: "missing" };
        if (label.ref === "r2") return { ...label, status: "partial" };
        return label;
      }),
    });
    expect(score.parts.langEdu).toEqual({ points: 0.25, max: 10 });
  });

  it("counts unconfirmed inferred labels as partial until kept, without changing labels", () => {
    const inferredLabels = labels.map((label) => ({ ...label, inferred: true }));
    const unconfirmed = computeMatchScore({ ...input, labels: inferredLabels });
    expect(unconfirmed).toMatchObject({ total: 55, capped: false, labels: inferredLabels });
    expect(unconfirmed.parts.requirements?.points).toBe(0.5);
    expect(unconfirmed.parts.keywords?.points).toBe(0.5);
    expect(unconfirmed.parts.langEdu?.points).toBe(0.5);
    expect(computeMatchScore({
      ...input, labels: inferredLabels, keptInferred: new Set(inferredLabels.map((label) => label.ref)),
    }).total).toBe(100);
    expect(inferredLabels.every((label) => label.status === "met")).toBe(true);
  });

  it("counts partial keywords as half and missing keywords as zero", () => {
    const score = computeMatchScore({
      ...input, job: { ...job, requirements: [], seniority: "unknown" },
      labels: [
        { ...labels[4]!, status: "partial" },
        { ...labels[4]!, ref: "React", status: "missing" },
      ],
    });
    expect(score.parts.keywords).toEqual({ points: 0.25, max: 100 });
    expect(score).toMatchObject({ total: 25, band: "low", capped: false });
  });

  it("treats an unlabelled requirement as missing instead of reporting full coverage", () => {
    const score = computeMatchScore({ ...input, labels: labels.filter((label) => label.ref !== "r0") });
    expect(score.parts.requirements?.points).toBe(2 / 3);
    expect(score).toMatchObject({ total: 69, capped: true });
  });
});

describe("what a label is worth, and how a screen shows it", () => {
  const one = (change: Partial<MatchLabel>): MatchLabel => ({ ...labels[0]!, ...change });
  it.each([
    ["met", false, 1, "met"],
    ["met", true, 0.5, "partial"],
    ["partial", false, 0.5, "partial"],
    ["similar", false, 0.5, "partial"],
    ["similar", true, 0.5, "partial"],
    ["missing", false, 0, "missing"],
    ["missing", true, 0, "missing"],
  ] as const)("%s (guess: %s) is worth %s and shows as %s", (status, inferred, worth, state) => {
    expect(labelWorth(one({ status, inferred }))).toBe(worth);
    expect(labelState(one({ status, inferred }))).toBe(state);
  });

  it("shows no label as missing", () => {
    expect(labelWorth(undefined)).toBe(0);
    expect(labelState(undefined)).toBe("missing");
  });
});

describe("bandOf", () => {
  it.each([
    [100, "excellent"], [85, "excellent"], [84, "strong"], [70, "strong"],
    [69, "fair"], [50, "fair"], [49, "low"], [0, "low"],
  ] as const)("maps %s to %s", (total, band) => {
    expect(bandOf(total)).toBe(band);
  });
});

describe("the level the score read", () => {
  it("is kept on the score, so a later score of the same career can reuse it", () => {
    expect(computeMatchScore(input).cvSeniority).toBe("senior");
    expect(MatchScoreSchema.parse(computeMatchScore(input)).cvSeniority).toBe("senior");
  });

  it("is left out when none was read, and a score stored before levels were kept still parses", () => {
    const score = computeMatchScore({ ...input, cvSeniority: null });
    expect("cvSeniority" in score).toBe(false);
    expect(MatchScoreSchema.safeParse(score).success).toBe(true);
  });
});

describe("the CV the score read", () => {
  it("is kept as its hash when given, and the score parses with it", () => {
    const score = computeMatchScore({ ...input, cvHash: "0123456789abcdef" });
    expect(score).toMatchObject({ policy: "match/2", cvHash: "0123456789abcdef" });
    expect(MatchScoreSchema.parse(score).cvHash).toBe("0123456789abcdef");
    expect("cvHash" in computeMatchScore(input)).toBe(false);
  });
});

describe("fallen", () => {
  const withLabel = (ref: string, change: Partial<MatchLabel>) =>
    computeMatchScore({ ...input, labels: labels.map((label) => (label.ref === ref ? { ...label, ...change } : label)) });
  const before = computeMatchScore(input);

  it("names nothing when the total did not end lower", () => {
    expect(fallen(before, before)).toEqual([]);
    // A weaker label inside a total that held (the other score was weaker elsewhere) is not a loss.
    expect(fallen(withLabel("r0", { status: "missing", evidence: null }), withLabel("r1", { status: "partial" }))).toEqual([]);
    expect(fallen(null, before)).toEqual([]);
    expect(fallen(before, null)).toEqual([]);
  });

  it("compares nothing across policies: a match/1 score and a lower match/2 one name nothing", () => {
    const now = withLabel("r0", { status: "missing", evidence: null });
    expect(fallen(before, now)).not.toEqual([]);
    expect(fallen({ ...before, policy: "match/1" }, now)).toEqual([]);
  });

  it("names the requirement that counts for less, in the ad's words", () => {
    expect(fallen(before, withLabel("r1", { status: "partial" }))).toEqual([{ ref: "r1", kind: "requirement", text: "React" }]);
    expect(fallen(before, withLabel("r0", { status: "missing", evidence: null }))).toEqual([{ ref: "r0", kind: "requirement", text: "TypeScript" }]);
  });

  it("counts a guess as half: a match that became a guess fell, a guess that became a partial match did not", () => {
    expect(fallen(before, withLabel("r1", { inferred: true }))).toEqual([{ ref: "r1", kind: "requirement", text: "React" }]);
    const guessed = withLabel("r1", { inferred: true });
    const lower = computeMatchScore({ ...input, labels: labels.map((label) =>
      label.ref === "r1" ? { ...label, status: "partial" as const } : label.ref === "r3" ? { ...label, status: "missing" as const, evidence: null } : label) });
    expect(fallen(guessed, lower).map((item) => item.ref)).toEqual(["r3"]);
  });

  it("names a keyword by its own words, matched whatever its letter case", () => {
    const now = computeMatchScore({ ...input, labels: labels.map((label) =>
      label.kind === "keyword" ? { ...label, ref: "k:typescript", status: "missing" as const, evidence: null } : label) });
    const then = computeMatchScore({ ...input, labels: labels.map((label) => (label.kind === "keyword" ? { ...label, ref: "k:TypeScript" } : label)) });
    expect(fallen(then, now)).toEqual([{ ref: "k:typescript", kind: "keyword", text: "typescript" }]);
  });

  it("does not compare requirements once the ad's lines changed, and names a new keyword the CV does not show", () => {
    const otherAd = { ...job, requirements: job.requirements.map((requirement, index) => (index === 1 ? { ...requirement, text: "Vue" } : requirement)) };
    const now = computeMatchScore({ ...input, job: otherAd, labels: [
      ...labels.map((label) => (label.ref === "r1" ? { ...label, status: "missing" as const, evidence: null } : label)),
      { ref: "k:Vue", kind: "keyword", status: "missing", evidence: null, inferred: false },
    ] });
    expect(fallen(before, now)).toEqual([{ ref: "k:Vue", kind: "keyword", text: "Vue" }]);
  });
});
