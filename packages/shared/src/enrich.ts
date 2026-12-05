import { z } from "zod";
import { MAX_LONG_TEXT, RoleTopicSchema, type Experience, type Locale, type RoleTopic } from "./cv.ts";
import { TOOLS_NOTE } from "./tools-note.ts";
import { saidBefore } from "./enrich-checks.ts";
import { ANALYSIS_POLICY, AnalysisSchema, AskedCriterionSchema, SkippableSchema } from "./enrich-v2.ts";

/** Names the weights and prompt behind a score. Bump it when either changes. */
export const SCORE_POLICY = "score/15";
/** After its questions a role is read as a whole (owner, 2 Dec 2026): it reads best in three lines and keeps at most four. */
export const ROLE_LINES_AIM = 3;
export const ROLE_LINES_MAX = 4;

/** A bullet's five checks. A clear, short bullet with no result scores 80. */
export const WEIGHTS = { contribution: 30, clarity: 20, specificity: 20, impact: 20, concise: 10 } as const;
/** A role's score: this share from its bullets (Lines), the rest from the four core items shown on the page (Coverage). */
export const LINES_SHARE = 0.6;
/**
 * A bullet longer than the first is at most "partial" on concise; longer than the second is "missing". Both are 440
 * (score/12, the owner's limit): up to 440 characters a line can be concise, over it it is not.
 */
export const CONCISE_CHARS = { partial: 440, missing: 440 } as const;
/** From this score a bullet or a role reads clearly and has nothing waiting. */
export const CLEAR_AT = 80;

export const MAX_QUESTIONS = 20;
/** Tools, plus at most 5 more (older results also hold company and purpose). */
export const MAX_ROLE_QUESTIONS = 8;

/** The role topics that are conditional coverage parameters. */
export const CONDITIONAL_TOPICS: readonly RoleTopic[] = ["leadership", "seniority", "people", "domain"];
/** Role topics whose answers never move the score (score/10): the path asks them only when nothing else is left. */
export const UNSCORED_TOPICS: readonly RoleTopic[] = CONDITIONAL_TOPICS;
/** Asked until 2 Dec 2026 (what the company does, what the role was for): never asked any more, dropped from a model answer. */
export const RETIRED_TOPICS: readonly RoleTopic[] = ["company", "purpose"];

const TOOLS_QUESTIONS: ReadonlySet<string> = new Set(Object.values(TOOLS_NOTE).map((n) => n.question));
/**
 * The topics a role's enrichment answers already cover: a question about one of them is not asked again, whatever its
 * wording (owner, 27 Nov 2026). "other" never counts: it is not one topic. A tools note saved before notes carried a
 * topic is known by its question.
 */
export function answeredTopics(role: Pick<Experience, "notes">): Set<RoleTopic> {
  const topics = new Set<RoleTopic>();
  for (const note of role.notes) {
    if (note.jobId !== undefined) continue;
    if (note.topic && note.topic !== "other") topics.add(note.topic);
    else if (TOOLS_QUESTIONS.has(note.question)) topics.add("tools");
  }
  return topics;
}

export const GradeSchema = z.enum(["missing", "partial", "specific"]);
export type Grade = z.infer<typeof GradeSchema>;

export const IssueSchema = z.enum(["example", "duplicate", "contribution", "clarity", "specificity", "impact", "none"]);
export type Issue = z.infer<typeof IssueSchema>;

/**
 * What a recruiter looks for in a role. The core ones make the score (score/10). The conditional ones apply to some
 * roles and are on the checklist only.
 */
export const CORE_PARAMETERS = ["actions", "tools", "results", "scale"] as const;
export const CONDITIONAL_PARAMETERS = ["leadership", "seniority", "people", "domain"] as const;
export type ConditionalParameter = (typeof CONDITIONAL_PARAMETERS)[number];
export type ChecklistParameter = ConditionalParameter;
export type CoverageParameter = (typeof CORE_PARAMETERS)[number] | ChecklistParameter;
/** shown: on the page. applies: the role involves it but the page does not say it. unknown: no clue either way. na: does not apply. */
export const MarkSchema = z.enum(["shown", "applies", "unknown", "na"]);
export type Mark = z.infer<typeof MarkSchema>;
/** The marks the model gives. Actions and results are worked out from the bullet grades instead. */
export const ModelCoverageSchema = z.object({
  tools: MarkSchema.default("unknown"),
  scale: MarkSchema.default("unknown"),
  leadership: MarkSchema.default("unknown"),
  seniority: MarkSchema.default("unknown"),
  people: MarkSchema.default("unknown"),
  domain: MarkSchema.default("unknown"),
  // Not strict: a model that still marks company or purpose (asked until score/12) is read, and the two are dropped.
});
export type ModelCoverage = z.infer<typeof ModelCoverageSchema>;
const NO_COVERAGE: ModelCoverage = { tools: "unknown", scale: "unknown", leadership: "unknown", seniority: "unknown", people: "unknown", domain: "unknown" };
export const CoverageSchema = z.object({
  score: z.number().int().min(0).max(100),
  marks: z.object({
    actions: MarkSchema,
    tools: MarkSchema,
    results: MarkSchema,
    scale: MarkSchema,
    leadership: MarkSchema,
    seniority: MarkSchema,
    people: MarkSchema,
    domain: MarkSchema,
    // Not strict: results stored before score/13 also hold company and purpose, which are dropped on reading.
  }),
  /** amount: three to four bullets (score/14; three to six before). repeats: no bullet repeats another. order: a bullet with a result comes first. */
  shape: z.object({ amount: z.boolean(), repeats: z.boolean(), order: z.boolean() }).strict(),
}).strict();
export type Coverage = z.infer<typeof CoverageSchema>;

/** Most urgent first. "none" is last. */
const ISSUE_ORDER: readonly Issue[] = ["example", "duplicate", "contribution", "clarity", "specificity", "impact", "none"];

const id = z.string().min(1).max(64);

/** The blank in an answer option ("Increased sales by …%") that an amount fills (score/12). */
export const BLANK = "…";
/** Amount choices for an option's blank: ranges or bounds, no unit (the option holds it). */
const AmountsSchema = z.array(z.string().max(20)).max(4);

export const ModelBulletSchema = z
  .object({
    id,
    meaningful: z.boolean(),
    contribution: GradeSchema,
    clarity: GradeSchema,
    specificity: GradeSchema,
    impact: GradeSchema,
    /** Every phrase carries a fact, within 440 characters. Absent (older answers, test doubles) reads as specific. */
    concise: GradeSchema.optional(),
    issue: IssueSchema,
    duplicateOf: id.nullable(),
    tip: z.string().max(240).nullable(),
    question: z.string().max(240).nullable(),
    options: z.array(z.string().max(60)).max(4),
    /** Ranges for the blank of an option that has one (score/12). */
    amounts: AmountsSchema.optional(),
  })
  .strict();
export type ModelBullet = z.infer<typeof ModelBulletSchema>;

export const ModelScoreSchema = z
  .object({
    bullets: z.array(ModelBulletSchema),
    nextStepId: id.nullable(),
    roleQuestions: z.array(z.object({
      text: z.string().max(240),
      options: z.array(z.string().max(60)).max(4),
      topic: RoleTopicSchema.default("other"),
      /** Ranges for the blank of an option that has one (score/12). */
      amounts: AmountsSchema.optional(),
      // Not strict: a `proposal` (the company guess, until score/12) is read and dropped.
    })).max(MAX_ROLE_QUESTIONS).default([]),
    /** Too little information to infer plausible skills or achievements. */
    thin: z.boolean().default(false),
    coverage: ModelCoverageSchema.optional(),
  })
  .strict();
export type ModelScore = z.infer<typeof ModelScoreSchema>;

const QuestionKindSchema = z.enum(["detail", "result"]);
export type QuestionKind = z.infer<typeof QuestionKindSchema>;

export function questionKind(b: { contribution: Grade; clarity: Grade; specificity: Grade; impact: Grade }): QuestionKind {
  return b.contribution === "specific" && b.clarity === "specific" && b.specificity === "specific" && b.impact !== "specific"
    ? "result"
    : "detail";
}

export const QuestionSchema = z
  .object({ bulletId: id, text: z.string(), options: z.array(z.string()), kind: QuestionKindSchema, amounts: z.array(z.string()).optional() })
  .strict();
export type Question = z.infer<typeof QuestionSchema>;

export const RoleQuestionSchema = z
  .object({ id, text: z.string(), options: z.array(z.string().max(60)).max(4), kind: z.literal("role"), topic: RoleTopicSchema.default("other"),
    /** Ranges for the blank of an option that has one (score/12). Absent on older results. */
    amounts: z.array(z.string()).optional() });
export type RoleQuestion = z.infer<typeof RoleQuestionSchema>;

export const RoleResultSchema = z
  .object({
    roleId: id,
    policy: z.string(),
    fingerprint: z.string(),
    score: z.number().int().min(0).max(100).nullable(),
    bullets: z.array(
      z
        .object({
          id,
          score: z.number().int().min(0).max(100),
          contribution: GradeSchema,
          clarity: GradeSchema,
          specificity: GradeSchema,
          impact: GradeSchema,
          /** Absent on results older than score/6: reads as specific. */
          concise: GradeSchema.optional(),
          issue: IssueSchema,
          tip: z.string().nullable(),
          question: z.string().nullable(),
          /**
           * score/15, a number earns the Result points once: every number of this line is already in an earlier line
           * (`text` as written, `line` from 1), so `impact` above is stored and scored as missing. `impact` here is the
           * grader's own Result grade: what the role shows a recruiter and a later grading of other lines read it.
           */
          said: z.object({ text: z.string(), line: z.number().int().min(1), impact: GradeSchema }).strict().optional(),
        })
        .strict(),
    ),
    nextStep: z.object({ bulletId: id, issue: IssueSchema, tip: z.string().nullable() }).strict().nullable(),
    questions: z.array(QuestionSchema).max(MAX_QUESTIONS),
    roleQuestions: z.array(RoleQuestionSchema).max(MAX_ROLE_QUESTIONS).default([]),
    /** One bullet or fewer, or too little to infer skills or achievements: focus mode opens with "Tell us about…". */
    thin: z.boolean().default(false),
    /** The language the questions and tips were written in; absent on older results (then: the CV's language). */
    questionLanguage: z.string().optional(),
    /** The average of the bullets (the role's score before Coverage). Absent on results older than score/6. */
    lines: z.number().int().min(0).max(100).nullable().optional(),
    coverage: CoverageSchema.optional(),
    /** score/16: line facts, marks and questions of the six-step enrichment; bullets, questions and roleQuestions stay empty. */
    analysis: AnalysisSchema.optional(),
  })
  .strict();
export type RoleResult = z.infer<typeof RoleResultSchema>;

const writeId = z.string().min(1).max(64);
/** One part of a question as the person answered it (six-step enrichment, step 4). */
export const WriteAnswerSchema = z.object({
  questionId: writeId,
  criterion: AskedCriterionSchema,
  /** The line the part is about; "" for a part about the role as a whole (a role with no lines). */
  lineId: z.string().max(64),
  text: z.string().max(2000),
  /** option: a picked (maybe edited) option; free: typed or spoken; skip: "Sari peste"; na: "Nu se aplică". */
  kind: z.enum(["option", "free", "skip", "na"]),
});
export type WriteAnswer = z.infer<typeof WriteAnswerSchema>;
export const WriteRoleBodySchema = z.object({ roleId: writeId, fingerprint: z.string().min(1).max(64), answers: z.array(WriteAnswerSchema).min(1).max(12) });
export type WriteRoleBody = z.infer<typeof WriteRoleBodySchema>;

/** Steps 5 and 6 for one role: the lines as written and checked, nothing saved yet. */
export const WriteRoleAnswerSchema = z.object({
  /** before: the old text of a changed line; kept: why a line stayed as it was. */
  lines: z.array(z.object({ id: z.string(), text: z.string(), before: z.string().optional(), usedAnswers: z.array(z.string()), kept: z.string().optional() })),
  flaggedUnclear: z.array(z.object({ id: z.string(), why: z.string() })),
  flaggedSupport: z.array(z.object({ id: z.string(), old: z.string(), new: z.string(), why: z.string() })),
  explanation: z.string(),
  /** Criteria the person marked "Nu se aplică", to keep on the role (with those it had). */
  skipped: z.array(SkippableSchema),
  scoreBefore: z.number().nullable(),
  scoreAfter: z.number().nullable(),
  drop: z.boolean(),
  /** The analysis of the role as proposed, stored as pending for its fingerprint. */
  result: RoleResultSchema,
});
export type WriteRoleAnswer = z.infer<typeof WriteRoleAnswerSchema>;
export type WrittenLine = WriteRoleAnswer["lines"][number];

/** The model's answer does not match the bullets that were sent. */
export class EnrichParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnrichParseError";
  }
}

const MULTIPLIER: Record<Grade, number> = { missing: 0, partial: 0.5, specific: 1 };

export function bulletScore(g: Record<Exclude<keyof typeof WEIGHTS, "concise">, Grade> & { concise?: Grade }): number {
  return Math.round(
    WEIGHTS.contribution * MULTIPLIER[g.contribution] +
      WEIGHTS.clarity * MULTIPLIER[g.clarity] +
      WEIGHTS.specificity * MULTIPLIER[g.specificity] +
      WEIGHTS.impact * MULTIPLIER[g.impact] +
      // A bullet that does not say what the person did earns nothing for being short.
      (g.contribution === "missing" ? 0 : WEIGHTS.concise * MULTIPLIER[g.concise ?? "specific"]),
  );
}

/** The model's concise grade, capped by length: a long bullet is not concise however it is worded. */
export function conciseGrade(text: string, grade: Grade): Grade {
  const length = text.trim().length;
  if (length > CONCISE_CHARS.missing) return "missing";
  if (length > CONCISE_CHARS.partial && grade === "specific") return "partial";
  return grade;
}

const RANGE_PATTERNS = [/\d+\s*[–-]\s*\d+/g, /\d+\+/g, /\b(?:under|over|sub|peste)\s+\d+/gi];

const OTHER_OPTIONS = new Set([
  // en
  "other", "others", "something else", "none of the above", "none of these",
  // ro
  "altele", "altul", "alta", "altceva", "alt răspuns", "niciuna dintre cele de mai sus", "niciunul dintre cele de mai sus", "niciuna dintre acestea",
  // fr
  "autre", "autres", "autre chose", "aucune de ces réponses", "aucun de ces choix",
  // de
  "andere", "anderes", "sonstiges", "etwas anderes", "keine der genannten", "nichts davon",
  // es
  "otro", "otra", "otros", "otras", "otra cosa", "ninguna de las anteriores", "ninguno de los anteriores",
  // it
  "altro", "altra", "altri", "qualcos'altro", "nessuna delle precedenti", "nessuno dei precedenti",
]);

/**
 * An option that only means "other" ("Other", "Altele", "Other (please specify)"). The screen has its own
 * "type or speak your own", so the AI's are dropped.
 */
export function isOtherOption(option: string): boolean {
  const bare = option.trim().toLowerCase().replace(/\s*\([^()]*\)[\p{P}\s]*$/u, "").replace(/[\p{P}\s]+$/u, "").replace(/^[\p{P}\s]+/u, "").trim();
  return OTHER_OPTIONS.has(bare);
}

/** An answer option may hold a number only as a range or a bound, and may not be an "other" option. */
export function isAllowedOption(option: string): boolean {
  if (isOtherOption(option)) return false;
  let rest = option;
  for (const p of RANGE_PATTERNS) rest = rest.replace(p, " ");
  return !/\d/.test(rest);
}

/** Whether an option holds the blank an amount fills. */
export const hasBlank = (option: string): boolean => option.includes(BLANK);

/**
 * A question's options and amounts as shown: allowed options with at most one blank, and the amounts (allowed ranges)
 * only when a kept option has a blank.
 */
function pickOptions(options: readonly string[], amounts: readonly string[] | undefined): { options: string[]; amounts?: string[] } {
  const kept = options.filter((o) => isAllowedOption(o) && o.split(BLANK).length <= 2);
  const fills = kept.some(hasBlank) ? (amounts ?? []).filter((a) => /\d/.test(a) && a.length <= 20 && isAllowedOption(a)) : [];
  return fills.length ? { options: kept, amounts: fills } : { options: kept };
}

/** Whole-text matches only: these words start real bullets too ("Testing API endpoints"). */
const PLACEHOLDER_WORDS = ["placeholder", "test", "testing", "todo", "tbd", "asdf", "exemplu", "nimic"];
const PLACEHOLDER_PHRASES = ["lorem ipsum", "nothing special", "de completat"];

function blankToNull(value: string | null): string | null {
  return value === null || value.trim() === "" ? null : value;
}

function plain(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A bullet with no real content, whatever the model says about it. */
export function isPlaceholder(text: string): boolean {
  const t = plain(text);
  if (t === "") return true;
  return PLACEHOLDER_WORDS.includes(t) || PLACEHOLDER_PHRASES.some((p) => t === p || t.startsWith(`${p} `));
}

export function repeatKey(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizedIssue(m: ModelBullet, unusable: boolean, duplicate: boolean): Issue {
  if (unusable) return "example";
  if (duplicate) return "duplicate";
  if (m.contribution !== "specific") return "contribution";
  if (m.clarity !== "specific") return "clarity";
  if (m.specificity !== "specific") return "specificity";
  if (m.impact !== "specific") return "impact";
  return "none";
}

type ResultBullet = RoleResult["bullets"][number];

/**
 * What the role shows a recruiter. Actions and results come from the bullet grades; the rest from the model's marks.
 * `score` (0–100) counts only the four core items shown on the page (score/10): the four conditional items and the
 * shape are kept for the checklist, never for the number.
 */
export function buildCoverage(bullets: readonly ResultBullet[], model: ModelCoverage): Coverage {
  const real = bullets.filter((b) => b.issue !== "example" && b.issue !== "duplicate");
  // Whether the role shows a result is read from the grader's own grades: a number said twice is still on the page.
  const result = (b: ResultBullet): Grade => b.said?.impact ?? b.impact;
  // The four that always apply are either on the page or not.
  const core = (mark: Mark): Mark => (mark === "shown" ? "shown" : "applies");
  const marks: Coverage["marks"] = {
    ...model,
    tools: core(model.tools),
    scale: core(model.scale),
    actions: real.length > 0 && real.filter((b) => b.contribution === "specific").length * 2 >= real.length ? "shown" : "applies",
    results: real.some((b) => result(b) === "specific") ? "shown" : "applies",
  };
  const shape = {
    amount: real.length >= ROLE_LINES_AIM && real.length <= ROLE_LINES_MAX,
    repeats: !bullets.some((b) => b.issue === "duplicate"),
    order: real[0] !== undefined && result(real[0]) === "specific",
  };
  const score = Math.round((100 * CORE_PARAMETERS.filter((p) => marks[p] === "shown").length) / CORE_PARAMETERS.length);
  return { score, marks, shape };
}

/**
 * The "worth adding" checklist (no points): the conditional items that apply to the role (not `na`), each ticked
 * when shown.
 */
export function worthAdding(coverage: Pick<Coverage, "marks">): { param: ChecklistParameter; shown: boolean }[] {
  return CONDITIONAL_PARAMETERS.filter((p) => coverage.marks[p] !== "na")
    .map((p) => ({ param: p, shown: coverage.marks[p] === "shown" }));
}

export function buildRoleResult(role: Experience, model: z.input<typeof ModelScoreSchema>, fingerprintValue: string): RoleResult {
  const ids = role.bullets.map((b) => b.id);
  const byId = new Map<string, ModelBullet>();
  for (const m of model.bullets) {
    if (byId.has(m.id)) throw new EnrichParseError(`Duplicate bullet id in model answer: ${m.id}`);
    byId.set(m.id, m);
  }
  for (const m of model.bullets) {
    if (!ids.includes(m.id)) throw new EnrichParseError(`Unknown bullet id in model answer: ${m.id}`);
  }
  for (const bid of ids) {
    if (!byId.has(bid)) throw new EnrichParseError(`Model answer is missing bullet id: ${bid}`);
  }

  const seen = new Set<string>();
  const options = new Map<string, { options: string[]; amounts?: string[] }>();
  const bullets: ResultBullet[] = role.bullets.map((b, index) => {
    const m = byId.get(b.id) as ModelBullet;
    const unusable = !m.meaningful || isPlaceholder(b.text);
    const key = repeatKey(b.text);
    const earlier = m.duplicateOf !== null && ids.indexOf(m.duplicateOf) >= 0 && ids.indexOf(m.duplicateOf) < index;
    const duplicate = earlier || seen.has(key);
    seen.add(key);

    // A number earns the Result points once (score/15): a line whose numbers are all in the lines above it is scored
    // on Result like a line with no result. Read from the texts alone, so every grading gives the same answer.
    // Sample text above the line says nothing (it is blanked, so the other lines keep their place).
    const above = role.bullets.slice(0, index).map((x) => (isPlaceholder(x.text) ? "" : x.text));
    const said = unusable || duplicate ? null : saidBefore(b.text, above);
    const impact: Grade = said ? "missing" : m.impact;
    const issue = normalizedIssue({ ...m, impact }, unusable, duplicate);
    const concise = conciseGrade(b.text, m.concise ?? "specific");
    const keep = issue === m.issue;
    const question = keep && issue !== "duplicate" ? blankToNull(m.question) : null;
    if (question !== null) options.set(b.id, pickOptions(m.options, m.amounts));
    return {
      id: b.id,
      score: unusable || duplicate ? 0 : bulletScore({ ...m, impact, concise }),
      contribution: m.contribution,
      clarity: m.clarity,
      specificity: m.specificity,
      impact,
      concise,
      issue,
      tip: keep ? blankToNull(m.tip) : null,
      question,
      ...(said ? { said: { ...said, impact: m.impact } } : {}),
    };
  });

  const rank = (x: ResultBullet) => ISSUE_ORDER.indexOf(x.issue);
  const byUrgency = (a: ResultBullet, b: ResultBullet) => rank(a) - rank(b) || a.score - b.score;

  const questions: Question[] = bullets
    .filter((b) => b.question !== null)
    .sort(byUrgency)
    .slice(0, MAX_QUESTIONS)
    .map((b) => ({ bulletId: b.id, text: b.question as string, ...(options.get(b.id) ?? { options: [] }), kind: questionKind(b) }));

  const open = bullets.filter((b) => b.issue !== "none");
  let nextStep: RoleResult["nextStep"] = null;
  if (open.length > 0) {
    const top = Math.min(...open.map(rank));
    const tier = open.filter((b) => rank(b) === top);
    const picked = tier.find((b) => b.id === model.nextStepId) ?? [...tier].sort(byUrgency)[0] as ResultBullet;
    nextStep = { bulletId: picked.id, issue: picked.issue, tip: picked.tip };
  }

  // Lines: the bullets' average. The role's score adds what the role shows a recruiter (Coverage).
  const lines = bullets.length === 0 ? null : Math.round(bullets.reduce((sum, b) => sum + b.score, 0) / bullets.length);
  const coverage = buildCoverage(bullets, { ...NO_COVERAGE, ...model.coverage });
  const score = lines === null ? null : Math.round(LINES_SHARE * lines + (1 - LINES_SHARE) * coverage.score);

  const roleQuestions: RoleQuestion[] = (model.roleQuestions ?? []).filter((q) => !RETIRED_TOPICS.includes(q.topic ?? "other")).slice(0, MAX_ROLE_QUESTIONS).map((q, i) => ({
    id: `rq${i + 1}`, text: q.text, ...pickOptions(q.options, q.amounts ?? undefined), kind: "role", topic: q.topic ?? "other",
  }));
  const thin = role.bullets.length <= 1 || model.thin === true;
  return { roleId: role.id, policy: SCORE_POLICY, fingerprint: fingerprintValue, score, bullets, nextStep, questions, roleQuestions, thin, lines, coverage };
}

/** Small synchronous 53-bit string hash (cyrb53), so the browser and the worker agree. */
function cyrb53(str: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export function hashText(text: string): string {
  return cyrb53(text).toString(36);
}

/**
 * Changes when anything the score depends on changes: bullet ids and texts, title, company, location, description,
 * the role's period, locale or policy. The period counts because questions are written for the time the work happened.
 * Ids count because the result points at bullets by id: a bullet deleted and retyped gets a new id.
 */
export function fingerprint(role: Experience, locale: Locale): string {
  const parts = [SCORE_POLICY, locale, role.title, role.company, role.location, role.description, role.startDate, role.endDate, String(role.current), ...role.bullets.flatMap((b) => [b.id, b.text])];
  return cyrb53(parts.join("\u0000")).toString(16);
}

/** The score/16 cache key: also covers the criteria the person marked "Nu se aplică", since they change the score. */
export function analysisFingerprint(role: Experience, locale: Locale): string {
  const skipped = [...(role.skipped ?? [])].sort().join(",");
  const parts = [ANALYSIS_POLICY, locale, role.title, role.company, role.location, role.description, role.startDate, role.endDate, String(role.current), skipped, ...role.bullets.flatMap((b) => [b.id, b.text])];
  return cyrb53(parts.join("\u0000")).toString(16);
}

export type Band = "needsWork" | "goodStart" | "clear";

export function band(score: number): Band {
  if (score >= CLEAR_AT) return "clear";
  if (score >= 40) return "goodStart";
  return "needsWork";
}

export function clearCount(result: Pick<RoleResult, "bullets">): { clear: number; total: number } {
  return { clear: result.bullets.filter((b) => b.score >= CLEAR_AT).length, total: result.bullets.length };
}

/** Voice answers: at most 60 s per recording, 20 sessions per user per day. */
export const VOICE = { maxSeconds: 60, perDay: 20, model: "gpt-4o-mini-transcribe" } as const;

/** Key achievements suggestions (4A): 3–5 when the roles give enough, each from one role. */
export const AchievementsAnswerSchema = z.object({
  suggestions: z.array(z.object({ text: z.string().min(1).max(2000), roleId: z.string().min(1).max(64) }).strict()).max(5),
}).strict();
export type AchievementsAnswer = z.infer<typeof AchievementsAnswerSchema>;

/** The lighter sections that get suggested lines (3B): no score, no questions. */
export const LIGHT_SECTIONS = ["courses", "awards", "publications", "interests"] as const;
export type LightSection = (typeof LIGHT_SECTIONS)[number];

/** POST /v1/enrich/item-lines: the user's "Tell us about ‹item›" answer for one saved lighter item. */
export const ItemLinesBodySchema = z.object({
  section: z.enum(LIGHT_SECTIONS),
  itemId: z.string().min(1).max(64),
  text: z.string().trim().min(1).max(MAX_LONG_TEXT),
}).strict();
export type ItemLinesBody = z.infer<typeof ItemLinesBodySchema>;

/** Suggested short lines for that item, from its own fields and the answer only. Empty: skip the picks. */
export const ItemLinesAnswerSchema = z.object({ lines: z.array(z.string().min(1).max(200)).max(4) }).strict();
export type ItemLinesAnswer = z.infer<typeof ItemLinesAnswerSchema>;

/** The model's part of stored marks. Actions and results are left out: they are worked out again from the bullets. */
export function modelMarks(coverage: Coverage): ModelCoverage {
  const { tools, scale, leadership, seniority, people, domain } = coverage.marks;
  return { tools, scale, leadership, seniority, people, domain };
}
