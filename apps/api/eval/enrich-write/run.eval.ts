import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { analysisFingerprint, emptyCv, type Experience, type Locale } from "@resumora/shared";
import { memoryCvRepo } from "../../src/cv/memory-repo.ts";
import { fakeModel } from "../../src/enrich/fake-model.ts";
import { memoryInsightsRepo } from "../../src/enrich/memory-repo.ts";
import { analyzeRole } from "../../src/enrich/v2/analyze.ts";
import { writeRole } from "../../src/enrich/v2/write.ts";
import { evalProviders, PRICES } from "../providers.ts";
import { CASES, type WriteCase } from "./cases.ts";

/**
 * How the enrichment writer works a person's answers into their lines, on real AI calls (never part of `npm test`).
 * EVAL_RUNS: runs per role (default 1). EVAL_CASE: part of a role's id. EVAL_LIVE_WRITE: absolute path of another
 * checkout's `write.ts`, to run its wording beside this one in the same hour. Output: node_modules/.cache/eval/enrich-write.txt.
 */
const RUNS = Number(process.env.EVAL_RUNS ?? 1);
const OUT = "node_modules/.cache/eval/enrich-write.txt";

async function one(c: WriteCase, write: typeof writeRole): Promise<{ text: string; calls: number; cost: number; failed: boolean }> {
  const role: Experience = {
    id: c.id, title: c.title, company: c.company, location: "", startDate: "2021-01", endDate: c.current ? "" : "2024-01",
    current: c.current ?? false, description: "", notes: [], bullets: c.lines.map((text, i) => ({ id: `b${i + 1}`, text })),
  };
  const appLang: Locale = c.appLang ?? c.locale;
  const cv = memoryCvRepo();
  const insights = memoryInsightsRepo("trial");
  await cv.save({ ...emptyCv(c.locale), experience: [role] }, (await cv.get()).version);
  const fingerprint = analysisFingerprint(role, c.locale);
  const analysis = {
    lines: role.bullets.map((b) => ({ id: b.id, own: "yes", size: "no", tool: "none" })),
    result: { mark: "missing", lines: [], why: "" },
    questions: c.answers.map((a) => ({ lineId: a.line, reason: "", topic: "", text: "", parts: [{ criterion: a.criterion, lineId: a.line, prompt: a.question, options: a.criterion === "size" ? ["10 pieces", "20 pieces"] : ["down by 10%", "down by 20%"] }] })),
  };
  const analysed = await analyzeRole({ cv, insights, model: fakeModel(() => analysis).deps, userId: "trial", questionLanguage: appLang }, { roleId: c.id, fingerprint });
  // The app orders and numbers the questions itself: an answer is sent with the id its question really got.
  const idOf = (a: WriteCase["answers"][number]) => {
    const q = analysed.analysis!.questions.find((x) => x.parts.some((p) => p.criterion === a.criterion && p.lineId === a.line && p.prompt === a.question));
    if (!q) throw new Error(`${c.id}: the question "${a.question}" was not kept`);
    return q.id;
  };
  let calls = 0;
  let cost = 0;
  const model = {
    providers: evalProviders(), fetch,
    logCall: async (e: { provider: string; model: string; inputTokens?: number | null; outputTokens?: number | null }) => {
      calls++;
      const price = PRICES[`${e.provider}:${e.model}`];
      if (price) cost += (e.inputTokens ?? 0) * price.input + (e.outputTokens ?? 0) * price.output;
    },
  };
  try {
    const out = await write({ cv, insights, model, userId: "trial", questionLanguage: appLang }, {
      roleId: c.id, fingerprint,
      answers: c.answers.map((a) => ({ questionId: idOf(a), criterion: a.criterion, lineId: a.line, text: a.text, kind: "option" as const })),
    });
    const lines = out.lines.filter((l) => l.before !== undefined || l.kept).map((l) => `    ${l.kept ? `KEPT (${l.kept}) ` : ""}${l.text}`);
    const flags = [...out.flaggedUnclear.map((f) => `    UNCLEAR ${f.id}: ${f.why}`), ...out.flaggedSupport.map((f) => `    UNSUPPORTED ${f.id}: ${f.why}`)];
    return { text: [...lines, ...flags, `    score ${out.scoreBefore} -> ${out.scoreAfter}, result ${out.result.analysis!.marks.result.mark}, calls ${calls}`, `    says: ${out.explanation}`].join("\n"), calls, cost, failed: false };
  } catch (err) {
    return { text: `    FAILED ${String(err)}`, calls, cost, failed: true };
  }
}

it("writes answers into the lines", async () => {
  mkdirSync("node_modules/.cache/eval", { recursive: true });
  writeFileSync(OUT, "");
  const arms: [string, typeof writeRole][] = [["new", writeRole]];
  const live = process.env.EVAL_LIVE_WRITE;
  if (live) arms.unshift(["live", ((await import(/* @vite-ignore */ live)) as { writeRole: typeof writeRole }).writeRole]);
  let calls = 0;
  let cost = 0;
  let failed = 0;
  for (const c of CASES.filter((x) => x.id.includes(process.env.EVAL_CASE ?? ""))) {
    appendFileSync(OUT, `\n# ${c.id}\n${c.answers.map((a) => `  ${a.line} ${a.criterion}: ${a.text}`).join("\n")}\n${c.lines.map((l, i) => `  b${i + 1}: ${l}`).join("\n")}\n`);
    for (const [name, write] of arms) {
      const runs = await Promise.all(Array.from({ length: RUNS }, () => one(c, write)));
      for (const r of runs) {
        calls += r.calls;
        cost += r.cost;
        if (r.failed) failed++;
        appendFileSync(OUT, `  [${name}]\n${r.text}\n`);
      }
    }
  }
  appendFileSync(OUT, `\ncalls ${calls}, cost $${cost.toFixed(2)}, failed ${failed}\n`);
  if (failed) throw new Error(`${failed} runs failed`);
}, 30 * 60_000);
