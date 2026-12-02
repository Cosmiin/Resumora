import {
  applyShorten, capBullets, fixDiacritics, MAX_ROLE_BULLETS, relevance, shortenSteps,
  type CvContent, type JobExtraction, type MatchScore, type ShortenStep, type TailoredCv, type TailorLanguage,
} from "@resumora/shared";
import { ApiError } from "../errors.ts";
import type { JobRepo } from "../jobs/repo.ts";
import type { TailorRepo } from "./repo.ts";
import { jobNotFound } from "./start.ts";

type Evidence = Pick<MatchScore, "labels"> | null;
const conflict = () => new ApiError(409, "version_conflict", "This tailored CV was saved somewhere else first.");

/**
 * The score whose evidence quotes say which lines carry a requirement or keyword: the copy's own, else the job's
 * tailored score, else the Base CV's. Read only for the order of the lines: nothing is scored here.
 */
export async function evidenceFor(tailor: TailorRepo, doc: Pick<TailoredCv, "id" | "jobId" | "score">): Promise<Evidence> {
  return doc.score ?? await tailor.getScore(doc.jobId, "tailored", doc.id) ?? await tailor.getScore(doc.jobId, "base");
}

/**
 * The tailored CV as it may go out (the hard rules, in code): at most four lines in every role, the most relevant for
 * the job kept in the person's order, and comma-below letters when it is Romanian. The same object comes back when
 * the CV already obeys them, so settling twice changes nothing. `language`: the copy's own language, which is what its
 * text is written in even when the content still carries the Base CV's locale.
 */
export function settle(content: CvContent, job: JobExtraction, score: Evidence, language: TailorLanguage): CvContent {
  return fixDiacritics(capBullets(content, relevance(content, { job, score })).cv, language === "ro" ? "ro" : content.locale);
}

/**
 * What the 2-page fit may still leave out of a settled CV, in order. The lines are ranked on the settled CV itself, so
 * asking again for the same CV gives the same list: the browser tries the first n on its own copy, counts the pages,
 * and names the n that fits.
 */
export function fitSteps(settled: CvContent, job: JobExtraction, score: Evidence): ShortenStep[] {
  return shortenSteps(settled, relevance(settled, { job, score }));
}

/**
 * Settles a tailored CV and returns the fit's steps; with `apply`, the first `apply` of them are left out as well.
 * Saved with the version check only when something changed (the CV is then newer than its score). No model call.
 */
export async function fitTailored(
  deps: { tailor: TailorRepo; jobs: JobRepo },
  id: string,
  input: { version: number; apply?: number },
): Promise<{ cv: TailoredCv; steps: ShortenStep[] } | null> {
  const doc = await deps.tailor.readTailoredCv(id);
  if (!doc) return null;
  if (doc.version !== input.version) throw conflict();
  const job = await deps.jobs.get(doc.jobId);
  if (!job) throw jobNotFound();
  if (!job.extracted) throw new ApiError(409, "job_not_ready", "This job isn't ready yet.");
  const score = await evidenceFor(deps.tailor, doc);
  const settled = settle(doc.content, job.extracted, score, doc.language);
  const steps = fitSteps(settled, job.extracted, score);
  const content = applyShorten(settled, steps.slice(0, input.apply ?? 0));
  if (content === doc.content) return { cv: doc, steps };
  if (await deps.tailor.saveTailoredCv(doc.id, doc.version, { content, review: doc.review ?? {}, score: doc.score, scoreStale: true }) === "conflict") throw conflict();
  const saved = await deps.tailor.readTailoredCv(doc.id);
  return saved ? { cv: saved, steps } : null;
}

const written = (role: CvContent["experience"][number]) => role.bullets.filter((bullet) => bullet.text.trim() !== "").length;

/**
 * True when an editor save would leave a role with more than four lines and more than it had: a fifth line is never
 * added. A CV saved before the rule keeps the lines it has (and can lose some) until the fit shortens it.
 */
export function growsPastLimit(before: CvContent, after: CvContent): boolean {
  return (["experience", "volunteering"] as const).some((list) => {
    const had = new Map(before[list].map((role) => [role.id, written(role)]));
    return after[list].some((role) => written(role) > Math.max(MAX_ROLE_BULLETS, had.get(role.id) ?? 0));
  });
}
