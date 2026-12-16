// The questions trial with the real AI: npm run eval:questions (see README.md). Paid: say the calls and the cost first.
// Writes node_modules/.cache/eval/questions-trial.md, or questions-trial-one.md for a run of one pair (never committed:
// it can hold questions about the person's own CV).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { AiCallLog, ModelDeps } from "../../src/ai/call-model.ts";
import { evalProviders } from "../providers.ts";
import { loadTrial } from "../score-trial/run.ts";
import { askedIn, chosen, loadKnown, problems, report, runTrial } from "./run.ts";

const providers = evalProviders();
const realModel = (calls: AiCallLog[]): ModelDeps => ({ providers, fetch, logCall: async (entry) => void calls.push(entry) });

it("words every pair's gaps five times with the new rows and with today's prompt, grades each run, and meets every bar", async () => {
  // The files are checked first, so a bad pair never reaches a provider.
  const real = process.env.EVAL_REAL || undefined;
  const only = process.env.EVAL_PAIR || undefined;
  const all = loadTrial(real).pairs;
  const known = loadKnown();
  // The local pair is the last of all the pairs, whichever of them this run takes.
  const languages = askedIn(all, real, process.env.EVAL_REAL_LANGUAGE || undefined);
  const pairs = chosen(all, only);
  process.stdout.write(`Pairs: ${pairs.length}, providers: ${providers.map(({ name }) => name).join(", ")}, not in the CV's language: ${JSON.stringify(languages)}\n`);
  expect(providers.length, "Configure a provider API key and model in apps/api/.dev.vars (or EVAL_DEV_VARS).").toBeGreaterThan(0);
  const result = await runTrial({ pairs }, known, realModel, 5, languages);
  const folder = join(import.meta.dirname, "..", "..", "node_modules", ".cache", "eval");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, only ? "questions-trial-one.md" : "questions-trial.md"), report(result));
  // Every question is in the file; the screen gets the rest.
  process.stdout.write(`\n${report(result, false)}`);
  expect(problems(result)).toEqual([]);
}, 3 * 60 * 60_000);
