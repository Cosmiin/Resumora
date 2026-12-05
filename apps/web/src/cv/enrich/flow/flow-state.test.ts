import { describe, expect, it } from "vitest";
import { ANALYSIS_POLICY, type QuestionV2, type RoleResult, type WriteRoleAnswer } from "@resumora/shared";
import { counter, flowReducer, initialFlow, olderRoles, type FlowAction, type FlowState } from "./flow-state.ts";

const question = (id: string, gain: number): QuestionV2 => ({
  id, lineId: "b1", reason: "", topic: "livrări", text: "Despre livrări: ce s-a schimbat?", gain,
  parts: [{ criterion: "result", lineId: "b1", prompt: "Ce s-a schimbat?", options: ["cu 10% mai repede"] }],
});
const result = (roleId: string, score: number | null, questions: QuestionV2[]): RoleResult => ({
  roleId, fingerprint: `fp-${roleId}`, policy: ANALYSIS_POLICY, score, bullets: [], questions: [], roleQuestions: [],
  analysis: {
    lines: [],
    marks: {
      what: { mark: "clear" }, result: { mark: "missing", lines: [], why: "" }, tools: { mark: "clear" }, size: { mark: "clear" }, form: { mark: "clear" },
    },
    questions,
  },
} as unknown as RoleResult);
const written = (roleId: string): WriteRoleAnswer => ({
  lines: [], flaggedUnclear: [], flaggedSupport: [], explanation: "", skipped: [], scoreBefore: 60, scoreAfter: 85, drop: false, result: result(roleId, 85, []),
});
const run = (state: FlowState, ...actions: FlowAction[]) => actions.reduce(flowReducer, state);

/** Four roles, most recent first: r1 and r2 have questions, r3 has none, r4 has two. */
function analysed(): FlowState {
  const start = run(initialFlow(["r1", "r2", "r3", "r4"]),
    ...["r1", "r2", "r3", "r4"].map((roleId): FlowAction => ({ type: "shaped", roleId, proposals: [] })),
    { type: "rolesDone" });
  expect(start.stage).toEqual({ kind: "analysis" });
  return run(start,
    { type: "analysed", roleId: "r1", result: result("r1", 60, [question("q1", 25)]) },
    { type: "analysed", roleId: "r2", result: result("r2", 70, [question("q1", 15)]) },
    { type: "analysed", roleId: "r3", result: result("r3", 100, []) },
    { type: "analysed", roleId: "r4", result: result("r4", 40, [question("q1", 25), question("q2", 15)]) });
}

describe("flowReducer", () => {
  it("waits on the roles screen until every role's proposals are in", () => {
    const s = run(initialFlow(["r1", "r2"]), { type: "shaped", roleId: "r1", proposals: [] });
    expect(s.stage).toEqual({ kind: "roles" });
    expect(s.proposals.r2).toBeNull();
  });

  it("asks the two most recent roles with questions, one after the other, then shows the final screen", () => {
    let s = analysed();
    expect(s.queue).toEqual(["r1", "r2"]);
    expect(s.stage).toEqual({ kind: "questions", roleId: "r1" });
    expect(counter(s)).toEqual({ step: "improve", index: 1, total: 2, phase: "questions" });
    s = run(s, { type: "writing", roleId: "r1", answers: [] }, { type: "written", roleId: "r1", answer: written("r1") });
    expect(s.stage).toEqual({ kind: "approval", roleId: "r1" });
    expect(counter(s)).toEqual({ step: "improve", index: 1, total: 2, phase: "approval" });
    s = run(s, { type: "approved", roleId: "r1", result: result("r1", 85, []) });
    expect(s.stage).toEqual({ kind: "questions", roleId: "r2" });
    s = run(s, { type: "writing", roleId: "r2", answers: [] }, { type: "written", roleId: "r2", answer: written("r2") }, { type: "approved", roleId: "r2", result: result("r2", 85, []) });
    expect(s.stage).toEqual({ kind: "final" });
    expect(s.before).toEqual({ r1: 60, r2: 70, r3: 100, r4: 40 });
    expect(s.outcome).toEqual({ r1: "approved", r2: "approved" });
  });

  it("moves on when every question of a role is skipped", () => {
    const s = run(analysed(), { type: "skipRole", roleId: "r1" });
    expect(s.outcome.r1).toBe("skipped");
    expect(s.stage).toEqual({ kind: "questions", roleId: "r2" });
  });

  it("offers the older roles with their summed gains, and a picked one is appended to the count", () => {
    let s = run(analysed(), { type: "skipRole", roleId: "r1" }, { type: "skipRole", roleId: "r2" });
    expect(s.stage).toEqual({ kind: "final" });
    expect(olderRoles(s)).toEqual([{ roleId: "r4", gain: 40 }]);
    s = run(s, { type: "pickOlder", roleId: "r4" });
    expect(s.stage).toEqual({ kind: "questions", roleId: "r4" });
    expect(counter(s)).toEqual({ step: "improve", index: 3, total: 3, phase: "questions" });
    expect(olderRoles(s)).toEqual([]);
  });

  it("goes straight to Final for a CV with no roles", () => {
    expect(flowReducer(initialFlow([]), { type: "rolesDone" }).stage).toEqual({ kind: "final" });
  });

  it("asks a skipped role again from Final", () => {
    let s = run(analysed(), { type: "skipRole", roleId: "r1" }, { type: "skipRole", roleId: "r2" });
    s = run(s, { type: "retake", roleId: "r1" });
    expect(s.stage).toEqual({ kind: "questions", roleId: "r1" });
    expect(s.outcome.r1).toBeUndefined();
    expect(counter(s)).toEqual({ step: "improve", index: 1, total: 2, phase: "questions" });
    s = run(s, { type: "skipRole", roleId: "r1" });
    expect(s.stage).toEqual({ kind: "final" });
  });

  it("analyses a role again after a 409 on write, and shows its questions once the new analysis is in", () => {
    let s = run(analysed(), { type: "writing", roleId: "r1", answers: [] }, { type: "reanalyse", roleId: "r1" });
    expect(s.stage).toEqual({ kind: "questions", roleId: "r1" });
    expect(s.analyses.r1).toEqual({ state: "loading" });
    s = run(s, { type: "analysed", roleId: "r1", result: result("r1", 55, [question("q1", 25)]) });
    expect(s.analyses.r1).toMatchObject({ state: "ready" });
    // the "before" score stays the one from the first analysis
    expect(s.before.r1).toBe(60);
  });

  it("moves on after an approval whose new score could not be had, and marks that analysis failed", () => {
    const s = run(analysed(), { type: "writing", roleId: "r1", answers: [] }, { type: "written", roleId: "r1", answer: written("r1") }, { type: "approvedUnscored", roleId: "r1" });
    expect(s.stage).toEqual({ kind: "questions", roleId: "r2" });
    expect(s.analyses.r1).toEqual({ state: "failed" });
    expect(s.outcome.r1).toBe("approved");
  });

  it("goes back to the questions when writing fails, with the error kept", () => {
    const s = run(analysed(), { type: "writing", roleId: "r1", answers: [] }, { type: "writeFailed", roleId: "r1" });
    expect(s.stage).toEqual({ kind: "questions", roleId: "r1" });
    expect(s.writeFailed.r1).toBe(true);
    expect(run(s, { type: "writing", roleId: "r1", answers: [] }).writeFailed.r1).toBeUndefined();
  });

  it("goes straight to the final screen when no role has questions, and when an analysis failed it still finishes", () => {
    const s = run(initialFlow(["r1", "r2"]), { type: "shaped", roleId: "r1", proposals: [] }, { type: "shaped", roleId: "r2", proposals: [] },
      { type: "rolesDone" }, { type: "analysed", roleId: "r1", result: result("r1", 100, []) }, { type: "analysisFailed", roleId: "r2" });
    expect(s.stage).toEqual({ kind: "final" });
    expect(counter(s)).toEqual({ step: "final" });
  });
});
