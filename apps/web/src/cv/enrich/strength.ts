import type { CvContent } from "@resumora/shared";
import type { RoleScoreState } from "./useRoleScores.ts";

/** A role counts as strong at 80. One still being scored (or with no score) is below. */
export const ENRICHED_AT = 80;
export function belowTarget(s: RoleScoreState | undefined): boolean {
  return !(s?.state === "ready" && s.result?.score != null && s.result.score >= ENRICHED_AT);
}

/**
 * The CV's strength: the average of every score given (roles and volunteering with a score; projects have none), rounded;
 * null when none has one. With weights, a recent role counts more than the rest.
 */
export function averageScore(scores: ReadonlyMap<string, number | null>, weights?: ReadonlyMap<string, number>): number | null {
  let sum = 0;
  let total = 0;
  for (const [id, n] of scores) {
    if (n === null) continue;
    const w = weights?.get(id) ?? 1;
    sum += n * w;
    total += w;
  }
  return total ? Math.round(sum / total) : null;
}

/** How much each role counts in the CV's strength: the most recent role 3 times, the one before it twice, the rest once. */
export function strengthWeights(cv: Pick<CvContent, "experience">): ReadonlyMap<string, number> {
  return new Map(cv.experience.map((role, i) => [role.id, i === 0 ? 3 : i === 1 ? 2 : 1]));
}
