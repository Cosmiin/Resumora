import { describe, expect, it } from "vitest";
import type { Bullet, Experience } from "./cv.ts";
import { ExperienceSchema } from "./cv.ts";
import { RoleResultSchema, analysisFingerprint, fingerprint } from "./enrich.ts";
import { applyChanges } from "./enrich-shape.ts";
import {
  ANALYSIS_POLICY, cleanOptions, composeText, dropContradicting, formIssues, formMark, gapWithoutQuestion, lostFacts, namesIn, orderQuestions,
  proposalChanges, roleMarks, scoreV2,
  type LineFact, type MarkV2, type Marks, type ModelQuestion, type QuestionPart, type ResultMark,
} from "./enrich-v2.ts";

const TEXTS = [
  "Triaged patients arriving at the emergency desk.",
  "Prepared medication trolleys for the morning round.",
  "Trained new nurses on the infusion pumps.",
  "Kept the ward's supply inventory in order.",
];
const bullets = (n: number): Bullet[] => TEXTS.slice(0, n).map((text, i) => ({ id: `b${i + 1}`, text }));
const fact = (id: string, over: Partial<LineFact> = {}): LineFact => ({ id, own: "yes", size: "no", tool: "named", ...over });
const result = (mark: ResultMark["mark"]): ResultMark => ({ mark, lines: [], why: "" });

describe("roleMarks", () => {
  it("marks size clear from half of the lines, partial from one, missing from none", () => {
    const bs = bullets(3);
    const at = (k: number) => roleMarks(bs.map((b, i) => fact(b.id, { size: i < k ? "yes" : "no" })), result("clear"), bs).size.mark;
    expect([at(2), at(1), at(0)]).toEqual(["clear", "partial", "missing"]);
    expect(roleMarks(bs.map((b, i) => fact(b.id, { size: i < 1 ? "yes" : "no" })), result("clear"), bs).size.lines).toEqual(["b2", "b3"]);
  });

  it("marks what clear only when every line shows own work, and lists the vague lines", () => {
    const bs = bullets(3);
    expect(roleMarks(bs.map((b) => fact(b.id)), result("clear"), bs).what.mark).toBe("clear");
    const some = roleMarks(bs.map((b, i) => fact(b.id, { own: i === 1 ? "vague" : "yes" })), result("clear"), bs);
    expect(some.what).toMatchObject({ mark: "partial", lines: ["b2"] });
    expect(roleMarks(bs.map((b) => fact(b.id, { own: "vague" })), result("clear"), bs).what.mark).toBe("missing");
  });

  it("marks tools from the lines a program fits: 1 named of 3 partial, 2 of 3 clear, all n/a out of the score", () => {
    const bs = bullets(3);
    const tools = (kinds: LineFact["tool"][]) => roleMarks(bs.map((b, i) => fact(b.id, { tool: kinds[i] })), result("clear"), bs).tools;
    expect(tools(["named", "none", "none"]).mark).toBe("partial");
    expect(tools(["named", "named", "none"]).mark).toBe("clear");
    expect(tools(["n/a", "n/a", "n/a"]).mark).toBe("n/a");
    expect(tools(["generic", "none", "n/a"])).toMatchObject({ mark: "partial", lines: ["b1", "b2"] });
    expect(tools(["none", "none", "n/a"]).mark).toBe("missing");
  });

  it("takes the result mark from the model and ignores facts about lines the role doesn't have", () => {
    const bs = bullets(2);
    const marks = roleMarks([fact("b1"), fact("b2"), fact("zz", { own: "vague" })], { mark: "partial", lines: ["b2"], why: "no number" }, bs);
    expect(marks.result).toEqual({ mark: "partial", lines: ["b2"], why: "no number" });
    expect(marks.what.mark).toBe("clear");
  });

  it("reads every criterion as missing when the model judged no line", () => {
    const marks = roleMarks([], result("missing"), bullets(2));
    expect([marks.what.mark, marks.size.mark, marks.tools.mark]).toEqual(["missing", "missing", "missing"]);
  });
});

describe("form", () => {
  it("flags a line over 500 characters, a line that repeats one above, and an empty line", () => {
    const bs: Bullet[] = [
      { id: "b1", text: "Ran the weekly stock count for the pharmacy and ordered medicines from 4 suppliers." },
      { id: "b2", text: "Ran the weekly stock count for the pharmacy and ordered medicines from 4 suppliers too." },
      { id: "b3", text: "x".repeat(501) },
      { id: "b4", text: "  " },
    ];
    expect(formIssues(bs)).toEqual({ b2: ["repeats line 1"], b3: ["too long"], b4: ["empty"] });
  });

  it("is clear with no issue, partial when some lines have one, missing when all do", () => {
    const ok = bullets(2);
    expect(formMark(ok).mark).toBe("clear");
    expect(formMark([ok[0]!, { id: "b2", text: "y".repeat(501) }])).toMatchObject({ mark: "partial", lines: ["b2"] });
    expect(formMark([{ id: "b1", text: "y".repeat(501) }]).mark).toBe("missing");
    expect(formMark([ok[0]!, { id: "b2", text: ok[0]!.text }])).toMatchObject({ mark: "partial", lines: ["b2"] });
  });
});

describe("scoreV2", () => {
  const all = (mark: "clear" | "partial" | "missing", over: Partial<Marks> = {}, bs = bullets(2)): Marks => {
    const base = roleMarks(bs.map((b) => fact(b.id, { own: mark === "clear" ? "yes" : "vague", size: mark === "clear" ? "yes" : "no" })), result(mark), bs);
    return { ...base, ...over };
  };

  it("leaves a role with no lines unscored", () => {
    expect(scoreV2(roleMarks([], result("missing"), []), [], [])).toBeNull();
  });

  it("weighs what 30, result 25, tools 15, size 15, form 15", () => {
    const bs = bullets(2);
    expect(scoreV2(all("clear"), bs, [])).toBe(100);
    const m: Marks = { ...all("clear"), result: result("missing"), size: { mark: "missing", lines: [], why: "" } };
    expect(scoreV2(m, bs, [])).toBe(60);
    const half: Marks = { ...all("clear"), result: result("partial") };
    expect(scoreV2(half, bs, [])).toBe(88);
  });

  it("scales the rest to 100 when a criterion is skipped or marked n/a", () => {
    const bs = bullets(2);
    const m: Marks = { ...all("clear"), result: result("missing"), size: { mark: "missing", lines: [], why: "" } };
    expect(scoreV2(m, bs, ["size"])).toBe(71);
    expect(scoreV2({ ...m, size: { mark: "n/a", lines: [], why: "" } }, bs, [])).toBe(71);
  });

  it("counts form as the share of lines without a form issue", () => {
    const bs: Bullet[] = [bullets(1)[0]!, { id: "b2", text: "z".repeat(501) }];
    expect(scoreV2(all("clear", {}, bs), bs, [])).toBe(93);
  });
});

describe("stored results and fingerprints", () => {
  const role: Experience = {
    id: "r1", company: "Clinica Sf. Ana", title: "Asistentă medicală", location: "Cluj", startDate: "2021-03", endDate: "", current: true,
    description: "", notes: [], bullets: bullets(2),
  };

  it("parses a score/15 result and a score/16 result with its analysis", () => {
    const old = { roleId: "r1", policy: "score/15", fingerprint: "f", score: 60, bullets: [], nextStep: null, questions: [], roleQuestions: [], thin: false };
    expect(RoleResultSchema.parse(old)).toEqual(old);
    const bs = role.bullets;
    const marks = roleMarks(bs.map((b) => fact(b.id)), result("partial"), bs);
    const v2 = {
      ...old, policy: ANALYSIS_POLICY, score: scoreV2(marks, bs, []),
      analysis: {
        lines: bs.map((b) => fact(b.id)), marks,
        questions: [{ id: "q1", lineId: "b1", reason: "Rezultatul lipsește", topic: "triajul pacienților", text: "Despre triajul pacienților: ce s-a schimbat?", gain: 13,
          parts: [{ criterion: "result", lineId: "b1", prompt: "Ce s-a schimbat?", options: ["timpul de așteptare a scăzut cu 20%"] }] }],
      },
    };
    expect(RoleResultSchema.parse(v2)).toEqual(v2);
  });

  it("keeps Nu se aplică on the role and changes the analysis fingerprint with it", () => {
    expect(ExperienceSchema.parse({ ...role, skipped: ["size"] }).skipped).toEqual(["size"]);
    expect(() => ExperienceSchema.parse({ ...role, skipped: ["result"] })).toThrow();
    expect(analysisFingerprint({ ...role, skipped: ["size"] }, "ro")).not.toBe(analysisFingerprint(role, "ro"));
    expect(analysisFingerprint({ ...role, skipped: ["size", "tools"] }, "ro")).toBe(analysisFingerprint({ ...role, skipped: ["tools", "size"] }, "ro"));
    expect(analysisFingerprint(role, "ro")).not.toBe(fingerprint(role, "ro"));
  });
});

describe("question shaping", () => {
  const q = (parts: Array<Partial<QuestionPart> & { criterion: QuestionPart["criterion"] }>, over: Partial<ModelQuestion> = {}): ModelQuestion => ({
    lineId: "b1", reason: "", topic: "triajul pacienților", text: "model text",
    parts: parts.map((p) => ({ lineId: "b1", prompt: "Câți?", options: [], ...p })), ...over,
  });
  const marksOf = (over: Partial<Record<"what" | "result" | "tools" | "size", MarkV2>> = {}): Marks => {
    const m = (mark: MarkV2) => ({ mark, lines: [], why: "" });
    return { what: m(over.what ?? "clear"), result: m(over.result ?? "missing"), tools: m(over.tools ?? "clear"), size: m(over.size ?? "missing"), form: m("clear") };
  };

  it("cleans options: sub N becomes până la N, size needs a unit, result needs a digit, up to is translated", () => {
    const out = cleanOptions([
      q([
        { criterion: "size", options: ["sub 100 de pacienți pe zi", "10–20", "up to 30 de paturi"] },
        { criterion: "result", options: ["timpul de așteptare a scăzut cu 20%", "pacienții au fost mai mulțumiți"] },
      ]),
      q([{ criterion: "result", options: ["mai puține plângeri", "renewals up by 10–20%", "renewals up by 10 - 20%"] }]),
    ], "ro");
    expect(out).toHaveLength(1);
    expect(out[0]!.parts[0]!.options).toEqual(["până la 100 de pacienți pe zi", "până la 30 de paturi"]);
    expect(out[0]!.parts[1]!.options).toEqual(["timpul de așteptare a scăzut cu 20%"]);
  });

  it("drops an option that contradicts an amount the role states, and keeps percentages", () => {
    const bs: Bullet[] = [{ id: "b1", text: "Coordonez o echipă de 40 membri în tura de noapte." }];
    const out = dropContradicting([q([
      { criterion: "size", options: ["20-30 membri", "peste 35 membri", "40 membri"] },
      { criterion: "result", options: ["absențele au scăzut cu 15%"] },
    ])], bs);
    expect(out[0]!.parts[0]!.options).toEqual(["peste 35 membri", "40 membri"]);
    expect(out[0]!.parts[1]!.options).toEqual(["absențele au scăzut cu 15%"]);
  });

  it("keeps a result option that gives a change in a unit the role counts", () => {
    const bs = [{ id: "b1", text: "Am procesat facturile furnizorilor în 10 zile." }];
    const out = dropContradicting([q([{ criterion: "result", options: ["plățile au ajuns cu 3 zile mai devreme", "erorile au scăzut cu 30%"] }])], bs);
    expect(out[0]!.parts[0]!.options).toEqual(["plățile au ajuns cu 3 zile mai devreme", "erorile au scăzut cu 30%"]);
  });

  it("reads amounts with thousands separators as one number", () => {
    const bs: Bullet[] = [{ id: "b1", text: "Am gestionat un buget de 1.200.000 lei pentru 1,100 users." }];
    const out = dropContradicting([q([
      { criterion: "size", options: ["peste 1.000.000 lei", "500 lei", "până la 900.000 lei"] },
      { criterion: "size", options: ["1,100 users", "up to 1,500 users", "under 1,000 users"] },
    ])], bs);
    expect(out[0]!.parts[0]!.options).toEqual(["peste 1.000.000 lei"]);
    expect(out[0]!.parts[1]!.options).toEqual(["1,100 users", "up to 1,500 users"]);
  });

  it("drops a size part when size is already clear, so the question keeps only the result", () => {
    const bs = bullets(2);
    const out = orderQuestions([q([{ criterion: "size", options: ["8-12 people"] }, { criterion: "result", options: ["up 10%"] }])], marksOf({ size: "clear" }), bs);
    expect(out).toHaveLength(1);
    expect(out[0]!.parts.map((p) => p.criterion)).toEqual(["result"]);
    expect(out[0]!.gain).toBe(25);
  });

  it("keeps one question per criterion, at most 4, the biggest gain first (ties in the model's order), with ids q1…", () => {
    const bs = bullets(3);
    const marks = marksOf({ what: "partial", result: "missing", tools: "missing", size: "missing" });
    const out = orderQuestions([
      q([{ criterion: "size", options: ["8 people"] }], { topic: "size" }),
      q([{ criterion: "what", lineId: "b2", options: ["a"] }, { criterion: "what", lineId: "b3", options: ["b"] }], { topic: "what" }),
      q([{ criterion: "result", options: ["up 5%"] }], { topic: "result" }),
      q([{ criterion: "tools", options: ["Excel"] }], { topic: "tools" }),
      q([{ criterion: "result", options: ["up 9%"] }], { topic: "result again" }),
    ], marks, bs);
    expect(out.map((x) => x.topic)).toEqual(["result", "size", "what", "tools"]);
    expect(out.map((x) => x.id)).toEqual(["q1", "q2", "q3", "q4"]);
    // what is partial: 30 × 0.5 = 15 points however many vague lines the question names
    expect(out[2]!.gain).toBe(15);
    expect(out[2]!.parts.map((p) => p.lineId)).toEqual(["b2", "b3"]);
  });

  it("asks nothing about a skipped criterion and scales the gain to the criteria left", () => {
    const out = orderQuestions([q([{ criterion: "size", options: ["8 people"] }, { criterion: "result", options: ["up 5%"] }])], marksOf(), bullets(2), ["size"]);
    expect(out[0]!.parts.map((p) => p.criterion)).toEqual(["result"]);
    expect(out[0]!.gain).toBe(29);
  });

  it("points a part at the question's line when it names no line of the role", () => {
    const out = orderQuestions([q([{ criterion: "result", lineId: "zz", options: ["up 5%"] }], { lineId: "b2" })], marksOf(), bullets(2));
    expect(out[0]!.parts[0]!.lineId).toBe("b2");
    expect(orderQuestions([q([{ criterion: "what", lineId: "", options: ["a"] }], { lineId: "" })], marksOf({ what: "missing" }), [])[0]!.lineId).toBe("");
  });

  it("builds the shown text from the topic and the parts left (P18)", () => {
    const parts = [{ criterion: "size" as const, lineId: "b1", prompt: "Câți pacienți pe tură?", options: ["x"] }, { criterion: "result" as const, lineId: "b1", prompt: "Ce s-a schimbat?", options: ["y"] }];
    expect(composeText({ topic: "triajul pacienților", text: "t", parts }, "ro")).toBe("Despre triajul pacienților: câți pacienți pe tură? Ce s-a schimbat?");
    expect(composeText({ topic: "your group classes", text: "t", parts: parts.slice(1) }, "en")).toBe("About your group classes: ce s-a schimbat?");
    expect(composeText({ topic: " ", text: "model text", parts }, "ro")).toBe("model text");
  });

  it("sees a gap with no question (P22), but not a skipped or n/a one", () => {
    expect(gapWithoutQuestion(marksOf({ result: "missing", size: "clear" }), [])).toBe(true);
    expect(gapWithoutQuestion(marksOf({ result: "missing", size: "clear" }), [q([{ criterion: "result" }])])).toBe(false);
    expect(gapWithoutQuestion(marksOf({ result: "clear", size: "missing" }), [], ["size"])).toBe(false);
    expect(gapWithoutQuestion(marksOf({ result: "clear", size: "n/a" }), [])).toBe(false);
  });
});

describe("proposal checks and changes", () => {
  it("finds names: capitals, inner capitals, letters with digits, capitalised words inside a sentence", () => {
    expect(namesIn("Kept the books in Xero and HubSpot, tracked GA4 and SAP FI for clients in Cluj.")).toEqual(["Xero", "HubSpot", "GA4", "SAP", "FI", "Cluj"]);
    expect(namesIn("Ich habe die Buchhaltung in DATEV geführt.", "de")).toEqual(["DATEV"]);
  });

  it("loses nothing when numbers move into a range or a bound, and names what a new line drops", () => {
    expect(lostFacts(["Managed 40 clients.", "Renewed contracts for 55 clients."], "Managed 40–55 clients and renewed their contracts.")).toEqual([]);
    expect(lostFacts(["Managed 40 clients.", "Renewed contracts for 55 clients."], "Managed over 40 clients and renewed their contracts.")).toEqual([]);
    expect(lostFacts(["Am gestionat un buget de 1.200.000 lei în SAP."], "Am gestionat un buget de 1.200.000 lei.")).toEqual(["SAP"]);
    expect(lostFacts(["Handled 1,100 tickets in Zendesk."], "Handled tickets in Zendesk.")).toEqual(["1100"]);
    expect(lostFacts(["Kept the books for 40 small clients.", "Filed VAT returns for over 55 clients a year."], "Kept the books for 40–55 small clients and filed their VAT returns.")).toEqual([]);
  });

  it("counts a number as lost when the range or bound is about something else or isn't built from the merged numbers", () => {
    expect(lostFacts(["Handled 300 tickets a day.", "Supported 40 clients."], "Supported over 40 clients and handled tickets.")).toEqual(["300"]);
    expect(lostFacts(["Ordered from 50 suppliers.", "Managed 40 clients and 55 clients."], "Managed 40–55 clients and ordered from suppliers.")).toEqual(["50"]);
    expect(lostFacts(["Managed 45 clients."], "Managed 40–55 clients.")).toEqual(["45"]);
  });

  it("turns a merge into the merged text on its first line and removes the others", () => {
    const role = { bullets: [{ id: "b1", text: "One" }, { id: "b2", text: "Two" }, { id: "b3", text: "Three" }] };
    let n = 0;
    const next = () => `c${++n}`;
    expect(proposalChanges(role, { id: "p1", kind: "merge", lines: ["b1", "b3"], newLines: ["One and three"], reason: "" }, next)).toEqual([
      { id: "c1", kind: "bullet", bulletId: "b1", text: "One and three" },
      { id: "c2", kind: "remove", bulletId: "b3" },
    ]);
  });

  it("puts a split's new lines right after the line it splits", () => {
    const role = { bullets: [{ id: "b1", text: "One" }, { id: "b2", text: "Two and more" }, { id: "b3", text: "Three" }] };
    let n = 0;
    const changes = proposalChanges(role, { id: "p1", kind: "split", lines: ["b2"], newLines: ["Two", "More"], reason: "" }, () => `c${++n}`);
    expect(changes).toEqual([
      { id: "c1", kind: "bullet", bulletId: "b2", text: "Two" },
      { id: "c2", kind: "new", text: "More" },
      { id: "c3", kind: "order", ids: ["b1", "b2", "c2", "b3"] },
    ]);
    expect(proposalChanges(role, { id: "p2", kind: "shorten", lines: ["zz"], newLines: ["x"], reason: "" })).toEqual([]);
  });
});

describe("two accepted splits", () => {
  it("keeps each split's new line right after its own line when applied one after the other", () => {
    let role: Experience = {
      id: "r1", company: "", title: "", location: "", startDate: "", endDate: "", current: false, description: "", notes: [],
      bullets: [{ id: "b1", text: "A and B" }, { id: "b2", text: "C and D" }],
    };
    let n = 0;
    const next = () => `c${++n}`;
    role = applyChanges(role, proposalChanges(role, { id: "p1", kind: "split", lines: ["b1"], newLines: ["A", "B"], reason: "" }, next));
    role = applyChanges(role, proposalChanges(role, { id: "p2", kind: "split", lines: ["b2"], newLines: ["C", "D"], reason: "" }, next));
    expect(role.bullets.map((b) => b.text)).toEqual(["A", "B", "C", "D"]);
  });
});
