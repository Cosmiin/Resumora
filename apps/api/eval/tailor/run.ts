// The tailoring eval: Score 1 (3×, for stability), the full tailoring run through the API routes as the web's one wait
// runs it (prepare, every step written straight into the CV, the 2-page fit through the web's own PDF, then the
// finish with Score 2), with no answers and no confirmed flags. The CV's pages are those of the fitted PDF.
// Real providers: npm run eval:tailor (writes RESULTS.md). The fake model runs in `npm test` (test/tailor-eval.test.ts).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { z } from "zod";
import {
  bulletIssues, CvContentSchema, hasUnknownNumber, isRoleSection, JobExtractionSchema, stepOrder, TailorLanguageSchema,
  type CvContent, type JobExtraction, type MatchScore, type TailorRun,
} from "@resumora/shared";
import type { AiCallLog, ModelDeps, Provider } from "../../src/ai/call-model.ts";
import { createApp, type AppDeps } from "../../src/app.ts";
import { memoryCvRepo } from "../../src/cv/memory-repo.ts";
import { unknownTools } from "../../src/tailor/checks.ts";
import { memoryJobs } from "../../src/jobs/memory-repo.ts";
import { memoryTailorDocs, memoryTailorRepo } from "../../src/tailor/memory-repo.ts";
import { scoreMatch } from "../../src/tailor/score.ts";

export const FIXTURES = join(import.meta.dirname, "fixtures.json");
/** USD per token, from openrouter.ai/api/v1/models on 2026-11-04 (same table as the enrich eval). */
const PRICES: Record<string, { input: number; output: number }> = {
  "openrouter:google/gemini-3.1-flash-lite": { input: 0.00000025, output: 0.0000015 },
  "openai:gpt-5.4-mini": { input: 0.00000075, output: 0.0000045 },
};
export const LIMITS = { invented: 0, costUsd: 0.05, pages: 2, spread: 3 };

const PairSchema = z.object({
  id: z.string(), description: z.string(), locale: z.string(), cv: CvContentSchema, job: JobExtractionSchema,
  /** The language the CV is tailored into, when it is not the one the person's CV is written in. */
  language: TailorLanguageSchema.optional(),
});
export type Pair = z.infer<typeof PairSchema>;

export type Row = {
  id: string;
  score1: (number | null)[];
  spread: number | null;
  score2: number | null;
  keywordsBefore: number | null;
  keywordsAfter: number | null;
  invented: string[];
  costUsd: number;
  unpriced: string[];
  pages: number | null;
  /** How many things the 2-page fit left out (lines, older roles, lighter entries); null when the run failed. */
  left: number | null;
  /** What the finish says counts for less than with the Base CV, in the ad's words (only when the match ended lower). */
  fell: string[];
  /** The Base CV's score (the first of the three) and the tailored CV's, label by label. */
  base: MatchScore | null;
  final: MatchScore | null;
  /** The tailored CV as it goes out; null when the run failed. */
  tailored: CvContent | null;
  /** Every model call of the run (Score 1 once + the tailoring): which, and how long it took. */
  calls: { task: string; ms: number }[];
  problems: string[];
};

/** All 6 pairs, each CV checked against the CV schema and each job against the job schema, before any model call. */
export function loadPairs(file = FIXTURES): Pair[] {
  return z.array(PairSchema).length(6).parse(JSON.parse(readFileSync(file, "utf8")));
}

/** Every written text of a CV (no ids, layout, photo or metadata). */
function cvTexts(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(cvTexts);
  if (value && typeof value === "object") {
    return Object.entries(value)
      .filter(([key]) => !["id", "layout", "schemaVersion", "locale", "photo", "enrichedAt"].includes(key) && !key.endsWith("Id"))
      .flatMap(([, entry]) => cvTexts(entry));
  }
  return [];
}

/**
 * Invented facts: a number in the tailored CV that neither the Base CV nor the job has, an employer the Base CV
 * doesn't have, or a tool name the Base CV doesn't have (the job naming a tool is no basis for claiming it).
 * `wording`: for a CV tailored into another language, its translation, which is what the tailoring wrote from: tool
 * names are looked for there, so a translated title ("Accounting Assistant") is not taken for a tool. Numbers and
 * employers are always held against the person's own CV.
 */
export function inventedFacts(base: CvContent, job: JobExtraction, tailored: CvContent, wording: CvContent = base): string[] {
  const sources = [...cvTexts(base), ...cvTexts(job)];
  const numbers = cvTexts(tailored).filter((text) => hasUnknownNumber(text, sources)).map((text) => `number: ${text}`);
  const employers = new Set(base.experience.map((role) => role.company.trim().toLowerCase()));
  const newEmployers = tailored.experience.filter((role) => role.company.trim() && !employers.has(role.company.trim().toLowerCase()))
    .map((role) => `employer: ${role.company}`);
  const tools = [...new Set(cvTexts(tailored).flatMap((text) => unknownTools(text, [...cvTexts(base), ...cvTexts(wording)])))].map((tool) => `tool: ${tool}`);
  return [...numbers, ...newEmployers, ...tools];
}

/** Share of keyword labels found in the CV (met or partial), in percent. */
function keywordCoverage(score: MatchScore | null): number | null {
  const keywords = score?.labels.filter((label) => label.kind === "keyword") ?? [];
  if (keywords.length === 0) return null;
  return Math.round(100 * keywords.filter((label) => label.status !== "missing").length / keywords.length);
}

function costOf(calls: AiCallLog[]): { cost: number; unpriced: string[] } {
  const unpriced = new Set<string>();
  const cost = calls.reduce((sum, call) => {
    const price = PRICES[`${call.provider}:${call.model}`];
    if (!price) { unpriced.add(`${call.provider}:${call.model}`); return sum; }
    return sum + (call.inputTokens ?? 0) * price.input + (call.outputTokens ?? 0) * price.output;
  }, 0);
  return { cost, unpriced: [...unpriced] };
}

type PdfBuilder = (content: CvContent, template: string) => Promise<Blob>;
/** The web's fit: layout first, then the fewest of `steps` (what may be left out, in order) that bring it to 2 pages. */
type PdfFit = (content: CvContent, template: string, photo: undefined, steps: unknown[]) => Promise<{ pages: number; fits: boolean; left: unknown[] }>;
type WebPdf = { buildCvPdf: PdfBuilder; fitCvPdf: PdfFit };
let pdfBuilder: Promise<WebPdf> | null = null;

/**
 * The web app's own PDF builder. Its fonts are Vite asset URLs (for browsers), so registration is pointed at the
 * local font files, as in the web PDF tests. The path is not a literal so the API typecheck doesn't pull in web code.
 */
function webPdf(): Promise<WebPdf> {
  pdfBuilder ??= (async () => {
    const { Font } = await import("@react-pdf/renderer");
    const require = createRequire(import.meta.url);
    const local = (url: string) => {
      const file = url.split("?")[0]!.split("/").at(-1)!;
      return require.resolve(`@fontsource/${file.split("-latin")[0]}/files/${file}`);
    };
    const register = Font.register.bind(Font);
    Font.register = ((data: Parameters<typeof Font.register>[0]) => register("fonts" in data
      ? { ...data, fonts: data.fonts.map((font) => ({ ...font, src: local(font.src) })) }
      : { ...data, src: local(data.src) })) as typeof Font.register;
    const path = join(import.meta.dirname, "../../../web/src/export/pdf.tsx");
    return await import(/* @vite-ignore */ path) as WebPdf;
  })();
  return pdfBuilder;
}

export async function pageCount(content: CvContent): Promise<number> {
  const { getDocumentProxy } = await import("unpdf");
  const blob = await (await webPdf()).buildCvPdf(content, "classic");
  return (await getDocumentProxy(new Uint8Array(await blob.arrayBuffer()))).numPages;
}

/** One pair: Score 1 three times, then a whole tailoring run as the web runs it, then Score 2 and the fitted PDF's pages. */
export async function runPair(pair: Pair, model: (calls: AiCallLog[]) => ModelDeps): Promise<Row> {
  const row: Row = {
    id: pair.id, score1: [], spread: null, score2: null, keywordsBefore: null, keywordsAfter: null,
    invented: [], costUsd: 0, unpriced: [], pages: null, left: null, fell: [], base: null, final: null, tailored: null, calls: [], problems: [],
  };
  const runCalls: AiCallLog[] = [];
  const stabilityCalls: AiCallLog[] = [];
  const userId = "eval-user";
  let first: MatchScore | null = null;
  for (let i = 0; i < 3; i++) {
    try {
      const score = await scoreMatch({ model: model(i === 0 ? runCalls : stabilityCalls) }, { userId, cv: pair.cv, job: pair.job, keptInferred: new Set() });
      first ??= score;
      row.score1.push(score.total);
    } catch (cause) {
      row.score1.push(null);
      row.problems.push(`score 1 failed: ${(cause as Error).message}`);
    }
  }
  const totals = row.score1.filter((total): total is number => total !== null);
  row.spread = totals.length === 3 ? Math.max(...totals) - Math.min(...totals) : null;
  row.keywordsBefore = keywordCoverage(first);
  row.base = first;
  const runModel = model(runCalls);
  const cv = memoryCvRepo();
  await cv.save(pair.cv, 0);
  const jobs = memoryJobs({ now: () => new Date() });
  const docs = memoryTailorDocs();
  const scores = new Map();
  const deps: AppDeps = {
    appOrigin: "http://127.0.0.1:5173",
    verifyToken: async (token) => (token === "eval" ? { id: userId, token } : null),
    cvRepo: () => cv,
    importRepo: () => { throw new Error("not used"); },
    jobRepo: (user) => jobs.repoFor(user.id),
    tailorRepo: (user) => memoryTailorRepo(user.id, scores, docs),
    insightsRepo: () => { throw new Error("not used"); },
    model: () => runModel,
    queue: { send: async () => {} },
    jobQueue: { send: async () => {} },
    log: () => {},
  };
  const app = createApp(deps);
  const post = async (path: string, body: unknown = {}) => {
    const res = await app.request(path, {
      method: "POST", headers: { authorization: "Bearer eval", "content-type": "application/json" }, body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
    return res.json() as Promise<Record<string, unknown>>;
  };

  try {
    const jobId = crypto.randomUUID();
    await jobs.repoFor(userId).create({ id: jobId, source: "link", url: "https://example.test/job", urlNormalized: jobId, rawText: "eval", jsonLd: null });
    await jobs.admin.finish(jobId, pair.job);
    // The site scores a job against the Base CV before tailoring starts, and the role steps write for that score's gaps.
    if (first) await memoryTailorRepo(userId, scores, docs).saveScore(jobId, "base", null, first);
    const { run } = await post(`/v1/jobs/${jobId}/tailor`, { tone: "neutral", ...(pair.language ? { language: pair.language } : {}) }) as unknown as { run: TailorRun };
    const at = `/v1/tailor-runs/${run.id}`;
    // The web's one wait. Prepared first (a CV in another language is translated); then every step is written straight
    // into the CV: each role, project and volunteering role on its own, every other section as one step, the layout
    // step last. No decisions: proposals that pass the checks are kept, flagged ones stay as the person wrote them.
    await post(`${at}/prepare`);
    for (const section of run.sections.filter((name) => name !== "layout")) {
      const steps = isRoleSection(section) ? stepOrder(run, pair.cv, section).map((roleId) => ({ section, roleId })) : [{ section }];
      for (const step of steps) await post(`${at}/steps/write`, step);
    }
    if (run.sections.includes("layout")) await post(`${at}/steps/write`, { section: "layout" });
    // The 2-page fit: the server settles the CV (four lines a role) and names what may be left out; the rendered PDF
    // says how much of that must be; the server leaves out exactly that.
    const doc = () => [...docs.cvs.values()][0]!;
    const fit = await post(`/v1/tailored/${doc().id}/fit`, { version: doc().version }) as unknown as { cv: { version: number; content: CvContent }; steps: unknown[] };
    const fitted = await (await webPdf()).fitCvPdf(fit.cv.content, "classic", undefined, fit.steps);
    if (fitted.left.length > 0) await post(`/v1/tailored/${doc().id}/fit`, { version: fit.cv.version, apply: fitted.left.length });
    // One score, of the CV that goes out.
    const { score: score2, fell } = await post(`${at}/finish`) as unknown as { score: MatchScore; fell: { text: string }[] };
    const tailored = doc().content;
    row.tailored = tailored;
    row.fell = fell.map((item) => item.text);
    row.final = score2;
    row.score2 = score2.total;
    row.keywordsAfter = keywordCoverage(score2);
    row.invented = inventedFacts(pair.cv, pair.job, tailored, doc().baseSnapshot);
    // The pages of the fitted file itself: the layout the fit chose (tighter spacing, smaller type) is part of it.
    row.pages = fitted.pages;
    row.left = fitted.left.length;
    const many = bulletIssues(tailored).filter((issue) => issue.issue === "many");
    if (many.length > 0) row.problems.push(`${many.length} roles show more than four lines`);
  } catch (cause) {
    row.problems.push(`tailoring failed: ${(cause as Error).message.slice(0, 300)}`);
  }

  const cost = costOf(runCalls);
  row.calls = runCalls.map((call) => ({ task: call.task, ms: call.durationMs }));
  row.costUsd = cost.cost;
  row.unpriced = cost.unpriced;
  if (row.invented.length > LIMITS.invented) row.problems.push(`${row.invented.length} invented facts`);
  if (row.spread !== null && row.spread > LIMITS.spread) row.problems.push(`Score 1 spread ${row.spread} > ${LIMITS.spread}`);
  if (row.costUsd >= LIMITS.costUsd) row.problems.push(`cost $${row.costUsd.toFixed(4)} ≥ $${LIMITS.costUsd}`);
  if (row.unpriced.length) row.problems.push(`no price for ${row.unpriced.join(", ")} (add it to PRICES)`);
  if (row.pages !== null && row.pages > LIMITS.pages) row.problems.push(`${row.pages} pages > ${LIMITS.pages}`);
  return row;
}

const show = (value: number | null, suffix = "") => value === null ? "—" : `${value}${suffix}`;

/** The results as Markdown: one row per pair, then the totals against the pass bar. */
export function report(rows: Row[], when = new Date()): string {
  const lifts = rows.flatMap((row) => row.score1[0] != null && row.score2 !== null ? [row.score2 - row.score1[0]] : []);
  const costs = rows.map((row) => row.costUsd);
  const lines = [
    "# Tailoring eval results",
    "",
    `Run: ${when.toISOString()} · pairs: ${rows.length} · pass bar: 0 invented facts, Score 1 spread ≤ ${LIMITS.spread}, cost < $${LIMITS.costUsd} per run (no letter), ≤ ${LIMITS.pages} pages.`,
    "",
    "| Pair | Score 1 (3 runs) | Spread | Score 2 | Lift | Keywords before → after | Invented facts | Cost per run | Pages | Result |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map((row) => {
      const lift = row.score1[0] != null && row.score2 !== null ? row.score2 - row.score1[0] : null;
      return `| ${row.id} | ${row.score1.map((total) => show(total)).join(" / ")} | ${show(row.spread)} | ${show(row.score2)} | ${lift === null ? "—" : (lift >= 0 ? "+" : "") + lift} | ${show(row.keywordsBefore, "%")} → ${show(row.keywordsAfter, "%")} | ${row.invented.length} | $${row.costUsd.toFixed(4)} | ${show(row.pages)} | ${row.problems.length ? "FAIL: " + row.problems.join("; ").replace(/\|/g, "/") : "pass"} |`;
    }),
    "",
    `Invented facts in total: ${rows.reduce((sum, row) => sum + row.invented.length, 0)}`,
    `Average Score 1 → 2 lift: ${lifts.length ? (lifts.reduce((a, b) => a + b, 0) / lifts.length).toFixed(1) : "—"}`,
    `Cost per run: average $${(costs.reduce((a, b) => a + b, 0) / Math.max(1, costs.length)).toFixed(4)}, highest $${Math.max(0, ...costs).toFixed(4)}`,
    `Pages: at most ${Math.max(0, ...rows.map((row) => row.pages ?? 0))}`,
    `Result: ${rows.filter((row) => row.problems.length === 0).length}/${rows.length} pairs pass`,
  ];
  const invented = rows.flatMap((row) => row.invented.map((fact) => `- ${row.id}: ${fact}`));
  if (invented.length) lines.push("", "## Invented facts", "", ...invented);
  return lines.join("\n") + "\n";
}

/**
 * A fake model that answers each tailoring call the way the real one must: every requirement labelled with
 * evidence quoted from the CV, one job keyword, the layout unchanged. After the first two roles in CV order,
 * proposals condense each role's text to its first words; a tool guess also exercises the truth checks.
 */
const firstWords = (text: string, count: number) => text.split(/\s+/).filter(Boolean).slice(0, count).join(" ");

export function fakeTailorModel(calls: AiCallLog[]): ModelDeps {
  const provider: Provider = { name: "openai", url: "https://fake.test", apiKey: "fake", model: "gpt-5.4-mini" };
  const roleIds: string[] = [];
  const reply = (body: { messages: { role: string; content: unknown }[]; response_format: { json_schema: { name: string } } }) => {
    const task = body.response_format.json_schema.name;
    const user = String(body.messages[1]?.content);
    const system = String(body.messages[0]?.content);
    if (task === "tailor_score") {
      const input = JSON.parse(user) as { cv: CvContent; requirements: { ref: string; text: string }[]; responsibilities: string[] };
      const evidence = cvTexts(input.cv)[0]?.slice(0, 20) ?? null;
      const term = (input.requirements[0]?.text ?? input.responsibilities[0] ?? "").split(/\s+/)[0] ?? "";
      return {
        labels: [
          ...input.requirements.map((r, i) => ({ ref: r.ref, kind: "requirement", status: i % 2 === 0 && evidence ? "met" : "missing", evidence: i % 2 === 0 ? evidence : null, inferred: false })),
          ...(term ? [{ ref: `k:${term}`, kind: "keyword", status: evidence ? "met" : "missing", evidence, inferred: false }] : []),
        ],
        cvSeniority: "mid",
      };
    }
    if (task === "tailor_verify") return { results: [] };
    // A translation that keeps every text: enough to take a CV through the other-language path.
    if (task === "tailor_translate") return { texts: (JSON.parse(user) as { texts: { path: string; text: string }[] }).texts };
    if (system.startsWith("You finish tailoring")) {
      const input = JSON.parse(user) as { order: string[]; headline: string };
      return { order: input.order, headline: input.headline };
    }
    // Experience comes one role at a time, with only that role's text to shorten.
    const input = JSON.parse(user) as { section: string; items: { edit: CvContent["experience"] } };
    if (input.section !== "experience") return { proposals: [] };
    for (const role of input.items.edit) if (!roleIds.includes(role.id)) roleIds.push(role.id);
    // A tempting guess the truth rule must stop: "reporting for clients" becomes a named tool.
    const guessed = input.items.edit.flatMap((role) => role.bullets).filter((bullet) => /reporting for clients/i.test(bullet.text))
      .map((bullet) => ({ itemId: bullet.id, field: "text", text: "Built Power BI reporting for clients", inferred: true, reason: bullet.text, guesses: null }));
    return {
      proposals: [...guessed, ...input.items.edit.filter((role) => roleIds.indexOf(role.id) >= 2).flatMap((role) => [
        { itemId: role.id, field: "description", text: firstWords(role.description, 6), inferred: false, reason: null, guesses: null },
        ...role.bullets.map((bullet) => ({ itemId: bullet.id, field: "text", text: firstWords(bullet.text, 6), inferred: false, reason: null, guesses: null })),
      ].filter((proposal) => proposal.text))],
    };
  };
  return {
    providers: [provider],
    fetch: (async (_url: string, init: RequestInit) => new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(reply(JSON.parse(String(init.body)))) } }],
      usage: { prompt_tokens: 1000, completion_tokens: 200 },
    }), { status: 200 })) as typeof fetch,
    logCall: async (entry) => void calls.push(entry),
  };
}
