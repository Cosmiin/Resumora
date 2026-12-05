import { describe, expect, it } from "vitest";
import { ANALYSIS_POLICY, buildCoverage, type Grade, type RoleResult } from "@resumora/shared";
import { scoreLifts } from "./score-lifts.ts";

type G = { contribution?: Grade; clarity?: Grade; specificity?: Grade; impact?: Grade; concise?: Grade; issue?: RoleResult["bullets"][number]["issue"] };

function role(id: string, bullets: G[], model: { tools?: "shown" | "applies"; scale?: "shown" | "applies" } = {}): RoleResult {
  const full = bullets.map((b, i) => ({
    id: `${id}b${i}`, score: 0, contribution: b.contribution ?? "specific", clarity: b.clarity ?? "specific", specificity: b.specificity ?? "specific",
    impact: b.impact ?? "specific", concise: b.concise ?? "specific", issue: b.issue ?? "none", tip: null, question: null,
  }));
  const coverage = buildCoverage(full, {
    tools: model.tools ?? "shown", scale: model.scale ?? "shown",
    leadership: "na", seniority: "na", people: "na", domain: "na",
  });
  return { roleId: id, policy: "score/12", fingerprint: "x", score: 50, bullets: full, nextStep: null, questions: [], roleQuestions: [], thin: false, coverage };
}

const analysed = (over: Partial<RoleResult> = {}): RoleResult => ({
  roleId: "r1", policy: ANALYSIS_POLICY, fingerprint: "x", score: 64, bullets: [], nextStep: null, questions: [], roleQuestions: [], thin: false,
  analysis: {
    lines: [
      { id: "b1", own: "vague", size: "no", tool: "none" }, { id: "b2", own: "yes", size: "yes", tool: "n/a" },
      { id: "b3", own: "yes", size: "no", tool: "generic" }, { id: "b4", own: "yes", size: "yes", tool: "named" },
      { id: "b5", own: "yes", size: "yes", tool: "generic" },
    ],
    marks: {
      what: { mark: "partial", lines: ["b1"], why: "" }, result: { mark: "partial", lines: ["b2"], why: "" },
      tools: { mark: "partial", lines: ["b1", "b3", "b5"], why: "" }, size: { mark: "clear", lines: ["b1", "b3"], why: "" },
      form: { mark: "clear", lines: [], why: "" },
    },
    questions: [
      { id: "q1", lineId: "b1", reason: "", topic: "tasks", text: "About the tasks: what did you do?", gain: 20, parts: [{ criterion: "what", lineId: "b1", prompt: "What did you do?", options: [] }] },
      { id: "q2", lineId: "b3", reason: "", topic: "rota", text: "About the rota: which tool?", gain: 8, parts: [{ criterion: "tools", lineId: "b3", prompt: "Which tool?", options: [] }] },
    ],
  },
  ...over,
});

describe("scoreLifts with score/16 results", () => {
  it("counts what each role's questions could add, by criterion and by the role's weight, with the lines each gap points to", () => {
    const two = new Map([["r1", analysed()], ["r2", analysed({ roleId: "r2" })]]);
    expect(scoreLifts(two, new Map([["r1", 1], ["r2", 1]]))).toEqual([
      { kind: "contribution", step: "questions", points: 20, count: 2, of: 10 },
      { kind: "tools", step: "questions", points: 8, count: 2, of: 2 },
    ]);
    // A role whose questions are all answered adds nothing.
    const done = analysed({ analysis: { ...analysed().analysis!, questions: [] } });
    expect(scoreLifts(new Map([["r1", done]]), new Map([["r1", 1]]))).toEqual([]);
  });
});

describe("scoreLifts", () => {
  it("a role with nothing missing loses no points", () => {
    expect(scoreLifts(new Map([["r1", role("r1", [{}, {}, {}])]]), new Map())).toEqual([]);
  });

  it("no result anywhere costs the line points and the Results item, and is sent to the questions", () => {
    const lifts = scoreLifts(new Map([["r1", role("r1", [{ impact: "missing" }, { impact: "missing" }])]]), new Map());
    // Lines: 20 of 100 on every bullet, times 0.6 = 12. Results not on the page: 10. Together 22.
    expect(lifts).toEqual([{ kind: "results", step: "questions", points: 22, count: 2, of: 2 }]);
  });

  it("tools and scale not on the page are counted per role, and tools go to the lines step", () => {
    const lifts = scoreLifts(new Map([
      ["r1", role("r1", [{}], { tools: "applies", scale: "applies" })],
      ["r2", role("r2", [{}], { tools: "applies" })],
    ]), new Map([["r1", 1], ["r2", 1]]));
    expect(lifts).toEqual([
      { kind: "tools", step: "lines", points: 10, count: 2, of: 2 },
      { kind: "scale", step: "questions", points: 5, count: 1, of: 2 },
    ]);
  });

  it("weighs the most recent role more, as the score does", () => {
    const results = new Map([
      ["r1", role("r1", [{}], { tools: "applies" })],
      ["r2", role("r2", [{}])],
    ]);
    // r1 counts 3 times, r2 twice: 10 × 3/5 = 6.
    expect(scoreLifts(results, new Map([["r1", 3], ["r2", 2]]))[0]).toMatchObject({ kind: "tools", points: 6 });
  });

  it("a repeated or placeholder line loses all its points; a line with no part of the person also loses being short", () => {
    const lifts = scoreLifts(new Map([["r1", role("r1", [{ issue: "duplicate" }, { contribution: "missing" }, {}, {}])]]), new Map());
    const by = Object.fromEntries(lifts.map((l) => [l.kind, l]));
    // Duplicate: 100 × 0.6 / 4 = 15. No contribution: (30 + 10) × 0.6 / 4 = 6.
    expect(by.weak).toMatchObject({ points: 15, count: 1, of: 4, step: "lines" });
    expect(by.contribution).toMatchObject({ points: 6, count: 1, of: 3 });
    expect(by.concise).toBeUndefined();
    expect(lifts[0]!.kind).toBe("weak");
  });

  it("leaves out roles with no score", () => {
    const none = { ...role("r1", [{ impact: "missing" }]), score: null };
    expect(scoreLifts(new Map([["r1", none]]), new Map())).toEqual([]);
  });
});
