import { cvHash, recruiterView, type CvContent, type JobExtraction, type MatchScore } from "@resumora/shared";
import type { ModelDeps } from "../ai/call-model.ts";
import type { CvRepo } from "../cv/repo.ts";
import type { TailorRepo } from "./repo.ts";
import { readsJob, scoreMatch } from "./score.ts";

/** The Base CV as a recruiter gets it for this job, and the hash a score of it keeps. */
export function baseView(base: CvContent, job: JobExtraction): { view: CvContent; hash: string } {
  const view = recruiterView(base, { job });
  return { view, hash: cvHash(view) };
}

/**
 * True when a Base score no longer speaks for the Base CV and the job (design 6.11): read under the old rule (match/1,
 * which keeps no hash), on a view with another hash (the person changed what a recruiter reads), or on other
 * requirement lines or keywords than the job has now (the person edited the job; `readsJob`). No score is never stale.
 */
export function isStale(score: MatchScore | null, hash: string, job: JobExtraction): boolean {
  return score !== null && (score.policy !== "match/2" || score.cvHash !== hash || !readsJob(score, job));
}

/**
 * The job's Base score for the Base CV as it stands: the stored one while it is fresh; else worked out again, starting
 * from the stored one (a met label whose line is still there is kept, and not asked), and saved. With none stored, the
 * first one. A failed model call is 502 ai_failed, and the stored score stays.
 */
export async function freshBaseScore(
  deps: { model: ModelDeps; tailor: TailorRepo; cv: CvRepo },
  input: { userId: string; jobId: string; job: JobExtraction },
): Promise<MatchScore> {
  const stored = await deps.tailor.getScore(input.jobId, "base");
  const { view, hash } = baseView((await deps.cv.get()).content, input.job);
  if (stored && !isStale(stored, hash, input.job)) return stored;
  const score = await scoreMatch({ model: deps.model, similar: deps.tailor }, { userId: input.userId, view, job: input.job, previous: stored });
  await deps.tailor.saveScore(input.jobId, "base", null, score);
  return score;
}
