// What the score model answers, label by label, before the code checks it: EVAL_PROBE=<id>,<id> npm run eval:review -w @resumora/api
// For each picked pair it lists what code decided, asks the model for the rest the way scoreMatch does, and writes, for
// every label, the model's own status and quote next to whether the quote is on the CV (a quote that is not counts as
// "missing").
// Runs only when EVAL_PROBE is set. Result: node_modules/.cache/eval/score-probe.md
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { recruiterView, visibleTexts, type MatchLabel } from "@resumora/shared";
import { callModel, type AiCallLog } from "../../src/ai/call-model.ts";
import { evalProviders } from "../providers.ts";
import { cvQuote } from "../../src/tailor/evidence.ts";
import { scoreSystemPrompt, scoreUserMessage } from "../../src/tailor/score-prompts.ts";
import { ScoreLabelsSchema, splitByCode } from "../../src/tailor/score.ts";
import { stripHeader } from "../../src/tailor/strip-header.ts";
import { reviewPairs } from "./pairs.ts";

const env = (key: string) => process.env[key] ?? "";
const providers = evalProviders();

it.skipIf(!env("EVAL_PROBE"))("writes the score model's own labels next to the quote check", async () => {
  const all = reviewPairs();
  const picked = env("EVAL_PROBE").split(",").map((id) => id.trim()).filter(Boolean).map((id) => all.find((pair) => pair.id === id));
  expect(picked.every(Boolean), `Unknown pair in EVAL_PROBE. Known: ${all.map((pair) => pair.id).join(", ")}`).toBe(true);
  const out: string[] = [];
  for (const pair of picked) {
    const calls: AiCallLog[] = [];
    // As scoreMatch reads it: the CV a recruiter gets for this job.
    const view = recruiterView(pair!.cv, { job: pair!.job });
    const cv = stripHeader(view).cv;
    const texts = visibleTexts(view);
    const what = (label: Pick<MatchLabel, "kind" | "ref">) =>
      label.kind === "requirement" ? pair!.job.requirements[Number(label.ref.slice(1))]?.text ?? "(no such requirement)" : label.ref.slice(2);
    const { decided, requirements, keywords } = splitByCode(cv, pair!.job);
    out.push(`# ${pair!.id}`, "", "Decided by code:");
    for (const label of decided.values()) out.push(`- ${label.ref} ${label.status} (${label.by}): ${what(label)}`, `  quote: ${label.evidence ?? "—"}`);
    out.push("");
    if (requirements.length === 0 && keywords.length === 0) {
      out.push("Nothing left for the model: no call.", "");
      continue;
    }
    try {
      const reply = await callModel({ providers, fetch, logCall: async (entry) => void calls.push(entry) }, {
        userId: "eval-user", task: "tailor_score", tier: "cheap", schema: ScoreLabelsSchema, system: scoreSystemPrompt,
        user: scoreUserMessage(cv, requirements, keywords), maxOutputTokens: 12000,
      });
      out.push(`Asked the model: ${requirements.length} requirements, ${keywords.length} keywords · calls: ${calls.map((call) => `${call.provider}:${call.model} ${call.status}${call.error ? ` (${call.error})` : ""}`).join(", ")}`, "");
      for (const label of reply.labels) {
        const parts = (label.evidence ?? "").split(" | ").map((part) => part.trim()).filter(Boolean);
        const off = parts.filter((part) => cvQuote(part, texts) === null);
        const check = label.status === "missing" ? "" : parts.length === 0 ? " · NO QUOTE" : off.length ? ` · NOT ON THE CV: ${off.map((part) => `"${part}"`).join(", ")}` : " · quote ok";
        out.push(`- ${label.ref} ${label.status}${label.status === "similar" ? ` (${label.cvTerm ?? "?"} for ${label.jobTerm ?? "?"})` : ""}: ${what(label)}`, `  quote: ${label.evidence ?? "—"}${check}`);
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
