// A reading trial with the real AI providers: EVAL_PAIRS=<id>,<id> npm run eval:review -w @resumora/api
// Tailors the picked pairs one after another and writes every CV's lines, before and after, to
// node_modules/.cache/eval/review-trial.md, to be read the way a recruiter would before anything is published.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { providersFromEnv, type AiCallLog, type ModelDeps } from "../../src/ai/call-model.ts";
import { promptVersions } from "../../src/prompts/registry.ts";
import { runPair } from "../tailor/run.ts";
import { reviewPairs } from "./pairs.ts";
import { readable } from "./readable.ts";

const env = (key: string) => process.env[key] ?? "";
const providers = providersFromEnv({
  OPENROUTER_API_KEY: env("OPENROUTER_API_KEY"), OPENROUTER_MODEL: env("OPENROUTER_MODEL"), OPENROUTER_MODEL_STRONG: env("OPENROUTER_MODEL_STRONG"),
  OPENAI_API_KEY: env("OPENAI_API_KEY"), OPENAI_MODEL: env("OPENAI_MODEL"), OPENAI_MODEL_STRONG: env("OPENAI_MODEL_STRONG"),
});
const realModel = (calls: AiCallLog[]): ModelDeps => ({ providers, fetch, logCall: async (entry) => void calls.push(entry) });

// Skipped while the score probe is asked for (EVAL_PROBE), so one command never runs both.
it.skipIf(!!process.env.EVAL_PROBE)("tailors the picked pairs with real providers and writes what a recruiter would read", async () => {
  const all = reviewPairs();
  const ids = (env("EVAL_PAIRS") || "ro-contabil-en-ad,en-backend-ro-ad,ro-qa-mixed-ad").split(",").map((id) => id.trim()).filter(Boolean);
  const picked = ids.map((id) => all.find((pair) => pair.id === id));
  expect(picked.every(Boolean), `Unknown pair in EVAL_PAIRS. Known: ${all.map((pair) => pair.id).join(", ")}`).toBe(true);
  expect(providers.length, "Configure a provider API key and model in apps/api/.dev.vars (or EVAL_DEV_VARS).").toBeGreaterThan(0);
  const pages: string[] = [];
  for (const pair of picked) pages.push(readable(pair!, await runPair(pair!, realModel)));
  const dir = join(import.meta.dirname, "../../node_modules/.cache/eval");
  mkdirSync(dir, { recursive: true });
  const versions = Object.entries(promptVersions()).map(([file, version]) => `${file} v${version}`).join(", ");
  writeFileSync(join(dir, "review-trial.md"), `Prompt versions: ${versions}\n\n---\n\n${pages.join("\n---\n\n")}`);
  process.stdout.write(`Written: ${join(dir, "review-trial.md")}\n`);
}, 40 * 60_000);
