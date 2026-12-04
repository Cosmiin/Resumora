import { providersFromEnv, type Provider } from "../src/ai/call-model.ts";

/**
 * The providers a trial runs on: the app's own list and order, from the values the trial was started with
 * (vitest.eval.config.ts reads them from `.dev.vars`).
 * EVAL_PROVIDER narrows the list to the names given, for example `EVAL_PROVIDER=anthropic`, so a trial can
 * measure one provider on its own instead of whichever answers first.
 */
export function evalProviders(): Provider[] {
  const pick = (key: string) => process.env[key] ?? "";
  const all = providersFromEnv({
    OPENROUTER_API_KEY: pick("OPENROUTER_API_KEY"), OPENROUTER_MODEL: pick("OPENROUTER_MODEL"), OPENROUTER_MODEL_STRONG: pick("OPENROUTER_MODEL_STRONG"),
    OPENAI_API_KEY: pick("OPENAI_API_KEY"), OPENAI_MODEL: pick("OPENAI_MODEL"), OPENAI_MODEL_STRONG: pick("OPENAI_MODEL_STRONG"),
    ANTHROPIC_API_KEY: pick("ANTHROPIC_API_KEY"), ANTHROPIC_MODEL: pick("ANTHROPIC_MODEL"), ANTHROPIC_MODEL_STRONG: pick("ANTHROPIC_MODEL_STRONG"),
  });
  const only = pick("EVAL_PROVIDER").split(",").map((name) => name.trim()).filter(Boolean);
  return only.length > 0 ? all.filter((provider) => only.includes(provider.name)) : all;
}

/**
 * USD per token, by `provider:model` as the calls are logged. A trial reports a model that is missing here.
 * The first two: openrouter.ai/api/v1/models on 2026-11-04 (gpt-5.4-mini: its `openai/gpt-5.4-mini` entry).
 * Claude: Anthropic's model table on 2026-12-04 (thinking is billed as output; Haiku's price is for prompts up to
 * 100,000 tokens, which every prompt of the app is).
 */
export const PRICES: Record<string, { input: number; output: number }> = {
  "openrouter:google/gemini-3.1-flash-lite": { input: 0.00000025, output: 0.0000015 },
  "openai:gpt-5.4-mini": { input: 0.00000075, output: 0.0000045 },
  "anthropic:claude-opus-5-5": { input: 0.000004, output: 0.00002 },
  "anthropic:claude-sonnet-5-5": { input: 0.000002, output: 0.00001 },
  "anthropic:claude-haiku-5-5": { input: 0.0000001, output: 0.0000005 },
};
