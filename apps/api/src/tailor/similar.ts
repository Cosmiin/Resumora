// The second check of "similar" labels (design 2026-12-09, 6.4): a verdict on a pair of terms, the CV's and the job's,
// kept per person and reused for every job.
import { sameSkill } from "../skill-name.ts";

/** same: another name for the same thing; similar: another thing of the same kind, used for the same work. */
export type PairVerdict = "same" | "similar" | "unrelated";

/** A verdict on one pair, by the AI check or by the person ("Nu e similar"). A person's verdict is never replaced by the AI's. */
export type SimilarVerdict = { key: string; cvTerm: string; jobTerm: string; verdict: PairVerdict; by: "ai" | "person" };

/** One key per pair, whichever way round and however it is spelled: "Make.com" and "Kissflow" is " kissflow" and "MAKE.COM". */
export function pairKey(cvTerm: string, jobTerm: string): string {
  return [sameSkill(cvTerm), sameSkill(jobTerm)].sort().join(" ↔ ");
}
