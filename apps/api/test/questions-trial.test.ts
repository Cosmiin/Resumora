// The questions trial's own checks (plan tailoring-2026-12-09-pr3, Task 11; design 9), with no provider: its measures,
// its file of known names, and short runs on a stand-in model. The trial itself is `npm run eval:questions` (real AI,
// paid; see its README).
import { createHash } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

// From before the trial's file is loaded, every network call is refused and kept: loading it must call no model.
const network = vi.hoisted(() => {
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  globalThis.fetch = (async (...args: unknown[]) => {
    calls.push(args);
    throw new Error("No network in tests");
  }) as typeof fetch;
  return { calls, original };
});

import { hasTerm, type MatchLabel } from "@resumora/shared";
import type { AiCallLog, ModelDeps, Provider } from "../src/ai/call-model.ts";
import { skillKey } from "../src/tailor/answer-bank.ts";
import { rowsSystemPrompt } from "../src/tailor/question-prompts.ts";
import { askToday, todayGapPrompt } from "../eval/questions-trial/control.ts";
import { gradeQuestions, graderSystemPrompt } from "../eval/questions-trial/grader.ts";
import {
  askedIn, chosen, loadKnown, lost, picks, problems, report, runTrial, shaped, shared, shares, steady, within, type PairResult, type Row, type TrialResult,
} from "../eval/questions-trial/run.ts";
import { loadTrial } from "../eval/score-trial/run.ts";

afterAll(() => { globalThis.fetch = network.original; });

const yes = { oneThing: true, anyJob: true, skillNamed: true };
/** A tick-the-roles question a person is asked, standing for one label. */
const asks = (gap: string, text: string, skill: string, over: Partial<Row> = {}): Row => ({ gaps: [gap], text, skill, kind: "skill", asked: true, ...over });
/** A trial's result made by hand: its pairs, no failed call, no call logged, no known name. */
const made = (...pairs: PairResult[]): TrialResult => ({ pairs, failed: [], calls: { score: [], fresh: [], today: [], grader: [] }, known: {} });

const provider: Provider = { name: "openai", url: "https://fake.test", apiKey: "fake", model: "gpt-5.4-mini", strongModel: "gpt-5.4" };
type Body = { messages: { content: unknown }[]; response_format: { json_schema: { name: string } } };
type Asked = { ref: string; keyword?: string };
type Sent = {
  requirements?: Asked[]; keywords?: Asked[]; gaps?: Asked[]; known?: string[]; questionLanguage?: string;
  rows?: { row: string; kind: string; term?: string }[]; questions?: { id: string }[];
};
/** The kept answer the stand-in says a keyword's row repeats: one that is the same thing, one that is only related. */
const TAKEN: Record<string, string> = { escalations: "Escalation handling", "customer support": "Live chat" };
/** The pair the stand-in runs are made on: one of its lines shares a row with a keyword, and nothing of it is on the CV. */
const SUPPORT = "en-support-weak-cv";
const support = () => loadTrial().pairs.filter(({ id }) => id === SUPPORT);

/** A model that answers every call with `answer`, and keeps the message it was sent. */
function replying(answer: unknown, sent: unknown[] = []): ModelDeps {
  return {
    providers: [provider],
    fetch: (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String((JSON.parse(String(init.body)) as Body).messages[1]!.content)));
      return new Response(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 1, completion_tokens: 1 },
      }), { status: 200 });
    }) as typeof fetch,
    logCall: async () => {},
  };
}

/**
 * A model that finds nothing on the CV (every label missing), words every row of the new prompt as asked ("Did you
 * use …?") and every gap of today's prompt with "Which …", and grades every question yes three times. It notes what
 * each call was for, and the language each wording was asked in. `fail`: that kind of call answers 500.
 */
function standIn(order: string[], fail?: "score" | "new" | "today" | "grade", languages: string[] = []) {
  return (calls: AiCallLog[]): ModelDeps => ({
    providers: [provider],
    fetch: (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Body;
      const user = JSON.parse(String(body.messages[1]!.content)) as Sent;
      const task = body.response_format.json_schema.name;
      const kind = task === "tailor_score" ? "score" : task === "questions_grade" ? "grade" : user.rows ? "new" : "today";
      order.push(kind);
      if (user.questionLanguage) languages.push(user.questionLanguage);
      if (kind === fail) return new Response("{}", { status: 500 });
      let answer: unknown;
      if (kind === "score") {
        const missing = (label: string) => ({ ref }: Asked) => ({ ref, kind: label, status: "missing", evidence: null, inferred: false, cvTerm: null, jobTerm: null });
        answer = { labels: [...(user.requirements ?? []).map(missing("requirement")), ...(user.keywords ?? []).map(missing("keyword"))], cvSeniority: "mid" };
      } else if (kind === "grade") {
        answer = { grades: user.questions!.map(({ id }) => ({ id, ...yes })) };
      } else if (kind === "new") {
        answer = { rows: user.rows!.map(({ row, term }) => ({
          row, what: "product", text: `Did you use ${term ?? "this"}?`, skill: term ? null : `Skill ${row}`, group: null, roleIds: [], hint: null,
          answeredBy: (term && user.known!.includes(TAKEN[term] ?? "") ? TAKEN[term] : null) ?? null, name: null,
        })) };
      } else {
        answer = { questions: user.gaps!.map(({ ref, keyword }) => ({ text: `Which ${keyword ?? "things"} did you use?`, skill: keyword ?? "Things", reason: "", gap: ref, roleIds: [], hint: null })) };
      }
      return new Response(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }],
        usage: { prompt_tokens: 1000, completion_tokens: 100 },
      }), { status: 200 });
    }) as typeof fetch,
    logCall: async (entry) => void calls.push(entry),
  });
}

describe("the questions trial (plan Task 11)", () => {
  it("calls no model when its file is loaded", () => {
    expect(network.calls).toEqual([]);
  });

  describe("its measures, on runs made by hand", () => {
    it("holds a question to 12 words and to the start asked for in its language", () => {
      expect(shaped("Did you use Trello?", "en")).toBe(true);
      expect(shaped("Have you run A/B tests?", "en")).toBe(true);
      expect(shaped("Did you plan and send email campaigns to customers in two languages?", "en")).toBe(true);
      // The same question with a thirteenth word.
      expect(shaped("Did you plan and send email campaigns to customers in two more languages?", "en")).toBe(false);
      expect(shaped("Which tools did you use?", "en")).toBe(false);
      expect(shaped("What did you use Trello for?", "en")).toBe(false);
      expect(shaped("Ai folosit Trello?", "ro")).toBe(true);
      expect(shaped("Folosești Trello?", "ro")).toBe(false);
      expect(shaped("Aici ai folosit Trello?", "ro")).toBe(false);
      // The start is the one of the question's own language.
      expect(shaped("Did you use Trello?", "ro")).toBe(false);
      expect(shaped("Ai folosit Trello?", "en")).toBe(false);
    });

    it("counts only the questions a person is asked, and one as graded only when all three answers are yes", () => {
      const rows: Row[] = [
        asks("r0", "Did you use Trello?", "Trello", { grade: yes }),
        asks("r1", "Which tools did you use?", "Tools", { grade: { ...yes, oneThing: false } }),
        asks("r2", "Have you run A/B tests?", "A/B testing", { grade: { ...yes, anyJob: false } }),
        asks("r3", "Did you write email campaigns?", "Email campaigns", { grade: { ...yes, skillNamed: false } }),
        // No grade came back for it: not a pass.
        asks("r4", "Did you use Notion?", "Notion"),
        // A row that comes filled in is not asked. A language's level and a certificate are, but not by the wording.
        asks("k:Canva", "Canva", "Canva", { asked: false, knownBy: "canva", grade: yes }),
        { gaps: ["r5"], text: "English", skill: "English", kind: "level", asked: true },
        { gaps: ["r6"], text: "PMP", skill: "PMP", kind: "holds", asked: true },
      ];
      expect(shares(rows, "en")).toEqual({ shape: { pass: 4, total: 5 }, graded: { pass: 1, total: 5 } });
      expect(shares([], "en")).toEqual({ shape: { pass: 0, total: 0 }, graded: { pass: 0, total: 0 } });
    });

    it("holds the new wording to at most 3 points under today's, counted in whole questions", () => {
      const today = { pass: 80, total: 100 };
      expect(within({ pass: 77, total: 100 }, today)).toBe(true);
      expect(within({ pass: 76, total: 100 }, today)).toBe(false);
      expect(within({ pass: 95, total: 100 }, today)).toBe(true);
      // Arms of other sizes: 23 of 30 is 3.3 points under, 31 of 40 is 2.5 under.
      expect(within({ pass: 23, total: 30 }, today)).toBe(false);
      expect(within({ pass: 31, total: 40 }, today)).toBe(true);
      // An arm that asked nothing has no share to compare.
      expect(within({ pass: 0, total: 0 }, today)).toBe(true);
      expect(within({ pass: 3, total: 4 }, { pass: 0, total: 0 })).toBe(true);
    });

    it("finds, in one run, each wording's questions about a label the other wording asked about too", () => {
      const fresh: Row[] = [
        // A row that stands for a line and its keyword is shared when today's wording asked about either.
        { ...asks("r0", "Did you use Trello?", "Trello"), gaps: ["r0", "k:Trello"] },
        { ...asks("r1", "Did you use Notion?", "Notion"), gaps: ["r1", "k:Notion"] },
        // Only the new wording asked about this one.
        asks("r2", "Have you run A/B tests?", "A/B testing"),
        // A keyword's label is the same label whatever its letter case.
        asks("k:canva", "Did you use Canva?", "Canva"),
        // Never a question of the wording: a row that comes filled in, a language's level, a certificate.
        asks("k:Looker", "Looker", "Looker", { asked: false, knownBy: "looker" }),
        { gaps: ["r5"], text: "English", skill: "English", kind: "level", asked: true },
        { gaps: ["r6"], text: "PMP", skill: "PMP", kind: "holds", asked: true },
      ];
      const today: Row[] = [
        asks("r0", "Which boards did you use?", "Boards"),
        asks("k:Notion", "Did you use Notion?", "Notion"),
        asks("k:Canva", "Did you use Canva?", "Canva"),
        // Only today's wording asked about these: the new one has no row for the label, or none a person is asked by ticking roles.
        asks("r3", "Did you write copy?", "Copywriting"),
        asks("k:Looker", "Did you use Looker?", "Looker"),
        asks("r5", "Did you work in English?", "English"),
        asks("r6", "Do you hold a PMP?", "PMP"),
      ];
      const both = shared(fresh, today);
      expect(both.fresh.map((row) => row.gaps.join(" + "))).toEqual(["r0 + k:Trello", "r1 + k:Notion", "k:canva"]);
      expect(both.today.map((row) => row.gaps.join(" + "))).toEqual(["r0", "k:Notion", "k:Canva"]);
      // The very rows of the run, so their grades come along.
      expect(both.fresh[0]).toBe(fresh[0]);
      // A wording that asked nothing shares nothing.
      expect(shared(fresh, [])).toEqual({ fresh: [], today: [] });
      expect(shared([], today)).toEqual({ fresh: [], today: [] });
    });

    it("names the requirements no row of a run stands for", () => {
      const rows = [asks("r0", "Did you use Trello?", "Trello"), { ...asks("r2", "Did you use Notion?", "Notion"), gaps: ["r2", "k:Notion"] }];
      expect(lost(["r0", "r1", "r2"], rows)).toEqual(["r1"]);
      expect(lost(["r0"], [])).toEqual(["r0"]);
      expect(lost([], rows)).toEqual([]);
    });

    it("reads the kept answers the rows came filled in from: the same thing is right, a related one wrong, one not taken missed", () => {
      const known = { same: [{ name: "Adobe Photoshop", ref: "k:Photoshop" }, { name: "Search engine optimisation", ref: "k:SEO" }], related: ["Illustrator"] };
      const rows: Row[] = [
        // A keyword's label is the same label whatever its letter case.
        asks("k:photoshop", "Did you use Photoshop?", "Photoshop", { asked: false, knownBy: skillKey("Adobe Photoshop") }),
        // A label is found wherever it stands among a row's labels.
        { ...asks("r1", "Have you done SEO?", "SEO"), gaps: ["r1", "k:seo"] },
        asks("r2", "Did you draw logos?", "Logo design", { asked: false, knownBy: skillKey("Illustrator") }),
        // A kept answer the file does not name is not judged.
        asks("r3", "Did you use Canva?", "Canva", { asked: false, knownBy: "canva" }),
      ];
      expect(picks(rows, known)).toEqual({
        right: [`Adobe Photoshop for "Photoshop"`], wrong: [`Illustrator for "Logo design"`], missed: [`Search engine optimisation for "SEO"`],
      });
      // A name that is the same thing as one label, taken for another label's row, is wrong as well.
      expect(picks([asks("r2", "Did you draw logos?", "Logo design", { asked: false, knownBy: skillKey("Adobe Photoshop") })], known)).toEqual({
        right: [], wrong: [`Adobe Photoshop for "Logo design"`], missed: [],
      });
      // A label the run has no row for is not missed, nor one whose row is known some other way.
      expect(picks([asks("k:SEO", "Have you done SEO?", "SEO", { asked: false })], known)).toEqual({ right: [], wrong: [], missed: [] });
    });

    it("measures how steady the name of a row without a keyword is over the runs", () => {
      const run = (skill: string) => [asks("r0", "Did you lead a team?", skill), { ...asks("r1", "Did you use Trello?", `Trello ${skill}`), gaps: ["r1", "k:Trello"] }];
      // One name however it is spelled: the row with a keyword is named by code and is not counted.
      expect(steady(["Team leadership", "team-leadership", "Team Leadership", "Team leadership", "Team leadership"].map(run))).toEqual({ pass: 1, total: 1 });
      expect(steady(["Team leadership", "People management", "Team leadership", "Team leadership", "Team leadership"].map(run))).toEqual({ pass: 0, total: 1 });
      // A row one run did not bring back is not steady either; a failed run is no run.
      expect(steady([run("Team leadership"), [], run("Team leadership")])).toEqual({ pass: 0, total: 1 });
      expect(steady([run("Team leadership"), null, run("Team leadership")])).toEqual({ pass: 1, total: 1 });
      expect(steady([])).toEqual({ pass: 0, total: 0 });
    });

    it("fails the trial for a lost row, for a wrong pick, and for a share more than 3 points under today's", () => {
      // `count` questions, each about a label of its own ("k:t0", "k:t1", …; with `ref` "r", lines), the first `pass` graded yes three times.
      const graded = (pass: number, total: number, ref = "k:t") => Array.from({ length: total }, (_, index) =>
        asks(`${ref}${index}`, "Did you use Trello?", "Trello", { grade: { ...yes, oneThing: index < pass } }));
      const pair = (over: Partial<PairResult>): PairResult => ({ id: "pair", language: "en", expected: [], runs: [], ...over });
      const under = "graded share on the labels both asked about: new 76/100 (76%), today's 80/100 (80%); bar: at most 3 points lower";
      expect(problems(made(pair({ runs: [{ fresh: graded(77, 100), today: graded(80, 100) }] })))).toEqual([]);
      expect(problems(made(pair({ runs: [{ fresh: graded(76, 100), today: graded(80, 100) }] })))).toEqual([under]);
      // The shares are counted over every pair and run together: a run under the bar is made up for by the others.
      expect(problems(made(pair({ runs: [{ fresh: graded(40, 50), today: graded(40, 50) }, { fresh: graded(36, 50), today: graded(40, 50) }] })))).toEqual([under]);
      expect(problems(made(pair({ runs: [{ fresh: graded(40, 50), today: graded(40, 50) }] }), pair({ id: "other", runs: [{ fresh: graded(36, 50), today: graded(40, 50) }] })))).toEqual([under]);
      expect(problems(made(pair({ runs: [{ fresh: graded(50, 50), today: graded(40, 50) }, { fresh: graded(36, 50), today: graded(40, 50) }] })))).toEqual([]);
      // The graded bar stands on the labels both wordings asked about. The questions only one of them asked measure
      // which rows there are, and that is code's choice: a low share on them fails nothing, a high one saves nothing.
      expect(problems(made(pair({ runs: [{ fresh: [...graded(77, 100), ...graded(0, 50, "r")], today: graded(80, 100) }] })))).toEqual([]);
      expect(problems(made(pair({ runs: [{ fresh: [...graded(76, 100), ...graded(50, 50, "r")], today: graded(80, 100) }] })))).toEqual([under]);
      expect(problems(made(pair({ runs: [{ fresh: graded(77, 100), today: [...graded(80, 100), ...graded(50, 50, "r")] }] })))).toEqual([]);
      expect(problems(made(pair({ runs: [{ fresh: graded(76, 100), today: [...graded(80, 100), ...graded(0, 50, "r")] }] })))).toEqual([under]);
      // What both asked about is read run by run: a label one wording asked in one run and the other in another is not shared.
      expect(problems(made(pair({ runs: [{ fresh: graded(0, 10), today: [] }, { fresh: [], today: graded(10, 10) }] })))).toEqual([]);
      const which = (count: number, total: number) => Array.from({ length: total }, (_, index) =>
        asks(`k:t${index}`, index < count ? "Did you use Trello?" : "Which tools did you use?", "Trello", { grade: yes }));
      expect(problems(made(pair({ runs: [{ fresh: which(5, 10), today: which(9, 10) }] })))).toEqual([
        "shape share: new 5/10 (50%), today's 9/10 (90%); bar: at most 3 points lower",
      ]);
      expect(problems(made(pair({ expected: ["r0", "r1"], runs: [{ fresh: [asks("r0", "Did you use Trello?", "Trello", { grade: yes })], today: [] }] })))).toEqual([
        "pair, run 1: no row came back for r1",
      ]);
      const wrong: TrialResult = {
        ...made(pair({ runs: [{ fresh: [asks("r0", "Did you draw logos?", "Logo design", { asked: false, knownBy: skillKey("Illustrator") })], today: [] }] })),
        known: { pair: { same: [], related: ["Illustrator"] } },
      };
      expect(problems(wrong)).toEqual([`pair, run 1: a kept answer was taken for something it is not about (Illustrator for "Logo design")`]);
    });
  });

  it("reports each pair's shares and all pairs' together: of every question, of the labels both asked about, of the rest", () => {
    const pair = (id: string, fresh: Row[], today: Row[]): PairResult => ({ id, language: "en", expected: [], runs: [{ fresh, today }] });
    const text = report(made(
      // Both asked about Trello; only the new wording asked about the line, with two verbs.
      pair("one", [asks("k:Trello", "Did you use Trello?", "Trello", { grade: yes }), asks("r0", "Did you plan and send things?", "Planning", { grade: { ...yes, oneThing: false } })],
        [asks("k:trello", "Which boards did you use?", "Boards", { grade: yes })]),
      // Both asked about the second line; only today's wording asked about the third.
      pair("two", [asks("r1", "Did you use Notion?", "Notion", { grade: yes })],
        [asks("r1", "Did you use Notion here?", "Notion", { grade: { ...yes, anyJob: false } }), asks("r2", "Did you use Canva?", "Canva", { grade: yes })]),
    ));
    for (const line of [
      "| one | en | 2/2 (100%) | 0/1 (0%) | 1/2 (50%) | 1/1 (100%) | 1/1 (100%) | 0/0 (–) |",
      "| two | en | 1/1 (100%) | 2/2 (100%) | 1/1 (100%) | 1/2 (50%) | 1/1 (100%) | 2/2 (100%) |",
      "| All |  | 3/3 (100%) | 2/3 (67%) | 2/3 (67%) | 2/3 (67%) | 2/2 (100%) | 2/2 (100%) |",
      "| one | 1/1 (100%) | 1/1 (100%) | 0/1 (0%) | 0/0 (–) |",
      "| two | 1/1 (100%) | 0/1 (0%) | 0/0 (–) | 1/1 (100%) |",
      "| All | 2/2 (100%) | 1/2 (50%) | 0/1 (0%) | 1/1 (100%) |",
      "The graded bar is on these two columns.",
      "None: every bar holds.",
    ]) expect(text).toContain(line);
  });

  it("keeps, for each of the six pairs, names for labels of that pair's own job that code alone would not match", () => {
    const known = loadKnown();
    const { pairs } = loadTrial();
    expect(Object.keys(known).sort()).toEqual(pairs.map(({ id }) => id).sort());
    for (const { id, job } of pairs) {
      const { same, related } = known[id]!;
      const names = [...same.map(({ name }) => name), ...related];
      expect(same.length, id).toBeGreaterThan(0);
      expect(related.length, id).toBeGreaterThan(0);
      const refs = [...job.requirements.map((_, index) => `r${index}`), ...(job.keywords ?? []).map((term) => `k:${term}`)];
      for (const { ref } of same) expect(refs, `${id}: ${ref}`).toContain(ref);
      // A name under a keyword's own key is found by code before the wording, and would measure nothing.
      for (const name of names) expect((job.keywords ?? []).map(skillKey), `${id}: ${name}`).not.toContain(skillKey(name));
      expect(new Set(names.map(skillKey)).size, id).toBe(names.length);
      // Neither prompt is measured on its own examples.
      for (const name of names) expect(hasTerm(rowsSystemPrompt, name) || hasTerm(todayGapPrompt, name) || hasTerm(graderSystemPrompt, name), `${id}: ${name}`).toBe(false);
    }
  });

  it("names, as the same thing, only labels that have a row when the model finds nothing on the CV", async () => {
    // A label code itself finds on the CV never has a row: a name for it would measure nothing.
    const known = loadKnown();
    const result = await runTrial(loadTrial(), {}, standIn([]), 1);
    expect(result.pairs).toHaveLength(6);
    for (const pair of result.pairs) {
      for (const { name, ref } of known[pair.id]!.same) expect(lost([ref], pair.runs[0]!.fresh!), `${pair.id}: ${name}`).toEqual([]);
    }
  });

  it("keeps today's prompt as it is live, letter for letter", () => {
    // The fingerprint of the prompt at abf8400a, its skill naming rule filled in: a frozen control is never edited.
    expect(createHash("sha256").update(todayGapPrompt).digest("hex")).toBe("694dbc17aba0d16ec06a4014bd3eea5138295e85892fd054dabd1c0ac3ba08a1");
  });

  it("asks today's prompt about the labels the live code asks about, and keeps its questions as the live code does", async () => {
    // Its job has a line about studies and one about a language: neither is work done in a role.
    const [pair] = loadTrial().pairs.filter(({ id }) => id === "ro-contabil-match");
    const label = (ref: string, status: MatchLabel["status"], inferred = false): MatchLabel =>
      ({ ref, kind: ref.startsWith("k:") ? "keyword" : "requirement", status, evidence: null, inferred });
    const job = { ...pair!.job, requirements: [...pair!.job.requirements,
      { text: "Permis de conducere categoria B.", kind: "nice" as const, category: "other" as const },
      { text: "Certificat CECCAR.", kind: "nice" as const, category: "certification" as const }] };
    const labels = [
      label("r0", "missing"), label("r1", "partial"), label("r2", "missing"), label("r3", "partial"), label("r4", "missing"), label("r5", "missing"),
      label("k:SAGA", "met", true), label("k:Excel", "similar"), label("k:reconciliere bancară", "met"),
    ];
    const question = (gap: string, text = "Ai folosit SAGA?", skill = "SAGA") => ({ text, skill, reason: "", gap, roleIds: [], hint: null });
    const reply = { questions: [
      question("r0", "  Ai ținut contabilitatea furnizorilor?  ", " Contabilitate "), question("r0", "A doua oară?"), question("k:reconciliere bancară"),
      question("r2"), question("r3"), question("r5"), question("k:SAGA", " "), question("k:SAGA", "Ai folosit SAGA?", ""), question("k:SAGA"),
      question("k:Excel"), question("r1"), question("r4"),
    ] };
    const sent: unknown[] = [];
    const input = { userId: "eval", job, cv: pair!.cv, questionLanguage: "en" as const };
    expect(await askToday({ model: replying(reply, sent) }, { ...input, labels })).toEqual([
      { gap: "r0", text: "Ai ținut contabilitatea furnizorilor?", skill: "Contabilitate" },
      { gap: "k:SAGA", text: "Ai folosit SAGA?", skill: "SAGA" },
      { gap: "k:Excel", text: "Ai folosit SAGA?", skill: "SAGA" },
      { gap: "r1", text: "Ai folosit SAGA?", skill: "SAGA" },
      { gap: "r4", text: "Ai folosit SAGA?", skill: "SAGA" },
    ]);
    // Asked about: what is not fully shown, or only guessed, and is a keyword or work done in a role.
    expect(sent).toHaveLength(1);
    expect((sent[0] as { gaps: { ref: string }[] }).gaps.map(({ ref }) => ref)).toEqual(["r0", "r1", "r4", "k:SAGA", "k:Excel"]);
    expect(sent[0]).toMatchObject({ max: 12, questionLanguage: "en", answered: [] });
    // At most 12 questions are kept, the first ones.
    const many = Array.from({ length: 13 }, (_, index) => label(`k:t${index}`, "missing"));
    const kept = await askToday({ model: replying({ questions: many.map(({ ref }) => question(ref)) }) }, { ...input, labels: many });
    expect(kept.map(({ gap }) => gap)).toEqual(many.slice(0, 12).map(({ ref }) => ref));
    // With nothing to ask about, or no role to tick, no call is made.
    expect(await askToday({ model: replying(reply, sent) }, { ...input, labels: [label("k:reconciliere bancară", "met"), label("r2", "missing")] })).toEqual([]);
    expect(await askToday({ model: replying(reply, sent) }, { ...input, cv: { ...pair!.cv, experience: [] }, labels })).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it("grades the questions of one run in one call that says nothing of where they come from, and reads the first answer of each", async () => {
    const sent: unknown[] = [];
    const reply = { grades: [{ id: "g2", ...yes }, { id: "g2", ...yes, oneThing: false }, { id: "g7", ...yes }] };
    const rows = [asks("r0", "Did you use Trello?", "Trello", { knownBy: "trello" }), asks("k:Notion", "Did you use Notion?", "Notion")];
    expect(await gradeQuestions(replying(reply, sent), rows)).toEqual([undefined, yes]);
    expect(sent).toEqual([{ questions: [{ id: "g1", text: "Did you use Trello?", skill: "Trello" }, { id: "g2", text: "Did you use Notion?", skill: "Notion" }] }]);
  });

  it("scores a pair once, words its gaps with both prompts in turn, grades each run of each arm, and reports every question", async () => {
    const order: string[] = [];
    const pairs = support();
    const known = loadKnown();
    const result = await runTrial({ pairs }, known, standIn(order), 2);
    expect(order).toEqual(["score", "new", "today", "grade", "grade", "new", "today", "grade", "grade"]);
    expect(result.failed).toEqual([]);
    expect([result.calls.score.length, result.calls.fresh.length, result.calls.today.length, result.calls.grader.length]).toEqual([1, 2, 2, 4]);
    // The grader asks the provider's stronger model, every other part the one the app's own calls use.
    expect(new Set(result.calls.grader.map((call) => call.model))).toEqual(new Set(["gpt-5.4"]));
    expect(new Set([...result.calls.score, ...result.calls.fresh, ...result.calls.today].map((call) => call.model))).toEqual(new Set(["gpt-5.4-mini"]));
    const [pair] = result.pairs;
    // The line about English asks for no row: the CV lists the language.
    expect(pair).toMatchObject({ id: SUPPORT, language: "en", expected: ["r0", "r1", "r2"] });
    expect(pair!.runs).toHaveLength(2);
    const keywords = pairs[0]!.job.keywords!.map((term) => `k:${term}`);
    for (const run of pair!.runs) {
      // Code decides the rows: a keyword standing alone in a line shares that line's row, and a line that names two
      // keywords is asked through them, with no row of its own.
      expect(run.fresh!.map((row) => row.gaps.join(" + ")).sort()).toEqual(
        ["r0 + k:customer support", "r1 + k:escalations", "r1 + k:coaching", "r2 + k:helpdesk software", "r2 + k:support reporting"].sort());
      expect(lost(pair!.expected, run.fresh!)).toEqual([]);
      // The rows a kept answer filled in are not asked; every question that is asked got its three answers.
      expect(picks(run.fresh!, known[SUPPORT]!)).toEqual({
        right: [`Escalation handling for "escalations"`], wrong: [`Live chat for "customer support"`], missed: [`Helpdesk tools for "helpdesk software"`],
      });
      expect(run.fresh!.filter((row) => !row.asked).map((row) => row.knownBy)).toEqual(expect.arrayContaining(["escalationhandling", "livechat"]));
      expect(run.fresh!.filter((row) => row.asked).every((row) => row.grade)).toBe(true);
      expect(run.fresh!.filter((row) => !row.asked).some((row) => row.grade)).toBe(false);
      expect(shares(run.fresh!, "en")).toEqual({ shape: { pass: 3, total: 3 }, graded: { pass: 3, total: 3 } });
      // Today's prompt words the same labels: the three requirements and the five keywords, each on its own.
      expect(run.today!.map((row) => row.gaps.join(" + ")).sort()).toEqual([...pair!.expected, ...keywords].sort());
      expect(shares(run.today!, "en")).toEqual({ shape: { pass: 0, total: 8 }, graded: { pass: 8, total: 8 } });
    }
    // Every row of this pair has a keyword, whose term names it: no name is the wording's to keep steady.
    expect(steady(pair!.runs.map((run) => run.fresh))).toEqual({ pass: 0, total: 0 });
    expect(problems(result)).toEqual([
      `${SUPPORT}, run 1: a kept answer was taken for something it is not about (Live chat for "customer support")`,
      `${SUPPORT}, run 2: a kept answer was taken for something it is not about (Live chat for "customer support")`,
    ]);
    const text = report(result);
    for (const part of [SUPPORT, "## Shares", "## Questions", `"Did you use coaching?" (skill "coaching"; one thing yes, any job yes, skill named yes)`,
      `"Which coaching did you use?"`, `known from the kept answer under "livechat"`, "## Calls and cost", "| grader | questions_grade | openai:gpt-5.4 | 4 | 0 |",
      "(no price for openai:gpt-5.4)", "| All |  | 6/6 (100%) | 0/16 (0%) | 6/6 (100%) | 16/16 (100%) | 0/0 (–) | 3/3 (100%) |",
      // The three graded shares of each wording: of every question (the line above), of the ones about a label both asked
      // about, and of the ones only it asked. Today's wording alone asked about the two rows a kept answer filled in and
      // about the first line, whose own row is one of those two.
      "## Graded, by the labels asked about", "| Pair | Both asked, new | Both asked, today | Only new asked | Only today asked |",
      `| ${SUPPORT} | 6/6 (100%) | 10/10 (100%) | 0/0 (–) | 6/6 (100%) |`, "| All | 6/6 (100%) | 10/10 (100%) | 0/0 (–) | 6/6 (100%) |",
      `| ${SUPPORT} | 3 | 0 of 2 | 2 | 2 | 2 |`, `- ${SUPPORT}, run 2, missed: Helpdesk tools for "helpdesk software"`, "## Problems"]) {
      expect(text).toContain(part);
    }
    // Without the questions: what the screen gets.
    expect(report(result, false)).not.toContain("## Questions");
    expect(report(result, false)).toContain("## Problems");
  });

  it("keeps a failed wording call as a run without rows, grades nothing for it, and fails the trial", async () => {
    const order: string[] = [];
    const result = await runTrial({ pairs: support() }, {}, standIn(order, "new"), 1);
    expect(result.pairs[0]!.runs).toMatchObject([{ fresh: null }]);
    expect(result.pairs[0]!.runs[0]!.today).toHaveLength(8);
    expect(order.filter((kind) => kind === "grade")).toHaveLength(1);
    expect(problems(result)).toEqual([expect.stringContaining(`${SUPPORT}, the new wording, run 1`)]);
    expect(report(result)).toContain("Run 1, new:\n- failed");
    expect(report(result)).toContain(`| ${SUPPORT} | 3 | 1 of 1 | 0 | 0 | 0 |`);
  });

  it("asks in the CV's language, and lists the requirements with a row in the ad's order", async () => {
    const languages: string[] = [];
    const pairs = loadTrial().pairs.filter(({ id }) => id === "ro-contabil-match" || id === "en-teacher-product-analyst-switch");
    const result = await runTrial({ pairs }, {}, standIn([], undefined, languages), 1);
    expect(result.pairs.map(({ id, language, expected }) => ({ id, language, expected }))).toEqual([
      { id: "ro-contabil-match", language: "ro", expected: ["r0", "r1"] },
      { id: "en-teacher-product-analyst-switch", language: "en", expected: ["r0", "r1", "r2", "r3"] },
    ]);
    expect(languages).toEqual(["ro", "ro", "en", "en"]);
    // The rows themselves come most points first, and in the ad's order among equals: here the first line's, asked
    // through the one keyword of its three that the CV does not show.
    expect(result.pairs[1]!.runs[0]!.fresh![0]!.gaps).toEqual(["r0", "k:aggregation"]);
    // The stand-in words every row in English: none starts as a Romanian question has to.
    expect(shares(result.pairs[0]!.runs[0]!.fresh!, "ro").shape).toEqual({ pass: 0, total: 2 });
  });

  it("takes every pair, or the one pair a run names", () => {
    const pairs = [{ id: "one" }, { id: "two" }];
    expect(chosen(pairs, undefined)).toEqual(pairs);
    expect(chosen(pairs, "two")).toEqual([{ id: "two" }]);
    // A name no pair has is a mistake in the run's setup, not a run of nothing.
    expect(() => chosen(pairs, "three")).toThrow("three");
  });

  it("asks the local pair in the language its person uses the app in, when one is named", async () => {
    // The app writes the questions in the app's language, which need not be the CV's.
    const pairs = [{ id: "one" }, { id: "local" }];
    expect(askedIn(pairs, "local.json", " RO ")).toEqual({ local: "ro" });
    expect(askedIn(pairs, "local.json", undefined)).toEqual({});
    // Without a local pair the last pair is one of the six: each is asked in its CV's language.
    expect(askedIn(pairs, undefined, "ro")).toEqual({});
    expect(askedIn([], "local.json", "ro")).toEqual({});
    expect(() => askedIn(pairs, "local.json", "romanian")).toThrow();
    const languages: string[] = [];
    const result = await runTrial({ pairs: support() }, {}, standIn([], undefined, languages), 1, { [SUPPORT]: "ro" });
    expect(result.pairs[0]!.language).toBe("ro");
    // Both wordings are asked in it and held to its start, which the stand-in's English questions do not have.
    expect(languages).toEqual(["ro", "ro"]);
    expect(report(result)).toContain(`| ${SUPPORT} | ro | 0/5 (0%) | 0/8 (0%) | 5/5 (100%) | 8/8 (100%) |`);
  });

  it("reads a row the CV's enrichment already answers as known, but not as one of the kept answers", async () => {
    const [pair] = support();
    const [role, ...older] = pair!.cv.experience;
    const facts = { items: ["Coaching new colleagues on the phones"], fromNotes: "", updatedAt: "2026-12-01T10:00:00.000Z" };
    const result = await runTrial({ pairs: [{ ...pair!, cv: { ...pair!.cv, experience: [{ ...role!, facts }, ...older] } }] }, loadKnown(), standIn([]), 1);
    expect(result.pairs[0]!.runs[0]!.fresh!.find((row) => row.gaps.includes("k:coaching"))).toEqual({
      gaps: ["r1", "k:coaching"], text: "coaching", skill: "coaching", kind: "skill", asked: false,
    });
    expect(report(result)).toContain(`- r1 + k:coaching: "coaching", known\n`);
    expect(problems(result)).toEqual([expect.stringContaining("Live chat")]);
  });

  it("counts a requirement whose row a kept answer fills in before any wording among the requirements with a row", async () => {
    // The first line shares its row with the keyword "customer support": an answer kept under that very name fills it in.
    const known = { [SUPPORT]: { same: [{ name: "Customer Support", ref: "k:customer support" }], related: [] } };
    const result = await runTrial({ pairs: support() }, known, standIn([]), 1);
    const [pair] = result.pairs;
    expect(pair!.expected).toEqual(["r0", "r1", "r2"]);
    expect(pair!.runs[0]!.fresh!.find((row) => row.gaps.includes("r0"))).toMatchObject({ gaps: ["r0", "k:customer support"], asked: false, knownBy: "customersupport" });
    expect(problems(result)).toEqual([]);
    expect(report(result)).toContain(`| ${SUPPORT} | 3 | 0 of 1 | 1 | 0 | 0 |`);
  });

  it("keeps a failed grader call as questions without answers, which pass nothing", async () => {
    const result = await runTrial({ pairs: support() }, {}, standIn([], "grade"), 1);
    const [run] = result.pairs[0]!.runs;
    expect(run!.fresh!.some((row) => row.grade)).toBe(false);
    expect(shares(run!.fresh!, "en")).toEqual({ shape: { pass: 5, total: 5 }, graded: { pass: 0, total: 5 } });
    expect(problems(result)).toEqual([
      expect.stringContaining(`${SUPPORT}, the grader on the new wording, run 1`), expect.stringContaining(`${SUPPORT}, the grader on today's wording, run 1`),
    ]);
    expect(report(result)).toContain("not graded");
  });

  it("words nothing for a pair whose score failed", async () => {
    const order: string[] = [];
    const result = await runTrial({ pairs: support() }, {}, standIn(order, "score"), 1);
    expect(result.pairs[0]).toMatchObject({ expected: [], runs: [] });
    expect(new Set(order)).toEqual(new Set(["score"]));
    expect(problems(result)).toEqual([expect.stringContaining(`${SUPPORT}, the score`)]);
  });
});
