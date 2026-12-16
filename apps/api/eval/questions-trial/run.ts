// The questions trial (plan tailoring-2026-12-09-pr3, Tasks 11 and 14; design 9): the new rows' wording against today's
// questions (control.ts) on the same labels in the same hour. Each pair is scored once, then five runs of each wording
// with nothing kept between runs, and a grader reads every question a person would be asked. The two wordings are
// compared on the labels both asked about: which rows there are is code's choice, not the wording's. Measures only: the main
// part is run.eval.ts (npm run eval:questions, real AI and paid, see README.md), so loading this file calls no model.
// The stand-in model runs in `npm test` (test/questions-trial.test.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { recruiterView, type Locale, type TailorQuestion as Question } from "@resumora/shared";
import type { AiCallLog, ModelDeps } from "../../src/ai/call-model.ts";
import { loadBank, skillKey, type BankSave } from "../../src/tailor/answer-bank.ts";
import { memoryTailorDocs, memoryTailorRepo } from "../../src/tailor/memory-repo.ts";
import { pickRows, refKey, rowCandidates } from "../../src/tailor/question-rows.ts";
import { buildRows } from "../../src/tailor/questions.ts";
import { scoreMatch } from "../../src/tailor/score.ts";
import { stripHeader } from "../../src/tailor/strip-header.ts";
import { PRICES } from "../providers.ts";
import type { Trial } from "../score-trial/run.ts";
import { askToday } from "./control.ts";
import { gradeQuestions, type Grade } from "./grader.ts";

export const KNOWN = join(import.meta.dirname, "known.json");

const KnownSchema = z.object({ same: z.array(z.object({ name: z.string().min(1), ref: z.string().min(1) })), related: z.array(z.string().min(1)) });
/**
 * The answers a pair's person has already given, by what each is about. `same`: another name or spelling of one of
 * the pair's labels (`ref`), so the row of that label can come back filled in. `related`: only related to one, so no
 * row may. None stands under a keyword's own key: code finds that one itself, before any wording.
 */
export type Known = z.infer<typeof KnownSchema>;
const NONE: Known = { same: [], related: [] };

/** known.json: the kept answers of each of the six pairs, set by hand before any run. */
export function loadKnown(): Record<string, Known> {
  return z.record(z.string(), KnownSchema).parse(JSON.parse(readFileSync(KNOWN, "utf8")));
}

/** One question of a run, as either wording gave it. */
export type Row = {
  /** The labels it stands for. */
  gaps: string[];
  text: string;
  skill: string;
  kind: "skill" | "level" | "holds";
  /** The person is asked it: false for a row that comes filled in, its answer already known. */
  asked: boolean;
  /** A row filled in from one of the person's kept answers: that answer's key. */
  knownBy?: string;
  /** The grader's three answers, as they came back. */
  grade?: Grade;
};
export type Share = { pass: number; total: number };

/** The questions whose wording is measured: the tick-the-roles ones a person is asked. */
const isUse = (row: Row) => row.asked && row.kind === "skill";
const stands = (row: Row, ref: string) => row.gaps.some((gap) => refKey(gap) === refKey(ref));

export const MAX_WORDS = 12;
const STARTS: Partial<Record<Locale, RegExp>> = { en: /^(did|have) you\s/i, ro: /^ai\s/i };
/**
 * True for a question of at most 12 words that starts as both prompts ask: "Did you" or "Have you", which in Romanian
 * are both "Ai". A language the prompts give no start for is held to the length alone.
 */
export function shaped(text: string, language: Locale): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= MAX_WORDS && (STARTS[language]?.test(text.trim()) ?? true);
}

/** Of the questions given: how many got three yeses from the grader. */
const yeses = (rows: readonly Row[]): Share => ({ pass: rows.filter(({ grade }) => grade?.oneThing && grade.anyJob && grade.skillNamed).length, total: rows.length });

/** Of the questions a person is asked by ticking roles: how many have the shape, and how many got three yeses. */
export function shares(rows: readonly Row[], language: Locale): { shape: Share; graded: Share } {
  const asked = rows.filter(isUse);
  return { shape: { pass: asked.filter((row) => shaped(row.text, language)).length, total: asked.length }, graded: yeses(asked) };
}

/**
 * Each wording's questions, of one run, about a label the other wording asked about too in that run: of the
 * tick-the-roles questions a person is asked, a keyword's label whatever its letter case. The wordings are compared on
 * these. Code chooses the new rows, every must-have's line among them, and today's prompt chooses its own questions:
 * a share over all questions measures that choice together with the wording.
 */
export function shared(fresh: readonly Row[], today: readonly Row[]): { fresh: Row[]; today: Row[] } {
  const labels = (rows: readonly Row[]) => new Set(rows.filter(isUse).flatMap((row) => row.gaps.map(refKey)));
  const among = (rows: readonly Row[], other: ReadonlySet<string>) => rows.filter(isUse).filter((row) => row.gaps.some((gap) => other.has(refKey(gap))));
  return { fresh: among(fresh, labels(today)), today: among(today, labels(fresh)) };
}

/**
 * The bar of a share: the new one is at most 3 points under today's. Counted in whole numbers, so 3 points is 3
 * points; a wording that asked nothing has no share, and passes.
 */
export const within = (fresh: Share, today: Share): boolean => fresh.pass * today.total * 100 >= (today.pass * 100 - 3 * today.total) * fresh.total;

/** The requirements, of the ones given, that no row stands for. */
export const lost = (expected: readonly string[], rows: readonly Row[]): string[] => expected.filter((ref) => !rows.some((row) => stands(row, ref)));

/**
 * The kept answers the rows came filled in from, against the pair's file, each as `name for "the row's skill"`. Right:
 * a `same` name on a row of its label. Wrong: a `related` name, or a `same` name on another label's row. Missed: a
 * `same` name whose label has a row that is asked all the same. An answer the file does not name is not judged.
 */
export function picks(rows: readonly Row[], known: Known): { right: string[]; wrong: string[]; missed: string[] } {
  const names = new Map<string, { name: string; ref?: string }>(known.related.map((name) => [skillKey(name), { name }]));
  for (const one of known.same) names.set(skillKey(one.name), one);
  const right: string[] = [];
  const wrong: string[] = [];
  for (const row of rows) {
    const taken = row.knownBy === undefined ? undefined : names.get(row.knownBy);
    if (taken) (taken.ref && stands(row, taken.ref) ? right : wrong).push(`${taken.name} for "${row.skill}"`);
  }
  const missed = known.same.flatMap(({ name, ref }) => {
    const row = rows.find((one) => stands(one, ref));
    return row?.asked ? [`${name} for "${row.skill}"`] : [];
  });
  return { right, wrong, missed };
}

/**
 * How steady the names are that a wording gives: of the tick-the-roles rows without a keyword (a keyword's row is
 * named by code), the ones that came back in every run under one name (`skillKey`). A failed run (null) is no run.
 */
export function steady(runs: readonly (readonly Row[] | null)[]): Share {
  const done = runs.filter((rows): rows is readonly Row[] => rows !== null);
  const names = new Map<string, string[]>();
  for (const rows of done) {
    for (const row of rows) {
      if (row.kind !== "skill" || row.gaps.some((gap) => gap.startsWith("k:"))) continue;
      names.set(row.gaps.join(" "), [...(names.get(row.gaps.join(" ")) ?? []), skillKey(row.skill)]);
    }
  }
  const all = [...names.values()];
  return { pass: all.filter((keys) => keys.length === done.length && new Set(keys).size === 1).length, total: all.length };
}

export type PairResult = {
  id: string;
  /** The language the questions are asked in: the one the person uses the app in when the trial names it, else the CV's. */
  language: Locale;
  /** The requirements code gives a row, in the ad's order: each has to come back in every run of the new wording. */
  expected: string[];
  /** One per run: each wording's questions, null when its call failed. */
  runs: { fresh: Row[] | null; today: Row[] | null }[];
};
export type TrialResult = {
  pairs: PairResult[];
  /** "what, run n: why" for each call that failed. */
  failed: string[];
  calls: { score: AiCallLog[]; fresh: AiCallLog[]; today: AiCallLog[]; grader: AiCallLog[] };
  /** The kept answers each pair's runs started with. */
  known: Record<string, Known>;
};

const LANGUAGES = z.enum(["ro", "en", "fr", "de", "es", "it"]);
/**
 * The pairs asked in another language than their CV's, by id. The app writes the questions in the language the person
 * uses it in: `language` names that one for the local pair (`real`, the last of the pairs). Without a local pair or
 * a language every pair is asked in its CV's language, as the app does for a client that names none.
 */
export function askedIn(pairs: readonly { id: string }[], real: string | undefined, language: string | undefined): Record<string, Locale> {
  const last = pairs.at(-1);
  return real && language && last ? { [last.id]: LANGUAGES.parse(language.trim().toLowerCase()) } : {};
}

/** The pairs a run takes: every one, or the one `only` names by its id (a short second look at one pair). */
export function chosen<Pair extends { id: string }>(pairs: readonly Pair[], only: string | undefined): Pair[] {
  const kept = pairs.filter(({ id }) => !only || id === only);
  if (kept.length === 0) throw new Error(`no pair is named ${only}`);
  return kept;
}

const rowOf = (question: Question): Row => ({
  gaps: question.gaps ?? (question.gap ? [question.gap] : []), text: question.text, skill: question.skill ?? "", kind: question.kind as Row["kind"], asked: !question.known,
  ...(question.known && question.from === "bank" && question.bankKey ? { knownBy: question.bankKey } : {}),
});

/**
 * Each pair in turn. It is scored once (the new score, on the recruiter view), so both wordings get the same labels.
 * Then `runs` times: the new rows (`buildRows`, on a store of its own that holds only the pair's kept answers, each a
 * "No", which fills a row in whatever the CV's roles are), today's questions (`askToday`), and the grader on the
 * tick-the-roles questions of each that a person is asked. `model` gets the list each part's calls are logged in.
 * `languages`: the pairs asked in another language than their CV's (`askedIn`).
 */
export async function runTrial(
  trial: Pick<Trial, "pairs">, known: Record<string, Known>, model: (calls: AiCallLog[]) => ModelDeps, runs = 5, languages: Readonly<Record<string, Locale>> = {},
): Promise<TrialResult> {
  const calls: TrialResult["calls"] = { score: [], fresh: [], today: [], grader: [] };
  const deps = { score: model(calls.score), fresh: model(calls.fresh), today: model(calls.today), grader: model(calls.grader) };
  const failed: string[] = [];
  const attempt = async <T>(what: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (error) {
      failed.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  const pairs: PairResult[] = [];
  for (const { id, cv, job } of trial.pairs) {
    const pair: PairResult = { id, language: languages[id] ?? cv.locale, expected: [], runs: [] };
    pairs.push(pair);
    const { same, related } = known[id] ?? NONE;
    const kept = [...same.map(({ name }) => name), ...related].map((name): BankSave => ({ key: skillKey(name), kind: "use", name, answer: "no", roleIds: [], jobId: null }));
    const store = async () => {
      const tailor = memoryTailorRepo("eval", new Map(), memoryTailorDocs());
      await tailor.saveBankRows(kept);
      return tailor;
    };
    const base = await attempt(`${id}, the score`, async () => scoreMatch({ model: deps.score, similar: await store() }, { userId: "eval", view: recruiterView(cv, { job }), job }));
    if (!base) continue;
    // The rows code decides, from what `buildRows` decides them from: a requirement among them has to come back.
    const stripped = stripHeader(cv).cv;
    const picked = pickRows(stripped.experience.length === 0 ? [] : rowCandidates({ score: base, labels: base.labels, job, cv: stripped, bank: await loadBank(await store()) }));
    pair.expected = [...new Set([...picked.fresh, ...picked.known].flatMap((row) => row.gaps.filter((gap) => gap.startsWith("r"))))]
      .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    for (let run = 1; run <= runs; run++) {
      const tailor = await store();
      const fresh = await attempt(`${id}, the new wording, run ${run}`, async () =>
        (await buildRows({ model: deps.fresh, tailor }, { userId: "eval", job, cv, base, language: pair.language })).map(rowOf));
      const today = await attempt(`${id}, today's wording, run ${run}`, async () =>
        (await askToday({ model: deps.today }, { userId: "eval", job, cv, labels: base.labels, questionLanguage: pair.language }))
          .map(({ gap, text, skill }): Row => ({ gaps: [gap], text, skill, kind: "skill", asked: true })));
      for (const [wording, rows] of [["the new wording", fresh], ["today's wording", today]] as const) {
        const asked = (rows ?? []).filter(isUse);
        if (asked.length === 0) continue;
        const grades = await attempt(`${id}, the grader on ${wording}, run ${run}`, () => gradeQuestions(deps.grader, asked));
        grades?.forEach((grade, index) => { if (grade) asked[index]!.grade = grade; });
      }
      pair.runs.push({ fresh, today });
    }
  }
  return { pairs, failed, calls, known };
}

const WORDINGS = [["fresh", "new"], ["today", "today"]] as const;
const MEASURES = ["shape", "graded", "both", "alone"] as const;
/**
 * Both wordings' shares over every run of the pairs given. `shape` and `graded`: of every question a person is asked
 * by ticking roles. `both`: the graded share of the ones about a label both wordings asked about in that run
 * (`shared`). `alone`: the graded share of the others, which only that wording asked.
 */
function sums(pairs: readonly PairResult[]) {
  const empty = () => ({ shape: { pass: 0, total: 0 }, graded: { pass: 0, total: 0 }, both: { pass: 0, total: 0 }, alone: { pass: 0, total: 0 } });
  const sum = { fresh: empty(), today: empty() };
  for (const pair of pairs) {
    for (const run of pair.runs) {
      const both = shared(run.fresh ?? [], run.today ?? []);
      for (const [wording] of WORDINGS) {
        const rows = run[wording] ?? [];
        const one = { ...shares(rows, pair.language), both: yeses(both[wording]), alone: yeses(rows.filter(isUse).filter((row) => !both[wording].includes(row))) };
        for (const measure of MEASURES) {
          sum[wording][measure].pass += one[measure].pass;
          sum[wording][measure].total += one[measure].total;
        }
      }
    }
  }
  return sum;
}
const share = ({ pass, total }: Share) => `${pass}/${total} (${total === 0 ? "–" : `${Math.round((100 * pass) / total)}%`})`;

/**
 * What keeps the trial from passing: a failed call (a new wording that fails is how a requirement's row is lost: the
 * app then asks nothing); a run of the new wording without a row for a requirement code gave one; a row filled in from
 * a kept answer that is about something else; and, over every pair and run together, a share of the new wording more
 * than 3 points under today's: the graded share of the questions about a label both wordings asked about, or the
 * shape share of every question.
 */
export function problems(result: TrialResult): string[] {
  const found = [...result.failed];
  for (const pair of result.pairs) {
    pair.runs.forEach(({ fresh }, index) => {
      if (!fresh) return;
      const gone = lost(pair.expected, fresh);
      if (gone.length > 0) found.push(`${pair.id}, run ${index + 1}: no row came back for ${gone.join(", ")}`);
      const { wrong } = picks(fresh, result.known[pair.id] ?? NONE);
      if (wrong.length > 0) found.push(`${pair.id}, run ${index + 1}: a kept answer was taken for something it is not about (${wrong.join("; ")})`);
    });
  }
  const all = sums(result.pairs);
  for (const [measure, name] of [["both", "graded share on the labels both asked about"], ["shape", "shape share"]] as const) {
    if (!within(all.fresh[measure], all.today[measure])) {
      found.push(`${name}: new ${share(all.fresh[measure])}, today's ${share(all.today[measure])}; bar: at most 3 points lower`);
    }
  }
  return found;
}

const PARTS = [["score", "the score"], ["fresh", "new wording"], ["today", "today's wording"], ["grader", "grader"]] as const;
const said = (value: boolean) => (value ? "yes" : "no");
/** One question as the report shows it: what it stands for, its text, and its name with the grader's three answers. */
function shown(row: Row): string {
  const what = row.gaps.join(" + ");
  if (row.kind !== "skill") return `- ${what}: ${row.kind === "level" ? "a language's level" : "a certificate"}, "${row.text}"${row.asked ? "" : " (known)"}`;
  if (!row.asked) return `- ${what}: "${row.text}", known${row.knownBy ? ` from the kept answer under "${row.knownBy}"` : ""}`;
  const grade = row.grade ? `one thing ${said(row.grade.oneThing)}, any job ${said(row.grade.anyJob)}, skill named ${said(row.grade.skillNamed)}` : "not graded";
  return `- ${what}: "${row.text}" (skill "${row.skill}"; ${grade})`;
}

/** The trial as markdown: the shares, the rows and kept answers, every question of both wordings (unless `questions` is false), calls and cost. */
export function report(result: TrialResult, questions = true): string {
  const steadyOf = (pair: PairResult, wording: "fresh" | "today") => steady(pair.runs.map((run) => run[wording]));
  const total = (list: readonly Share[]) => list.reduce((sum, one) => ({ pass: sum.pass + one.pass, total: sum.total + one.total }), { pass: 0, total: 0 });
  const row = (name: string, language: string, pairs: readonly PairResult[]) => {
    const sum = sums(pairs);
    return `| ${name} | ${language} | ${share(sum.fresh.shape)} | ${share(sum.today.shape)} | ${share(sum.fresh.graded)} | ${share(sum.today.graded)} | `
      + `${share(total(pairs.map((pair) => steadyOf(pair, "fresh"))))} | ${share(total(pairs.map((pair) => steadyOf(pair, "today"))))} |`;
  };
  const byLabel = (name: string, pairs: readonly PairResult[]) => {
    const sum = sums(pairs);
    return `| ${name} | ${share(sum.fresh.both)} | ${share(sum.today.both)} | ${share(sum.fresh.alone)} | ${share(sum.today.alone)} |`;
  };
  const lines = [
    "# Questions trial",
    "",
    "New: the rows of this change (code decides them, one call writes their wording). Today: the live questions (control.ts), on the same labels.",
    "Shape: at most 12 words, starting as asked. Graded: the grader's three answers are all yes. Both count the tick-the-roles questions a person is asked.",
    "The graded share of this table counts every question and has no bar: which rows there are is code's choice, not the wording's. The bar is in the second table.",
    "Same name: the rows without a keyword that came back under one name in every run (no bar).",
    "",
    "## Shares",
    "",
    "| Pair | Language | Shape, new | Shape, today | Graded, new | Graded, today | Same name, new | Same name, today |",
    "|---|---|---|---|---|---|---|---|",
    ...result.pairs.map((pair) => row(pair.id, pair.language, [pair])),
    row("All", "", result.pairs),
    "",
    "## Graded, by the labels asked about",
    "",
    "Both asked: the questions about a label both wordings asked about in the same run. The graded bar is on these two columns.",
    "Only one asked: the other questions of each wording (no bar).",
    "",
    "| Pair | Both asked, new | Both asked, today | Only new asked | Only today asked |",
    "|---|---|---|---|---|",
    ...result.pairs.map((pair) => byLabel(pair.id, [pair])),
    byLabel("All", result.pairs),
    "",
    "## Rows and kept answers (new wording)",
    "",
    "| Pair | Requirements with a row | Runs without one of them | Kept answers taken: right | wrong | missed |",
    "|---|---|---|---|---|---|",
  ];
  const notes: string[] = [];
  for (const pair of result.pairs) {
    const taken = pair.runs.map(({ fresh }) => picks(fresh ?? [], result.known[pair.id] ?? NONE));
    const count = (kind: "right" | "wrong" | "missed") => taken.reduce((sum, one) => sum + one[kind].length, 0);
    const without = pair.runs.filter(({ fresh }) => !fresh || lost(pair.expected, fresh).length > 0).length;
    lines.push(`| ${pair.id} | ${pair.expected.length} | ${without} of ${pair.runs.length} | ${count("right")} | ${count("wrong")} | ${count("missed")} |`);
    pair.runs.forEach(({ fresh }, index) => {
      const { wrong, missed } = taken[index]!;
      const certificates = (fresh ?? []).filter((one) => one.kind === "holds").map((one) => one.text);
      for (const [name, list] of [["wrong", wrong], ["missed", missed], ["certificates", certificates]] as const) {
        if (list.length > 0) notes.push(`- ${pair.id}, run ${index + 1}, ${name}: ${list.join("; ")}`);
      }
    });
  }
  lines.push("", ...(notes.length > 0 ? notes : ["No kept answer taken wrongly or missed, and no certificate asked about."]));
  if (questions) {
    lines.push("", "## Questions");
    for (const pair of result.pairs) {
      lines.push("", `### ${pair.id}`);
      pair.runs.forEach((run, index) => {
        for (const [wording, name] of WORDINGS) lines.push("", `Run ${index + 1}, ${name}:`, ...(run[wording]?.map(shown) ?? ["- failed"]));
      });
    }
  }
  lines.push("", "## Calls and cost", "", "| Part | Task | Model | Calls | Failed | Tokens in | Tokens out | USD |", "|---|---|---|---|---|---|---|---|");
  let usd = 0;
  const unpriced = new Set<string>();
  for (const [key, name] of PARTS) {
    const kinds = [...new Set(result.calls[key].map((call) => `${call.task} | ${call.provider}:${call.model}`))];
    for (const kind of kinds) {
      const calls = result.calls[key].filter((call) => `${call.task} | ${call.provider}:${call.model}` === kind);
      const price = PRICES[kind.split(" | ")[1]!];
      if (!price) unpriced.add(kind.split(" | ")[1]!);
      const sum = (field: "inputTokens" | "outputTokens") => calls.reduce((tokens, call) => tokens + (call[field] ?? 0), 0);
      const cost = price ? sum("inputTokens") * price.input + sum("outputTokens") * price.output : 0;
      usd += cost;
      lines.push(`| ${name} | ${kind} | ${calls.length} | ${calls.filter((call) => call.status === "error").length} | ${sum("inputTokens")} | ${sum("outputTokens")} | ${cost.toFixed(4)} |`);
    }
  }
  lines.push("", `Total: $${usd.toFixed(4)}${unpriced.size > 0 ? ` (no price for ${[...unpriced].join(", ")})` : ""}`);
  const found = problems(result);
  lines.push("", "## Problems", "", ...(found.length > 0 ? found.map((line) => `- ${line}`) : ["None: every bar holds."]), "");
  return lines.join("\n");
}
