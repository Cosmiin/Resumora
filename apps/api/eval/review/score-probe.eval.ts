// What the score model answers, label by label, before the code checks it: EVAL_PROBE=<id>,<id> npm run eval:review -w @resumora/api
// For each picked pair it asks for the labels the way scoreMatch does and writes, for every label, the model's own
// status and quote next to whether the quote is on the CV word for word (a quote that is not counts as "missing").
// Runs only when EVAL_PROBE is set. Result: node_modules/.cache/eval/score-probe.md
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { z } from "zod";
import { JobExtractionSchema, MatchLabelSchema } from "@resumora/shared";
import { callModel, providersFromEnv, type AiCallLog } from "../../src/ai/call-model.ts";
import { scoreSystemPrompt, scoreUserMessage } from "../../src/tailor/score-prompts.ts";
import { scoredTexts } from "../../src/tailor/score.ts";
import { stripHeader } from "../../src/tailor/strip-header.ts";
import { reviewPairs } from "./pairs.ts";

const env = (key: string) => process.env[key] ?? "";
const providers = providersFromEnv({
  OPENROUTER_API_KEY: env("OPENROUTER_API_KEY"), OPENROUTER_MODEL: env("OPENROUTER_MODEL"), OPENROUTER_MODEL_STRONG: env("OPENROUTER_MODEL_STRONG"),
  OPENAI_API_KEY: env("OPENAI_API_KEY"), OPENAI_MODEL: env("OPENAI_MODEL"), OPENAI_MODEL_STRONG: env("OPENAI_MODEL_STRONG"),
});
const Schema = z.object({ labels: z.array(MatchLabelSchema), cvSeniority: JobExtractionSchema.shape.seniority });

it.skipIf(!env("EVAL_PROBE"))("writes the score model's own labels next to the quote check", async () => {
  const all = reviewPairs();
  const picked = env("EVAL_PROBE").split(",").map((id) => id.trim()).filter(Boolean).map((id) => all.find((pair) => pair.id === id));
  expect(picked.every(Boolean), `Unknown pair in EVAL_PROBE. Known: ${all.map((pair) => pair.id).join(", ")}`).toBe(true);
  const out: string[] = [];
  for (const pair of picked) {
    const calls: AiCallLog[] = [];
    const cv = stripHeader(pair!.cv).cv;
    const texts = scoredTexts(pair!.cv);
    out.push(`# ${pair!.id}`, "");
    try {
      const reply = await callModel({ providers, fetch, logCall: async (entry) => void calls.push(entry) }, {
        userId: "eval-user", task: "tailor_score", tier: "cheap", schema: Schema, system: scoreSystemPrompt,
        user: scoreUserMessage(cv, pair!.job), maxOutputTokens: 12000,
      });
      out.push(`Level read from the CV: ${reply.cvSeniority} · calls: ${calls.map((call) => `${call.provider}:${call.model} ${call.status}${call.error ? ` (${call.error})` : ""}`).join(", ")}`, "");
      for (const label of reply.labels) {
        const what = label.kind === "requirement" ? pair!.job.requirements[Number(label.ref.slice(1))]?.text ?? "(no such requirement)" : label.ref.slice(2);
        const parts = (label.evidence ?? "").split(" | ").map((part) => part.trim()).filter(Boolean);
        const off = parts.filter((part) => !texts.some((text) => text.includes(part)));
        const check = label.status === "missing" ? "" : parts.length === 0 ? " · NO QUOTE" : off.length ? ` · NOT ON THE CV: ${off.map((part) => `"${part}"`).join(", ")}` : " · quote ok";
        out.push(`- ${label.ref} ${label.status}${label.inferred ? " (guess)" : ""}: ${what}`, `  quote: ${label.evidence ?? "—"}${check}`);
      }
    } catch (cause) {
      out.push(`The call failed: ${(cause as Error).message}`, `calls: ${calls.map((call) => `${call.provider}:${call.model} ${call.status}${call.error ? ` (${call.error})` : ""}`).join(", ")}`);
    }
    out.push("");
  }
  const dir = join(import.meta.dirname, "../../node_modules/.cache/eval");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "score-probe.md"), out.join("\n"));
  process.stdout.write(`Written: ${join(dir, "score-probe.md")}\n`);
}, 20 * 60_000);
