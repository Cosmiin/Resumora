// Manual trial with real providers: npm run eval:keywords (about 40 calls, a few more when the score checks similar pairs).
// Ten job ads go through the job reading as the app runs it (the reading and the keywords, two calls at once),
// then each job is scored against one CV, so the keywords are checked where they are used.
// The control (control.ts): the keyword call as it was live before job.v6, once per ad on the same page text, so the
// two lists stand side by side in the report. The new list fails on a keyword that is the job's title or company,
// outside 8 to 20 keywords, and on a kept other form the page does not write.
// EVAL_CASE=01 picks one ad. The report goes to node_modules/.cache/eval/keywords.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { hasTerm, recruiterView, visibleTexts, type MatchLabel, type MatchScore } from "@resumora/shared";
import type { AiCallLog, ModelDeps } from "../../src/ai/call-model.ts";
import { processJob } from "../../src/jobs/process.ts";
import { buildJobUserPrompt, jobKeywordsPrompt } from "../../src/jobs/prompts.ts";
import type { JobWork } from "../../src/jobs/repo.ts";
import { memoryTailorDocs, memoryTailorRepo } from "../../src/tailor/memory-repo.ts";
import { ScoreLabelsSchema, scoreMatch } from "../../src/tailor/score.ts";
import { scoreSystemPrompt } from "../../src/tailor/score-prompts.ts";
import { loadPairs, type Pair } from "../tailor/run.ts";
import { evalProviders, PRICES } from "../providers.ts";
import { nameHits, todayKeywords } from "./control.ts";

const CASES = join(import.meta.dirname, "../jobs/cases");
const OUT = join(import.meta.dirname, "../../node_modules/.cache/eval/keywords.json");

/** Each ad and the CV it is scored against: some close matches, some far ones, one Romanian ad with an English CV. */
const PLAN: [caseId: string, pairId: string][] = [
  ["01-greenhouse", "en-backend-mid-match"],
  ["02-lever", "en-teacher-product-analyst-switch"],
  ["03-workday", "ro-contabil-match"],
  ["04-linkedin", "en-chef-data-engineer-mismatch"],
  ["05-indeed", "en-support-weak-cv"],
  ["07-romanian", "en-backend-mid-match"],
  ["08-stated-salary", "en-engineering-manager-long-career"],
  ["10-nursing", "en-support-weak-cv"],
  ["12-logistics", "en-chef-data-engineer-mismatch"],
  ["13-marketing", "en-teacher-product-analyst-switch"],
];

const ExpectedSchema = z.object({ title: z.string(), company: z.string().nullish(), must: z.number(), nice: z.number() });
/** The keyword call's reply since job.v6: each keyword with the other forms the page uses for it. */
const ReplySchema = z.object({ keywords: z.array(z.object({ term: z.string(), also: z.array(z.string()) })) });

type Reply = { system: string; text: string };
type Row = {
  id: string; cv: string; problems: string[];
  title?: string; must?: number; nice?: number;
  keywords?: string[]; modelKeywords?: string[]; droppedKeywords?: string[]; notOnPage?: string[];
  /** The other forms kept per keyword, and the ones the model gave that code dropped. */
  forms?: Record<string, string[]>; droppedForms?: string[];
  /** Keywords that are the job's title or company (none allowed), and the ones standing inside the title (shown, to read by hand). */
  nameHits?: string[]; inTitle?: string[];
  /** The control's list for the same page, judged the same way; onlyNew and onlyToday are what the two lists do not share. */
  control?: { keywords: string[]; nameHits: string[]; inTitle: string[]; error?: string };
  onlyNew?: string[]; onlyToday?: string[];
  readMs?: number; callMs?: number[];
  total?: number | null; band?: string | null; parts?: MatchScore["parts"];
  keywordLabels?: { term: string; status: MatchLabel["status"]; evidence: string | null }[];
  skippedByModel?: string[]; extraFromModel?: string[]; evidenceRejected?: string[];
  calls: AiCallLog[];
};

/** The answer text of one provider reply (Claude's text blocks, or an OpenAI-style message), its JSON object only. */
function answerText(body: string): string {
  try {
    const json = JSON.parse(body) as { content?: { type: string; text?: string }[]; choices?: { message?: { content?: string } }[] };
    const text = json.content ? json.content.filter((block) => block.type === "text").map((block) => block.text ?? "").join("")
      : json.choices?.[0]?.message?.content ?? "";
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    return start >= 0 && end > start ? text.slice(start, end + 1) : text;
  } catch {
    return "";
  }
}

/** A fetch that also keeps each successful reply, with the instructions it answered, so the trial sees what the code dropped. */
function recording(replies: Reply[]): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (response.ok) {
      let system = "";
      try {
        const body = JSON.parse(String(init?.body)) as { system?: string; messages?: { role: string; content: string }[] };
        system = body.system ?? body.messages?.find((message) => message.role === "system")?.content ?? "";
      } catch { /* not a JSON request */ }
      replies.push({ system, text: answerText(await response.clone().text()) });
    }
    return response;
  };
}

const plain = (text: string) => text.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

function loadWork(id: string): { work: JobWork; expected: z.infer<typeof ExpectedSchema> } {
  const folder = join(CASES, id);
  const jsonLdFile = join(folder, "jsonld.json");
  return {
    expected: ExpectedSchema.parse(JSON.parse(readFileSync(join(folder, "expected.json"), "utf8"))),
    work: {
      id, userId: "eval", rawText: readFileSync(join(folder, "page.txt"), "utf8").trim(),
      jsonLd: existsSync(jsonLdFile) ? JSON.parse(readFileSync(jsonLdFile, "utf8")) as Record<string, unknown> : null,
    },
  };
}

async function runCase(caseId: string, pair: Pair, providers: ModelDeps["providers"]): Promise<Row> {
  const row: Row = { id: caseId, cv: pair.id, problems: [], calls: [] };
  const model = (replies: Reply[]): ModelDeps => ({ providers, fetch: recording(replies), logCall: async (entry) => void row.calls.push(entry) });
  const { work, expected } = loadWork(caseId);

  // 1. The job reading, as the queue runs it.
  const jobReplies: Reply[] = [];
  const started = Date.now();
  const today = new Date();
  const result = await processJob({ model: model(jobReplies), now: () => today }, work);
  row.readMs = Date.now() - started;
  row.callMs = row.calls.map((call) => call.durationMs);
  if (!result.ok) {
    row.problems.push(`job reading failed: ${result.code}`);
    return row;
  }
  const job = result.extracted;
  row.title = job.title;
  row.must = job.requirements.filter((item) => item.kind === "must").length;
  row.nice = job.requirements.filter((item) => item.kind === "nice").length;
  if (plain(job.title) !== plain(expected.title)) row.problems.push(`title "${job.title}", expected "${expected.title}"`);
  for (const kind of ["must", "nice"] as const) {
    if (Math.abs(row[kind]! - expected[kind]) > 1) row.problems.push(`${kind} requirements: ${row[kind]}, expected about ${expected[kind]}`);
  }
  if (job.benefits.length > 0) row.problems.push("benefits were read");
  row.keywords = job.keywords;
  // The last keyword reply is the one the job kept: an earlier one of another shape was asked again.
  const keywordReply = jobReplies.filter((reply) => reply.system.startsWith(jobKeywordsPrompt.slice(0, 60))).at(-1);
  let modelReply: z.infer<typeof ReplySchema>["keywords"] = [];
  try {
    if (keywordReply) modelReply = ReplySchema.parse(JSON.parse(keywordReply.text)).keywords;
  } catch {
    row.problems.push("the keyword reply could not be read back");
  }
  row.modelKeywords = modelReply.map(({ term }) => term);
  const kept = new Set((job.keywords ?? []).map(plain));
  row.droppedKeywords = row.modelKeywords.filter((term) => !kept.has(plain(term)));
  if (job.keywords === undefined) row.problems.push("no keywords: both keyword calls failed");
  else if (job.keywords.length < 8 || job.keywords.length > 20) row.problems.push(`${job.keywords.length} keywords, expected 8 to 20`);
  // Shown, not failed: a term in its base form ("picking" for "Pick") is a good keyword the page doesn't hold letter for letter.
  const page = plain(work.rawText + (work.jsonLd ? ` ${JSON.stringify(work.jsonLd)}` : ""));
  row.notOnPage = (job.keywords ?? []).filter((term) => !page.includes(plain(term)));
  // The other forms: each kept one belongs to a keyword of the job and stands on the page as whole words.
  row.forms = job.keywordForms ?? {};
  const keptForms = Object.values(row.forms).flat();
  row.droppedForms = modelReply.flatMap(({ also }) => also).filter((form) => !keptForms.some((one) => plain(one) === plain(form)));
  for (const [term, forms] of Object.entries(row.forms)) {
    if (!(job.keywords ?? []).includes(term)) row.problems.push(`other forms kept for "${term}", which is not a keyword`);
    for (const form of forms) if (!hasTerm(work.rawText, form)) row.problems.push(`other form not on the page: ${form}`);
  }
  // Never the job's title or the company (design 6.6): by the reading's own names and by the case's expected ones.
  const names = [job.title, job.company, expected.title, expected.company];
  row.nameHits = nameHits(job.keywords ?? [], names);
  row.inTitle = (job.keywords ?? []).filter((term) => hasTerm(job.title, term));
  if (row.nameHits.length > 0) row.problems.push(`keywords that are the job's title or company: ${row.nameHits.join(", ")}`);

  // The control: the keyword call as it was live, on the same page text, in the same run. Its failure is reported, not hidden.
  try {
    const before = await todayKeywords(model([]), buildJobUserPrompt(work, today.toISOString().slice(0, 10)));
    row.control = { keywords: before, nameHits: nameHits(before, names), inTitle: before.filter((term) => hasTerm(job.title, term)) };
  } catch (cause) {
    row.control = { keywords: [], nameHits: [], inTitle: [], error: (cause as Error).message };
    row.problems.push(`the control keyword call failed: ${(cause as Error).message}`);
  }
  const todayKeys = new Set(row.control.keywords.map(plain));
  row.onlyNew = (job.keywords ?? []).filter((term) => !todayKeys.has(plain(term)));
  row.onlyToday = row.control.keywords.filter((term) => !kept.has(plain(term)));

  // 2. Score 1, as a new job gets it.
  const scoreReplies: Reply[] = [];
  let score: MatchScore;
  try {
    // A store of its own: each case's similar pairs are checked as a new person's would be.
    score = await scoreMatch({ model: model(scoreReplies), similar: memoryTailorRepo("eval", new Map(), memoryTailorDocs()) }, { userId: "eval", view: recruiterView(pair.cv, { job }), job });
  } catch (cause) {
    row.problems.push(`score failed: ${(cause as Error).message}`);
    return row;
  }
  row.total = score.total;
  row.band = score.band;
  row.parts = score.parts;
  // The score call's own reply: the similar check, when there is one, answers after it.
  const reply = scoreReplies.filter((one) => one.system.startsWith(scoreSystemPrompt.slice(0, 60))).at(-1);
  const modelLabels = reply ? ScoreLabelsSchema.parse(JSON.parse(reply.text)).labels : [];
  const keywordLabels = score.labels.filter((label) => label.kind === "keyword");
  row.keywordLabels = keywordLabels.map((label) => ({ term: label.ref.slice(2), status: label.status, evidence: label.evidence }));
  const supplied = (job.keywords ?? []).map((term) => `k:${term}`.toLowerCase());
  const modelKeywordRefs = modelLabels.filter((label) => label.kind === "keyword").map((label) => label.ref.toLowerCase());
  // A keyword code found on the CV, or one the language rule decided, is never asked of the model.
  const byCode = new Set(score.labels.filter((label) => label.by === "text" || label.by === "rule").map((label) => label.ref.toLowerCase()));
  row.skippedByModel = supplied.filter((ref) => !byCode.has(ref) && !modelKeywordRefs.includes(ref)).map((ref) => ref.slice(2));
  row.extraFromModel = modelKeywordRefs.filter((ref) => !supplied.includes(ref)).map((ref) => ref.slice(2));
  const final = new Map(score.labels.map((label) => [label.ref.toLowerCase(), label]));
  row.evidenceRejected = modelLabels
    .filter((label) => label.status !== "missing" && final.get(label.ref.toLowerCase())?.status === "missing")
    .map((label) => `${label.ref}: ${label.evidence ?? ""}`);

  // The checks the score must meet with the new keywords.
  for (const term of supplied) {
    const count = keywordLabels.filter((label) => label.ref.toLowerCase() === term).length;
    if (count !== 1) row.problems.push(`keyword "${term.slice(2)}" has ${count} labels`);
  }
  if (keywordLabels.length !== supplied.length) row.problems.push(`${keywordLabels.length} keyword labels for ${supplied.length} keywords`);
  const requirementLabels = score.labels.filter((label) => label.kind === "requirement");
  if (requirementLabels.length !== job.requirements.length) row.problems.push(`${requirementLabels.length} requirement labels for ${job.requirements.length} requirements`);
  if (row.skippedByModel.length > 0) row.problems.push(`the score skipped ${row.skippedByModel.length} keyword(s): ${row.skippedByModel.join(", ")}`);
  const texts = visibleTexts(recruiterView(pair.cv, { job }));
  for (const label of score.labels) {
    if (label.status === "missing" || !label.evidence) continue;
    const parts = label.evidence.split(" | ").map((part) => part.trim());
    if (!parts.every((part) => texts.some((text) => text.includes(part)))) row.problems.push(`evidence not on the CV: ${label.ref}`);
  }
  if (!score.parts.keywords) row.problems.push("no keyword part in the score");
  return row;
}

function cost(calls: AiCallLog[]): { usd: number; unpriced: string[] } {
  let usd = 0;
  const unpriced = new Set<string>();
  for (const call of calls) {
    const price = PRICES[`${call.provider}:${call.model}`];
    if (!price) unpriced.add(`${call.provider}:${call.model}`);
    else usd += (call.inputTokens ?? 0) * price.input + (call.outputTokens ?? 0) * price.output;
  }
  return { usd, unpriced: [...unpriced] };
}

describe("job keywords in their own call, with the score", { concurrent: false }, () => {
  it("reads 10 ads and scores each against a CV", async () => {
    const providers = evalProviders();
    expect(providers.length, "Configure a provider API key and model.").toBeGreaterThan(0);
    const pairs = new Map(loadPairs().map((pair) => [pair.id, pair]));
    const plan = PLAN.filter(([id]) => !process.env.EVAL_CASE || id.startsWith(process.env.EVAL_CASE));
    expect(plan.length, "EVAL_CASE must match a case.").toBeGreaterThan(0);
    const rows: Row[] = [];
    for (const [caseId, pairId] of plan) {
      const row = await runCase(caseId, pairs.get(pairId)!, providers);
      rows.push(row);
      process.stdout.write(`${row.problems.length ? "PROBLEMS" : "OK      "} ${caseId} × ${pairId}: ${row.keywords?.length ?? 0} keywords` +
        ` (title or company: ${row.nameHits?.length ?? 0}; today ${row.control?.keywords.length ?? 0} with ${row.control?.nameHits.length ?? 0}), score ${row.total ?? "-"}` +
        `${row.problems.length ? `\n  - ${row.problems.join("\n  - ")}` : ""}\n`);
    }
    const calls = rows.flatMap((row) => row.calls);
    const { usd, unpriced } = cost(calls);
    const summary = {
      cases: rows.length, clean: rows.filter((row) => row.problems.length === 0).length,
      // Keywords that are the job's title or company, over all ads: the new list (none allowed) and the control's.
      nameHits: rows.reduce((sum, row) => sum + (row.nameHits?.length ?? 0), 0),
      nameHitsToday: rows.reduce((sum, row) => sum + (row.control?.nameHits.length ?? 0), 0),
      withForms: rows.filter((row) => Object.keys(row.forms ?? {}).length > 0).length,
      calls: calls.length, failedCalls: calls.filter((call) => call.status === "error").length,
      byTask: Object.fromEntries([...new Set(calls.map((call) => call.task))].map((task) => [task, calls.filter((call) => call.task === task).length])),
      models: [...new Set(calls.map((call) => `${call.provider}:${call.model}`))], usd: Number(usd.toFixed(4)), unpriced,
    };
    process.stdout.write(`\n${JSON.stringify(summary)}\n`);
    mkdirSync(join(OUT, ".."), { recursive: true });
    writeFileSync(OUT, JSON.stringify({ summary, rows: rows.map(({ calls: own, ...row }) => ({ ...row, calls: own.map(({ task, status, durationMs, model }) => ({ task, status, durationMs, model })) })) }, null, 2));
    expect(rows.filter((row) => row.problems.length > 0).map((row) => row.id)).toEqual([]);
  });
});
