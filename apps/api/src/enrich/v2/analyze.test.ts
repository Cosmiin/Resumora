import { beforeEach, describe, expect, it } from "vitest";
import { ANALYSIS_POLICY, analysisFingerprint, emptyCv, type Experience, type LineFact } from "@resumora/shared";
import { memoryCvRepo } from "../../cv/memory-repo.ts";
import { ApiError } from "../../errors.ts";
import { fakeModel } from "../fake-model.ts";
import { memoryInsightsRepo } from "../memory-repo.ts";
import { analyzeRole } from "./analyze.ts";

const role = (texts: string[], over: Partial<Experience> = {}): Experience => ({
  id: "r1", company: "Spitalul Județean", title: "Asistentă ATI", location: "", startDate: "2019-01", endDate: "", current: true,
  description: "", notes: [], bullets: texts.map((text, i) => ({ id: `b${i + 1}`, text })), ...over,
});
const three = role(["Monitorizez pacienții ventilați din secție.", "Pregătesc tratamentul pentru tura de noapte.", "Am participat la instruirea asistenților noi."]);

let cv: ReturnType<typeof memoryCvRepo>;
let insights: ReturnType<typeof memoryInsightsRepo>;
async function save(r: Experience) {
  await cv.save({ ...emptyCv("ro"), experience: [r] }, (await cv.get()).version);
}
beforeEach(() => {
  cv = memoryCvRepo();
  insights = memoryInsightsRepo("user-1");
});

const sequence = (...answers: unknown[]) => {
  let i = 0;
  const m = fakeModel(() => answers[Math.min(i++, answers.length - 1)]);
  m.deps.sleep = async () => {};
  return m;
};
const run = (m: ReturnType<typeof fakeModel>, r: Experience, over: { fresh?: boolean; fp?: string } = {}) =>
  analyzeRole({ cv, insights, model: m.deps, userId: "user-1", questionLanguage: "ro" }, { roleId: r.id, fingerprint: over.fp ?? analysisFingerprint(r, "ro"), fresh: over.fresh });

const facts = (r: Experience, over: Partial<LineFact> = {}): LineFact[] => r.bullets.map((b) => ({ id: b.id, own: "yes", size: "yes", tool: "n/a", ...over }));
const resultQuestion = {
  lineId: "b3", reason: "Rezultatul lipsește pe rândul 3", topic: "instruirea asistenților noi", text: "Despre instruirea asistenților noi: ce s-a schimbat?",
  parts: [{ criterion: "result", lineId: "b3", prompt: "Ce s-a schimbat?", options: ["timpul de acomodare a scăzut cu 2 săptămâni", "mai puține erori"] }],
};
const answerWith = (r: Experience, questions: unknown[], over: Partial<LineFact> = {}) => ({
  lines: facts(r, over), result: { mark: "missing", lines: [], why: "no effect" }, questions,
});

describe("analyzeRole", () => {
  it("marks, scores and asks in code: options cleaned, text built from the topic, stored for the fingerprint", async () => {
    await save(three);
    const m = sequence(answerWith(three, [resultQuestion]));
    const out = await run(m, three);
    expect(out.policy).toBe(ANALYSIS_POLICY);
    // what, tools n/a, size, form clear; result missing: 60 of 85
    expect(out.score).toBe(71);
    expect(out.analysis!.questions).toEqual([{
      id: "q1", lineId: "b3", reason: "Rezultatul lipsește pe rândul 3", topic: "instruirea asistenților noi", text: "Despre instruirea asistenților noi: ce s-a schimbat?", gain: 29,
      parts: [{ criterion: "result", lineId: "b3", prompt: "Ce s-a schimbat?", options: ["timpul de acomodare a scăzut cu 2 săptămâni"] }],
    }]);
    expect(await insights.get(three.id)).toEqual(out);
  });

  it("returns a stored or pending analysis for the same fingerprint without a call, and re-analyses a score/15 row", async () => {
    await save(three);
    const first = await run(sequence(answerWith(three, [resultQuestion])), three);
    const none = sequence({});
    expect(await run(none, three)).toEqual(first);
    expect(none.requests).toHaveLength(0);

    await insights.put(three.id, { ...first, policy: "score/15", analysis: undefined });
    const again = sequence(answerWith(three, [resultQuestion]));
    expect((await run(again, three)).policy).toBe(ANALYSIS_POLICY);
    expect(again.requests).toHaveLength(1);

    await insights.put(three.id, { ...first, fingerprint: "older" });
    await insights.putPending(three.id, { ...first, score: 99 });
    const pending = sequence({});
    expect((await run(pending, three)).score).toBe(99);
    expect(pending.requests).toHaveLength(0);
  });

  it("asks once more when a gap has no question (P22) and uses the second answer when it has one", async () => {
    await save(three);
    const m = sequence(answerWith(three, []), answerWith(three, [resultQuestion]));
    const out = await run(m, three);
    expect(m.requests).toHaveLength(2);
    expect(out.analysis!.questions).toHaveLength(1);
    const noGap = sequence({ ...answerWith(three, []), result: { mark: "clear", lines: [], why: "" } });
    await run(noGap, three, { fresh: true });
    expect(noGap.requests).toHaveLength(1);
  });

  it("leaves a criterion marked Nu se aplică out of the score and the questions", async () => {
    const skipped = { ...three, skipped: ["size" as const] };
    await save(skipped);
    const sizeQuestion = { ...resultQuestion, topic: "pacienții ventilați", parts: [{ criterion: "size", lineId: "b1", prompt: "Câți pacienți?", options: ["4–6 pacienți pe tură"] }] };
    const out = await run(sequence(answerWith(skipped, [sizeQuestion], { size: "no" })), skipped);
    // what 30 + form 15 of what, result, form (tools n/a, size skipped): 45 of 70
    expect(out.score).toBe(64);
    expect(out.analysis!.questions).toEqual([]);
  });

  it("leaves a role with no lines unscored, with one question about what was done", async () => {
    const empty = role([]);
    await save(empty);
    const what = { lineId: "", reason: "Rolul nu are rânduri", topic: "munca ta ca asistentă ATI", text: "x", parts: [{ criterion: "what", lineId: "", prompt: "Ce ai făcut în acest rol?", options: ["îngrijirea pacienților ventilați", "pregătirea tratamentului"] }] };
    const out = await run(sequence({ lines: [], result: { mark: "missing", lines: [], why: "" }, questions: [what] }), empty);
    expect(out.score).toBeNull();
    expect(out.analysis!.questions.map((q) => [q.lineId, q.text])).toEqual([["", "Despre munca ta ca asistentă ATI: ce ai făcut în acest rol?"]]);
  });

  it("does not ask again a question the person already answered", async () => {
    const answered = { ...three, notes: [{ id: "n1", question: "Despre instruirea asistenților noi: ce s-a schimbat?", answer: "acomodare mai rapidă", via: ["type" as const], askedAt: "2026-12-05T10:00:00Z" }] };
    await save(answered);
    expect((await run(sequence(answerWith(answered, [resultQuestion])), answered)).analysis!.questions).toEqual([]);
  });

  it("answers ai_unavailable when the model fails, and not_saved for an old fingerprint", async () => {
    await save(three);
    const failing = fakeModel(() => ({}), 500);
    failing.deps.sleep = async () => {};
    const err = await run(failing, three).catch((e: unknown) => e);
    expect((err as ApiError).status).toBe(503);
    const old = await run(sequence({}), three, { fp: "old" }).catch((e: unknown) => e);
    expect((old as ApiError).status).toBe(409);
  });
});
