import { z } from "zod";
import { CvContentSchema, findScored, type CvContent, type Experience } from "./cv.ts";
import { JobExtractionSchema } from "./jobs.ts";

export const TailorLanguageSchema = z.enum(["ro", "en", "fr", "de", "es", "it"]);
export type TailorLanguage = z.infer<typeof TailorLanguageSchema>;

export const TONES = ["formal", "neutral", "confident", "concise", "warm", "technical", "executive"] as const;
export const ToneSchema = z.enum(TONES);
export type Tone = z.infer<typeof ToneSchema>;

export const STEERING_DRAWS = ["work", "company", "step_up", "location_pay", "other"] as const;
export const STEERING_FITS = ["very_well", "mostly", "stretch"] as const;

/** The user's steering answers (round 2): every field optional. */
export const SteeringSchema = z.object({
  tone: ToneSchema.optional(),
  draws: z.array(z.enum(STEERING_DRAWS)).optional(),
  fit: z.enum(STEERING_FITS).nullable().optional(),
  focusRoleIds: z.array(z.string()).optional(),
  instruction: z.string().max(500).optional(),
});
export type Steering = z.infer<typeof SteeringSchema>;

export const TAILOR_SECTIONS = [
  "experience", "projects", "skills", "summary", "achievements", "courses", "publications", "interests", "languages", "layout",
] as const;
export const TailorSectionSchema = z.enum(TAILOR_SECTIONS);
export type TailorSection = z.infer<typeof TailorSectionSchema>;

/** Steps tailored item by item, like roles: Experience, and Projects & volunteering. */
export type RoleSection = "experience" | "projects";
export const isRoleSection = (section: TailorSection | null | undefined): section is RoleSection =>
  section === "experience" || section === "projects";

type Scored = Pick<CvContent, "experience" | "projects" | "volunteering">;
/** A role step's items in CV order: the roles, or the projects then the volunteering roles. */
export function stepItems(cv: Scored, section: TailorSection): Experience[] {
  if (section === "experience") return cv.experience;
  if (section === "projects") return [...cv.projects, ...cv.volunteering];
  return [];
}
/** The role step an item belongs to (projects and volunteering share one), or null when it isn't in the CV. */
export function stepOf(cv: Scored, id: string): RoleSection | null {
  const found = findScored(cv, id);
  return !found ? null : found.kind === "role" ? "experience" : "projects";
}
/** Final touches for the lighter sections (Awards are "achievements"): reworded, reordered, unrelated items hidden. */
export type LightTailorSection = "courses" | "publications" | "interests";
export const isLightTailorSection = (section: TailorSection | null | undefined): section is LightTailorSection =>
  section === "courses" || section === "publications" || section === "interests";

type Listed = Scored & Pick<CvContent, LightTailorSection>;
/** The steps a run over this CV covers, in order: Projects & volunteering, Courses, Publications and Interests only when the CV has some. */
export function runSections(cv: Listed, picked: readonly TailorSection[] = TAILOR_SECTIONS): TailorSection[] {
  return TAILOR_SECTIONS.filter((section) => picked.includes(section)
    && (section === "projects" ? stepItems(cv, section).length > 0 : isLightTailorSection(section) ? cv[section].length > 0 : true));
}
/** One item order for a run's role steps (roles, then projects, then volunteering) and the item it starts on. */
export function runItems(cv: Scored, sections: readonly TailorSection[]): { roleOrder: string[]; currentRoleId: string | null } {
  const roleOrder = sections.filter(isRoleSection).flatMap((section) => stepItems(cv, section).map((item) => item.id));
  const first = sections[0];
  return { roleOrder, currentRoleId: isRoleSection(first) ? stepItems(cv, first)[0]?.id ?? null : null };
}
/** A role step's own order: the run's item order, kept to the items of that step still in the CV. */
export function stepOrder(run: Pick<TailorRun, "roleOrder">, cv: Scored, section: TailorSection): string[] {
  const ids = new Set(stepItems(cv, section).map((item) => item.id));
  return (run.roleOrder ?? []).filter((id) => ids.has(id));
}

export const MatchLabelSchema = z.object({
  ref: z.string(),
  kind: z.enum(["requirement", "keyword"]),
  /** similar: the CV shows another thing of the same kind, used for the same work. Worth half, like partial. */
  status: z.enum(["met", "partial", "similar", "missing"]),
  evidence: z.string().nullable(),
  inferred: z.boolean(),
  /**
   * match/2: what decided the label. text: the term found in the CV's visible text; rule: the language or level rule;
   * ai: the model (a similar pair, also the second check); carried: a met label of the score before, still on the CV.
   */
  by: z.enum(["text", "rule", "ai", "carried"]).optional(),
  /** match/2, a similar label: the CV's term and the job's term of the pair the second check judges. */
  cvTerm: z.string().optional(),
  jobTerm: z.string().optional(),
});
export type MatchLabel = z.infer<typeof MatchLabelSchema>;

export const MatchScoreSchema = z.object({
  /** The rule set that worked the score out. Two scores of different policies are never compared. */
  policy: z.enum(["match/1", "match/2"]),
  total: z.number().nullable(),
  band: z.enum(["excellent", "strong", "fair", "low"]).nullable(),
  parts: z.record(
    z.enum(["requirements", "keywords", "seniority", "langEdu"]),
    z.object({ points: z.number(), max: z.number() }).nullable(),
  ),
  capped: z.boolean(),
  cappedBy: z.array(z.string()).optional(),
  requirementTexts: z.array(z.string()).optional(),
  /** The person's level as this score read it. A tailored score takes the Base score's: the same career is judged once. */
  cvSeniority: JobExtractionSchema.shape.seniority.optional(),
  /** match/2: the hash of the CV text the score read (`cvHash` of the recruiter view); the same hash, the same CV. */
  cvHash: z.string().optional(),
  labels: z.array(MatchLabelSchema),
});
export type MatchScore = z.infer<typeof MatchScoreSchema>;

/** A job's scores: the base CV's, and the one tailored copy named by `tailoredCvId`. */
export const JobScoreSchema = z.object({
  base: MatchScoreSchema.nullable(),
  /** The copy's own newest score; never another copy's. */
  tailored: MatchScoreSchema.nullable(),
  /** The tailored CV the score belongs to; null when the job has none. */
  tailoredCvId: z.string().nullable(),
  /** True when the copy was edited by hand since its score, or has no score at all. */
  stale: z.boolean(),
  /** True once a tailor, retailor or section run of this job is done. */
  hasTailoredCv: z.boolean(),
  /** True when the Base score was read under an older rule or from another Base CV: it is worked out again. */
  baseStale: z.boolean().optional(),
});
export type JobScore = z.infer<typeof JobScoreSchema>;

export const QuestionSchema = z.object({
  id: z.string(),
  section: TailorSectionSchema,
  roleId: z.string().nullable(),
  text: z.string(),
  /** level: a language, answered with a level from a list. holds: a certificate, answered yes or no. */
  kind: z.enum(["options", "confirm_inferred", "flag", "skill", "level", "holds"]),
  options: z.array(z.string()),
  reason: z.string(),
  /** The Score 1 gap a job question is about ("r0", "k:SQL"), so a topic isn't asked again in other words. */
  gap: z.string().optional(),
  /** A flag question's proposal key (its item id, or "new-skill:<text>"). */
  itemId: z.string().optional(),
  /** The bullet a role question points at; absent = the whole role. */
  bulletId: z.string().optional(),
  /** A Skills question's one skill ("SQL"): its answer becomes "Used SQL" on the roles picked. */
  skill: z.string().optional(),
  /** "all": asked once for every role (a tool or practice the CV misses), before the first role's own questions. */
  scope: z.literal("all").optional(),
  /** An all-roles question: the roles whose own lines hint at it, likeliest first. Shown first, never ticked for the person. */
  suggestedRoleIds: z.array(z.string()).optional(),
  /** The words of those roles' lines that hint at it, copied from the CV. */
  hint: z.string().optional(),
  /** Why an all-roles question is asked: the ad needs it (a must-have), would like it, or only names it as a keyword. */
  need: z.enum(["must", "nice", "keyword"]).optional(),
  /** The ad's own sentence about it (a short piece of it), copied from the ad; absent when none could be found. */
  adLine: z.string().optional(),
  /** Asked after the wait, about something the tailored CV shows less of than the Base CV did. Once per run. */
  supplement: z.boolean().optional(),
  /** Every Score 1 gap the row stands for, the main one first (`gap`): a requirement and the keyword that says the same thing. */
  gaps: z.array(z.string()).optional(),
  /** The answer is already known: shown filled in under "We already know", where the person can change it. */
  known: z.boolean().optional(),
  /** Where a known answer comes from: the person's kept answers, or what they said while enriching the CV. */
  from: z.enum(["bank", "enrich"]).optional(),
  /** A known row's answer: "Yes" with the roles, "No", or a level. */
  prefill: z.object({ value: z.string(), roleIds: z.array(z.string()).optional() }).optional(),
  /** The skills list a confirmed tool or skill belongs to when it has to be added there. */
  group: z.enum(["technical", "professional"]).optional(),
  /** The key the answer is kept under, for every job: one per tool or skill, language, or certificate. */
  bankKey: z.string().optional(),
  /** A level question's language, by its English name. */
  language: z.string().optional(),
});
export type Question = z.infer<typeof QuestionSchema>;

export const AnswerSchema = z.object({
  questionId: z.string(),
  value: z.string().nullable(),
  via: z.enum(["option", "typed", "voice", "skip"]),
  /** The roles a confirmed skill was used in. */
  roleIds: z.array(z.string()).optional(),
  /** An all-roles question's answer: used it (in roleIds), used something similar (named in value, in roleIds), or neither. */
  use: z.enum(["used", "similar", "none"]).optional(),
});
export type Answer = z.infer<typeof AnswerSchema>;

export const FlagSchema = z.object({
  /** "guess": an inferred change without a reason naming its basis. */
  rule: z.enum(["number", "entity", "tool", "achievement", "guess", "tense"]),
  detail: z.string(),
});
export type Flag = z.infer<typeof FlagSchema>;

export const ProposalSchema = z.object({
  itemId: z.string(),
  field: z.string(),
  text: z.string(),
  inferred: z.boolean(),
  flags: z.array(FlagSchema),
  /** Where the CV shows it: a new skill's reason, or why the AI guessed an inferred change. */
  reason: z.string().optional(),
  /** An inferred line's guessed phrases, exactly as they stand in `text`, each with what was assumed and why. Shown, never decided one by one. */
  inferredParts: z.array(z.object({ text: z.string(), reason: z.string() })).optional(),
  /** Guessed spans inside a summary, each with why the AI guessed it. */
  guesses: z.array(z.object({ text: z.string(), reason: z.string() })).optional(),
});
export type Proposal = z.infer<typeof ProposalSchema>;
export type Guess = NonNullable<Proposal["guesses"]>[number];

/**
 * Where each guess sits in the text, in text order: its first occurrence that doesn't overlap an earlier
 * guess. A guess not found verbatim is left out. Placing the result again gives the same spans.
 */
export function placeGuesses(text: string, guesses: Guess[]): Array<Guess & { start: number; end: number }> {
  const placed: Array<Guess & { start: number; end: number }> = [];
  for (const guess of guesses) {
    if (!guess.text) continue;
    for (let at = text.indexOf(guess.text); at >= 0; at = text.indexOf(guess.text, at + 1)) {
      const end = at + guess.text.length;
      if (placed.every((p) => end <= p.start || at >= p.end)) { placed.push({ ...guess, start: at, end }); break; }
    }
  }
  return placed.sort((a, b) => a.start - b.start);
}

/** One guess's answer: Keep (optionally with the edited text) or Remove. Undecided guesses stay as they are. */
export type GuessChoice = { keep: boolean; text?: string };

/** The text after its placed guesses are decided: a removed one is cut out, an edited one takes the typed text. */
export function applyGuesses(text: string, guesses: Guess[], choices: Array<GuessChoice | undefined>): string {
  const spans = placeGuesses(text, guesses);
  let out = text;
  // From the last guess back, so the earlier positions stay valid.
  for (let i = spans.length - 1; i >= 0; i--) {
    const span = spans[i]!;
    const choice = choices[i];
    if (!choice) continue;
    if (choice.keep) { out = out.slice(0, span.start) + (choice.text ?? span.text) + out.slice(span.end); continue; }
    const left = out.slice(0, span.start).replace(/\s+$/, "");
    const right = out.slice(span.end).replace(/^\s+/, "");
    out = left && right && !/^[,.;:!?]/.test(right) ? `${left} ${right}` : left + right;
  }
  return out;
}

export const CoverLetterSchema = z.object({
  body: z.string().max(4000),
  hiringManager: z.string().nullable(),
  whyCompany: z.string().nullable(),
  generatedAt: z.iso.datetime(),
});
export type CoverLetter = z.infer<typeof CoverLetterSchema>;

export const TailorRunSchema = z.object({
  id: z.string(),
  userId: z.string(),
  jobId: z.string(),
  tailoredCvId: z.string().nullable(),
  kind: z.enum(["tailor", "retailor", "section", "translate", "cover_letter"]),
  sections: z.array(TailorSectionSchema),
  status: z.enum(["running", "waiting_user", "done", "failed"]),
  currentSection: TailorSectionSchema.nullable(),
  questions: z.array(QuestionSchema).nullable(),
  answers: z.array(AnswerSchema).nullable(),
  proposals: z.array(ProposalSchema).nullable(),
  errorCode: z.string().nullable(),
  /** Experience roles in CV order, tailored one at a time. */
  roleOrder: z.array(z.string()).optional(),
  currentRoleId: z.string().nullable().optional(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type TailorRun = z.infer<typeof TailorRunSchema>;

export const TailoredCvSchema = z.object({
  id: z.string(),
  userId: z.string(),
  jobId: z.string(),
  language: TailorLanguageSchema,
  translatedFrom: z.string().nullable(),
  content: CvContentSchema,
  baseSnapshot: CvContentSchema,
  baseSnapshotAt: z.iso.datetime({ offset: true }),
  template: z.enum(["classic", "modern", "compact"]),
  tone: ToneSchema.nullable(),
  instruction: z.string().nullable(),
  review: z.record(z.string(), z.unknown()).nullable(),
  score: MatchScoreSchema.nullable(),
  /**
   * Only on a review decision's answer: false when the copy's score was worked out again after the decision, true when
   * that failed and the score is older than the text (design 6.12).
   */
  scoreStale: z.boolean().optional(),
  coverLetter: CoverLetterSchema.nullable(),
  version: z.number().int().min(1),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type TailoredCv = z.infer<typeof TailoredCvSchema>;
