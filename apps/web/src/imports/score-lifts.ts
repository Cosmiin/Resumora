import { LINES_SHARE, WEIGHTS, type AskedCriterion, type Grade, type RoleResult } from "@resumora/shared";
import { gainsByCriterion } from "../cv/enrich/analysis-view.ts";

/**
 * What pulls a CV's score down, in the words of the screen that shows it. Each one is fixed by a step of the flow:
 * "lines" (tidy the lines, name the tools) or "questions".
 */
export type LiftKind = "results" | "contribution" | "detail" | "scale" | "tools" | "concise" | "weak";
export type LiftStep = "lines" | "questions";

export type Lift = {
  kind: LiftKind;
  step: LiftStep;
  /** Points of the CV's score this costs now, rounded; at least 1. */
  points: number;
  /** How many lines (or roles, for scale and tools) it is about, and out of how many. */
  count: number;
  of: number;
};

const STEP: Record<LiftKind, LiftStep> = {
  results: "questions", contribution: "questions", detail: "questions", scale: "questions",
  tools: "lines", concise: "lines", weak: "lines",
};
/** Of a role's score, what one of the four core items on the page is worth. */
const CORE_ITEM = ((1 - LINES_SHARE) * 100) / 4;
const lost = (weight: number, g: Grade | undefined) => weight * (g === "missing" ? 1 : g === "partial" ? 0.5 : 0);
/** score/16: what each question's criterion is called on this screen. */
const KIND: Record<AskedCriterion, LiftKind> = { what: "contribution", result: "results", tools: "tools", size: "scale" };

/**
 * Where a CV's score loses its points, worked out from the scores of its roles the same way the score itself is (the
 * lines are 60% of a role, the four core items 40%; the most recent roles count more), biggest first. Only roles with
 * a score count, as in the number shown. Anything worth less than one point is left out.
 * A score/16 result counts what its questions could add (their gains), shared by criterion; its lines are counted as
 * the lines each gap points to.
 */
export function scoreLifts(results: ReadonlyMap<string, RoleResult>, weights: ReadonlyMap<string, number>): Lift[] {
  const points = new Map<LiftKind, number>();
  const lines = new Map<LiftKind, { count: number; of: number }>();
  const roles = new Map<LiftKind, { count: number; of: number }>();
  let total = 0;
  // In the six-step enrichment every gap is fixed by answering its question.
  const asked = new Set<LiftKind>();
  const add = (kind: LiftKind, n: number) => points.set(kind, (points.get(kind) ?? 0) + n);
  const tally = (into: typeof lines, kind: LiftKind, hit: boolean | number, of = 1) => {
    const t = into.get(kind) ?? { count: 0, of: 0 };
    into.set(kind, { count: t.count + Number(hit), of: t.of + of });
  };

  for (const [id, r] of results) {
    const a = r.analysis;
    if (a) {
      if (r.score === null || a.lines.length === 0) continue;
      const w = weights.get(id) ?? 1;
      total += w;
      const gains = gainsByCriterion(r);
      for (const [c, gain] of gains) {
        add(KIND[c], w * gain);
        asked.add(KIND[c]);
      }
      // A gap with no question left to ask adds nothing, so its lines aren't counted either.
      const n = a.lines.length;
      tally(lines, "contribution", gains.has("what") ? a.marks.what.lines.length : 0, n);
      tally(lines, "results", gains.has("result") ? Math.max(0, n - a.marks.result.lines.length) : 0, n);
      tally(roles, "scale", gains.has("size"));
      tally(roles, "tools", gains.has("tools"));
      continue;
    }
    if (r.score === null || r.bullets.length === 0) continue;
    const w = weights.get(id) ?? 1;
    total += w;
    // A role's line share, spread over its bullets.
    const per = (w * LINES_SHARE) / r.bullets.length;
    for (const b of r.bullets) {
      const unusable = b.issue === "example" || b.issue === "duplicate";
      tally(lines, "weak", unusable);
      if (unusable) {
        add("weak", per * 100);
        continue;
      }
      // A bullet that does not say what the person did earns nothing for being short either.
      const noPart = b.contribution === "missing";
      const part = lost(WEIGHTS.contribution, b.contribution) + (noPart ? WEIGHTS.concise : 0);
      const result = lost(WEIGHTS.impact, b.impact);
      const detail = lost(WEIGHTS.specificity, b.specificity) + lost(WEIGHTS.clarity, b.clarity);
      const concise = noPart ? 0 : lost(WEIGHTS.concise, b.concise);
      add("contribution", per * part);
      add("results", per * result);
      add("detail", per * detail);
      add("concise", per * concise);
      tally(lines, "contribution", part > 0);
      tally(lines, "results", result > 0);
      tally(lines, "detail", detail > 0);
      tally(lines, "concise", concise > 0);
    }
    const marks = r.coverage?.marks;
    if (marks) {
      if (marks.actions !== "shown") add("contribution", w * CORE_ITEM);
      if (marks.results !== "shown") add("results", w * CORE_ITEM);
      if (marks.scale !== "shown") add("scale", w * CORE_ITEM);
      if (marks.tools !== "shown") add("tools", w * CORE_ITEM);
      tally(roles, "scale", marks.scale !== "shown");
      tally(roles, "tools", marks.tools !== "shown");
    }
  }
  if (total === 0) return [];

  const out: Lift[] = [];
  for (const [kind, sum] of points) {
    const n = Math.round(sum / total);
    const counted = (kind === "scale" || kind === "tools" ? roles : lines).get(kind);
    if (n < 1 || !counted || counted.count === 0) continue;
    out.push({ kind, step: asked.has(kind) ? "questions" : STEP[kind], points: n, ...counted });
  }
  return out.sort((a, b) => b.points - a.points);
}
