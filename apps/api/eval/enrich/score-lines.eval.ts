// Manual evaluation: what the grader gives each line of a role, with the real AI. For trying a score rule on roles
// whose lines are already written: each role in the list is scored several times as the app scores it, and every
// line's five grades are kept, so a rule can be worked out on them afterwards and the spread between runs is seen.
// The roles come from a file outside the repo (their text never goes into the repo):
//   EVAL_LINES_FILE=<json> : { "roles": [{ "id": "…", "base": "own" | "<a case id of cases.ts>", "lines": ["…"] }] }
//   EVAL_ROLE_FILE=<json>  : the role "own" stands on (title, company, period, notes), as for the whole-role eval.
//   EVAL_RUNS=<n>          : how many times each role is scored (3 when not given).
// Run from apps/api: npx vitest run --config vitest.eval.config.ts eval/enrich/score-lines
// The grades are saved to node_modules/.cache/eval/score-lines-last.json.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ExperienceSchema, emptyCv, fingerprint, type Experience, type Locale } from "@resumora/shared";
import { providersFromEnv, type AiCallLog, type ModelDeps } from "../../src/ai/call-model.ts";
import { memoryCvRepo } from "../../src/cv/memory-repo.ts";
import { memoryInsightsRepo } from "../../src/enrich/memory-repo.ts";
import { scoreRole } from "../../src/enrich/score.ts";
import { WHOLE_ROLE_CASES } from "./cases.ts";

const OUT = join(import.meta.dirname, "../../node_modules/.cache/eval/score-lines-last.json");
const envPick = (k: string) => process.env[k] ?? "";

type Listed = { id: string; base: string; lines: string[] };
type Graded = {
  id: string; run: number; score: number | null; lines: number | null; coverage: number;
  marks: Record<string, string>;
  bullets: { text: string; score: number; contribution: string; clarity: string; specificity: string; impact: string; concise: string; issue: string; said: { text: string; line: number; impact: string } | null }[];
};

function base(name: string): { role: Experience; locale: Locale } {
  if (name === "own") {
    const file = process.env.EVAL_ROLE_FILE;
    if (!file || !existsSync(file)) throw new Error("EVAL_ROLE_FILE is needed for a role that stands on \"own\"");
    const raw = JSON.parse(readFileSync(file, "utf8")) as { locale?: Locale; role?: unknown };
    return { role: ExperienceSchema.parse(raw.role), locale: raw.locale ?? "en" };
  }
  const found = WHOLE_ROLE_CASES.find((c) => c.id === name);
  if (!found) throw new Error(`No case named ${name} in cases.ts`);
  return { role: found.role, locale: found.locale };
}

async function grade(listed: Listed, run: number, model: ModelDeps): Promise<Graded> {
  const { role: from, locale } = base(listed.base);
  // The first line keeps the id of the base role's first line, so an answer given about that line still has its line.
  const role: Experience = { ...from, bullets: listed.lines.map((text, i) => ({ id: (i === 0 && from.bullets[0]?.id) || `l${i + 1}`, text })) };
  const cv = memoryCvRepo();
  await cv.save({ ...emptyCv(locale), experience: [role] }, 0);
  const deps = { cv, insights: memoryInsightsRepo("eval"), model, userId: "eval" };
  const result = await scoreRole(deps, { roleId: role.id, fingerprint: fingerprint(role, locale), fresh: true });
  if (!result.coverage) throw new Error(`no coverage for ${listed.id}`);
  return {
    id: listed.id, run, score: result.score, lines: result.lines ?? null, coverage: result.coverage.score,
    marks: result.coverage.marks,
    bullets: result.bullets.map((b, i) => ({
      text: listed.lines[i]!, score: b.score, contribution: b.contribution, clarity: b.clarity,
      specificity: b.specificity, impact: b.impact, concise: b.concise ?? "specific", issue: b.issue, said: b.said ?? null,
    })),
  };
}

it("what the grader gives each line of the listed roles", async () => {
  const file = process.env.EVAL_LINES_FILE;
  if (!file || !existsSync(file)) throw new Error("EVAL_LINES_FILE is needed: a JSON file with the roles to score");
  const roles = (JSON.parse(readFileSync(file, "utf8")) as { roles: Listed[] }).roles;
  const runs = Number(process.env.EVAL_RUNS ?? 3);
  const calls: AiCallLog[] = [];
  const model: ModelDeps = {
    providers: providersFromEnv({
      OPENROUTER_API_KEY: envPick("OPENROUTER_API_KEY"), OPENROUTER_MODEL: envPick("OPENROUTER_MODEL"),
      OPENAI_API_KEY: envPick("OPENAI_API_KEY"), OPENAI_MODEL: envPick("OPENAI_MODEL"),
    }),
    fetch,
    logCall: async (entry: AiCallLog) => void calls.push(entry),
  };
  const jobs = roles.flatMap((r) => Array.from({ length: runs }, (_, i) => ({ r, run: i + 1 })));
  const graded: Graded[] = [];
  const failed: string[] = [];
  // Three at a time: the grader is asked as the app asks it, only not one role after the other.
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++]!;
      try {
        graded.push(await grade(job.r, job.run, model));
      } catch (err) {
        failed.push(`${job.r.id} run ${job.run}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }));
  graded.sort((a, b) => a.id.localeCompare(b.id) || a.run - b.run);
  mkdirSync(join(OUT, ".."), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ graded, failed }, null, 1));
  const used = [...new Set(calls.filter((l) => l.status === "ok").map((l) => `${l.provider}/${l.model}`))].join(", ");
  console.log(`roles: ${roles.length} · scored ${graded.length} of ${jobs.length} · failed ${failed.length} · ${used}`);
  expect(graded.length + failed.length).toBe(jobs.length);
});
