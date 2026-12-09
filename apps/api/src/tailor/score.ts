import { z } from "zod";
import {
  computeMatchScore, cvHash, findTerm, hasTerm, labelWorth, languageVerdict, seniorityOf, visibleTexts,
  type CvContent, type JobExtraction, type MatchLabel, type MatchScore, type Seniority,
} from "@resumora/shared";
import { callModel, type ModelDeps } from "../ai/call-model.ts";
import { ApiError } from "../errors.ts";
import { asOnCv, cvQuote } from "./evidence.ts";
import { scoreSystemPrompt, scoreUserMessage, type AskedKeyword, type AskedRequirement } from "./score-prompts.ts";
import { TERM_MAX, withVerdicts, type SimilarStore } from "./similar.ts";
import { stripHeader } from "./strip-header.ts";

/**
 * What the model answers (match/2): one of four statuses with a quote, and for a similar label the CV's thing and the
 * ad's thing it pairs. No guess flag (a guess is partial) and no level (code reads it from the roles' dates). The two
 * terms may come back null or left out; the schema the provider gets asks for both either way.
 */
export const ScoreLabelsSchema = z.object({
  labels: z.array(z.object({
    ref: z.string(),
    kind: z.enum(["requirement", "keyword"]),
    status: z.enum(["met", "partial", "similar", "missing"]),
    evidence: z.string().nullable(),
    cvTerm: z.string().nullish(),
    jobTerm: z.string().nullish(),
  })),
});
type ModelLabel = z.infer<typeof ScoreLabelsSchema>["labels"][number];

/**
 * What code decides on a CV (design 6.3) and what it leaves to the model. A keyword whose words stand on one of the
 * CV's visible texts is met (`findTerm`); a language requirement that names a language is read by the language rule.
 * `refs` lists every label of the score in the ad's order: requirements (r0, r1, ...), then the job's own keywords,
 * once each whatever their letter case. `cv` is the recruiter view with its header stripped.
 */
export function splitByCode(cv: CvContent, job: JobExtraction): {
  decided: Map<string, MatchLabel>; requirements: AskedRequirement[]; keywords: AskedKeyword[]; refs: string[];
} {
  const texts = visibleTexts(cv);
  const decided = new Map<string, MatchLabel>();
  const requirements: AskedRequirement[] = [];
  job.requirements.forEach(({ text, kind, category }, index) => {
    const ref = `r${index}`;
    const rule = category === "language" ? languageVerdict(text, cv.languages) : null;
    if (rule) decided.set(ref, { ref, kind: "requirement", status: rule.status, evidence: rule.evidence, inferred: false, by: "rule" });
    else requirements.push({ ref, text, kind, category });
  });
  const keywordRefs = new Map<string, string>();
  for (const term of job.keywords ?? []) {
    if (term.trim() && !keywordRefs.has(`k:${term}`.toLowerCase())) keywordRefs.set(`k:${term}`.toLowerCase(), `k:${term}`);
  }
  const keywords: AskedKeyword[] = [];
  for (const ref of keywordRefs.values()) {
    const found = findTerm(texts, [ref.slice(2)]);
    if (found) decided.set(ref, { ref, kind: "keyword", status: "met", evidence: found.quote, inferred: false, by: "text" });
    else keywords.push({ ref, term: ref.slice(2) });
  }
  return { decided, requirements, keywords, refs: [...job.requirements.map((_, index) => `r${index}`), ...keywordRefs.values()] };
}

/**
 * The model's labels by ref. Every requirement asked must come back exactly once and none the job lacks, or the call
 * fails; a label for something code decided, and an unasked or repeated keyword, is dropped.
 */
async function ask(
  deps: { model: ModelDeps }, userId: string, cv: CvContent, requirements: AskedRequirement[], keywords: AskedKeyword[], decided: ReadonlyMap<string, MatchLabel>,
): Promise<Map<string, ModelLabel>> {
  const answered = new Map<string, ModelLabel>();
  if (requirements.length === 0 && keywords.length === 0) return answered;
  const { labels } = await callModel(deps.model, {
    userId, task: "tailor_score", tier: "cheap", schema: ScoreLabelsSchema,
    system: scoreSystemPrompt, user: scoreUserMessage(cv, requirements, keywords), maxOutputTokens: 12000,
  });
  const askedRequirements = new Set(requirements.map(({ ref }) => ref));
  const askedKeywords = new Map(keywords.map(({ ref }) => [ref.toLowerCase(), ref]));
  for (const label of labels) {
    if (label.kind === "requirement") {
      if (decided.has(label.ref)) continue;
      if (!askedRequirements.has(label.ref) || answered.has(label.ref)) throw new Error("Invalid requirement label refs");
      answered.set(label.ref, label);
    } else {
      const ref = askedKeywords.get(label.ref.toLowerCase());
      if (ref && !answered.has(ref)) answered.set(ref, label);
    }
  }
  if (![...askedRequirements].every((ref) => answered.has(ref))) throw new Error("Missing requirement labels");
  return answered;
}

/**
 * The model's label as the score keeps it (design 6.4), or missing. Its quote must stand in one visible text, and is
 * kept in the CV's own letters. Only code meets a keyword, so the model's met for one is partial. A similar label must
 * name the CV's thing inside its quote and the ad's thing inside the ad's line, each in at most TERM_MAX letters, and
 * the ad's thing must be on no text of the CV (else it is no other thing).
 */
function fromModel(
  label: ModelLabel | undefined, asked: { ref: string; kind: MatchLabel["kind"]; adText: string }, cv: CvContent, texts: string[],
): MatchLabel {
  const missing: MatchLabel = { ref: asked.ref, kind: asked.kind, status: "missing", evidence: null, inferred: false, by: "ai" };
  if (!label || label.status === "missing" || !label.evidence?.trim()) return missing;
  const evidence = cvQuote(asOnCv(label.evidence, texts, cv.languages), texts);
  if (evidence === null) return missing;
  if (label.status !== "similar") return { ...missing, status: asked.kind === "keyword" && label.status === "met" ? "partial" : label.status, evidence };
  const cvTerm = label.cvTerm?.trim();
  const jobTerm = label.jobTerm?.trim();
  if (!cvTerm || !jobTerm || cvTerm.length > TERM_MAX || jobTerm.length > TERM_MAX) return missing;
  if (!hasTerm(evidence, cvTerm) || !hasTerm(asked.adText, jobTerm) || texts.some((text) => hasTerm(text, jobTerm))) return missing;
  return { ...missing, status: "similar", evidence, cvTerm, jobTerm };
}

/**
 * Until the carry rule replaces it (plan Task 8): the strongest earlier label of the same ref whose quote still stands
 * in the view stands against a weaker label of the model's. What it brings back keeps the match/2 rules: a guess is a
 * partial match, and a keyword is never more than partial.
 */
function earlier(label: MatchLabel, previous: readonly MatchLabel[], texts: readonly string[]): MatchLabel {
  if (label.by !== "ai" || label.status === "met") return label;
  const word = (ref: string) => ref.slice(2).trim().toLowerCase();
  const best = previous
    .filter((old) => old.kind === label.kind && (label.kind === "keyword" ? word(old.ref) === word(label.ref) : old.ref === label.ref))
    .map((old) => ({ old, quote: old.evidence ? cvQuote(old.evidence, texts) : null }))
    .filter(({ quote }) => quote !== null)
    .sort((a, b) => labelWorth(b.old) - labelWorth(a.old))[0];
  if (!best) return label;
  const status = best.old.inferred || (label.kind === "keyword" && best.old.status === "met") ? "partial" : best.old.status;
  const kept: MatchLabel = { ...best.old, ref: label.ref, status, evidence: best.quote, inferred: false, by: "carried" };
  return labelWorth(kept) > labelWorth(label) ? kept : label;
}

export async function scoreMatch(
  /** similar: the person's kept pair verdicts; the pairs of the similar labels with none yet are checked once (`withVerdicts`). */
  deps: { model: ModelDeps; similar: SimilarStore },
  /**
   * view: the CV as a recruiter gets it for this job (`recruiterView`). Code decides what it can (`splitByCode`), and
   * the level comes from the roles' dates as of `today` (default now) unless `seniority` gives it: the model labels
   * only the rest, and every quote must stand in one of the view's visible texts. previous: labels of earlier scores
   * of the same career (the Base CV's, the copy's own); one still quoted on this view stands against a weaker label
   * of the model's. Every pair a label names counts as its verdict says. The score is match/2 and keeps the hash of the view.
   */
  input: { userId: string; view: CvContent; job: JobExtraction; previous?: MatchLabel[]; seniority?: Seniority | null; today?: Date },
): Promise<MatchScore> {
  const { cv } = stripHeader(input.view);
  const texts = visibleTexts(cv);
  try {
    const { decided, requirements, keywords, refs } = splitByCode(cv, input.job);
    const answered = await ask(deps, input.userId, cv, requirements, keywords, decided);
    const labels = await withVerdicts(deps, { userId: input.userId, job: input.job, labels: refs.map((ref) => {
      const code = decided.get(ref);
      if (code) return code;
      const keyword = ref.startsWith("k:");
      const adText = keyword ? ref.slice(2) : input.job.requirements[Number(ref.slice(1))]!.text;
      return earlier(fromModel(answered.get(ref), { ref, kind: keyword ? "keyword" : "requirement", adText }, cv, texts), input.previous ?? [], texts);
    }) });
    const cvSeniority = input.seniority ?? seniorityOf(cv.experience, input.today ?? new Date());
    return computeMatchScore({ job: input.job, labels, cvSeniority, keptInferred: new Set(), cvHash: cvHash(input.view) });
  } catch {
    throw new ApiError(502, "ai_failed", "The AI could not score this CV. Try again.");
  }
}
