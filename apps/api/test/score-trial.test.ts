// The score trial's own checks (design 2026-12-09, section 9), with no provider: its measures, its hand-labelled pairs,
// and short runs on a stand-in model. The trial itself is `npm run eval:score` (real AI, paid; see its README).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

// From before the trial's file is loaded, every network call is refused and kept: loading it must call no model.
const network = vi.hoisted(() => {
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  globalThis.fetch = (async (...args: unknown[]) => {
    calls.push(args);
    throw new Error("No network in tests");
  }) as typeof fetch;
  return { calls, original };
});

import { computeMatchScore, hasTerm, recruiterView, type MatchLabel } from "@resumora/shared";
import type { AiCallLog, ModelDeps, Provider } from "../src/ai/call-model.ts";
import { similarSystemPrompt } from "../src/tailor/similar-prompts.ts";
import { agreement, loadTrial, problems, quotesOutsideView, report, runTrial, spread, type HandPair } from "../eval/score-trial/run.ts";
import { loadPairs } from "../eval/tailor/run.ts";

afterAll(() => { globalThis.fetch = network.original; });

const provider: Provider = { name: "openai", url: "https://fake.test", apiKey: "fake", model: "gpt-5.4-mini" };
type Body = { messages: { content: unknown }[]; response_format: { json_schema: { name: string } } };
type Asked = { ref: string };

/**
 * A model that finds nothing: every label it is asked for is missing, and every pair is "similar". It notes which
 * prompt each call came from: the new score's, today's (control.ts) or the similar check's. `failToday`: today's
 * score answers 500.
 */
function standIn(order: string[], failToday = false) {
  return (calls: AiCallLog[]): ModelDeps => ({
    providers: [provider],
    fetch: (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Body;
      const user = JSON.parse(String(body.messages[1]!.content)) as { requirements?: Asked[]; keywords?: Asked[]; pairs?: { id: string }[] };
      let answer: unknown;
      if (body.response_format.json_schema.name === "tailor_similar") {
        order.push("similar");
        answer = { verdicts: user.pairs!.map(({ id }) => ({ id, verdict: "similar" })) };
      } else {
        const today = String(body.messages[0]!.content).startsWith("Label the CV's match");
        order.push(today ? "today" : "new");
        if (today && failToday) return new Response("{}", { status: 500 });
        const missing = (kind: string) => ({ ref }: Asked) => ({ ref, kind, status: "missing", evidence: null, inferred: false, cvTerm: null, jobTerm: null });
        answer = { labels: [...(user.requirements ?? []).map(missing("requirement")), ...(user.keywords ?? []).map(missing("keyword"))], cvSeniority: "mid" };
      }
      return new Response(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }],
        usage: { prompt_tokens: 1000, completion_tokens: 100 },
      }), { status: 200 });
    }) as typeof fetch,
    logCall: async (entry) => void calls.push(entry),
  });
}

describe("the score trial (design 9)", () => {
  it("calls no model when its file is loaded", () => {
    expect(network.calls).toEqual([]);
  });

  it("measures the spread of the totals that came back: the highest less the lowest", () => {
    expect(spread([60, 62, 61, 65, 60])).toBe(5);
    expect(spread([60, null, 64])).toBe(4);
    expect(spread([60, null])).toBeNull();
  });

  it("counts the verdicts that agree with the hand labels, and names the others", () => {
    const line = "Practical PostgreSQL query optimization experience.";
    const pairs: HandPair[] = [
      { cvTerm: "MySQL", jobTerm: "PostgreSQL", adLine: line, label: "similar" },
      { cvTerm: "Postgres", jobTerm: "PostgreSQL", adLine: line, label: "same" },
      { cvTerm: "kitchen inventory", jobTerm: "PostgreSQL", adLine: line, label: "unrelated" },
    ];
    expect(agreement(["similar", "similar", "unrelated"], pairs)).toEqual({ agree: 2, total: 3, differ: ["Postgres ↔ PostgreSQL: hand same, AI similar"] });
    expect(agreement([], pairs)).toMatchObject({ agree: 0, total: 3 });
  });

  it("lists every label above missing that does not quote the recruiter view: a note, one part of a quote, no quote", () => {
    const [pair] = loadPairs();
    const [role, ...older] = pair!.cv.experience;
    const note = { id: "n1", question: "Who did you negotiate with?", answer: "Our card processors, every quarter", via: ["type" as const], askedAt: "2026-12-01T10:00:00.000Z" };
    const cv = { ...pair!.cv, experience: [{ ...role!, notes: [note] }, ...older] };
    const view = recruiterView(cv, { job: pair!.job });
    const shown = role!.bullets[0]!.text;
    const label = (ref: string, status: MatchLabel["status"], evidence: string | null): MatchLabel => ({ ref, kind: "requirement", status, evidence, inferred: false });
    const score = computeMatchScore({ job: pair!.job, cvSeniority: null, keptInferred: new Set(), labels: [
      label("r0", "met", shown),
      label("r1", "met", note.answer),
      label("r2", "partial", `${shown} | ${note.question}`),
      label("r3", "missing", null),
    ] });
    expect(quotesOutsideView(score, view)).toEqual([`r1: ${note.answer}`, `r2: ${shown} | ${note.question}`]);
    expect(quotesOutsideView({ ...score, labels: [label("r0", "similar", null)] }, view)).toEqual(["r0: (no quote)"]);
  });

  it("gives each of the six ads keywords from its own lines, and labels about 20 pairs from those ads by hand", () => {
    const { pairs, similar } = loadTrial();
    const ads = loadPairs();
    expect(pairs.map(({ id }) => id)).toEqual(ads.map(({ id }) => id));
    for (const { id, job } of pairs) {
      const lines = [...job.requirements.map(({ text }) => text), ...job.responsibilities];
      expect(job.keywords?.length, id).toBeGreaterThan(0);
      for (const term of job.keywords ?? []) expect(lines.some((line) => hasTerm(line, term)), `${id}: ${term}`).toBe(true);
    }
    expect(similar.length).toBeGreaterThanOrEqual(18);
    expect(similar.length).toBeLessThanOrEqual(22);
    expect(new Set(similar.map(({ label }) => label))).toEqual(new Set(["same", "similar", "unrelated"]));
    const adLines = ads.flatMap(({ job }) => job.requirements.map(({ text }) => text));
    for (const { cvTerm, jobTerm, adLine } of similar) {
      expect(adLines, adLine).toContain(adLine);
      expect(hasTerm(adLine, jobTerm), jobTerm).toBe(true);
      // The similar check is never measured on its own prompt's examples.
      expect(hasTerm(similarSystemPrompt, cvTerm) || hasTerm(similarSystemPrompt, jobTerm), `${cvTerm} ↔ ${jobTerm}`).toBe(false);
    }
  });

  it("adds the person's own pair from a local file when one is named", () => {
    const [pair] = loadPairs();
    const file = join(mkdtempSync(join(tmpdir(), "score-trial-")), "real.json");
    writeFileSync(file, JSON.stringify({ id: "real", cv: pair!.cv, job: { ...pair!.job, keywords: ["TypeScript"] } }));
    const { pairs } = loadTrial(file);
    expect(pairs).toHaveLength(7);
    expect(pairs.at(-1)).toMatchObject({ id: "real", job: { keywords: ["TypeScript"] } });
  });

  it("scores each pair with the new and today's scorer in turn, then checks the hand pairs, and holds each to its bar", async () => {
    const order: string[] = [];
    const trial = loadTrial();
    // The first three hand pairs are one of each label: a stand-in that says "similar" to all agrees on one.
    const result = await runTrial({ pairs: trial.pairs.slice(0, 1), similar: trial.similar.slice(0, 3) }, standIn(order), 2);
    expect(order).toEqual(["new", "today", "new", "today", "similar", "similar"]);
    const [row] = result.pairs;
    expect(row).toMatchObject({ id: trial.pairs[0]!.id, outside: [], todayOutside: [] });
    expect(row!.fresh).toHaveLength(2);
    expect(row!.today).toHaveLength(2);
    expect(spread(row!.fresh)).toBe(0);
    expect(spread(row!.today)).toBe(0);
    expect(result.failed).toEqual([]);
    expect([result.calls.fresh.length, result.calls.today.length, result.calls.similar.length]).toEqual([2, 2, 2]);
    expect(result.similar.map((run) => (run ? `${run.agree}/${run.total}` : null))).toEqual(["1/3", "1/3"]);
    expect(problems(result)).toEqual([
      "similar check, run 1: 1 of 3 agree with the hand labels (bar: 9 in 10)",
      "similar check, run 2: 1 of 3 agree with the hand labels (bar: 9 in 10)",
    ]);
    const text = report(result);
    for (const part of [trial.pairs[0]!.id, "## Similar check", "## Calls and cost", "1/3"]) expect(text).toContain(part);
  });

  it("keeps a failed run as a gap in its totals and fails the trial for it", async () => {
    const trial = loadTrial();
    const result = await runTrial({ pairs: trial.pairs.slice(0, 1), similar: [] }, standIn([], true), 2);
    expect(result.pairs[0]!.today).toEqual([null, null]);
    expect(result.failed).toHaveLength(2);
    expect(problems(result)).toEqual(expect.arrayContaining([expect.stringContaining("today's score, run 1")]));
  });
});
