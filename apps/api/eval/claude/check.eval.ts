// Manual check with a real key: does Claude accept what the app sends, and how long does it take?
// Four calls, on Claude only, through the app's own callModel and streamModel:
//   1. a small JSON answer            2. the app's largest answer format (a CV import) on a short made-up CV
//   3. a PDF sent as a file           4. a sentence streamed as text
// Run from apps/api:  npm run eval:claude      (EVAL_DEV_VARS can point at another checkout's .dev.vars)
// Prints, for each call: passed or why not, the time, the tokens and the cost. Never a key.
// The report is also saved to apps/api/node_modules/.cache/eval/claude-check.txt.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import { z } from "zod";
import { ImportDraftSchema } from "@resumora/shared";
import { callModel, type AiCallLog, type ModelDeps } from "../../src/ai/call-model.ts";
import { streamModel } from "../../src/ai/stream-model.ts";
import { extractPrompt } from "../../src/imports/prompts.ts";
import { PRICES, evalProviders } from "../providers.ts";

const OUT = join(import.meta.dirname, "../../node_modules/.cache/eval/claude-check.txt");

/** A made-up person: nothing here is anyone's real CV. */
const CV_TEXT = [
  "Ana Pop",
  "Product Designer",
  "ana@example.com · Cluj-Napoca",
  "",
  "Experience",
  "Product Designer, Acme Studio, 2021 – present",
  "- Redesigned the checkout flow of a retail app.",
  "- Ran usability tests with 12 customers.",
  "",
  "Education",
  "BA Design, Example University, 2017 – 2020",
  "",
  "Skills: Figma, user research",
].join("\n");

async function pdfBase64(): Promise<string> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText("Ana Pop, Product Designer, ana@example.com", { x: 50, y: 700, size: 14, font });
  return doc.saveAsBase64();
}

type Row = { name: string; ok: boolean; why: string; seconds: number; calls: AiCallLog[]; note: string };

it("Claude accepts what the app sends", async () => {
  const providers = evalProviders().filter((p) => p.name === "anthropic");
  expect(providers.length, "Claude is not set up: put ANTHROPIC_API_KEY and ANTHROPIC_MODEL in .dev.vars (tools/claude-key.ps1 does it).").toBe(1);
  const model = providers[0]!.model;

  let calls: AiCallLog[] = [];
  /** What Claude said when it refused a request. The app never logs this; the check may, since nothing here is private. */
  let refusal = "";
  /** Claude refused a request as sent (HTTP 400): the app then asks once more without the answer format. */
  let refusedAsSent = false;
  const tracing: typeof fetch = async (input, init) => {
    const res = await fetch(input, init);
    if (!res.ok) refusal = (await res.clone().text().catch(() => "")).slice(0, 400);
    if (res.status === 400) refusedAsSent = true;
    return res;
  };
  const deps: ModelDeps = { providers, fetch: tracing, logCall: async (entry) => void calls.push(entry) };

  const rows: Row[] = [];
  /** Runs one step; `run` returns a short note and whether the answer is the expected one. */
  const step = async (name: string, run: () => Promise<{ ok: boolean; note: string }>) => {
    calls = [];
    refusal = "";
    refusedAsSent = false;
    const started = Date.now();
    let result: { ok: boolean; note: string };
    try {
      result = await run();
      // Claude refuses an answer format that is too large; the app then asks without one. Worth seeing in the report.
      if (refusedAsSent) result = { ...result, note: `${result.note} (asked again without the answer format, after: ${refusal.slice(0, 160)})` };
    } catch (err) {
      const logged = calls.at(-1)?.error ?? (err instanceof Error ? err.message : String(err));
      result = { ok: false, note: [logged, refusal].filter(Boolean).join(" | ") };
    }
    rows.push({ name, ok: result.ok, why: result.ok ? "passed" : "FAILED", seconds: (Date.now() - started) / 1000, calls, note: result.note });
  };

  await step("1. small JSON answer", async () => {
    const out = await callModel(deps, {
      userId: "check", task: "claude_check_small", schema: z.object({ answer: z.string() }),
      system: "Answer in JSON.", user: "Reply with the single word ok.", maxOutputTokens: 100,
    });
    return { ok: out.answer.trim().length > 0, note: `answer: ${out.answer.slice(0, 20)}` };
  });

  await step("2. largest answer format (CV import)", async () => {
    const draft = await callModel(deps, {
      userId: "check", task: "cv_extract", schema: ImportDraftSchema,
      system: extractPrompt, user: `<document>\n${CV_TEXT}\n</document>`, maxOutputTokens: 16_000, timeoutMs: 150_000,
    });
    const text = JSON.stringify(draft);
    return { ok: text.includes("Ana Pop") && text.includes("Acme Studio"), note: "name and employer found in the result" };
  });

  await step("3. PDF sent as a file", async () => {
    const out = await callModel(deps, {
      userId: "check", task: "claude_check_pdf", schema: z.object({ email: z.string() }),
      system: "Read the file and answer in JSON.",
      user: [{ type: "text", text: "Return the email address in this PDF." }, { type: "pdf", filename: "cv.pdf", base64: await pdfBase64() }],
      maxOutputTokens: 200,
    });
    return { ok: out.email.trim() === "ana@example.com", note: `email read: ${out.email.slice(0, 40)}` };
  });

  await step("4. streamed text", async () => {
    const started = Date.now();
    let first: number | undefined;
    let text = "";
    let chunks = 0;
    for await (const chunk of streamModel(deps, {
      userId: "check", task: "claude_check_stream",
      system: "You write one short sentence.", user: "Write one sentence about what a product designer does.", maxOutputTokens: 200,
    })) {
      first ??= Date.now() - started;
      text += chunk;
      chunks++;
    }
    return { ok: text.trim().length > 0, note: `${chunks} pieces, first after ${((first ?? 0) / 1000).toFixed(1)} s` };
  });

  const price = PRICES[`anthropic:${model}`];
  const costOf = (row: Row) =>
    price ? row.calls.reduce((sum, c) => sum + (c.inputTokens ?? 0) * price.input + (c.outputTokens ?? 0) * price.output, 0) : undefined;
  const lines = [
    `=== Claude check: ${model} ===`,
    ...rows.map((row) => {
      const tokens = row.calls.map((c) => `${c.inputTokens ?? "?"} in / ${c.outputTokens ?? "?"} out`).join(", then ") || "no call logged";
      const cost = costOf(row);
      return `${row.name.padEnd(38)} ${row.why.padEnd(7)} ${row.seconds.toFixed(1).padStart(5)} s   ${tokens}${cost === undefined ? "" : `   $${cost.toFixed(4)}`}   ${row.note}`;
    }),
    price ? `total: $${rows.reduce((sum, row) => sum + (costOf(row) ?? 0), 0).toFixed(4)}` : `no price known for ${model}`,
  ];
  const report = lines.join("\n");
  process.stdout.write(`\n${report}\n`);
  mkdirSync(join(OUT, ".."), { recursive: true });
  writeFileSync(OUT, `${report}\n`);

  expect(rows.filter((row) => !row.ok).map((row) => row.name), report).toEqual([]);
});
