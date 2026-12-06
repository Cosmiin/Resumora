import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  ANALYSIS_POLICY, analysisFingerprint, emptyCv, type CvContent, type Experience, type QuestionV2, type RoleResult, type ShapeProposal, type WriteAnswer,
} from "@resumora/shared";
import { ApiClientError } from "../../../lib/api-error.ts";

const api = vi.hoisted(() => ({ shapeRole: vi.fn(), shapeAhead: vi.fn(), analyzeRole: vi.fn(), writeRole: vi.fn() }));
vi.mock("../enrich-api.ts", () => api);

import { useEnrichFlow } from "./useEnrichFlow.ts";
import { clearShapes, prepareShape } from "./shape-ahead.ts";

const role = (id: string, texts: string[]): Experience => ({
  id, company: "Logis", title: "Coordonator", location: "", startDate: "2020-01", endDate: "2023-12", current: false,
  description: "", notes: [], bullets: texts.map((text, i) => ({ id: `${id}b${i + 1}`, text })),
});
const cv: CvContent = { ...emptyCv("ro"), experience: [role("r1", ["Am coordonat livrările.", "Am gestionat stocurile."]), role("r2", ["Am predat cursuri."])] };
const question: QuestionV2 = {
  id: "q1", lineId: "r1b1", reason: "", topic: "livrări", text: "Despre livrări: ce s-a schimbat?", gain: 25,
  parts: [{ criterion: "result", lineId: "r1b1", prompt: "Ce s-a schimbat?", options: ["cu 10% mai repede"] }],
};
const result = (roleId: string, questions: QuestionV2[] = [question]) => ({
  roleId, fingerprint: "x", policy: ANALYSIS_POLICY, score: 60, bullets: [], questions: [], roleQuestions: [],
  analysis: { lines: [], marks: {}, questions },
}) as unknown as RoleResult;
const skip: WriteAnswer = { questionId: "q1", criterion: "result", lineId: "r1b1", text: "", kind: "skip" };

function mount() {
  const dispatch = vi.fn();
  const waitForSave = vi.fn(() => Promise.resolve());
  const hook = renderHook(() => useEnrichFlow({ cv, dispatch, waitForSave, roleIds: ["r1", "r2"] }));
  return { ...hook, dispatch };
}
async function toQuestions(h: ReturnType<typeof mount>) {
  await waitFor(() => expect(h.result.current.state.proposals.r2).not.toBeNull());
  await act(() => h.result.current.accept({}));
  await waitFor(() => expect(h.result.current.state.stage).toEqual({ kind: "questions", roleId: "r1" }));
}

beforeEach(() => {
  vi.resetAllMocks();
  clearShapes();
  api.shapeRole.mockResolvedValue({ proposals: [] });
  api.analyzeRole.mockImplementation((roleId: string) => Promise.resolve(result(roleId)));
});

describe("useEnrichFlow", () => {
  it("takes the proposals asked ahead after upload, with no new request for that role", async () => {
    const merge: ShapeProposal = { id: "p1", kind: "merge", lines: ["r1b1", "r1b2"], newLines: ["Am coordonat livrările și stocurile."], reason: "" };
    api.shapeAhead.mockResolvedValue({ proposals: [merge] });
    prepareShape("imp-1", "r1", analysisFingerprint(cv.experience[0]!, "ro"));
    expect(api.shapeAhead).toHaveBeenCalledWith("imp-1", "r1", analysisFingerprint(cv.experience[0]!, "ro"));
    const h = mount();
    await waitFor(() => expect(h.result.current.state.proposals.r1).toEqual([merge]));
    await waitFor(() => expect(h.result.current.state.proposals.r2).toEqual([]));
    expect(api.shapeRole.mock.calls.map(([id]) => id)).toEqual(["r2"]);
  });

  it("asks again when the proposals asked ahead failed, or were asked for an older text of the role", async () => {
    let fail!: (e: unknown) => void;
    api.shapeAhead.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    prepareShape("imp-1", "r1", analysisFingerprint(cv.experience[0]!, "ro"));
    api.shapeAhead.mockResolvedValue({ proposals: [] });
    prepareShape("imp-1", "r2", "an older fingerprint");
    const h = mount();
    fail(new ApiClientError(502, "ai_failed", "x"));
    await waitFor(() => expect(h.result.current.state.proposals.r2).toEqual([]));
    await waitFor(() => expect(h.result.current.state.proposals.r1).toEqual([]));
    expect(api.shapeRole.mock.calls.map(([id]) => id).sort()).toEqual(["r1", "r2"]);
  });

  it("asks for each role's proposals with its analysis fingerprint, then applies an accepted merge and analyses every role", async () => {
    const merge: ShapeProposal = { id: "p1", kind: "merge", lines: ["r1b1", "r1b2"], newLines: ["Am coordonat livrările și stocurile."], reason: "" };
    api.shapeRole.mockImplementation((roleId: string) => Promise.resolve({ proposals: roleId === "r1" ? [merge] : [] }));
    const h = mount();
    await waitFor(() => expect(h.result.current.state.proposals.r1).toEqual([merge]));
    expect(api.shapeRole).toHaveBeenCalledWith("r1", analysisFingerprint(cv.experience[0]!, "ro"));
    await act(() => h.result.current.accept({ r1: [merge] }));
    expect(h.dispatch).toHaveBeenCalledWith({ type: "applyRoleChanges", roleId: "r1", changes: [
      expect.objectContaining({ kind: "bullet", bulletId: "r1b1", text: "Am coordonat livrările și stocurile." }),
      expect.objectContaining({ kind: "remove", bulletId: "r1b2" }),
    ] });
    await waitFor(() => expect(api.analyzeRole).toHaveBeenCalledTimes(2));
  });

  it("never calls write when every part was skipped, and goes to the next role", async () => {
    const h = mount();
    await toQuestions(h);
    await act(() => h.result.current.sendAnswers("r1", [skip]));
    expect(api.writeRole).not.toHaveBeenCalled();
    expect(h.result.current.state.stage).toEqual({ kind: "questions", roleId: "r2" });
  });

  it("analyses the role again when write answers 409, and shows its questions again", async () => {
    api.writeRole.mockRejectedValue(new ApiClientError(409, "not_saved", "Not saved"));
    const h = mount();
    await toQuestions(h);
    await act(() => h.result.current.sendAnswers("r1", [{ ...skip, text: "cu 10% mai repede", kind: "option" }]));
    expect(api.writeRole).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(api.analyzeRole).toHaveBeenCalledTimes(3));
    expect(h.result.current.state.stage).toEqual({ kind: "questions", roleId: "r1" });
    expect(h.result.current.state.analyses.r1).toMatchObject({ state: "ready" });
  });

  it("saves the approval's actions, asks for the score once, and goes to the next role", async () => {
    api.writeRole.mockResolvedValue({ lines: [], flaggedUnclear: [], flaggedSupport: [], explanation: "", skipped: [], scoreBefore: 60, scoreAfter: 85, drop: false, result: result("r1", []) });
    const h = mount();
    await toQuestions(h);
    await act(() => h.result.current.sendAnswers("r1", [{ ...skip, text: "cu 10% mai repede", kind: "option" }]));
    expect(h.result.current.state.stage).toEqual({ kind: "approval", roleId: "r1" });
    expect(h.result.current.state.sent.r1).toEqual([{ ...skip, text: "cu 10% mai repede", kind: "option" }]);
    const edit = { type: "applyRoleChanges" as const, roleId: "r1", changes: [{ id: "c1", kind: "bullet" as const, bulletId: "r1b1", text: "Am coordonat livrările zilnice." }] };
    await act(() => h.result.current.approve("r1", [edit]));
    expect(h.dispatch).toHaveBeenCalledWith(edit);
    expect(api.analyzeRole).toHaveBeenCalledTimes(3);
    expect(h.result.current.state.stage).toEqual({ kind: "questions", roleId: "r2" });
    expect(h.result.current.state.outcome.r1).toBe("approved");
  });

  it("asks again while the AI is busy, and shows the role's error when write fails otherwise", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.analyzeRole
      .mockRejectedValueOnce(new ApiClientError(503, "ai_busy", "Busy"))
      .mockImplementation((roleId: string) => Promise.resolve(result(roleId)));
    api.writeRole.mockRejectedValue(new ApiClientError(502, "ai_bad_answer", "Bad"));
    const h = mount();
    await waitFor(() => expect(h.result.current.state.proposals.r2).not.toBeNull());
    await act(() => h.result.current.accept({}));
    await act(() => vi.advanceTimersByTimeAsync(2500));
    await waitFor(() => expect(h.result.current.state.stage).toEqual({ kind: "questions", roleId: "r1" }));
    expect(h.result.current.busy).toBe(true);
    await act(() => h.result.current.sendAnswers("r1", [{ ...skip, text: "x", kind: "free" }]));
    expect(h.result.current.state.writeFailed.r1).toBe(true);
    vi.useRealTimers();
  });
});
