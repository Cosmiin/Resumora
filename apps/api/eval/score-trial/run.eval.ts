// The score trial with the real AI: npm run eval:score (see README.md). Paid: say the calls and the cost first.
// Writes node_modules/.cache/eval/score-trial.md (never committed: it can hold the person's own CV lines).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { AiCallLog, ModelDeps } from "../../src/ai/call-model.ts";
import { evalProviders } from "../providers.ts";
import { loadTrial, problems, report, runTrial } from "./run.ts";

const providers = evalProviders();
const realModel = (calls: AiCallLog[]): ModelDeps => ({ providers, fetch, logCall: async (entry) => void calls.push(entry) });

it("scores every pair five times with the new score and today's, checks the hand pairs, and meets every bar", async () => {
  // The files are checked first, so a bad pair never reaches a provider.
  const trial = loadTrial(process.env.EVAL_REAL || undefined);
  process.stdout.write(`Pairs: ${trial.pairs.length}, hand-labelled pairs: ${trial.similar.length}, providers: ${providers.map(({ name }) => name).join(", ")}\n`);
  expect(providers.length, "Configure a provider API key and model in apps/api/.dev.vars (or EVAL_DEV_VARS).").toBeGreaterThan(0);
  const result = await runTrial(trial, realModel);
  const markdown = report(result);
  const folder = join(import.meta.dirname, "..", "..", "node_modules", ".cache", "eval");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "score-trial.md"), markdown);
  process.stdout.write(`\n${markdown}`);
  expect(problems(result)).toEqual([]);
}, 3 * 60 * 60_000);
