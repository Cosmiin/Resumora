import { beforeEach, describe, expect, it } from "vitest";
import {
  WholeRoleAnswerSchema, applyChanges, buildRoleResult, emptyCv, fingerprint,
  type Change, type Experience, type ModelBullet, type ModelCoverage, type ModelScore, type Note, type WholeRoleAnswer,
} from "@resumora/shared";
import { memoryCvRepo } from "../cv/memory-repo.ts";
import { allSpecific, fakeModel, roleWith } from "./fake-model.ts";
import { memoryInsightsRepo } from "./memory-repo.ts";
import { wholeRole, wholeRoleSystemPrompt } from "./whole-role.ts";

const marks: ModelCoverage = { tools: "shown", scale: "applies", leadership: "na", seniority: "na", people: "na", domain: "na" };
const note = (question: string, answer: string): Note =>
  ({ id: `n-${question.length}`, question, answer, via: ["type"], askedAt: "2026-12-02T10:00:00.000Z" });
const scale = note("How many departments did you cover?", "Between 10–25 departments and cost centers.");
const tools = note("Which tools did you use?", "Excel and SAP.");

type Line = { from: string[]; text: string };
type Reply = { lines: Line[]; why: string; leftOut: string[] };

let role: Experience;
let cv: ReturnType<typeof memoryCvRepo>;
let insights: ReturnType<typeof memoryInsightsRepo>;
let model: ReturnType<typeof fakeModel>;
/** The writer's answers, one per call; the last one repeats. */
let replies: Reply[];
/** What the fake grader answers for a line, by its text. */
let gradeFor: (text: string, ids: string[]) => Partial<ModelBullet>;

async function save(r: Experience, change?: (b: ModelScore["bullets"][number], i: number) => void) {
  role = r;
  await cv.save({ ...emptyCv("en"), experience: [role] }, (await cv.get()).version);
  await insights.put(role.id, buildRoleResult(role, { ...allSpecific(role, change), coverage: marks }, fingerprint(role, "en")));
}

const run = (changes: Change[] = [], questions: string[] = [], over: { fp?: string; language?: "en" | "ro" } = {}) =>
  wholeRole({ cv, insights, model: model.deps, userId: "user-a", ...(over.language ? { questionLanguage: over.language } : {}) },
    { roleId: role.id, fingerprint: over.fp ?? fingerprint(role, "en"), changes, questions });
const calls = () => model.logged.filter((l) => l.task === "enrich_whole_role").length;
const writerRequests = () => model.requests.filter((r) => (r as { response_format?: { json_schema?: { name?: string } } }).response_format?.json_schema?.name === "enrich_whole_role");
const userMessage = (i = 0) => (writerRequests()[i]!.messages as { content: string }[])[1]!.content;
const systemMessage = () => (writerRequests()[0]!.messages as { content: string }[])[0]!.content;
/** What the writer was told about its earlier try. */
const remarks = (i: number) => userMessage(i).split("<remarks>")[1]?.split("</remarks>")[0] ?? "";
const ok = (answer: WholeRoleAnswer) => {
  if (!answer.ok) throw new Error(`expected ok, got ${answer.reason}`);
  return answer;
};
const textsAfter = (answer: WholeRoleAnswer) => applyChanges(role, ok(answer).changes).bullets.map((b) => b.text);

const five = [
  "Consolidated operating budgets for 10–25 departments.",
  "Gathered financial data from 10–25 departments in Excel.",
  "Led monthly reporting cycles.",
  "Analyzed spending variances in SAP.",
  "Prepared year-end budgeting inputs.",
];
const merged = {
  budgets: "Consolidated operating budgets across 10–25 departments, gathering their financial data in Excel.",
  reporting: "Led monthly reporting cycles, analyzing spending variances in SAP.",
  yearEnd: "Prepared year-end budgeting inputs.",
};
/** Five saved lines read as three: the third first, then two merges. */
const threeFromFive = (r: Experience): Reply => ({
  lines: [
    { from: [r.bullets[4]!.id], text: merged.yearEnd },
    { from: [r.bullets[0]!.id, r.bullets[1]!.id], text: merged.budgets },
    { from: [r.bullets[2]!.id, r.bullets[3]!.id], text: merged.reporting },
  ],
  why: "Five lines said three things; each is now said once.",
  leftOut: [],
});

beforeEach(async () => {
  cv = memoryCvRepo();
  insights = memoryInsightsRepo("user-a");
  gradeFor = () => ({});
  let writer = 0;
  model = fakeModel(() => {
    const request = model.requests.at(-1) as { response_format?: { json_schema?: { name?: string } }; messages: { content: string }[] };
    if (request.response_format?.json_schema?.name === "enrich_whole_role") return replies[Math.min(writer++, replies.length - 1)];
    const user = request.messages[1]!.content;
    const list = /Grade only these bullets: (.*?)\. Return/.exec(user)?.[1]?.trim() ?? "";
    const ids = list ? list.split(", ") : [];
    const all = JSON.parse(/Bullets to grade \(JSON, each \{ id, text \}\):\n(.*)\n/.exec(user)![1]!) as { id: string; text: string }[];
    const texts = new Map(all.map((b) => [b.id, b.text]));
    const bullets = allSpecific({ ...role, bullets: ids.map((id) => ({ id, text: String(texts.get(id)) })) }).bullets
      .map((b) => ({ ...b, ...gradeFor(String(texts.get(b.id)), all.map((x) => x.id)) }));
    return { bullets, nextStepId: null, roleQuestions: [], thin: false, coverage: { ...marks, scale: "shown" } };
  });
  await save(roleWith(five, { notes: [scale, tools] }));
  replies = [threeFromFive(role)];
});

describe("wholeRole", () => {
  it("turns a merge into line changes, removals and the new order against the saved role", async () => {
    const answer = ok(await run());
    expect(WholeRoleAnswerSchema.safeParse(answer).success).toBe(true);
    expect(textsAfter(answer)).toEqual([merged.yearEnd, merged.budgets, merged.reporting]);
    const kinds = answer.changes.map((c) => c.kind);
    expect(kinds.filter((k) => k === "bullet")).toHaveLength(2);
    expect(kinds.filter((k) => k === "remove")).toHaveLength(2);
    expect(kinds.filter((k) => k === "order")).toHaveLength(1);
    expect(new Set(answer.changes.map((c) => c.id)).size).toBe(answer.changes.length);
    expect(answer.why).toBe("Five lines said three things; each is now said once.");
    expect(answer.before).toBe((await insights.get(role.id))!.score);
    expect(answer.result.fingerprint).toBe(fingerprint(applyChanges(role, answer.changes), "en"));
    expect(calls()).toBe(1);
  });

  it("works on the lines as the round's changes leave them, and keeps a line they added under its id", async () => {
    await save(roleWith(["Consolidated budgets."], { notes: [scale, tools] }));
    const b1 = role.bullets[0]!.id;
    const changes: Change[] = [
      { id: "c-b1", kind: "bullet", bulletId: b1, text: five[0]! },
      { id: "n1", kind: "new", text: five[1]! },
      { id: "n2", kind: "new", text: five[2]! },
      { id: "n3", kind: "new", text: five[3]! },
      { id: "n4", kind: "new", text: five[4]! },
    ];
    replies = [{
      lines: [{ from: [b1, "n1"], text: merged.budgets }, { from: ["n2", "n3"], text: merged.reporting }, { from: ["n4"], text: merged.yearEnd }],
      why: "Each thing is said once.", leftOut: [],
    }];
    const answer = ok(await run(changes, [scale.question]));
    expect(answer.changes).toEqual([
      { id: expect.any(String), kind: "bullet", bulletId: b1, text: merged.budgets },
      { id: "n2", kind: "new", text: merged.reporting },
      { id: "n4", kind: "new", text: merged.yearEnd },
    ]);
    expect(textsAfter(answer)).toEqual([merged.budgets, merged.reporting, merged.yearEnd]);
    // The writer saw the lines after the round's changes, and this round's answers only.
    expect(userMessage()).toContain(five[0]);
    expect(userMessage()).not.toContain("Consolidated budgets.\"");
    expect(userMessage()).toContain("Between 10–25 departments");
    expect(userMessage()).not.toContain("Excel and SAP.");
  });

  it("splits a line into one line change and one new line", async () => {
    await save(roleWith(["Consolidated budgets for 10–25 departments and led monthly reporting in SAP."]));
    const b1 = role.bullets[0]!.id;
    replies = [{
      lines: [{ from: [b1], text: "Consolidated budgets for 10–25 departments." }, { from: [b1], text: "Led monthly reporting in SAP." }],
      why: "One line held two pieces of work.", leftOut: [],
    }];
    const answer = ok(await run());
    expect(answer.changes.map((c) => c.kind)).toEqual(["bullet", "new"]);
    expect(textsAfter(answer)).toEqual(["Consolidated budgets for 10–25 departments.", "Led monthly reporting in SAP."]);
  });

  it("writes the explanation in the language the person uses the app in", async () => {
    // The stored score's questions are in Romanian already, so it is reused as it is.
    await insights.put(role.id, { ...(await insights.get(role.id))!, questionLanguage: "ro" });
    await run([], [], { language: "ro" });
    expect(systemMessage()).toContain("Write everything addressed to the person (questions, answer options, tips, reasons) in Romanian");
    expect(wholeRoleSystemPrompt("en", "en")).toContain("at most 4");
    expect(wholeRoleSystemPrompt("en", "en")).toContain("440");
  });

  it("cleans the explanation and what was left out", async () => {
    replies = [{ ...threeFromFive(role), why: `  Shorter.  ${"x".repeat(400)}`, leftOut: ["  the weekly sync ", "", "a", "b", "c", "d"] }];
    const answer = ok(await run());
    expect(answer.why.length).toBe(300);
    expect(answer.leftOut).toEqual(["the weekly sync", "a", "b", "c"]);
  });

  describe("code checks", () => {
    const bad: [string, (r: Experience) => Reply, RegExp][] = [
      ["five lines", (r) => ({ lines: r.bullets.map((b) => ({ from: [b.id], text: b.text })), why: "Same.", leftOut: [] }), /at most 4 lines/],
      ["a line over 440 characters", (r) => ({ ...threeFromFive(r), lines: threeFromFive(r).lines.map((l, i) => (i === 0 ? { ...l, text: `${l.text} ${"very ".repeat(90)}long.` } : l)) }), /440 characters/],
      ["an unknown number", (r) => ({ ...threeFromFive(r), lines: threeFromFive(r).lines.map((l, i) => (i === 0 ? { ...l, text: "Prepared year-end budgeting inputs for 7 regions." } : l)) }), /7 regions/],
      ["a lost number", (r) => ({ ...threeFromFive(r), lines: threeFromFive(r).lines.map((l, i) => (i === 1 ? { ...l, text: "Consolidated operating budgets across departments, gathering their financial data in Excel." } : l)) }), /Missing: 10, 25/],
      ["two identical lines", (r) => ({ ...threeFromFive(r), lines: [...threeFromFive(r).lines.slice(0, 2), { from: [r.bullets[2]!.id, r.bullets[3]!.id], text: merged.budgets }] }), /same as another line/],
      ["no explanation", (r) => ({ ...threeFromFive(r), why: "  " }), /why/],
      ["no line at all", () => ({ lines: [{ from: [], text: " " }], why: "Nothing.", leftOut: [] }), /at least one line/],
    ];

    it.each(bad)("retries once with a remark after %s, and uses a good second answer", async (_, reply, remark) => {
      replies = [reply(role), threeFromFive(role)];
      const answer = ok(await run());
      expect(calls()).toBe(2);
      expect(userMessage(0)).not.toContain("<remarks>");
      expect(remarks(1)).toMatch(remark);
      expect(textsAfter(answer)).toEqual([merged.yearEnd, merged.budgets, merged.reporting]);
    });

    it("gives up after two answers that fail the checks", async () => {
      replies = [bad[0]![1](role)];
      expect(await run()).toEqual({ ok: false, reason: "checks" });
      expect(calls()).toBe(2);
    });
  });

  describe("the score", () => {
    it("retries with the scores when the new role would score lower, then gives up", async () => {
      gradeFor = () => ({ contribution: "missing", specificity: "missing", impact: "missing", issue: "contribution", tip: "Say what you did." });
      const before = (await insights.get(role.id))!.score;
      expect(await run()).toEqual({ ok: false, reason: "score" });
      expect(calls()).toBe(2);
      expect(remarks(1)).toContain(`at least ${before}`);
      expect(remarks(1)).toContain("Say what you did.");
    });

    it("uses a second answer that scores at least as well", async () => {
      gradeFor = (text) => (text.includes("across 10–25") ? { contribution: "missing", specificity: "missing", impact: "missing", clarity: "missing", issue: "contribution" } : {});
      await save(roleWith(five), undefined);
      const better = threeFromFive(role);
      better.lines[1] = { ...better.lines[1]!, text: "Consolidated operating budgets for 10–25 departments, gathering their financial data in Excel." };
      replies = [threeFromFive(role), better];
      const answer = ok(await run());
      expect(calls()).toBe(2);
      expect(textsAfter(answer)[1]).toBe(better.lines[1]!.text);
      expect(answer.result.score).toBeGreaterThanOrEqual(answer.before!);
    });

    it("refuses a role in which the score still reads a line as a repeat", async () => {
      gradeFor = (text, ids) => (text === merged.reporting ? { issue: "duplicate", duplicateOf: ids[0]! } : {});
      // The stored role is weak, so only the repeat can fail the new one.
      await save(roleWith(five), (b) => Object.assign(b, { contribution: "missing", specificity: "missing", impact: "missing", issue: "contribution" }));
      replies = [threeFromFive(role)];
      expect(await run()).toEqual({ ok: false, reason: "score" });
      expect(remarks(1)).toMatch(/repeats an earlier line/);
    });
  });

  describe("line ids the writer gets wrong", () => {
    it("ignores an id the role does not have", async () => {
      const reply = threeFromFive(role);
      reply.lines[0] = { from: ["nope", role.bullets[4]!.id], text: merged.yearEnd };
      replies = [reply];
      expect(textsAfter(await run())).toEqual([merged.yearEnd, merged.budgets, merged.reporting]);
    });

    it("gives a line with no source, or one whose source is taken, a place of its own and removes every line left over", async () => {
      const [a, b] = [role.bullets[0]!.id, role.bullets[1]!.id];
      replies = [{
        lines: [{ from: [a, b], text: merged.budgets }, { from: [a], text: merged.reporting }, { from: [], text: merged.yearEnd }],
        why: "Each thing is said once.", leftOut: [],
      }];
      const answer = ok(await run());
      // The first line holds a; the second names only a, which is taken, so it is new, like the third. No saved line
      // stays as a fourth or fifth line: the four nobody holds are removed.
      expect(textsAfter(answer)).toEqual([merged.budgets, merged.reporting, merged.yearEnd]);
      expect(answer.changes.filter((c) => c.kind === "remove")).toHaveLength(4);
      expect(answer.changes.filter((c) => c.kind === "new")).toHaveLength(2);
      expect(answer.changes.some((c) => c.kind === "remove" && c.bulletId === b)).toBe(true);
    });
  });

  describe("nothing to do", () => {
    it("makes no model call for a role with no line", async () => {
      await save(roleWith(["", "  "]));
      expect(await run()).toEqual({ ok: false, reason: "nothing" });
      expect(model.requests).toHaveLength(0);
    });

    it("answers nothing when the role comes back as it is saved", async () => {
      await save(roleWith(five.slice(0, 3)));
      replies = [{ lines: role.bullets.map((b) => ({ from: [b.id], text: b.text })), why: "Already in order.", leftOut: [] }];
      expect(await run()).toEqual({ ok: false, reason: "nothing" });
      expect(calls()).toBe(1);
      expect(model.logged.filter((l) => l.task === "enrich_score")).toHaveLength(0);
    });
  });

  it("answers 409 for another fingerprint, with no model call", async () => {
    await expect(run([], [], { fp: "old" })).rejects.toMatchObject({ status: 409, code: "not_saved" });
    expect(model.requests).toHaveLength(0);
  });
});
