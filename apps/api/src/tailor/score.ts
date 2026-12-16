import { z } from "zod";
import {
  computeMatchScore, cvHash, findTerm, formsOf, hasTerm, labelWorth, languageVerdict, seniorityOf, visibleTexts,
  type CvContent, type JobExtraction, type MatchLabel, type MatchScore, type Seniority,
} from "@resumora/shared";
import { callModel, type ModelDeps } from "../ai/call-model.ts";
import { ApiError } from "../errors.ts";
import { asOnCv, cvQuote } from "./evidence.ts";
import { scoreSystemPrompt, scoreUserMessage, type AskedKeyword, type AskedRequirement } from "./score-prompts.ts";
import { applyVerdicts, pairKey, TERM_MAX, verdictsFor, type SimilarStore } from "./similar.ts";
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

/** The refs of the job's own keywords in the ad's order: `k:<term>` as first spelled, once each whatever their letter case, blanks left out. */
function keywordRefs(job: Pick<JobExtraction, "keywords">): string[] {
  const refs = new Map<string, string>();
  for (const term of job.keywords ?? []) {
    if (term.trim() && !refs.has(`k:${term}`.toLowerCase())) refs.set(`k:${term}`.toLowerCase(), `k:${term}`);
  }
  return [...refs.values()];
}

/**
 * What code decides on a CV (design 6.3) and what it leaves to the model. A keyword whose words stand on one of the
 * CV's visible texts is met (`findTerm`), under the term itself or under one of the other forms the job keeps for it
 * (design 6.6): the label keeps the term's ref and quotes the form the CV writes. A language requirement that names a
 * language is read by the language rule.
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
  const ownKeywords = keywordRefs(job);
  const keywords: AskedKeyword[] = [];
  for (const ref of ownKeywords) {
    const term = ref.slice(2);
    const found = findTerm(texts, [term, ...formsOf(job, term)]);
    if (found) decided.set(ref, { ref, kind: "keyword", status: "met", evidence: found.quote, inferred: false, by: "text" });
    else keywords.push({ ref, term });
  }
  return { decided, requirements, keywords, refs: [...job.requirements.map((_, index) => `r${index}`), ...ownKeywords] };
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
 * kept in the CV's own letters. Only code meets a keyword, and one not on the CV counts only as a similar pair the second
 * check confirms, so the model's met or partial for a keyword is missing (a guess on a loose line flips between runs). A similar label must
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
  if (label.status !== "similar") return asked.kind === "keyword" ? missing : { ...missing, status: label.status, evidence };
  const cvTerm = label.cvTerm?.trim();
  const jobTerm = label.jobTerm?.trim();
  if (!cvTerm || !jobTerm || cvTerm.length > TERM_MAX || jobTerm.length > TERM_MAX) return missing;
  if (!hasTerm(evidence, cvTerm) || !hasTerm(asked.adText, jobTerm) || texts.some((text) => hasTerm(text, jobTerm))) return missing;
  return { ...missing, status: "similar", evidence, cvTerm, jobTerm };
}

/** An earlier score that speaks about this job's ad: match/2, read on the same requirement lines in the same order. */
export function usableScore(previous: MatchScore | null | undefined, job: JobExtraction): MatchScore | null {
  const lines = previous?.requirementTexts;
  return previous?.policy === "match/2" && lines?.length === job.requirements.length
    && lines.every((text, index) => text === job.requirements[index]!.text) ? previous : null;
}

/** A label's place in the ad: a requirement by its index, a keyword whatever its letter case. */
const refKey = (ref: string) => (ref.startsWith("k:") ? ref.toLowerCase() : ref);
const keywordKeys = (refs: readonly string[]) => refs.filter((ref) => ref.startsWith("k:")).map(refKey).sort().join("\n");

/**
 * True while a score speaks about the job as it is: match/2, read on the job's requirement lines as they are
 * (`usableScore`), and labelling exactly the job's keywords, each once, letter case aside. False once the person
 * edited a line or the keywords changed: the score is then worked out again. A score `scoreMatch` just made for a job
 * always reads that job.
 */
export function readsJob(score: MatchScore, job: JobExtraction): boolean {
  return usableScore(score, job) !== null && keywordKeys(score.labels.map(({ ref }) => ref)) === keywordKeys(keywordRefs(job));
}

/**
 * The model's label against the previous label of its ref, both as their pairs' verdicts count today (design 6.5). A
 * rise stands only on new text: with the copy's start texts given, at least one quoted part must be on none of them.
 * A fall stands only once a part the previous label quoted is gone from the view. Otherwise the previous label stays,
 * quoted as the view has it now.
 */
function guarded(label: MatchLabel, old: MatchLabel | undefined, texts: readonly string[], startTexts: readonly string[] | null | undefined): MatchLabel {
  const now = labelWorth(label);
  if (!old || now === labelWorth(old)) return label;
  const quote = old.evidence ? cvQuote(old.evidence, texts) : null;
  const stands = now > labelWorth(old)
    ? !startTexts || (label.evidence ?? "").split(" | ").some((part) => part.trim() !== "" && cvQuote(part, startTexts) === null)
    : quote === null;
  if (stands) return label;
  return { ...old, ref: label.ref, evidence: old.status === "missing" ? null : quote ?? label.evidence, inferred: false, by: "carried" };
}

export async function scoreMatch(
  /** similar: the person's kept pair verdicts; the new pairs the labels name are checked once (`verdictsFor`). */
  deps: { model: ModelDeps; similar: SimilarStore },
  /**
   * view: the CV as a recruiter gets it for this job (`recruiterView`). Code decides what it can (`splitByCode`), and
   * the level comes from the roles' dates as of `today` (default now) unless `seniority` gives it: the model labels
   * only the rest, and every quote must stand in one of the view's visible texts. previous: the score this one starts
   * from, used only when `usableScore` keeps it (design 6.5). On the same input (the view's hash, the ad's lines and
   * keywords) its labels are reused with today's pair verdicts, scored under today's ad and level, with no model call.
   * Else code decides again what it decides, a met label of it whose quote stands is carried, one code found before
   * and finds no more is missing, and the model labels only the rest, each guarded by the previous label (`guarded`).
   * startTexts: the visible texts of the copy's start (its Base snapshot as a recruiter gets it); given, the rise guard
   * is on. The score is match/2 and keeps the hash of the view.
   */
  input: {
    userId: string; view: CvContent; job: JobExtraction; previous?: MatchScore | null; startTexts?: readonly string[] | null;
    seniority?: Seniority | null; today?: Date;
  },
): Promise<MatchScore> {
  const { job } = input;
  const { cv } = stripHeader(input.view);
  const texts = visibleTexts(cv);
  const hash = cvHash(input.view);
  try {
    const { decided, requirements, keywords, refs } = splitByCode(cv, job);
    const cvSeniority = input.seniority ?? seniorityOf(cv.experience, input.today ?? new Date());
    const previous = usableScore(input.previous, job);
    if (previous && previous.cvHash === hash && keywordKeys(previous.labels.map(({ ref }) => ref)) === keywordKeys(refs)) {
      const keys = previous.labels.flatMap(({ cvTerm, jobTerm }) => (cvTerm && jobTerm ? [pairKey(cvTerm, jobTerm)] : []));
      const verdicts = keys.length > 0 ? await deps.similar.similarVerdicts(keys) : new Map();
      return computeMatchScore({ job, labels: applyVerdicts(previous.labels, verdicts), cvSeniority, keptInferred: new Set(), cvHash: hash });
    }
    const before = new Map((previous?.labels ?? []).map((label) => [refKey(label.ref), label]));
    const fixed = new Map(decided);
    for (const ref of refs) {
      const old = before.get(refKey(ref));
      if (!old || fixed.has(ref)) continue;
      const quote = old.status === "met" && old.evidence ? cvQuote(old.evidence, texts) : null;
      if (old.by === "text" || old.by === "rule") fixed.set(ref, { ref, kind: old.kind, status: "missing", evidence: null, inferred: false, by: old.by });
      else if (quote !== null) fixed.set(ref, { ...old, ref, evidence: quote, inferred: false, by: "carried" });
    }
    const asked = <T extends { ref: string }>(list: T[]) => list.filter(({ ref }) => !fixed.has(ref));
    const answered = await ask(deps, input.userId, cv, asked(requirements), asked(keywords), fixed);
    const fromAi = new Map(refs.filter((ref) => !fixed.has(ref)).map((ref): [string, MatchLabel] => {
      const keyword = ref.startsWith("k:");
      const adText = keyword ? ref.slice(2) : job.requirements[Number(ref.slice(1))]!.text;
      return [ref, fromModel(answered.get(ref), { ref, kind: keyword ? "keyword" : "requirement", adText }, cv, texts)];
    }));
    const prior = new Map([...fromAi.keys()].flatMap((ref): [string, MatchLabel][] => {
      const old = before.get(refKey(ref));
      return old ? [[ref, { ...old, ref }]] : [];
    }));
    const verdicts = await verdictsFor(deps, { userId: input.userId, job, labels: [...fixed.values(), ...fromAi.values(), ...prior.values()] });
    const judged = (label: MatchLabel | undefined) => (label ? applyVerdicts([label], verdicts)[0] : undefined);
    const labels = refs.map((ref) => fixed.get(ref) ?? guarded(judged(fromAi.get(ref))!, judged(prior.get(ref)), texts, input.startTexts));
    return computeMatchScore({ job, labels: applyVerdicts(labels, verdicts), cvSeniority, keptInferred: new Set(), cvHash: hash });
  } catch {
    throw new ApiError(502, "ai_failed", "The AI could not score this CV. Try again.");
  }
}
