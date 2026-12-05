import { z } from "zod";
import { newId, type Bullet, type Experience, type Locale } from "./cv.ts";
import { numbersIn } from "./enrich-checks.ts";
import type { Change } from "./enrich-shape.ts";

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

// ---------------------------------------------------------------- questions (A2), shaped by the code

/** A question as the model writes it, before the code shapes it. */
export const ModelQuestionSchema = z
  .object({ lineId: z.string(), reason: z.string(), topic: z.string(), text: z.string(), parts: z.array(QuestionPartSchema) })
  .strict();
export type ModelQuestion = z.infer<typeof ModelQuestionSchema>;

/** The language questions are written in: the app's interface language. */
export type AppLanguage = Locale;
/** Dashes of every kind read as a hyphen, and thousands separators dropped ("1.200.000" and "1,100" are one number). */
const plain = (t: string) =>
  t.replace(/[‐-―]/g, "-").replace(/\d{1,3}(?:[.,\s  ]\d{3})+(?![\d.,]\d)/g, (n) => n.replace(/[.,\s  ]/g, ""));
const UPTO: Record<AppLanguage, string> = { ro: "până la", en: "up to", fr: "jusqu'à", de: "bis zu", es: "hasta", it: "fino a" };
const ABOUT: Record<AppLanguage, string> = { ro: "Despre", en: "About", fr: "À propos de", de: "Zu", es: "Sobre", it: "Riguardo a" };
/** A range: two numbers joined by a dash ("10–20%"). */
const RANGE = /\d\s*-\s*\d/;
const BELOW = /^\s*(sub|under|fewer than|less than|mai puțin de|mai putin de)\s+/i;
/** A size option says what it counts: a number followed by a word (a unit), not a bare number or range. */
const HAS_UNIT = /\d[\d.,]*\s*-?\s*\d*\s*%?\s*(?:de\s+)?\p{L}{2,}/u;

/**
 * The options the code lets through (P2, P3, P8): outside English "up to" becomes the app language's words ("până
 * la"); a size option "under N" becomes "până la N" and one without a unit is dropped; a result option without a digit,
 * or with a range, is dropped. A part left with no option is dropped, and a question left with no part.
 */
export function cleanOptions(questions: readonly ModelQuestion[], appLang: AppLanguage): ModelQuestion[] {
  const out: ModelQuestion[] = [];
  for (const q of questions) {
    const parts: QuestionPart[] = [];
    for (const p of q.parts) {
      let options = p.options.map((o) => o.trim()).filter(Boolean);
      if (appLang !== "en") options = options.map((o) => o.replace(/\bup to\b/gi, UPTO[appLang]));
      if (p.criterion === "size") {
        options = options
          .map((o) => {
            const m = o.match(BELOW);
            return m ? `${UPTO[appLang]} ${o.slice(m[0].length)}` : o;
          })
          .filter((o) => HAS_UNIT.test(plain(o)) && !/^\s*[\d.,\s-]+\s*$/.test(plain(o)));
      }
      if (p.criterion === "result") options = options.filter((o) => /\d/.test(o) && !RANGE.test(plain(o)));
      if (options.length) parts.push({ ...p, options });
    }
    if (parts.length) out.push({ ...q, parts });
  }
  return out;
}

type Amount = { lo: number; hi: number; unit: string };
const LOWER = ["sub", "under", "fewer than", "less than", "below"];
const UP_TO = ["până la", "pana la", "up to"];
const UPPER = ["peste", "over", "more than"];

/** The amounts a role states ("40 de membri", "8-12 people"), keyed by the first four letters of their unit. */
function amountsIn(text: string): Amount[] {
  const out: Amount[] = [];
  for (const m of plain(text).matchAll(/(\d+)(?:\s*-\s*(\d+))?\s+(?:de\s+)?(\p{L}+)/gu)) {
    out.push({ lo: Number(m[1]), hi: Number(m[2] ?? m[1]), unit: m[3]!.toLowerCase().slice(0, 4) });
  }
  return out;
}

/** Whether an option gives an amount of something the role already counts, outside what the role says. */
function contradicts(option: string, prompt: string, facts: readonly Amount[]): boolean {
  const on = plain(option);
  for (const m of on.matchAll(/(?:(sub|under|fewer than|less than|below|peste|over|more than|până la|pana la|up to)\s+)?(\d+)(?:\s*-\s*(\d+))?\s*(?:de\s+)?(\p{L}+)?/giu)) {
    // a percentage is not a count
    if (on.slice(m.index + m[0].length).trimStart().startsWith("%") || /%\s*$/.test(m[0])) continue;
    const fromPrompt = prompt.toLowerCase().match(/\p{L}{4,}/gu)?.find((w) => facts.some((f) => w.startsWith(f.unit)));
    const unit = (m[4] || fromPrompt || "").toLowerCase().slice(0, 4);
    if (!unit) continue;
    let lo = Number(m[2]);
    let hi = Number(m[3] ?? m[2]);
    const q = (m[1] || "").toLowerCase();
    if (LOWER.includes(q)) { hi = lo - 0.001; lo = 0; }
    if (UPPER.includes(q)) hi = Infinity;
    if (UP_TO.includes(q)) lo = 0;
    if (facts.some((f) => f.unit === unit && (hi < f.lo || lo > f.hi))) return true;
  }
  return false;
}

/**
 * Drops every size option that contradicts an amount the role already states about the same thing (same unit), such as
 * "20–30 members" when the role says 40 members. Only size parts: a result option gives a change ("3 days sooner"), not a
 * count. A part left with no option is dropped, and a question with no part.
 */
export function dropContradicting(questions: readonly ModelQuestion[], bullets: readonly Bullet[]): ModelQuestion[] {
  const facts = amountsIn(bullets.map((b) => b.text).join(" "));
  if (!facts.length) return [...questions];
  const out: ModelQuestion[] = [];
  for (const q of questions) {
    const parts = q.parts
      .map((p) => (p.criterion === "size" ? { ...p, options: p.options.filter((o) => !contradicts(o, p.prompt, facts)) } : p))
      .filter((p) => p.options.length);
    if (parts.length) out.push({ ...q, parts });
  }
  return out;
}

/** The criteria that still count and are not clear: what a question can still add. */
function open(marks: Marks, skipped: readonly Skippable[]): Set<AskedCriterion> {
  const out = new Set<AskedCriterion>();
  for (const c of AskedCriterionSchema.options) {
    const mark = marks[c].mark;
    if (mark !== "clear" && mark !== "n/a" && !(skipped as readonly string[]).includes(c)) out.add(c);
  }
  return out;
}

/** Score points a question's criteria can add, on the role's 0–100 scale (the weights left in the score). */
function gainOf(criteria: ReadonlySet<AskedCriterion>, marks: Marks, skipped: readonly Skippable[]): number {
  let available = V2_WEIGHTS.form;
  for (const c of AskedCriterionSchema.options) {
    if (marks[c].mark !== "n/a" && !(skipped as readonly string[]).includes(c)) available += V2_WEIGHTS[c];
  }
  let points = 0;
  for (const c of criteria) {
    const mark = marks[c].mark;
    if (mark !== "n/a") points += V2_WEIGHTS[c] * (1 - MARK_VALUE[mark]);
  }
  return Math.round((100 * points) / available);
}


/** At most this many questions per role, and parts per criterion in one question (P12, P19). */
export const MAX_QUESTIONS_V2 = 4;
export const MAX_PARTS_PER_CRITERION = 3;

/**
 * Keeps the parts that can still raise the score (criterion not clear, not "n/a", not skipped), one question per
 * criterion and at most 3 parts of it, at most 4 questions, the most points first (ties keep the model's order), with
 * ids q1, q2, …. The gain counts each criterion once, on the role's 0–100 scale. A part whose lineId is not a line of
 * the role takes the question's lineId, which is "" when it names no line either (a role with no lines).
 * `text` is still the model's: the caller builds the shown text with `composeText`.
 */
export function orderQuestions(
  questions: readonly ModelQuestion[], marks: Marks, bullets: readonly Bullet[], skipped: readonly Skippable[] = [],
): QuestionV2[] {
  const ids = new Set(bullets.map((b) => b.id));
  const can = open(marks, skipped);
  const ranked = questions
    .map((q) => ({ q, gain: gainOf(new Set(q.parts.filter((p) => can.has(p.criterion)).map((p) => p.criterion)), marks, skipped) }))
    .sort((a, b) => b.gain - a.gain);
  const covered = new Set<AskedCriterion>();
  const kept: Omit<QuestionV2, "id">[] = [];
  for (const { q } of ranked) {
    if (kept.length >= MAX_QUESTIONS_V2) break;
    const lineId = ids.has(q.lineId) ? q.lineId : "";
    const count = new Map<AskedCriterion, number>();
    const parts = q.parts
      .filter((p) => can.has(p.criterion) && !covered.has(p.criterion))
      .filter((p) => {
        const n = (count.get(p.criterion) ?? 0) + 1;
        count.set(p.criterion, n);
        return n <= MAX_PARTS_PER_CRITERION;
      })
      .map((p) => ({ ...p, lineId: ids.has(p.lineId) ? p.lineId : lineId }));
    if (!parts.length) continue;
    const criteria = new Set(parts.map((p) => p.criterion));
    for (const c of criteria) covered.add(c);
    kept.push({ lineId, reason: q.reason, topic: q.topic, text: q.text, gain: gainOf(criteria, marks, skipped), parts });
  }
  return kept.sort((a, b) => b.gain - a.gain).map((q, i) => ({ id: `q${i + 1}`, ...q }));
}

/**
 * The question shown to the person, built from its topic and the parts that are left (P18): "Despre {topic}: {prompts}".
 * Without a topic or a prompt, the model's own text.
 */
export function composeText(q: Pick<ModelQuestion, "topic" | "text" | "parts">, appLang: AppLanguage): string {
  const prompts = q.parts.map((p) => p.prompt.trim()).filter(Boolean);
  const topic = q.topic.trim();
  if (!prompts.length || !topic) return q.text;
  const first = prompts[0]!.charAt(0).toLowerCase() + prompts[0]!.slice(1);
  return `${ABOUT[appLang]} ${topic}: ${[first, ...prompts.slice(1)].join(" ")}`;
}

/** A criterion that still counts is not clear and no question was written (P22): the analysis is asked once more. */
export function gapWithoutQuestion(marks: Marks, questions: readonly unknown[], skipped: readonly Skippable[] = []): boolean {
  return open(marks, skipped).size > 0 && questions.length === 0;
}

// ---------------------------------------------------------------- step 2 (A3): proposals for a role's lines

export const ProposalKindSchema = z.enum(["merge", "split", "shorten", "closest"]);
export type ProposalKind = z.infer<typeof ProposalKindSchema>;

/**
 * One proposal for a role, checked by the code: `lines` are ids of the role as saved, `newLines` replace them. A merge
 * or "closest" takes 2+ lines into one; a split takes one line into 2+; a shorten takes one line into one.
 */
export const ShapeProposalSchema = z
  .object({
    id,
    kind: ProposalKindSchema,
    lines: z.array(id).min(1),
    newLines: z.array(z.string().min(1).max(LINE_MAX_CHARS)).min(1),
    reason: z.string(),
  })
  .strict();
export type ShapeProposal = z.infer<typeof ShapeProposalSchema>;
export const ShapeAnswerSchema = z.object({ proposals: z.array(ShapeProposalSchema) }).strict();
export type ShapeAnswer = z.infer<typeof ShapeAnswerSchema>;

const BOUND_ABOVE = /(?:over|more than|peste|above|at least|cel puțin|minimum)\s+$/i;
const BOUND_BELOW = /(?:up to|până la|pana la|under|sub)\s+$/i;
const NUMBER_RUN = /\d+(?:[.,]\d+)*/g;

/** What a number counts: the first two words of four letters or more after it, cut to five letters. */
function wordsAfter(text: string, end: number): string[] {
  return [...text.slice(end).matchAll(/\p{L}+/gu)].map((w) => w[0]).filter((w) => w.length >= 4).slice(0, 2).map((w) => w.toLowerCase().slice(0, 5));
}

/** The words after each place `n` stands in `text` (a number can stand in several places). */
function wordsOf(n: string, text: string): string[] {
  const t = plain(text);
  return [...t.matchAll(NUMBER_RUN)].filter((m) => numbersIn(m[0])[0] === n).flatMap((m) => wordsAfter(t, m.index + m[0].length));
}

/**
 * A number dropped by a merge is kept when the new text holds it in a range or under a bound (P10) that is built only
 * from the merged lines' numbers and counts the same thing (a word in common after both).
 */
function heldBy(n: string, sourceText: string, known: ReadonlySet<string>, text: string): boolean {
  const x = Number(n);
  const counts = new Set(wordsOf(n, sourceText));
  if (!counts.size) return false;
  const same = (end: number) => wordsAfter(t, end).some((w) => counts.has(w));
  const t = plain(text);
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)*)\s*-\s*(\d+(?:[.,]\d+)*)/g)) {
    const lo = numbersIn(m[1]!)[0]!;
    const hi = numbersIn(m[2]!)[0]!;
    if (known.has(lo) && known.has(hi) && x >= Number(lo) && x <= Number(hi) && same(m.index + m[0].length)) return true;
  }
  for (const m of t.matchAll(NUMBER_RUN)) {
    const bound = numbersIn(m[0])[0]!;
    if (!known.has(bound) || !same(m.index + m[0].length)) continue;
    const before = t.slice(0, m.index);
    if (BOUND_ABOVE.test(before) && x >= Number(bound)) return true;
    if (BOUND_BELOW.test(before) && x <= Number(bound)) return true;
  }
  return false;
}

/**
 * Names in a text: words in capitals ("SAP", "HR"), words with a capital after their first letter ("HubSpot"), letters
 * mixed with digits ("GA4"), and capitalised words that don't start a sentence ("Asana", "Cluj"), except in German, where
 * every noun is capitalised. As written, each once whatever its case.
 */
export function namesIn(text: string, locale?: Locale): string[] {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])[\p{L}\p{N}][\p{L}\p{N}+#&]*/gu)) {
    const w = m[0];
    if (!/\p{L}/u.test(w)) continue;
    const start = !text.slice(0, m.index).trim() || /[.!?:;]\s*$/.test(text.slice(0, m.index));
    const caps = w.length >= 2 && w === w.toUpperCase() && /\p{Lu}/u.test(w);
    const inner = /^\p{L}.*\p{Lu}/u.test(w) && /\p{Ll}/u.test(w);
    const glued = /\p{L}/u.test(w) && /\p{N}/u.test(w);
    const capital = locale !== "de" && /^\p{Lu}/u.test(w) && !start;
    if ((caps || inner || glued || capital) && !out.has(w.toLowerCase())) out.set(w.toLowerCase(), w);
  }
  return [...out.values()];
}

/**
 * What a new text loses from its sources: every number (as `numbersIn` reads it) not in the new text and not held by a
 * range or bound there, and every name (`namesIn`) not in it.
 */
export function lostFacts(sources: readonly string[], text: string, locale?: Locale): string[] {
  const have = new Set(numbersIn(text));
  const known = new Set(sources.flatMap(numbersIn));
  const lower = text.toLowerCase();
  const lost = new Set<string>();
  for (const s of sources) {
    for (const n of numbersIn(s)) if (!have.has(n) && !heldBy(n, s, known, text)) lost.add(n);
    for (const name of namesIn(s, locale)) if (!lower.includes(name.toLowerCase())) lost.add(name);
  }
  return [...lost];
}

/**
 * The changes that apply an accepted proposal to the role (with `applyChanges`): the first line of a merge takes the
 * merged text and the others are removed; a split's first line replaces the line and the rest follow it; a shorten
 * replaces the line. `newIdOf` names new lines (tests pass a counter). With several accepted proposals, pass the role with
 * the earlier ones already applied: a split's order change lists the role's lines as they are then.
 */
export function proposalChanges(role: Pick<Experience, "bullets">, p: ShapeProposal, newIdOf: () => string = newId): Change[] {
  const [first, ...rest] = p.lines;
  if (!first || !role.bullets.some((b) => b.id === first)) return [];
  const changes: Change[] = [{ id: newIdOf(), kind: "bullet", bulletId: first, text: p.newLines[0]! }];
  for (const other of rest) changes.push({ id: newIdOf(), kind: "remove", bulletId: other });
  const added = p.newLines.slice(1).map((text) => ({ id: newIdOf(), kind: "new" as const, text }));
  if (added.length) {
    changes.push(...added);
    const order = role.bullets.flatMap((b) => (b.id === first ? [b.id, ...added.map((a) => a.id)] : rest.includes(b.id) ? [] : [b.id]));
    changes.push({ id: newIdOf(), kind: "order", ids: order });
  }
  return changes;
}
