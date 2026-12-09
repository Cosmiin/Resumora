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

/**
 * What still holds the match down, the biggest gain first: every requirement and keyword the CV does not fully show,
 * with the points the total gains when that one alone is fully shown. The points come from the score's formula run
 * again, so a must-have that caps the match is worth what lifting the cap is worth. Requirements are left out when
 * the score read other ad lines than the job has now.
 */
export function raiseSteps(score: MatchScore, job: JobExtraction): RaiseStep[] {
  const sameAd = score.requirementTexts !== undefined && score.requirementTexts.length === job.requirements.length
    && score.requirementTexts.every((text, index) => text === job.requirements[index]!.text);
  const total = (labels: MatchLabel[]) => computeMatchScore({ job, labels, cvSeniority: score.cvSeniority ?? null, keptInferred: new Set() }).total ?? 0;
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

/** The ad's keywords a new wording has, as whole words (`hasTerm`), that the person's own wording did not. */
export function keywordsGained(before: string, after: string, keywords: readonly string[]): string[] {
  return keywords.filter((word) => word.trim() && hasTerm(after, word) && !hasTerm(before, word));
}
