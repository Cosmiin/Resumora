import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WholeRoleAnswerSchema, applyChanges, buildRoleResult, emptyCv, fingerprint,
  type Change, type Experience, type ModelBullet, type ModelCoverage, type ModelScore, type Note, type WholeRoleAnswer,
} from "@resumora/shared";
import { AiBusyError, AiUnavailableError } from "../ai/call-model.ts";
import { memoryCvRepo } from "../cv/memory-repo.ts";
import { allSpecific, fakeModel, roleWith } from "./fake-model.ts";
import { memoryInsightsRepo } from "./memory-repo.ts";
import { NO_FIRST_PERSON, ROMANIAN_TENSE } from "./prompts.ts";
import { aiFailed, wholeRole, wholeRoleSystemPrompt } from "./whole-role.ts";

const marks: ModelCoverage = { tools: "shown", scale: "applies", leadership: "na", seniority: "na", people: "na", domain: "na" };
const note = (question: string, answer: string): Note =>
  ({ id: `n-${question.length}`, question, answer, via: ["type"], askedAt: "2026-12-02T10:00:00.000Z" });
const scale = note("How many departments did you cover?", "Between 10–25 departments and cost centers.");
const tools = note("Which tools did you use?", "Excel and SAP.");

type Line = { from: string[]; text: string };
/** work: the pieces of work the writer lists before its lines; one per line when a reply does not give its own. */
type Reply = { lines: Line[]; why: string; leftOut: string[]; work?: string[] };

let role: Experience;
let cv: ReturnType<typeof memoryCvRepo>;
let insights: ReturnType<typeof memoryInsightsRepo>;
let model: ReturnType<typeof fakeModel>;
/** The writer's answers, one per call; the last one repeats. */
let replies: Reply[];
/** What the fake grader answers for a line, by its text. */
let gradeFor: (text: string, ids: string[]) => Partial<ModelBullet>;
/** What the step logged about the tries it did not use as they came. */
let tryLog: Record<string, unknown>[];
/** A stored grade that leaves the saved role weak, so only a rule of the step can stand in the new role's way. */
const weak = (b: ModelScore["bullets"][number]) => void Object.assign(b, { contribution: "missing", specificity: "missing", impact: "missing", issue: "contribution" });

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
/** In `replies`: the writer cannot be reached for this call. */
const down: Reply = { lines: [], why: "", leftOut: [] };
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
  tryLog = [];
  vi.spyOn(console, "error").mockImplementation((line: unknown) => void tryLog.push(JSON.parse(String(line)) as Record<string, unknown>));
  let writer = 0;
  model = fakeModel(() => {
    const request = model.requests.at(-1) as { response_format?: { json_schema?: { name?: string } }; messages: { content: string }[] };
    if (request.response_format?.json_schema?.name === "enrich_whole_role") {
      const reply = replies[Math.min(writer++, replies.length - 1)]!;
      if (reply === down) throw new Error("the model cannot be reached");
      return { work: reply.lines.map((_, i) => `piece of work ${i + 1}`), ...reply };
    }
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

afterEach(() => void vi.restoreAllMocks());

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

  it("works on the role's own lines as the round's changes leave them, and on the answers", async () => {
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
      lines: [{ from: [b1], text: merged.budgets }, { from: [], text: merged.reporting }, { from: [], text: merged.yearEnd }],
      why: "Each thing is said once.", leftOut: [],
    }];
    const answer = ok(await run(changes, [scale.question]));
    expect(answer.changes).toEqual([
      { id: expect.any(String), kind: "bullet", bulletId: b1, text: merged.budgets },
      { id: expect.any(String), kind: "new", text: merged.reporting },
      { id: expect.any(String), kind: "new", text: merged.yearEnd },
    ]);
    // The new lines take ids of their own, never one of the round's changes.
    expect(new Set([...answer.changes.map((c) => c.id), ...changes.map((c) => c.id)]).size).toBe(answer.changes.length + changes.length);
    expect(textsAfter(answer)).toEqual([merged.budgets, merged.reporting, merged.yearEnd]);
    // The writer saw the role's own line as the round rewrote it, with the person's wording beside it, and this round's answers only.
    expect(userMessage()).toContain(`Lines (JSON, each { id, text }): ${JSON.stringify([{ id: b1, text: five[0], before: "Consolidated budgets." }])}\n`);
    expect(userMessage()).toContain("Between 10–25 departments");
    expect(userMessage()).not.toContain("Excel and SAP.");
    // No number of the person's own line is gone, so nothing is said about dropped numbers.
    expect(userMessage()).not.toContain("A rewrite lost a number");
  });

  // Trial of 2 Dec 2026: the examples in the prompt were written from the owner's own role and from the eval's sample
  // roles, so the trial on those roles proved less than it seemed. The examples are invented and from other fields.
  it("holds no example taken from the roles the step is tried on", () => {
    const prompt = wholeRoleSystemPrompt("en");
    for (const word of ["budget", "departments", "variance", "Shopify", "suppliers", "shipments"]) expect(prompt).not.toContain(word);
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
    expect(wholeRoleSystemPrompt("en", "en")).toContain('"work"');
    // Every prompt that writes a role's lines carries the shared rules on how a Romanian line opens.
    expect(wholeRoleSystemPrompt("ro", "ro")).toContain(ROMANIAN_TENSE);
    expect(wholeRoleSystemPrompt("ro", "ro")).toContain(NO_FIRST_PERSON);
  });

  // Trial of 2 Dec 2026: with an English CV in a Romanian app the explanation came back in English in 4 runs of 5,
  // each time on the try that followed the (English) remarks. The language is said last in what the writer reads.
  it("says last, on every try, which language the explanation is in when the app's differs from the CV's", async () => {
    await insights.put(role.id, { ...(await insights.get(role.id))!, questionLanguage: "ro" });
    const ids = role.bullets.map((b) => b.id);
    replies = [{ lines: five.map((text, i) => ({ from: [ids[i]!], text })), why: "Nothing changed.", leftOut: [] }, threeFromFive(role)];
    ok(await run([], [], { language: "ro" }));
    expect(calls()).toBe(2);
    const last = 'The lines are in English, but the person reads Romanian: write "why" and "leftOut" in Romanian. Quote CV text as it is.';
    expect(userMessage(0).endsWith(last)).toBe(true);
    expect(userMessage(1).endsWith(last)).toBe(true);
    expect(userMessage(1).indexOf(last)).toBeGreaterThan(userMessage(1).indexOf("</remarks>"));
  });

  it("says nothing more about the language when the app's is the CV's", async () => {
    await run();
    expect(userMessage()).not.toContain("but the person reads");
  });

  it("cleans the explanation and what was left out", async () => {
    replies = [{ ...threeFromFive(role), why: `  Shorter.  ${"x".repeat(400)}`, leftOut: ["  the weekly sync ", "", "the travel notes", "the intern rota", "the old filing", "the fax line"] }];
    const answer = ok(await run());
    expect(answer.why.length).toBe(300);
    expect(answer.leftOut).toEqual(["the weekly sync", "the travel notes", "the intern rota", "the old filing"]);
  });

  // Trial of 2 Dec 2026: a tool was named as left out while a line of the role still said it.
  it("does not call left out what a line of the role still says", async () => {
    replies = [{ ...threeFromFive(role), leftOut: ["gathering their financial data in excel", "the weekly sync"] }];
    expect(ok(await run()).leftOut).toEqual(["the weekly sync"]);
  });

  it("goes through every line and every part of a packed line when it lists the work, and shows the usual case worked out", () => {
    const prompt = wholeRoleSystemPrompt("en");
    // Trial of 2 Dec 2026: what the answers' lines said three times was listed, what the person's own line said once was not.
    expect(prompt).toContain("Something said once counts as much as something said five times");
    expect(prompt).toContain("The usual case, one packed line and lines that say parts of it again.");
  });

  // The design: something is left out only when it no longer fits. Trial of 2 Dec 2026: a role of three lines came back
  // with a piece of the person's own work named as left out.
  describe("something left out although the role has room", () => {
    it("asks once more, and uses an answer that leaves nothing out", async () => {
      replies = [{ ...threeFromFive(role), leftOut: ["the weekly sync"] }, { ...threeFromFive(role), why: "Each thing once, nothing dropped.", leftOut: [] }];
      const lines = threeFromFive(role).lines;
      replies[1]!.lines = [lines[1]!, lines[0]!, lines[2]!];
      const answer = ok(await run());
      expect(calls()).toBe(2);
      expect(remarks(1)).toContain('You left out ["the weekly sync"], and the role has 3 lines of at most 4: put each back in the line whose work it belongs to, or give it a line of its own.');
      expect(answer.leftOut).toEqual([]);
      expect(tryLog).toEqual([expect.objectContaining({ attempt: 1, outcome: "kept", leftOut: 1 })]);
      expect(JSON.stringify(tryLog)).not.toContain("weekly");
    });

    it("lets a role of four lines leave something out", async () => {
      const ids = role.bullets.map((b) => b.id);
      replies = [{
        lines: [{ from: [ids[0]!], text: five[0]! }, { from: [ids[1]!], text: five[1]! }, { from: [ids[2]!, ids[3]!], text: merged.reporting }, { from: [ids[4]!], text: merged.yearEnd }],
        why: "Two lines about reporting are one.", leftOut: ["the weekly sync"],
      }];
      expect(ok(await run()).leftOut).toEqual(["the weekly sync"]);
      expect(calls()).toBe(1);
    });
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
      ["one line for three pieces of work", (r) => ({
        work: ["consolidating budgets", "monthly reporting", "year-end inputs"],
        lines: [{ from: r.bullets.map((b) => b.id), text: "Consolidated operating budgets for 10–25 departments in Excel, led monthly reporting in SAP and prepared year-end budgeting inputs." }],
        why: "One line says it all.", leftOut: [],
      }), /You listed 3 pieces of work and wrote 1 line/],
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
      // Each try that was not used is logged with the kind of rule it broke, never with the role's text.
      expect(tryLog).toEqual([
        { msg: "whole role try", attempt: 1, outcome: "checks", problems: ["lines"] },
        { msg: "whole role try", attempt: 2, outcome: "checks", problems: ["lines"] },
      ]);
    });

    it("takes three lines for four listed pieces of work: three lines is what a role should have", async () => {
      replies = [{ ...threeFromFive(role), work: ["consolidating budgets", "gathering data", "monthly reporting", "year-end inputs"] }];
      expect(textsAfter(await run())).toEqual([merged.yearEnd, merged.budgets, merged.reporting]);
      expect(calls()).toBe(1);
    });

    it("refuses two lines for four listed pieces of work", async () => {
      const two: Reply = {
        work: ["consolidating budgets", "gathering data", "monthly reporting", "year-end inputs"],
        lines: [
          { from: [role.bullets[0]!.id, role.bullets[1]!.id, role.bullets[4]!.id], text: "Consolidated operating budgets for 10–25 departments in Excel and prepared year-end budgeting inputs." },
          { from: [role.bullets[2]!.id, role.bullets[3]!.id], text: merged.reporting },
        ],
        why: "Two lines say it all.", leftOut: [],
      };
      replies = [two, threeFromFive(role)];
      ok(await run());
      expect(remarks(1)).toMatch(/You listed 4 pieces of work and wrote 2 lines.*at least 3 lines/);
    });
  });

  describe("the score", () => {
    it("retries with the scores when the new role would score lower, then gives up", async () => {
      gradeFor = () => ({ contribution: "missing", specificity: "missing", impact: "missing", issue: "contribution", tip: "Say what you did." });
      const before = (await insights.get(role.id))!.score;
      expect(await run()).toEqual({ ok: false, reason: "score" });
      expect(calls()).toBe(2);
      expect(remarks(1)).toContain(`at least ${before}`);
      // The grader's tip asks the person for a new fact: the writer has none to give, so it is not passed on.
      expect(remarks(1)).not.toContain("Say what you did.");
      expect(remarks(1)).toContain("Add no fact");
      expect(tryLog[0]).toMatchObject({ attempt: 1, outcome: "score", floor: before, repeats: 0, numbers: 0 });
      expect(tryLog[0]!.score).toBeLessThan(before!);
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

  });

  describe("a line the score reads as a repeat", () => {
    beforeEach(async () => {
      gradeFor = (text, ids) => (text === merged.reporting ? { issue: "duplicate", duplicateOf: ids[0]! } : {});
      // The stored role is weak, so the repeat does not take the new role below it.
      await save(roleWith(five), weak);
    });

    it("asks once more, and keeps the role when the second answer is the same: it still does not score lower", async () => {
      replies = [threeFromFive(role)];
      const answer = ok(await run());
      expect(calls()).toBe(2);
      expect(remarks(1)).toMatch(/says mostly what an earlier line already says/);
      expect(remarks(1)).toMatch(/do not just delete one/);
      expect(remarks(1)).toContain("Add no fact");
      // Trial of 2 Dec 2026: one explanation in six told the person it kept a number in one line "as the note asks".
      expect(remarks(1)).toContain('"why" still tells the person what changed in their role, as on a first answer. Never speak of these remarks or of an earlier answer in it.');
      expect(textsAfter(answer)).toEqual([merged.yearEnd, merged.budgets, merged.reporting]);
      expect(answer.result.score).toBeGreaterThanOrEqual(answer.before!);
      expect(tryLog).toEqual([
        { msg: "whole role try", attempt: 1, outcome: "kept", score: answer.result.score, floor: answer.before, repeats: 1, numbers: 0, twice: 0, leftOut: 0 },
        { msg: "whole role try", attempt: 2, outcome: "same" },
      ]);
      // The same lines are not scored a second time.
      expect(model.logged.filter((l) => l.task === "enrich_score")).toHaveLength(1);
    });

    it("uses a second answer in which no line is read as a repeat", async () => {
      const second = threeFromFive(role);
      second.lines[2] = { ...second.lines[2]!, text: "Led monthly reporting cycles and analyzed spending variances in SAP." };
      replies = [threeFromFive(role), second];
      const answer = ok(await run());
      expect(calls()).toBe(2);
      expect(textsAfter(answer)[2]).toBe(second.lines[2]!.text);
      expect(answer.result.bullets.some((b) => b.issue === "duplicate")).toBe(false);
    });

    it("keeps the first answer when the second breaks a rule", async () => {
      replies = [threeFromFive(role), { lines: role.bullets.map((b) => ({ from: [b.id], text: b.text })), why: "Same.", leftOut: [] }];
      expect(textsAfter(await run())).toEqual([merged.yearEnd, merged.budgets, merged.reporting]);
      expect(calls()).toBe(2);
    });

    it("keeps the first answer when the second gives the role back as it is saved", async () => {
      await save(roleWith(five.slice(0, 4)), weak);
      const [b0, b1, b2, b3] = role.bullets.map((b) => b.id) as [string, string, string, string];
      gradeFor = (text, ids) => (text === merged.budgets ? { issue: "duplicate", duplicateOf: ids[0]! } : {});
      const first: Reply = {
        lines: [{ from: [b2], text: five[2]! }, { from: [b0, b1], text: merged.budgets }, { from: [b3], text: five[3]! }],
        why: "Two lines said one thing.", leftOut: [],
      };
      replies = [first, { lines: role.bullets.map((b) => ({ from: [b.id], text: b.text })), why: "Already in order.", leftOut: [] }];
      expect(textsAfter(await run())).toEqual([five[2], merged.budgets, five[3]]);
      expect(calls()).toBe(2);
    });

    // The second try is an extra: when it cannot run, the person still gets the answer already in hand.
    it("keeps the first answer when the writer cannot be reached for the second try", async () => {
      replies = [threeFromFive(role), down];
      const answer = ok(await run());
      expect(textsAfter(answer)).toEqual([merged.yearEnd, merged.budgets, merged.reporting]);
      expect(answer.why).toBe("Five lines said three things; each is now said once.");
      expect(tryLog.at(-1)).toEqual({ msg: "whole role try", attempt: 2, outcome: "failed" });
    });

    it("keeps the first answer when the second cannot be scored because the grader cannot be reached", async () => {
      const second = threeFromFive(role);
      second.lines[2] = { ...second.lines[2]!, text: "Led monthly reporting cycles and analyzed spending variances in SAP." };
      const repeat = gradeFor;
      gradeFor = (text, ids) => {
        if (text === second.lines[2]!.text) throw new Error("the model cannot be reached");
        return repeat(text, ids);
      };
      replies = [threeFromFive(role), second];
      expect(textsAfter(await run())).toEqual([merged.yearEnd, merged.budgets, merged.reporting]);
      expect(calls()).toBe(2);
      expect(tryLog.at(-1)).toEqual({ msg: "whole role try", attempt: 2, outcome: "failed" });
    });

    it("still fails when the writer cannot be reached and no answer is in hand", async () => {
      replies = [down];
      await expect(run()).rejects.toThrow("The AI service is unavailable right now.");
      expect(tryLog).toEqual([]);
    });
  });

  describe("a number said in more lines than the person's own lines say it", () => {
    const budgets = "Consolidated budgets for 10–25 departments.";
    /** A one-line role whose round wrote the scale into its line and into a new one. */
    async function scaleInTwoLines(): Promise<{ b1: string; changes: Change[] }> {
      await save(roleWith(["Consolidated budgets."], { notes: [scale] }));
      const b1 = role.bullets[0]!.id;
      return { b1, changes: [{ id: "c-b1", kind: "bullet", bulletId: b1, text: budgets }, { id: "n1", kind: "new", text: "Led monthly reporting for 10–25 departments." }] };
    }
    const twice = (b1: string): Reply => ({
      lines: [{ from: [b1], text: budgets }, { from: ["n1"], text: "Led monthly reporting for 10–25 departments." }],
      why: "Two pieces of work, two lines.", leftOut: [],
    });
    const once = (b1: string): Reply => ({ ...twice(b1), lines: [twice(b1).lines[0]!, { from: ["n1"], text: "Led monthly reporting." }] });

    it("asks once more, and uses an answer that says it once", async () => {
      const { b1, changes } = await scaleInTwoLines();
      replies = [twice(b1), once(b1)];
      const answer = ok(await run(changes, [scale.question]));
      expect(calls()).toBe(2);
      // Which line keeps the number and which lines lose it is said outright: "say each once" alone left it in both
      // lines, or brought back a worse role, in most runs of the trial of 2 Dec 2026.
      expect(remarks(1)).toContain("Lines 1 and 2 each say 10, 25. Say it in line 1 only: write line 2 again without it, keeping everything else it says.");
      expect(remarks(1)).toContain("Add no fact");
      expect(textsAfter(answer)).toEqual([budgets, "Led monthly reporting."]);
      expect(tryLog).toEqual([expect.objectContaining({ attempt: 1, outcome: "kept", repeats: 0, numbers: 2 })]);
      expect(JSON.stringify(tryLog)).not.toContain("departments");
    });

    it("keeps the role when the second answer says it twice as well", async () => {
      const { b1, changes } = await scaleInTwoLines();
      replies = [twice(b1)];
      expect(textsAfter(await run(changes, [scale.question]))).toEqual(twice(b1).lines.map((l) => l.text));
      expect(calls()).toBe(2);
    });

    it("leaves a number alone that the person's own lines hold in as many lines", async () => {
      const ids = role.bullets.map((b) => b.id);
      replies = [{
        lines: [{ from: [ids[0]!], text: five[0]! }, { from: [ids[1]!], text: five[1]! }, { from: [ids[2]!, ids[3]!], text: merged.reporting }, { from: [ids[4]!], text: merged.yearEnd }],
        why: "Two lines about reporting are one.", leftOut: [],
      }];
      expect(textsAfter(await run())).toEqual([five[0], five[1], merged.reporting, merged.yearEnd]);
      expect(calls()).toBe(1);
    });

    it("names three lines, and only says there are too many when the person's own lines hold the number in two", async () => {
      const ids = role.bullets.map((b) => b.id);
      const three = "Led monthly reporting cycles for 10–25 departments, analyzing spending variances in SAP.";
      replies = [{
        lines: [{ from: [ids[0]!], text: five[0]! }, { from: [ids[1]!], text: five[1]! }, { from: [ids[2]!, ids[3]!], text: three }, { from: [ids[4]!], text: merged.yearEnd }],
        why: "Two lines about reporting are one.", leftOut: [],
      }];
      await run();
      expect(calls()).toBe(2);
      expect(remarks(1)).toContain("These numbers stand in more lines than the person's own lines hold them in: 10, 25 (lines 1, 2 and 3). Take them out of one line.");
    });
  });

  // Trial of 2 Dec 2026: two lines about the same 15 suppliers came back glued with "and", the 15 suppliers named
  // twice in the one line, in 4 runs of 5; the grader then read that line as a repeat and the role fell back.
  describe("a number said twice in one line", () => {
    const suppliers = ["Negotiated contracts with 15 packaging suppliers.", "Managed the relationship with 15 packaging and materials suppliers.", "Tracked deliveries in SAP."];
    const glued = "Managed the relationship with 15 packaging and materials suppliers and negotiated contracts with 15 packaging suppliers.";
    const joined = "Negotiated contracts with 15 packaging and materials suppliers and managed the relationship with them.";
    const reply = (text: string): Reply => {
      const ids = role.bullets.map((b) => b.id);
      return { lines: [{ from: [ids[0]!, ids[1]!], text }, { from: [ids[2]!], text: suppliers[2]! }], why: "Two lines about the same suppliers are one.", leftOut: [] };
    };

    it("asks once more, and uses an answer that says it once", async () => {
      await save(roleWith(suppliers));
      replies = [reply(glued), reply(joined)];
      const answer = ok(await run());
      expect(calls()).toBe(2);
      expect(remarks(1)).toContain(`Line ${JSON.stringify(glued)} says 15 more than once: say it once in that line.`);
      expect(remarks(1)).toContain("Add no fact");
      expect(textsAfter(answer)).toEqual([joined, suppliers[2]]);
      expect(tryLog).toEqual([expect.objectContaining({ attempt: 1, outcome: "kept", repeats: 0, numbers: 0, twice: 1 })]);
      expect(JSON.stringify(tryLog)).not.toContain("suppliers");
    });

    it("keeps the role when the second answer says it twice as well", async () => {
      await save(roleWith(suppliers));
      replies = [reply(glued)];
      expect(textsAfter(await run())).toEqual([glued, suppliers[2]]);
      expect(calls()).toBe(2);
    });

    it("leaves a number alone that one of the person's own lines says as often", async () => {
      const own = "Cut late deliveries from 15 a week to 15 a quarter.";
      await save(roleWith([own, "Tracked deliveries in SAP.", "Followed up deliveries in SAP."]));
      const ids = role.bullets.map((b) => b.id);
      replies = [{ lines: [{ from: [ids[0]!], text: own }, { from: [ids[1]!, ids[2]!], text: "Tracked deliveries in SAP." }], why: "Two lines about deliveries are one.", leftOut: [] }];
      expect(textsAfter(await run())).toEqual([own, "Tracked deliveries in SAP."]);
      expect(calls()).toBe(1);
    });

    it("shows in the prompt how a merge says once what its lines share", () => {
      expect(wholeRoleSystemPrompt("en")).toContain("and says once what they share");
    });
  });

  // Trial of 2 Dec 2026: the round's rewrite of a result line dropped "by 8% in a year"; the step never saw the number,
  // so "no number lost" held for the lines it got and the person's result was gone from the role.
  describe("a number the round's own rewrite dropped", () => {
    const own = "Cut purchasing costs by 8% in a year.";
    const rewritten = "Renegotiated volume prices with the top 5 suppliers, cutting purchasing costs.";
    const restored = "Renegotiated volume prices with the top 5 suppliers, cutting purchasing costs by 8% in a year.";
    const how = note("How did you cut purchasing costs?", "I renegotiated volume prices with the top 5 suppliers.");
    async function dropped(): Promise<{ changes: Change[]; reply: (text: string) => Reply }> {
      await save(roleWith([own, "Tracked deliveries in SAP.", "Followed up deliveries in SAP."], { notes: [how] }));
      const ids = role.bullets.map((b) => b.id);
      return {
        changes: [{ id: "c-b1", kind: "bullet", bulletId: ids[0]!, text: rewritten }],
        reply: (text) => ({ lines: [{ from: [ids[0]!], text }, { from: [ids[1]!, ids[2]!], text: "Tracked deliveries in SAP." }], why: "Two lines about deliveries are one.", leftOut: [] }),
      };
    }

    it("shows the writer the person's line, refuses a role without the number and uses one that has it back", async () => {
      const { changes, reply } = await dropped();
      replies = [reply(rewritten), reply(restored)];
      const answer = ok(await run(changes, [how.question]));
      expect(userMessage(0)).toContain(`A rewrite lost a number from the person's own lines. Their numbers must be in the role too: ${JSON.stringify([own])}`);
      expect(calls()).toBe(2);
      expect(remarks(1)).toContain("Every number of the role's lines must stay in the role. Missing: 8.");
      expect(textsAfter(answer)).toEqual([restored, "Tracked deliveries in SAP."]);
      expect(tryLog).toEqual([{ msg: "whole role try", attempt: 1, outcome: "checks", problems: ["lost"] }]);
    });

    it("gives up when the number stays lost, so the caller checks the line changes as before", async () => {
      const { changes, reply } = await dropped();
      replies = [reply(rewritten)];
      expect(await run(changes, [how.question])).toEqual({ ok: false, reason: "checks" });
      expect(calls()).toBe(2);
    });
  });

  describe("lines the round wrote from the answers alone", () => {
    const shops = note("How many shops did the warehouse supply?", "3 shops.");
    const hires = note("What else did you do there?", "I trained 5 new hires.");
    const ran = "Ran the warehouse for 3 shops.";
    async function added(text: string, notes: Note[]): Promise<{ b1: string; changes: Change[] }> {
      await save(roleWith(["Ran the warehouse."], { notes }), weak);
      const b1 = role.bullets[0]!.id;
      return { b1, changes: [{ id: "c-b1", kind: "bullet", bulletId: b1, text: ran }, { id: "n1", kind: "new", text }] };
    }

    it("are not read when the role has a line of its own: the writer gets that line and the answers", async () => {
      const { b1, changes } = await added("Supplied 3 shops from the warehouse.", [shops]);
      replies = [{ lines: [{ from: [b1], text: ran }], why: "One piece of work, one line.", leftOut: [] }];
      const answer = ok(await run(changes, [shops.question]));
      expect(userMessage()).toContain(`Lines (JSON, each { id, text }): ${JSON.stringify([{ id: b1, text: ran, before: "Ran the warehouse." }])}\n`);
      expect(userMessage()).not.toContain("Supplied 3 shops from the warehouse.");
      expect(userMessage()).toContain("3 shops.");
      expect(textsAfter(answer)).toEqual([ran]);
      expect(calls()).toBe(1);
    });

    it("are the lines read when the role has no line of its own, and keep their ids", async () => {
      await save(roleWith([" "], { notes: [hires] }), weak);
      replies = [{ lines: [{ from: ["n1"], text: "Trained 5 new hires." }, { from: ["n2"], text: "Ran the warehouse every day." }], why: "One line is clearer.", leftOut: [] }];
      const answer = ok(await run([{ id: "n1", kind: "new", text: "Trained 5 new hires." }, { id: "n2", kind: "new", text: "Ran the warehouse." }], [hires.question]));
      expect(userMessage()).toContain(`Lines (JSON, each { id, text }): ${JSON.stringify([{ id: "n1", text: "Trained 5 new hires." }, { id: "n2", text: "Ran the warehouse." }])}\n`);
      expect(answer.changes).toEqual([{ id: "n1", kind: "new", text: "Trained 5 new hires." }, { id: "n2", kind: "new", text: "Ran the warehouse every day." }]);
    });

    it("still have their numbers asked for: one the writer leaves out is named, and it is in the answers", async () => {
      const { b1, changes } = await added("Trained 5 new hires.", [shops, hires]);
      replies = [
        { lines: [{ from: [b1], text: ran }], why: "One line.", leftOut: [] },
        { lines: [{ from: [b1], text: ran }, { from: [], text: "Trained 5 new hires." }], why: "The training has its own line.", leftOut: [] },
      ];
      const answer = ok(await run(changes, [shops.question, hires.question]));
      expect(userMessage()).toContain("I trained 5 new hires.");
      expect(remarks(1)).toContain("Every number of the role's lines must stay in the role. Missing: 5.");
      expect(textsAfter(answer)).toEqual([ran, "Trained 5 new hires."]);
    });
  });

  describe("what a rewrite of the round dropped, and what only an answer holds", () => {
    const licence = "Ran the warehouse with a forklift licence.";
    const stock = "Counted stock every month.";
    const shops = note("How many shops did the warehouse supply?", "3 shops.");

    it("gives the person's own wording with a line the round rewrote, and not with a line it left alone", async () => {
      await save(roleWith([licence, stock], { notes: [shops] }), weak);
      const [b1, b2] = role.bullets.map((b) => b.id);
      const rewritten = "Ran the warehouse for 3 shops.";
      replies = [{ lines: [{ from: [b1!], text: "Ran the warehouse for 3 shops with a forklift licence." }, { from: [b2!], text: stock }], why: "The licence is back.", leftOut: [] }];
      await run([{ id: "c-b1", kind: "bullet", bulletId: b1!, text: rewritten }], [shops.question]);
      expect(userMessage()).toContain(`Lines (JSON, each { id, text }): ${JSON.stringify([{ id: b1, text: rewritten, before: licence }, { id: b2, text: stock }])}\n`);
    });

    it("tells the writer that what \"before\" says and what only an answer holds belong in the role", () => {
      const prompt = wholeRoleSystemPrompt("en");
      expect(prompt).toContain("A line the answers were written into also carries \"before\"");
      expect(prompt).toContain("What \"before\" says must still be in the role");
      expect(prompt).toContain("that only an answer holds belongs in the role too");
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

it("counts a busy AI service as a failed extra try, so the first answer in hand is kept", () => {
  expect(aiFailed(new AiBusyError())).toBe(true);
  expect(aiFailed(new AiUnavailableError())).toBe(true);
  expect(aiFailed(new Error("a bug"))).toBe(false);
});
