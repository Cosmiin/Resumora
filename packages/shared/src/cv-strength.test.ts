import { describe, expect, it } from "vitest";
import { emptyCv, type CvContent, type Grade, type RoleResult } from "./index.ts";
import { criteriaOf, fellRoles, improvements, strengths, tipOf } from "./cv-strength.ts";

type Grades = [Grade, Grade, Grade, Grade, Grade];
const line = (id: string, score: number, [contribution, clarity, specificity, impact, concise]: Grades) =>
  ({ id, score, contribution, clarity, specificity, impact, concise, issue: "none" as const, tip: null, question: null });
const result = (roleId: string, score: number | null, bullets: RoleResult["bullets"]): RoleResult =>
  ({ roleId, policy: "score/12", fingerprint: "f", score, bullets, nextStep: null, questions: [], roleQuestions: [], thin: false });
const role = (id: string, title: string, lines: [string, string][]) => ({ id, company: "Acme", title, location: "", startDate: "2022-01", endDate: "", current: true,
  description: "", notes: [], bullets: lines.map(([bulletId, text]) => ({ id: bulletId, text })) });
const cv: CvContent = { ...emptyCv("en"), experience: [
  role("r1", "Accountant", [["a", "Post about 180 supplier invoices a month in SAGA"], ["b", "Helped with the monthly close"], ["n", "Cut the monthly close from 6 days to 4 by checking documents weekly"]]),
  role("r2", "Assistant", [["c", "Checked invoices against orders"]]),
] };

const before = [
  result("r1", 55, [line("a", 60, ["specific", "specific", "partial", "missing", "specific"]), line("b", 30, ["partial", "partial", "missing", "missing", "specific"])]),
  result("r2", 70, [line("c", 70, ["specific", "specific", "partial", "partial", "specific"])]),
];
const after = [
  result("r1", 80, [line("a", 80, ["specific", "specific", "specific", "missing", "specific"]), line("b", 30, ["partial", "partial", "missing", "missing", "specific"]),
    line("n", 100, ["specific", "specific", "specific", "specific", "specific"])]),
  result("r2", 64, [line("c", 60, ["specific", "partial", "partial", "partial", "specific"])]),
];

describe("criteriaOf", () => {
  it("gives, per check, the share of the points the CV's lines earn on it", () => {
    // contribution: specific, partial, specific = 2.5 of 3; impact: missing, missing, partial = 0.5 of 3.
    expect(criteriaOf(before)).toEqual({ contribution: 83, clarity: 83, specificity: 33, impact: 17, concise: 100 });
    expect(criteriaOf(after)!.impact).toBe(38);
  });

  it("has nothing to say without graded lines, and reads an older result without a length grade as short enough", () => {
    expect(criteriaOf([])).toBeNull();
    expect(criteriaOf([result("r1", null, [])])).toBeNull();
    const graded: RoleResult["bullets"][number] = line("a", 60, ["specific", "specific", "partial", "missing", "specific"]);
    delete graded.concise;
    const old = result("r1", 60, [graded]);
    expect(criteriaOf([old])!.concise).toBe(100);
  });
});

describe("improvements", () => {
  it("names the lines that gained the most, each with the check that moved it, and a new line as new", () => {
    expect(improvements(before, after, cv)).toEqual([
      { roleId: "r1", bulletId: "n", text: "Cut the monthly close from 6 days to 4 by checking documents weekly", from: null, to: 100, criterion: "impact" },
      { roleId: "r1", bulletId: "a", text: "Post about 180 supplier invoices a month in SAGA", from: 60, to: 80, criterion: "specificity" },
    ]);
  });

  it("leaves out a line that is no longer on the CV, and keeps to the number asked for", () => {
    const without = { ...cv, experience: [{ ...cv.experience[0]!, bullets: cv.experience[0]!.bullets.filter((bullet) => bullet.id !== "n") }, cv.experience[1]!] };
    expect(improvements(before, after, without).map((item) => item.bulletId)).toEqual(["a"]);
    expect(improvements(before, after, cv, 1)).toHaveLength(1);
  });
});

describe("strengths and the tip", () => {
  it("names the checks the CV is strong on, the strongest first, two at most", () => {
    expect(strengths({ contribution: 83, clarity: 90, specificity: 33, impact: 17, concise: 100 })).toEqual(["concise", "clarity"]);
    expect(strengths({ contribution: 60, clarity: 60, specificity: 33, impact: 17, concise: 70 })).toEqual([]);
  });

  it("gives one tip: the weakest check and the line that most lacks it", () => {
    expect(tipOf(after, cv)).toEqual({ criterion: "impact", roleId: "r1", bulletId: "a", text: "Post about 180 supplier invoices a month in SAGA" });
    const strong = [result("r1", 100, [line("a", 100, ["specific", "specific", "specific", "specific", "specific"])])];
    expect(tipOf(strong, cv)).toBeNull();
  });
});

describe("fellRoles", () => {
  it("names the roles whose score ended lower than before the round", () => {
    const now = new Map<string, number | null>([["r1", 80], ["r2", 64], ["r3", null]]);
    const was = new Map<string, number | null>([["r1", 55], ["r2", 70], ["r3", 40]]);
    expect(fellRoles(was, now)).toEqual([{ roleId: "r2", from: 70, to: 64 }]);
    expect(fellRoles(new Map(), now)).toEqual([]);
  });
});
