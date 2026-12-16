// What the person learns after a tailoring, worked out from what the pipeline already produced (the two scores, the
// job and the CV): no model call. Where each keyword stands, what is still open and what it is worth, and which of the
// ad's words a new wording gained.
import { scoredItems, type CvContent } from "./cv.ts";
import type { JobExtraction } from "./jobs.ts";
import { computeMatchScore, labelWorth } from "./match-score.ts";
import type { MatchLabel, MatchScore } from "./tailor.ts";
import { hasTerm } from "./terms.ts";

/** Where on the CV something is shown. */
export type Place = { kind: "role"; roleId: string } | { kind: "skills" } | { kind: "summary" } | { kind: "other" };

const has = (text: string | undefined, part: string) => !!text && text.includes(part);

/**
 * Where the words a label quotes stand on the CV: a role (its lines, title or description) before the skills list,
 * the skills list before the summary, since a keyword reads strongest in the work it was used in. Null when the words
 * are not on the CV. Several quoted parts (" | "): the first one.
 */
export function placeOf(cv: CvContent, evidence: string | null): Place | null {
  const part = evidence?.split(" | ")[0]?.trim();
  if (!part) return null;
  const role = scoredItems(cv).map(({ item }) => item).find((item) =>
    item.bullets.some((line) => has(line.text, part)) || has(item.title, part) || has(item.description, part));
  if (role) return { kind: "role", roleId: role.id };
  if ([...cv.technicalSkills, ...cv.professionalSkills].some((skill) => has(skill.name, part))) return { kind: "skills" };
  if (has(cv.basics.summary, part)) return { kind: "summary" };
  return JSON.stringify(cv).includes(JSON.stringify(part).slice(1, -1)) ? { kind: "other" } : null;
}

export type KeywordInsight = {
  word: string;
  /** shown: fully on the CV. partly: something close, or a guess. missing: not on the CV. */
  state: "shown" | "partly" | "missing";
  place: Place | null;
  /** The Base CV did not fully show it and this one does. */
  added: boolean;
};

const keywordOf = (ref: string) => ref.slice(2).trim();

/**
 * The ad's keywords in the ad's order: how the CV stands on each, where it shows it, and whether tailoring added it.
 * Nothing counts as added when the Base score was worked out by another policy: the two are not compared.
 */
export function keywordInsights(base: MatchScore | null, final: MatchScore, cv: CvContent): KeywordInsight[] {
  const comparable = base?.policy === final.policy ? base.labels : [];
  const before = new Map(comparable.filter((label) => label.kind === "keyword").map((label) => [keywordOf(label.ref).toLowerCase(), label]));
  return final.labels.filter((label) => label.kind === "keyword" && keywordOf(label.ref)).map((label) => {
    const worth = labelWorth(label);
    const old = before.get(keywordOf(label.ref).toLowerCase());
    return {
      word: keywordOf(label.ref), state: worth === 1 ? "shown" as const : worth > 0 ? "partly" as const : "missing" as const,
      place: worth > 0 ? placeOf(cv, label.evidence) : null,
      added: worth === 1 && old !== undefined && labelWorth(old) < 1,
    };
  });
}

export type RaiseStep = {
  ref: string;
  /** must, nice: a requirement of the ad. keyword: one of its keywords. */
  need: "must" | "nice" | "keyword";
  /** The ad's own words. */
  text: string;
  /** A requirement's kind of thing (a language, a diploma, a skill…), which says where on the CV it belongs. */
  category?: JobExtraction["requirements"][number]["category"];
  /** missing: not on the CV. partly: shown only in part. guess: rests on a guess the person has not confirmed. */
  state: "missing" | "partly" | "guess";
  /** What the match gains once the CV fully shows this one thing, by the score's own formula. */
  points: number;
};

/** The score read the job's ad lines as they are now: its requirement labels name the job's requirements. */
const readsAd = (score: MatchScore, job: JobExtraction) => score.requirementTexts !== undefined
  && score.requirementTexts.length === job.requirements.length
  && score.requirementTexts.every((text, index) => text === job.requirements[index]!.text);

/** The total the score's own formula gives these labels on this job (a guess counts half). */
const totalOf = (job: JobExtraction, labels: MatchLabel[], cvSeniority: MatchScore["cvSeniority"]) =>
  computeMatchScore({ job, labels, cvSeniority: cvSeniority ?? null, keptInferred: new Set() }).total ?? 0;

/**
 * What still holds the match down, the biggest gain first: every requirement and keyword the CV does not fully show,
 * with the points the total gains when that one alone is fully shown. The points come from the score's formula run
 * again, so a must-have that caps the match is worth what lifting the cap is worth. Requirements are left out when
 * the score read other ad lines than the job has now.
 */
export function raiseSteps(score: MatchScore, job: JobExtraction): RaiseStep[] {
  const sameAd = readsAd(score, job);
  const total = (labels: MatchLabel[]) => totalOf(job, labels, score.cvSeniority);
  const now = total(score.labels);
  const steps = score.labels.flatMap((label): RaiseStep[] => {
    if (labelWorth(label) === 1) return [];
    const requirement = label.kind === "requirement" ? job.requirements[Number(label.ref.slice(1))] : undefined;
    if (label.kind === "requirement" && (!sameAd || !requirement)) return [];
    const text = requirement?.text ?? keywordOf(label.ref);
    if (!text) return [];
    const shown = score.labels.map((item) => (item === label ? { ...item, status: "met" as const, inferred: false } : item));
    return [{
      ref: label.ref, need: requirement ? (requirement.kind === "must" ? "must" : "nice") : "keyword", text,
      ...(requirement ? { category: requirement.category } : {}),
      state: label.status === "missing" ? "missing" : label.inferred ? "guess" : "partly", points: total(shown) - now,
    }];
  });
  const rank = { must: 0, nice: 1, keyword: 2 };
  return steps.sort((a, b) => b.points - a.points || rank[a.need] - rank[b.need]);
}

/**
 * What the total gains when every label in `refs` is fully shown at once, by the score's own formula: a must-have that
 * caps the match is worth what lifting the cap is worth. As in `raiseSteps`, a requirement counts only while the score
 * read the job's lines as they are now; a ref the score lacks, or one already fully shown, adds nothing.
 */
export function raisedBy(score: MatchScore, job: JobExtraction, refs: readonly string[]): number {
  const sameAd = readsAd(score, job);
  const wanted = new Set(refs);
  const counts = (label: MatchLabel) => wanted.has(label.ref)
    && (label.kind === "keyword" || (sameAd && job.requirements[Number(label.ref.slice(1))] !== undefined));
  const shown = score.labels.map((label) => (counts(label) ? { ...label, status: "met" as const, inferred: false } : label));
  return totalOf(job, shown, score.cvSeniority) - totalOf(job, score.labels, score.cvSeniority);
}

/** A point the tailoring brought: the ad's thing, what it alone adds to the Base total, and the CV line that shows it. */
export type Gain = { ref: string; text: string; points: number; quote: string | null };

/**
 * What brought the points (design 6.12): each requirement and keyword the tailored CV shows better than the Base CV
 * did, with what the Base total gains when only that label is replaced by the tailored one, by the score's own formula
 * (a must-have lifted from missing brings the cap's lift too). The biggest first. A gain worth no point alone (another
 * must-have still holds the match at 69) is left out. Nothing when a score is missing or the two were worked out
 * under different rules; requirements only while both scores read the job's ad lines.
 */
export function pointsGained(base: MatchScore | null, final: MatchScore | null, job: JobExtraction): Gain[] {
  if (!base || !final || base.policy !== final.policy) return [];
  const sameAd = readsAd(base, job) && readsAd(final, job);
  const before = totalOf(job, base.labels, base.cvSeniority);
  const gains = final.labels.flatMap((label): Gain[] => {
    const key = label.kind === "keyword" ? keywordOf(label.ref).toLowerCase() : label.ref;
    const old = base.labels.find((item) => item.kind === label.kind && (item.kind === "keyword" ? keywordOf(item.ref).toLowerCase() : item.ref) === key);
    if (!old || labelWorth(label) <= labelWorth(old)) return [];
    const requirement = label.kind === "requirement" ? job.requirements[Number(label.ref.slice(1))] : undefined;
    if (label.kind === "requirement" && (!sameAd || !requirement)) return [];
    const text = requirement?.text ?? keywordOf(label.ref);
    const points = totalOf(job, base.labels.map((item) => (item === old ? label : item)), base.cvSeniority) - before;
    return text && points > 0 ? [{ ref: label.ref, text, points, quote: label.evidence }] : [];
  });
  return gains.sort((a, b) => b.points - a.points);
}

/** The ad's keywords a new wording has, as whole words (`hasTerm`), that the person's own wording did not. */
export function keywordsGained(before: string, after: string, keywords: readonly string[]): string[] {
  return keywords.filter((word) => word.trim() && hasTerm(after, word) && !hasTerm(before, word));
}
