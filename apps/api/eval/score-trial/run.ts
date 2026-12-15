// The score trial (design 9): the new match score (match/2) against today's (control.ts) on the same pairs in the same
// hour, five runs each with nothing kept between runs, then the similar check on pairs labelled by hand beforehand.
// Measures only: the main part is run.eval.ts (npm run eval:score, real AI and paid, see README.md), so loading this
// file calls no model. The stand-in model runs in `npm test` (test/score-trial.test.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CvContentSchema, JobExtractionSchema, recruiterView, visibleTexts, type CvContent, type MatchScore } from "@resumora/shared";
import type { AiCallLog, ModelDeps } from "../../src/ai/call-model.ts";
import { cvQuote } from "../../src/tailor/evidence.ts";
import { memoryTailorDocs, memoryTailorRepo } from "../../src/tailor/memory-repo.ts";
import { scoreMatch } from "../../src/tailor/score.ts";
import { checkSimilar, type PairVerdict } from "../../src/tailor/similar.ts";
import { PRICES } from "../providers.ts";
import { loadPairs } from "../tailor/run.ts";
import { scoreToday } from "./control.ts";

export const PAIRS = join(import.meta.dirname, "pairs.json");

const HandPairSchema = z.object({
  cvTerm: z.string().min(1), jobTerm: z.string().min(1), adLine: z.string().min(1), label: z.enum(["same", "similar", "unrelated"]),
});
export type HandPair = z.infer<typeof HandPairSchema>;
const TrialFileSchema = z.object({ keywords: z.record(z.string(), z.array(z.string().min(1)).min(1)), similar: z.array(HandPairSchema).min(1) });
const TrialPairSchema = z.object({ id: z.string().min(1), cv: CvContentSchema, job: JobExtractionSchema });
export type TrialPair = z.infer<typeof TrialPairSchema>;
export type Trial = { pairs: TrialPair[]; similar: HandPair[] };

/**
 * The six pairs of the tailoring trial, each job with the keywords pairs.json picks from its own lines (a real job gets
 * them from the job reading; without them today's score would make up its own on every run), and the hand-labelled
 * pairs. `real`: a local file with one more pair, `{ id, cv, job }`, such as the person's Base CV and a job of theirs.
 */
export function loadTrial(real?: string): Trial {
  const file = TrialFileSchema.parse(JSON.parse(readFileSync(PAIRS, "utf8")));
  const pairs: TrialPair[] = loadPairs().map(({ id, cv, job }) => {
    const keywords = file.keywords[id];
    if (!keywords) throw new Error(`pairs.json has no keywords for ${id}`);
    return { id, cv, job: { ...job, keywords } };
  });
  if (real) pairs.push(TrialPairSchema.parse(JSON.parse(readFileSync(real, "utf8"))));
  return { pairs, similar: file.similar };
}

/** The highest total less the lowest, over the runs that gave one; null with fewer than two. */
export function spread(totals: readonly (number | null)[]): number | null {
  const known = totals.filter((total): total is number => total !== null);
  return known.length < 2 ? null : Math.max(...known) - Math.min(...known);
}

export type Agreement = { agree: number; total: number; differ: string[] };
/** How many verdicts, in the pairs' order, agree with the hand labels; the others as "cv ↔ job: hand x, AI y". */
export function agreement(verdicts: readonly (PairVerdict | null | undefined)[], pairs: readonly HandPair[]): Agreement {
  const differ = pairs.flatMap(({ cvTerm, jobTerm, label }, index) =>
    (verdicts[index] === label ? [] : [`${cvTerm} ↔ ${jobTerm}: hand ${label}, AI ${verdicts[index] ?? "none"}`]));
  return { agree: pairs.length - differ.length, total: pairs.length, differ };
}

/**
 * The labels above missing that do not quote what a recruiter gets: each " | " part of the quote must stand in one of
 * the view's visible texts, as the new score checks its own. A label with no quote is listed as "ref: (no quote)".
 */
export function quotesOutsideView(score: MatchScore, view: CvContent): string[] {
  const texts = visibleTexts(view);
  return score.labels.filter(({ status }) => status !== "missing").flatMap(({ ref, evidence }) =>
    (!evidence?.trim() ? [`${ref}: (no quote)`] : cvQuote(evidence, texts) === null ? [`${ref}: ${evidence}`] : []));
}

export type TrialRow = {
  id: string;
  /** The totals of the runs in order, null for a run that failed: the new score, then today's. */
  fresh: (number | null)[];
  today: (number | null)[];
  /** "run n, ref: quote" for each label above missing that quotes outside the recruiter view. */
  outside: string[];
  todayOutside: string[];
};
export type TrialResult = {
  pairs: TrialRow[];
  /** One per run of the similar check; null when the run failed. */
  similar: (Agreement | null)[];
  /** "what, run n: why" for each call that failed. */
  failed: string[];
  calls: { fresh: AiCallLog[]; today: AiCallLog[]; similar: AiCallLog[] };
};

/**
 * Each pair in turn: `runs` times the new score, then today's (each new run with a store of its own, so no pair
 * verdict is kept from one run to the next), then `runs` times the similar check on all the hand pairs in one call.
 * `model` gets the list each scorer's calls are logged in.
 */
export async function runTrial(trial: Trial, model: (calls: AiCallLog[]) => ModelDeps, runs = 5): Promise<TrialResult> {
  const calls: TrialResult["calls"] = { fresh: [], today: [], similar: [] };
  const deps = { fresh: model(calls.fresh), today: model(calls.today), similar: model(calls.similar) };
  const failed: string[] = [];
  const attempt = async <T>(what: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (error) {
      failed.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  const pairs: TrialRow[] = [];
  for (const { id, cv, job } of trial.pairs) {
    const view = recruiterView(cv, { job });
    const row: TrialRow = { id, fresh: [], today: [], outside: [], todayOutside: [] };
    for (let run = 1; run <= runs; run++) {
      const store = memoryTailorRepo("eval", new Map(), memoryTailorDocs());
      const fresh = await attempt(`${id}, new score, run ${run}`, () => scoreMatch({ model: deps.fresh, similar: store }, { userId: "eval", view, job }));
      row.fresh.push(fresh?.total ?? null);
      if (fresh) row.outside.push(...quotesOutsideView(fresh, view).map((line) => `run ${run}, ${line}`));
      const today = await attempt(`${id}, today's score, run ${run}`, () => scoreToday({ model: deps.today }, { userId: "eval", cv, job }));
      row.today.push(today?.total ?? null);
      if (today) row.todayOutside.push(...quotesOutsideView(today, view).map((line) => `run ${run}, ${line}`));
    }
    pairs.push(row);
  }
  const sent = trial.similar.map(({ cvTerm, jobTerm, adLine }, index) => ({ key: `h${index}`, cvTerm, jobTerm, adLine }));
  const similar: (Agreement | null)[] = [];
  for (let run = 1; run <= (sent.length > 0 ? runs : 0); run++) {
    const verdicts = await attempt(`similar check, run ${run}`, () => checkSimilar({ model: deps.similar }, { userId: "eval", pairs: sent }));
    similar.push(verdicts ? agreement(sent.map(({ key }) => verdicts.get(key)), trial.similar) : null);
  }
  return { pairs, similar, failed, calls };
}

/**
 * What keeps the trial from passing (design 9): a failed call; a pair whose new total moves more over the runs than
 * today's does (the bar holds when it moves less, or when neither moves); a label of the new score above missing that
 * quotes outside the recruiter view; a run of the similar check with fewer than 9 in 10 verdicts agreeing.
 */
export function problems(result: TrialResult): string[] {
  const found = [...result.failed];
  for (const row of result.pairs) {
    const fresh = spread(row.fresh);
    const today = spread(row.today);
    if (fresh !== null && today !== null && !(fresh < today || (fresh === 0 && today === 0))) {
      found.push(`${row.id}: the new total moved by ${fresh} over the runs, today's by ${today} (bar: less than today's, or both 0)`);
    }
    for (const line of row.outside) found.push(`${row.id}: the new score quotes outside the recruiter view (${line})`);
  }
  result.similar.forEach((run, index) => {
    if (run && run.agree * 10 < run.total * 9) found.push(`similar check, run ${index + 1}: ${run.agree} of ${run.total} agree with the hand labels (bar: 9 in 10)`);
  });
  return found;
}

const SCORERS = [["fresh", "new score"], ["today", "today's score"], ["similar", "similar check (hand pairs)"]] as const;
const totals = (list: readonly (number | null)[]) => list.map((total) => total ?? "failed").join(", ");
const shown = (value: number | null) => (value === null ? "–" : String(value));

/** The trial as markdown: the totals and their spread, the quotes outside the view, the similar check, calls and cost. */
export function report(result: TrialResult): string {
  const lines = [
    "# Score trial",
    "",
    "New: the match score of this change (match/2), on the recruiter view. Today: the live one (control.ts), on the whole CV.",
    "",
    "## Totals",
    "",
    "| Pair | New | Spread | Today | Spread | Quotes outside the view, new / today |",
    "|---|---|---|---|---|---|",
    ...result.pairs.map((row) => `| ${row.id} | ${totals(row.fresh)} | ${shown(spread(row.fresh))} | ${totals(row.today)} | ${shown(spread(row.today))} | ${row.outside.length} / ${row.todayOutside.length} |`),
    "",
    "## Quotes outside the recruiter view",
    "",
  ];
  const outside = result.pairs.flatMap((row) => [
    ...row.outside.map((line) => `- ${row.id}, new: ${line}`),
    ...row.todayOutside.map((line) => `- ${row.id}, today: ${line}`),
  ]);
  lines.push(...(outside.length > 0 ? outside : ["None."]), "", "## Similar check", "");
  lines.push(...result.similar.map((run, index) => (run
    ? `- Run ${index + 1}: ${run.agree}/${run.total} agree${run.differ.length > 0 ? `. Differ: ${run.differ.join("; ")}` : ""}`
    : `- Run ${index + 1}: failed`)));
  lines.push("", "## Calls and cost", "", "| Scorer | Task | Calls | Failed | Tokens in | Tokens out | USD |", "|---|---|---|---|---|---|---|");
  let usd = 0;
  const unpriced = new Set<string>();
  for (const [key, name] of SCORERS) {
    for (const task of [...new Set(result.calls[key].map((call) => call.task))]) {
      const calls = result.calls[key].filter((call) => call.task === task);
      let cost = 0;
      for (const call of calls) {
        const price = PRICES[`${call.provider}:${call.model}`];
        if (price) cost += (call.inputTokens ?? 0) * price.input + (call.outputTokens ?? 0) * price.output;
        else unpriced.add(`${call.provider}:${call.model}`);
      }
      usd += cost;
      const sum = (field: "inputTokens" | "outputTokens") => calls.reduce((total, call) => total + (call[field] ?? 0), 0);
      lines.push(`| ${name} | ${task} | ${calls.length} | ${calls.filter((call) => call.status === "error").length} | ${sum("inputTokens")} | ${sum("outputTokens")} | ${cost.toFixed(4)} |`);
    }
  }
  lines.push("", `Total: $${usd.toFixed(4)}${unpriced.size > 0 ? ` (no price for ${[...unpriced].join(", ")})` : ""}`);
  const found = problems(result);
  lines.push("", "## Problems", "", ...(found.length > 0 ? found.map((line) => `- ${line}`) : ["None: every bar holds."]), "");
  return lines.join("\n");
}
