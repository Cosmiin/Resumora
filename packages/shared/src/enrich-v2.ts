import { z } from "zod";
import type { Bullet } from "./cv.ts";

/**
 * The role analysis decided on 5 Dec 2026 (six-step enrichment, fixes P1–P22). The model judges each line; the code
 * turns those facts into marks and the score. Ported from the trial in `enrichment-trial/run.mjs`.
 */
export const ANALYSIS_POLICY = "score/16";
export const V2_WEIGHTS = { what: 30, result: 25, tools: 15, size: 15, form: 15 } as const;
export type V2Criterion = keyof typeof V2_WEIGHTS;
/** The criteria a question can ask about (form is fixed by the writer, never asked). */
export const AskedCriterionSchema = z.enum(["what", "result", "tools", "size"]);
export type AskedCriterion = z.infer<typeof AskedCriterionSchema>;
/** "Nu se aplică" is offered for these two only. */
export const SkippableSchema = z.enum(["tools", "size"]);
export type Skippable = z.infer<typeof SkippableSchema>;
/** A role's lines are at most this long; a merge aims at 440 (CONCISE_CHARS) so answers fit later. */
export const LINE_MAX_CHARS = 500;

export const MarkV2Schema = z.enum(["clear", "partial", "missing", "n/a"]);
export type MarkV2 = z.infer<typeof MarkV2Schema>;
export const MARK_VALUE: Record<Exclude<MarkV2, "n/a">, number> = { missing: 0, partial: 0.5, clear: 1 };

const id = z.string().min(1).max(64);

export const LineFactSchema = z
  .object({
    id,
    own: z.enum(["yes", "vague"]),
    size: z.enum(["yes", "no"]),
    tool: z.enum(["named", "generic", "none", "n/a"]),
  })
  .strict();
export type LineFact = z.infer<typeof LineFactSchema>;

export const CriterionMarkSchema = z.object({ mark: MarkV2Schema, lines: z.array(z.string()), why: z.string() }).strict();
export type CriterionMark = z.infer<typeof CriterionMarkSchema>;
/** The model's own mark for the role's result. */
export const ResultMarkSchema = z.object({ mark: z.enum(["clear", "partial", "missing"]), lines: z.array(z.string()), why: z.string() }).strict();
export type ResultMark = z.infer<typeof ResultMarkSchema>;

export const MarksSchema = z
  .object({ what: CriterionMarkSchema, result: CriterionMarkSchema, tools: CriterionMarkSchema, size: CriterionMarkSchema, form: CriterionMarkSchema })
  .strict();
export type Marks = z.infer<typeof MarksSchema>;

export const QuestionPartSchema = z
  .object({ criterion: AskedCriterionSchema, lineId: z.string(), prompt: z.string(), options: z.array(z.string()) })
  .strict();
export type QuestionPart = z.infer<typeof QuestionPartSchema>;

export const QuestionV2Schema = z
  .object({
    id,
    lineId: z.string(),
    reason: z.string(),
    /** The subject, without "Despre"/"About": the shown text is built from it and the parts that are left (P18). */
    topic: z.string(),
    text: z.string(),
    /** Score points the question can add, computed by the code ("până la +N puncte"). */
    gain: z.number().int().min(0).max(100),
    parts: z.array(QuestionPartSchema).min(1),
  })
  .strict();
export type QuestionV2 = z.infer<typeof QuestionV2Schema>;

export const AnalysisSchema = z
  .object({ lines: z.array(LineFactSchema), marks: MarksSchema, questions: z.array(QuestionV2Schema).max(4) })
  .strict();
export type Analysis = z.infer<typeof AnalysisSchema>;

const words = (t: string) => new Set(t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 3));

/** Share of words two lines have in common (0–1). */
export function overlap(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}

/** Form problems per line id: empty, over 500 characters, or repeating a line above it. */
export function formIssues(bullets: readonly Bullet[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  bullets.forEach((b, i) => {
    const issues: string[] = [];
    if (!b.text.trim()) issues.push("empty");
    if (b.text.length > LINE_MAX_CHARS) issues.push("too long");
    for (let j = 0; j < i; j++) {
      if (overlap(b.text, bullets[j]!.text) > 0.6) {
        issues.push(`repeats line ${j + 1}`);
        break;
      }
    }
    if (issues.length) out[b.id] = issues;
  });
  return out;
}

export function formMark(bullets: readonly Bullet[]): CriterionMark {
  const lines = Object.keys(formIssues(bullets));
  const mark = !bullets.length || lines.length === bullets.length ? "missing" : lines.length ? "partial" : "clear";
  return { mark, lines, why: `${bullets.length - lines.length} of ${bullets.length} lines have no form problem` };
}

/**
 * The role's marks from the model's line facts (P5, P14, P15): what is clear when every line shows own work; size and
 * tools are clear from half of the lines (2 of 3, 2 of 4, 1 of 2); tools leaves out lines where no program fits, and a
 * role where none fits gets "n/a". Facts about lines the role doesn't have are ignored.
 */
export function roleMarks(facts: readonly LineFact[], result: ResultMark, bullets: readonly Bullet[]): Marks {
  const ids = new Set(bullets.map((b) => b.id));
  const per = facts.filter((f) => ids.has(f.id));
  const n = bullets.length;
  const all = (k: number): MarkV2 => (!n || !per.length ? "missing" : k === n ? "clear" : k > 0 ? "partial" : "missing");
  const half = (k: number, m: number): MarkV2 => (!m || !per.length ? "missing" : k >= Math.ceil(m / 2) ? "clear" : k > 0 ? "partial" : "missing");
  const own = per.filter((f) => f.own === "yes").length;
  const size = per.filter((f) => f.size === "yes").length;
  const fit = per.filter((f) => f.tool !== "n/a");
  const named = fit.filter((f) => f.tool === "named").length;
  const generic = fit.filter((f) => f.tool === "generic").length;
  const tools: MarkV2 = !per.length ? "missing" : !fit.length ? "n/a" : named >= Math.ceil(fit.length / 2) ? "clear" : named + generic > 0 ? "partial" : "missing";
  return {
    what: { mark: all(own), lines: per.filter((f) => f.own === "vague").map((f) => f.id), why: `${own} of ${n} lines show own work` },
    result: { mark: result.mark, lines: result.lines.filter((l) => ids.has(l)), why: result.why },
    tools: { mark: tools, lines: fit.filter((f) => f.tool !== "named").map((f) => f.id), why: `${named} named, ${generic} generic, ${per.length - fit.length} n/a of ${n}` },
    size: { mark: half(size, n), lines: per.filter((f) => f.size === "no").map((f) => f.id), why: `${size} of ${n} lines measure the work` },
    form: formMark(bullets),
  };
}

/**
 * The role's score, 0–100, or null for a role with no lines ("nenotat"). A criterion the person marked "Nu se aplică"
 * (`skipped`) or marked "n/a" leaves the sum, and the rest is scaled to 100. Form counts as the share of lines without
 * a form problem, as in the trial.
 */
export function scoreV2(marks: Marks, bullets: readonly Bullet[], skipped: readonly Skippable[]): number | null {
  if (!bullets.length) return null;
  const out = new Set<string>(skipped);
  let earned = 0;
  let available = 0;
  for (const c of ["what", "result", "tools", "size"] as const) {
    const mark = marks[c].mark;
    if (out.has(c) || mark === "n/a") continue;
    available += V2_WEIGHTS[c];
    earned += V2_WEIGHTS[c] * MARK_VALUE[mark];
  }
  const bad = Object.keys(formIssues(bullets)).length;
  available += V2_WEIGHTS.form;
  earned += (V2_WEIGHTS.form * (bullets.length - bad)) / bullets.length;
  return Math.round((100 * earned) / available);
}
