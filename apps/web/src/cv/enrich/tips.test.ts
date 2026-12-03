import { afterEach, describe, expect, it } from "vitest";
import type { RoleResult } from "@resumora/shared";
import { setLanguage } from "../../i18n/language.ts";
import { nextStepOf } from "./RoleScoreList.tsx";
import { lineTip } from "./tips.ts";

type Line = RoleResult["bullets"][number];

const line = (over: Partial<Line> = {}): Line => ({
  id: "b2", score: 80, contribution: "specific", clarity: "specific", specificity: "specific", impact: "missing", concise: "specific",
  issue: "impact", tip: null, question: null, ...over,
});
const said = { text: "10–25", line: 1, impact: "specific" } as const;

const shown = { actions: "shown", tools: "shown", results: "shown", scale: "shown", leadership: "na", seniority: "na", people: "na", domain: "na" } as const;
const result = (bullets: Line[], next: Line): RoleResult => ({
  roleId: "r1", policy: "score/15", fingerprint: "fp", score: 90, bullets, nextStep: { bulletId: next.id, issue: next.issue, tip: next.tip },
  questions: [], roleQuestions: [], thin: false, lines: 90,
  coverage: { score: 100, marks: shown, shape: { amount: true, repeats: true, order: true } },
});

afterEach(() => setLanguage("en"));

describe("lineTip", () => {
  it("tells where the number already is, in English and in Romanian", () => {
    setLanguage("en");
    expect(lineTip(line({ said }))).toBe("“10–25” is already in line 1. Say it once.");
    setLanguage("ro");
    expect(lineTip(line({ said: { ...said, line: 3 } }))).toBe("„10–25” e deja în rândul 3. Spune-l o singură dată.");
  });

  it("says it in place of a tip that asks for a result", () => {
    setLanguage("en");
    expect(lineTip(line({ said: { ...said, impact: "partial" }, tip: "Say what changed." }))).toBe("“10–25” is already in line 1. Say it once.");
  });

  it("keeps the grader's tip when another part of the line is the bigger gap", () => {
    setLanguage("en");
    expect(lineTip(line({ said, score: 70, specificity: "partial", issue: "specificity", tip: "Name the reports." }))).toBe("Name the reports.");
  });

  it("gives an unmarked line its tip as before", () => {
    setLanguage("en");
    expect(lineTip(line({ tip: "Say what changed." }))).toBe("Say what changed.");
    expect(lineTip(line())).toBe("Add the result: what changed, by how much, or why it mattered.");
  });
});

describe("a role's next step", () => {
  it("is the new sentence when the next step is a line that says a number again", () => {
    setLanguage("en");
    const marked = line({ said });
    expect(nextStepOf(result([line({ id: "b1", score: 100, impact: "specific", issue: "none" }), marked], marked))).toBe("“10–25” is already in line 1. Say it once.");
  });

  it("is the grader's tip for an unmarked line, and for a next step whose line is not in the result", () => {
    setLanguage("en");
    const plain = line({ tip: "Say who used the report." });
    expect(nextStepOf(result([plain], plain))).toBe("Say who used the report.");
    expect(nextStepOf(result([], plain))).toBe("Say who used the report.");
  });
});
