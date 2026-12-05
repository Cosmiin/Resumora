import { beforeEach, describe, expect, it } from "vitest";
import { analysisFingerprint, emptyCv, type Experience } from "@resumora/shared";
import { memoryCvRepo } from "../../cv/memory-repo.ts";
import { ApiError } from "../../errors.ts";
import { fakeModel } from "../fake-model.ts";
import { memoryInsightsRepo } from "../memory-repo.ts";
import { analyzeRole } from "./analyze.ts";
import { fixExplanation } from "./explain.ts";
import { writeRole, type WriteAnswer } from "./write.ts";

const depot: Experience = {
  id: "r1", company: "Logis SRL", title: "Coordonator depozit", location: "", startDate: "2020-01", endDate: "2023-12", current: false,
  description: "", notes: [], bullets: [
    { id: "b1", text: "Am gestionat stocurile depozitului în SAP." },
    { id: "b2", text: "Am coordonat livrările către clienți." },
  ],
};
const B2 = "Am coordonat livrările către clienți; livrările la timp au crescut cu 15%.";

let cv: ReturnType<typeof memoryCvRepo>;
let insights: ReturnType<typeof memoryInsightsRepo>;
const fp = (r: Experience) => analysisFingerprint(r, "ro");

const sequence = (...answers: unknown[]) => {
  let i = 0;
  const m = fakeModel(() => answers[Math.min(i++, answers.length - 1)]);
  m.deps.sleep = async () => {};
  return m;
};
const analysis = (r: Experience) => ({
  lines: r.bullets.map((b) => ({ id: b.id, own: "yes", size: "no", tool: b.id === "b1" ? "named" : "none" })),
  result: { mark: "missing", lines: [], why: "" },
  questions: [
    { lineId: "b2", reason: "", topic: "livrările către clienți", text: "", parts: [{ criterion: "result", lineId: "b2", prompt: "Ce s-a schimbat?", options: ["livrările la timp au crescut cu 15%"] }] },
    { lineId: "b1", reason: "", topic: "stocurile depozitului", text: "", parts: [{ criterion: "size", lineId: "b1", prompt: "Câte produse?", options: ["1.200 de produse"] }] },
  ],
});
const graded = (texts: Record<string, string>, over: { supported?: boolean; readable?: boolean } = {}) => ({
  lines: Object.keys(texts).map((id) => ({ id, own: "yes", size: "no", tool: id === "b1" ? "named" : "none" })),
  readable: Object.keys(texts).map((id) => ({ id, ok: over.readable ?? true, why: over.readable === false ? "neclar" : "" })),
  supported: Object.keys(texts).map((id) => ({ id, ok: over.supported ?? true, added: over.supported === false ? "„am coordonat echipa”" : "" })),
  result: { mark: "clear", lines: ["b2"], why: "" },
});
const writer = (b1: string, b2: string, explanation = "Am adăugat rezultatul în rândul 2.") => ({
  lines: [{ id: "b1", text: b1, usedAnswers: [] }, { id: "b2", text: b2, usedAnswers: ["a1"] }], explanation,
});
const resultAnswer: WriteAnswer = { questionId: "q1", criterion: "result", lineId: "b2", text: "livrările la timp au crescut cu 15%", kind: "option" };

async function prepared(r: Experience = depot) {
  await cv.save({ ...emptyCv("ro"), experience: [r] }, (await cv.get()).version);
  await analyzeRole({ cv, insights, model: sequence(analysis(r)).deps, userId: "u", questionLanguage: "ro" }, { roleId: r.id, fingerprint: fp(r) });
}
const write = (m: ReturnType<typeof fakeModel>, answers: WriteAnswer[], r: Experience = depot) =>
  writeRole({ cv, insights, model: m.deps, userId: "u", questionLanguage: "ro" }, { roleId: r.id, fingerprint: fp(r), answers });

beforeEach(() => {
  cv = memoryCvRepo();
  insights = memoryInsightsRepo("u");
});

describe("writeRole", () => {
  it("writes only the answered line, keeps the unanswered marks, and stores the result for the new lines as pending", async () => {
    await prepared();
    const m = sequence(writer(depot.bullets[0]!.text, B2), graded({ b1: depot.bullets[0]!.text, b2: B2 }));
    const out = await write(m, [resultAnswer]);
    expect(m.requests).toHaveLength(2);
    expect(out.lines).toEqual([
      { id: "b1", text: "Am gestionat stocurile depozitului în SAP.", usedAnswers: [] },
      { id: "b2", text: B2, before: "Am coordonat livrările către clienți.", usedAnswers: ["a1"] },
    ]);
    // what 30 + tools 15 (1 named of 2) + form 15 before; result answered → clear (+25); size kept missing
    expect([out.scoreBefore, out.scoreAfter, out.drop]).toEqual([60, 85, false]);
    expect(out.result.analysis!.marks.size.mark).toBe("missing");
    expect(out.explanation).toBe("Am adăugat rezultatul în rândul 2.");
    const next = { ...depot, bullets: out.lines.map(({ id, text }) => ({ id, text })), skipped: [] };
    expect((await insights.pending(depot.id)).map((e) => e.fingerprint)).toContain(fp(next));
  });

  it("asks once more when a line loses a tool, then keeps that line as it was and says why", async () => {
    await prepared();
    const sizeAnswer: WriteAnswer = { questionId: "q2", criterion: "size", lineId: "b1", text: "1.200 de produse", kind: "option" };
    const lost = "Am gestionat stocurile de 1.200 de produse ale depozitului.";
    const m = sequence(writer(lost, B2), writer(lost, B2), graded({ b1: depot.bullets[0]!.text, b2: B2 }));
    const out = await write(m, [resultAnswer, sizeAnswer]);
    expect(m.requests).toHaveLength(3);
    expect(String((m.requests[1]!.messages as { content: string }[]).at(-1)!.content)).toContain("you lost these");
    expect(out.lines[0]).toEqual({ id: "b1", text: "Am gestionat stocurile depozitului în SAP.", usedAnswers: [], kept: "l-am păstrat ca să nu pierd SAP" });
    expect(out.lines[1]!.text).toBe(B2);
    expect(out.explanation).toContain("Rândul 1: l-am păstrat ca să nu pierd SAP.");
  });

  it("takes a place name the writer translated into the CV's language, but not a lost tool", async () => {
    const shop: Experience = { ...depot, id: "r2", company: "Shop", title: "Store manager", bullets: [{ id: "b1", text: "Opened stores for the chain." }] };
    await cv.save({ ...emptyCv("en"), experience: [shop] }, (await cv.get()).version);
    const en = analysisFingerprint(shop, "en");
    const deps = (m: ReturnType<typeof fakeModel>) => ({ cv, insights, model: m.deps, userId: "u", questionLanguage: "ro" as const });
    const shopAnalysis = { ...analysis(shop), questions: [{ lineId: "b1", reason: "", topic: "magazinele", text: "", parts: [{ criterion: "size", lineId: "b1", prompt: "Câte?", options: ["3 magazine"] }] }] };
    await analyzeRole(deps(sequence(shopAnalysis)), { roleId: shop.id, fingerprint: en });
    const one = (text: string) => ({ lines: [{ id: "b1", text, usedAnswers: ["a1"] }], explanation: "Am adăugat numărul de magazine." });
    const answers: WriteAnswer[] = [{ questionId: "q1", criterion: "size", lineId: "b1", text: "am deschis 3 magazine în București cu SAP", kind: "free" }];
    const translated = "Opened 3 stores for the chain in Bucharest with SAP.";
    const m = sequence(one(translated), graded({ b1: translated }));
    const out = await writeRole(deps(m), { roleId: shop.id, fingerprint: en, answers });
    expect(m.requests).toHaveLength(2);
    expect(out.lines[0]!.text).toBe(translated);
    const noTool = "Opened 3 stores for the chain in Bucharest.";
    const lost = await writeRole(deps(sequence(one(noTool), one(noTool), graded({ b1: "" }))), { roleId: shop.id, fingerprint: en, answers });
    expect(lost.lines[0]!.kept).toBe("l-am păstrat ca să nu pierd SAP");
  });

  it("asks again when the writer changes a line that had no answer, and keeps that line as it was", async () => {
    await prepared();
    const touched = "Am gestionat cu atenție stocurile depozitului în SAP.";
    const m = sequence(writer(touched, B2), writer(touched, B2), graded({ b1: depot.bullets[0]!.text, b2: B2 }));
    const out = await write(m, [resultAnswer]);
    expect(m.requests).toHaveLength(3);
    expect(String((m.requests[1]!.messages as { content: string }[]).at(-1)!.content)).toContain("copy them exactly: b1");
    expect(out.lines[0]).toEqual({ id: "b1", text: "Am gestionat stocurile depozitului în SAP.", usedAnswers: [] });
    expect(out.lines[1]!.text).toBe(B2);
  });

  it("asks again when the writer changes the lines' ids, and gives up with ai_bad_answer when it does it twice", async () => {
    await prepared();
    const wrongIds = { lines: [{ id: "x1", text: "a", usedAnswers: [] }], explanation: "" };
    const ok = sequence(wrongIds, writer(depot.bullets[0]!.text, B2), graded({ b1: "", b2: B2 }));
    expect((await write(ok, [resultAnswer])).lines[1]!.text).toBe(B2);
    const err = await write(sequence(wrongIds, wrongIds), [resultAnswer]).catch((e: unknown) => e);
    expect((err as ApiError).code).toBe("ai_bad_answer");
  });

  it("shows a line still unsupported after the fix with both versions, and an unclear one with its reason", async () => {
    await prepared();
    const m = sequence(writer(depot.bullets[0]!.text, B2), graded({ b1: "", b2: B2 }, { supported: false, readable: false }), writer(depot.bullets[0]!.text, B2), graded({ b1: "", b2: B2 }, { supported: false, readable: false }));
    const out = await write(m, [resultAnswer]);
    expect(m.requests).toHaveLength(4);
    expect(out.flaggedSupport).toEqual([{ id: "b2", old: "Am coordonat livrările către clienți.", new: B2, why: "„am coordonat echipa”" }]);
    expect(out.flaggedUnclear).toEqual([{ id: "b2", why: "neclar" }]);
  });

  it("refuses when every part was skipped, and only scores again for Nu se aplică", async () => {
    await prepared();
    const skipped = await write(sequence({}), [{ ...resultAnswer, kind: "skip", text: "" }]).catch((e: unknown) => e);
    expect((skipped as ApiError).code).toBe("nothing_to_write");
    const none = sequence({});
    const out = await write(none, [{ questionId: "q2", criterion: "size", lineId: "b1", text: "", kind: "na" }]);
    expect(none.requests).toHaveLength(0);
    expect(out.skipped).toEqual(["size"]);
    // 60 of 85 once size leaves the score
    expect(out.scoreAfter).toBe(71);
  });
});

describe("fixExplanation", () => {
  const lines = [{ id: "b1", text: "x" }, { id: "b2", text: "y", before: "z" }];
  it("names lines by position and drops answer ids", () => {
    expect(fixExplanation("Am completat linia b2 din răspunsul a1.", lines, lines, new Set(["b2"]), "ro")).toBe("Am completat rândul 2 din răspunsul tău.");
  });
  it("names an imported line id by its position", () => {
    const imported = [{ id: "icb1", text: "x" }, { id: "icb4", text: "y", before: "z" }];
    expect(fixExplanation("Am adăugat rezultatul în linia icb4.", imported, imported, new Set(["icb4"]), "ro")).toBe("Am adăugat rezultatul în rândul 2.");
  });
  it("says the lines are new when the role had none", () => {
    const fresh = [{ id: "n1", text: "x" }, { id: "n2", text: "y" }];
    expect(fixExplanation("x", fresh, [], new Set([""]), "ro")).toBe("Am scris 2 rânduri din răspunsurile tale.");
    expect(fixExplanation("", fresh.slice(0, 1), [], new Set([""]), "en")).toBe("I wrote 1 line from your answers.");
  });
  it("writes the explanation itself when the writer's is under 15 characters", () => {
    expect(fixExplanation("x", lines, lines, new Set(["b2"]), "ro")).toBe("Am adăugat răspunsurile tale în rândul 2.");
    expect(fixExplanation("", lines, lines, new Set(), "en")).toBe("I rewrote line 2.");
  });
});
